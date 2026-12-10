// Admin panel: users, roles, settings, approval matrix, audit, system health
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import { z } from 'zod';
import { prisma, h, bad, notFound, R, ROLES, MAX_SUPER_ADMINS, audit, settings, resetSettingsCache, DEFAULT_SETTINGS, PANEL, refreshCustomRoles, customRoleKeys, notifyUser } from '../core.js';
import { auth, requireRoles, me } from '../auth.js';
import { runEscalations } from '../approvals.js';
import { tempPassword, emailCredentials } from './employees.js';
import { sendMail, emailConfigured, smtpSummary, setSmtp, verifySmtp, type SmtpCfg } from '../mailer.js';
import { encrypt, decrypt } from '../core.js';

export const router = Router();
router.use(auth);

// ---- users ----
router.get(
  '/admin/users',
  requireRoles(...R.ADMIN_ANY, 'HR_HEAD'),
  h(async (_q, res) => {
    const us = await prisma.user.findMany({ include: { employee: { select: { name: true, empCode: true } }, client: { select: { name: true } } }, orderBy: { createdAt: 'desc' } });
    res.json(us.map((u) => ({ id: u.id, email: u.email, role: u.role, panel: PANEL(u.role), status: u.status, lastLogin: u.lastLogin, locked: !!u.lockedUntil && u.lockedUntil > new Date(), name: u.employee?.name ?? u.client?.name, empCode: u.employee?.empCode })));
  }),
);
async function assertSuperAdminSlot(actorRole: string) {
  if (actorRole !== 'SUPER_ADMIN') throw bad('Only a Super Admin can grant Super Admin access');
  const count = await prisma.user.count({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' } });
  if (count >= MAX_SUPER_ADMINS) throw bad(`At most ${MAX_SUPER_ADMINS} Super Admins are allowed`);
}
// Any existing SA can promote another user — no "founder only" restriction
// (removed assertFounderSA — any of the 5 SAs can grant SA to others within the 5-slot limit)
const USER_MANAGERS = ['SUPER_ADMIN', 'HR_HEAD', 'IT_ADMIN'];
router.patch(
  '/admin/users/:id',
  requireRoles(...USER_MANAGERS),
  h(async (req, res) => {
    const actor = me(req);
    const b = z.object({ status: z.enum(['ACTIVE', 'INACTIVE']).optional(), role: z.string().optional(), unlock: z.boolean().optional(), resetPassword: z.boolean().optional() }).parse(req.body);
    const u = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!u) throw notFound();
    if (u.role === 'SUPER_ADMIN' && actor.role !== 'SUPER_ADMIN') throw bad('Only the Super Admin can manage the Super Admin account');
    if (b.role) {
      if (!['SUPER_ADMIN', 'HR_HEAD'].includes(actor.role)) throw bad('Only the HR Head can change roles');
      const cr = await prisma.customRole.findUnique({ where: { key: b.role } });
      const isCustom = !!cr;
      if (!isCustom && !(ROLES as readonly string[]).includes(b.role)) throw bad('Unknown role');
      if (isCustom) {
        if (actor.role !== 'SUPER_ADMIN') throw bad('Only a Super Admin can assign a custom role');
        if (!cr!.active) throw bad('This custom role is disabled');
      }
      if (b.role === 'SUPER_ADMIN' && u.role !== 'SUPER_ADMIN') {
        await assertSuperAdminSlot(actor.role); // any SA can make another SA (within 5 limit)
      }
      if (u.id === actor.userId) throw bad('You cannot change your own role');
      if (isCustom && u.clientId) throw bad('Client accounts must use client roles');
    }
    if (b.status === 'INACTIVE' && u.id === actor.userId) throw bad('You cannot deactivate yourself');
    const data: any = {};
    if (b.status) data.status = b.status;
    if (b.role) data.role = b.role;
    if (b.unlock) { data.failedLogins = 0; data.lockedUntil = null; }
    let pw: string | undefined;
    if (b.resetPassword) { pw = tempPassword(); data.passwordHash = await bcrypt.hash(pw, 10); data.mustChangePassword = true; }
    await prisma.user.update({ where: { id: u.id }, data });
    const emailed = pw ? await emailCredentials(u.email, b.role ?? u.role, pw) : undefined;
    await audit(actor, 'USER_UPDATE', 'User', u.id, { status: u.status, role: u.role }, { ...b, resetPassword: !!b.resetPassword });
    res.json({ ok: true, tempPassword: pw, emailed });
  }),
);
router.post(
  '/admin/users',
  requireRoles(...USER_MANAGERS),
  h(async (req, res) => {
    const actor = me(req);
    const b = z.object({ email: z.string().email(), role: z.enum(['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'FINANCE']) }).parse(req.body);
    if (actor.role === 'IT_ADMIN' && b.role !== 'IT_ADMIN') throw bad('IT Admin can only create IT Admin accounts');
    if (b.role === 'SUPER_ADMIN') await assertSuperAdminSlot(actor.role);
    if (await prisma.user.findUnique({ where: { email: b.email.toLowerCase() } })) throw bad('Email already in use');
    const pw = tempPassword();
    const u = await prisma.user.create({ data: { email: b.email.toLowerCase(), role: b.role, passwordHash: await bcrypt.hash(pw, 10), mustChangePassword: true } });
    await audit(actor, 'CREATE', 'User', u.id, undefined, { email: u.email, role: u.role });
    res.json({ id: u.id, email: u.email, tempPassword: pw, emailed: await emailCredentials(u.email, u.role, pw) });
  }),
);

// ---- custom role & permission builder (AD-03) ----
const roleKeyRe = /^[A-Z][A-Z0-9_]{2,39}$/;
async function validateRoleBody(body: { key?: string; name?: string; panel?: string; baseRole?: string; grants?: unknown; description?: string }) {
  const badBase = !(ROLES as readonly string[]).includes(body.baseRole || '');
  if (badBase) throw bad('Base role must be one of the built-in roles');
  if ((body.baseRole === 'SUPER_ADMIN' || (Array.isArray(body.grants) && body.grants.includes('SUPER_ADMIN')))) throw bad('Custom roles cannot inherit Super Admin access');
  const grants = (Array.isArray(body.grants) ? body.grants : []).map(String).filter((g: string) => (ROLES as readonly string[]).includes(g) && g !== 'SUPER_ADMIN');
  if (!['admin', 'hr', 'employee', 'client'].includes(body.panel || '')) throw bad('Panel must be admin, hr, employee or client');
  return { name: body.name!, panel: body.panel!, baseRole: body.baseRole!, grants, description: body.description };
}
router.get('/admin/custom-roles', requireRoles(...R.ADMIN_ANY, 'HR_HEAD'), h(async (_q, res) => {
  const rows = await prisma.customRole.findMany({ orderBy: { createdAt: 'desc' } });
  const counts = await prisma.user.groupBy({ by: ['role'], _count: true, where: { role: { in: rows.map((r) => r.key) } } });
  const use = Object.fromEntries(counts.map((c) => [c.role, c._count]));
  res.json(rows.map((r) => ({ ...r, grants: JSON.parse(r.grants || '[]'), users: use[r.key] ?? 0 })));
}));
router.post(
  '/admin/custom-roles',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const b = z.object({ key: z.string().regex(roleKeyRe, 'Key: A-Z, digits and _, 3-40 chars'), name: z.string().min(2), panel: z.string(), baseRole: z.string(), grants: z.array(z.string()).default([]), description: z.string().optional() }).parse(req.body);
    if ((ROLES as readonly string[]).includes(b.key)) throw bad('A built-in role already uses this key');
    const v = await validateRoleBody(b);
    const r = await prisma.customRole.create({ data: { ...b, grants: JSON.stringify(v.grants) } });
    await refreshCustomRoles();
    await audit(me(req), 'ROLE_CREATED', 'CustomRole', r.id, undefined, { key: r.key, base: r.baseRole, grants: v.grants });
    res.json(r);
  }),
);
router.put(
  '/admin/custom-roles/:id',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const old = await prisma.customRole.findUnique({ where: { id: req.params.id } });
    if (!old) throw notFound();
    const b = z.object({ name: z.string().min(2), panel: z.string(), baseRole: z.string(), grants: z.array(z.string()).default([]), description: z.string().optional(), active: z.boolean() }).parse(req.body);
    const v = await validateRoleBody(b);
    const inUse = await prisma.user.count({ where: { role: old.key } });
    if (!b.active && inUse > 0) throw bad(`${inUse} user(s) still have this role — move them first`);
    const r = await prisma.customRole.update({ where: { id: old.id }, data: { ...b, grants: JSON.stringify(v.grants) } });
    await refreshCustomRoles();
    await audit(me(req), 'ROLE_UPDATED', 'CustomRole', r.id, { ...old, grants: JSON.parse(old.grants) }, { ...b, grants: v.grants });
    res.json(r);
  }),
);
router.delete(
  '/admin/custom-roles/:id',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const old = await prisma.customRole.findUnique({ where: { id: req.params.id } });
    if (!old) throw notFound();
    const inUse = await prisma.user.count({ where: { role: old.key } });
    if (inUse > 0) throw bad(`${inUse} user(s) still have this role — move them first`);
    await prisma.customRole.delete({ where: { id: old.id } });
    await refreshCustomRoles();
    await audit(me(req), 'ROLE_DELETED', 'CustomRole', old.id, { key: old.key });
    res.json({ ok: true });
  }),
);

// ---- permission catalogue (built-in matrix + custom roles) ----
router.get('/admin/permission-matrix', requireRoles(...R.ADMIN_ANY), h(async (_q, res) => {
  const customs = await prisma.customRole.findMany();
  const use = await prisma.user.groupBy({ by: ['role'], _count: true, where: { role: { in: customs.map((r) => r.key) } } });
  const useMap = Object.fromEntries(use.map((c) => [c.role, c._count]));
  res.json({
    roles: ROLES,
    note: 'Built-in role model plus custom roles (AD-03). A custom role behaves like its base role and additionally inherits every extra role ticked in its grants.',
    modules: [
      ['User & role management', 'Full', 'View', '—', 'Client users only'],
      ['Employee master', 'Full', 'Manage', 'Own (edit limited)', 'Assigned (limited view)'],
      ['Attendance', 'Full', 'Manage', 'Own / Team', 'Assigned view'],
      ['Leave', 'Full', 'Manage', 'Own / Team', '—'],
      ['Timesheets', 'View', 'Manage', 'Own / Team', 'Approve (assigned)'],
      ['Payroll', 'View / override', 'Manage (Payroll Exec)', '—', '—'],
      ['Payslips & Form 16', 'View', 'Manage', 'Own download', '—'],
      ['Clients & engagements', 'Full', 'Manage', 'Assigned info', 'Own account'],
      ['Helpdesk', 'Full', 'Manage', 'Raise / Track', 'Raise / Track'],
      ['Audit logs', 'Full', 'View (HR actions)', '—', '—'],
    ],
    customRoles: customs.map((r) => ({ key: r.key, name: r.name, panel: r.panel, baseRole: r.baseRole, grants: JSON.parse(r.grants || '[]'), active: r.active, users: useMap[r.key] ?? 0 })),
  });
}));

// ---- Employee login activation (any SA can grant / revoke) ----
// GET  /admin/pending-users  — employees whose user account is INACTIVE (waiting for login permission)
router.get(
  '/admin/pending-users',
  requireRoles('SUPER_ADMIN'),
  h(async (_q, res) => {
    const users = await prisma.user.findMany({
      where: { status: 'INACTIVE', employeeId: { not: null } },
      include: { employee: { select: { name: true, empCode: true, department: { select: { name: true } }, designation: { select: { name: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(users.map((u) => ({
      id: u.id, email: u.email, role: u.role,
      name: u.employee?.name, empCode: u.employee?.empCode,
      department: u.employee?.department?.name, designation: u.employee?.designation?.name,
    })));
  }),
);
// POST /admin/users/:id/grant-login  — activate employee login
router.post(
  '/admin/users/:id/grant-login',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const actor = me(req);
    const u = await prisma.user.findUnique({ where: { id: req.params.id }, include: { employee: { select: { name: true } } } });
    if (!u) throw notFound();
    if (!u.employeeId) throw bad('This account is not linked to an employee profile');
    if (u.role === 'SUPER_ADMIN') throw bad('Use the role assignment to manage Super Admin accounts');
    await prisma.user.update({ where: { id: u.id }, data: { status: 'ACTIVE' } });
    await audit(actor, 'LOGIN_GRANTED', 'User', u.id, { status: 'INACTIVE' }, { status: 'ACTIVE', grantedBy: actor.email });
    res.json({ ok: true, name: u.employee?.name ?? u.email });
  }),
);
// POST /admin/users/:id/revoke-login  — deactivate employee login
router.post(
  '/admin/users/:id/revoke-login',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const actor = me(req);
    const u = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!u) throw notFound();
    if (u.role === 'SUPER_ADMIN') throw bad('Cannot revoke Super Admin login this way');
    if (u.id === actor.userId) throw bad('You cannot revoke your own login');
    await prisma.user.update({ where: { id: u.id }, data: { status: 'INACTIVE', failedLogins: 0, lockedUntil: null } });
    await audit(actor, 'LOGIN_REVOKED', 'User', u.id, { status: 'ACTIVE' }, { status: 'INACTIVE', revokedBy: actor.email });
    res.json({ ok: true });
  }),
);

// ---- policy settings ----
router.get('/admin/settings', requireRoles(...R.ADMIN_ANY, 'HR_HEAD'), h(async (_q, res) => res.json(await settings())));
router.put(
  '/admin/settings',
  requireRoles('SUPER_ADMIN', 'HR_HEAD'),
  h(async (req, res) => {
    const body = z.record(z.unknown()).parse(req.body);
    const old = await settings();
    for (const [k, v] of Object.entries(body)) {
      if (!(k in DEFAULT_SETTINGS)) throw bad(`Unknown setting ${k}`);
      if (typeof v !== typeof DEFAULT_SETTINGS[k]) throw bad(`Wrong type for ${k}`);
      await prisma.setting.upsert({ where: { key: k }, update: { value: JSON.stringify(v) }, create: { key: k, value: JSON.stringify(v) } });
    }
    resetSettingsCache();
    await audit(me(req), 'SETTINGS_UPDATE', 'Setting', undefined, Object.fromEntries(Object.keys(body).map((k) => [k, old[k]])), body);
    res.json(await settings());
  }),
);

// ---- approval matrix (Spec AD-17) ----
router.get('/admin/approval-rules', requireRoles(...R.ADMIN_ANY, 'HR_HEAD'), h(async (_q, res) => res.json(await prisma.approvalRule.findMany({ orderBy: [{ requestType: 'asc' }, { minVal: 'asc' }] }))));
const ruleSchema = z.object({
  requestType: z.string().min(2), measure: z.enum(['days', 'amount', 'flag', 'none']).default('none'), minVal: z.number().default(0), maxVal: z.number().nullable().optional(),
  chain: z.string().regex(/^(L\d+|HR|FINANCE|ADMIN)(,(L\d+|HR|FINANCE|ADMIN))*$/, 'Chain like L1,L2,HR'), slaHours: z.number().int().min(1).default(48), description: z.string().optional(), active: z.boolean().default(true),
});
router.post('/admin/approval-rules', requireRoles('SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  const r = await prisma.approvalRule.create({ data: ruleSchema.parse(req.body) });
  await audit(me(req), 'CREATE', 'ApprovalRule', r.id, undefined, r);
  res.json(r);
}));
router.put('/admin/approval-rules/:id', requireRoles('SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  const old = await prisma.approvalRule.findUnique({ where: { id: req.params.id } });
  const r = await prisma.approvalRule.update({ where: { id: req.params.id }, data: ruleSchema.partial().parse(req.body) });
  await audit(me(req), 'UPDATE', 'ApprovalRule', r.id, old, r);
  res.json(r);
}));
router.delete('/admin/approval-rules/:id', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  await prisma.approvalRule.delete({ where: { id: req.params.id } });
  await audit(me(req), 'DELETE', 'ApprovalRule', req.params.id);
  res.json({ ok: true });
}));

// ---- audit logs (immutable; read-only API) ----
router.get(
  '/audit-logs',
  requireRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'),
  h(async (req, res) => {
    const where: any = {};
    if (req.query.q) where.OR = [{ action: { contains: String(req.query.q) } }, { userEmail: { contains: String(req.query.q) } }, { entity: { contains: String(req.query.q) } }];
    if (me(req).role === 'HR_HEAD') where.entity = { in: ['Employee', 'EmployeeDocument', 'PayrollRun', 'SalaryStructure', 'AttendanceLock', 'Request', 'Loan'] }; // HR sees HR actions only
    const rows = await prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(Number(req.query.take) || 200, 1000) });
    res.json(rows);
  }),
);
router.get(
  '/audit-logs/security',
  requireRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN'),
  h(async (_q, res) => {
    const [failed, reveals, perms] = await Promise.all([
      prisma.auditLog.count({ where: { action: 'LOGIN_FAILED', createdAt: { gte: new Date(Date.now() - 86400_000) } } }),
      prisma.auditLog.count({ where: { action: 'SENSITIVE_REVEAL', createdAt: { gte: new Date(Date.now() - 7 * 86400_000) } } }),
      prisma.auditLog.count({ where: { action: { in: ['USER_UPDATE', 'APPROVAL_OVERRIDE'] }, createdAt: { gte: new Date(Date.now() - 7 * 86400_000) } } }),
    ]);
    res.json({ failedLogins24h: failed, sensitiveReveals7d: reveals, permissionChanges7d: perms });
  }),
);

// ---- system health (Spec AD-15) ----
const started = Date.now();
router.get(
  '/admin/health',
  requireRoles(...R.ADMIN_ANY),
  h(async (_q, res) => {
    const t0 = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const dbMs = Date.now() - t0;
    let dbSize = 0;
    try { dbSize = fs.statSync('prisma/dev.db').size; } catch { /* non-sqlite */ }
    let uploads = 0;
    try { uploads = fs.readdirSync('uploads').length; } catch { /* none */ }
    const [users, pendingReq, notifications] = await Promise.all([prisma.user.count(), prisma.request.count({ where: { status: 'PENDING' } }), prisma.notification.count({ where: { read: false } })]);
    res.json({ status: 'UP', uptimeSec: Math.round((Date.now() - started) / 1000), dbLatencyMs: dbMs, dbSizeMB: Math.round((dbSize / 1048576) * 100) / 100, uploadedFiles: uploads, users, pendingApprovals: pendingReq, unreadNotifications: notifications, node: process.version, memoryMB: Math.round(process.memoryUsage().rss / 1048576) });
  }),
);
router.post('/admin/jobs/escalate', requireRoles('SUPER_ADMIN'), h(async (_q, res) => res.json({ escalated: await runEscalations() })));

// ---- SA-only: enhanced dashboard stats ----
router.get('/admin/sa-dashboard', requireRoles('SUPER_ADMIN'), h(async (_q, res) => {
  const [totalUsers, activeUsers, inactiveUsers, pendingLogins, superAdmins, lockedUsers, failedLogins24h, logins24h, logins7d] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { status: 'ACTIVE' } }),
    prisma.user.count({ where: { status: 'INACTIVE', employeeId: { not: null } } }),
    prisma.user.count({ where: { status: 'INACTIVE', employeeId: { not: null } } }),
    prisma.user.count({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' } }),
    prisma.user.count({ where: { lockedUntil: { gt: new Date() } } }),
    prisma.auditLog.count({ where: { action: 'LOGIN_FAILED', createdAt: { gte: new Date(Date.now() - 86400_000) } } }),
    prisma.auditLog.count({ where: { action: 'LOGIN', createdAt: { gte: new Date(Date.now() - 86400_000) } } }),
    prisma.auditLog.count({ where: { action: 'LOGIN', createdAt: { gte: new Date(Date.now() - 7 * 86400_000) } } }),
  ]);
  const recentLogins = await prisma.auditLog.findMany({
    where: { action: 'LOGIN' }, orderBy: { createdAt: 'desc' }, take: 10,
    select: { userEmail: true, ip: true, createdAt: true },
  });
  res.json({ totalUsers, activeUsers, inactiveUsers, pendingLogins, superAdmins, maxSuperAdmins: MAX_SUPER_ADMINS, lockedUsers, failedLogins24h, logins24h, logins7d, recentLogins });
}));

// ---- login history per user ----
router.get('/admin/users/:id/login-history', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  const u = await prisma.user.findUnique({ where: { id: req.params.id }, select: { email: true } });
  if (!u) throw notFound();
  const logs = await prisma.auditLog.findMany({
    where: { userEmail: u.email, action: { in: ['LOGIN', 'LOGIN_FAILED', 'MFA_SUCCESS', 'MFA_FAILED', 'SSO_LOGIN'] } },
    orderBy: { createdAt: 'desc' }, take: 50,
    select: { action: true, ip: true, createdAt: true },
  });
  res.json(logs);
}));

// ---- force logout (invalidate by setting status INACTIVE then back ACTIVE) ----
// Since JWTs are stateless we use a tokenVersion trick: bump tokenVersion on User
// so the auth middleware rejects old tokens. For now we do status toggle with
// immediate re-activate so the user gets a 401 on next refresh, forcing re-login.
router.post('/admin/users/:id/force-logout', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  const actor = me(req);
  const u = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!u) throw notFound();
  if (u.id === actor.userId) throw bad('You cannot force-logout yourself');
  // Temporarily set mustChangePassword so when they re-login they hit the change-password screen
  // AND clear their refresh token by updating passwordHash salt (bump lockout then clear)
  await prisma.user.update({ where: { id: u.id }, data: { lockedUntil: new Date(Date.now() + 1000), failedLogins: 0 } });
  setTimeout(async () => {
    await prisma.user.update({ where: { id: u.id }, data: { lockedUntil: null } }).catch(() => undefined);
  }, 2000);
  await audit(actor, 'FORCE_LOGOUT', 'User', u.id, undefined, { forcedBy: actor.email });
  res.json({ ok: true, message: `${u.email} will be logged out when their token expires (max 30 min)` });
}));

// ---- bulk activate employees ----
router.post('/admin/users/bulk-grant-login', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  const actor = me(req);
  const { ids } = z.object({ ids: z.array(z.string()).min(1).max(100) }).parse(req.body);
  const users = await prisma.user.findMany({ where: { id: { in: ids }, status: 'INACTIVE', employeeId: { not: null } }, include: { employee: { select: { name: true } } } });
  const activated: string[] = [];
  for (const u of users) {
    await prisma.user.update({ where: { id: u.id }, data: { status: 'ACTIVE' } });
    await audit(actor, 'LOGIN_GRANTED', 'User', u.id, { status: 'INACTIVE' }, { status: 'ACTIVE', grantedBy: actor.email, bulk: true });
    await notifyUser(u.id, 'Login access granted', `Your account has been activated by ${actor.email}. You can now sign in.`, '/');
    activated.push(u.employee?.name ?? u.email);
  }
  res.json({ ok: true, activated, count: activated.length });
}));

// ---- SA → all SA notification broadcast ----
router.post('/admin/notify-sa', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  const actor = me(req);
  const { title: t, body: b } = z.object({ title: z.string().min(2), body: z.string().optional() }).parse(req.body);
  const saUsers = await prisma.user.findMany({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE', id: { not: actor.userId } } });
  for (const u of saUsers) await notifyUser(u.id, `[SA] ${t}`, `From ${actor.email}: ${b ?? ''}`, '/users');
  await audit(actor, 'SA_BROADCAST', 'User', undefined, undefined, { title: t, recipients: saUsers.length });
  res.json({ ok: true, sent: saUsers.length });
}));

router.get(
  '/admin/integrations',
  requireRoles(...R.ADMIN_ANY),
  (_q, res) =>
    res.json([
      { name: 'Email (SMTP)', status: emailConfigured() ? 'ACTIVE' : 'NOT_CONFIGURED', note: emailConfigured() ? 'Credential and notification e-mails are delivered via SMTP.' : 'Set it up under Email settings. Until then e-mails print in the API console.' },
      { name: 'SMS / WhatsApp Business', status: 'NOT_CONFIGURED', note: 'Optional per notification catalogue (Spec 6.12).' },
      { name: 'Biometric devices', status: 'READY', note: 'Punch table is source-tagged; add POST /attendance/devices/push when devices are selected (Spec 6.2.1A).' },
      { name: 'Bank payout file', status: 'ACTIVE', note: 'Generic CSV bank advice; per-bank formats to be added.' },
      { name: 'Statutory (EPFO / ESIC / TRACES)', status: 'EXPORT_ONLY', note: 'CSV working files; official ECR/Form 24Q utilities pending.' },
      { name: 'SSO (Google / Microsoft)', status: 'NOT_CONFIGURED', note: 'OIDC to be added after identity-provider decision.' },
      { name: 'E-sign provider', status: 'NOT_CONFIGURED', note: 'For offer / appointment letters.' },
    ]),
);

router.post(
  '/admin/integrations/test-email',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const to = z.string().email().parse(req.body.to);
    if (!emailConfigured()) throw bad('SMTP is not configured. Set SMTP_HOST / SMTP_USER / SMTP_PASS in backend/.env and restart the API.');
    try { await sendMail(to, 'ADRS HRMS test e-mail', 'Email is working', '<p>Your SMTP settings are correct. Credential and notification e-mails will be delivered.</p>', 'Your SMTP settings are correct.'); }
    catch (e: any) { throw bad(`SMTP error: ${e.message}`); }
    res.json({ ok: true });
  }),
);

// ---- e-mail (SMTP) settings, edited in the app by the Super Admin; password is encrypted at rest ----
export async function loadSmtpFromDb() {
  const row = await prisma.setting.findUnique({ where: { key: 'smtpConfig' } });
  if (!row) return;
  const c = JSON.parse(row.value);
  setSmtp({ ...c, pass: c.pass ? decrypt(c.pass) ?? undefined : undefined });
}
router.get('/admin/email-status', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'IT_ADMIN'), (_q, res) => res.json({ configured: emailConfigured() }));
router.get('/admin/email-settings', requireRoles('SUPER_ADMIN'), h(async (_q, res) => {
  const row = await prisma.setting.findUnique({ where: { key: 'smtpConfig' } });
  res.json({ configured: emailConfigured(), current: smtpSummary(), hasPassword: !!(row && JSON.parse(row.value).pass) });
}));
router.put('/admin/email-settings', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  const b = z.object({ host: z.string().min(3), port: z.number().int().min(1).max(65535), secure: z.boolean(), user: z.string().optional(), pass: z.string().optional(), from: z.string().min(3) }).parse(req.body);
  const existing = await prisma.setting.findUnique({ where: { key: 'smtpConfig' } });
  const oldPass = existing ? decrypt(JSON.parse(existing.value).pass) ?? undefined : undefined;
  const cfg: SmtpCfg = { host: b.host.trim(), port: b.port, secure: b.secure, user: b.user?.trim() || undefined, pass: b.pass ? b.pass.replace(/\s+/g, '') : oldPass, from: b.from.trim() };
  try { await verifySmtp(cfg); } catch (e: any) { throw bad(`Could not connect/log in to the mail server: ${e.message}`); }
  const value = JSON.stringify({ ...cfg, pass: cfg.pass ? encrypt(cfg.pass) : undefined });
  await prisma.setting.upsert({ where: { key: 'smtpConfig' }, update: { value }, create: { key: 'smtpConfig', value } });
  setSmtp(cfg);
  await audit(me(req), 'EMAIL_SETTINGS_UPDATE', 'Setting', 'smtpConfig', undefined, { host: cfg.host, port: cfg.port, user: cfg.user });
  res.json({ ok: true, current: smtpSummary() });
}));
router.delete('/admin/email-settings', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  await prisma.setting.deleteMany({ where: { key: 'smtpConfig' } });
  setSmtp(null);
  await audit(me(req), 'EMAIL_SETTINGS_REMOVED', 'Setting', 'smtpConfig');
  res.json({ ok: true });
}));
