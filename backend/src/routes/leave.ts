import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import {
  prisma, h, bad, forbidden, notFound, R, audit, today, eachDay, dow, holidaySet, settings, addDays, notifyEmp,
} from '../core.js';
import { auth, requireRoles, me, meEmp, subordinates } from '../auth.js';
import { createRequest, registerHandler, cancelRequest } from '../approvals.js';
import { deliverTrackedEmail, escapeEmailHtml } from '../emailDelivery.js';

export const router = Router();
router.use(auth);

export const DEFAULT_LEAVE_TYPES = [
  { code: 'CL', name: 'Casual Leave', annualQuota: 12, paid: true, carryForward: 0 },
  { code: 'SL', name: 'Sick Leave', annualQuota: 8, paid: true, carryForward: 0, docAfterDays: 3 },
  { code: 'EL', name: 'Earned / Privilege Leave', annualQuota: 15, paid: true, carryForward: 30 },
  { code: 'ML', name: 'Maternity Leave', annualQuota: 0, paid: true, carryForward: 0 },
  { code: 'PL', name: 'Paternity Leave', annualQuota: 0, paid: true, carryForward: 0 },
  { code: 'BL', name: 'Bereavement Leave', annualQuota: 0, paid: true, carryForward: 0 },
  { code: 'CO', name: 'Comp-off', annualQuota: 0, paid: true, carryForward: 0 },
  { code: 'LWP', name: 'Leave Without Pay', annualQuota: 0, paid: false, carryForward: 0 },
];
const SPECIAL = ['ML', 'PL', 'LWP'];

/** Pro-rata allocation for joiners (Spec 6.5). Interns/consultants get none. */
export async function initLeaveBalances(empId: string, doj: string, type = 'PERMANENT', year = new Date().getFullYear()) {
  if (type === 'INTERN' || type === 'CONSULTANT') return;
  const types = await prisma.leaveType.findMany();
  const joinYear = Number(doj.slice(0, 4));
  const monthsLeft = joinYear < year ? 12 : joinYear > year ? 0 : 12 - Number(doj.slice(5, 7)) + 1;
  for (const t of types) {
    if (!t.annualQuota) continue;
    const allocated = Math.round(((t.annualQuota * monthsLeft) / 12) * 2) / 2;
    await prisma.leaveBalance.upsert({
      where: { empId_typeId_year: { empId, typeId: t.id, year } },
      update: {},
      create: { empId, typeId: t.id, year, allocated },
    });
    await prisma.leaveLedger.create({ data: { empId, typeId: t.id, delta: allocated, note: `Opening allocation ${year}` } });
  }
}

/** Working days in a range excluding weekly-offs and holidays. */
export async function countLeaveDays(from: string, to: string, half: boolean) {
  const s = await settings();
  const hol = await holidaySet(from, to);
  const days = eachDay(from, to).filter((d) => !s.weeklyOffs.includes(dow(d)) && !hol.has(d));
  return half ? (days.length === 1 ? 0.5 : -1) : days.length;
}

router.get(
  '/leave/types',
  h(async (_q, res) => res.json(await prisma.leaveType.findMany({ orderBy: { code: 'asc' } }))),
);
router.post(
  '/leave/types',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    const b = z.object({ code: z.string().min(1), name: z.string().min(2), annualQuota: z.number().min(0), paid: z.boolean().default(true), carryForward: z.number().default(0) }).parse(req.body);
    const t = await prisma.leaveType.create({ data: b });
    await audit(me(req), 'CREATE', 'LeaveType', t.id, undefined, t);
    res.json(t);
  }),
);
router.patch(
  '/leave/types/:id',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const b = z.object({ code: z.string().min(1).optional(), name: z.string().min(2).optional(), annualQuota: z.number().min(0).optional(), paid: z.boolean().optional(), carryForward: z.number().min(0).optional() }).parse(req.body);
    if (!Object.keys(b).length) throw bad('At least one leave type field is required');
    const old = await prisma.leaveType.findUniqueOrThrow({ where: { id: req.params.id } });
    const t = await prisma.leaveType.update({ where: { id: req.params.id }, data: b });
    await audit(me(req), 'UPDATE', 'LeaveType', t.id, old, t);
    res.json(t);
  }),
);

router.get(
  '/leave/holidays',
  h(async (req, res) => {
    const year = String(req.query.year || new Date().getFullYear());
    res.json(await prisma.holiday.findMany({ where: { date: { startsWith: year } }, orderBy: { date: 'asc' } }));
  }),
);
router.post(
  '/leave/holidays',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const b = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().min(2), location: z.string().default('ALL'), optional: z.boolean().default(false) }).parse(req.body);
    const x = await prisma.holiday.create({ data: b });
    await audit(me(req), 'CREATE', 'Holiday', x.id, undefined, x);
    const users = await prisma.user.findMany({ where: { status: 'ACTIVE', employeeId: { not: null } }, select: { id: true, email: true, employee: { select: { name: true } } } });
    const locationText = x.location === 'ALL' ? 'all locations' : x.location;
    const batchId = crypto.randomUUID();
    await Promise.all(users.map(async (u) => {
      await prisma.notification.create({ data: { userId: u.id, title: `Holiday announced: ${x.name}`, body: `Holiday on ${x.date} for ${locationText}.`, link: '/leave' } });
      await deliverTrackedEmail({ id: u.id, email: u.email, employee: u.employee }, {
        kind: 'HOLIDAY', batchId, subject: `Holiday announced: ${x.name}`, title: `Holiday announced: ${x.name}`,
        html: `<p>Hello${u.employee?.name ? ` <b>${escapeEmailHtml(u.employee.name)}</b>` : ''},</p><p><b>${escapeEmailHtml(x.name)}</b> is a holiday on <b>${x.date}</b> for ${escapeEmailHtml(locationText)}.</p>`,
        text: `Holiday announced: ${x.name}. Holiday on ${x.date} for ${locationText}.`,
      });
    }));
    res.json(x);
  }),
);
router.delete(
  '/leave/holidays/:id',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    await prisma.holiday.delete({ where: { id: req.params.id } });
    await audit(me(req), 'DELETE', 'Holiday', req.params.id);
    res.json({ ok: true });
  }),
);

async function balances(empId: string, year = new Date().getFullYear()) {
  const types = await prisma.leaveType.findMany({ orderBy: { code: 'asc' } });
  const bals = await prisma.leaveBalance.findMany({ where: { empId, year } });
  return types.map((t) => {
    const b = bals.find((x) => x.typeId === t.id);
    return { typeId: t.id, code: t.code, name: t.name, paid: t.paid, allocated: b?.allocated ?? 0, used: b?.used ?? 0, balance: (b?.allocated ?? 0) - (b?.used ?? 0) };
  });
}
router.get('/leave/balance', h(async (req, res) => res.json(await balances(req.query.empId && R.HR_ANY.includes(me(req).role) ? String(req.query.empId) : meEmp(req)))));
router.get(
  '/leave/ledger',
  h(async (req, res) => {
    const empId = req.query.empId && R.HR_ANY.includes(me(req).role) ? String(req.query.empId) : meEmp(req);
    res.json(await prisma.leaveLedger.findMany({ where: { empId }, orderBy: { createdAt: 'desc' }, take: 100 }));
  }),
);

// HR balance adjustment, always ledgered
router.post(
  '/leave/adjust',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    const b = z.object({ empId: z.string(), typeId: z.string(), delta: z.number(), note: z.string().min(3) }).parse(req.body);
    const year = new Date().getFullYear();
    await prisma.leaveBalance.upsert({
      where: { empId_typeId_year: { empId: b.empId, typeId: b.typeId, year } },
      update: { allocated: { increment: b.delta } },
      create: { empId: b.empId, typeId: b.typeId, year, allocated: Math.max(0, b.delta) },
    });
    await prisma.leaveLedger.create({ data: { empId: b.empId, typeId: b.typeId, delta: b.delta, note: `HR adjustment: ${b.note}` } });
    await audit(me(req), 'LEAVE_ADJUST', 'LeaveBalance', b.empId, undefined, b);
    res.json({ ok: true });
  }),
);

router.post(
  '/leave',
  h(async (req, res) => {
    const empId = meEmp(req);
    const b = z.object({ typeId: z.string(), fromDate: z.string(), toDate: z.string(), halfDay: z.boolean().default(false), reason: z.string().min(3), backupId: z.string().optional().nullable(), convertToLwp: z.boolean().default(false) }).parse(req.body);
    if (b.toDate < b.fromDate) throw bad('To date cannot be before from date');
    const type = await prisma.leaveType.findUnique({ where: { id: b.typeId } });
    if (!type) throw notFound('Leave type not found');
    const days = await countLeaveDays(b.fromDate, b.toDate, b.halfDay);
    if (days === -1) throw bad('Half-day is only valid for a single day');
    if (days <= 0) throw bad('The selected dates are all holidays or weekly offs');
    if (type.maxPerRequest && days > type.maxPerRequest) throw bad(`Maximum ${type.maxPerRequest} days per request for ${type.name}`);

    const overlap = await prisma.leaveRequest.findFirst({ where: { empId, status: { in: ['PENDING', 'APPROVED'] }, fromDate: { lte: b.toDate }, toDate: { gte: b.fromDate } } });
    if (overlap) throw bad('You already have leave overlapping these dates');

    let typeId = b.typeId;
    let usedType = type;
    if (type.paid && type.annualQuota > 0) {
      const bal = (await balances(empId, Number(b.fromDate.slice(0, 4)))).find((x) => x.typeId === type.id)!;
      if (bal.balance < days) {
        if (!b.convertToLwp) throw bad(`Insufficient ${type.code} balance (${bal.balance} left). Tick "convert to Leave Without Pay" to proceed.`);
        const lwp = await prisma.leaveType.findUnique({ where: { code: 'LWP' } });
        if (!lwp) throw bad('LWP type not configured');
        typeId = lwp.id;
        usedType = lwp;
      }
    }
    const lr = await prisma.leaveRequest.create({ data: { empId, typeId, fromDate: b.fromDate, toDate: b.toDate, days, halfDay: b.halfDay, reason: b.reason, backupId: b.backupId } });
    const special = SPECIAL.includes(usedType.code) || (usedType.code === 'SL' && days > 5);
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
    const request = await createRequest({
      type: 'LEAVE',
      ruleType: special ? 'LEAVE_SPECIAL' : 'LEAVE',
      requesterId: empId,
      measure: days,
      summary: `${emp.name}: ${usedType.name} ${b.fromDate}${b.toDate !== b.fromDate ? ' to ' + b.toDate : ''} (${days}d)`,
      payload: { leaveId: lr.id },
      refId: lr.id,
      directApproverRole: 'SUPER_ADMIN',
    });
    await prisma.leaveRequest.update({ where: { id: lr.id }, data: { requestId: request.id } });
    res.json({ ...lr, requestId: request.id, convertedToLwp: usedType.code === 'LWP' && type.code !== 'LWP' });
  }),
);

registerHandler('LEAVE', {
  async onApprove(req) {
    const { leaveId } = JSON.parse(req.payload);
    const l = await prisma.leaveRequest.update({ where: { id: leaveId }, data: { status: 'APPROVED' } });
    const year = Number(l.fromDate.slice(0, 4));
    await prisma.leaveBalance.upsert({
      where: { empId_typeId_year: { empId: l.empId, typeId: l.typeId, year } },
      update: { used: { increment: l.days } },
      create: { empId: l.empId, typeId: l.typeId, year, allocated: 0, used: l.days },
    });
    await prisma.leaveLedger.create({ data: { empId: l.empId, typeId: l.typeId, delta: -l.days, note: `Leave ${l.fromDate} → ${l.toDate}`, refId: l.id } });
  },
  async onReject(req) {
    const { leaveId } = JSON.parse(req.payload);
    await prisma.leaveRequest.update({ where: { id: leaveId }, data: { status: 'REJECTED' } });
  },
});

router.get(
  '/leave',
  h(async (req, res) => {
    const u = me(req);
    const scope = String(req.query.scope || 'mine');
    let empIds: string[] | undefined;
    if (scope === 'team') empIds = await subordinates(meEmp(req));
    else if (scope === 'all') {
      if (!R.HR_ANY.includes(u.role)) throw forbidden();
    } else empIds = [meEmp(req)];
    const rows = await prisma.leaveRequest.findMany({
      where: { ...(empIds ? { empId: { in: empIds } } : {}), ...(req.query.status ? { status: String(req.query.status) } : {}) },
      include: { employee: { select: { name: true, empCode: true } } },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    const types = await prisma.leaveType.findMany();
    res.json(rows.map((r) => ({ ...r, type: types.find((t) => t.id === r.typeId)?.name })));
  }),
);

router.post(
  '/leave/:id/cancel',
  h(async (req, res) => {
    const l = await prisma.leaveRequest.findUnique({ where: { id: req.params.id } });
    if (!l || l.empId !== meEmp(req)) throw notFound();
    if (!['PENDING', 'APPROVED'].includes(l.status)) throw bad('Leave is not active');
    if (l.status === 'APPROVED') {
      if (l.fromDate < today()) throw bad('Leave that has already started cannot be cancelled; contact HR');
      const year = Number(l.fromDate.slice(0, 4));
      await prisma.leaveBalance.updateMany({ where: { empId: l.empId, typeId: l.typeId, year }, data: { used: { decrement: l.days } } });
      await prisma.leaveLedger.create({ data: { empId: l.empId, typeId: l.typeId, delta: l.days, note: 'Cancelled leave — balance restored', refId: l.id } });
    } else if (l.requestId) await cancelRequest(l.requestId);
    res.json(await prisma.leaveRequest.update({ where: { id: l.id }, data: { status: 'CANCELLED' } }));
  }),
);

/** Team-capacity view for approvers: who else is off in that window (Spec 6.5). */
router.get(
  '/leave/capacity',
  h(async (req, res) => {
    const l = await prisma.leaveRequest.findUnique({ where: { id: String(req.query.leaveId) } });
    if (!l) throw notFound();
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: l.empId } });
    const peers = await prisma.employee.findMany({ where: { managerId: emp.managerId ?? undefined, id: { not: emp.id }, status: 'ACTIVE' }, select: { id: true, name: true } });
    const clash = await prisma.leaveRequest.findMany({
      where: { empId: { in: peers.map((p) => p.id) }, status: { in: ['PENDING', 'APPROVED'] }, fromDate: { lte: l.toDate }, toDate: { gte: l.fromDate } },
    });
    res.json({ teamSize: peers.length + 1, onLeave: clash.map((c) => ({ ...c, name: peers.find((p) => p.id === c.empId)?.name })), warning: clash.length + 1 > (peers.length + 1) / 2 });
  }),
);

/** Team calendar: approved/pending leaves across a month for the user's team (or everyone for HR). */
router.get(
  '/leave/calendar',
  h(async (req, res) => {
    const u = me(req);
    const month = String(req.query.month || today().slice(0, 7));
    let ids: string[] | undefined;
    if (!R.HR_ANY.includes(u.role)) {
      const self = meEmp(req);
      const me2 = await prisma.employee.findUniqueOrThrow({ where: { id: self } });
      const mates = await prisma.employee.findMany({ where: { OR: [{ managerId: me2.managerId ?? '-' }, { managerId: self }] }, select: { id: true } });
      ids = [self, ...mates.map((m) => m.id)];
    }
    const rows = await prisma.leaveRequest.findMany({
      where: { ...(ids ? { empId: { in: ids } } : {}), status: { in: ['PENDING', 'APPROVED'] }, fromDate: { lte: addDays(month + '-01', 31) }, toDate: { gte: month + '-01' } },
      include: { employee: { select: { name: true } } },
    });
    res.json(rows.map((r) => ({ id: r.id, name: r.employee.name, fromDate: r.fromDate, toDate: r.toDate, status: r.status })));
  }),
);

void notifyEmp;
