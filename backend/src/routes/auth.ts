import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { prisma, h, bad, HttpError, audit, PANEL, encrypt, decrypt } from '../core.js';
import { auth, authOptional, signAccess, signRefresh, verifyRefresh, me, hasReports } from '../auth.js';
import { seedItRoles } from '../itRoles.js';
import { DEFAULT_RULES } from '../approvals.js';
import { DEFAULT_LEAVE_TYPES } from './leave.js';
import { newTotpSecret, otpauthUrl, verifyAny, signMfa, verifyMfa, issueEmailOtp, newCaptcha, verifyCaptcha } from '../mfa.js';
import { sendMail, emailConfigured } from '../mailer.js';

export const router = Router();

const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 50, standardHeaders: true, legacyHeaders: false });

export const strongPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[A-Z]/, 'Password needs an uppercase letter')
  .regex(/[a-z]/, 'Password needs a lowercase letter')
  .regex(/\d/, 'Password needs a digit')
  .regex(/[^A-Za-z0-9]/, 'Password needs a special character');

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
    mfaEnabled: u.mfaEnabled,
    ssoLinked: u.ssoProvider || undefined,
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

// ---------- CAPTCHA (Spec 9.1): required after repeated failures ----------
router.get('/captcha', h(async (_q, res) => res.json(newCaptcha())));

router.post(
  '/login',
  limiter,
  h(async (req, res) => {
    const { email, password, captchaId, captcha } = z
      .object({ email: z.string().email(), password: z.string().min(1), captchaId: z.string().optional(), captcha: z.string().optional() })
      .parse(req.body);
    const u = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    // CAPTCHA required on every login attempt
    if (!verifyCaptcha(captchaId || '', captcha || '')) {
      await audit({ email }, 'LOGIN_FAILED', 'User', u?.id, undefined, { msg: 'captcha' }, req.ip);
      throw new HttpError(428, 'Please complete the security check to sign in.');
    }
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
    // Step 2 of 2: account has MFA — issue a short-lived MFA token, never the session yet
    if (u.mfaEnabled) {
      await audit({ userId: u.id, email: u.email }, 'MFA_CHALLENGE', 'User', u.id, undefined, undefined, req.ip);
      return res.json({ mfaRequired: true, mfaToken: signMfa(u.id) });
    }
    res.json(await finishLogin(u, req.ip));
  }),
);

// ---------- step 2 of MFA login: verify TOTP or e-mail OTP ----------
const mfaUser = async (t: string) => {
  let userId: string;
  try { userId = verifyMfa(t); } catch { throw new HttpError(401, 'MFA step expired — please sign in again'); }
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u || u.status !== 'ACTIVE' || !u.mfaEnabled) throw new HttpError(401, 'MFA step no longer valid');
  return u;
};
router.post(
  '/mfa/verify',
  limiter,
  h(async (req, res) => {
    const { mfaToken, code } = z.object({ mfaToken: z.string(), code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const u = await mfaUser(mfaToken);
    const secret = u.mfaSecret ? decrypt(u.mfaSecret) : null;
    if (!verifyAny(u.id, secret, code)) {
      await audit({ userId: u.id, email: u.email }, 'MFA_FAILED', 'User', u.id, undefined, undefined, req.ip);
      throw new HttpError(401, 'Incorrect code');
    }
    await audit({ userId: u.id, email: u.email }, 'MFA_SUCCESS', 'User', u.id, undefined, undefined, req.ip);
    res.json(await finishLogin(u, req.ip));
  }),
);
/** Sends a 6-digit one-time code to the user's e-mail. Works mid-login (mfaToken) or for an
 *  already-signed-in user who is enabling / disabling MFA (access token). */
router.post(
  '/mfa/email-code',
  limiter,
  authOptional,
  h(async (req, res, next) => {
    const { mfaToken } = z.object({ mfaToken: z.string().optional() }).parse(req.body ?? {});
    let u;
    if (mfaToken) u = await mfaUser(mfaToken);
    else {
      if (!req.user) return next(new HttpError(401, 'Authentication required'));
      u = await prisma.user.findUnique({ where: { id: req.user.userId } });
      if (!u) throw new HttpError(401, 'User not found');
    }
    const code = issueEmailOtp(u.id);
    const sent = await sendMail(u.email, 'Your ADRS HRMS verification code', 'Your verification code',
      `<p>Use this one-time code to continue. It expires in <b>5 minutes</b>.</p><p style="font-size:26px;letter-spacing:6px;font-weight:700;font-family:monospace">${code}</p>`,
      `Your ADRS HRMS one-time code: ${code} (valid 5 minutes)`);
    await audit({ userId: u.id, email: u.email }, 'MFA_EMAIL_SENT', 'User', u.id, undefined, undefined, req.ip);
    res.json({ sent, devCode: sent ? undefined : (process.env.NODE_ENV === 'production' ? undefined : code) });
  }),
);

// ---------- self-service MFA management (authenticator app) ----------
router.get('/mfa/status', auth, h(async (req, res) => {
  const u = await prisma.user.findUnique({ where: { id: me(req).userId } });
  res.json({ mfaEnabled: !!u?.mfaEnabled, hasSecret: !!u?.mfaSecret, emailConfigured: emailConfigured() });
}));
router.post(
  '/mfa/setup',
  auth,
  h(async (req, res) => {
    const secret = newTotpSecret();
    await prisma.user.update({ where: { id: me(req).userId }, data: { mfaSecret: encrypt(secret) } });
    res.json({ secret, otpauth: otpauthUrl(secret, me(req).email) });
  }),
);
router.post(
  '/mfa/enable',
  auth,
  h(async (req, res) => {
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: me(req).userId } });
    const secret = u.mfaSecret ? decrypt(u.mfaSecret) : null;
    if (!verifyAny(u.id, secret, code)) throw bad('Code did not match — check the code and try again');
    await prisma.user.update({ where: { id: u.id }, data: { mfaEnabled: true } });
    await audit(me(req), 'MFA_ENABLED', 'User', u.id, undefined, undefined, req.ip);
    res.json({ ok: true });
  }),
);
router.post(
  '/mfa/disable',
  auth,
  h(async (req, res) => {
    const { password, code } = z.object({ password: z.string().min(1), code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: me(req).userId } });
    if (!(await bcrypt.compare(password, u.passwordHash))) throw bad('Password is incorrect');
    const secret = u.mfaSecret ? decrypt(u.mfaSecret) : null;
    if (!verifyAny(u.id, secret, code)) throw bad('Code is incorrect');
    await prisma.user.update({ where: { id: u.id }, data: { mfaEnabled: false, mfaSecret: null } });
    await audit(me(req), 'MFA_DISABLED', 'User', u.id, undefined, undefined, req.ip);
    res.json({ ok: true });
  }),
);

// ---------- silent session refresh (30-min access token) ----------
router.post('/refresh', limiter, h(async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string() }).parse(req.body);
  const u = await prisma.user.findUnique({ where: { id: verifyRefresh(refreshToken) } });
  if (!u || u.status !== 'ACTIVE') throw new HttpError(401, 'Session expired');
  res.json({ accessToken: signAccess(u) });
}));

async function finishLogin(u: any, ip?: string) {
  await prisma.user.update({ where: { id: u.id }, data: { lastLogin: new Date() } });
  await audit({ userId: u.id, email: u.email }, 'LOGIN', 'User', u.id, undefined, undefined, ip);
  return { accessToken: signAccess(u), refreshToken: signRefresh(u.id), user: await profile(u.id) };
}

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

// ---------- SSO: Google & Microsoft (OIDC authorization-code flow, Spec 3.2) ----------
// Configure in .env: GOOGLE_CLIENT_ID/SECRET, MICROSOFT_CLIENT_ID/SECRET, APP_URL.
const SSO_CFG: Record<string, { authorize: string; token: string; userinfo: string; scope: string }> = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    userinfo: 'https://www.googleapis.com/oauth2/v3/userinfo',
    scope: 'openid email profile',
  },
  microsoft: {
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    userinfo: 'https://graph.microsoft.com/oidc/userinfo',
    scope: 'openid email profile',
  },
};
const ssoSecretOf = (p: string) => (p === 'google' ? { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET } : { id: process.env.MICROSOFT_CLIENT_ID, secret: process.env.MICROSOFT_CLIENT_SECRET });
export const ssoConfigured = () => Object.entries(SSO_CFG).filter(([k]) => ssoSecretOf(k).id && ssoSecretOf(k).secret).map(([k]) => k);
const ssoStates = new Map<string, number>(); // anti-CSRF state → issue time
const appUrl = () => process.env.APP_URL || 'http://localhost:5173';

router.get('/sso/providers', h(async (_q, res) => res.json({ providers: ssoConfigured() })));

router.get('/sso/:provider/start', h(async (req, res) => {
  const cfg = SSO_CFG[req.params.provider];
  const cred = ssoSecretOf(req.params.provider);
  if (!cfg || !cred.id || !cred.secret) throw new HttpError(404, 'This sign-in method is not configured');
  const state = crypto.randomUUID();
  ssoStates.set(state, Date.now());
  const redirectUri = `${appUrl()}/api/v1/auth/sso/${req.params.provider}/callback`;
  const url = new URL(cfg.authorize);
  url.searchParams.set('client_id', cred.id);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', cfg.scope);
  url.searchParams.set('state', state);
  if (req.params.provider === 'microsoft') url.searchParams.set('prompt', 'select_account');
  res.redirect(url.toString());
}));

router.get('/sso/:provider/callback', limiter, h(async (req, res) => {
  const provider = req.params.provider;
  const cfg = SSO_CFG[provider];
  const cred = ssoSecretOf(provider);
  if (!cfg || !cred.id || !cred.secret) return res.redirect(`${appUrl()}/?sso=notconfigured`);
  const { code, state } = req.query as { code?: string; state?: string };
  const issued = state ? ssoStates.get(state as string) : undefined;
  ssoStates.delete(state as string);
  if (!code || !issued || Date.now() - issued > 10 * 60_000) return res.redirect(`${appUrl()}/?sso=state`);
  // exchange the code for tokens, then read the verified identity
  const redirectUri = `${appUrl()}/api/v1/auth/sso/${provider}/callback`;
  const tokenRes = await fetch(cfg.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cred.id, client_secret: cred.secret, code, grant_type: 'authorization_code', redirect_uri: redirectUri }),
  });
  if (!tokenRes.ok) return res.redirect(`${appUrl()}/?sso=exchange`);
  const { access_token: at } = (await tokenRes.json()) as { access_token?: string };
  if (!at) return res.redirect(`${appUrl()}/?sso=exchange`);
  const infoRes = await fetch(cfg.userinfo, { headers: { authorization: `Bearer ${at}` } });
  if (!infoRes.ok) return res.redirect(`${appUrl()}/?sso=profile`);
  const info = (await infoRes.json()) as { sub: string; email?: string; email_verified?: boolean };
  const email = (info.email || '').toLowerCase();
  if (!email) return res.redirect(`${appUrl()}/?sso=noemail`);
  const u = (await prisma.user.findUnique({ where: { ssoSub: info.sub } })) || (await prisma.user.findUnique({ where: { email } }));
  if (!u || u.status !== 'ACTIVE') {
    await audit({ email }, 'SSO_LOGIN_FAILED', 'User', u?.id, undefined, { provider, reason: 'no matching active account' }, req.ip);
    return res.redirect(`${appUrl()}/?sso=nouser`);
  }
  await prisma.user.update({ where: { id: u.id }, data: { ssoProvider: provider, ssoSub: info.sub, failedLogins: 0, lockedUntil: null } });
  // SSO already proves e-mail ownership; MFA (if enabled) still applies via the normal challenge
  const j = await finishLogin(u, req.ip);
  await audit({ userId: u.id, email: u.email }, 'SSO_LOGIN', 'User', u.id, undefined, { provider }, req.ip);
  if (u.mfaEnabled) return res.redirect(`${appUrl()}/?mfa=${encodeURIComponent(signMfa(u.id))}`);
  res.redirect(`${appUrl()}/#at=${j.accessToken}&rt=${j.refreshToken}`);
}));
