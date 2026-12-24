// IT-company modules: projects & sprints, skill matrix & certifications, employee referrals
import { Router } from 'express';
import { z } from 'zod';
import { prisma, h, bad, forbidden, notFound, R, audit, today, addDays, notifyEmp, notifyRole } from '../core.js';
import { auth, requireRoles, me, meEmp, hasReports, isManagerOf } from '../auth.js';

export const router = Router();
router.use(auth);

const canManage = async (u: ReturnType<typeof me>) => R.HR_MANAGE.includes(u.role) || (!!u.empId && (await hasReports(u.empId)));
const seesAll = (role: string) => R.HR_ANY.includes(role) || role === 'IT_ADMIN';

async function projectAccess(u: ReturnType<typeof me>, projectId: string, write = false) {
  const p = await prisma.project.findUnique({ where: { id: projectId }, include: { members: true } });
  if (!p) throw notFound('Project not found');
  const isMember = !!u.empId && (p.managerId === u.empId || p.members.some((m) => m.empId === u.empId));
  if (write) {
    if (!(R.HR_MANAGE.includes(u.role) || p.managerId === u.empId || (isMember && (await hasReports(u.empId!))))) throw forbidden('Only the project manager, a Team Lead on the project, or HR can change this');
  } else if (!seesAll(u.role) && !isMember) throw forbidden('You are not on this project');
  return p;
}

// ====================== PROJECTS ======================
router.get(
  '/projects',
  h(async (req, res) => {
    const u = me(req);
    if (u.panel === 'client') throw forbidden();
    const where = seesAll(u.role) ? {} : { OR: [{ managerId: u.empId ?? '-' }, { members: { some: { empId: u.empId ?? '-' } } }] };
    const rows = await prisma.project.findMany({ where, include: { members: true, sprints: { where: { status: 'ACTIVE' } } }, orderBy: { createdAt: 'desc' } });
    const tasks = await prisma.task.groupBy({ by: ['projectId', 'status'], where: { projectId: { in: rows.map((r) => r.id) } }, _count: true });
    const projectPeople = [...new Set(rows.flatMap((r) => [r.managerId, ...r.members.map((m) => m.empId)]).filter(Boolean) as string[])];
    const [mgrs, clients] = await Promise.all([
      prisma.employee.findMany({ where: { id: { in: projectPeople } }, select: { id: true, name: true } }),
      prisma.client.findMany({ where: { id: { in: rows.map((r) => r.clientId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
    ]);
    res.json(rows.map((p) => {
      const t = tasks.filter((x) => x.projectId === p.id);
      const total = t.reduce((a, x) => a + x._count, 0);
      const done = t.filter((x) => x.status === 'COMPLETED').reduce((a, x) => a + x._count, 0);
      return { ...p, members: undefined, memberCount: p.members.length, memberNames: p.members.map((m) => mgrs.find((e) => e.id === m.empId)?.name).filter(Boolean), activeSprint: p.sprints[0]?.name ?? null, sprints: undefined, manager: mgrs.find((m) => m.id === p.managerId)?.name, client: clients.find((c) => c.id === p.clientId)?.name, taskTotal: total, taskDone: done };
    }));
  }),
);

const projectBody = z.object({
  name: z.string().min(2), code: z.string().min(2).max(12).optional(), type: z.enum(['CLIENT', 'PRODUCT', 'INTERNAL']).default('CLIENT'),
  clientId: z.string().optional().nullable(), managerId: z.string().optional().nullable(), status: z.enum(['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED']).default('ACTIVE'),
  startDate: z.string().optional().nullable(), endDate: z.string().optional().nullable(), techStack: z.string().optional().nullable(), description: z.string().optional().nullable(),
});

router.post(
  '/projects',
  h(async (req, res) => {
    const u = me(req);
    if (!(await canManage(u))) throw forbidden('Only managers and HR can create projects');
    const b = projectBody.parse(req.body);
    if (b.type === 'CLIENT' && !b.clientId) throw bad('Pick the client for a client project');
    if (b.startDate && b.endDate && b.endDate < b.startDate) throw bad('End date is before start date');
    const count = await prisma.project.count();
    const code = (b.code ?? `PRJ-${String(count + 1).padStart(3, '0')}`).toUpperCase();
    if (await prisma.project.findUnique({ where: { code } })) throw bad(`Project code ${code} already exists`);
    const p = await prisma.project.create({ data: { ...b, code } });
    if (b.managerId) await prisma.projectMember.create({ data: { projectId: p.id, empId: b.managerId, role: 'Project Manager', allocPct: 20 } });
    await audit(u, 'CREATE', 'Project', p.id, undefined, p);
    res.json(p);
  }),
);

router.get(
  '/projects/:id',
  h(async (req, res) => {
    const u = me(req);
    const p = await projectAccess(u, req.params.id);
    const [emps, sprints, tasks, client] = await Promise.all([
      prisma.employee.findMany({ where: { id: { in: [...p.members.map((m) => m.empId), p.managerId].filter(Boolean) as string[] } }, select: { id: true, name: true, empCode: true, skills: true } }),
      prisma.sprint.findMany({ where: { projectId: p.id }, orderBy: { startDate: 'asc' } }),
      prisma.task.findMany({ where: { projectId: p.id }, include: { assignee: { select: { id: true, name: true } } }, orderBy: { createdAt: 'desc' } }),
      p.clientId ? prisma.client.findUnique({ where: { id: p.clientId }, select: { name: true } }) : null,
    ]);
    const stats = (list: typeof tasks) => ({ tasks: list.length, points: list.reduce((a, t) => a + (t.storyPoints ?? 0), 0), donePoints: list.filter((t) => t.status === 'COMPLETED').reduce((a, t) => a + (t.storyPoints ?? 0), 0), done: list.filter((t) => t.status === 'COMPLETED').length, bugs: list.filter((t) => t.kind === 'BUG' && t.status !== 'COMPLETED').length });
    res.json({
      ...p,
      manager: emps.find((e) => e.id === p.managerId)?.name,
      client: client?.name,
      members: p.members.map((m) => ({ ...m, ...emps.find((e) => e.id === m.empId) })),
      sprints: sprints.map((s) => ({ ...s, ...stats(tasks.filter((t) => t.sprintId === s.id)) })),
      backlog: tasks.filter((t) => !t.sprintId && t.status !== 'COMPLETED' && t.status !== 'CANCELLED'),
      tasks,
      stats: stats(tasks),
      canWrite: R.HR_MANAGE.includes(u.role) || p.managerId === u.empId,
    });
  }),
);

router.patch(
  '/projects/:id',
  h(async (req, res) => {
    const u = me(req);
    const p = await projectAccess(u, req.params.id, true);
    const b = projectBody.partial().parse(req.body);
    const up = await prisma.project.update({ where: { id: p.id }, data: b });
    await audit(u, 'UPDATE', 'Project', p.id, p, up);
    res.json(up);
  }),
);

router.post(
  '/projects/:id/members',
  h(async (req, res) => {
    const u = me(req);
    const p = await projectAccess(u, req.params.id, true);
    const b = z.object({ empId: z.string(), role: z.string().default('Developer'), allocPct: z.number().int().min(1).max(100).default(100) }).parse(req.body);
    const m = await prisma.projectMember.upsert({ where: { projectId_empId: { projectId: p.id, empId: b.empId } }, update: { role: b.role, allocPct: b.allocPct }, create: { projectId: p.id, ...b } });
    await notifyEmp(b.empId, `You were added to project ${p.name}`, b.role, '/projects');
    res.json(m);
  }),
);
router.delete(
  '/projects/:id/members/:empId',
  h(async (req, res) => {
    await projectAccess(me(req), req.params.id, true);
    await prisma.projectMember.delete({ where: { projectId_empId: { projectId: req.params.id, empId: req.params.empId } } });
    res.json({ ok: true });
  }),
);

// ====================== SPRINTS ======================
router.post(
  '/projects/:id/sprints',
  h(async (req, res) => {
    const p = await projectAccess(me(req), req.params.id, true);
    const b = z.object({ name: z.string().min(2), goal: z.string().optional(), startDate: z.string(), endDate: z.string() }).parse(req.body);
    if (b.endDate < b.startDate) throw bad('Sprint ends before it starts');
    res.json(await prisma.sprint.create({ data: { ...b, projectId: p.id } }));
  }),
);
router.patch(
  '/sprints/:id',
  h(async (req, res) => {
    const u = me(req);
    const sp = await prisma.sprint.findUnique({ where: { id: req.params.id } });
    if (!sp) throw notFound();
    await projectAccess(u, sp.projectId, true);
    const b = z.object({ status: z.enum(['PLANNED', 'ACTIVE', 'CLOSED']).optional(), name: z.string().optional(), goal: z.string().optional(), startDate: z.string().optional(), endDate: z.string().optional() }).parse(req.body);
    if (b.status === 'ACTIVE' && (await prisma.sprint.count({ where: { projectId: sp.projectId, status: 'ACTIVE', id: { not: sp.id } } }))) throw bad('Close the currently active sprint before starting another');
    let moved = 0;
    if (b.status === 'CLOSED' && sp.status !== 'CLOSED') {
      // unfinished work goes back to the backlog
      const r = await prisma.task.updateMany({ where: { sprintId: sp.id, status: { notIn: ['COMPLETED', 'CANCELLED'] } }, data: { sprintId: null } });
      moved = r.count;
    }
    const up = await prisma.sprint.update({ where: { id: sp.id }, data: b });
    await audit(u, 'SPRINT_UPDATE', 'Sprint', sp.id, { status: sp.status }, b);
    res.json({ ...up, movedToBacklog: moved });
  }),
);

/** plan a task: assign to project / sprint / story points */
router.patch(
  '/tasks/:id/planning',
  h(async (req, res) => {
    const u = me(req);
    const b = z.object({ projectId: z.string().nullable().optional(), sprintId: z.string().nullable().optional(), storyPoints: z.number().int().min(0).max(100).nullable().optional(), kind: z.enum(['TASK', 'STORY', 'BUG', 'EPIC']).optional() }).parse(req.body);
    const t = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!t) throw notFound();
    const projectId = b.projectId === undefined ? t.projectId : b.projectId;
    if (projectId) await projectAccess(u, projectId, true);
    if (b.sprintId) {
      const sp = await prisma.sprint.findUnique({ where: { id: b.sprintId } });
      if (!sp || sp.projectId !== projectId) throw bad('That sprint does not belong to the task\'s project');
      if (sp.status === 'CLOSED') throw bad('Sprint is closed');
    }
    res.json(await prisma.task.update({ where: { id: t.id }, data: { ...b, ...(b.projectId === null ? { sprintId: null } : {}) } }));
  }),
);

// ====================== SKILLS & CERTIFICATIONS ======================
const DEFAULT_SKILLS: [string, string][] = [
  ['JavaScript', 'Language'], ['TypeScript', 'Language'], ['Python', 'Language'], ['Java', 'Language'], ['Kotlin', 'Language'], ['Go', 'Language'], ['C#', 'Language'], ['PHP', 'Language'], ['Swift', 'Language'],
  ['React', 'Framework'], ['Angular', 'Framework'], ['Vue', 'Framework'], ['Node.js', 'Framework'], ['Spring Boot', 'Framework'], ['Django', 'Framework'], ['.NET', 'Framework'], ['Flutter', 'Framework'], ['React Native', 'Framework'],
  ['AWS', 'Cloud'], ['Azure', 'Cloud'], ['GCP', 'Cloud'], ['Docker', 'DevOps'], ['Kubernetes', 'DevOps'], ['Terraform', 'DevOps'], ['CI/CD', 'DevOps'], ['Linux', 'DevOps'],
  ['PostgreSQL', 'Database'], ['MySQL', 'Database'], ['MongoDB', 'Database'], ['Redis', 'Database'], ['Elasticsearch', 'Database'],
  ['Manual Testing', 'Testing'], ['Selenium', 'Testing'], ['API Testing', 'Testing'], ['Performance Testing', 'Testing'],
  ['UI/UX Design', 'Design'], ['Figma', 'Design'], ['Data Engineering', 'Data'], ['Machine Learning', 'Data'], ['Power BI', 'Data'],
  ['Cybersecurity', 'Security'], ['Agile / Scrum', 'Process'], ['Project Management', 'Process'], ['Business Analysis', 'Process'],
];
let seeded = false;
async function ensureSkills() {
  if (seeded) return;
  if ((await prisma.skill.count()) === 0) for (const [name, category] of DEFAULT_SKILLS) await prisma.skill.create({ data: { name, category } }).catch(() => null);
  seeded = true;
}

router.get('/skills', h(async (_q, res) => { await ensureSkills(); res.json(await prisma.skill.findMany({ orderBy: [{ category: 'asc' }, { name: 'asc' }] })); }));
router.post(
  '/skills',
  h(async (req, res) => {
    if (me(req).panel === 'client') throw forbidden();
    const b = z.object({ name: z.string().min(1).max(40), category: z.string().default('Technical') }).parse(req.body);
    const ex = (await prisma.skill.findMany()).find((s) => s.name.toLowerCase() === b.name.trim().toLowerCase());
    if (ex) return res.json(ex);
    res.json(await prisma.skill.create({ data: { name: b.name.trim(), category: b.category } }));
  }),
);

async function skillList(empId: string) {
  const [rows, all] = await Promise.all([prisma.employeeSkill.findMany({ where: { empId } }), prisma.skill.findMany()]);
  return rows.map((r) => ({ ...r, name: all.find((s) => s.id === r.skillId)?.name, category: all.find((s) => s.id === r.skillId)?.category })).sort((a, b) => b.level - a.level);
}
router.get('/skills/mine', h(async (req, res) => res.json(await skillList(meEmp(req)))));
router.get(
  '/employees/:id/skills',
  h(async (req, res) => {
    const u = me(req);
    if (req.params.id !== u.empId && !seesAll(u.role) && !(await isManagerOf(u, req.params.id))) throw forbidden();
    res.json(await skillList(req.params.id));
  }),
);
router.put(
  '/skills/mine',
  h(async (req, res) => {
    const empId = meEmp(req);
    const items = z.array(z.object({ skillId: z.string(), level: z.number().int().min(1).max(5), years: z.number().min(0).max(40).default(0) })).max(60).parse(req.body.skills);
    await prisma.employeeSkill.deleteMany({ where: { empId } });
    for (const i of items) await prisma.employeeSkill.create({ data: { empId, ...i } });
    // keep the plain-text skills field (used by directory/bench search) in sync
    const all = await prisma.skill.findMany({ where: { id: { in: items.map((i) => i.skillId) } } });
    await prisma.employee.update({ where: { id: empId }, data: { skills: all.map((s) => s.name).join(', ') } });
    res.json(await skillList(empId));
  }),
);

/** Find people by required skills (all must match) — for staffing a project. Shows free capacity. */
router.get(
  '/skills/search',
  requireRoles(...R.HR_ANY, 'IT_ADMIN'),
  h(async (req, res) => {
    const names = String(req.query.skills || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const minLevel = Number(req.query.minLevel || 1);
    const [skills, rows, emps, alloc, pm] = await Promise.all([
      prisma.skill.findMany(), prisma.employeeSkill.findMany(), prisma.employee.findMany({ where: { status: 'ACTIVE' }, include: { designation: true } }),
      prisma.allocation.groupBy({ by: ['empId'], where: { status: 'ACTIVE' }, _sum: { pct: true } }), prisma.projectMember.groupBy({ by: ['empId'], _sum: { allocPct: true } }),
    ]);
    const want = skills.filter((s) => names.includes(s.name.toLowerCase()));
    res.json(
      emps
        .map((e) => {
          const mine = rows.filter((r) => r.empId === e.id);
          const hits = want.map((w) => mine.find((m) => m.skillId === w.id));
          return { id: e.id, empCode: e.empCode, name: e.name, designation: e.designation?.name, allocated: Math.max(alloc.find((a) => a.empId === e.id)?._sum.pct ?? 0, pm.find((a) => a.empId === e.id)?._sum.allocPct ?? 0), matched: hits.filter(Boolean).map((m) => ({ skill: skills.find((s) => s.id === m!.skillId)?.name, level: m!.level, years: m!.years })), ok: want.length === names.length && hits.every((m) => m && m.level >= minLevel) };
        })
        .filter((e) => (names.length ? e.ok : true))
        .map(({ ok, ...e }) => ({ ...e, free: 100 - e.allocated }))
        .sort((a, b) => b.free - a.free),
    );
  }),
);

router.get(
  '/certifications',
  h(async (req, res) => {
    const u = me(req);
    const all = req.query.scope === 'all' && seesAll(u.role);
    const rows = await prisma.certification.findMany({ where: all ? {} : { empId: meEmp(req) }, orderBy: { expiry: 'asc' } });
    const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.empId) } }, select: { id: true, name: true } });
    const t = today(), soon = addDays(t, 60);
    res.json(rows.map((c) => ({ ...c, employee: emps.find((e) => e.id === c.empId)?.name, expired: !!c.expiry && c.expiry < t, expiringSoon: !!c.expiry && c.expiry >= t && c.expiry <= soon })));
  }),
);
router.post(
  '/certifications',
  h(async (req, res) => {
    const u = me(req);
    const b = z.object({ empId: z.string().optional(), name: z.string().min(2), issuer: z.string().optional(), issuedOn: z.string().optional(), expiry: z.string().optional(), credentialId: z.string().optional() }).parse(req.body);
    const empId = b.empId ?? meEmp(req);
    if (empId !== u.empId && !R.HR_MANAGE.includes(u.role)) throw forbidden();
    if (b.issuedOn && b.expiry && b.expiry < b.issuedOn) throw bad('Expiry is before the issue date');
    res.json(await prisma.certification.create({ data: { ...b, empId, verified: R.HR_MANAGE.includes(u.role) && empId !== u.empId } }));
  }),
);
router.post('/certifications/:id/verify', requireRoles(...R.HR_MANAGE), h(async (req, res) => res.json(await prisma.certification.update({ where: { id: req.params.id }, data: { verified: true } }))));
router.delete(
  '/certifications/:id',
  h(async (req, res) => {
    const u = me(req);
    const c = await prisma.certification.findUnique({ where: { id: req.params.id } });
    if (!c) throw notFound();
    if (!(R.HR_MANAGE.includes(u.role) || (c.empId === u.empId && !c.verified))) throw forbidden('Verified certificates can only be removed by HR');
    await prisma.certification.delete({ where: { id: c.id } });
    res.json({ ok: true });
  }),
);

// ====================== REFERRALS ======================
router.get(
  '/referrals',
  h(async (req, res) => {
    const u = me(req);
    const all = req.query.scope === 'all' && R.HR_ANY.includes(u.role);
    const rows = await prisma.referral.findMany({ where: all ? {} : { referrerId: meEmp(req) }, orderBy: { createdAt: 'desc' } });
    const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.referrerId) } }, select: { id: true, name: true } });
    res.json(rows.map((r) => ({ ...r, referrer: emps.find((e) => e.id === r.referrerId)?.name })));
  }),
);
router.post(
  '/referrals',
  h(async (req, res) => {
    const b = z.object({ candidateName: z.string().min(2), email: z.string().email(), phone: z.string().optional(), requisitionId: z.string().optional(), notes: z.string().optional() }).parse(req.body);
    if (await prisma.referral.findFirst({ where: { email: b.email.toLowerCase() } })) throw bad('This person has already been referred');
    const r = await prisma.referral.create({ data: { ...b, email: b.email.toLowerCase(), referrerId: meEmp(req) } });
    await notifyRole(['HR_HEAD', 'HR_EXEC', 'RECRUITER'], `New referral: ${b.candidateName}`, undefined, '/referrals');
    res.json(r);
  }),
);
router.patch(
  '/referrals/:id',
  requireRoles(...R.RECRUIT),
  h(async (req, res) => {
    const b = z.object({ status: z.enum(['SUBMITTED', 'SCREENING', 'INTERVIEW', 'HIRED', 'REJECTED']).optional(), bonus: z.number().min(0).optional(), bonusPaid: z.boolean().optional() }).parse(req.body);
    if ((b.bonus !== undefined || b.bonusPaid !== undefined) && !['SUPER_ADMIN', 'HR_HEAD'].includes(me(req).role)) throw forbidden('Referral bonuses are set by the HR Head');
    const r = await prisma.referral.update({ where: { id: req.params.id }, data: b });
    if (b.status) await notifyEmp(r.referrerId, `Your referral ${r.candidateName}: ${b.status.toLowerCase()}`, undefined, '/referrals');
    res.json(r);
  }),
);
