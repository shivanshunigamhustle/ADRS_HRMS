// Admin panel: users, roles, settings, approval matrix, audit, system health
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma, h, bad, forbidden, notFound, R, ROLES, MAX_SUPER_ADMINS, audit, settings, resetSettingsCache, DEFAULT_SETTINGS, PANEL, notifyUser } from '../core.js';
import { auth, requireRoles, me } from '../auth.js';
import { runEscalations } from '../approvals.js';
import { tempPassword, emailCredentials } from './employees.js';
import { sendMail, emailConfigured, smtpSummary, smtpLastError, setSmtp, verifySmtp, type SmtpCfg } from '../mailer.js';
import { encrypt, decrypt } from '../core.js';
import { deliverTrackedEmail, escapeEmailHtml } from '../emailDelivery.js';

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
  if ((await prisma.user.count({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' } })) >= MAX_SUPER_ADMINS) throw bad(`At most ${MAX_SUPER_ADMINS} people can have Super Admin access`);
}
const USER_MANAGERS = ['SUPER_ADMIN', 'HR_HEAD', 'IT_ADMIN'];
router.patch(
  '/admin/users/:id',
  requireRoles(...USER_MANAGERS),
  h(async (req, res) => {
    const actor = me(req);
    const b = z.object({ status: z.enum(['ACTIVE', 'INACTIVE']).optional(), role: z.string().optional(), email: z.string().email().optional(), unlock: z.boolean().optional(), resetPassword: z.boolean().optional() }).parse(req.body);
    const u = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!u) throw notFound();
    if (b.email && actor.role !== 'SUPER_ADMIN') throw forbidden('Only a Super Admin can change account email');
    const nextEmail = b.email?.toLowerCase();
    if (nextEmail && nextEmail !== u.email.toLowerCase()) {
      const existing = await prisma.user.findUnique({ where: { email: nextEmail } });
      if (existing && existing.id !== u.id) throw bad('Email already in use');
    }
    if (u.role === 'SUPER_ADMIN' && actor.role !== 'SUPER_ADMIN') throw bad('Only the Super Admin can manage the Super Admin account');
    if (b.role) {
      if (!['SUPER_ADMIN', 'HR_HEAD'].includes(actor.role)) throw bad('Only the HR Head can change roles');
      if (!(ROLES as readonly string[]).includes(b.role)) throw bad('Unknown role');
      if (b.role === 'SUPER_ADMIN' && u.role !== 'SUPER_ADMIN') await assertSuperAdminSlot(actor.role);
      if (u.id === actor.userId) throw bad('You cannot change your own role');
    }
    if (b.status === 'INACTIVE' && u.id === actor.userId) throw bad('You cannot deactivate yourself');
    const data: any = {};
    if (b.status) data.status = b.status;
    if (b.role) data.role = b.role;
    if (b.unlock) { data.failedLogins = 0; data.lockedUntil = null; }
    if (nextEmail) data.email = nextEmail;
    let pw: string | undefined;
    if (b.resetPassword) { pw = tempPassword(); data.passwordHash = await bcrypt.hash(pw, 10); data.mustChangePassword = true; }
    await prisma.user.update({ where: { id: u.id }, data });
    if (nextEmail) await prisma.employee.updateMany({ where: { user: { id: u.id } }, data: { email: nextEmail } });
    const emailed = pw ? await emailCredentials(u.email, b.role ?? u.role, pw) : undefined;
    if (pw) await notifyUser(u.id, 'Login details updated', 'A new temporary password was sent to your email.', '/profile-settings');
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
    const emailed = await emailCredentials(u.email, u.role, pw);
    await notifyUser(u.id, 'Your ADRS HRMS account is ready', 'Login credentials were sent to your email. Change the temporary password at first sign-in.', '/profile-settings');
    res.json({ id: u.id, email: u.email, tempPassword: pw, emailed });
  }),
);

// ---- permission catalogue (read-only view of built-in role model) ----
router.get('/admin/permission-matrix', requireRoles(...R.ADMIN_ANY), (_q, res) =>
  res.json({
    roles: ROLES,
    note: 'Built-in role model. Custom role builder is on the backlog.',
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

router.get(
  '/admin/integrations',
  requireRoles(...R.ADMIN_ANY),
  (_q, res) =>
    res.json([
      { name: 'Email delivery', status: emailConfigured() ? 'ACTIVE' : 'NOT_CONFIGURED', note: emailConfigured() ? 'Credential, notification and password-reset e-mails are enabled.' : 'Configure Brevo API or SMTP settings and restart the API. Until then e-mails print in the API console.' },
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
    if (!emailConfigured()) throw bad('Email delivery is not configured. Set Brevo API or SMTP settings and restart the API.');
    try {
      const sent = await sendMail(to, 'ADRS HRMS test e-mail', 'Email is working', '<p>Your email settings are correct. Credential, notification and password-reset e-mails will be delivered.</p>', 'Your email settings are correct.');
      if (!sent) throw new Error(smtpLastError() || 'The mail provider did not accept the message.');
    }
    catch (e: any) { throw bad(`Email delivery error: ${e.message}`); }
    res.json({ ok: true });
  }),
);

// ---- Super Admin email centre ----
router.get('/admin/email-deliveries', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  const take = Math.min(Number(req.query.take) || 200, 1000);
  const rows = await prisma.emailDelivery.findMany({
    take, orderBy: { createdAt: 'desc' },
    include: { recipientUser: { include: { employee: { select: { name: true, empCode: true } } } } },
  });
  res.json(rows);
}));

router.post('/admin/send-email', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  const b = z.object({ userId: z.string().optional(), subject: z.string().trim().min(2).max(180), message: z.string().trim().min(1).max(10000) }).parse(req.body);
  const users = await prisma.user.findMany({
    where: { status: 'ACTIVE', employeeId: { not: null }, ...(b.userId ? { id: b.userId } : {}) },
    select: { id: true, email: true, employee: { select: { name: true } } },
  });
  if (!users.length) throw bad(b.userId ? 'Employee not found or inactive' : 'No active employees found');
  const batchId = crypto.randomUUID();
  const html = `<p>${escapeEmailHtml(b.message).replace(/\r?\n/g, '<br />')}</p>`;
  const rows = await Promise.all(users.map((u) => deliverTrackedEmail({ id: u.id, email: u.email, employee: u.employee }, {
    kind: 'MANUAL', batchId, subject: b.subject, title: b.subject, html, text: b.message,
  })));
  await audit(me(req), 'SEND_EMAIL', 'EmailDelivery', batchId, undefined, { subject: b.subject, recipients: users.length });
  res.json({ batchId, total: rows.length, sent: rows.filter((r) => r.status === 'SENT').length, failed: rows.filter((r) => r.status !== 'SENT').length, deliveries: rows });
}));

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
