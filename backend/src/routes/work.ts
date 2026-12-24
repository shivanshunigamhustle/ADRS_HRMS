// Tasks, daily work logs and weekly timesheets (Spec 6.3, 6.4, 5.3, 5.8, 5.9)
import { Router } from 'express';
import { z } from 'zod';
import {
  prisma, h, bad, forbidden, notFound, R, audit, today, addDays, diffDays, settings, weekStartOf, eachDay, notifyEmp, notifyUser,
} from '../core.js';
import { auth, me, meEmp, hasReports, isManagerOf, subordinates } from '../auth.js';
import { createRequest, registerHandler } from '../approvals.js';
import { monthStatuses } from './attendance.js';

export const router = Router();
router.use(auth);

const canAssign = async (u: ReturnType<typeof me>) => R.HR_MANAGE.includes(u.role) || (!!u.empId && (await hasReports(u.empId)));

// ====================== TASKS ======================
const TRANSITIONS_ASSIGNEE = ['IN_PROGRESS', 'ON_HOLD', 'BLOCKED', 'IN_REVIEW'];
const include = { assignee: { select: { id: true, name: true, empCode: true } }, team: { select: { id: true, name: true } } };

router.get(
  '/tasks',
  h(async (req, res) => {
    const u = me(req);
    const scope = String(req.query.scope || 'mine');
    let where: any = {};
    if (scope === 'mine') where = { assigneeId: meEmp(req) };
    else if (scope === 'team') {
      const subs = await subordinates(meEmp(req));
      where = { OR: [{ assigneeId: { in: subs } }, { createdById: u.userId }] };
    } else if (scope === 'all') {
      if (!R.HR_ANY.includes(u.role)) throw forbidden();
    }
    if (req.query.status) where.status = String(req.query.status);
    const rows = await prisma.task.findMany({ where, include, orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }], take: 500 });
    const t = today();
    const projs = await prisma.project.findMany({ where: { id: { in: rows.map((r) => r.projectId).filter(Boolean) as string[] } }, select: { id: true, code: true, name: true } });
    res.json(rows.map((r) => ({ ...r, project: projs.find((p) => p.id === r.projectId) ?? null, overdue: !!r.dueDate && r.dueDate < t && !['COMPLETED', 'CANCELLED'].includes(r.status) })));
  }),
);

router.post(
  '/tasks',
  h(async (req, res) => {
    const u = me(req);
    const canAssignToOthers = await canAssign(u);
    if (!canAssignToOthers && !u.empId) throw forbidden('This account cannot create a task without an employee profile');
    const b = z.object({
      title: z.string().min(3), description: z.string().optional().nullable(), priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
      dueDate: z.string().optional().nullable(), estHours: z.number().min(0).default(0), assigneeId: z.string(), teamId: z.string().optional().nullable(),
      clientId: z.string().optional().nullable(), billable: z.boolean().default(false),
      projectId: z.string().optional().nullable(), sprintId: z.string().optional().nullable(), storyPoints: z.number().int().min(0).max(100).optional().nullable(), kind: z.enum(['TASK', 'STORY', 'BUG', 'EPIC']).default('TASK'),
    }).parse(req.body);
    // Regular employees may create a task for themselves when a manager has
    // asked them to record the work, but they cannot assign it to anybody else.
    if (!canAssignToOthers && b.assigneeId !== u.empId) throw forbidden('Employees can only create tasks for themselves');
    if (b.sprintId) {
      const sp = await prisma.sprint.findUnique({ where: { id: b.sprintId } });
      if (!sp || sp.projectId !== b.projectId) throw bad('That sprint does not belong to the selected project');
      if (sp.status === 'CLOSED') throw bad('Sprint is closed');
    }
    if (b.projectId && !(await prisma.project.findUnique({ where: { id: b.projectId } }))) throw bad('Project not found');
    if (b.assigneeId !== u.empId && !R.HR_MANAGE.includes(u.role) && !(await isManagerOf(u, b.assigneeId))) throw forbidden('You can only assign tasks to people in your reporting line');
    const t = await prisma.task.create({ data: { ...b, createdById: u.userId, status: 'ASSIGNED' }, include });
    // workload & overload warning (Spec 6.3.2)
    const open = await prisma.task.aggregate({ _sum: { estHours: true }, where: { assigneeId: b.assigneeId, status: { in: ['ASSIGNED', 'IN_PROGRESS', 'NEW', 'REOPENED'] }, id: { not: t.id } } });
    const load = (open._sum.estHours ?? 0) + b.estHours;
    await notifyEmp(b.assigneeId, `New task assigned: ${b.title}`, b.dueDate ? `Due ${b.dueDate}` : undefined, '/tasks');
    res.json({ ...t, workloadHours: load, overloadWarning: load > 40 });
  }),
);

router.get(
  '/tasks/:id',
  h(async (req, res) => {
    const t = await prisma.task.findUnique({ where: { id: req.params.id }, include: { ...include, comments: { orderBy: { createdAt: 'asc' } } } });
    if (!t) throw notFound();
    await assertTaskAccess(me(req), t);
    res.json(t);
  }),
);
async function assertTaskAccess(u: ReturnType<typeof me>, t: { assigneeId: string | null; createdById: string }) {
  if (R.HR_ANY.includes(u.role) || t.createdById === u.userId || t.assigneeId === u.empId) return;
  if (t.assigneeId && (await isManagerOf(u, t.assigneeId))) return;
  throw forbidden();
}

router.patch(
  '/tasks/:id/status',
  h(async (req, res) => {
    const u = me(req);
    const b = z.object({ status: z.string(), comment: z.string().optional(), progress: z.number().min(0).max(100).optional() }).parse(req.body);
    const t = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!t) throw notFound();
    await assertTaskAccess(u, t);
    const isOwner = t.assigneeId === u.empId;
    const isManager = t.createdById === u.userId || R.HR_MANAGE.includes(u.role) || (t.assigneeId ? await isManagerOf(u, t.assigneeId) : false);
    const allowed = isManager || (isOwner && TRANSITIONS_ASSIGNEE.includes(b.status));
    if (!allowed) throw forbidden('You cannot move the task to this status');
    if (['BLOCKED', 'ON_HOLD'].includes(b.status) && !b.comment) throw bad('Please add a comment explaining the blocker');
    if (b.status === 'REOPENED' && !b.comment) throw bad('Comment required to reopen');
    const nu = await prisma.user.findUnique({ where: { id: u.userId }, include: { employee: true } });
    const name = nu?.employee?.name ?? u.email;
    await prisma.taskComment.create({ data: { taskId: t.id, userId: u.userId, userName: name, body: `Status ${t.status} → ${b.status}${b.comment ? ': ' + b.comment : ''}` } });
    const up = await prisma.task.update({
      where: { id: t.id },
      data: { status: b.status, progress: b.status === 'COMPLETED' ? 100 : b.progress ?? t.progress },
    });
    if (b.status === 'IN_REVIEW' || b.status === 'BLOCKED') {
      const chain = t.assigneeId ? (await prisma.employee.findUnique({ where: { id: t.assigneeId } }))?.managerId : null;
      await notifyEmp(chain, `Task ${b.status.replace('_', ' ').toLowerCase()}: ${t.title}`, b.comment, '/tasks');
    } else if (!isOwner) await notifyEmp(t.assigneeId, `Task update: ${t.title} → ${b.status}`, b.comment, '/tasks');
    res.json(up);
  }),
);

router.post(
  '/tasks/:id/comments',
  h(async (req, res) => {
    const u = me(req);
    const body = z.object({ body: z.string().min(1) }).parse(req.body).body;
    const t = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!t) throw notFound();
    await assertTaskAccess(u, t);
    const nu = await prisma.user.findUnique({ where: { id: u.userId }, include: { employee: true } });
    res.json(await prisma.taskComment.create({ data: { taskId: t.id, userId: u.userId, userName: nu?.employee?.name ?? u.email, body } }));
  }),
);

router.post(
  '/tasks/:id/extension',
  h(async (req, res) => {
    const b = z.object({ newDate: z.string(), reason: z.string().min(3) }).parse(req.body);
    const t = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!t || t.assigneeId !== meEmp(req)) throw notFound();
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: t.assigneeId } });
    await prisma.taskComment.create({ data: { taskId: t.id, userId: me(req).userId, userName: emp.name, body: `Requested extension to ${b.newDate}: ${b.reason}` } });
    await notifyEmp(emp.managerId, `Extension requested: ${t.title}`, `${emp.name} wants ${b.newDate}. ${b.reason}`, '/tasks');
    res.json({ ok: true });
  }),
);
router.patch(
  '/tasks/:id/due',
  h(async (req, res) => {
    const u = me(req);
    const t = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!t) throw notFound();
    if (!(t.createdById === u.userId || R.HR_MANAGE.includes(u.role) || (t.assigneeId && (await isManagerOf(u, t.assigneeId))))) throw forbidden();
    const dueDate = z.string().parse(req.body.dueDate);
    await prisma.taskComment.create({ data: { taskId: t.id, userId: u.userId, userName: u.email, body: `Due date changed ${t.dueDate ?? '-'} → ${dueDate}` } });
    res.json(await prisma.task.update({ where: { id: t.id }, data: { dueDate } }));
  }),
);

// ====================== WORK LOGS ======================
router.get(
  '/worklogs',
  h(async (req, res) => {
    const empId = req.query.empId && String(req.query.empId) !== me(req).empId ? String(req.query.empId) : meEmp(req);
    const u = me(req);
    if (empId !== u.empId && !R.HR_ANY.includes(u.role) && !(await isManagerOf(u, empId))) throw forbidden();
    const from = String(req.query.from || addDays(today(), -7));
    const to = String(req.query.to || today());
    const rows = await prisma.workLog.findMany({ where: { empId, date: { gte: from, lte: to } }, include: { task: { select: { title: true } } }, orderBy: [{ date: 'desc' }, { createdAt: 'asc' }] });
    res.json(rows);
  }),
);

const logSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  taskId: z.string().optional().nullable(),
  activity: z.enum(['TASK', 'MEETING', 'TRAINING', 'SUPPORT', 'ADMIN', 'LEARNING', 'BENCH', 'TRAVEL']).default('TASK'),
  hours: z.number().positive().max(24),
  description: z.string(),
  progress: z.number().min(0).max(100).optional().nullable(),
  billable: z.boolean().default(false),
  blocker: z.string().optional().nullable(),
  clientId: z.string().optional().nullable(),
});

async function validateLog(empId: string, b: z.infer<typeof logSchema>, excludeId?: string) {
  const s = await settings();
  if (b.date > today()) throw bad('Work log cannot be in the future');
  if (b.description.trim().length < s.worklogMinDescription) throw bad(`Describe the work (at least ${s.worklogMinDescription} characters)`);
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
  if (b.date < emp.doj) throw bad('Date is before your joining date');
  const st = (await monthStatuses(empId, b.date.slice(0, 7))).find((d) => d.date === b.date);
  if (st && ['ON_LEAVE', 'LWP', 'HOLIDAY', 'WEEKLY_OFF'].includes(st.status)) throw bad(`No work log on a ${st.status.replace('_', ' ').toLowerCase()} day (check in first if you are working)`);
  const day = await prisma.workLog.aggregate({ _sum: { hours: true }, where: { empId, date: b.date, id: excludeId ? { not: excludeId } : undefined } });
  if ((day._sum.hours ?? 0) + b.hours > s.worklogMaxHoursPerDay) throw bad(`Daily limit of ${s.worklogMaxHoursPerDay} hours exceeded`);
  return s;
}

async function defaultClient(empId: string, b: { clientId?: string | null; taskId?: string | null; billable: boolean }) {
  if (b.clientId) return b.clientId;
  if (b.taskId) {
    const t = await prisma.task.findUnique({ where: { id: b.taskId } });
    if (t?.clientId) return t.clientId;
  }
  if (!b.billable) return null;
  const a = await prisma.allocation.findFirst({ where: { empId, status: 'ACTIVE' }, include: { contract: true } });
  return a?.contract.clientId ?? null;
}

router.post(
  '/worklogs',
  h(async (req, res) => {
    const empId = meEmp(req);
    const b = logSchema.parse(req.body);
    const s = await validateLog(empId, b);
    if (b.activity === 'TASK' && !b.taskId) throw bad('Pick the task you worked on, or choose a non-task activity');
    if (b.taskId) {
      const t = await prisma.task.findUnique({ where: { id: b.taskId } });
      if (!t || t.assigneeId !== empId) throw bad('Task is not assigned to you');
    }
    const backdated = diffDays(b.date, today()) > s.worklogBackdateDays;
    const clientId = await defaultClient(empId, b);
    const log = await prisma.workLog.create({
      data: { ...b, empId, clientId, status: backdated ? 'BACKDATE_PENDING' : 'DRAFT' },
    });
    if (backdated) {
      const exists = await prisma.request.findFirst({ where: { requesterId: empId, type: 'WORKLOG_BACKDATE', status: 'PENDING', payload: { contains: b.date } } });
      if (!exists) {
        const emp = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
        await createRequest({ type: 'WORKLOG_BACKDATE', requesterId: empId, summary: `${emp.name}: back-dated work log for ${b.date}`, payload: { empId, date: b.date } });
      }
    }
    if (b.taskId) {
      const t = await prisma.task.findUniqueOrThrow({ where: { id: b.taskId } });
      await prisma.task.update({ where: { id: t.id }, data: { progress: b.progress ?? t.progress, status: ['ASSIGNED', 'NEW'].includes(t.status) ? 'IN_PROGRESS' : t.status } });
    }
    res.json({ ...log, backdated });
  }),
);
registerHandler('WORKLOG_BACKDATE', {
  async onApprove(req) {
    const p = JSON.parse(req.payload);
    await prisma.workLog.updateMany({ where: { empId: p.empId, date: p.date, status: 'BACKDATE_PENDING' }, data: { status: 'APPROVED', reviewNote: 'Approved via back-date workflow' } });
  },
  async onReject(req, c) {
    const p = JSON.parse(req.payload);
    await prisma.workLog.updateMany({ where: { empId: p.empId, date: p.date, status: 'BACKDATE_PENDING' }, data: { status: 'RETURNED', reviewNote: c ?? 'Back-date rejected' } });
  },
});

router.put(
  '/worklogs/:id',
  h(async (req, res) => {
    const empId = meEmp(req);
    const l = await prisma.workLog.findUnique({ where: { id: req.params.id } });
    if (!l || l.empId !== empId) throw notFound();
    if (!['DRAFT', 'RETURNED', 'SUBMITTED'].includes(l.status)) throw bad('This log is locked; ask your Team Lead to reopen it');
    const b = logSchema.parse({ ...req.body, date: l.date });
    await validateLog(empId, b, l.id);
    res.json(await prisma.workLog.update({ where: { id: l.id }, data: { ...b, status: l.status === 'SUBMITTED' ? 'SUBMITTED' : 'DRAFT' } }));
  }),
);
router.delete(
  '/worklogs/:id',
  h(async (req, res) => {
    const l = await prisma.workLog.findUnique({ where: { id: req.params.id } });
    if (!l || l.empId !== meEmp(req)) throw notFound();
    if (!['DRAFT', 'RETURNED'].includes(l.status)) throw bad('Only draft or returned logs can be deleted');
    await prisma.workLog.delete({ where: { id: l.id } });
    res.json({ ok: true });
  }),
);

router.post(
  '/worklogs/submit',
  h(async (req, res) => {
    const empId = meEmp(req);
    const date = z.string().parse(req.body.date);
    const logs = await prisma.workLog.findMany({ where: { empId, date, status: { in: ['DRAFT', 'RETURNED'] } } });
    if (!logs.length) throw bad('Nothing to submit for this day');
    const late = new Date() > new Date(`${addDays(date, 1)}T11:00:00`); // cut-off: 11:00 next day (Spec 6.4.2)
    await prisma.workLog.updateMany({ where: { id: { in: logs.map((l) => l.id) } }, data: { status: 'SUBMITTED', late } });
    const att = await prisma.attendanceDay.findUnique({ where: { empId_date: { empId, date } } });
    const total = (await prisma.workLog.aggregate({ _sum: { hours: true }, where: { empId, date } }))._sum.hours ?? 0;
    const variance = att ? Math.round((total - att.hours) * 100) / 100 : null;
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
    await notifyEmp(emp.managerId, `${emp.name} submitted work log for ${date}`, `${total}h`, '/approvals');
    res.json({ submitted: logs.length, late, totalHours: total, attendanceHours: att?.hours ?? null, variance, varianceFlag: variance !== null && Math.abs(variance) > 1 });
  }),
);

/** TL / L2 queue of submitted logs grouped by employee-day. */
router.get(
  '/worklogs/review',
  h(async (req, res) => {
    const subs = await subordinates(meEmp(req));
    const logs = await prisma.workLog.findMany({
      where: { empId: { in: subs }, status: 'SUBMITTED' },
      include: { employee: { select: { name: true, empCode: true } }, task: { select: { title: true } } },
      orderBy: [{ date: 'asc' }],
    });
    const groups = new Map<string, any>();
    for (const l of logs) {
      const k = `${l.empId}|${l.date}`;
      const g = groups.get(k) ?? { empId: l.empId, name: l.employee.name, empCode: l.employee.empCode, date: l.date, hours: 0, late: false, entries: [] };
      g.hours += l.hours;
      g.late = g.late || l.late;
      g.entries.push(l);
      groups.set(k, g);
    }
    res.json([...groups.values()]);
  }),
);
router.post(
  '/worklogs/review',
  h(async (req, res) => {
    const u = me(req);
    const b = z.object({ empId: z.string(), date: z.string(), action: z.enum(['APPROVE', 'RETURN']), comment: z.string().optional() }).parse(req.body);
    if (!(await isManagerOf(u, b.empId))) throw forbidden('Only the reporting chain can review this log');
    if (b.action === 'RETURN' && !b.comment) throw bad('Add a comment when returning a log');
    const n = await prisma.workLog.updateMany({
      where: { empId: b.empId, date: b.date, status: 'SUBMITTED' },
      data: { status: b.action === 'APPROVE' ? 'APPROVED' : 'RETURNED', reviewedBy: u.email, reviewNote: b.comment },
    });
    if (!n.count) throw bad('No submitted entries for that day');
    await notifyEmp(b.empId, `Work log ${b.date} ${b.action === 'APPROVE' ? 'approved' : 'returned'}`, b.comment, '/worklogs');
    await audit(u, 'WORKLOG_REVIEW', 'WorkLog', b.empId, undefined, b);
    res.json({ updated: n.count });
  }),
);
router.post(
  '/worklogs/reopen',
  h(async (req, res) => {
    const u = me(req);
    const b = z.object({ empId: z.string(), date: z.string(), reason: z.string().min(3) }).parse(req.body);
    if (!(await isManagerOf(u, b.empId))) throw forbidden();
    await prisma.workLog.updateMany({ where: { empId: b.empId, date: b.date, status: 'APPROVED' }, data: { status: 'RETURNED', reviewNote: `Reopened: ${b.reason}` } });
    await audit(u, 'WORKLOG_REOPEN', 'WorkLog', b.empId, undefined, b);
    res.json({ ok: true });
  }),
);

/** HR oversight: submission compliance (Spec HR-20). */
router.get(
  '/worklogs/compliance',
  h(async (req, res) => {
    const u = me(req);
    if (!R.HR_ANY.includes(u.role) && !(u.empId && (await hasReports(u.empId)))) throw forbidden();
    const from = String(req.query.from || addDays(today(), -14));
    const to = String(req.query.to || addDays(today(), -1));
    const ids = R.HR_ANY.includes(u.role) ? (await prisma.employee.findMany({ where: { status: 'ACTIVE' }, select: { id: true } })).map((e) => e.id) : await subordinates(u.empId!);
    const emps = await prisma.employee.findMany({ where: { id: { in: ids } }, orderBy: { name: 'asc' } });
    const logs = await prisma.workLog.findMany({ where: { empId: { in: ids }, date: { gte: from, lte: to }, status: { not: 'DRAFT' } } });
    const att = await prisma.attendanceDay.findMany({ where: { empId: { in: ids }, date: { gte: from, lte: to } } });
    res.json(
      emps.map((e) => {
        const present = att.filter((a) => a.empId === e.id);
        const mine = logs.filter((l) => l.empId === e.id);
        const logged = new Set(mine.map((l) => l.date));
        const missing = present.filter((a) => !logged.has(a.date)).map((a) => a.date);
        return { empId: e.id, name: e.name, empCode: e.empCode, presentDays: present.length, loggedDays: logged.size, missingDays: missing.length, missing, hoursLogged: mine.reduce((a, l) => a + l.hours, 0), hoursAttendance: present.reduce((a, p) => a + p.hours, 0) };
      }),
    );
  }),
);

// ====================== TIMESHEETS ======================
router.post(
  '/timesheets/generate',
  h(async (req, res) => {
    const empId = meEmp(req);
    const ws = weekStartOf(z.string().parse(req.body.weekStart));
    const we = addDays(ws, 6);
    const logs = await prisma.workLog.findMany({ where: { empId, date: { gte: ws, lte: we }, status: 'APPROVED' }, include: { task: { select: { title: true } } } });
    const byClient = new Map<string, typeof logs>();
    for (const l of logs) byClient.set(l.clientId ?? '', [...(byClient.get(l.clientId ?? '') ?? []), l]);
    if (!byClient.size) throw bad('No approved work logs in that week yet. Logs must be approved by your Team Lead first.');
    const out = [];
    for (const [clientId, ls] of byClient) {
      const existing = await prisma.timesheet.findUnique({ where: { empId_weekStart_clientId: { empId, weekStart: ws, clientId } } });
      if (existing && !['DRAFT', 'REJECTED'].includes(existing.status)) { out.push(existing); continue; }
      const data = {
        hours: ls.reduce((a, l) => a + l.hours, 0),
        billableHours: ls.filter((l) => l.billable).reduce((a, l) => a + l.hours, 0),
        lines: JSON.stringify(ls.map((l) => ({ date: l.date, hours: l.hours, task: l.task?.title ?? l.activity, description: l.description, billable: l.billable }))),
        status: 'DRAFT',
      };
      out.push(await prisma.timesheet.upsert({ where: { empId_weekStart_clientId: { empId, weekStart: ws, clientId } }, update: data, create: { empId, weekStart: ws, clientId, ...data } }));
    }
    res.json(out);
  }),
);

router.get(
  '/timesheets',
  h(async (req, res) => {
    const u = me(req);
    const scope = String(req.query.scope || 'mine');
    let where: any;
    if (scope === 'team') where = { empId: { in: await subordinates(meEmp(req)) } };
    else if (scope === 'all') {
      if (!R.HR_ANY.includes(u.role)) throw forbidden();
      where = {};
    } else where = { empId: meEmp(req) };
    if (req.query.status) where.status = String(req.query.status);
    const rows = await prisma.timesheet.findMany({ where, orderBy: { weekStart: 'desc' }, take: 200 });
    const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.empId) } }, select: { id: true, name: true, empCode: true } });
    const clients = await prisma.client.findMany({ where: { id: { in: rows.map((r) => r.clientId).filter(Boolean) } } });
    res.json(rows.map((r) => ({ ...r, lines: JSON.parse(r.lines), employee: emps.find((e) => e.id === r.empId), client: clients.find((c) => c.id === r.clientId)?.name ?? 'Internal' })));
  }),
);
router.post(
  '/timesheets/:id/submit',
  h(async (req, res) => {
    const t = await prisma.timesheet.findUnique({ where: { id: req.params.id } });
    if (!t || t.empId !== meEmp(req)) throw notFound();
    if (!['DRAFT', 'REJECTED'].includes(t.status)) throw bad('Timesheet already submitted');
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: t.empId } });
    await notifyEmp(emp.managerId, `Timesheet submitted: ${emp.name}, week ${t.weekStart}`, undefined, '/approvals');
    res.json(await prisma.timesheet.update({ where: { id: t.id }, data: { status: 'SUBMITTED', submittedAt: new Date() } }));
  }),
);
router.post(
  '/timesheets/:id/review',
  h(async (req, res) => {
    const u = me(req);
    const b = z.object({ action: z.enum(['APPROVE', 'RETURN']), comment: z.string().optional() }).parse(req.body);
    const t = await prisma.timesheet.findUnique({ where: { id: req.params.id } });
    if (!t) throw notFound();
    if (t.status !== 'SUBMITTED') throw bad('Timesheet is not awaiting TL review');
    if (!(await isManagerOf(u, t.empId))) throw forbidden();
    if (b.action === 'RETURN' && !b.comment) throw bad('Add a comment when returning');
    const status = b.action === 'RETURN' ? 'REJECTED' : t.clientId ? 'PENDING_CLIENT' : 'APPROVED';
    if (status === 'PENDING_CLIENT') {
      const cu = await prisma.user.findMany({ where: { clientId: t.clientId, status: 'ACTIVE' } });
      for (const c of cu) await notifyUser(c.id, 'Timesheet awaiting your approval', `Week of ${t.weekStart}`, '/timesheets');
    }
    await notifyEmp(t.empId, `Timesheet ${t.weekStart} ${b.action === 'APPROVE' ? 'approved by TL' : 'returned'}`, b.comment, '/timesheets');
    res.json(await prisma.timesheet.update({ where: { id: t.id }, data: { status, tlComment: b.comment, decidedAt: status === 'APPROVED' ? new Date() : null } }));
  }),
);
void eachDay;
