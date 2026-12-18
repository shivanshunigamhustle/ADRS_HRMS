// Payroll engine, payslips, loans & reimbursements (Spec 6.6, 5.4)
import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

// Use the approved ADRS logo from the frontend reference asset in payslip PDFs.
// Keep the backend asset as a deployment fallback when only the backend is packaged.
const LOGO_PATH = [
  path.resolve(process.cwd(), 'frontend/public/adrs-logo-reference.png'),
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/logo.png'),
].find((p) => fs.existsSync(p))!;
const LOGO_PNG = fs.existsSync(LOGO_PATH) ? fs.readFileSync(LOGO_PATH) : null;
const WATERMARK_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/payroll-watermark.png');
const WATERMARK_PNG = fs.existsSync(WATERMARK_PATH) ? fs.readFileSync(WATERMARK_PATH) : null;
import { z } from 'zod';
import {
  prisma, h, bad, forbidden, notFound, R, audit, decrypt, mask, settings, daysInMonth, monthRange, fyOf, notifyEmp, notifyRole, today,
} from '../core.js';
import { auth, requireRoles, me, meEmp } from '../auth.js';
import { createRequest, registerHandler } from '../approvals.js';
import { monthStatusesBulk, isLocked } from './attendance.js';
import { computeSlip, breakup, rupeesInWords, round } from '../payrollCalc.js';

export const router = Router();
router.use(auth);
const PAYROLL_WRITE = ['SUPER_ADMIN', 'HR_HEAD', 'PAYROLL_EXEC'];
const SALARY_VIEW = [...R.PAYROLL, 'ADMIN_VIEWER'];
const PDF_COMPANY_NAME = 'ADRS Technology Private Limited';

function pdfBranch(location?: string | null, address?: string | null) {
  const source = `${location ?? ''} ${address ?? ''}`.toLowerCase();
  if (source.includes('jabalpur')) return 'Jabalpur Branch, Madhya Pradesh';
  if (source.includes('bhopal')) return 'Bhopal Branch, Madhya Pradesh';
  return 'Bhopal Branch, Madhya Pradesh';
}

// ---------------- salary structures (effective-dated) ----------------
router.get(
  '/payroll/structures',
  requireRoles(...SALARY_VIEW),
  h(async (_q, res) => {
    const emps = await prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, orderBy: { empCode: 'asc' }, include: { department: true } });
    // A revision can be entered with the same effective date as an earlier
    // correction. Pick the newest row for that date so the current structure
    // reflects the latest saved revision; the full history remains available.
    const sts = await prisma.salaryStructure.findMany({ orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
    res.json(emps.map((e) => ({ empId: e.id, empCode: e.empCode, name: e.name, department: e.department?.name, structure: sts.find((s) => s.empId === e.id) ?? null })));
  }),
);
router.get(
  '/payroll/structures/:empId',
  h(async (req, res) => {
    const u = me(req);
    const id = req.params.empId === 'me' ? meEmp(req) : req.params.empId;
    if (id !== u.empId && !SALARY_VIEW.includes(u.role)) throw forbidden();
    const rows = await prisma.salaryStructure.findMany({ where: { empId: id }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
    const cfg = (await settings()) as any;
    if (id !== u.empId) await audit(u, 'SALARY_VIEW', 'SalaryStructure', id);
    res.json(rows.map((r) => ({ ...r, breakup: breakup(r, cfg) })));
  }),
);
router.put(
  '/payroll/structures/:empId',
  requireRoles(...PAYROLL_WRITE),
  h(async (req, res) => {
    const b = z.object({
      effectiveFrom: z.string(), ctc: z.number().positive(), basicPct: z.number().min(0.3).max(0.7).default(0.5), hraPctOfBasic: z.number().min(0).max(0.6).default(0.4),
      fixedAllowances: z.number().min(0).default(0), variableMonthly: z.number().min(0).default(0), declaredDeductions: z.number().min(0).default(0), note: z.string().optional(),
    }).parse(req.body);
    const cfg = (await settings()) as any;
    if (!breakup(b as any, cfg).valid) throw bad('Fixed allowances exceed the gross; the special allowance would be negative');
    const prev = await prisma.salaryStructure.findFirst({ where: { empId: req.params.empId }, orderBy: { effectiveFrom: 'desc' } });
    const row = await prisma.salaryStructure.create({ data: { ...b, empId: req.params.empId } });
    await prisma.lifecycleEvent.create({ data: { empId: req.params.empId, type: prev ? 'INCREMENT' : 'JOINED', detail: `CTC ${prev?.ctc ?? 0} → ${b.ctc}`, effective: b.effectiveFrom } });
    await audit(me(req), 'SALARY_REVISION', 'SalaryStructure', req.params.empId, prev, row);
    res.json({ ...row, breakup: breakup(row, cfg) });
  }),
);
router.delete(
  '/payroll/structures/:id',
  requireRoles('SUPER_ADMIN', 'HR_HEAD'),
  h(async (req, res) => {
    const row = await prisma.salaryStructure.findUnique({ where: { id: req.params.id } });
    if (!row) throw notFound('Salary revision not found');
    const payslips = await prisma.payslip.count({ where: { empId: row.empId } });
    if (payslips > 0) throw bad('This salary history cannot be deleted because payroll records already exist for this employee');
    await prisma.salaryStructure.delete({ where: { id: row.id } });
    await audit(me(req), 'SALARY_REVISION_DELETE', 'SalaryStructure', row.id, row, undefined);
    res.json({ ok: true });
  }),
);

// ---------------- inputs, loans ----------------
router.get('/payroll/inputs', requireRoles(...R.PAYROLL), h(async (req, res) => res.json(await prisma.payrollInput.findMany({ where: { period: String(req.query.period) } }))));
router.post(
  '/payroll/inputs',
  requireRoles(...PAYROLL_WRITE),
  h(async (req, res) => {
    const b = z.object({ period: z.string().regex(/^\d{4}-\d{2}$/), empId: z.string(), kind: z.enum(['EARNING', 'DEDUCTION']), name: z.string().min(2), amount: z.number().positive() }).parse(req.body);
    const run = await prisma.payrollRun.findUnique({ where: { period: b.period } });
    if (run && ['APPROVED', 'FINANCE_APPROVED', 'RELEASED'].includes(run.status)) throw bad('Payroll for this period is already approved');
    res.json(await prisma.payrollInput.create({ data: b }));
  }),
);
router.delete('/payroll/inputs/:id', requireRoles(...PAYROLL_WRITE), h(async (req, res) => { await prisma.payrollInput.delete({ where: { id: req.params.id } }); res.json({ ok: true }); }));

router.get(
  '/payroll/loans',
  h(async (req, res) => {
    const u = me(req);
    if (!R.PAYROLL.includes(u.role)) return res.json(await prisma.loan.findMany({ where: { empId: meEmp(req) }, orderBy: { createdAt: 'desc' } }));
    const rows = await prisma.loan.findMany({ orderBy: { createdAt: 'desc' } });
    const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.empId) } }, select: { id: true, name: true, empCode: true } });
    res.json(rows.map((r) => ({ ...r, employee: emps.find((e) => e.id === r.empId) })));
  }),
);
router.post(
  '/payroll/loans',
  requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'PAYROLL_EXEC'),
  h(async (req, res) => {
    const b = z.object({ empId: z.string(), kind: z.enum(['LOAN', 'ADVANCE']).default('LOAN'), principal: z.number().positive(), emi: z.number().positive(), startPeriod: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.body);
    if (b.emi > b.principal) throw bad('EMI cannot exceed principal');
    const l = await prisma.loan.create({ data: { ...b, balance: b.principal } });
    await audit(me(req), 'CREATE', 'Loan', l.id, undefined, l);
    res.json(l);
  }),
);

// ---------------- reimbursements (approval chain -> payroll) ----------------
router.post(
  '/reimbursements',
  h(async (req, res) => {
    const empId = meEmp(req);
    const b = z.object({ category: z.string().min(2), amount: z.number().positive().max(1_000_000), description: z.string().min(3) }).parse(req.body);
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
    const rb = await prisma.reimbursement.create({ data: { ...b, empId } });
    const r = await createRequest({ type: 'REIMBURSEMENT', requesterId: empId, measure: b.amount, summary: `${emp.name}: ${b.category} claim ₹${b.amount}`, payload: { id: rb.id }, refId: rb.id });
    await prisma.reimbursement.update({ where: { id: rb.id }, data: { requestId: r.id } });
    res.json(rb);
  }),
);
registerHandler('REIMBURSEMENT', {
  async onApprove(req) { await prisma.reimbursement.update({ where: { id: JSON.parse(req.payload).id }, data: { status: 'APPROVED' } }); },
  async onReject(req) { await prisma.reimbursement.update({ where: { id: JSON.parse(req.payload).id }, data: { status: 'REJECTED' } }); },
});
router.get(
  '/reimbursements',
  h(async (req, res) => {
    const u = me(req);
    const all = req.query.scope === 'all' && R.HR_ANY.includes(u.role);
    const rows = await prisma.reimbursement.findMany({ where: all ? {} : { empId: meEmp(req) }, orderBy: { createdAt: 'desc' }, take: 200 });
    const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.empId) } }, select: { id: true, name: true } });
    res.json(rows.map((r) => ({ ...r, employee: emps.find((e) => e.id === r.empId)?.name })));
  }),
);

// ---------------- runs ----------------
router.get(
  '/payroll/salary-calculation',
  requireRoles(...SALARY_VIEW),
  h(async (req, res) => {
    const month = z.string().regex(/^\d{4}-\d{2}$/).parse(String(req.query.month || today().slice(0, 7)));
    const { from, to } = monthRange(month);
    const [emps, structs, cfg] = await Promise.all([
      prisma.employee.findMany({ where: { status: { not: 'EXITED' }, doj: { lte: to }, OR: [{ exitDate: null }, { exitDate: { gte: from } }] }, orderBy: { empCode: 'asc' } }),
      prisma.salaryStructure.findMany({ where: { effectiveFrom: { lte: to } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] }),
      settings(),
    ]);
    const statusMap = await monthStatusesBulk(emps.map((e) => e.id), month);
    const rows = emps.map((e) => {
      const days = statusMap.get(e.id) ?? [];
      const duty = days.filter((d) => !['NOT_JOINED', 'EXITED', 'HOLIDAY', 'WEEKLY_OFF'].includes(d.status));
      const paidLeave = duty.filter((d) => d.status === 'ON_LEAVE').length;
      const lwp = duty.filter((d) => d.status === 'LWP').length;
      const notMarked = duty.filter((d) => d.status === 'NOT_MARKED').length;
      const payable = duty.filter((d) => ['PRESENT', 'ON_LEAVE'].includes(d.status)).length;
      const st = structs.find((s) => s.empId === e.id);
      const monthlyGross = st ? breakup(st as any, cfg as any).gross : 0;
      const dailyRate = duty.length ? round(monthlyGross / duty.length) : 0;
      return { empId: e.id, empCode: e.empCode, name: e.name, department: e.departmentId, monthlyGross, dutyDays: duty.length, presentDays: duty.filter((d) => d.status === 'PRESENT').length, paidLeaveDays: paidLeave, lwpDays: lwp, notMarkedDays: notMarked, payableDays: payable, dailyRate, payableSalary: duty.length ? round(monthlyGross * payable / duty.length) : 0 };
    });
    res.json({ month, rows });
  }),
);
router.get(
  '/payroll/runs',
  requireRoles(...SALARY_VIEW),
  h(async (_q, res) => {
    const runs = await prisma.payrollRun.findMany({ orderBy: { period: 'desc' }, include: { payslips: { select: { net: true, gross: true } } } });
    res.json(runs.map((r) => ({ ...r, warnings: JSON.parse(r.warnings), headcount: r.payslips.length, totalNet: round(r.payslips.reduce((a, p) => a + p.net, 0)), totalGross: round(r.payslips.reduce((a, p) => a + p.gross, 0)), payslips: undefined })));
  }),
);
router.post(
  '/payroll/runs',
  requireRoles(...PAYROLL_WRITE),
  h(async (req, res) => {
    const period = z.string().regex(/^\d{4}-\d{2}$/).parse(req.body.period);
    if (await prisma.payrollRun.findUnique({ where: { period } })) throw bad('A payroll run already exists for this period');
    const run = await prisma.payrollRun.create({ data: { period, preparedBy: me(req).userId } });
    await audit(me(req), 'CREATE', 'PayrollRun', run.id, undefined, run);
    res.json(run);
  }),
);
router.get(
  '/payroll/runs/:id',
  requireRoles(...SALARY_VIEW),
  h(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id }, include: { payslips: { include: { employee: { select: { name: true, empCode: true } } } } } });
    if (!run) throw notFound();
    res.json({
      ...run,
      warnings: JSON.parse(run.warnings),
      payslips: run.payslips.map((p) => ({ ...p, earnings: JSON.parse(p.earnings), deductions: JSON.parse(p.deductions), employer: JSON.parse(p.employer) })),
    });
  }),
);

async function tdsYtd(empId: string, period: string) {
  const fy = fyOf(period);
  const rows = await prisma.payslip.findMany({ where: { empId, period: { gte: `${fy}-04`, lt: period } } });
  return rows.reduce((a, r) => a + r.tds, 0);
}
const remainingMonths = (period: string) => { const m = Number(period.slice(5)); return m >= 4 ? 16 - m : 4 - m; };

router.post(
  '/payroll/runs/:id/preview',
  requireRoles(...PAYROLL_WRITE),
  h(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id } });
    if (!run) throw notFound();
    if (!['DRAFT', 'PREVIEW'].includes(run.status)) throw bad(`Run is ${run.status}; cannot recompute`);
    const { period } = run;
    if (!(await isLocked(period + '-01'))) throw bad('Lock attendance for this month first (Attendance → Month closure)');
    const { from, to } = monthRange(period);
    const dim = daysInMonth(period);
    const cfg = (await settings()) as any;
    const emps = await prisma.employee.findMany({ where: { doj: { lte: to }, OR: [{ exitDate: null }, { exitDate: { gte: from } }] } });
    const statuses = await monthStatusesBulk(emps.map((e) => e.id), period);
    const structs = await prisma.salaryStructure.findMany({ where: { effectiveFrom: { lte: to } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
    const inputs = await prisma.payrollInput.findMany({ where: { period } });
    const loans = await prisma.loan.findMany({ where: { status: 'ACTIVE', startPeriod: { lte: period } } });
    const reimbs = await prisma.reimbursement.findMany({ where: { status: 'APPROVED' } });
    const prevPeriod = (() => { const [y, m] = period.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; })();
    const prev = await prisma.payslip.findMany({ where: { period: prevPeriod } });

    await prisma.payslip.deleteMany({ where: { runId: run.id } });
    const warnings: string[] = [];
    for (const e of emps) {
      const st = structs.find((s) => s.empId === e.id);
      if (!st) { warnings.push(`${e.empCode} ${e.name}: no salary structure — skipped`); continue; }
      const days = statuses.get(e.id) ?? [];
      const eligible = days.filter((d) => !['NOT_JOINED', 'EXITED'].includes(d.status)).length;
      const paid = days.reduce((a, d) => a + d.payable, 0);
      const myIn = inputs.filter((i) => i.empId === e.id);
      const myLoans = loans.filter((l) => l.empId === e.id);
      const emi = myLoans.reduce((a, l) => a + Math.min(l.emi, l.balance), 0);
      const rb = reimbs.filter((r) => r.empId === e.id).reduce((a, r) => a + r.amount, 0);
      const slip = computeSlip({
        st, paidDays: paid, daysInMonth: dim, eligibleDays: eligible, regime: e.taxRegime as any, ptState: e.ptState, employmentType: e.type,
        extraEarnings: myIn.filter((i) => i.kind === 'EARNING').map((i) => ({ name: i.name, amount: i.amount })),
        extraDeductions: myIn.filter((i) => i.kind === 'DEDUCTION').map((i) => ({ name: i.name, amount: i.amount })),
        reimbursement: rb, loanEmi: emi, tdsPaidYtd: await tdsYtd(e.id, period), remainingMonths: remainingMonths(period),
      }, cfg);
      if (!slip.componentsValid) warnings.push(`${e.empCode} ${e.name}: structure invalid (negative special allowance)`);
      if (slip.net < 0) warnings.push(`${e.empCode} ${e.name}: NEGATIVE net pay ₹${slip.net}`);
      if (!e.accountNo || !e.ifsc) warnings.push(`${e.empCode} ${e.name}: bank details missing`);
      const p = prev.find((x) => x.empId === e.id);
      if (p && p.net > 0 && Math.abs(slip.net - p.net) / p.net > 0.15) warnings.push(`${e.empCode} ${e.name}: net pay varies ${Math.round(((slip.net - p.net) / p.net) * 100)}% vs last month`);
      await prisma.payslip.create({
        data: { runId: run.id, empId: e.id, period, earnings: JSON.stringify(slip.earnings), deductions: JSON.stringify(slip.deductions), employer: JSON.stringify(slip.employer), gross: slip.gross, totalDed: slip.totalDed, net: slip.net, workingDays: eligible, paidDays: round(paid), lopDays: slip.lopDays, tds: slip.tds },
      });
    }
    const up = await prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'PREVIEW', warnings: JSON.stringify(warnings), preparedBy: me(req).userId } });
    await audit(me(req), 'PAYROLL_PREVIEW', 'PayrollRun', run.id, undefined, { employees: emps.length, warnings: warnings.length });
    res.json({ ...up, warnings });
  }),
);

const step = (from: string[], to: string, roles: string[], extra?: (run: any, u: ReturnType<typeof me>) => Promise<object | void>) =>
  [
    requireRoles(...roles),
    h(async (req, res) => {
      const u = me(req);
      const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id } });
      if (!run) throw notFound();
      if (!from.includes(run.status)) throw bad(`Run must be ${from.join('/')} (is ${run.status})`);
      const data = (await extra?.(run, u)) ?? {};
      const up = await prisma.payrollRun.update({ where: { id: run.id }, data: { status: to, ...data } });
      await audit(u, `PAYROLL_${to}`, 'PayrollRun', run.id, { status: run.status }, { status: to });
      res.json(up);
    }),
  ] as const;

router.post('/payroll/runs/:id/submit', ...step(['PREVIEW'], 'PENDING_APPROVAL', PAYROLL_WRITE, async (run) => {
  if (!(await prisma.payslip.count({ where: { runId: run.id } }))) throw bad('Run has no payslips');
  await notifyRole(['HR_HEAD'], `Payroll ${run.period} awaits your approval`, undefined, '/payroll');
}));
// maker–checker: preparer cannot approve (Spec 3.3)
router.post('/payroll/runs/:id/approve', ...step(['PENDING_APPROVAL'], 'APPROVED', ['HR_HEAD', 'SUPER_ADMIN'], async (run, u) => {
  if (run.preparedBy === u.userId) throw forbidden('Maker–checker: the person who prepared payroll cannot approve it');
  await notifyRole(['FINANCE'], `Payroll ${run.period} bank file awaits approval`, undefined, '/payroll');
  return { approvedBy: u.userId };
}));
router.post('/payroll/runs/:id/finance-approve', ...step(['APPROVED'], 'FINANCE_APPROVED', ['FINANCE', 'SUPER_ADMIN'], async (run, u) => {
  if (run.approvedBy === u.userId || run.preparedBy === u.userId) throw forbidden('Bank payout needs a second, different approver');
  return { financeBy: u.userId };
}));
router.post('/payroll/runs/:id/release', ...step(['FINANCE_APPROVED'], 'RELEASED', PAYROLL_WRITE, async (run) => {
  const slips = await prisma.payslip.findMany({ where: { runId: run.id } });
  for (const s of slips) {
    // loans amortise on release
    const loans = await prisma.loan.findMany({ where: { empId: s.empId, status: 'ACTIVE', startPeriod: { lte: run.period } } });
    for (const l of loans) {
      const bal = Math.max(0, round(l.balance - Math.min(l.emi, l.balance)));
      await prisma.loan.update({ where: { id: l.id }, data: { balance: bal, status: bal === 0 ? 'CLOSED' : 'ACTIVE' } });
    }
    await prisma.reimbursement.updateMany({ where: { empId: s.empId, status: 'APPROVED' }, data: { status: 'PAID', paidPeriod: run.period } });
    await notifyEmp(s.empId, `Payslip for ${run.period} released`, undefined, '/payslips');
  }
  return { releasedAt: new Date() };
}));

// ---------------- bank & statutory files ----------------
const csv = (rows: (string | number)[][]) => rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
router.get(
  '/payroll/runs/:id/bank-file',
  requireRoles(...R.PAYROLL),
  h(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id }, include: { payslips: { include: { employee: true } } } });
    if (!run) throw notFound();
    if (!['APPROVED', 'FINANCE_APPROVED', 'RELEASED'].includes(run.status)) throw bad('Bank file is available after HR Head approval');
    await audit(me(req), 'BANK_FILE_DOWNLOAD', 'PayrollRun', run.id);
    const rows: (string | number)[][] = [['Sr', 'Emp Code', 'Beneficiary', 'Account No', 'IFSC', 'Bank', 'Amount', 'Narration']];
    run.payslips.filter((p) => p.net > 0 && !p.held).forEach((p, i) => rows.push([i + 1, p.employee.empCode, p.employee.name, decrypt(p.employee.accountNo) ?? '', p.employee.ifsc ?? '', p.employee.bankName ?? '', p.net.toFixed(2), `Salary ${run.period}`]));
    res.type('text/csv').attachment(`bank-advice-${run.period}.csv`).send(csv(rows));
  }),
);
router.get(
  '/payroll/runs/:id/statutory',
  requireRoles(...R.PAYROLL),
  h(async (req, res) => {
    const kind = String(req.query.kind || 'pf');
    const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id }, include: { payslips: { include: { employee: true } } } });
    if (!run) throw notFound();
    const g = (js: string, n: string) => (JSON.parse(js) as { name: string; amount: number }[]).find((x) => x.name === n)?.amount ?? 0;
    let rows: (string | number)[][] = [];
    if (kind === 'pf') {
      rows = [['UAN', 'Name', 'Gross wages', 'EPF wages', 'EPF EE (12%)', 'EPS/ER share', 'LOP days']];
      run.payslips.forEach((p) => rows.push([p.employee.uan ?? '', p.employee.name, p.gross, Math.min(p.gross, 15000), g(p.deductions, 'Provident Fund'), g(p.employer, 'Employer PF'), p.lopDays]));
    } else if (kind === 'esi') {
      rows = [['ESI No', 'Name', 'Days', 'Wages', 'EE contribution', 'ER contribution']];
      run.payslips.filter((p) => g(p.deductions, 'ESI')).forEach((p) => rows.push([p.employee.esiNumber ?? '', p.employee.name, p.paidDays, p.gross, g(p.deductions, 'ESI'), g(p.employer, 'Employer ESI')]));
    } else if (kind === 'pt') {
      rows = [['Emp Code', 'Name', 'State', 'Gross', 'Professional Tax']];
      run.payslips.filter((p) => g(p.deductions, 'Professional Tax')).forEach((p) => rows.push([p.employee.empCode, p.employee.name, p.employee.ptState, p.gross, g(p.deductions, 'Professional Tax')]));
    } else {
      rows = [['Emp Code', 'Name', 'PAN', 'Regime', 'Gross', 'TDS']];
      run.payslips.forEach((p) => rows.push([p.employee.empCode, p.employee.name, mask(p.employee.pan) ?? '', p.employee.taxRegime, p.gross, p.tds]));
    }
    res.type('text/csv').attachment(`${kind}-${run.period}.csv`).send(csv(rows));
  }),
);

// ---------------- employee payslips ----------------
async function ytd(empId: string, period: string) {
  const fy = fyOf(period);
  const rows = await prisma.payslip.findMany({ where: { empId, period: { gte: `${fy}-04`, lte: period }, run: { status: 'RELEASED' } } });
  const sum = (key: 'earnings' | 'deductions') => {
    const m: Record<string, number> = {};
    rows.forEach((r) => (JSON.parse(r[key]) as { name: string; amount: number }[]).forEach((x) => (m[x.name] = round((m[x.name] ?? 0) + x.amount))));
    return m;
  };
  return { earnings: sum('earnings'), deductions: sum('deductions') };
}
async function ownSlip(empId: string, period: string) {
  const p = await prisma.payslip.findFirst({ where: { empId, period, run: { status: 'RELEASED' } }, include: { employee: { include: { department: true, designation: true } } } });
  if (!p) throw notFound('Payslip not available');
  return p;
}

function renderPayslipPdf(doc: PDFKit.PDFDocument, p: any, s: any, y: { earnings: Record<string, number>; deductions: Record<string, number> }) {
  const e = p.employee;
  const branch = pdfBranch(e.location, s.companyAddress);
  const earnings = JSON.parse(p.earnings) as { name: string; amount: number }[];
  const deductions = JSON.parse(p.deductions) as { name: string; amount: number }[];
  const employer = JSON.parse(p.employer) as { name: string; amount: number }[];
  const inrFmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (WATERMARK_PNG) {
    doc.save().rotate(-30, { origin: [300, 420] }).opacity(0.10).image(WATERMARK_PNG, 45, 235, { fit: [510, 340], align: 'center', valign: 'center' }).restore();
  }
  doc.roundedRect(40, 36, 515, 58, 6).fill('#1e2a4a');
  if (LOGO_PNG) doc.image(LOGO_PNG, 54, 47, { height: 36 });
  doc.fillColor('#ffffff').fontSize(14).font('Helvetica-Bold').text(PDF_COMPANY_NAME, LOGO_PNG ? 185 : 54, 46, { width: LOGO_PNG ? 355 : 486, align: LOGO_PNG ? 'right' : 'left' });
  doc.fontSize(8.5).font('Helvetica').fillColor('#cfd8ef').text(branch, LOGO_PNG ? 185 : 54, 66, { width: LOGO_PNG ? 355 : 486, align: LOGO_PNG ? 'right' : 'left' });
  doc.fontSize(13).fillColor('#111').font('Helvetica-Bold').text(`Payslip - ${p.period}`, 40, 108);
  doc.moveDown(0.5).font('Helvetica').fontSize(9).fillColor('#111');
  const info: [string, string][] = [
    ['Employee ID', e.empCode], ['Name', e.name], ['Designation', e.designation?.name ?? '-'], ['Department', e.department?.name ?? '-'],
    ['Date of Joining', e.doj], ['Location', e.location], ['PAN', mask(e.pan) ?? '-'], ['UAN', e.uan ?? '-'],
    ['Bank A/c', mask(e.accountNo) ?? '-'], ['Paid / LOP Days', `${p.paidDays} / ${p.lopDays}`],
  ];
  let y0 = doc.y;
  info.forEach(([k, v], i) => {
    const x = i % 2 === 0 ? 40 : 300;
    if (i % 2 === 0 && i) y0 += 14;
    doc.font('Helvetica-Bold').text(k + ':', x, y0, { continued: true, width: 250 }).font('Helvetica').text('  ' + v);
  });
  doc.y = y0 + 24;
  const tableTop = doc.y;
  doc.rect(40, tableTop, 515, 16).fill('#f0f2f5').fillColor('#111').font('Helvetica-Bold');
  doc.text('Earnings', 46, tableTop + 4).text('Amount (INR)', 190, tableTop + 4, { width: 80, align: 'right' }).text('YTD', 275, tableTop + 4, { width: 0 });
  doc.text('Deductions', 300, tableTop + 4).text('Amount (INR)', 475, tableTop + 4, { width: 75, align: 'right' });
  doc.font('Helvetica');
  const n = Math.max(earnings.length, deductions.length);
  for (let i = 0; i < n; i++) {
    const yy = tableTop + 22 + i * 14;
    if (earnings[i]) { doc.text(earnings[i].name, 46, yy, { width: 140 }).text(inrFmt(earnings[i].amount), 190, yy, { width: 80, align: 'right' }); }
    if (deductions[i]) { doc.text(deductions[i].name, 300, yy, { width: 170 }).text(inrFmt(deductions[i].amount), 475, yy, { width: 75, align: 'right' }); }
  }
  let yy = tableTop + 22 + n * 14 + 4;
  doc.moveTo(40, yy).lineTo(555, yy).stroke('#999');
  doc.font('Helvetica-Bold').text('Gross Earnings', 46, yy + 5).text(inrFmt(p.gross), 190, yy + 5, { width: 80, align: 'right' });
  doc.text('Total Deductions', 300, yy + 5).text(inrFmt(p.totalDed), 475, yy + 5, { width: 75, align: 'right' });
  yy += 28;
  doc.fontSize(12).text(`Net Pay: INR ${inrFmt(p.net)}`, 46, yy);
  doc.fontSize(9).font('Helvetica').text(rupeesInWords(p.net), 46, yy + 18);
  yy += 40;
  doc.font('Helvetica-Bold').text('Year-to-date (FY)', 46, yy);
  doc.font('Helvetica').text(`Earnings: INR ${inrFmt(Object.values(y.earnings).reduce((a, b) => a + b, 0))}    Deductions: INR ${inrFmt(Object.values(y.deductions).reduce((a, b) => a + b, 0))}`, 46, yy + 14);
  yy += 36;
  doc.font('Helvetica-Bold').text('Employer contributions (informational)', 46, yy);
  doc.font('Helvetica').text(employer.map((x) => `${x.name}: ${inrFmt(x.amount)}`).join('   |   '), 46, yy + 14, { width: 500 });
  const signatureY = 690;
  doc.moveTo(370, signatureY).lineTo(545, signatureY).stroke('#555');
  doc.fontSize(8).font('Helvetica-Bold').fillColor('#222').text('Authorised Signatory', 370, signatureY + 6, { width: 175, align: 'center' });
  doc.fontSize(8).font('Helvetica').fillColor('#666').text(`${PDF_COMPANY_NAME} — ${branch}`, 370, signatureY + 19, { width: 175, align: 'center' });
  const code = crypto.createHash('sha256').update(`${p.id}|${p.net}|${p.period}`).digest('hex').slice(0, 16).toUpperCase();
  doc.fontSize(8).fillColor('#666').text(`Confidential - for the named employee only.   Verification code: ${code}`, 40, 770, { width: 515 });
}

async function sendPayslipPdf(res: import('express').Response, p: any, st: any, y: { earnings: Record<string, number>; deductions: Record<string, number> }) {
  const e = p.employee;
  const pw = st.payslipPasswordProtect && e.dob ? e.dob.split('-').reverse().join('') : undefined; // DDMMYYYY
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    ...(pw ? { userPassword: pw, ownerPassword: crypto.randomUUID(), permissions: { printing: 'highResolution', copying: false, modifying: false } } : {}),
  });
  const buf = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderPayslipPdf(doc, p, st, y);
    doc.end();
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="payslip-${p.period}-${e.empCode}.pdf"`);
  res.send(buf);
}

router.get(
  '/me/payslips',
  h(async (req, res) => {
    const rows = await prisma.payslip.findMany({ where: { empId: meEmp(req), run: { status: 'RELEASED' } }, orderBy: { period: 'desc' } });
    res.json(rows.map((p) => ({ id: p.id, period: p.period, gross: p.gross, totalDed: p.totalDed, net: p.net, paidDays: p.paidDays, lopDays: p.lopDays })));
  }),
);
router.get(
  '/me/payslips/:period',
  h(async (req, res) => {
    const empId = meEmp(req);
    const p = await ownSlip(empId, req.params.period);
    res.json({ ...p, earnings: JSON.parse(p.earnings), deductions: JSON.parse(p.deductions), employer: JSON.parse(p.employer), employee: undefined, ytd: await ytd(empId, p.period) });
  }),
);
router.get(
  '/me/payslips/:period/pdf',
  h(async (req, res) => {
    const u = me(req);
    const empId = meEmp(req);
    const p = await ownSlip(empId, req.params.period);
    const st = (await settings()) as any;
    const y = await ytd(empId, p.period);
    await audit(u, 'PAYSLIP_DOWNLOAD', 'Payslip', p.id, undefined, undefined, req.ip);
    await sendPayslipPdf(res, p, st, y);
  }),
);

router.get(
  '/payroll/payslips/:id/pdf',
  requireRoles(...R.PAYROLL),
  h(async (req, res) => {
    const p = await prisma.payslip.findUnique({ where: { id: req.params.id }, include: { employee: { include: { department: true, designation: true } }, run: true } });
    if (!p) throw notFound('Payslip not found');
    const st = (await settings()) as any;
    const y = await ytd(p.empId, p.period);
    await audit(me(req), 'PAYSLIP_DOWNLOAD', 'Payslip', p.id, undefined, undefined, req.ip);
    await sendPayslipPdf(res, p, st, y);
  }),
);
router.get(
  '/me/tax-summary',
  h(async (req, res) => {
    const fy = Number(req.query.fy || fyOf(today().slice(0, 7)));
    const empId = meEmp(req);
    const rows = await prisma.payslip.findMany({ where: { empId, period: { gte: `${fy}-04`, lte: `${fy + 1}-03` }, run: { status: 'RELEASED' } }, orderBy: { period: 'asc' } });
    res.json({ fy: `${fy}-${fy + 1}`, months: rows.length, grossPaid: round(rows.reduce((a, r) => a + r.gross, 0)), tdsDeducted: round(rows.reduce((a, r) => a + r.tds, 0)), note: 'Form 16 Part A/B generation requires TRACES integration (not enabled in this build).', rows: rows.map((r) => ({ period: r.period, gross: r.gross, tds: r.tds, net: r.net })) });
  }),
);
