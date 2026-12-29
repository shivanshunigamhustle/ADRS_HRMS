// Scheduler (Spec 2.4 platform services): escalations, client auto-approval, reminders, exit closure.
// In production run these from a queue/cron (Redis + BullMQ); the logic is the same.
import { prisma, today, addDays, notifyEmp, notifyUser, notifyRole, dow, holidaySet, settings, diffDays, parseEmployeeWorkDays } from './core.js';
import { runEscalations } from './approvals.js';
import { closeDueExits } from './routes/extra.js';

async function autoApproveTimesheets() {
  const pend = await prisma.timesheet.findMany({ where: { status: 'PENDING_CLIENT' } });
  let n = 0;
  for (const t of pend) {
    const a = await prisma.allocation.findFirst({ where: { empId: t.empId, contract: { clientId: t.clientId } }, include: { contract: true } });
    const days = a?.contract.autoApproveDays;
    if (!days || !t.submittedAt) continue;
    if (diffDays(t.submittedAt.toISOString().slice(0, 10), today()) >= days) {
      await prisma.timesheet.update({ where: { id: t.id }, data: { status: 'APPROVED', clientComment: `Auto-approved after ${days} days (contract term)`, decidedAt: new Date() } });
      await notifyEmp(t.empId, `Timesheet ${t.weekStart} auto-approved per contract`);
      n++;
    }
  }
  return n;
}

async function dailyReminders() {
  const t = today();
  const s = await settings();
  // This job runs every minute and also runs once when the server starts. The
  // due-time check deliberately allows a late run: on hosts that sleep an
  // in-process scheduler can wake up after the configured minute.
  const reminderTime = String(s.noCheckinReminderTime ?? '10:30');
  if (minutesSinceMidnight(indiaTime()) < minutesSinceMidnight(reminderTime)) return;
  const key = `lastReminder:${t}`;
  if (await prisma.setting.findUnique({ where: { key } })) return;
  if (s.weeklyOffs.includes(dow(t)) || (await holidaySet(t, t)).size) return;
  try {
    await prisma.setting.create({ data: { key, value: '1' } });
  } catch (e: any) {
    // Multiple web instances/cron invocations may arrive together. The
    // unique setting key is the idempotency lock; another instance won it.
    if (e?.code === 'P2002') return;
    throw e;
  }
  // no check-in yet
  const emps = await prisma.employee.findMany({ where: { status: 'ACTIVE' }, select: { id: true, workDays: true } });
  const present = new Set((await prisma.attendanceDay.findMany({ where: { date: t } })).map((a) => a.empId));
  const onLeave = new Set((await prisma.leaveRequest.findMany({ where: { status: 'APPROVED', fromDate: { lte: t }, toDate: { gte: t } } })).map((l) => l.empId));
  for (const e of emps) {
    if (parseEmployeeWorkDays(e.workDays).includes(dow(t)) && !present.has(e.id) && !onLeave.has(e.id))
      await notifyEmp(e.id, 'You have not checked in yet today', undefined, '/today');
  }
  // yesterday work logs missing
  const y = addDays(t, -1);
  const yPresent = await prisma.attendanceDay.findMany({ where: { date: y } });
  const logged = new Set((await prisma.workLog.findMany({ where: { date: y, status: { not: 'DRAFT' } } })).map((l) => l.empId));
  for (const a of yPresent) if (!logged.has(a.empId)) await notifyEmp(a.empId, `Work log for ${y} is missing`, 'Submit it to avoid escalation', '/worklogs');
  // probation due
  const prob = await prisma.employee.findMany({ where: { probationEnd: { lte: addDays(t, 14), gte: t }, confirmedOn: null, status: 'ACTIVE' } });
  if (prob.length) await notifyRole(['HR_HEAD', 'HR_EXEC'], `${prob.length} probation confirmation(s) due within 14 days`, undefined, '/employees');
  void notifyUser;
}

function indiaTime() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'hour')?.value}:${parts.find((p) => p.type === 'minute')?.value}`;
}

function minutesSinceMidnight(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return (Number.isFinite(hours) ? hours : 0) * 60 + (Number.isFinite(minutes) ? minutes : 0);
}

async function attendanceScheduleReminders() {
  const s = await settings();
  if (s.attendanceRemindersEnabled === false) return;
  const lead = Number(s.attendanceReminderMinutes ?? 5);
  const checkIn = String(s.attendanceCheckInTime ?? '09:45');
  const checkOut = String(s.attendanceCheckOutTime ?? '17:45');
  const toMinutes = (v: string) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
  const now = toMinutes(indiaTime());
  const reminder = (target: string) => { const m = toMinutes(target) - lead; return `${String(Math.floor((m + 1440) % 1440 / 60)).padStart(2, '0')}:${String((m + 1440) % 60).padStart(2, '0')}`; };
  const current = indiaTime();
  const t = today();
  if (s.weeklyOffs.includes(dow(t)) || (await holidaySet(t, t)).size) return;
  const emps = await prisma.employee.findMany({ where: { status: 'ACTIVE' }, select: { id: true, workDays: true } });
  const rows = await prisma.attendanceDay.findMany({ where: { date: t } });
  const byEmp = new Map(rows.map((r) => [r.empId, r]));
  const onLeave = new Set((await prisma.leaveRequest.findMany({ where: { status: 'APPROVED', fromDate: { lte: t }, toDate: { gte: t } } })).map((l) => l.empId));
  if (current === reminder(checkIn)) for (const e of emps) if (parseEmployeeWorkDays(e.workDays).includes(dow(t)) && !byEmp.get(e.id)?.firstIn && !onLeave.has(e.id)) await notifyEmp(e.id, 'Check-in reminder', `Please check in at ${checkIn} (reminder sent ${lead} minutes early).`, '/today');
  if (current === reminder(checkOut)) for (const e of emps) if (parseEmployeeWorkDays(e.workDays).includes(dow(t)) && byEmp.get(e.id)?.firstIn && !byEmp.get(e.id)?.lastOut) await notifyEmp(e.id, 'Check-out reminder', `Please check out at ${checkOut} (reminder sent ${lead} minutes early).`, '/today');
  void now;
}

export async function runJobs() {
  try {
    const esc = await runEscalations();
    const auto = await autoApproveTimesheets();
    const exits = await closeDueExits();
    await dailyReminders();
    await attendanceScheduleReminders();
    if (esc || auto || exits) console.log(`[jobs] escalated=${esc} autoApprovedTimesheets=${auto} exitsClosed=${exits}`);
  } catch (e) {
    console.error('[jobs] failed', e);
  }
}
export const startJobs = () => {
  setTimeout(runJobs, 5_000);
  return setInterval(runJobs, 60_000);
};
