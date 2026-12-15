// Configurable multi-level approval engine (Spec §3.4): L1/L2/L3+ chains built from the
// reporting hierarchy, SLA escalation, delegation, no self-approval and admin override.
import { prisma, HttpError, bad, forbidden, notifyEmp, notifyRole, notifyUser, today, settings, audit } from './core.js';
import { managerChain, type AuthCtx } from './auth.js';

type Handler = {
  onApprove?: (req: any) => Promise<void>;
  onReject?: (req: any, comment?: string) => Promise<void>;
};
const handlers: Record<string, Handler> = {};
export const registerHandler = (type: string, h: Handler) => (handlers[type] = h);

export const DEFAULT_RULES = [
  { requestType: 'LEAVE', measure: 'days', minVal: 0, maxVal: 2, chain: 'L1', description: 'Leave up to 2 days' },
  { requestType: 'LEAVE', measure: 'days', minVal: 2.01, maxVal: 5, chain: 'L1,L2', description: 'Leave 3 to 5 days' },
  { requestType: 'LEAVE', measure: 'days', minVal: 5.01, maxVal: null, chain: 'L1,L2,HR', description: 'Leave > 5 days' },
  { requestType: 'LEAVE_SPECIAL', measure: 'none', minVal: 0, maxVal: null, chain: 'L1,L2,HR', description: 'Maternity/paternity/unpaid/long medical' },
  { requestType: 'REGULARISATION', measure: 'flag', minVal: 0, maxVal: 0, chain: 'L1', description: 'Within monthly limit and 7 days' },
  { requestType: 'REGULARISATION', measure: 'flag', minVal: 1, maxVal: null, chain: 'L1,L2', description: 'Beyond limit or older than 7 days' },
  { requestType: 'WFH', measure: 'none', minVal: 0, maxVal: null, chain: 'L1', description: 'WFH / On-duty' },
  { requestType: 'WORKLOG_BACKDATE', measure: 'none', minVal: 0, maxVal: null, chain: 'L1,L2', description: 'Back-dated work log' },
  { requestType: 'OVERTIME', measure: 'none', minVal: 0, maxVal: null, chain: 'L1,L2', description: 'Overtime / comp-off' },
  { requestType: 'TRANSFER', measure: 'none', minVal: 0, maxVal: null, chain: 'L1,L2,HR', description: 'Team transfer / role change' },
  { requestType: 'REIMBURSEMENT', measure: 'amount', minVal: 0, maxVal: 5000, chain: 'L1,HR', description: 'Claim up to ₹5,000' },
  { requestType: 'REIMBURSEMENT', measure: 'amount', minVal: 5000.01, maxVal: null, chain: 'L1,L2,HR,FINANCE', description: 'Claim above ₹5,000' },
  { requestType: 'RESIGNATION', measure: 'none', minVal: 0, maxVal: null, chain: 'L1,L2,HR', description: 'Resignation' },
  { requestType: 'PROFILE_CHANGE', measure: 'none', minVal: 0, maxVal: null, chain: 'HR', description: 'High-risk profile change' },
];

const ROLE_STEPS: Record<string, string> = { HR: 'HR_HEAD', FINANCE: 'FINANCE', ADMIN: 'SUPER_ADMIN' };

export async function createRequest(p: {
  type: string;
  requesterId: string;
  summary: string;
  payload?: unknown;
  measure?: number;
  ruleType?: string;
  refId?: string;
  directApproverRole?: string;
}) {
  const rules = await prisma.approvalRule.findMany({ where: { requestType: p.ruleType ?? p.type, active: true }, orderBy: { minVal: 'asc' } });
  const m = p.measure ?? 0;
  const rule = rules.find((r) => m >= r.minVal && (r.maxVal == null || m <= r.maxVal)) ?? rules[rules.length - 1];
  const tokens = (rule?.chain ?? 'L1').split(',').map((s) => s.trim()).filter(Boolean);
  const sla = rule?.slaHours ?? (await settings()).approvalSlaHours;

  const chain = await managerChain(p.requesterId);
  const requester = await prisma.user.findUnique({ where: { employeeId: p.requesterId } });
  type S = { level: string; approverId?: string; approverRole?: string };
  const steps: S[] = [];
  if (p.directApproverRole) steps.push({ level: 'ADMIN', approverRole: p.directApproverRole });
  // Employees without a reporting manager use the shared Super Admin queue.
  // This keeps approvals actionable when the organisation does not use an L1 hierarchy.
  if (!steps.length && !chain.length) {
    steps.push({ level: 'ADMIN', approverRole: 'SUPER_ADMIN' });
  } else if (!steps.length) for (const t of tokens) {
    const m2 = /^L(\d+)$/.exec(t);
    if (m2) {
      const approver = chain[Number(m2[1]) - 1];
      if (!approver || approver === p.requesterId) continue; // no self-approval; missing level auto-skips
      if (steps.some((s) => s.approverId === approver)) continue;
      steps.push({ level: t, approverId: approver });
    } else {
      let role = ROLE_STEPS[t] ?? t;
      if (requester?.role === role) role = 'SUPER_ADMIN'; // HR Head's own request goes to Admin
      if (steps.some((s) => s.approverRole === role)) continue;
      steps.push({ level: t, approverRole: role });
    }
  }
  if (!steps.length) steps.push({ level: 'HR', approverRole: requester?.role === 'HR_HEAD' ? 'SUPER_ADMIN' : 'HR_HEAD' });

  const dueAt = (h: number) => new Date(Date.now() + h * 3600_000);
  const req = await prisma.request.create({
    data: {
      type: p.type,
      requesterId: p.requesterId,
      summary: p.summary,
      payload: JSON.stringify(p.payload ?? {}),
      refId: p.refId,
      steps: {
        create: steps.map((s, i) => ({
          stepNo: i + 1,
          level: s.level,
          approverId: s.approverId,
          approverRole: s.approverRole,
          status: i === 0 ? 'PENDING' : 'WAITING',
          dueAt: i === 0 ? dueAt(sla) : null,
          slaHours: sla,
        })),
      },
    },
    include: { steps: true },
  });
  await notifyStep(req.id, 1, `Approval needed: ${p.summary}`);
  return req;
}

async function notifyStep(requestId: string, stepNo: number, title: string) {
  const s = await prisma.approvalStep.findFirst({ where: { requestId, stepNo } });
  if (!s) return;
  if (s.approverId) {
    await notifyEmp(s.approverId, title, undefined, '/approvals');
    // delegate gets it too
    const t = today();
    const dels = await prisma.delegation.findMany({ where: { fromId: s.approverId, start: { lte: t }, end: { gte: t } } });
    for (const d of dels) await notifyEmp(d.toId, title + ' (delegated)', undefined, '/approvals');
  } else if (s.approverRole) await notifyRole([s.approverRole], title, undefined, '/approvals');
}

/** Can this user act on the request's active step? */
export async function canAct(u: AuthCtx, step: { approverId: string | null; approverRole: string | null }) {
  if (step.approverId && step.approverId === u.empId) return true;
  if (step.approverRole && step.approverRole === u.role) return true;
  if (step.approverId && u.empId) {
    const t = today();
    const d = await prisma.delegation.findFirst({ where: { fromId: step.approverId, toId: u.empId, start: { lte: t }, end: { gte: t } } });
    if (d) return true;
  }
  return false;
}

export async function actOnRequest(u: AuthCtx, requestId: string, action: 'APPROVE' | 'REJECT' | 'RETURN', comment?: string) {
  const req = await prisma.request.findUnique({ where: { id: requestId }, include: { steps: { orderBy: { stepNo: 'asc' } } } });
  if (!req) throw new HttpError(404, 'Request not found');
  if (req.status !== 'PENDING') throw bad(`Request is already ${req.status}`);
  const step = req.steps.find((s) => s.stepNo === req.currentStep && s.status === 'PENDING');
  if (!step) throw bad('No active approval step');
  let overridden = false;
  if (!(await canAct(u, step))) {
    if (u.role !== 'SUPER_ADMIN') throw forbidden('You are not the approver for this step');
    if (!comment?.trim()) throw bad('A reason is mandatory for an admin override');
    overridden = true;
  }
  if (action !== 'APPROVE' && !comment?.trim()) throw bad('Comments are required when rejecting or returning');
  if (u.empId && u.empId === req.requesterId && !overridden) throw forbidden('You cannot approve your own request');

  await prisma.approvalStep.update({
    where: { id: step.id },
    data: { status: overridden ? 'OVERRIDDEN' : action === 'APPROVE' ? 'APPROVED' : 'REJECTED', actedById: u.userId, comment, actedAt: new Date() },
  });
  if (overridden) await audit(u, 'APPROVAL_OVERRIDE', 'Request', req.id, { step: step.level }, { action, comment });

  const next = req.steps.find((s) => s.stepNo > step.stepNo);
  if (action === 'APPROVE' && next) {
    await prisma.approvalStep.update({ where: { id: next.id }, data: { status: 'PENDING', dueAt: new Date(Date.now() + next.slaHours * 3600_000) } });
    await prisma.request.update({ where: { id: req.id }, data: { currentStep: next.stepNo } });
    await notifyStep(req.id, next.stepNo, `Approval needed: ${req.summary}`);
    return { status: 'PENDING', currentStep: next.stepNo };
  }
  // terminal
  const status = action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : 'RETURNED';
  const updated = await prisma.request.update({ where: { id: req.id }, data: { status, decidedAt: new Date() } });
  const hd = handlers[req.type];
  if (status === 'APPROVED') await hd?.onApprove?.(updated);
  else await hd?.onReject?.(updated, comment);
  await notifyEmp(req.requesterId, `${req.summary} — ${status}`, comment, '/approvals');
  return { status };
}

export async function cancelRequest(requestId: string) {
  const r = await prisma.request.findUnique({ where: { id: requestId } });
  if (!r || r.status !== 'PENDING') return;
  await prisma.request.update({ where: { id: requestId }, data: { status: 'CANCELLED', decidedAt: new Date() } });
  await prisma.approvalStep.updateMany({ where: { requestId, status: { in: ['PENDING', 'WAITING'] } }, data: { status: 'SKIPPED' } });
}

/** Pending steps assigned to the user (directly, by role, or via active delegation). */
export async function inbox(u: AuthCtx) {
  const t = today();
  const dels = u.empId ? await prisma.delegation.findMany({ where: { toId: u.empId, start: { lte: t }, end: { gte: t } } }) : [];
  const approverIds = [u.empId, ...dels.map((d) => d.fromId)].filter(Boolean) as string[];
  const steps = await prisma.approvalStep.findMany({
    where: {
      status: 'PENDING',
      OR: [{ approverId: { in: approverIds } }, { approverRole: u.role }],
      request: { status: 'PENDING' },
    },
    include: { request: { include: { steps: { orderBy: { stepNo: 'asc' } } } } },
    orderBy: { dueAt: 'asc' },
  });
  return steps.filter((s) => s.request.requesterId !== u.empId);
}

/** SLA escalation: lapsed step passes to next level; if none, escalate to HR Head / Admin (Spec 3.4). */
export async function runEscalations() {
  const lapsed = await prisma.approvalStep.findMany({
    where: { status: 'PENDING', dueAt: { lt: new Date() }, request: { status: 'PENDING' } },
    include: { request: { include: { steps: { orderBy: { stepNo: 'asc' } } } } },
  });
  let n = 0;
  for (const s of lapsed) {
    const req = s.request;
    await prisma.approvalStep.update({ where: { id: s.id }, data: { status: 'ESCALATED', comment: 'SLA lapsed — auto-escalated', actedAt: new Date() } });
    let next = req.steps.find((x) => x.stepNo > s.stepNo);
    if (!next) {
      next = await prisma.approvalStep.create({
        data: { requestId: req.id, stepNo: s.stepNo + 1, level: 'ESC', approverRole: s.approverRole === 'HR_HEAD' ? 'SUPER_ADMIN' : 'HR_HEAD', status: 'WAITING', slaHours: 48 },
      });
    }
    await prisma.approvalStep.update({ where: { id: next.id }, data: { status: 'PENDING', dueAt: new Date(Date.now() + next.slaHours * 3600_000) } });
    await prisma.request.update({ where: { id: req.id }, data: { currentStep: next.stepNo } });
    await notifyStep(req.id, next.stepNo, `Escalated approval: ${req.summary}`);
    await notifyEmp(req.requesterId, `Your request was escalated to the next level`, req.summary, '/approvals');
    if (s.approverId) await notifyEmp(s.approverId, `SLA lapsed — escalated: ${req.summary}`);
    n++;
  }
  return n;
}

export async function describeChain(requestId: string) {
  return prisma.approvalStep.findMany({ where: { requestId }, orderBy: { stepNo: 'asc' } });
}
export { notifyUser };
