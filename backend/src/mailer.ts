import nodemailer, { type Transporter } from 'nodemailer';

export interface SmtpCfg { host: string; port: number; secure: boolean; user?: string; pass?: string; from?: string }

// Config comes from the database (set in the app by the Super Admin) and falls back to SMTP_* env vars.
let override: SmtpCfg | null = null;
let transport: Transporter | null = null;
export const setSmtp = (c: SmtpCfg | null) => { override = c; transport = null; };
const cfg = (): SmtpCfg | null =>
  override ?? (process.env.SMTP_HOST
    ? { host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', user: process.env.SMTP_USER || undefined, pass: process.env.SMTP_PASS || undefined, from: process.env.SMTP_FROM || undefined }
    : null);
const build = (c: SmtpCfg) =>
  nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.secure,
    auth: c.user ? { user: c.user, pass: c.pass } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000, // never hang a login on a bad mail server
  });
const getTransport = () => (transport ??= build(cfg()!));

export const emailConfigured = () => { const c = cfg(); return !!(c && c.host && c.user && c.pass); };
export const smtpSummary = () => { const c = cfg(); return c && { host: c.host, port: c.port, secure: c.secure, user: c.user, from: c.from, source: override ? 'app' : 'env' }; };
/** Throws a readable error if the server rejects the connection / credentials. */
export const verifySmtp = async (c: SmtpCfg) => { await build(c).verify(); };

const wrap = (title: string, bodyHtml: string) => `<!doctype html><html><body style="margin:0;background:#f4f6fb;font-family:Segoe UI,Arial,sans-serif;color:#1b2237">
<div style="max-width:520px;margin:24px auto;background:#fff;border:1px solid #e3e7f0;border-radius:12px;overflow:hidden">
<div style="background:#2f5bea;color:#fff;padding:16px 24px;font-weight:700;font-size:16px">ADRS HRMS</div>
<div style="padding:24px"><h2 style="margin:0 0 12px;font-size:18px">${title}</h2>${bodyHtml}</div>
<div style="padding:14px 24px;background:#f8f9fc;color:#667089;font-size:12px">This is an automated message. If you did not expect it, contact your administrator.</div></div></body></html>`;

/** Sends an e-mail. With no SMTP configured it prints the message to the console (dev) and returns false. */
export async function sendMail(to: string, subject: string, title: string, bodyHtml: string, text: string): Promise<boolean> {
  if (!emailConfigured()) {
    if (process.env.NODE_ENV !== 'test') console.log(`\n[email — SMTP not configured, printed instead]\n  To: ${to}\n  Subject: ${subject}\n  ${text}\n`);
    return false;
  }
  await getTransport().sendMail({ from: cfg()!.from || cfg()!.user, to, subject, text, html: wrap(title, bodyHtml) });
  return true;
}

export const credentialsMail = (to: string, role: string, tempPassword: string, appUrl = process.env.APP_URL || 'http://localhost:5173') =>
  sendMail(to, 'Your ADRS HRMS account', 'Your account is ready',
    `<p>An ADRS HRMS account was created for you with the role <b>${role.replace(/_/g, ' ')}</b>.</p><p>Sign in at <a href="${appUrl}">${appUrl}</a></p><table style="margin:12px 0"><tr><td style="color:#667089;padding-right:12px">Login</td><td><b>${to}</b></td></tr><tr><td style="color:#667089;padding-right:12px">Temporary password</td><td><b style="font-family:monospace">${tempPassword}</b></td></tr></table><p>You will be asked to choose a new password the first time you sign in.</p>`,
    `An ADRS HRMS account was created for you (${role}). Sign in at ${appUrl} with ${to} and temporary password ${tempPassword}. You must change it at first login.`);

export const notificationMail = (to: string, title: string, body?: string | null) =>
  sendMail(to, title, title, `<p>${body ?? ''}</p>`, `${title}${body ? ' — ' + body : ''}`);

