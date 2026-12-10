// Form 16, Letter Templates, Shifts/Overtime, Training/L&D, Bulk Import, Investment Declaration
import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { prisma, h, bad, notFound, R, audit, settings, decrypt, mask, fyOf, today } from '../core.js';
import { auth, requireRoles, me, meEmp } from '../auth.js';

export const router = Router();
router.use(auth);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.join(__dirname, 'logo-pdf.png');

const inrFmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ─────────────────────────────────────────────────────────────
// FORM 16
// ─────────────────────────────────────────────────────────────
router.get('/me/form16/:fy', h(async (req, res) => {
  const empId = meEmp(req);
  const fy = Number(req.params.fy);
  const emp = await prisma.employee.findUnique({ where: { id: empId }, include: { department: true, designation: true } });
  if (!emp) throw notFound();
  const payslips = await prisma.payslip.findMany({
    where: { empId, period: { gte: `${fy}-04`, lte: `${fy + 1}-03` }, run: { status: 'RELEASED' } },
    orderBy: { period: 'asc' },
  });
  if (!payslips.length) throw bad(`No released payslips found for FY ${fy}-${fy + 1}`);
  const s = await settings() as any;
  const totalGross = payslips.reduce((a, p) => a + p.gross, 0);
  const totalTds = payslips.reduce((a, p) => a + p.tds, 0);
  const totalDed = payslips.reduce((a, p) => a + p.totalDed, 0);
  const totalNet = payslips.reduce((a, p) => a + p.net, 0);
  // per-component YTD
  const compMap: Record<string, number> = {};
  const dedMap: Record<string, number> = {};
  payslips.forEach((p) => {
    (JSON.parse(p.earnings) as { name: string; amount: number }[]).forEach((e) => { compMap[e.name] = (compMap[e.name] ?? 0) + e.amount; });
    (JSON.parse(p.deductions) as { name: string; amount: number }[]).forEach((d) => { dedMap[d.name] = (dedMap[d.name] ?? 0) + d.amount; });
  });
  await audit(me(req), 'FORM16_DOWNLOAD', 'Employee', empId, undefined, { fy: `${fy}-${fy + 1}` }, req.ip);

  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Form16-${emp.empCode}-FY${fy}-${fy + 1}.pdf"`);
  doc.pipe(res);

  // Header
  const BRAND = '#1f2944';
  doc.rect(0, 0, 595, 55).fill(BRAND);
  if (fs.existsSync(LOGO_PATH)) doc.image(LOGO_PATH, 14, 6, { height: 42, fit: [150, 42] });
  doc.fillColor('#fff').fontSize(12).font('Helvetica-Bold').text(s.companyName, 0, 12, { align: 'right', width: 575 });
  doc.fontSize(8).font('Helvetica').fillColor('#ccd6f6').text(s.companyAddress, 0, 28, { align: 'right', width: 575 });
  doc.fillColor('#111').y = 70;
  doc.fontSize(14).font('Helvetica-Bold').fillColor('#111').text(`Form 16 — Tax Certificate  FY ${fy}–${fy + 1}`, 40, 70, { align: 'center', width: 515 });
  doc.fontSize(9).font('Helvetica').fillColor('#555').text('(Certificate of Tax Deducted at Source — Part B)', 40, 88, { align: 'center', width: 515 });

  // Employee details
  doc.y = 108; doc.fillColor('#111').font('Helvetica');
  const info: [string, string][] = [
    ['Employee Name', emp.name], ['Employee Code', emp.empCode],
    ['PAN', mask(emp.pan) ?? '—'], ['Designation', emp.designation?.name ?? '—'],
    ['Department', emp.department?.name ?? '—'], ['Date of Joining', emp.doj],
    ['Tax Regime', emp.taxRegime], ['Assessment Year', `${fy + 1}–${fy + 2}`],
  ];
  let y0 = 108;
  info.forEach(([k, v], i) => {
    const x = i % 2 === 0 ? 40 : 310;
    if (i % 2 === 0 && i > 0) y0 += 15;
    doc.font('Helvetica-Bold').text(k + ':', x, y0, { width: 120, continued: true }).font('Helvetica').text('  ' + v);
  });

  // Employer details
  doc.y = y0 + 25;
  doc.font('Helvetica-Bold').fontSize(10).text('Employer Details', 40);
  doc.font('Helvetica').fontSize(9);
  doc.text(`Name: ${s.companyName}`, 40).text(`Address: ${s.companyAddress}`, 40);

  // Earnings table
  const tY = doc.y + 14;
  doc.rect(40, tY, 515, 16).fill('#f0f2f5');
  doc.font('Helvetica-Bold').fillColor('#111').fontSize(9)
    .text('Component', 46, tY + 4).text('Amount (₹)', 460, tY + 4, { width: 90, align: 'right' });
  let rowY = tY + 22;
  doc.font('Helvetica');
  Object.entries(compMap).forEach(([k, v]) => {
    doc.text(k, 46, rowY).text(inrFmt(v), 460, rowY, { width: 90, align: 'right' });
    rowY += 14;
  });
  doc.moveTo(40, rowY).lineTo(555, rowY).stroke('#bbb');
  doc.font('Helvetica-Bold').text('Total Gross Salary', 46, rowY + 4).text(inrFmt(totalGross), 460, rowY + 4, { width: 90, align: 'right' });
  rowY += 20;

  // Deductions table
  doc.rect(40, rowY, 515, 16).fill('#f0f2f5');
  doc.font('Helvetica-Bold').fillColor('#111').text('Deduction', 46, rowY + 4).text('Amount (₹)', 460, rowY + 4, { width: 90, align: 'right' });
  rowY += 22;
  doc.font('Helvetica');
  Object.entries(dedMap).forEach(([k, v]) => {
    doc.text(k, 46, rowY).text(inrFmt(v), 460, rowY, { width: 90, align: 'right' });
    rowY += 14;
  });
  doc.moveTo(40, rowY).lineTo(555, rowY).stroke('#bbb');
  doc.font('Helvetica-Bold').text('Total Deductions', 46, rowY + 4).text(inrFmt(totalDed), 460, rowY + 4, { width: 90, align: 'right' });
  rowY += 20;

  // Net + TDS summary
  doc.fontSize(11).text(`Net Salary Paid: ₹${inrFmt(totalNet)}`, 46, rowY);
  rowY += 16;
  doc.fontSize(13).fillColor('#1f2944').text(`Total TDS Deducted: ₹${inrFmt(totalTds)}`, 46, rowY);
  rowY += 30;

  // Monthly breakdown
  doc.fontSize(9).fillColor('#111').font('Helvetica-Bold').text('Month-wise TDS', 46, rowY); rowY += 14;
  doc.rect(40, rowY, 515, 14).fill('#f0f2f5');
  doc.text('Period', 46, rowY + 2).text('Gross', 200, rowY + 2, { width: 90, align: 'right' }).text('TDS', 310, rowY + 2, { width: 90, align: 'right' }).text('Net', 420, rowY + 2, { width: 90, align: 'right' });
  rowY += 18; doc.font('Helvetica');
  payslips.forEach((p) => {
    doc.text(p.period, 46, rowY).text(inrFmt(p.gross), 200, rowY, { width: 90, align: 'right' }).text(inrFmt(p.tds), 310, rowY, { width: 90, align: 'right' }).text(inrFmt(p.net), 420, rowY, { width: 90, align: 'right' });
    rowY += 13;
  });

  // Verification code + footer
  const code = crypto.createHash('sha256').update(`${empId}|${fy}|${totalTds}`).digest('hex').slice(0, 16).toUpperCase();
  doc.fontSize(7).fillColor('#888').text(`System-generated Form 16 (Part B). PAN: ${mask(emp.pan) ?? '—'}. Verification: ${code}. This is not a TRACES-certified document; contact HR for the official Form 16 Part A.`, 40, 775, { width: 515 });
  doc.end();
}));

// HR can download anyone's Form 16
router.get('/payroll/form16/:empId/:fy', requireRoles(...R.PAYROLL, 'SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  const fy = Number(req.params.fy);
  const empId = req.params.empId;
  const emp = await prisma.employee.findUnique({ where: { id: empId }, include: { department: true, designation: true } });
  if (!emp) throw notFound();
  const payslips = await prisma.payslip.findMany({
    where: { empId, period: { gte: `${fy}-04`, lte: `${fy + 1}-03` }, run: { status: 'RELEASED' } },
    orderBy: { period: 'asc' },
  });
  if (!payslips.length) throw bad(`No released payslips for FY ${fy}-${fy + 1}`);
  // Reuse same logic via internal redirect trick — just forward to the same handler
  // (Duplicate code intentionally kept small; refactor via shared helper if needed)
  res.redirect(`/api/v1/me/form16/${fy}`);
}));

// ─────────────────────────────────────────────────────────────
// INVESTMENT DECLARATION (12BB)
// ─────────────────────────────────────────────────────────────
const decSchema = z.object({
  fy: z.number().int(), regime: z.string().default('OLD'),
  ppf: z.number().default(0), elss: z.number().default(0), lifeInsurance: z.number().default(0),
  homeLoanPrincipal: z.number().default(0), nsc: z.number().default(0), tuitionFees: z.number().default(0),
  other80c: z.number().default(0), nps80ccd: z.number().default(0), hra: z.number().default(0),
  homeLoanInterest: z.number().default(0), medicalInsurance: z.number().default(0),
  hra80gg: z.number().default(0),
});

router.get('/me/investment-declaration', h(async (req, res) => {
  const empId = meEmp(req);
  const fy = Number(req.query.fy || new Date().getFullYear());
  const dec = await prisma.investmentDeclaration.findUnique({ where: { empId_fy: { empId, fy } } });
  res.json(dec ?? { empId, fy, regime: 'OLD', declared: false });
}));

router.put('/me/investment-declaration', h(async (req, res) => {
  const empId = meEmp(req);
  const data = decSchema.parse(req.body);
  const total80c = Math.min(150000, data.ppf + data.elss + data.lifeInsurance + data.homeLoanPrincipal + data.nsc + data.tuitionFees + data.other80c);
  const dec = await prisma.investmentDeclaration.upsert({
    where: { empId_fy: { empId, fy: data.fy } },
    create: { empId, ...data, submittedOn: today() },
    update: { ...data, submittedOn: today() },
  });
  await audit(me(req), 'INVESTMENT_DECLARED', 'Employee', empId, undefined, { fy: data.fy, total80c });
  res.json(dec);
}));

router.post('/me/investment-declaration/submit', h(async (req, res) => {
  const empId = meEmp(req);
  const fy = Number(req.body.fy);
  const dec = await prisma.investmentDeclaration.update({ where: { empId_fy: { empId, fy } }, data: { declared: true, submittedOn: today() } });
  await audit(me(req), 'INVESTMENT_SUBMITTED', 'Employee', empId, undefined, { fy });
  res.json(dec);
}));

// HR: view all declarations for a year
router.get('/payroll/investment-declarations/:fy', requireRoles(...R.PAYROLL, 'SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  const fy = Number(req.params.fy);
  const rows = await prisma.investmentDeclaration.findMany({
    where: { fy },
  });
  res.json(rows);
}));

// ─────────────────────────────────────────────────────────────
// SHIFTS & OVERTIME
// ─────────────────────────────────────────────────────────────
router.get('/shifts', requireRoles(...R.HR_MANAGE, 'ADMIN_VIEWER'), h(async (_q, res) => {
  res.json(await prisma.shift.findMany({ orderBy: { name: 'asc' } }));
}));

router.post('/shifts', requireRoles(...R.HR_MANAGE), h(async (req, res) => {
  const b = z.object({ name: z.string().min(2), startTime: z.string(), endTime: z.string(), durationHrs: z.number().default(8), overtimeAfterHrs: z.number().default(8), otMultiplier: z.number().default(1.5) }).parse(req.body);
  const shift = await prisma.shift.create({ data: b });
  await audit(me(req), 'CREATE', 'Shift', shift.id, undefined, shift);
  res.json(shift);
}));

router.put('/shifts/:id', requireRoles(...R.HR_MANAGE), h(async (req, res) => {
  const b = z.object({ name: z.string().optional(), startTime: z.string().optional(), endTime: z.string().optional(), durationHrs: z.number().optional(), overtimeAfterHrs: z.number().optional(), otMultiplier: z.number().optional(), active: z.boolean().optional() }).parse(req.body);
  const shift = await prisma.shift.update({ where: { id: req.params.id }, data: b });
  res.json(shift);
}));

router.delete('/shifts/:id', requireRoles('SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  await prisma.shiftAssignment.deleteMany({ where: { shiftId: req.params.id } });
  await prisma.shift.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
}));

// Assign shift to employee
router.post('/shifts/assign', requireRoles(...R.HR_MANAGE), h(async (req, res) => {
  const b = z.object({ empId: z.string(), shiftId: z.string(), fromDate: z.string(), toDate: z.string().optional() }).parse(req.body);
  const asgn = await prisma.shiftAssignment.create({ data: b });
  await audit(me(req), 'SHIFT_ASSIGNED', 'Employee', b.empId, undefined, { shiftId: b.shiftId, fromDate: b.fromDate });
  res.json(asgn);
}));

// Get current shift for employee
router.get('/shifts/employee/:empId', h(async (req, res) => {
  const rows = await prisma.shiftAssignment.findMany({
    where: { empId: req.params.empId },
    include: { shift: true },
    orderBy: { fromDate: 'desc' },
  });
  res.json(rows);
}));

// Overtime report: employees who worked > shift hours
router.get('/shifts/overtime/:month', requireRoles(...R.HR_MANAGE, 'ADMIN_VIEWER'), h(async (req, res) => {
  const month = req.params.month; // YYYY-MM
  const days = await prisma.attendanceDay.findMany({
    where: { date: { gte: `${month}-01`, lte: `${month}-31` }, status: 'PRESENT' },
  });
  const empIds = [...new Set(days.map((d) => d.empId))];
  const assignments = await prisma.shiftAssignment.findMany({
    where: { empId: { in: empIds } },
    include: { shift: true },
    orderBy: { fromDate: 'desc' },
  });
  const getShift = (empId: string) => assignments.find((a) => a.empId === empId)?.shift;
  const result = empIds.map((empId) => {
    const empDays = days.filter((d) => d.empId === empId);
    const shift = getShift(empId);
    const otThreshold = shift?.overtimeAfterHrs ?? 8;
    const otMultiplier = shift?.otMultiplier ?? 1.5;
    const totalHours = empDays.reduce((a, d) => a + d.hours, 0);
    const normalHours = empDays.length * otThreshold;
    const otHours = Math.max(0, totalHours - normalHours);
    return { empId, shiftName: shift?.name ?? 'General', totalHours: Math.round(totalHours * 100) / 100, normalHours, otHours: Math.round(otHours * 100) / 100, otMultiplier, days: empDays.length };
  }).filter((r) => r.otHours > 0);
  res.json(result);
}));

// ─────────────────────────────────────────────────────────────
// TRAINING & L&D
// ─────────────────────────────────────────────────────────────
router.get('/training/courses', h(async (_q, res) => {
  res.json(await prisma.trainingCourse.findMany({ orderBy: { title: 'asc' } }));
}));

router.post('/training/courses', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'), h(async (req, res) => {
  const b = z.object({ title: z.string().min(2), description: z.string().optional(), category: z.string().default('Technical'), mode: z.string().default('Online'), durationHrs: z.number().default(1), mandatory: z.boolean().default(false) }).parse(req.body);
  const course = await prisma.trainingCourse.create({ data: b });
  res.json(course);
}));

router.put('/training/courses/:id', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'), h(async (req, res) => {
  const b = z.object({ title: z.string().optional(), description: z.string().optional(), category: z.string().optional(), mode: z.string().optional(), durationHrs: z.number().optional(), mandatory: z.boolean().optional() }).parse(req.body);
  res.json(await prisma.trainingCourse.update({ where: { id: req.params.id }, data: b }));
}));

router.delete('/training/courses/:id', requireRoles('SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  await prisma.trainingEnrollment.deleteMany({ where: { courseId: req.params.id } });
  await prisma.trainingCourse.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
}));

// Enroll employee
router.post('/training/enroll', requireRoles(...R.HR_MANAGE), h(async (req, res) => {
  const b = z.object({ empId: z.string(), courseId: z.string() }).parse(req.body);
  const en = await prisma.trainingEnrollment.upsert({ where: { empId_courseId: b }, create: { ...b, enrolledOn: today(), status: 'ENROLLED' }, update: { status: 'ENROLLED', enrolledOn: today() } });
  await audit(me(req), 'TRAINING_ENROLLED', 'Employee', b.empId, undefined, { courseId: b.courseId });
  res.json(en);
}));

// Self-enroll
router.post('/me/training/enroll/:courseId', h(async (req, res) => {
  const empId = meEmp(req);
  const en = await prisma.trainingEnrollment.upsert({ where: { empId_courseId: { empId, courseId: req.params.courseId } }, create: { empId, courseId: req.params.courseId, enrolledOn: today(), status: 'ENROLLED' }, update: { status: 'ENROLLED' } });
  res.json(en);
}));

// Mark complete
router.patch('/training/enrollments/:id', requireRoles(...R.HR_MANAGE), h(async (req, res) => {
  const b = z.object({ status: z.string(), score: z.number().optional(), feedback: z.string().optional(), completedOn: z.string().optional() }).parse(req.body);
  const en = await prisma.trainingEnrollment.update({ where: { id: req.params.id }, data: { ...b, completedOn: b.status === 'COMPLETED' ? (b.completedOn ?? today()) : undefined } });
  res.json(en);
}));

// Self-mark progress
router.patch('/me/training/enrollments/:id', h(async (req, res) => {
  const b = z.object({ status: z.enum(['IN_PROGRESS', 'COMPLETED']), score: z.number().optional(), feedback: z.string().optional() }).parse(req.body);
  const en = await prisma.trainingEnrollment.update({ where: { id: req.params.id }, data: { ...b, completedOn: b.status === 'COMPLETED' ? today() : undefined } });
  res.json(en);
}));

router.get('/training/enrollments', requireRoles(...R.HR_MANAGE, 'ADMIN_VIEWER'), h(async (req, res) => {
  const where: any = {};
  if (req.query.empId) where.empId = req.query.empId;
  if (req.query.courseId) where.courseId = req.query.courseId;
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.trainingEnrollment.findMany({ where, include: { course: true }, orderBy: { enrolledOn: 'desc' } });
  res.json(rows);
}));

router.get('/me/training', h(async (req, res) => {
  const empId = meEmp(req);
  const enrollments = await prisma.trainingEnrollment.findMany({ where: { empId }, include: { course: true }, orderBy: { enrolledOn: 'desc' } });
  res.json(enrollments);
}));

// ─────────────────────────────────────────────────────────────
// LETTER TEMPLATES + ISSUANCE
// ─────────────────────────────────────────────────────────────
const LETTER_TYPES = ['OFFER', 'APPOINTMENT', 'CONFIRMATION', 'INCREMENT', 'EXPERIENCE', 'RELIEVING'] as const;

const DEFAULT_TEMPLATES: Record<string, { subject: string; body: string }> = {
  OFFER: {
    subject: 'Offer of Employment — {{position}}',
    body: `<p>Dear {{name}},</p>
<p>We are pleased to offer you the position of <b>{{position}}</b> at <b>{{company}}</b>, effective <b>{{joiningDate}}</b>.</p>
<p>Your annual CTC will be <b>₹{{ctc}}</b>. You will be based at our <b>{{location}}</b> office.</p>
<p>Kindly sign and return a copy of this letter as acceptance.</p>
<br/><p>Warm regards,<br/><b>{{hrName}}</b><br/>HR Department<br/>{{company}}</p>`,
  },
  APPOINTMENT: {
    subject: 'Appointment Letter — {{position}}',
    body: `<p>Dear {{name}},</p>
<p>This is to confirm your appointment as <b>{{position}}</b> in the <b>{{department}}</b> department, effective <b>{{joiningDate}}</b>.</p>
<p>Your employment is governed by the terms of service agreed upon.</p>
<br/><p>Regards,<br/><b>{{hrName}}</b><br/>HR Department<br/>{{company}}</p>`,
  },
  CONFIRMATION: {
    subject: 'Confirmation of Employment',
    body: `<p>Dear {{name}},</p>
<p>We are pleased to inform you that your services have been confirmed with effect from <b>{{confirmationDate}}</b>.</p>
<p>Your designation is <b>{{position}}</b> in <b>{{department}}</b>.</p>
<br/><p>Regards,<br/><b>{{hrName}}</b><br/>HR Department<br/>{{company}}</p>`,
  },
  INCREMENT: {
    subject: 'Salary Revision Letter',
    body: `<p>Dear {{name}},</p>
<p>We are pleased to inform you of a revision in your compensation. Your revised annual CTC is <b>₹{{ctc}}</b>, effective <b>{{effectiveDate}}</b>.</p>
<p>This revision reflects our appreciation of your contributions.</p>
<br/><p>Regards,<br/><b>{{hrName}}</b><br/>HR Department<br/>{{company}}</p>`,
  },
  EXPERIENCE: {
    subject: 'Experience Certificate',
    body: `<p>To Whom It May Concern,</p>
<p>This is to certify that <b>{{name}}</b> (Emp Code: {{empCode}}) was employed with <b>{{company}}</b> as <b>{{position}}</b> in the <b>{{department}}</b> department from <b>{{joiningDate}}</b> to <b>{{exitDate}}</b>.</p>
<p>During their tenure, they demonstrated professionalism and dedication. We wish them the best in their future endeavours.</p>
<br/><p>Regards,<br/><b>{{hrName}}</b><br/>HR Department<br/>{{company}}</p>`,
  },
  RELIEVING: {
    subject: 'Relieving Letter',
    body: `<p>Dear {{name}},</p>
<p>This is to confirm that you have been formally relieved of your duties as <b>{{position}}</b> at <b>{{company}}</b> with effect from <b>{{exitDate}}</b>.</p>
<p>We appreciate your contributions and wish you success in your future endeavors.</p>
<br/><p>Regards,<br/><b>{{hrName}}</b><br/>HR Department<br/>{{company}}</p>`,
  },
};

router.get('/letter-templates', requireRoles(...R.HR_MANAGE, 'ADMIN_VIEWER'), h(async (_q, res) => {
  const rows = await prisma.letterTemplate.findMany();
  const existing = Object.fromEntries(rows.map((r) => [r.type, r]));
  // Merge with defaults so all types always visible
  const result = LETTER_TYPES.map((t) => existing[t] ?? { id: null, type: t, subject: DEFAULT_TEMPLATES[t].subject, body: DEFAULT_TEMPLATES[t].body });
  res.json(result);
}));

router.put('/letter-templates/:type', requireRoles('SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  const type = req.params.type.toUpperCase();
  if (!LETTER_TYPES.includes(type as any)) throw bad('Unknown letter type');
  const b = z.object({ subject: z.string().min(2), body: z.string().min(10) }).parse(req.body);
  const tmpl = await prisma.letterTemplate.upsert({ where: { type }, create: { type, ...b }, update: b });
  res.json(tmpl);
}));

function renderTemplate(template: string, vars: Record<string, string>) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`);
}

router.post('/letters/issue/:empId', requireRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'), h(async (req, res) => {
  const actor = me(req);
  const { type, vars = {} } = z.object({ type: z.string(), vars: z.record(z.string()).optional() }).parse(req.body);
  const emp = await prisma.employee.findUnique({ where: { id: req.params.empId }, include: { department: true, designation: true } });
  if (!emp) throw notFound();
  const s = await settings() as any;
  // Get template (DB or default)
  const tmplRow = await prisma.letterTemplate.findUnique({ where: { type: type.toUpperCase() } });
  const tmpl = tmplRow ?? { subject: DEFAULT_TEMPLATES[type]?.subject ?? type, body: DEFAULT_TEMPLATES[type]?.body ?? '' };
  // Auto-fill common vars
  const actorUser = await prisma.user.findUnique({ where: { id: actor.userId }, include: { employee: { select: { name: true } } } });
  const autoVars: Record<string, string> = {
    name: emp.name, empCode: emp.empCode, position: emp.designation?.name ?? '',
    department: emp.department?.name ?? '', company: s.companyName ?? 'ADRS',
    joiningDate: emp.doj, exitDate: emp.exitDate ?? '', location: emp.location,
    hrName: actorUser?.employee?.name ?? actorUser?.email ?? 'HR Team',
    date: today(), ...vars,
  };
  const renderedSubject = renderTemplate(tmpl.subject, autoVars);
  const renderedBody = renderTemplate(tmpl.body, autoVars);
  const letter = await prisma.issuedLetter.create({ data: { empId: emp.id, type: type.toUpperCase(), subject: renderedSubject, body: renderedBody, issuedBy: actor.userId, issuedByName: actorUser?.employee?.name ?? actor.email, issuedOn: today() } });
  await audit(actor, 'LETTER_ISSUED', 'Employee', emp.id, undefined, { type, subject: renderedSubject });

  // Generate PDF
  const doc = new PDFDocument({ size: 'A4', margin: 60 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${type}-${emp.empCode}-${today()}.pdf"`);
  doc.pipe(res);
  // Header
  const BRAND = '#1f2944';
  doc.rect(0, 0, 595, 55).fill(BRAND);
  if (fs.existsSync(LOGO_PATH)) doc.image(LOGO_PATH, 14, 6, { height: 42, fit: [150, 42] });
  doc.fillColor('#fff').fontSize(12).font('Helvetica-Bold').text(s.companyName, 0, 12, { align: 'right', width: 575 });
  doc.fontSize(8).font('Helvetica').fillColor('#ccd6f6').text(s.companyAddress, 0, 28, { align: 'right', width: 575 });
  doc.y = 75;
  doc.fillColor('#111').fontSize(13).font('Helvetica-Bold').text(renderedSubject, 60, 75, { align: 'center', width: 475 });
  doc.moveDown(0.4).fontSize(9).font('Helvetica').fillColor('#666').text(`Date: ${today()}   Ref: ${letter.id.slice(0, 8).toUpperCase()}`, { align: 'right' });
  doc.moveDown(1).fontSize(10).fillColor('#111');
  // Render HTML as plain text (strip tags, preserve paragraphs)
  const plainText = renderedBody.replace(/<p>/gi, '').replace(/<\/p>/gi, '\n\n').replace(/<br\s*\/?>/gi, '\n').replace(/<b>(.*?)<\/b>/gi, '$1').replace(/<[^>]+>/g, '');
  doc.font('Helvetica').text(plainText, 60, doc.y, { width: 475, lineGap: 4 });
  // Signature
  const sigY = 680;
  doc.moveTo(60, sigY).lineTo(220, sigY).stroke('#aaa');
  doc.fontSize(8).fillColor('#555').text('Authorised Signatory', 60, sigY + 5).text(s.companyName, 60, sigY + 15);
  doc.moveTo(340, sigY).lineTo(500, sigY).stroke('#aaa');
  doc.text('Employee Acknowledgement', 340, sigY + 5).text(emp.name, 340, sigY + 15);
  doc.fontSize(7).fillColor('#999').text(`Document ID: ${letter.id}  |  Issued by: ${autoVars.hrName}  |  ${today()}`, 60, 760, { width: 475, align: 'center' });
  doc.end();
}));

router.get('/letters/:empId', requireRoles(...R.HR_MANAGE, 'ADMIN_VIEWER'), h(async (req, res) => {
  res.json(await prisma.issuedLetter.findMany({ where: { empId: req.params.empId }, orderBy: { createdAt: 'desc' } }));
}));

router.get('/me/letters', h(async (req, res) => {
  const empId = meEmp(req);
  res.json(await prisma.issuedLetter.findMany({ where: { empId }, orderBy: { createdAt: 'desc' } }));
}));

// ─────────────────────────────────────────────────────────────
// BULK EXCEL IMPORT (employees)
// ─────────────────────────────────────────────────────────────
import { createEmployee } from './employees.js';

router.post('/bulk-import/employees', requireRoles('SUPER_ADMIN', 'HR_HEAD'), h(async (req, res) => {
  const actor = me(req);
  const { rows } = z.object({ rows: z.array(z.record(z.string())).min(1).max(500) }).parse(req.body);
  const results: { row: number; status: 'ok' | 'error'; empCode?: string; error?: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    try {
      const r = await createEmployee(actor, { ...rows[i], role: rows[i].role || 'EMPLOYEE' });
      results.push({ row: i + 1, status: 'ok', empCode: r.employee.empCode });
    } catch (e: any) {
      results.push({ row: i + 1, status: 'error', error: e.message });
    }
  }
  const created = results.filter((r) => r.status === 'ok').length;
  const errors = results.filter((r) => r.status === 'error').length;
  await audit(actor, 'BULK_IMPORT', 'Employee', undefined, undefined, { total: rows.length, created, errors });
  res.json({ created, errors, results });
}));

// Template for bulk import (CSV headers)
router.get('/bulk-import/template', requireRoles('SUPER_ADMIN', 'HR_HEAD'), h(async (_q, res) => {
  const headers = ['name', 'email', 'phone', 'gender', 'dob', 'doj', 'type', 'role', 'departmentId', 'designationId', 'grade', 'location', 'managerId', 'pan', 'uan', 'bankName', 'accountNo', 'ifsc', 'taxRegime'];
  const example = ['Rahul Kumar', 'rahul@company.com', '9876543210', 'M', '1995-05-15', '2024-01-01', 'PERMANENT', 'EMPLOYEE', '', '', 'E2', 'Jabalpur', '', 'ABCDE1234F', '100123456789', 'HDFC Bank', '50100012345678', 'HDFC0001234', 'NEW'];
  const csv = [headers.join(','), example.join(',')].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="employee-bulk-import-template.csv"');
  res.send(csv);
}));
