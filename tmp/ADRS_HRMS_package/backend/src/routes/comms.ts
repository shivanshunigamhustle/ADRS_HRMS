// Approval inbox, helpdesk, announcements, notifications, dashboards
import { Router } from 'express';
import { z } from 'zod';
import { prisma, h, bad, forbidden, notFound, R, audit, today, notifyRole, notifyUser, PANEL, monthRange, addDays } from '../core.js';
import { auth, requireRoles, me, meEmp, hasReports, subordinates } from '../auth.js';
import { actOnRequest, inbox, describeChain, cancelRequest } from '../approvals.js';
import { monthStatuses, monthStatusesBulk } from './attendance.js';

export const router = Router();
router.use(auth);

// Brevo Inbound Parsing webhook. This route is intentionally public because
// Brevo calls it without an app login token; protect it with a secret query
// parameter/header configured in BREVO_INBOUND_SECRET.
export const inboundRouter = Router();
inboundRouter.post('/webhooks/brevo/inbound', h(async (req, res) => {
  const secret = process.env.BREVO_INBOUND_SECRET?.trim();
  const supplied = String(req.query.token || req.header('x-brevo-inbound-secret') || '');
  if (!secret || supplied !== secret) return res.status(401).json({ error: 'Unauthorized webhook' });
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  let created = 0;
  for (const item of items) {
    const from = String(item?.From?.Address || item?.from?.address || '').toLowerCase().trim();
    if (!from) continue;
    const employee = await prisma.employee.findFirst({ where: { email: from }, select: { name: true, empCode: true } });
    const text = String(item?.ExtractedMarkdownMessage || item?.RawTextBody || item?.RawHtmlBody || '').replace(/<[^>]*>/g, '').trim().slice(0, 3000);
    const subject = String(item?.Subject || 'Employee email reply').trim();
    const body = `${employee ? `${employee.name} (${employee.empCode})` : from} replied: ${text || '[No message text]'}`;
    await notifyRole(['SUPER_ADMIN'], subject, body, '/notifications');
    created++;
  }
  res.json({ ok: true, created });
}));

async function addApprovalActors(rows: any[]) {
  const ids = [...new Set(rows.flatMap((r) => (r.steps ?? []).map((s: any) => s.actedById).filter(Boolean)))];
  if (!ids.length) return rows;
  const [users, admins] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids as string[] } }, include: { employee: { select: { name: true, empCode: true } } } }),
    prisma.user.findMany({ where: { role: 'SUPER_ADMIN' }, select: { id: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  const adminNo = new Map(admins.map((u, i) => [u.id, `SA-${String(i + 1).padStart(3, '0')}`]));
  return rows.map((r) => ({
    ...r,
    steps: (r.steps ?? []).map((s: any) => {
      const u = s.actedById ? byId.get(s.actedById) : null;
      return { ...s, actedBy: u ? { name: u.employee?.name ?? u.email, number: u.employee?.empCode ?? adminNo.get(u.id) ?? 'SA-ADMIN', email: u.email } : null };
    }),
  }));
}

// ============ approvals ============
router.get(
  '/approvals/inbox',
  h(async (req, res) => {
    const steps = await inbox(me(req));
    const emps = await prisma.employee.findMany({ where: { id: { in: steps.map((s) => s.request.requesterId) } }, select: { id: true, name: true, empCode: true } });
    res.json(steps.map((s) => ({ stepId: s.id, level: s.level, dueAt: s.dueAt, request: { ...s.request, payload: JSON.parse(s.request.payload), requester: emps.find((e) => e.id === s.request.requesterId) } })));
  }),
);
router.get(
  '/approvals/mine',
  h(async (req, res) => {
    const rows = await prisma.request.findMany({ where: { requesterId: meEmp(req) }, include: { steps: { orderBy: { stepNo: 'asc' } } }, orderBy: { createdAt: 'desc' }, take: 100 });
    res.json(await addApprovalActors(rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) }))));
  }),
);
router.get(
  '/approvals/history',
  h(async (req, res) => {
    const u = me(req);
    const steps = await prisma.approvalStep.findMany({ where: { actedById: u.userId }, include: { request: true }, orderBy: { actedAt: 'desc' }, take: 100 });
    const rows = steps.map((s) => ({ level: s.level, status: s.status, comment: s.comment, actedAt: s.actedAt, actedById: s.actedById, steps: [{ ...s, actedById: s.actedById }], summary: s.request.summary, type: s.request.type, requestStatus: s.request.status }));
    const enriched = await addApprovalActors(rows);
    res.json(enriched.map((r) => ({ ...r, actedBy: r.steps[0]?.actedBy })));
  }),
);
router.get(
  '/approvals/all',
  requireRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD'),
  h(async (req, res) => {
    const rows = await prisma.request.findMany({ where: req.query.status ? { status: String(req.query.status) } : {}, include: { steps: { orderBy: { stepNo: 'asc' } } }, orderBy: { createdAt: 'desc' }, take: 200 });
    const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.requesterId) } }, select: { id: true, name: true } });
    res.json(await addApprovalActors(rows.map((r) => ({ ...r, payload: undefined, requester: emps.find((e) => e.id === r.requesterId)?.name }))));
  }),
);
router.get('/approvals/:id/chain', h(async (req, res) => res.json(await describeChain(req.params.id))));
router.post(
  '/approvals/:id/act',
  h(async (req, res) => {
    const b = z.object({ action: z.enum(['APPROVE', 'REJECT', 'RETURN']), comment: z.string().optional() }).parse(req.body);
    res.json(await actOnRequest(me(req), req.params.id, b.action, b.comment));
  }),
);
router.post(
  '/approvals/:id/cancel',
  h(async (req, res) => {
    const r = await prisma.request.findUnique({ where: { id: req.params.id } });
    if (!r || r.requesterId !== meEmp(req)) throw notFound();
    await cancelRequest(r.id);
    res.json({ ok: true });
  }),
);
// my effective approval chain (Spec 3.4 /me/approval-chain)
router.get(
  '/me/approval-chain',
  h(async (req, res) => {
    const { managerChain } = await import('../auth.js');
    const ids = await managerChain(meEmp(req));
    const emps = await prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    res.json(ids.map((id, i) => ({ level: `L${i + 1}`, ...emps.find((e) => e.id === id) })));
  }),
);
router.get(
  '/approvals/delegations',
  h(async (req, res) => res.json(await prisma.delegation.findMany({ where: { fromId: meEmp(req) }, orderBy: { start: 'desc' } }))),
);
router.post(
  '/approvals/delegations',
  h(async (req, res) => {
    const b = z.object({ toId: z.string(), start: z.string(), end: z.string() }).parse(req.body);
    if (b.end < b.start) throw bad('End before start');
    if (b.toId === meEmp(req)) throw bad('Cannot delegate to yourself');
    res.json(await prisma.delegation.create({ data: { ...b, fromId: meEmp(req) } }));
  }),
);
router.delete('/approvals/delegations/:id', h(async (req, res) => { await prisma.delegation.deleteMany({ where: { id: req.params.id, fromId: meEmp(req) } }); res.json({ ok: true }); }));

// ============ notifications ============
router.get('/notifications', h(async (req, res) => {
  const rows = await prisma.notification.findMany({ where: { userId: me(req).userId }, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json({ unread: rows.filter((r) => !r.read).length, items: rows });
}));
router.post('/notifications/read', h(async (req, res) => {
  await prisma.notification.updateMany({ where: { userId: me(req).userId, ...(req.body?.id ? { id: req.body.id } : {}) }, data: { read: true } });
  res.json({ ok: true });
}));

// ============ announcements & policies ============
router.get(
  '/announcements',
  h(async (req, res) => {
    const u = me(req);
    const aud = u.panel === 'client' ? ['ALL', 'CLIENTS'] : ['ALL', 'EMPLOYEES'];
    const rows = await prisma.announcement.findMany({ where: R.ADMIN_ANY.includes(u.role) || R.HR_ANY.includes(u.role) ? {} : { audience: { in: aud } }, orderBy: { createdAt: 'desc' }, take: 50 });
    const acks = await prisma.announcementAck.findMany({ where: { userId: u.userId } });
    const counts = await prisma.announcementAck.groupBy({ by: ['announcementId'], _count: true });
    res.json(rows.map((a) => ({ ...a, acknowledged: acks.some((k) => k.announcementId === a.id), ackCount: counts.find((c) => c.announcementId === a.id)?._count ?? 0 })));
  }),
);
router.post(
  '/announcements',
  requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'),
  h(async (req, res) => {
    const b = z.object({ title: z.string().min(3), body: z.string().min(3), audience: z.enum(['ALL', 'EMPLOYEES', 'CLIENTS']).default('ALL'), mustAck: z.boolean().default(false) }).parse(req.body);
    const a = await prisma.announcement.create({ data: { ...b, createdBy: me(req).email } });
    const users = await prisma.user.findMany({ where: { status: 'ACTIVE', ...(b.audience === 'CLIENTS' ? { clientId: { not: null } } : b.audience === 'EMPLOYEES' ? { employeeId: { not: null } } : {}) } });
    for (const u of users) await notifyUser(u.id, `📢 ${b.title}`, undefined, '/announcements');
    await audit(me(req), 'CREATE', 'Announcement', a.id, undefined, a);
    res.json(a);
  }),
);
router.post('/announcements/:id/ack', h(async (req, res) => {
  await prisma.announcementAck.upsert({ where: { announcementId_userId: { announcementId: req.params.id, userId: me(req).userId } }, update: {}, create: { announcementId: req.params.id, userId: me(req).userId } });
  res.json({ ok: true });
}));

// ============ helpdesk & grievance (Spec 6.9) ============
const SLA_HOURS: Record<string, number> = { URGENT: 4, HIGH: 8, MEDIUM: 24, LOW: 72 };
const HR_DESK = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'];
const CATEGORIES = ['Payroll', 'Leave', 'IT', 'Admin', 'Policy', 'Client issue', 'Grievance', 'POSH'];
router.get('/tickets/categories', (_q, res) => res.json(CATEGORIES));
router.get(
  '/tickets',
  h(async (req, res) => {
    const u = me(req);
    const where: any = HR_DESK.includes(u.role) ? {} : u.role === 'IT_ADMIN' ? { category: { in: ['IT', 'Admin'] } } : { raisedById: u.userId };
    if (HR_DESK.includes(u.role) && u.role !== 'SUPER_ADMIN' && u.role !== 'HR_HEAD') where.restricted = false; // POSH restricted to HR Head/Admin
    const rows = await prisma.ticket.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
    const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.raisedById) } }, include: { employee: true } });
    res.json(rows.map((t) => ({ ...t, raisedBy: t.anonymous && u.userId !== t.raisedById ? 'Anonymous' : users.find((x) => x.id === t.raisedById)?.employee?.name ?? users.find((x) => x.id === t.raisedById)?.email, slaBreached: !['RESOLVED', 'CLOSED'].includes(t.status) && t.slaDue < new Date() })));
  }),
);
router.post(
  '/tickets',
  h(async (req, res) => {
    const b = z.object({ category: z.string(), priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'), subject: z.string().min(3), body: z.string().min(3), anonymous: z.boolean().default(false) }).parse(req.body);
    if (b.anonymous && me(req).panel === 'client') throw bad('Anonymous tickets are for employee grievances');
    const restricted = b.category === 'POSH';
    const t = await prisma.ticket.create({ data: { ...b, restricted, raisedById: me(req).userId, slaDue: new Date(Date.now() + SLA_HOURS[b.priority] * 3600_000) } });
    await notifyRole(restricted ? ['HR_HEAD'] : b.category === 'IT' ? ['IT_ADMIN', 'HR_EXEC'] : ['HR_EXEC', 'HR_HEAD'], `New ticket: ${b.subject}`, b.anonymous ? undefined : b.category, '/tickets');
    res.json(t);
  }),
);
router.get(
  '/tickets/:id',
  h(async (req, res) => {
    const u = me(req);
    const t = await prisma.ticket.findUnique({ where: { id: req.params.id }, include: { comments: { orderBy: { createdAt: 'asc' } } } });
    if (!t) throw notFound();
    const staff = HR_DESK.includes(u.role) || (u.role === 'IT_ADMIN' && ['IT', 'Admin'].includes(t.category));
    if (t.raisedById !== u.userId && !staff) throw forbidden();
    if (t.restricted && t.raisedById !== u.userId && !['SUPER_ADMIN', 'HR_HEAD'].includes(u.role)) throw forbidden('Restricted case');
    res.json(t);
  }),
);
router.post(
  '/tickets/:id/comments',
  h(async (req, res) => {
    const u = me(req);
    const t = await prisma.ticket.findUnique({ where: { id: req.params.id } });
    if (!t) throw notFound();
    const staff = HR_DESK.includes(u.role) || u.role === 'IT_ADMIN';
    if (t.raisedById !== u.userId && !staff) throw forbidden();
    const body = z.object({ body: z.string().min(1) }).parse(req.body).body;
    const name = t.anonymous && t.raisedById === u.userId ? 'Anonymous' : u.email;
    const c = await prisma.ticketComment.create({ data: { ticketId: t.id, userId: u.userId, userName: name, body } });
    if (t.raisedById !== u.userId) await notifyUser(t.raisedById, `Update on ticket: ${t.subject}`, body, '/tickets');
    res.json(c);
  }),
);
router.patch(
  '/tickets/:id',
  h(async (req, res) => {
    const u = me(req);
    const t = await prisma.ticket.findUnique({ where: { id: req.params.id } });
    if (!t) throw notFound();
    const staff = HR_DESK.includes(u.role) || (u.role === 'IT_ADMIN' && ['IT', 'Admin'].includes(t.category));
    const b = z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']) }).parse(req.body);
    if (!staff && !(t.raisedById === u.userId && b.status === 'CLOSED')) throw forbidden();
    const up = await prisma.ticket.update({ where: { id: t.id }, data: { status: b.status, resolvedAt: ['RESOLVED', 'CLOSED'].includes(b.status) ? new Date() : null, assigneeId: staff ? u.userId : t.assigneeId } });
    await notifyUser(t.raisedById, `Ticket ${b.status.toLowerCase().replace('_', ' ')}: ${t.subject}`, undefined, '/tickets');
    res.json(up);
  }),
);

// ============ dashboards ============
router.get(
  '/dashboard',
  h(async (req, res) => {
    const u = me(req);
    const t = today();
    const month = t.slice(0, 7);
    if (u.panel === 'admin' || u.panel === 'hr') {
      const emps = await prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, select: { id: true, doj: true, probationEnd: true, confirmedOn: true, departmentId: true, status: true } });
      const map = await monthStatusesBulk(emps.map((e) => e.id), month);
      const count = (s: string) => emps.filter((e) => map.get(e.id)?.find((d) => d.date === t)?.status === s).length;
      const [pendingApprovals, openTickets, openReqs, joinersToday, onboarding, exited, runs, locks, clients, slaBreached, pendingTs, deptRows, last90, leaveSummary, upcomingHolidays] = await Promise.all([
        prisma.request.count({ where: { status: 'PENDING' } }),
        prisma.ticket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
        prisma.requisition.count({ where: { status: 'OPEN' } }),
        prisma.employee.count({ where: { doj: t } }),
        prisma.onboardingTask.count({ where: { status: 'OPEN' } }),
        prisma.employee.count({ where: { status: 'EXITED', exitDate: { gte: addDays(t, -365) } } }),
        prisma.payrollRun.findFirst({ orderBy: { period: 'desc' }, include: { payslips: { select: { gross: true, net: true } } } }),
        prisma.attendanceLock.findUnique({ where: { month } }),
        prisma.client.count({ where: { status: 'ACTIVE' } }),
        prisma.ticket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] }, slaDue: { lt: new Date() } } }),
        prisma.timesheet.count({ where: { status: { in: ['SUBMITTED', 'PENDING_CLIENT'] } } }),
        prisma.department.findMany({ include: { _count: { select: { employees: true } } } }),
        prisma.leaveRequest.count({ where: { status: 'PENDING' } }),
        prisma.leaveRequest.aggregate({ where: { status: 'APPROVED', fromDate: { gte: `${month}-01`, lte: `${month}-31` } }, _count: { _all: true }, _sum: { days: true } }),
        prisma.holiday.findMany({ where: { date: { gte: t } }, orderBy: { date: 'asc' }, take: 3 }),
      ]);
      const deployed = await prisma.allocation.count({ where: { status: 'ACTIVE' } });
      res.json({
        headcount: emps.length,
        attritionPct: emps.length ? Math.round((exited / (emps.length + exited)) * 1000) / 10 : 0,
        presentToday: count('PRESENT'), onLeaveToday: count('ON_LEAVE') + count('LWP'), notMarkedToday: count('NOT_MARKED'),
        pendingApprovals, pendingLeaves: last90, openTickets, slaBreached, openRequisitions: openReqs, joinersToday, openOnboardingTasks: onboarding,
        latestPayroll: runs ? { period: runs.period, status: runs.status, totalGross: runs.payslips.reduce((a, p) => a + p.gross, 0), totalNet: runs.payslips.reduce((a, p) => a + p.net, 0), employees: runs.payslips.length } : null,
        leaveSummary: { requests: leaveSummary._count._all, days: leaveSummary._sum.days ?? 0 }, upcomingHolidays,
        attendanceLocked: !!locks, activeClients: clients, deployedResources: deployed, pendingTimesheets: pendingTs,
        byDepartment: deptRows.map((d) => ({ name: d.name, count: d._count.employees })),
        probationDue: emps.filter((e) => e.probationEnd && !e.confirmedOn && e.probationEnd <= addDays(t, 30)).length,
      });
    } else if (u.panel === 'employee' && u.empId) {
      const [leaveBal, pend, tasks, holidays, announcements, onb, team, attendanceDays, workLogsThisMonth, latestTimesheet, latestPayslip] = await Promise.all([
        prisma.leaveBalance.findMany({ where: { empId: u.empId, year: new Date().getFullYear() } }),
        prisma.request.count({ where: { requesterId: u.empId, status: 'PENDING' } }),
        prisma.task.findMany({ where: { assigneeId: u.empId, status: { in: ['ASSIGNED', 'IN_PROGRESS', 'REOPENED', 'BLOCKED', 'ON_HOLD'] } }, orderBy: { dueDate: 'asc' }, take: 8 }),
        prisma.holiday.findMany({ where: { date: { gte: t } }, orderBy: { date: 'asc' }, take: 3 }),
        prisma.announcement.findMany({ where: { audience: { in: ['ALL', 'EMPLOYEES'] } }, orderBy: { createdAt: 'desc' }, take: 3 }),
        prisma.onboardingTask.findMany({ where: { empId: u.empId, owner: 'EMPLOYEE', status: 'OPEN' } }),
        hasReports(u.empId),
        monthStatuses(u.empId, month),
        prisma.workLog.count({ where: { empId: u.empId, date: { gte: `${month}-01`, lte: `${month}-31` } } }),
        prisma.timesheet.findFirst({ where: { empId: u.empId }, orderBy: { weekStart: 'desc' } }),
        prisma.payslip.findFirst({ where: { empId: u.empId }, orderBy: { period: 'desc' }, select: { period: true, net: true } }),
      ]);
      const approver = team;
      const pendingForMe = approver ? (await (await import('../approvals.js')).inbox(u)).length : 0;
      const subs = approver ? await subordinates(u.empId) : [];
      const missingLogs = approver ? await prisma.workLog.count({ where: { empId: { in: subs }, status: 'SUBMITTED' } }) : 0;
      const attendanceSummary: Record<string, number> = {};
      attendanceDays.forEach((d) => (attendanceSummary[d.status] = (attendanceSummary[d.status] || 0) + 1));
      const todayAttendance = attendanceDays.find((d) => d.date === t);
      res.json({
        leaveBalance: leaveBal.reduce((a, b) => a + b.allocated - b.used, 0), pendingRequests: pend, tasks, holidays, announcements, onboarding: onb,
        isApprover: approver, pendingForMe, teamSize: subs.length, logsToReview: missingLogs,
        attendanceToday: todayAttendance ?? { date: t, status: 'NOT_MARKED', hours: 0 }, attendanceSummary, workLogsThisMonth,
        latestTimesheet, latestPayslip,
      });
    } else res.json({});
  }),
);

void PANEL; void monthRange;
