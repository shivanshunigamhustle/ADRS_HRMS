import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import {
  prisma, h, bad, forbidden, notFound, R, MAX_SUPER_ADMINS, audit, encrypt, decrypt, mask, today, notifyEmp, notifyUser, DEFAULT_EMPLOYEE_WORK_DAYS, parseEmployeeWorkDays,
  ACCOUNT_NO_RE, PAN_RE, IFSC_RE, MOBILE_RE, verhoeff,
} from '../core.js';
import { auth, requireRoles, me, meEmp, isManagerOf } from '../auth.js';
import { createRequest, registerHandler } from '../approvals.js';
import { initLeaveBalances } from './leave.js';
import { credentialsMail, smtpLastError, type EmployeeMailDetails } from '../mailer.js';
import { seedItRoles } from '../itRoles.js';

export const router = Router();
router.use(auth);

const UPLOAD_DIR = path.resolve('uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const ALLOWED = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.doc', '.docx', '.xlsx']);
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_r, f, cb) => cb(null, crypto.randomUUID() + path.extname(f.originalname).toLowerCase()),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_r, f, cb) => cb(null, ALLOWED.has(path.extname(f.originalname).toLowerCase())), // type validation (Spec 9.1)
});

const SENSITIVE = ['pan', 'aadhaar', 'accountNo'] as const;
const INCLUDE = {
  department: true,
  designation: true,
  manager: { select: { id: true, name: true, empCode: true } },
  user: { select: { role: true } },
  _count: { select: { reports: true } },
};

function serialize(e: any, level: 'full' | 'basic' = 'full') {
  const { pan, aadhaar, accountNo, user, ...rest } = e;
  if (level === 'basic') {
    const { uan, pfNumber, esiNumber, bankName, ifsc, taxRegime, ptState, dob, ...b } = rest;
    return b;
  }
  return { ...rest, workDays: parseEmployeeWorkDays(rest.workDays), userRole: user?.role, pan: mask(pan), aadhaar: mask(aadhaar), accountNo: mask(accountNo) };
}

export async function nextEmpCode() {
  const last = await prisma.employee.findFirst({ orderBy: { empCode: 'desc' } });
  const n = last ? parseInt(last.empCode.split('-')[1], 10) + 1 : 1;
  return `ADRS-${String(n).padStart(4, '0')}`;
}
export const tempPassword = () => crypto.randomBytes(6).toString('base64url') + 'Aa1!';
/** e-mails login credentials; returns whether a real e-mail was delivered (false = SMTP not configured / failed) */
export const emailCredentials = (email: string, role: string, pw: string, details?: EmployeeMailDetails) => credentialsMail(email, role, pw, undefined, details).catch((e) => { console.error('[credentials mail]', e.message); return false; });

const ONBOARDING = [
  ['Issue laptop and set up official e-mail / workspace account', 'IT'],
  ['Grant VPN, Git (GitHub/GitLab) and project-tool (Jira/Slack) access', 'IT'],
  ['Create ID card, access card and allocate seat', 'ADMIN'],
  ['Collect KYC, education and previous-employer documents', 'HR'],
  ['Share induction plan and assign onboarding buddy', 'MANAGER'],
  ['Sign NDA, IP-assignment and acceptable-use policy', 'EMPLOYEE'],
  ['Complete information-security awareness training', 'EMPLOYEE'],
  ['Verify profile, add skills and accept company policies', 'EMPLOYEE'],
];

// ------------- directory / org -------------
router.get(
  '/directory',
  h(async (req, res) => {
    const q = String(req.query.q || '').toLowerCase();
    const rows = await prisma.employee.findMany({
      where: { status: { not: 'EXITED' } },
      include: { department: true, designation: true },
      orderBy: { name: 'asc' },
    });
    res.json(
      rows
        .filter((e) => !q || `${e.name} ${e.empCode} ${e.department?.name} ${e.designation?.name} ${e.skills}`.toLowerCase().includes(q))
        .map((e) => ({ id: e.id, empCode: e.empCode, name: e.name, email: e.email, department: e.department?.name, designation: e.designation?.name, location: e.location, managerId: e.managerId, skills: e.skills })),
    );
  }),
);

router.get('/org/departments', h(async (_q, res) => res.json(await prisma.department.findMany({ orderBy: { name: 'asc' } }))));
router.get('/org/designations', h(async (_q, res) => res.json(await prisma.designation.findMany({ orderBy: { name: 'asc' } }))));
router.post(
  '/org/departments',
  requireRoles('SUPER_ADMIN', 'HR_HEAD'),
  h(async (req, res) => {
    const { name } = z.object({ name: z.string().min(2) }).parse(req.body);
    const d = await prisma.department.create({ data: { name } });
    await audit(me(req), 'CREATE', 'Department', d.id, undefined, d);
    res.json(d);
  }),
);
router.post(
  '/org/designations',
  requireRoles('SUPER_ADMIN', 'HR_HEAD'),
  h(async (req, res) => {
    const { name, grade } = z.object({ name: z.string().min(2), grade: z.string().optional() }).parse(req.body);
    const d = await prisma.designation.create({ data: { name, grade } });
    await audit(me(req), 'CREATE', 'Designation', d.id, undefined, d);
    res.json(d);
  }),
);
router.post(
  '/org/seed-it-roles',
  requireRoles('SUPER_ADMIN', 'HR_HEAD'),
  h(async (req, res) => {
    const r = await seedItRoles();
    await audit(me(req), 'SEED_IT_ROLES', 'Department', undefined, undefined, r);
    res.json(r);
  }),
);
router.get(
  '/org/chart',
  h(async (_q, res) => {
    const es = await prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, include: { designation: true, department: true } });
    res.json(es.map((e) => ({ id: e.id, name: e.name, empCode: e.empCode, managerId: e.managerId, designation: e.designation?.name, department: e.department?.name })));
  }),
);

// ------------- teams (Spec 6.3.1) -------------
router.get(
  '/teams',
  h(async (req, res) => {
    const u = me(req);
    let where: any = {};
    if (u.panel === 'employee' && u.empId) {
      where = { OR: [{ leadId: u.empId }, { members: { some: { empId: u.empId } } }] };
    } else if (u.panel === 'client') throw forbidden();
    const teams = await prisma.team.findMany({ where, include: { members: { include: { employee: { select: { id: true, name: true, empCode: true } } } }, department: true }, orderBy: { name: 'asc' } });
    const leads = await prisma.employee.findMany({ where: { id: { in: teams.map((t) => t.leadId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
    res.json(teams.map((t) => ({ ...t, lead: leads.find((l) => l.id === t.leadId) ?? null })));
  }),
);
router.post(
  '/teams',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    const b = z.object({ name: z.string().min(2), departmentId: z.string().optional().nullable(), leadId: z.string().optional().nullable(), clientId: z.string().optional().nullable() }).parse(req.body);
    const t = await prisma.team.create({ data: b });
    if (b.leadId) await prisma.teamMember.create({ data: { teamId: t.id, empId: b.leadId, role: 'LEAD', fromDate: today(), primary: false } });
    await audit(me(req), 'CREATE', 'Team', t.id, undefined, t);
    res.json(t);
  }),
);
router.put(
  '/teams/:id',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    const b = z.object({ name: z.string().min(2).optional(), leadId: z.string().nullable().optional(), departmentId: z.string().nullable().optional(), status: z.string().optional() }).parse(req.body);
    const old = await prisma.team.findUniqueOrThrow({ where: { id: req.params.id } });
    const t = await prisma.team.update({ where: { id: old.id }, data: b });
    if (b.leadId && b.leadId !== old.leadId) {
      // reporting lines update automatically (Spec 5.9 step 1)
      const members = await prisma.teamMember.findMany({ where: { teamId: t.id, primary: true } });
      for (const m of members) if (m.empId !== b.leadId) await prisma.employee.update({ where: { id: m.empId }, data: { managerId: b.leadId } });
    }
    await audit(me(req), 'UPDATE', 'Team', t.id, old, t);
    res.json(t);
  }),
);
router.post(
  '/teams/:id/members',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    const b = z.object({ empId: z.string(), role: z.string().default('MEMBER'), allocPct: z.number().default(100), primary: z.boolean().default(true) }).parse(req.body);
    const team = await prisma.team.findUnique({ where: { id: req.params.id } });
    if (!team) throw notFound('Team not found');
    const m = await prisma.teamMember.upsert({
      where: { teamId_empId: { teamId: team.id, empId: b.empId } },
      update: { role: b.role, allocPct: b.allocPct, toDate: null },
      create: { teamId: team.id, empId: b.empId, role: b.role, allocPct: b.allocPct, primary: b.primary, fromDate: today() },
    });
    if (b.primary && team.leadId && team.leadId !== b.empId) {
      await prisma.employee.update({ where: { id: b.empId }, data: { managerId: team.leadId } });
      await prisma.lifecycleEvent.create({ data: { empId: b.empId, type: 'TRANSFER', detail: `Joined team ${team.name}`, effective: today() } });
    }
    await notifyEmp(b.empId, `You were added to team ${team.name}`);
    await audit(me(req), 'ADD_MEMBER', 'Team', team.id, undefined, b);
    res.json(m);
  }),
);
router.delete(
  '/teams/:id/members/:empId',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    await prisma.teamMember.delete({ where: { teamId_empId: { teamId: req.params.id, empId: req.params.empId } } });
    await audit(me(req), 'REMOVE_MEMBER', 'Team', req.params.id, { empId: req.params.empId });
    res.json({ ok: true });
  }),
);

// ------------- employee master -------------
router.get(
  '/employees',
  requireRoles(...R.HR_ANY, 'IT_ADMIN'),
  h(async (req, res) => {
    const q = String(req.query.q || '');
    const rows = await prisma.employee.findMany({
      where: {
        ...(req.query.status ? { status: String(req.query.status) } : {}),
        ...(q ? { OR: [{ name: { contains: q } }, { empCode: { contains: q } }, { email: { contains: q } }] } : {}),
      },
      include: INCLUDE,
      orderBy: { empCode: 'asc' },
    });
    res.json(rows.map((e) => serialize(e)));
  }),
);

router.get(
  '/employees/me',
  h(async (req, res) => {
    const e = await prisma.employee.findUnique({ where: { id: meEmp(req) }, include: INCLUDE });
    if (!e) throw notFound();
    const alloc = await prisma.allocation.findMany({ where: { empId: e.id, status: 'ACTIVE' }, include: { contract: { include: { client: true } } } });
    res.json({ ...serialize(e), allocations: alloc.map((a) => ({ client: a.contract.client.name, contract: a.contract.title, role: a.role, pct: a.pct, startDate: a.startDate, endDate: a.endDate })) });
  }),
);

router.patch(
  '/employees/me/contact', // low-risk fields can be edited directly (Spec 5.5)
  h(async (req, res) => {
    const b = z.object({ phone: z.string().regex(MOBILE_RE, 'Invalid mobile number').optional(), address: z.string().max(300).optional(), emergencyName: z.string().max(80).optional(), emergencyPhone: z.string().regex(MOBILE_RE, 'Invalid mobile number').optional() }).parse(req.body);
    const id = meEmp(req);
    const old = await prisma.employee.findUniqueOrThrow({ where: { id } });
    const e = await prisma.employee.update({ where: { id }, data: b });
    await audit(me(req), 'PROFILE_UPDATE', 'Employee', id, { phone: old.phone, address: old.address }, b);
    res.json(serialize(e));
  }),
);

const HIGH_RISK: Record<string, string> = { name: 'Name', pan: 'PAN', accountNo: 'Bank account', ifsc: 'IFSC', bankName: 'Bank name', aadhaar: 'Aadhaar' };
router.post(
  '/employees/me/change-request',
  h(async (req, res) => {
    const b = z.object({ field: z.string(), value: z.string().min(1), reason: z.string().min(3) }).parse(req.body);
    if (!HIGH_RISK[b.field]) throw bad('This field can be edited directly or is not changeable');
    validateField(b.field, b.value);
    const empId = meEmp(req);
    const r = await createRequest({
      type: 'PROFILE_CHANGE',
      requesterId: empId,
      summary: `Profile change: ${HIGH_RISK[b.field]}`,
      payload: { field: b.field, value: SENSITIVE.includes(b.field as any) ? encrypt(b.value) : b.value, reason: b.reason },
    });
    res.json(r);
  }),
);
registerHandler('PROFILE_CHANGE', {
  async onApprove(req) {
    const p = JSON.parse(req.payload);
    await prisma.employee.update({ where: { id: req.requesterId }, data: { [p.field]: p.value } });
    await prisma.lifecycleEvent.create({ data: { empId: req.requesterId, type: 'PROFILE_CHANGE', detail: `${p.field} changed (approved)`, effective: today() } });
  },
});

function validateField(k: string, v: string) {
  if (k === 'pan' && !PAN_RE.test(v)) throw bad('Invalid PAN format');
  if (k === 'ifsc' && !IFSC_RE.test(v)) throw bad('Invalid IFSC format');
  if (k === 'accountNo' && !ACCOUNT_NO_RE.test(v)) throw bad('Invalid bank account number: enter 9–18 digits');
  if (k === 'aadhaar' && !verhoeff(v)) throw bad('Invalid Aadhaar number');
  if (k === 'phone' && !MOBILE_RE.test(v)) throw bad('Invalid mobile number');
}

const empSchema = z.object({
  empCode: z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9_-]+$/, 'Employee ID can use letters, numbers, hyphen and underscore').optional().nullable(),
  name: z.string().min(2),
  email: z.string().email(),
  phone: z.string().regex(MOBILE_RE, 'Invalid mobile number').optional().nullable(),
  gender: z.string().optional().nullable(),
  dob: z.string().optional().nullable(),
  doj: z.string(),
  type: z.enum(['PERMANENT', 'CONTRACT', 'INTERN', 'CONSULTANT']).default('PERMANENT'),
  departmentId: z.string().optional().nullable(),
  designationId: z.string().optional().nullable(),
  grade: z.string().optional().nullable(),
  location: z.string().optional(),
  managerId: z.string().optional().nullable(),
  workMode: z.string().optional(),
  workDays: z.array(z.number().int().min(0).max(6)).optional(),
  probationEnd: z.string().optional().nullable(),
  role: z.string().default('EMPLOYEE'),
  address: z.string().optional().nullable(),
  skills: z.string().optional().nullable(),
  pan: z.string().optional().nullable(),
  aadhaar: z.string().optional().nullable(),
  uan: z.string().optional().nullable(),
  pfNumber: z.string().optional().nullable(),
  esiNumber: z.string().optional().nullable(),
  bankName: z.string().optional().nullable(),
  accountNo: z.string().optional().nullable(),
  ifsc: z.string().optional().nullable(),
  taxRegime: z.string().optional(),
  ptState: z.string().optional(),
  costCentre: z.string().optional().nullable(),
});

function prepare(b: Record<string, any>) {
  const d: Record<string, any> = { ...b };
  // the UI shows masked values; never treat them as input (would corrupt stored ciphertext)
  for (const k of SENSITIVE) if (typeof d[k] === 'string' && /^X+\w{0,4}$/.test(d[k])) delete d[k];
  if (d.pan) d.pan = String(d.pan).toUpperCase();
  if (d.ifsc) d.ifsc = String(d.ifsc).toUpperCase();
  for (const k of ['pan', 'ifsc', 'accountNo', 'aadhaar', 'phone']) if (d[k]) validateField(k, d[k]);
  for (const k of SENSITIVE) if (d[k]) d[k] = encrypt(d[k]);
  if (d.workDays !== undefined) d.workDays = JSON.stringify(parseEmployeeWorkDays(d.workDays));
  return d;
}

async function assertCanGrantSuperAdmin(actorRole: string) {
  if (actorRole !== 'SUPER_ADMIN') throw forbidden('Only a Super Admin can grant Super Admin access');
  if ((await prisma.user.count({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' } })) >= MAX_SUPER_ADMINS) throw bad(`At most ${MAX_SUPER_ADMINS} people can have Super Admin access`);
}
const BASIC_ROLES = ['EMPLOYEE', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC'];
export async function createEmployee(actor: { userId?: string; email?: string; role: string }, input: Record<string, any>) {
  const parsed = empSchema.safeParse(input);
  if (!parsed.success) throw bad(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const { role, empCode: requestedCode, ...b } = parsed.data;
  if (role === 'SUPER_ADMIN') await assertCanGrantSuperAdmin(actor.role);
  if (!BASIC_ROLES.includes(role) && !['SUPER_ADMIN', 'HR_HEAD'].includes(actor.role)) throw forbidden('Only the HR Head can grant this role');
  if (await prisma.user.findUnique({ where: { email: b.email.toLowerCase() } })) throw bad('A user with this email already exists');
  const empCode = actor.role === 'SUPER_ADMIN' && requestedCode?.trim() ? requestedCode.trim() : await nextEmpCode();
  if (await prisma.employee.findUnique({ where: { empCode } })) throw bad('Employee ID/Code already exists');
  const pw = tempPassword();
  const emp = await prisma.employee.create({ data: { ...prepare({ ...b, workDays: b.workDays ?? DEFAULT_EMPLOYEE_WORK_DAYS }), email: b.email.toLowerCase(), empCode } as any });
  const account = await prisma.user.create({ data: { email: emp.email, passwordHash: await bcrypt.hash(pw, 10), role, employeeId: emp.id, mustChangePassword: true } });
  await initLeaveBalances(emp.id, emp.doj, emp.type);
  for (const [title, owner] of ONBOARDING) await prisma.onboardingTask.create({ data: { empId: emp.id, title, owner, dueDate: emp.doj } });
  await prisma.lifecycleEvent.create({ data: { empId: emp.id, type: 'JOINED', detail: 'Joined organisation', effective: emp.doj } });
  await audit(actor, 'CREATE', 'Employee', emp.id, undefined, { empCode: emp.empCode, name: emp.name });
  const mailDetails = await prisma.employee.findUnique({ where: { id: emp.id }, include: { department: true, designation: true } });
  const emailed = await emailCredentials(emp.email, role, pw, { name: emp.name, empCode: emp.empCode, department: mailDetails?.department?.name, designation: mailDetails?.designation?.name, doj: emp.doj });
  await notifyUser(account.id, 'Your ADRS HRMS account is ready', 'Login credentials were sent to your email. Change the temporary password at first sign-in.', '/profile-settings');
  return { employee: serialize(emp), tempPassword: pw, emailed, note: 'Share the temporary password securely; user must change it at first login.' };
}
router.post(
  '/employees',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => res.json(await createEmployee(me(req), req.body))),
);

router.post(
  '/employees/:id/resend-credentials',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    const emp = await prisma.employee.findUnique({ where: { id: req.params.id }, include: { user: true, department: true, designation: true } });
    if (!emp || !emp.user) throw notFound('Employee account not found');
    const pw = tempPassword();
    await prisma.user.update({ where: { id: emp.user.id }, data: { passwordHash: await bcrypt.hash(pw, 10), mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
    const emailed = await emailCredentials(emp.email, emp.user.role, pw, { name: emp.name, empCode: emp.empCode, department: emp.department?.name, designation: emp.designation?.name, doj: emp.doj });
    await notifyUser(emp.user.id, 'Login details re-sent', 'A new temporary password was sent to your email. Change it at first sign-in.', '/profile-settings');
    await audit(me(req), 'CREDENTIALS_RESENT', 'Employee', emp.id, undefined, { email: emp.email, emailed });
    res.json({ ok: true, emailed, email: emp.email, emailError: emailed ? undefined : smtpLastError() });
  }),
);

// Compensation and leave summary is intentionally restricted to Super Admins.
router.get(
  '/employees/:id/admin-summary',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const employee = await prisma.employee.findUnique({ where: { id: req.params.id }, select: { id: true, name: true, empCode: true } });
    if (!employee) throw notFound('Employee not found');
    const year = new Date().getFullYear();
    const [balances, leaveTypes, salary, payslips, leaveHistory] = await Promise.all([
      prisma.leaveBalance.findMany({ where: { empId: employee.id, year } }),
      prisma.leaveType.findMany({ select: { id: true, name: true, code: true } }),
      prisma.salaryStructure.findFirst({ where: { empId: employee.id }, orderBy: { effectiveFrom: 'desc' } }),
      prisma.payslip.findMany({ where: { empId: employee.id, run: { status: 'RELEASED' } }, select: { period: true, net: true, gross: true }, orderBy: { period: 'desc' } }),
      prisma.leaveRequest.findMany({ where: { empId: employee.id, fromDate: { gte: `${year}-01-01`, lte: `${year}-12-31` } }, orderBy: { fromDate: 'desc' }, take: 100 }),
    ]);
    res.json({
      employee,
      year,
      leave: { used: balances.reduce((sum, b) => sum + b.used, 0), allocated: balances.reduce((sum, b) => sum + b.allocated, 0), byType: balances.map((b) => ({ type: leaveTypes.find((t) => t.id === b.typeId)?.name ?? b.typeId, code: leaveTypes.find((t) => t.id === b.typeId)?.code ?? b.typeId, used: b.used, allocated: b.allocated })), history: leaveHistory.map((l) => ({ id: l.id, type: leaveTypes.find((t) => t.id === l.typeId)?.name ?? l.typeId, fromDate: l.fromDate, toDate: l.toDate, days: l.days, status: l.status, reason: l.reason })) },
      salary: salary ? { ctc: salary.ctc, effectiveFrom: salary.effectiveFrom, monthlyGross: salary.ctc / 12 } : null,
      paid: { totalNet: payslips.reduce((sum, p) => sum + p.net, 0), totalGross: payslips.reduce((sum, p) => sum + p.gross, 0), payslips: payslips.length, periods: payslips.map((p) => p.period) },
    });
  }),
);

router.get(
  '/employees/:id',
  h(async (req, res) => {
    const u = me(req);
    const e = await prisma.employee.findUnique({ where: { id: req.params.id }, include: INCLUDE });
    if (!e) throw notFound();
    const hr = R.HR_ANY.includes(u.role) || u.role === 'IT_ADMIN';
    const self = u.empId === e.id;
    if (!hr && !self && !(await isManagerOf(u, e.id))) throw forbidden();
    const [lifecycle, allocations, teams, projectMembers] = await Promise.all([
      prisma.lifecycleEvent.findMany({ where: { empId: e.id }, orderBy: { createdAt: 'desc' } }),
      prisma.allocation.findMany({ where: { empId: e.id }, include: { contract: { include: { client: true } } } }),
      prisma.teamMember.findMany({ where: { empId: e.id }, include: { team: true } }),
      prisma.projectMember.findMany({ where: { empId: e.id }, include: { project: { select: { id: true, name: true, code: true, status: true } } }, orderBy: { project: { name: 'asc' } } }),
    ]);
    res.json({
      ...serialize(e, hr || self ? 'full' : 'basic'),
      lifecycle,
      teams: teams.map((t) => ({ id: t.team.id, name: t.team.name, role: t.role })),
      allocations: allocations.map((a) => ({ id: a.id, client: a.contract.client.name, role: a.role, pct: a.pct, startDate: a.startDate, endDate: a.endDate, status: a.status, ...(hr && me(req).role !== 'IT_ADMIN' ? { billRate: a.billRate } : {}) })),
      projects: projectMembers.map((m) => ({ id: m.project.id, name: m.project.name, code: m.project.code, status: m.project.status, role: m.role, allocPct: m.allocPct })),
    });
  }),
);

// Keep payroll, approvals and audit history intact; "delete" is a controlled deactivation.
router.delete(
  '/employees/:id',
  requireRoles('SUPER_ADMIN'),
  h(async (req, res) => {
    const e = await prisma.employee.findUnique({ where: { id: req.params.id }, include: { user: true } });
    if (!e) throw notFound('Employee not found');
    const actor = me(req);
    if (actor.empId === e.id || actor.userId === e.user?.id) throw bad('You cannot delete your own account');
    if (e.user?.role === 'SUPER_ADMIN' && await prisma.user.count({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' } }) <= 1) throw bad('At least one Super Admin account must remain active');
    await prisma.employee.update({ where: { id: e.id }, data: { status: 'EXITED', exitDate: today() } });
    if (e.user) await prisma.user.update({ where: { id: e.user.id }, data: { status: 'INACTIVE' } });
    await audit(actor, 'DEACTIVATE_EMPLOYEE', 'Employee', e.id, { status: e.status }, { status: 'EXITED' });
    res.json({ ok: true, status: 'EXITED' });
  }),
);

router.put(
  '/employees/:id',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => {
    const parsed = empSchema.partial().safeParse(req.body);
    if (!parsed.success) throw bad(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const { role, email, ...b } = parsed.data;
    const old = await prisma.employee.findUnique({ where: { id: req.params.id } });
    if (!old) throw notFound();
    if (parsed.data.empCode && parsed.data.empCode !== old.empCode && me(req).role !== 'SUPER_ADMIN') throw forbidden('Only a Super Admin can change Employee ID/Code');
    if (parsed.data.empCode && parsed.data.empCode !== old.empCode) {
      const duplicate = await prisma.employee.findUnique({ where: { empCode: parsed.data.empCode } });
      if (duplicate && duplicate.id !== old.id) throw bad('Employee ID/Code already exists');
    }
    const nextEmail = email?.toLowerCase();
    if (nextEmail && nextEmail !== old.email.toLowerCase()) {
      const existing = await prisma.user.findUnique({ where: { email: nextEmail } });
      if (existing && existing.employeeId !== old.id) throw bad('A user with this email already exists');
    }
    if (role) {
      if (!['SUPER_ADMIN', 'HR_HEAD'].includes(me(req).role)) throw forbidden('Only the HR Head can change roles');
      const cur = await prisma.user.findFirst({ where: { employeeId: old.id } });
      if (role === 'SUPER_ADMIN' && cur?.role !== 'SUPER_ADMIN') await assertCanGrantSuperAdmin(me(req).role);
      if (cur?.role === 'SUPER_ADMIN' && me(req).role !== 'SUPER_ADMIN') throw forbidden('Only a Super Admin can change a Super Admin');
    }
    const data: Record<string, any> = { ...prepare(b), ...(nextEmail ? { email: nextEmail } : {}) };
    const e = await prisma.employee.update({ where: { id: old.id }, data });
    for (const [f, t] of [['departmentId', 'TRANSFER'], ['designationId', 'PROMOTION'], ['managerId', 'TRANSFER']] as const)
      if (data[f] !== undefined && data[f] !== (old as any)[f]) await prisma.lifecycleEvent.create({ data: { empId: old.id, type: t, detail: `${f} changed`, effective: today() } });
    if (role) await prisma.user.updateMany({ where: { employeeId: old.id }, data: { role } });
    if (nextEmail && nextEmail !== old.email.toLowerCase()) await prisma.user.updateMany({ where: { employeeId: old.id }, data: { email: nextEmail } });
    await audit(me(req), 'UPDATE', 'Employee', old.id, serialize(old), serialize(e));
    res.json(serialize(e));
  }),
);

// every reveal of a masked value is logged (Spec 3.3)
router.post(
  '/employees/:id/reveal',
  h(async (req, res) => {
    const b = z.object({ field: z.enum(['pan', 'aadhaar', 'accountNo']), reason: z.string().min(3) }).parse(req.body);
    const u = me(req);
    const e = await prisma.employee.findUnique({ where: { id: req.params.id } });
    if (!e) throw notFound();
    const allowed = u.empId === e.id || ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'PAYROLL_EXEC'].includes(u.role);
    if (!allowed) throw forbidden('You are not permitted to view this value');
    await audit(u, 'SENSITIVE_REVEAL', 'Employee', e.id, undefined, { field: b.field, reason: b.reason }, req.ip);
    res.json({ value: decrypt((e as any)[b.field]) });
  }),
);

router.get(
  '/employees/:id/lifecycle',
  requireRoles(...R.HR_ANY),
  h(async (req, res) => res.json(await prisma.lifecycleEvent.findMany({ where: { empId: req.params.id }, orderBy: { createdAt: 'desc' } }))),
);

// ------------- documents vault -------------
router.get(
  '/employees/:id/documents',
  h(async (req, res) => {
    const u = me(req);
    const id = req.params.id === 'me' ? meEmp(req) : req.params.id;
    if (u.empId !== id && !R.HR_ANY.includes(u.role)) throw forbidden();
    res.json(await prisma.employeeDocument.findMany({ where: { empId: id }, orderBy: { createdAt: 'desc' } }));
  }),
);
router.post(
  '/employees/:id/documents',
  upload.single('file'),
  h(async (req, res) => {
    const u = me(req);
    const id = req.params.id === 'me' ? meEmp(req) : req.params.id;
    if (u.empId !== id && !R.HR_MANAGE.includes(u.role)) throw forbidden();
    if (!req.file) throw bad('A file (pdf, png, jpg, doc, docx, xlsx; max 5 MB) is required');
    const type = String(req.body.type || 'OTHER');
    const prev = await prisma.employeeDocument.count({ where: { empId: id, type } });
    const d = await prisma.employeeDocument.create({
      data: { empId: id, type, name: req.file.originalname, filePath: req.file.filename, version: prev + 1, expiry: req.body.expiry || null },
    });
    await audit(u, 'UPLOAD_DOC', 'EmployeeDocument', d.id, undefined, { type, name: d.name });
    res.json(d);
  }),
);
router.get(
  '/documents/:docId/download',
  h(async (req, res) => {
    const u = me(req);
    const d = await prisma.employeeDocument.findUnique({ where: { id: req.params.docId } });
    if (!d) throw notFound();
    if (u.empId !== d.empId && !R.HR_ANY.includes(u.role)) throw forbidden();
    await audit(u, 'DOWNLOAD_DOC', 'EmployeeDocument', d.id);
    res.download(path.join(UPLOAD_DIR, d.filePath), d.name);
  }),
);
router.post(
  '/documents/:docId/verify',
  requireRoles(...R.HR_MANAGE),
  h(async (req, res) => res.json(await prisma.employeeDocument.update({ where: { id: req.params.docId }, data: { verified: true, verifiedBy: me(req).email } }))),
);

// ------------- onboarding checklist -------------
router.get(
  '/onboarding',
  h(async (req, res) => {
    const u = me(req);
    const where: any = {};
    if (u.panel === 'employee') where.OR = [{ empId: u.empId, owner: 'EMPLOYEE' }, { owner: 'MANAGER', empId: { in: await reportIds(u.empId!) } }];
    else if (!R.HR_ANY.includes(u.role) && u.role !== 'IT_ADMIN') throw forbidden();
    else if (u.role === 'IT_ADMIN') where.owner = { in: ['IT', 'ADMIN'] };
    where.status = req.query.all ? undefined : 'OPEN';
    const rows = await prisma.onboardingTask.findMany({ where, orderBy: { dueDate: 'asc' } });
    const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.empId) } }, select: { id: true, name: true, empCode: true } });
    res.json(rows.map((r) => ({ ...r, employee: emps.find((e) => e.id === r.empId) })));
  }),
);
async function reportIds(empId: string) {
  return (await prisma.employee.findMany({ where: { managerId: empId }, select: { id: true } })).map((e) => e.id);
}
router.patch(
  '/onboarding/:id',
  h(async (req, res) => {
    const t = await prisma.onboardingTask.findUnique({ where: { id: req.params.id } });
    if (!t) throw notFound();
    const u = me(req);
    const ok = R.HR_MANAGE.includes(u.role) || (t.owner === 'EMPLOYEE' && u.empId === t.empId) || (['IT', 'ADMIN'].includes(t.owner) && ['IT_ADMIN', 'SUPER_ADMIN'].includes(u.role)) || (t.owner === 'MANAGER' && (await reportIds(u.empId ?? '')).includes(t.empId));
    if (!ok) throw forbidden();
    res.json(await prisma.onboardingTask.update({ where: { id: t.id }, data: { status: req.body.status === 'OPEN' ? 'OPEN' : 'DONE' } }));
  }),
);

