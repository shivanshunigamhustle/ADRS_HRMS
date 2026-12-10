// Multi-factor authentication (Spec §3.2 / §9.1): TOTP (authenticator apps)
// plus e-mail OTP fallback. No external dependencies — node:crypto only.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

// ---------- base32 (RFC 4648, used by all authenticator apps) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function b32encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function b32decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('Invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

// ---------- TOTP (RFC 6238, SHA-1, 6 digits, 30s step, ±1 window) ----------
const STEP = 30;
const hotp = (key: Buffer, counter: number) => {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const off = h[h.length - 1] & 0xf;
  const code = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(code % 1_000_000).padStart(6, '0');
};
export const totpNow = () => Math.floor(Date.now() / 1000 / STEP);
/** Accepts the current window and one step either side (clock drift). */
export function verifyTotp(secretB32: string, code: string) {
  if (!/^\d{6}$/.test(code)) return false;
  const key = b32decode(secretB32);
  const t = totpNow();
  return [t - 1, t, t + 1].some((c) => hotp(key, c) === code);
}
export function newTotpSecret() {
  return b32encode(crypto.randomBytes(20));
}
export const otpauthUrl = (secret: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`ADRS HRMS:${email}`)}?secret=${secret}&issuer=ADRS+HRMS&algorithm=SHA1&digits=6&period=30`;

// ---------- e-mail OTP (fallback when no authenticator app) ----------
const OTP_TTL = 5 * 60_000; // 5 minutes
const emailOtps = new Map<string, { code: string; expires: number; tries: number }>();
export function issueEmailOtp(userId: string) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  emailOtps.set(userId, { code, expires: Date.now() + OTP_TTL, tries: 0 });
  setTimeout(() => emailOtps.delete(userId), OTP_TTL); // best-effort cleanup
  return code;
}
export function verifyEmailOtp(userId: string, code: string) {
  const e = emailOtps.get(userId);
  if (!e || Date.now() > e.expires) return false;
  if (++e.tries > 5) { emailOtps.delete(userId); return false; } // brute-force guard
  const ok = e.code === code;
  if (ok) emailOtps.delete(userId);
  return ok;
}
/** Verify a login code: TOTP first, then e-mail OTP. */
export function verifyAny(userId: string, mfaSecret: string | null, code: string) {
  if (mfaSecret) { try { if (verifyTotp(mfaSecret, code)) return true; } catch { /* bad secret */ } }
  return verifyEmailOtp(userId, code);
}

// ---------- short-lived MFA session token (issued after password check) ----------
const SECRET = process.env.JWT_SECRET || 'dev-secret';
export const MFA_TTL = '5m';
export const signMfa = (userId: string) => jwt.sign({ typ: 'mfa', sub: userId }, SECRET, { expiresIn: MFA_TTL });
export function verifyMfa(t: string): string {
  const p = jwt.verify(t, SECRET) as jwt.JwtPayload;
  if (p.typ !== 'mfa' || !p.sub) throw new Error('bad');
  return p.sub as string;
}

// ---------- CAPTCHA (after repeated login failures; no third-party service) ----------
interface Cap { answer: string; expires: number }
const captchas = new Map<string, Cap>();
export function newCaptcha() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no confusing 0/O/1/I
  let text = '';
  for (let i = 0; i < 5; i++) text += chars[crypto.randomInt(0, chars.length)];
  const id = crypto.randomUUID();
  captchas.set(id, { answer: text, expires: Date.now() + 5 * 60_000 });
  return { id, svg: captchaSvg(text) };
}
export function verifyCaptcha(id: string, input: string) {
  const c = captchas.get(id);
  if (!c || Date.now() > c.expires) return false;
  captchas.delete(id); // single use
  return c.answer.toUpperCase() === (input || '').trim().toUpperCase();
}
const captchaSvg = (text: string) => {
  const W = 150, H = 50;
  const chars = text.split('').map((ch, i) => {
    const x = 16 + i * 26 + crypto.randomInt(-3, 4);
    const y = 34 + crypto.randomInt(-6, 4);
    const rot = crypto.randomInt(-14, 15);
    const hue = crypto.randomInt(200, 260);
    return `<text x="${x}" y="${y}" transform="rotate(${rot} ${x} ${y})" font-family="Georgia,serif" font-size="${crypto.randomInt(26, 32)}" font-weight="700" fill="hsl(${hue},45%,38%)">${ch}</text>`;
  }).join('');
  const lines = Array.from({ length: 3 }, () => {
    const y1 = crypto.randomInt(6, H - 6), y2 = crypto.randomInt(6, H - 6);
    return `<line x1="0" y1="${y1}" x2="${W}" y2="${y2}" stroke="hsl(${crypto.randomInt(0, 360)},30%,60%)" stroke-width="1.2" opacity=".45"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="captcha"><rect width="${W}" height="${H}" rx="8" fill="#eef1f7"/>${lines}${chars}</svg>`;
};
