// Attendance — Phase 1: Present-only (Spec 6.2.0). Punch table is source-tagged so biometric can be added later.
import { Router } from 'express';
import { z } from 'zod';
import {
  prisma, h, bad, forbidden, notFound, R, audit, today, eachDay, dow, holidaySet, settings, monthRange, daysInMonth, notifyEmp, notifyRole, parseEmployeeWorkDays,
} from '../core.js';
import { auth, requireRoles, me, meEmp, isManagerOf, subordinates } from '../auth.js';
import { createRequest, registerHandler } from '../approvals.js';

export const router = Router();
router.use(auth);

export type DayInfo = { date: string; status: string; payable: number; hours?: number; workMode?: string; firstIn?: Date | null; lastOut?: Date | null; source?: string; note?: string | null };

/** Derived day statuses for many employees in one month (3 queries total). */
export async function monthStatusesBulk(empIds: string[], month: string): Promise<Map<string, DayInfo[]>> {
  const { from, to } = monthRange(month);
  const [emps, att, leaves, hol, s] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, doj: true, exitDate: true, location: true } }),
    prisma.attendanceDay.findMany({ where: { empId: { in: empIds }, date: { gte: from, lte: to } } }),
    prisma.leaveRequest.findMany({ where: { empId: { in: empIds }, status: 'APPROVED', fromDate: { lte: to }, toDate: { gte: from } } }),
    holidaySet(from, to),
    settings(),
  ]);
  const types = new Map((await prisma.leaveType.findMany()).map((t) => [t.id, t]));
  const t0 = today();
  const out = new Map<string, DayInfo[]>();
  for (const e of emps) {
    const days: DayInfo[] = [];
    for (const d of eachDay(from, to)) {
      const a = att.find((x) => x.empId === e.id && x.date === d);
      const l = leaves.find((x) => x.empId === e.id && x.fromDate <= d && x.toDate >= d);
      let info: DayInfo;
      if (d < e.doj) info = { date: d, status: 'NOT_JOINED', payable: 0 };
      else if (e.exitDate && d > e.exitDate) info = { date: d, status: 'EXITED', payable: 0 };
      else if (a) info = { date: d, status: 'PRESENT', payable: 1, hours: a.hours, workMode: a.workMode, firstIn: a.firstIn, lastOut: a.lastOut, source: a.source, note: a.note };
      else if (hol.has(d)) info = { date: d, status: 'HOLIDAY', payable: 1, note: hol.get(d) };
      else if (s.weeklyOffs.includes(dow(d))) info = { date: d, status: 'WEEKLY_OFF', payable: 1 };
      else if (l) {
        const paid = types.get(l.typeId)?.paid !== false;
        info = { date: d, status: paid ? 'ON_LEAVE' : 'LWP', payable: paid ? (l.halfDay ? 0.5 : 1) : 0 };
      } else if (d > t0) info = { date: d, status: 'FUTURE', payable: 0 };
      else info = { date: d, status: 'NOT_MARKED', payable: 0 };
      days.push(info);
    }
    out.set(e.id, days);
  }
  return out;
}
export async function monthStatuses(empId: string, month: string) {
  return (await monthStatusesBulk([empId], month)).get(empId) ?? [];
}
export const isLocked = async (date: string) => !!(await prisma.attendanceLock.findUnique({ where: { month: date.slice(0, 7) } }));

// ---------- punch ----------
router.get(
  '/attendance/today',
  h(async (req, res) => {
    const empId = meEmp(req);
    const d = today();
    const [a, hol, s] = await Promise.all([prisma.attendanceDay.findUnique({ where: { empId_date: { empId, date: d } } }), holidaySet(d, d), settings()]);
    const leave = await prisma.leaveRequest.findFirst({ where: { empId, status: 'APPROVED', fromDate: { lte: d }, toDate: { gte: d } } });
    res.json({
      date: d,
      checkedIn: !!a?.firstIn,
      checkedOut: !!a?.lastOut,
      firstIn: a?.firstIn,
      lastOut: a?.lastOut,
      hours: a?.hours ?? 0,
      workMode: a?.workMode,
      dayType: hol.has(d) ? 'HOLIDAY' : s.weeklyOffs.includes(dow(d)) ? 'WEEKLY_OFF' : leave ? 'ON_LEAVE' : 'WORKING',
      holiday: hol.get(d),
    });
  }),
);

router.post(
  '/attendance/checkin',
  h(async (req, res) => {
    const empId = meEmp(req);
    const b = z.object({ workMode: z.enum(['OFFICE', 'WFH', 'CLIENT_SITE']).default('OFFICE'), lat: z.number().optional(), lng: z.number().optional() }).parse(req.body ?? {});
    const d = today();
    if (await isLocked(d)) throw bad('This month is locked for attendance');
    const existing = await prisma.attendanceDay.findUnique({ where: { empId_date: { empId, date: d } } });
    if (existing?.firstIn) throw bad('You have already checked in today');
    const now = new Date();
    await prisma.punch.create({ data: { empId, ts: now, direction: 'IN', workMode: b.workMode, lat: b.lat, lng: b.lng, ip: req.ip, source: 'web' } });
    const a = await prisma.attendanceDay.upsert({
      where: { empId_date: { empId, date: d } },
      update: { firstIn: now, workMode: b.workMode, status: 'PRESENT' },
      create: { empId, date: d, firstIn: now, workMode: b.workMode },
    });
    const employee = await prisma.employee.findUnique({ where: { id: empId }, select: { workDays: true } });
    if (parseEmployeeWorkDays(employee?.workDays).includes(dow(d))) await notifyEmp(empId, 'Check-in recorded', `Your check-in for ${d} was recorded at ${now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}. Work mode: ${b.workMode}.`, '/today');
    res.json(a);
  }),
);

router.post(
  '/attendance/checkout',
  h(async (req, res) => {
    const empId = meEmp(req);
    const d = today();
    const a = await prisma.attendanceDay.findUnique({ where: { empId_date: { empId, date: d } } });
    if (!a?.firstIn) throw bad('Check in first');
    if (a.lastOut) throw bad('You have already checked out today');
    if (await isLocked(d)) throw bad('This month is locked for attendance');
    const now = new Date();
    await prisma.punch.create({ data: { empId, ts: now, direction: 'OUT', workMode: a.workMode, ip: req.ip, source: 'web' } });
    const hours = Math.round(((+now - +a.firstIn) / 3600000) * 100) / 100;
    const updated = await prisma.attendanceDay.update({ where: { id: a.id }, data: { lastOut: now, hours } });
    const employee = await prisma.employee.findUnique({ where: { id: empId }, select: { workDays: true } });
    if (parseEmployeeWorkDays(employee?.workDays).includes(dow(d))) await notifyEmp(empId, 'Check-out recorded', `Your check-out for ${d} was recorded at ${now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}. Total hours: ${hours}.`, '/today');
    res.json(updated);
  }),
);

// ---------- views ----------
router.get(
  '/attendance/month',
  h(async (req, res) => {
    const u = me(req);
    const month = String(req.query.month || today().slice(0, 7));
    const empId = req.query.empId ? String(req.query.empId) : meEmp(req);
    if (empId !== u.empId && !R.HR_ANY.includes(u.role) && !(await isManagerOf(u, empId))) throw forbidden();
    const days = await monthStatuses(empId, month);
    const sum: Record<string, number> = {};
    days.forEach((d) => (sum[d.status] = (sum[d.status] || 0) + 1));
    res.json({ month, locked: await isLocked(month + '-01'), days, summary: sum });
  }),
);

router.get(
  '/attendance/register',
  requireRoles(...R.HR_ANY, 'IT_ADMIN'),
  h(async (req, res) => {
    const date = String(req.query.date || today());
    const month = date.slice(0, 7);
    const emps = await prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, include: { department: true }, orderBy: { empCode: 'asc' } });
    const map = await monthStatusesBulk(emps.map((e) => e.id), month);
    res.json(
      emps.map((e) => {
        const d = map.get(e.id)?.find((x) => x.date === date);
        return { empId: e.id, empCode: e.empCode, name: e.name, department: e.department?.name, status: d?.status ?? 'NOT_JOINED', firstIn: d?.firstIn, lastOut: d?.lastOut, hours: d?.hours, workMode: d?.workMode, source: d?.source };
      }),
    );
  }),
);

router.get(
  '/attendance/team',
  h(async (req, res) => {
    const empId = meEmp(req);
    const ids = req.query.all && R.HR_ANY.includes(me(req).role) ? (await prisma.employee.findMany({ select: { id: true } })).map((e) => e.id) : await subordinates(empId);
    const d = today();
    const emps = await prisma.employee.findMany({ where: { id: { in: ids } }, orderBy: { name: 'asc' } });
    const map = await monthStatusesBulk(ids, d.slice(0, 7));
    res.json(emps.map((e) => { const x = map.get(e.id)?.find((q) => q.date === d); return { empId: e.id, name: e.name, empCode: e.empCode, status: x?.status, firstIn: x?.firstIn, workMode: x?.workMode }; }));
  }),
);

// ---------- regularisation (Spec 6.2.4) ----------
router.post(
  '/attendance/regularise',
  h(async (req, res) => {
    const empId = meEmp(req);
    const b = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().min(5), workMode: z.string().default('OFFICE') }).parse(req.body);
    const s = await settings();
    if (b.date >= today()) throw bad('Regularisation is for past days; use check-in for today');
    if (await isLocked(b.date)) throw bad('That month is locked. Ask HR Head to unlock it.');
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
    if (b.date < emp.doj) throw bad('Date is before your joining date');
    const st = (await monthStatuses(empId, b.date.slice(0, 7))).find((d) => d.date === b.date)!;
    if (st.status !== 'NOT_MARKED') throw bad(`This day is already ${st.status.replace('_', ' ').toLowerCase()}`);
    const pending = await prisma.request.findFirst({ where: { requesterId: empId, type: 'REGULARISATION', status: 'PENDING', payload: { contains: b.date } } });
    if (pending) throw bad('A regularisation for this date is already pending');
    const month = today().slice(0, 7);
    const used = await prisma.request.count({ where: { requesterId: empId, type: 'REGULARISATION', status: { in: ['PENDING', 'APPROVED'] }, createdAt: { gte: new Date(month + '-01') } } });
    const age = Math.round((+new Date(today()) - +new Date(b.date)) / 86400000);
    const beyond = used >= s.regularisationMonthlyLimit || age > s.regularisationWindowDays;
    const r = await createRequest({ type: 'REGULARISATION', requesterId: empId, measure: beyond ? 1 : 0, summary: `${emp.name}: attendance regularisation ${b.date}`, payload: b });
    res.json({ ...r, beyondLimit: beyond });
  }),
);
registerHandler('REGULARISATION', {
  async onApprove(req) {
    const p = JSON.parse(req.payload);
    await prisma.attendanceDay.upsert({
      where: { empId_date: { empId: req.requesterId, date: p.date } },
      update: { status: 'PRESENT', source: 'REGULARISED', note: `Regularised: ${p.reason}` },
      create: { empId: req.requesterId, date: p.date, workMode: p.workMode, source: 'REGULARISED', note: `Regularised: ${p.reason}` },
    });
    if (await isLocked(p.date)) await notifyRole(['HR_HEAD'], `Regularisation applied inside locked month ${p.date.slice(0, 7)}`, 'Re-check payroll inputs');
  },
});

router.post(
  '/attendance/wfh',
  h(async (req, res) => {
    const empId = meEmp(req);
    const b = z.object({ fromDate: z.string(), toDate: z.string(), reason: z.string().min(3), kind: z.enum(['WFH', 'ON_DUTY']).default('WFH') }).parse(req.body);
    const s = await settings();
    const month = b.fromDate.slice(0, 7);
    const prev = await prisma.request.findMany({ where: { requesterId: empId, type: 'WFH', status: { in: ['PENDING', 'APPROVED'] }, payload: { contains: `"fromDate":"${month}` } } });
    const usedDays = prev.reduce((a, r) => { const p = JSON.parse(r.payload); return a + (p.kind === 'WFH' ? eachDay(p.fromDate, p.toDate).length : 0); }, 0);
    if (b.kind === 'WFH' && usedDays + eachDay(b.fromDate, b.toDate).length > s.wfhMonthlyLimit) throw bad(`Monthly WFH limit of ${s.wfhMonthlyLimit} days exceeded`);
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
    res.json(await createRequest({ type: 'WFH', requesterId: empId, summary: `${emp.name}: ${b.kind} ${b.fromDate} → ${b.toDate}`, payload: b }));
  }),
);

// ---------- HR manual entry (maker-checker above threshold) ----------
router.post(
  '/attendance/manual',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    const b = z.object({ empIds: z.array(z.string()).min(1), fromDate: z.string(), toDate: z.string(), reason: z.string().min(5), workMode: z.string().default('OFFICE') }).parse(req.body);
    const dates = eachDay(b.fromDate, b.toDate);
    if (empIdsTooMany(b.empIds.length * dates.length) && !['HR_HEAD', 'SUPER_ADMIN'].includes(me(req).role)) throw forbidden('Bulk corrections above 20 employee-days need HR Head');
    for (const d of dates) if (await isLocked(d)) throw bad(`${d.slice(0, 7)} is locked`);
    for (const empId of b.empIds)
      for (const date of dates)
        await prisma.attendanceDay.upsert({
          where: { empId_date: { empId, date } },
          update: { status: 'PRESENT', source: 'MANUAL', note: `HR: ${b.reason}` },
          create: { empId, date, workMode: b.workMode, source: 'MANUAL', note: `HR: ${b.reason}` },
        });
    await audit(me(req), 'ATTENDANCE_MANUAL', 'AttendanceDay', undefined, undefined, b);
    for (const id of b.empIds) await notifyEmp(id, 'HR updated your attendance', b.reason);
    res.json({ updated: b.empIds.length * dates.length });
  }),
);
const empIdsTooMany = (n: number) => n > 20;

// ---------- month closure (Spec 6.2.5) ----------
async function lockChecklist(month: string) {
  const { from, to } = monthRange(month);
  const reqs = await prisma.request.findMany({ where: { status: 'PENDING', type: { in: ['REGULARISATION', 'LEAVE'] } } });
  const pendingReg = reqs.filter((r) => r.type === 'REGULARISATION' && JSON.parse(r.payload).date?.startsWith(month)).length;
  const pendingLeave = await prisma.leaveRequest.count({ where: { status: 'PENDING', fromDate: { lte: to }, toDate: { gte: from } } });
  const emps = await prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, select: { id: true } });
  const map = await monthStatusesBulk(emps.map((e) => e.id), month);
  let notMarked = 0;
  map.forEach((days) => (notMarked += days.filter((d) => d.status === 'NOT_MARKED').length));
  return { month, pendingRegularisations: pendingReg, pendingLeaves: pendingLeave, notMarkedDays: notMarked, locked: await isLocked(from) };
}
router.get('/attendance/lock-check', requireRoles(...R.HR_ANY), h(async (req, res) => res.json(await lockChecklist(String(req.query.month || today().slice(0, 7))))));
router.post(
  '/attendance/lock',
  requireRoles('HR_HEAD', 'SUPER_ADMIN'),
  h(async (req, res) => {
    const month = z.string().regex(/^\d{4}-\d{2}$/).parse(req.body.month);
    const chk = await lockChecklist(month);
    if (chk.locked) throw bad('Already locked');
    if ((chk.pendingRegularisations || chk.pendingLeaves) && !req.body.force) return res.status(409).json({ error: 'Pending items must be cleared (or lock with force)', checklist: chk });
    await prisma.attendanceLock.create({ data: { month, lockedBy: me(req).email } });
    await audit(me(req), 'ATTENDANCE_LOCK', 'AttendanceLock', month, undefined, chk);
    res.json({ locked: true, checklist: chk });
  }),
);
router.post(
  '/attendance/unlock',
  requireRoles('HR_HEAD', 'SUPER_ADMIN'),
  h(async (req, res) => {
    const b = z.object({ month: z.string(), reason: z.string().min(5) }).parse(req.body);
    const run = await prisma.payrollRun.findUnique({ where: { period: b.month } });
    if (run && ['RELEASED', 'FINANCE_APPROVED'].includes(run.status)) throw bad('Payroll for this month is already finalised');
    await prisma.attendanceLock.delete({ where: { month: b.month } }).catch(() => { throw notFound('Month is not locked'); });
    await audit(me(req), 'ATTENDANCE_UNLOCK', 'AttendanceLock', b.month, undefined, { reason: b.reason });
    res.json({ locked: false });
  }),
);
router.get('/attendance/locks', requireRoles(...R.HR_ANY), h(async (_q, res) => res.json(await prisma.attendanceLock.findMany({ orderBy: { month: 'desc' } }))));
void daysInMonth;
