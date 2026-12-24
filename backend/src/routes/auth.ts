import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { prisma, h, bad, HttpError, audit, PANEL } from '../core.js';
import { auth, signAccess, signRefresh, verifyRefresh, me, hasReports } from '../auth.js';
import { seedItRoles } from '../itRoles.js';
import { DEFAULT_RULES } from '../approvals.js';
import { DEFAULT_LEAVE_TYPES } from './leave.js';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { passwordResetMail } from '../mailer.js';

export const router = Router();

const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 50, standardHeaders: true, legacyHeaders: false });
const captchas = new Map<string, { answer: number; expires: number }>();
const resetLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false });
const hashResetToken = (token: string) => createHash('sha256').update(token).digest('hex');

router.get('/captcha', (_req, res) => {
  const a = randomInt(2, 10), b = randomInt(2, 10), id = randomUUID();
  captchas.set(id, { answer: a + b, expires: Date.now() + 5 * 60_000 });
  res.json({ id, question: `${a} + ${b} = ?` });
});

export const strongPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[A-Z]/, 'Password needs an uppercase letter')
  .regex(/[a-z]/, 'Password needs a lowercase letter')
  .regex(/\d/, 'Password needs a digit')
  .regex(/[^A-Za-z0-9]/, 'Password needs a special character');

/**
 * Provision the deployment's initial Super Admin from environment variables.
 * This is intentionally idempotent: an existing email is never modified.
 */
export async function provisionEnvSuperAdmin() {
  const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!email && !password) return false;
  if (!email || !password) throw new Error('Set both SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD, or leave both unset');
  if (!z.string().email().safeParse(email).success) throw new Error('SUPER_ADMIN_EMAIL must be a valid email address');
  const validPassword = strongPassword.safeParse(password);
  if (!validPassword.success) throw new Error(`SUPER_ADMIN_PASSWORD is invalid: ${validPassword.error.issues[0].message}`);

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return false;

  // A fresh deployment still needs the same reference data as the manual setup flow.
  if ((await prisma.user.count()) === 0) {
    for (const lt of DEFAULT_LEAVE_TYPES) await prisma.leaveType.create({ data: lt });
    for (const r of DEFAULT_RULES) await prisma.approvalRule.create({ data: { ...r, maxVal: r.maxVal ?? null } });
    await seedItRoles();
    const companyName = process.env.COMPANY_NAME?.trim() || 'ADRS Technology Private Limited';
    await prisma.setting.upsert({ where: { key: 'companyName' }, update: {}, create: { key: 'companyName', value: JSON.stringify(companyName) } });
  }

  const user = await prisma.user.create({ data: { email, passwordHash: await bcrypt.hash(password, 12), role: 'SUPER_ADMIN' } });
  await audit({ userId: user.id, email: user.email }, 'ENV_SUPER_ADMIN_PROVISIONED', 'User', user.id, undefined, { company: process.env.COMPANY_NAME ?? 'ADRS Technology Private Limited' });
  console.log(`[auth] provisioned Super Admin from SUPER_ADMIN_EMAIL: ${email}`);
  return true;
}

async function profile(userId: string) {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    include: { employee: { include: { department: true, designation: true } }, client: true },
  });
  if (!u) throw new HttpError(401, 'User not found');
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    panel: PANEL(u.role),
    mustChangePassword: u.mustChangePassword,
    employee: u.employee && {
      id: u.employee.id,
      empCode: u.employee.empCode,
      name: u.employee.name,
      department: u.employee.department?.name,
      designation: u.employee.designation?.name,
    },
    client: u.client && { id: u.client.id, name: u.client.name },
    isApprover: u.employeeId ? await hasReports(u.employeeId) : false,
  };
}

router.post(
  '/login',
  limiter,
  h(async (req, res) => {
    const { email, password, captchaId, captchaAnswer } = z.object({ email: z.string().email(), password: z.string().min(1), captchaId: z.string().uuid(), captchaAnswer: z.coerce.number().int() }).parse(req.body);
    const captcha = captchas.get(captchaId);
    captchas.delete(captchaId);
    if (!captcha || captcha.expires < Date.now() || captcha.answer !== captchaAnswer) throw new HttpError(401, 'Invalid CAPTCHA');
    const u = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const fail = async (msg: string) => {
      await audit({ email }, 'LOGIN_FAILED', 'User', u?.id, undefined, { msg }, req.ip);
      throw new HttpError(401, msg);
    };
    if (!u || u.status !== 'ACTIVE') return fail('Invalid credentials or inactive account');
    if (u.lockedUntil && u.lockedUntil > new Date()) return fail('Account locked after repeated failures. Try again later.');
    if (!(await bcrypt.compare(password, u.passwordHash))) {
      const failed = u.failedLogins + 1;
      await prisma.user.update({ where: { id: u.id }, data: { failedLogins: failed, lockedUntil: failed >= 5 ? new Date(Date.now() + 15 * 60_000) : null } });
      return fail('Invalid credentials');
    }
    await prisma.user.update({ where: { id: u.id }, data: { failedLogins: 0, lockedUntil: null } });
    res.json(await finishLogin(u, req.ip));
  }),
);

async function finishLogin(u: any, ip?: string) {
  await prisma.user.update({ where: { id: u.id }, data: { lastLogin: new Date() } });
  await audit({ userId: u.id, email: u.email }, 'LOGIN', 'User', u.id, undefined, undefined, ip);
  return { accessToken: signAccess(u), refreshToken: signRefresh(u.id), user: await profile(u.id) };
}

router.post(
  '/refresh',
  h(async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(1) }).parse(req.body);
    let userId: string;
    try {
      userId = verifyRefresh(refreshToken);
    } catch {
      throw new HttpError(401, 'Session expired');
    }
    const u = await prisma.user.findUnique({ where: { id: userId } });
    if (!u || u.status !== 'ACTIVE') throw new HttpError(401, 'Session expired');
    res.json({ accessToken: signAccess(u) });
  }),
);

router.post('/forgot-password', resetLimiter, h(async (req, res) => {
  const parsed = z.object({ email: z.string().email() }).safeParse(req.body);
  // Always return the same response, including for invalid/non-existent accounts.
  if (parsed.success) {
    const email = parsed.data.email.toLowerCase();
    const u = await prisma.user.findUnique({ where: { email } });
    if (u && u.status === 'ACTIVE') {
      await prisma.passwordResetToken.deleteMany({ where: { userId: u.id, usedAt: null } });
      const token = randomBytes(32).toString('hex');
      await prisma.passwordResetToken.create({ data: { userId: u.id, tokenHash: hashResetToken(token), expiresAt: new Date(Date.now() + 30 * 60_000) } });
      // Password reset links must open the frontend application. APP_URL may
      // point to the backend API in a split frontend/backend deployment.
      const appUrl = (process.env.FRONTEND_URL || process.env.APP_URL || 'http://localhost:5173').trim().replace(/\/+$/, '');
      try { await passwordResetMail(email, `${appUrl.replace(/\/$/, '')}/?resetToken=${token}`); } catch (e) { console.error('[auth] password reset email failed:', e); }
    }
  }
  res.json({ ok: true, message: 'If an active account exists for that email, a password reset link has been sent.' });
}));

router.post('/reset-password', resetLimiter, h(async (req, res) => {
  const b = z.object({ token: z.string().length(64), newPassword: strongPassword }).safeParse(req.body);
  if (!b.success) throw bad(b.success ? '' : b.error.issues[0].message);
  const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashResetToken(b.data.token) } });
  if (!row || row.usedAt || row.expiresAt <= new Date()) throw new HttpError(400, 'This password reset link is invalid or expired.');
  await prisma.$transaction([
    prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await bcrypt.hash(b.data.newPassword, 12), mustChangePassword: false, failedLogins: 0, lockedUntil: null } }),
    prisma.passwordResetToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
    prisma.passwordResetToken.deleteMany({ where: { userId: row.userId, id: { not: row.id } } }),
  ]);
  await audit({ userId: row.userId }, 'PASSWORD_RESET', 'User', row.userId);
  res.json({ ok: true });
}));

router.get('/me', auth, h(async (req, res) => res.json(await profile(me(req).userId))));

router.post(
  '/change-password',
  auth,
  h(async (req, res) => {
    const body = z.object({ currentPassword: z.string(), newPassword: strongPassword }).safeParse(req.body);
    if (!body.success) throw bad(body.error.issues[0].message);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: me(req).userId } });
    if (!(await bcrypt.compare(body.data.currentPassword, u.passwordHash))) throw bad('Current password is incorrect');
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await bcrypt.hash(body.data.newPassword, 10), mustChangePassword: false } });
    await audit(me(req), 'PASSWORD_CHANGED', 'User', u.id, undefined, undefined, req.ip);
    res.json({ ok: true });
  }),
);

// ---------- first-run setup: creates the real Super Admin + reference data (only while no users exist) ----------
router.get('/setup-status', h(async (_req, res) => res.json({ needsSetup: (await prisma.user.count()) === 0 })));

router.post(
  '/setup',
  limiter,
  h(async (req, res) => {
    if ((await prisma.user.count()) > 0) throw new HttpError(403, 'Setup is already complete');
    const b = z.object({ companyName: z.string().min(2), email: z.string().email(), password: strongPassword }).safeParse(req.body);
    if (!b.success) throw bad(b.error.issues[0].message);
    for (const lt of DEFAULT_LEAVE_TYPES) await prisma.leaveType.create({ data: lt });
    for (const r of DEFAULT_RULES) await prisma.approvalRule.create({ data: { ...r, maxVal: r.maxVal ?? null } });
    await seedItRoles();
    await prisma.setting.create({ data: { key: 'companyName', value: JSON.stringify(b.data.companyName) } });
    const u = await prisma.user.create({ data: { email: b.data.email.toLowerCase(), passwordHash: await bcrypt.hash(b.data.password, 12), role: 'SUPER_ADMIN' } });
    await audit({ userId: u.id, email: u.email }, 'SYSTEM_SETUP', 'User', u.id, undefined, { company: b.data.companyName }, req.ip);
    res.json({ accessToken: signAccess(u), refreshToken: signRefresh(u.id), user: await profile(u.id) });
  }),
);
