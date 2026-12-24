import nodemailer, { type Transporter } from 'nodemailer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface SmtpCfg {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from?: string;
}

// Config can be saved in the app, but explicitly supplied deployment environment
// variables take priority. This prevents a stale database password from masking
// the SMTP credentials configured on Render/production.
let override: SmtpCfg | null = null;
let transport: Transporter | null = null;
let lastMailError = '';
export const setSmtp = (c: SmtpCfg | null) => { override = c; transport = null; };
export const smtpLastError = () => lastMailError;
const envCfg = (): SmtpCfg | null => process.env.SMTP_HOST
  ? { host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', user: process.env.SMTP_USER || undefined, pass: process.env.SMTP_PASS || undefined, from: process.env.SMTP_FROM || undefined }
  : null;
const cfg = (): SmtpCfg | null => envCfg() ?? override;
const build = (c: SmtpCfg) =>
  nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.secure,
    auth: c.user ? { user: c.user, pass: c.pass } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000, // never hang a login on a bad mail server
  });
const getTransport = () => (transport ??= build(cfg()!));
const brevoApiConfigured = () => !!process.env.BREVO_API_KEY;

// Use Brevo when its environment credentials are present; otherwise allow the
// SMTP settings configured in the Admin screen (or SMTP_* environment vars).
const brevoConfigured = () => brevoApiConfigured() && !!process.env.BREVO_FROM_EMAIL?.trim();
const smtpConfigured = () => !!cfg()?.host;
export const emailConfigured = () => brevoConfigured() || smtpConfigured();
export const smtpSummary = () => brevoConfigured()
  ? { host: 'api.brevo.com', port: 443, secure: true, user: undefined, from: process.env.BREVO_FROM_EMAIL, provider: 'brevo-api', source: 'env' }
  : smtpConfigured()
    ? { ...cfg(), provider: 'smtp', source: override ? 'app' : 'env' }
    : null;
/** Throws a readable error if the server rejects the connection / credentials. */
export const verifySmtp = async (c: SmtpCfg) => { await build(c).verify(); };

// Brevo does not accept WEBP inline attachments. Use the PNG logo for both
// Brevo API and SMTP messages so logo delivery works after deployment too.
const mailerDir = path.dirname(fileURLToPath(import.meta.url));
const logoPath = [
  path.resolve(mailerDir, '../assets/logo.png'),
  path.resolve(mailerDir, '../../frontend/public/logo-dark.webp'),
  path.resolve(process.cwd(), 'frontend/public/adrs-logo-reference.png'),
  path.resolve(process.cwd(), 'backend/assets/logo.png'),
  path.resolve(process.cwd(), 'assets/logo.png'),
  path.resolve(process.cwd(), 'backend/assets/adrs-logo.webp'),
  path.resolve(process.cwd(), 'assets/adrs-logo.webp'),
].find((p) => fs.existsSync(p));
const logoFilename = logoPath?.toLowerCase().endsWith('.png') ? 'adrs-logo.png' : 'adrs-logo.webp';
// Brevo renders an inline image when cid: exactly matches the attachment name.
// Keep the same CID for SMTP and Brevo so both delivery paths show the logo.
const logoCid = logoFilename;
// Links in user-facing emails must open the frontend, not the backend API.
// APP_URL is retained as a fallback for deployments that expose both from one
// origin, but FRONTEND_URL always wins when it is configured.
const appWebsiteUrl = () => (process.env.FRONTEND_URL || process.env.APP_URL || 'https://adrs-hrms-frontend.onrender.com').trim().replace(/\/+$/, '');
const websiteUrl = (link?: string) => {
  const base = appWebsiteUrl();
  if (!link) return base;
  try { return new URL(link, `${base}/`).toString(); } catch { return base; }
};
const wrap = (title: string, bodyHtml: string) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1" /></head><body style="margin:0;background:#f4f6fb;font-family:Segoe UI,Arial,sans-serif;color:#1b2237;font-size:14px;line-height:1.45">
<div style="max-width:520px;margin:12px auto;background:#fff;border:1px solid #e3e7f0;border-radius:10px;overflow:hidden;font-size:14px">
<div style="background:#2f5bea;padding:14px 16px;text-align:center"><img src="cid:${logoCid}" alt="ADRS Innovation &amp; Tech" style="display:inline-block;width:220px;max-width:80%;height:auto;object-fit:contain;object-position:center" /></div>
<div style="padding:18px 20px;font-size:14px"><h2 style="margin:0 0 9px;font-size:18px;line-height:1.25">${title}</h2>${bodyHtml}</div>
<div style="padding:10px 16px;background:#f8f9fc;color:#667089;font-size:11px;text-align:center">This is an automated message. If you did not expect it, contact your administrator.<br/><a href="${websiteUrl()}" style="display:inline-block;margin-top:5px;color:#1558c9;font-weight:700;word-break:break-all">Open ADRS HRMS website</a></div></div></body></html>`;

/** Sends an e-mail. With no SMTP configured it prints the message to the console (dev) and returns false. */
export async function sendMail(to: string, subject: string, title: string, bodyHtml: string, text: string, htmlOverride?: string): Promise<boolean> {
  if (!emailConfigured()) {
    lastMailError = 'SMTP is not configured on the backend.';
    if (process.env.NODE_ENV !== 'test') console.log(`\n[email — SMTP not configured, printed instead]\n  To: ${to}\n  Subject: ${subject}\n  ${text}\n`);
    return false;
  }
  if (brevoConfigured()) {
    const configuredFrom = process.env.BREVO_FROM_EMAIL || '';
    const fromEmail = configuredFrom.trim();
    const fromName = process.env.BREVO_FROM_NAME || 'ADRS HRMS';
  const replyTo = (process.env.BREVO_REPLY_TO_EMAIL || fromEmail).trim();
    const html = htmlOverride ?? wrap(title, bodyHtml);
  // Use a public HTTPS image URL. Many email clients block data: URLs and
  // Brevo attachments are shown separately instead of at the top of the mail.
  // Prefer the frontend host for static assets. APP_URL usually points at the
  // API service, where the frontend logo path does not exist. The API fallback
  // is served by index.ts and keeps the logo working when only APP_URL is set.
  const publicAppUrl = process.env.APP_URL || process.env.FRONTEND_URL || 'https://adrs-hrms-frontend.onrender.com';
  const frontendUrl = process.env.FRONTEND_URL?.trim();
  const logoUrl = process.env.BREVO_LOGO_URL?.trim()
    || (frontendUrl ? new URL('/adrs-logo-reference.png', frontendUrl).toString() : new URL('/api/v1/mail-logo.png', publicAppUrl).toString());
  // Brevo does not reliably render CID attachments inline. Use the public
  // logo URL there; SMTP continues to use the inline CID attachment below.
  const inlineHtml = html.replaceAll(`cid:${logoCid}`, logoUrl);
  const payload: any = { sender: { email: fromEmail, name: fromName }, replyTo: { email: replyTo }, to: [{ email: to }], subject, htmlContent: inlineHtml, textContent: text };
    try {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': process.env.BREVO_API_KEY!, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(payload) });
      if (!response.ok) { const detail = await response.text(); throw new Error(`Brevo API ${response.status}: ${detail.slice(0, 240)}`); }
      lastMailError = '';
      return true;
    } catch (e: any) {
      lastMailError = e?.message || 'Brevo API delivery failed.';
      throw e;
    }
  }
  const c = cfg()!;
  try {
    await getTransport().sendMail({
      from: c.from || c.user, to, subject, text, html: htmlOverride ?? wrap(title, bodyHtml),
      ...(logoPath ? { attachments: [{ filename: logoFilename, path: logoPath, cid: logoCid }] } : {}),
    });
    lastMailError = '';
    return true;
  } catch (e: any) {
    lastMailError = e?.message || 'SMTP delivery failed.';
    throw e;
  }
}

const credentialsHtml = (to: string, role: string, tempPassword: string, appUrl: string) => `<!doctype html><html><body style="margin:0;background:#f4f8ff;font-family:Segoe UI,Arial,sans-serif;color:#17213d;padding:24px 10px">
<div style="max-width:520px;width:100%;margin:0 auto;background:#fff;border:1px solid #d8e3f5;border-radius:20px;overflow:hidden;box-shadow:0 12px 32px rgba(30,83,170,.14)">
<div style="background:linear-gradient(145deg,#2f76ff,#0d42c7);padding:20px 20px 28px;text-align:center"><img src="cid:${logoCid}" alt="ADRS Innovation &amp; Tech" style="display:inline-block;width:220px;max-width:78%;height:auto;max-height:82px;object-fit:contain" /></div>
<div style="margin-top:-1px;background:#fff;border-radius:22px 22px 0 0;padding:30px 28px 26px;text-align:center"><div style="font-size:34px;line-height:1;margin:-52px auto 14px;width:64px;height:64px;padding-top:13px;box-sizing:border-box;border-radius:50%;background:#e8f2ff;color:#1764dc">✓</div>
<h1 style="margin:0;font-size:27px;line-height:1.15;color:#101b3c">Your account is ready</h1><div style="width:54px;height:4px;border-radius:8px;background:#2676ef;margin:12px auto 18px"></div>
<p style="margin:0 auto 20px;font-size:15px;line-height:1.4;color:#526181">An ADRS HRMS account has been created for you<br/>with the role <b style="color:#17213d">${role.replace(/_/g, ' ')}</b>.</p>
<div style="background:#eef6ff;border-radius:13px;padding:18px 18px;text-align:left;font-size:15px;color:#526181"><p style="margin:0 0 12px"><span style="display:inline-block;width:27px;color:#1764dc;font-size:19px">↗</span><b>Sign in URL</b><br/><a href="${appUrl}" style="margin-left:31px;color:#1558c9;font-weight:700;word-break:break-all">${appUrl}</a></p><p style="margin:0 0 12px"><span style="display:inline-block;width:27px;color:#1764dc;font-size:19px">✉</span><b>Login</b><br/><span style="margin-left:31px;color:#17213d;font-weight:700;word-break:break-all">${to}</span></p><p style="margin:0"><span style="display:inline-block;width:27px;color:#1764dc;font-size:19px">▣</span><b>Temporary password</b><br/><span style="margin-left:31px;color:#17213d;font-weight:700;font-family:monospace;word-break:break-all">${tempPassword}</span></p></div>
<div style="margin-top:20px;padding:14px 16px;background:#eaf4ff;border-radius:12px;text-align:left;color:#1452c1;font-size:15px;font-weight:700">ⓘ &nbsp; Choose a new password the first time you sign in.</div>
<hr style="border:0;border-top:1px solid #dbe3f0;margin:26px 0 16px"/><p style="margin:0;color:#7a86a1;font-size:12px;font-style:italic">Confidential — intended for authorised users only.</p></div></div></body></html>`;

export interface EmployeeMailDetails {
  name?: string;
  empCode?: string;
  department?: string;
  designation?: string;
  doj?: string;
}

export const credentialsMail = (to: string, role: string, tempPassword: string, appUrl = appWebsiteUrl(), details?: EmployeeMailDetails) =>
  sendMail(to, 'Your ADRS HRMS account', 'Your account is ready',
    `<p>Hello${details?.name ? ` <b>${details.name}</b>` : ''},</p><p>Your ADRS HRMS account is ready with the role <b>${role.replace(/_/g, ' ')}</b>.</p>${details ? `<table style="margin:12px 0"><tr><td style="color:#667089;padding-right:18px">Employee ID</td><td><b>${details.empCode ?? '-'}</b></td></tr><tr><td style="color:#667089;padding-right:18px">Department</td><td><b>${details.department ?? '-'}</b></td></tr><tr><td style="color:#667089;padding-right:18px">Designation</td><td><b>${details.designation ?? '-'}</b></td></tr><tr><td style="color:#667089;padding-right:18px">Joining date</td><td><b>${details.doj ?? '-'}</b></td></tr></table>` : ''}${appUrl ? `<p>Sign in at <a href="${appUrl}">${appUrl}</a></p>` : ''}<table style="margin:12px 0"><tr><td style="color:#667089;padding-right:12px">Login</td><td><b>${to}</b></td></tr><tr><td style="color:#667089;padding-right:12px">Temporary password</td><td><b style="font-family:monospace">${tempPassword}</b></td></tr></table><p>You will be asked to choose a new password the first time you sign in.</p>`,
    `An ADRS HRMS account was created for you (${role}).${appUrl ? ` Sign in at ${appUrl}` : ''} Use ${to} with temporary password ${tempPassword}. You must change it at first login.`);

export const passwordResetMail = (to: string, resetUrl: string) =>
  sendMail(to, 'Reset your ADRS HRMS password', 'Password reset requested',
    `<p>We received a request to reset your ADRS HRMS password.</p><p><a href="${resetUrl}" style="display:inline-block;padding:11px 18px;background:#2f5bea;color:#fff;text-decoration:none;border-radius:7px;font-weight:700">Reset password</a></p><p>This link expires in 30 minutes and can be used only once. If you did not request this, you can safely ignore this email.</p>`,
    `Reset your ADRS HRMS password using this link (expires in 30 minutes): ${resetUrl}`);

export const notificationMail = (to: string, title: string, body?: string | null, link?: string) => {
  return sendMail(to, title, title,
    `<p>${body ?? ''}</p><p style="font-size:12px;color:#667089;word-break:break-all">Website: <a href="${websiteUrl()}">${websiteUrl()}</a></p>`,
    `${title}${body ? ' — ' + body : ''} Website: ${websiteUrl()}`);
};

