import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import crypto from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { notificationMail, emailConfigured } from './mailer.js';

// Local development may use backend/.env.local while production keeps its
// explicitly injected environment variables authoritative.
if (process.env.NODE_ENV !== 'production') {
  const localCandidates = [
    path.resolve(process.cwd(), 'backend/.env.local'),
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '.env'),
  ];
  const localFile = localCandidates.find((candidate) => fs.existsSync(candidate));
  if (localFile) dotenv.config({ path: localFile, override: true });
} else {
  dotenv.config({ override: false });
}

export const prisma = new PrismaClient();

// ---------- errors / handler wrappers ----------
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export const bad = (m: string) => new HttpError(400, m);
export const forbidden = (m = 'Not allowed') => new HttpError(403, m);
export const notFound = (m = 'Not found') => new HttpError(404, m);

export const h =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) =>
    fn(req, res, next).catch(next);

// ---------- roles ----------
export const MAX_SUPER_ADMINS = 5;
export const ROLES = [
  'SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN',
  'HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'FINANCE',
  'EMPLOYEE', 'CLIENT_ADMIN', 'CLIENT_APPROVER',
] as const;
export type Role = (typeof ROLES)[number];

export const PANEL = (role: string): 'admin' | 'hr' | 'employee' | 'client' => {
  if (['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN'].includes(role)) return 'admin';
  if (['HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'FINANCE'].includes(role)) return 'hr';
  if (role.startsWith('CLIENT')) return 'client';
  return 'employee';
};

export const R = {
  ADMIN: ['SUPER_ADMIN'] as string[],
  ADMIN_ANY: ['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN'] as string[],
  HR_MANAGE: ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'] as string[],
  HR_ANY: ['SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'FINANCE'] as string[],
  PAYROLL: ['SUPER_ADMIN', 'HR_HEAD', 'PAYROLL_EXEC', 'FINANCE'] as string[],
  RECRUIT: ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'RECRUITER'] as string[],
  STAFF: ['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'FINANCE', 'EMPLOYEE'] as string[],
  CLIENT: ['CLIENT_ADMIN', 'CLIENT_APPROVER'] as string[],
};

// ---------- settings (policy configuration, Spec AD-05) ----------
export const DEFAULT_SETTINGS: Record<string, unknown> = {
  weeklyOffs: [0], // Sunday; Saturday is a working day
  regularisationMonthlyLimit: 3,
  regularisationWindowDays: 7,
  worklogBackdateDays: 3,
  worklogMaxHoursPerDay: 12,
  worklogMinDescription: 10,
  wfhMonthlyLimit: 4,
  noticePeriodDays: 60,
  approvalSlaHours: 48,
  pfWageCeiling: 15000,
  pfCapped: true,
  esiWageLimit: 21000,
  esiEmployeePct: 0.0075,
  esiEmployerPct: 0.0325,
  stdDeductionNew: 75000,
  stdDeductionOld: 50000,
  payslipPasswordProtect: false,
  noCheckinReminderTime: '10:30',
  attendanceCheckInTime: '09:45',
  attendanceCheckOutTime: '17:45',
  attendanceReminderMinutes: 5,
  attendanceRemindersEnabled: true,
  companyName: 'ADRS',
  companyAddress: 'Bhopal, Madhya Pradesh, India',
  ptSlabsMP: [
    { upTo: 18750, amount: 0 },
    { upTo: 25000, amount: 125 },
    { upTo: 33333, amount: 167 },
    { upTo: null, amount: 208 },
  ],
};

export const DEFAULT_EMPLOYEE_WORK_DAYS = [1, 2, 3, 4, 5, 6];
export function parseEmployeeWorkDays(value: unknown): number[] {
  let raw: unknown = value;
  if (typeof raw === 'string') {
    const text = raw;
    try { raw = JSON.parse(text); } catch { raw = text.split(',').map((x: string) => Number(x.trim())); }
  }
  if (!Array.isArray(raw)) return [...DEFAULT_EMPLOYEE_WORK_DAYS];
  const days = [...new Set(raw.map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))].sort((a, b) => a - b);
  return days.length ? days : [...DEFAULT_EMPLOYEE_WORK_DAYS];
}
let settingsCache: Record<string, unknown> | null = null;
export async function settings(): Promise<Record<string, any>> {
  if (!settingsCache) {
    const rows = await prisma.setting.findMany();
    settingsCache = { ...DEFAULT_SETTINGS };
    for (const r of rows) if (r.key in DEFAULT_SETTINGS) settingsCache[r.key] = JSON.parse(r.value);
  }
  return settingsCache as Record<string, any>;
}
export function resetSettingsCache() {
  settingsCache = null;
}

// ---------- dates (all date-only values are YYYY-MM-DD strings) ----------
export const pad = (n: number) => String(n).padStart(2, '0');
export const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => fmtDate(new Date());
const toUtc = (s: string) => new Date(s + 'T00:00:00Z');
export const addDays = (s: string, n: number) => {
  const d = toUtc(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const diffDays = (a: string, b: string) => Math.round((+toUtc(b) - +toUtc(a)) / 86400000);
export const dow = (s: string) => toUtc(s).getUTCDay();
export const eachDay = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};
export const daysInMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
export const monthRange = (month: string) => ({ from: `${month}-01`, to: `${month}-${pad(daysInMonth(month))}` });
export const weekStartOf = (s: string) => addDays(s, -((dow(s) + 6) % 7)); // Monday
export const fyOf = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return m >= 4 ? y : y - 1; // FY starts April
};

export async function holidaySet(from: string, to: string, location?: string) {
  const rows = await prisma.holiday.findMany({
    where: { date: { gte: from, lte: to }, optional: false, location: location ? { in: ['ALL', location] } : undefined },
  });
  return new Map(rows.map((r) => [r.date, r.name]));
}

// ---------- field-level encryption (Spec 7.2) ----------
const KEY = Buffer.from(process.env.FIELD_KEY || '', 'hex');
export function encrypt(plain?: string | null) {
  if (!plain) return plain ?? null;
  if (KEY.length !== 32) throw new Error('FIELD_KEY must be 32 bytes hex');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'enc:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
export function decrypt(v?: string | null) {
  if (!v || !v.startsWith('enc:')) return v ?? null;
  try {
    const buf = Buffer.from(v.slice(4), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  } catch {
    // Keep records readable when an older database was encrypted with a retired key.
    // The ciphertext is preserved and sensitive data is omitted until the correct key is restored.
    return null;
  }
}
export const mask = (v?: string | null) => {
  const p = decrypt(v);
  if (!p) return null;
  return 'X'.repeat(Math.max(0, p.length - 4)) + p.slice(-4);
};

// ---------- validators ----------
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
// Format check only; ownership verification requires a bank/NPCI service.
export const ACCOUNT_NO_RE = /^\d{9,18}$/;
export const MOBILE_RE = /^[6-9]\d{9}$/;
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function verhoeff(num: string) {
  if (!/^\d{12}$/.test(num)) return false;
  let c = 0;
  num.split('').reverse().forEach((ch, i) => (c = D[c][P[i % 8][Number(ch)]]));
  return c === 0;
}

// ---------- audit (Spec AD-11): append-only, no update/delete API ----------
export async function audit(
  actor: { userId?: string; email?: string } | undefined,
  action: string,
  entity?: string,
  entityId?: string,
  oldValue?: unknown,
  newValue?: unknown,
  ip?: string,
) {
  await prisma.auditLog.create({
    data: {
      userId: actor?.userId,
      userEmail: actor?.email,
      action,
      entity,
      entityId,
      oldValue: oldValue === undefined ? undefined : JSON.stringify(oldValue),
      newValue: newValue === undefined ? undefined : JSON.stringify(newValue),
      ip,
    },
  });
}

// ---------- notifications (in-app; e-mail/SMS are logged stubs) ----------
export async function notifyUser(userId: string | null | undefined, title: string, body?: string, link?: string) {
  if (!userId) return;
  // Attendance actions can be retried by the browser/proxy. Do not create or
  // e-mail the same notification twice when the identical event was already
  // delivered moments ago.
  const duplicateSince = new Date(Date.now() - 10 * 60_000);
  const duplicate = await prisma.notification.findFirst({
    // The body of attendance notifications contains the current timestamp,
    // so comparing it made a retried request look like a new event and sent
    // the same e-mail twice.  The same user/title/link identifies the event
    // within the short retry window; keep the body free to contain details.
    where: { userId, title, link: link ?? null, createdAt: { gte: duplicateSince } },
    select: { id: true },
  });
  if (duplicate) return;
  await prisma.notification.create({ data: { userId, title, body, link } });
  if (emailConfigured() && process.env.NODE_ENV !== 'test') {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (u) notificationMail(u.email, title, body, link).catch((e) => console.error('[notify mail]', e.message)); // fire-and-forget; in-app copy always exists
  }
}
export async function notifyEmp(empId: string | null | undefined, title: string, body?: string, link?: string) {
  if (!empId) return;
  const u = await prisma.user.findUnique({ where: { employeeId: empId } });
  if (u) await notifyUser(u.id, title, body, link);
}
export async function notifyRole(roles: string[], title: string, body?: string, link?: string) {
  const us = await prisma.user.findMany({ where: { role: { in: roles }, status: 'ACTIVE' } });
  for (const u of us) await notifyUser(u.id, title, body, link);
}
