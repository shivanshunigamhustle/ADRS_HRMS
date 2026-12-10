// Recruitment, performance, assets, exit & F&F (Spec 6.7, 6.8, 6.10, 5.7)
import { Router } from 'express';
import { z } from 'zod';
import { prisma, h, bad, forbidden, notFound, R, audit, today, addDays, diffDays, daysInMonth, settings, notifyEmp, notifyRole, monthRange } from '../core.js';
import { auth, requireRoles, me, meEmp, isManagerOf, subordinates } from '../auth.js';
import { createRequest, registerHandler } from '../approvals.js';
import { breakup, round } from '../payrollCalc.js';
import { createEmployee } from './employees.js';

export const router = Router();
router.use(auth);

// ================= Recruitment (ATS) =================
const RECRUIT = R.RECRUIT;
router.get('/recruitment/requisitions', requireRoles(...R.HR_ANY), h(async (_q, res) => {
  const rows = await prisma.requisition.findMany({ include: { candidates: { select: { id: true, stage: true } } }, orderBy: { createdAt: 'desc' } });
  res.json(rows.map((r) => ({ ...r, candidateCount: r.candidates.length, joined: r.candidates.filter((c) => c.stage === 'JOINED').length, candidates: undefined })));
}));
router.post('/recruitment/requisitions', requireRoles(...RECRUIT), h(async (req, res) => {
  const b = z.object({ title: z.string().min(3), departmentId: z.string().optional().nullable(), positions: z.number().int().min(1).default(1), budget: z.string().optional() }).parse(req.body);
  const r = await prisma.requisition.create({ data: { ...b, createdBy: me(req).email } });
  await notifyRole(['HR_HEAD'], `New requisition: ${b.title}`, undefined, '/recruitment');
  res.json(r);
}));
router.patch('/recruitment/requisitions/:id', requireRoles(...RECRUIT), h(async (req, res) => res.json(await prisma.requisition.update({ where: { id: req.params.id }, data: { status: z.enum(['OPEN', 'ON_HOLD', 'FILLED', 'CLOSED']).parse(req.body.status) } }))));

router.get('/recruitment/candidates', requireRoles(...R.HR_ANY), h(async (_q, res) => {
  const rows = await prisma.candidate.findMany({ include: { requisition: { select: { title: true } } }, orderBy: { createdAt: 'desc' } });
  res.json(rows);
}));
router.post('/recruitment/candidates', requireRoles(...RECRUIT), h(async (req, res) => {
  const b = z.object({ requisitionId: z.string().optional().nullable(), name: z.string().min(2), email: z.string().email(), phone: z.string().optional(), source: z.string().optional(), expectedCtc: z.number().optional(), notes: z.string().optional() }).parse(req.body);
  const dup = await prisma.candidate.findFirst({ where: { email: b.email.toLowerCase() } }); // duplicate detection
  if (dup) throw bad(`Duplicate candidate: ${dup.name} already exists with this email`);
  res.json(await prisma.candidate.create({ data: { ...b, email: b.email.toLowerCase() } }));
}));
router.patch('/recruitment/candidates/:id', requireRoles(...RECRUIT), h(async (req, res) => {
  const b = z.object({ stage: z.enum(['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'REJECTED']).optional(), notes: z.string().optional(), offerCtc: z.number().positive().optional() }).parse(req.body);
  if (b.stage === 'OFFER' || b.offerCtc) {
    if (!['SUPER_ADMIN', 'HR_HEAD'].includes(me(req).role)) throw forbidden('Offers with CTC are approved by HR Head');
  }
  res.json(await prisma.candidate.update({ where: { id: req.params.id }, data: b }));
}));
router.post('/recruitment/candidates/:id/convert', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'), h(async (req, res) => {
  const c = await prisma.candidate.findUnique({ where: { id: req.params.id } });
  if (!c) throw notFound();
  if (c.stage !== 'OFFER' || !c.offerCtc) throw bad('Candidate needs an approved offer (stage OFFER with CTC) before onboarding');
  const b = z.object({ doj: z.string(), departmentId: z.string().optional().nullable(), designationId: z.string().optional().nullable(), managerId: z.string().optional().nullable() }).parse(req.body);
  const out = await createEmployee(me(req), { name: c.name, email: c.email, phone: c.phone && /^[6-9]\d{9}$/.test(c.phone) ? c.phone : null, doj: b.doj, type: 'PERMANENT', departmentId: b.departmentId, designationId: b.designationId, managerId: b.managerId, role: 'EMPLOYEE' });
  await prisma.salaryStructure.create({ data: { empId: out.employee.id, effectiveFrom: b.doj, ctc: c.offerCtc } }); // structure straight from the offer: no re-keying (Spec 14.2)
  await prisma.candidate.update({ where: { id: c.id }, data: { stage: 'JOINED', employeeId: out.employee.id } });
  res.json(out);
}));

// ================= Performance =================
router.get('/goals', h(async (req, res) => {
  const u = me(req);
  const scope = String(req.query.scope || 'mine');
  let where: any;
  if (scope === 'team') where = { empId: { in: await subordinates(meEmp(req)) } };
  else if (scope === 'all') { if (!R.HR_ANY.includes(u.role)) throw forbidden(); where = {}; }
  else where = { empId: meEmp(req) };
  const rows = await prisma.goal.findMany({ where, orderBy: [{ cycle: 'desc' }] });
  const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.empId) } }, select: { id: true, name: true } });
  res.json(rows.map((g) => ({ ...g, employee: emps.find((e) => e.id === g.empId)?.name })));
}));
router.post('/goals', h(async (req, res) => {
  const u = me(req);
  const b = z.object({ empId: z.string().optional(), cycle: z.string().min(4), title: z.string().min(3), weight: z.number().int().min(1).max(100).default(10) }).parse(req.body);
  const empId = b.empId ?? meEmp(req);
  if (empId !== u.empId && !R.HR_MANAGE.includes(u.role) && !(await isManagerOf(u, empId))) throw forbidden();
  const total = await prisma.goal.aggregate({ _sum: { weight: true }, where: { empId, cycle: b.cycle } });
  if ((total._sum.weight ?? 0) + b.weight > 100) throw bad('Total goal weightage cannot exceed 100%');
  res.json(await prisma.goal.create({ data: { ...b, empId } }));
}));
router.patch('/goals/:id', h(async (req, res) => {
  const u = me(req);
  const g = await prisma.goal.findUnique({ where: { id: req.params.id } });
  if (!g) throw notFound();
  const self = g.empId === u.empId;
  const mgr = await isManagerOf(u, g.empId);
  const b = z.object({ progress: z.number().min(0).max(100).optional(), selfRating: z.number().int().min(1).max(5).optional(), managerRating: z.number().int().min(1).max(5).optional(), comment: z.string().optional() }).parse(req.body);
  if (b.managerRating !== undefined && !mgr && !R.HR_MANAGE.includes(u.role)) throw forbidden('Only the manager can give the manager rating');
  if ((b.progress !== undefined || b.selfRating !== undefined) && !self) throw forbidden();
  res.json(await prisma.goal.update({ where: { id: g.id }, data: b }));
}));

// ================= Assets =================
router.get('/assets', requireRoles(...R.HR_ANY, 'IT_ADMIN'), h(async (_q, res) => {
  const rows = await prisma.asset.findMany({ orderBy: { createdAt: 'desc' } as any }).catch(() => prisma.asset.findMany());
  const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.assignedToId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
  res.json(rows.map((a) => ({ ...a, assignedTo: emps.find((e) => e.id === a.assignedToId)?.name })));
}));
router.get('/assets/mine', h(async (req, res) => res.json(await prisma.asset.findMany({ where: { assignedToId: meEmp(req) } }))));
router.post('/assets', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN'), h(async (req, res) => {
  const b = z.object({ category: z.string().min(2), name: z.string().min(2), serial: z.string().min(2), warrantyTill: z.string().optional() }).parse(req.body);
  if (await prisma.asset.findUnique({ where: { serial: b.serial } })) throw bad('Serial already registered');
  const a = await prisma.asset.create({ data: b });
  await audit(me(req), 'CREATE', 'Asset', a.id, undefined, a);
  res.json(a);
}));
router.post('/assets/:id/issue', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN'), h(async (req, res) => {
  const empId = z.string().parse(req.body.empId);
  const a = await prisma.asset.findUnique({ where: { id: req.params.id } });
  if (!a || a.status !== 'AVAILABLE') throw bad('Asset is not available');
  await notifyEmp(empId, `Asset issued: ${a.name}`, 'Please acknowledge receipt', '/assets');
  await audit(me(req), 'ASSET_ISSUE', 'Asset', a.id, undefined, { empId });
  res.json(await prisma.asset.update({ where: { id: a.id }, data: { status: 'ISSUED', assignedToId: empId, issuedOn: today(), returnedOn: null, acknowledged: false } }));
}));
router.post('/assets/:id/ack', h(async (req, res) => {
  const a = await prisma.asset.findUnique({ where: { id: req.params.id } });
  if (!a || a.assignedToId !== meEmp(req)) throw notFound();
  res.json(await prisma.asset.update({ where: { id: a.id }, data: { acknowledged: true } }));
}));
router.post('/assets/:id/return', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN'), h(async (req, res) => {
  await audit(me(req), 'ASSET_RETURN', 'Asset', req.params.id);
  res.json(await prisma.asset.update({ where: { id: req.params.id }, data: { status: 'AVAILABLE', assignedToId: null, returnedOn: today(), acknowledged: false } }));
}));

// ================= Exit & F&F =================
const CLEARANCE = ['IT: return laptop, revoke accounts', 'Admin: ID card, access card', 'Finance: dues and advances', 'Manager: knowledge transfer'];
router.post('/exit/resign', h(async (req, res) => {
  const empId = meEmp(req);
  const b = z.object({ reason: z.string().min(5), lastWorkingDay: z.string().optional() }).parse(req.body);
  if (await prisma.exitCase.findUnique({ where: { empId } })) throw bad('You already have an exit case');
  const s = await settings();
  const lwd = b.lastWorkingDay ?? addDays(today(), s.noticePeriodDays);
  if (lwd < today()) throw bad('Last working day cannot be in the past');
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
  const c = await prisma.exitCase.create({ data: { empId, resignDate: today(), lastWorkingDay: lwd, reason: b.reason, clearance: JSON.stringify(CLEARANCE.map((t) => ({ item: t, done: false }))) } });
  const r = await createRequest({ type: 'RESIGNATION', requesterId: empId, summary: `${emp.name}: resignation, LWD ${lwd}`, payload: { exitId: c.id }, refId: c.id });
  await prisma.exitCase.update({ where: { id: c.id }, data: { requestId: r.id } });
  res.json({ ...c, requestId: r.id });
}));
registerHandler('RESIGNATION', {
  async onApprove(req) {
    const { exitId } = JSON.parse(req.payload);
    const c = await prisma.exitCase.update({ where: { id: exitId }, data: { status: 'CLEARANCE' } });
    await prisma.employee.update({ where: { id: c.empId }, data: { status: 'NOTICE', exitDate: c.lastWorkingDay } });
    await prisma.lifecycleEvent.create({ data: { empId: c.empId, type: 'EXIT', detail: `Resignation accepted, LWD ${c.lastWorkingDay}`, effective: c.lastWorkingDay } });
    const allocs = await prisma.allocation.findMany({ where: { empId: c.empId, status: 'ACTIVE' }, include: { contract: true } });
    for (const a of allocs) {
      const cu = await prisma.user.findMany({ where: { clientId: a.contract.clientId } });
      for (const u of cu) await prisma.notification.create({ data: { userId: u.id, title: 'A deployed resource has resigned', body: 'ADRS will propose a replacement.', link: '/resources' } });
    }
    await notifyRole(['HR_HEAD', 'HR_EXEC'], 'Resignation accepted — clearance started', undefined, '/exit');
  },
  async onReject(req) {
    const { exitId } = JSON.parse(req.payload);
    await prisma.exitCase.delete({ where: { id: exitId } }).catch(() => null);
  },
});
router.get('/exit', h(async (req, res) => {
  const u = me(req);
  const rows = await prisma.exitCase.findMany({ where: R.HR_ANY.includes(u.role) ? {} : { empId: meEmp(req) }, orderBy: { createdAt: 'desc' } });
  const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.empId) } }, select: { id: true, name: true, empCode: true } });
  res.json(rows.map((r) => ({ ...r, clearance: JSON.parse(r.clearance), fnf: r.fnf ? JSON.parse(r.fnf) : null, employee: emps.find((e) => e.id === r.empId) })));
}));
router.patch('/exit/:id/clearance', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN', 'FINANCE'), h(async (req, res) => {
  const b = z.object({ index: z.number().int().min(0), done: z.boolean() }).parse(req.body);
  const c = await prisma.exitCase.findUnique({ where: { id: req.params.id } });
  if (!c) throw notFound();
  const list = JSON.parse(c.clearance);
  if (!list[b.index]) throw bad('Bad item');
  list[b.index].done = b.done;
  list[b.index].by = me(req).email;
  res.json(await prisma.exitCase.update({ where: { id: c.id }, data: { clearance: JSON.stringify(list), status: list.every((x: any) => x.done) && c.status === 'CLEARANCE' ? 'FNF_PENDING' : c.status } }));
}));
router.post('/exit/:id/interview', requireRoles(...R.HR_MANAGE), h(async (req, res) => res.json(await prisma.exitCase.update({ where: { id: req.params.id }, data: { interview: JSON.stringify(req.body) } }))));

/** Full & final computation (Spec 5.7 step 5). Components are illustrative defaults; validate with Finance/HR policy. */
async function computeFnf(c: { empId: string; lastWorkingDay: string; resignDate: string }) {
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: c.empId } });
  const st = await prisma.salaryStructure.findFirst({ where: { empId: c.empId }, orderBy: { effectiveFrom: 'desc' } });
  if (!st) throw bad('No salary structure for this employee');
  const cfg = (await settings()) as any;
  const b = breakup(st, cfg);
  const lwdMonth = c.lastWorkingDay.slice(0, 7);
  const paidAlready = await prisma.payslip.count({ where: { empId: c.empId, period: lwdMonth } });
  const dim = daysInMonth(lwdMonth);
  const workedDays = Number(c.lastWorkingDay.slice(8));
  const salary = paidAlready ? 0 : round(((b.gross + b.variable) * workedDays) / dim);
  const el = await prisma.leaveType.findUnique({ where: { code: 'EL' } });
  const bal = el ? await prisma.leaveBalance.findUnique({ where: { empId_typeId_year: { empId: c.empId, typeId: el.id, year: Number(c.lastWorkingDay.slice(0, 4)) } } }) : null;
  const elDays = Math.max(0, (bal?.allocated ?? 0) - (bal?.used ?? 0));
  const encash = round((elDays * b.basic) / 30);
  const years = (+new Date(c.lastWorkingDay) - +new Date(emp.doj)) / (365.25 * 86400000);
  const gratuity = years >= 5 ? round((15 / 26) * b.basic * Math.floor(years + 0.5)) : 0; // rounded to completed years, ≥6 months rounds up
  const served = diffDays(c.resignDate, c.lastWorkingDay);
  const shortfall = Math.max(0, cfg.noticePeriodDays - served);
  const noticeRecovery = round((shortfall * (b.gross + b.variable)) / 30);
  const loans = await prisma.loan.findMany({ where: { empId: c.empId, status: 'ACTIVE' } });
  const loanRecovery = round(loans.reduce((a, l) => a + l.balance, 0));
  const reimb = (await prisma.reimbursement.aggregate({ _sum: { amount: true }, where: { empId: c.empId, status: 'APPROVED' } }))._sum.amount ?? 0;
  const earnings = [{ name: 'Salary for final month', amount: salary }, { name: `Leave encashment (${elDays} EL days)`, amount: encash }, { name: 'Gratuity', amount: gratuity }, { name: 'Pending reimbursements', amount: reimb }];
  const recoveries = [{ name: `Notice-period shortfall (${shortfall} days)`, amount: noticeRecovery }, { name: 'Loan / advance balance', amount: loanRecovery }];
  const total = round(earnings.reduce((a, x) => a + x.amount, 0) - recoveries.reduce((a, x) => a + x.amount, 0));
  return { earnings, recoveries, net: total, note: 'TDS on F&F to be applied by payroll; bonus not included.' };
}
router.get('/exit/:id/fnf', requireRoles(...R.PAYROLL), h(async (req, res) => {
  const c = await prisma.exitCase.findUnique({ where: { id: req.params.id } });
  if (!c) throw notFound();
  const f = await computeFnf(c);
  await prisma.exitCase.update({ where: { id: c.id }, data: { fnf: JSON.stringify(f) } });
  res.json(f);
}));
router.post('/exit/:id/settle', requireRoles('SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  const c = await prisma.exitCase.findUnique({ where: { id: req.params.id } });
  if (!c) throw notFound();
  if (c.status !== 'FNF_PENDING') throw bad('Clearance must be complete first (status FNF_PENDING)');
  if (!c.fnf) throw bad('Compute F&F first');
  await prisma.exitCase.update({ where: { id: c.id }, data: { status: 'SETTLED' } });
  await audit(me(req), 'FNF_SETTLED', 'ExitCase', c.id, undefined, JSON.parse(c.fnf));
  await closeDueExits();
  res.json({ ok: true });
}));
/** Access disabled on last working day once settled (Spec 5.7 step 7). Also run by the daily job. */
export async function closeDueExits() {
  const due = await prisma.exitCase.findMany({ where: { status: 'SETTLED', lastWorkingDay: { lte: today() } } });
  for (const c of due) {
    await prisma.employee.update({ where: { id: c.empId }, data: { status: 'EXITED' } });
    await prisma.user.updateMany({ where: { employeeId: c.empId }, data: { status: 'INACTIVE' } });
    await prisma.allocation.updateMany({ where: { empId: c.empId, status: 'ACTIVE' }, data: { status: 'ENDED', endDate: c.lastWorkingDay } });
    await prisma.exitCase.update({ where: { id: c.id }, data: { status: 'CLOSED' } });
  }
  return due.length;
}
void monthRange;
