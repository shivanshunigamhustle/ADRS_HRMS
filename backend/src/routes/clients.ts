// Clients, contracts, allocations (HR/Admin side) and the Client panel (Spec 6.11, 4.4)
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma, h, bad, forbidden, notFound, R, audit, today, addDays, notifyRole, notifyEmp, diffDays, weekStartOf } from '../core.js';
import { auth, requireRoles, me } from '../auth.js';
import { tempPassword, emailCredentials } from './employees.js';

export const router = Router();
router.use(auth);
const HR_CLIENT = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'];
const clientIdOf = (req: any) => {
  const u = me(req);
  if (!u.clientId) throw forbidden('Client account required');
  return u.clientId;
};

// ============ staff side ============
router.get(
  '/clients',
  requireRoles(...R.HR_ANY, 'IT_ADMIN'),
  h(async (_q, res) => {
    const rows = await prisma.client.findMany({ include: { contracts: { include: { allocations: { where: { status: 'ACTIVE' } } } }, users: { select: { id: true, email: true, role: true, status: true } } }, orderBy: { name: 'asc' } });
    res.json(rows.map((c) => ({ ...c, activeResources: c.contracts.reduce((a, k) => a + k.allocations.length, 0) })));
  }),
);
router.post(
  '/clients',
  requireRoles(...HR_CLIENT),
  h(async (req, res) => {
    const b = z.object({ name: z.string().min(2), gstin: z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/, 'Invalid GSTIN').optional().or(z.literal('')), industry: z.string().optional(), address: z.string().optional(), accountManagerId: z.string().optional().nullable() }).parse(req.body);
    const c = await prisma.client.create({ data: { ...b, gstin: b.gstin || null } });
    await audit(me(req), 'CREATE', 'Client', c.id, undefined, c);
    res.json(c);
  }),
);
router.post(
  '/clients/:id/users',
  requireRoles(...HR_CLIENT),
  h(async (req, res) => {
    const b = z.object({ email: z.string().email(), role: z.enum(['CLIENT_ADMIN', 'CLIENT_APPROVER']).default('CLIENT_APPROVER') }).parse(req.body);
    if (await prisma.user.findUnique({ where: { email: b.email.toLowerCase() } })) throw bad('Email already in use');
    const pw = tempPassword();
    const u = await prisma.user.create({ data: { email: b.email.toLowerCase(), passwordHash: await bcrypt.hash(pw, 10), role: b.role, clientId: req.params.id, mustChangePassword: true } });
    await audit(me(req), 'CREATE', 'ClientUser', u.id, undefined, { email: u.email });
    res.json({ id: u.id, email: u.email, tempPassword: pw, emailed: await emailCredentials(u.email, u.role, pw) });
  }),
);
router.get('/contracts', requireRoles(...R.HR_ANY), h(async (_q, res) => res.json(await prisma.contract.findMany({ include: { client: true }, orderBy: { endDate: 'asc' } }))));
router.post(
  '/contracts',
  requireRoles(...HR_CLIENT),
  h(async (req, res) => {
    const b = z.object({ clientId: z.string(), title: z.string().min(2), type: z.enum(['T&M', 'FIXED', 'MANAGED']).default('T&M'), startDate: z.string(), endDate: z.string(), billingCycle: z.string().default('MONTHLY'), autoApproveDays: z.number().int().positive().optional().nullable(), poNumber: z.string().optional(), slaTerms: z.string().optional(), noticeDays: z.number().int().default(30) }).parse(req.body);
    if (b.endDate < b.startDate) throw bad('End date before start date');
    const c = await prisma.contract.create({ data: b });
    await audit(me(req), 'CREATE', 'Contract', c.id, undefined, c);
    res.json(c);
  }),
);
router.get(
  '/allocations',
  requireRoles(...R.HR_ANY),
  h(async (_q, res) => {
    const rows = await prisma.allocation.findMany({ include: { employee: { select: { id: true, name: true, empCode: true } }, contract: { include: { client: true } } }, orderBy: { startDate: 'desc' } });
    const full = ['SUPER_ADMIN', 'FINANCE', 'HR_HEAD'].includes(me(_q as any).role); // margin data restricted (Spec 6.11)
    res.json(rows.map((a) => ({ ...a, billRate: full ? a.billRate : undefined, costRate: full ? a.costRate : undefined })));
  }),
);
router.post(
  '/allocations',
  requireRoles(...HR_CLIENT),
  h(async (req, res) => {
    const b = z.object({ empId: z.string(), contractId: z.string(), role: z.string().min(2), pct: z.number().int().min(1).max(100).default(100), startDate: z.string(), endDate: z.string().optional().nullable(), billRate: z.number().min(0).default(0), costRate: z.number().min(0).default(0) }).parse(req.body);
    const sum = await prisma.allocation.aggregate({ _sum: { pct: true }, where: { empId: b.empId, status: 'ACTIVE' } });
    if ((sum._sum.pct ?? 0) + b.pct > 100) throw bad(`Employee is already ${sum._sum.pct}% allocated; total cannot exceed 100%`);
    const a = await prisma.allocation.create({ data: b });
    await notifyEmp(b.empId, 'You have been allocated to a client engagement', b.role, '/profile');
    await audit(me(req), 'CREATE', 'Allocation', a.id, undefined, a);
    res.json(a);
  }),
);
router.post(
  '/allocations/:id/end',
  requireRoles(...HR_CLIENT),
  h(async (req, res) => {
    const a = await prisma.allocation.update({ where: { id: req.params.id }, data: { status: 'ENDED', endDate: today() } });
    await audit(me(req), 'END_ALLOCATION', 'Allocation', a.id);
    res.json(a);
  }),
);
// skill-based bench search (Spec HR-05)
router.get(
  '/resources/bench',
  requireRoles(...R.HR_ANY),
  h(async (req, res) => {
    const q = String(req.query.skill || '').toLowerCase();
    const emps = await prisma.employee.findMany({ where: { status: 'ACTIVE' }, include: { designation: true } });
    const alloc = await prisma.allocation.groupBy({ by: ['empId'], where: { status: 'ACTIVE' }, _sum: { pct: true } });
    res.json(
      emps
        .map((e) => ({ id: e.id, empCode: e.empCode, name: e.name, designation: e.designation?.name, skills: e.skills, allocated: alloc.find((a) => a.empId === e.id)?._sum.pct ?? 0 }))
        .filter((e) => e.allocated < 100 && (!q || (e.skills ?? '').toLowerCase().includes(q))),
    );
  }),
);
router.get(
  '/resource-requests',
  requireRoles(...R.HR_ANY),
  h(async (_q, res) => {
    const rows = await prisma.resourceRequest.findMany({ orderBy: { createdAt: 'desc' } });
    const cl = await prisma.client.findMany();
    res.json(rows.map((r) => ({ ...r, client: cl.find((c) => c.id === r.clientId)?.name })));
  }),
);
router.patch(
  '/resource-requests/:id',
  requireRoles(...HR_CLIENT),
  h(async (req, res) => {
    const b = z.object({ status: z.enum(['OPEN', 'SHORTLISTING', 'SHARED', 'CLOSED', 'REJECTED']), notes: z.string().optional() }).parse(req.body);
    res.json(await prisma.resourceRequest.update({ where: { id: req.params.id }, data: b }));
  }),
);
router.post(
  '/invoices/generate',
  requireRoles('SUPER_ADMIN', 'FINANCE', 'HR_HEAD'),
  h(async (req, res) => {
    const b = z.object({ clientId: z.string(), period: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.body);
    const ts = await prisma.timesheet.findMany({ where: { clientId: b.clientId, status: 'APPROVED', weekStart: { startsWith: b.period } } });
    if (!ts.length) throw bad('No client-approved timesheets for that period');
    const allocs = await prisma.allocation.findMany({ where: { contract: { clientId: b.clientId } } });
    let amount = 0;
    let hours = 0;
    for (const t of ts) {
      const rate = allocs.find((a) => a.empId === t.empId)?.billRate ?? 0;
      amount += t.billableHours * rate;
      hours += t.billableHours;
    }
    const inv = await prisma.invoice.create({ data: { clientId: b.clientId, period: b.period, hours, amount } });
    await audit(me(req), 'INVOICE_DRAFT', 'Invoice', inv.id, undefined, inv);
    res.json(inv);
  }),
);
router.get('/invoices', requireRoles('SUPER_ADMIN', 'FINANCE', 'HR_HEAD', 'ADMIN_VIEWER'), h(async (_q, res) => res.json(await prisma.invoice.findMany({ orderBy: { createdAt: 'desc' } }))));
router.patch('/invoices/:id', requireRoles('SUPER_ADMIN', 'FINANCE'), h(async (req, res) => res.json(await prisma.invoice.update({ where: { id: req.params.id }, data: { status: z.enum(['DRAFT', 'SENT', 'PAID']).parse(req.body.status) } }))));

// ============ client portal ============
const C = Router();
C.use(requireRoles(...R.CLIENT));
router.use('/client', C);

C.get(
  '/dashboard',
  h(async (req, res) => {
    const clientId = clientIdOf(req);
    const [contracts, allocs, pendingTs, tickets, invoices] = await Promise.all([
      prisma.contract.findMany({ where: { clientId } }),
      prisma.allocation.findMany({ where: { status: 'ACTIVE', contract: { clientId } } }),
      prisma.timesheet.count({ where: { clientId, status: 'PENDING_CLIENT' } }),
      prisma.ticket.count({ where: { raisedById: me(req).userId, status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      prisma.invoice.findMany({ where: { clientId, status: { not: 'PAID' } } }),
    ]);
    const t = today();
    res.json({
      activeEngagements: contracts.filter((c) => c.endDate >= t).length,
      deployedResources: allocs.length,
      pendingTimesheets: pendingTs,
      openTickets: tickets,
      invoicesDue: invoices.length,
      renewals: contracts.filter((c) => c.endDate >= t && diffDays(t, c.endDate) <= 60).map((c) => ({ title: c.title, endDate: c.endDate, daysLeft: diffDays(t, c.endDate) })),
    });
  }),
);

// Personal data and salary are NEVER selected here (Spec 9.3)
C.get(
  '/resources',
  h(async (req, res) => {
    const clientId = clientIdOf(req);
    const rows = await prisma.allocation.findMany({
      where: { contract: { clientId } },
      include: { employee: { select: { id: true, name: true, skills: true, designation: { select: { name: true } } } }, contract: { select: { title: true } } },
      orderBy: { startDate: 'desc' },
    });
    res.json(rows.map((a) => ({ id: a.id, empId: a.empId, name: a.employee.name, designation: a.employee.designation?.name, skills: a.employee.skills, role: a.role, engagement: a.contract.title, pct: a.pct, startDate: a.startDate, endDate: a.endDate, status: a.status })));
  }),
);
C.get(
  '/resources/:empId/attendance',
  h(async (req, res) => {
    const clientId = clientIdOf(req);
    const ok = await prisma.allocation.findFirst({ where: { empId: req.params.empId, contract: { clientId } } });
    if (!ok) throw forbidden();
    const month = String(req.query.month || today().slice(0, 7));
    const { monthStatuses } = await import('./attendance.js');
    const days = await monthStatuses(req.params.empId, month);
    // read-only: status only — no punch times, locations or IP
    res.json(days.map((d) => ({ date: d.date, status: d.status })));
  }),
);
C.get(
  '/work-summary',
  h(async (req, res) => {
    const clientId = clientIdOf(req);
    const ws = String(req.query.weekStart || weekStartOf(addDays(today(), -7)));
    const logs = await prisma.workLog.findMany({ where: { clientId, date: { gte: ws, lte: addDays(ws, 6) }, status: 'APPROVED' }, include: { employee: { select: { name: true } }, task: { select: { title: true, status: true } } } });
    res.json(logs.map((l) => ({ date: l.date, name: l.employee.name, task: l.task?.title ?? l.activity, hours: l.hours, status: l.task?.status ?? 'N/A' }))); // internal notes/blockers never shown
  }),
);

C.get(
  '/timesheets',
  h(async (req, res) => {
    const clientId = clientIdOf(req);
    const rows = await prisma.timesheet.findMany({ where: { clientId, status: { in: ['PENDING_CLIENT', 'APPROVED', 'REJECTED'] } }, orderBy: { weekStart: 'desc' }, take: 200 });
    const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.empId) } }, select: { id: true, name: true } });
    res.json(rows.map((r) => ({ ...r, lines: JSON.parse(r.lines).map((l: any) => ({ date: l.date, hours: l.hours, task: l.task })), employee: emps.find((e) => e.id === r.empId)?.name, tlComment: undefined })));
  }),
);
C.post(
  '/timesheets/decide',
  h(async (req, res) => {
    const clientId = clientIdOf(req);
    const b = z.object({ ids: z.array(z.string()).min(1), action: z.enum(['APPROVE', 'REJECT']), comment: z.string().optional() }).parse(req.body);
    if (b.action === 'REJECT' && !b.comment) throw bad('Please add remarks when rejecting');
    const rows = await prisma.timesheet.findMany({ where: { id: { in: b.ids }, clientId, status: 'PENDING_CLIENT' } });
    if (!rows.length) throw bad('No pending timesheets selected');
    for (const t of rows) {
      await prisma.timesheet.update({ where: { id: t.id }, data: { status: b.action === 'APPROVE' ? 'APPROVED' : 'REJECTED', clientComment: b.comment, decidedAt: new Date() } });
      await notifyEmp(t.empId, `Client ${b.action === 'APPROVE' ? 'approved' : 'rejected'} your timesheet ${t.weekStart}`, b.comment, '/timesheets');
      if (b.action === 'REJECT') await notifyRole(['HR_EXEC', 'HR_HEAD'], `Client rejected a timesheet (week ${t.weekStart})`, b.comment, '/timesheets');
    }
    await audit(me(req), `CLIENT_TIMESHEET_${b.action}`, 'Timesheet', undefined, undefined, { ids: rows.map((r) => r.id) });
    res.json({ updated: rows.length });
  }),
);

C.get('/contracts', h(async (req, res) => res.json(await prisma.contract.findMany({ where: { clientId: clientIdOf(req) }, orderBy: { endDate: 'asc' } }))));
C.get('/invoices', h(async (req, res) => res.json(await prisma.invoice.findMany({ where: { clientId: clientIdOf(req) }, orderBy: { createdAt: 'desc' } }))));

C.get('/resource-requests', h(async (req, res) => res.json(await prisma.resourceRequest.findMany({ where: { clientId: clientIdOf(req) }, orderBy: { createdAt: 'desc' } }))));
C.post(
  '/resource-requests',
  h(async (req, res) => {
    const clientId = clientIdOf(req);
    const b = z.object({ kind: z.enum(['NEW', 'REPLACEMENT', 'EXTENSION', 'RELEASE']).default('NEW'), title: z.string().min(3), skills: z.string().optional(), count: z.number().int().min(1).default(1), duration: z.string().optional(), budget: z.string().optional(), empId: z.string().optional(), notes: z.string().optional() }).parse(req.body);
    if (b.empId && !(await prisma.allocation.findFirst({ where: { empId: b.empId, contract: { clientId } } }))) throw forbidden('Resource is not on your engagement');
    const r = await prisma.resourceRequest.create({ data: { ...b, clientId, requestedBy: me(req).userId } });
    await notifyRole(['HR_HEAD', 'HR_EXEC'], `New ${b.kind.toLowerCase()} resource request: ${b.title}`, undefined, '/clients');
    res.json(r);
  }),
);

C.post(
  '/feedback',
  h(async (req, res) => {
    const clientId = clientIdOf(req);
    const b = z.object({ empId: z.string(), rating: z.number().int().min(1).max(5), comment: z.string().optional() }).parse(req.body);
    if (!(await prisma.allocation.findFirst({ where: { empId: b.empId, contract: { clientId } } }))) throw forbidden();
    res.json(await prisma.clientFeedback.create({ data: { ...b, clientId } }));
  }),
);

C.get(
  '/users',
  requireRoles('CLIENT_ADMIN'),
  h(async (req, res) => res.json(await prisma.user.findMany({ where: { clientId: clientIdOf(req) }, select: { id: true, email: true, role: true, status: true, lastLogin: true } }))),
);
C.post(
  '/users',
  requireRoles('CLIENT_ADMIN'),
  h(async (req, res) => {
    const b = z.object({ email: z.string().email(), role: z.enum(['CLIENT_ADMIN', 'CLIENT_APPROVER']).default('CLIENT_APPROVER') }).parse(req.body);
    if (await prisma.user.findUnique({ where: { email: b.email.toLowerCase() } })) throw bad('Email already in use');
    const pw = tempPassword();
    const u = await prisma.user.create({ data: { email: b.email.toLowerCase(), passwordHash: await bcrypt.hash(pw, 10), role: b.role, clientId: clientIdOf(req), mustChangePassword: true } });
    await audit(me(req), 'CREATE', 'ClientUser', u.id, undefined, { email: u.email });
    res.json({ id: u.id, email: u.email, tempPassword: pw, emailed: await emailCredentials(u.email, u.role, pw) });
  }),
);
C.patch(
  '/users/:id',
  requireRoles('CLIENT_ADMIN'),
  h(async (req, res) => {
    const u = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!u || u.clientId !== clientIdOf(req)) throw notFound();
    if (u.id === me(req).userId) throw bad('You cannot deactivate yourself');
    res.json(await prisma.user.update({ where: { id: u.id }, data: { status: z.enum(['ACTIVE', 'INACTIVE']).parse(req.body.status) }, select: { id: true, status: true } }));
  }),
);
