// Reports & analytics (Spec §13). Each report returns {title, columns, rows}; ?format=csv exports.
import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { prisma, h, forbidden, notFound, R, audit, today, addDays, monthRange, diffDays, settings } from '../core.js';
import { auth, me, requireRoles } from '../auth.js';
import { monthStatusesBulk } from './attendance.js';
import { round } from '../payrollCalc.js';

export const router = Router();
router.use(auth);

type Rep = { title: string; roles: string[]; run: (q: Record<string, string>) => Promise<{ columns: string[]; rows: (string | number | null)[][] }> };
const SAL = [...R.PAYROLL, 'ADMIN_VIEWER'];
const month = (q: Record<string, string>) => q.month || today().slice(0, 7);

const REPORTS: Record<string, Rep> = {
  headcount: {
    title: 'Headcount by department / type / location', roles: R.HR_ANY,
    async run() {
      const es = await prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, include: { department: true } });
      const key = (e: any) => `${e.department?.name ?? '—'}|${e.type}|${e.location}`;
      const m = new Map<string, number>();
      es.forEach((e) => m.set(key(e), (m.get(key(e)) ?? 0) + 1));
      return { columns: ['Department', 'Type', 'Location', 'Headcount'], rows: [...m].map(([k, v]) => [...k.split('|'), v]).sort() };
    },
  },
  'joiners-leavers': {
    title: 'Joiners & leavers (last 12 months)', roles: R.HR_ANY,
    async run() {
      const from = addDays(today(), -365);
      const es = await prisma.employee.findMany({ where: { OR: [{ doj: { gte: from } }, { exitDate: { gte: from } }] }, orderBy: { doj: 'desc' } });
      return { columns: ['Emp code', 'Name', 'Joined', 'Exit date', 'Status'], rows: es.map((e) => [e.empCode, e.name, e.doj, e.exitDate, e.status]) };
    },
  },
  'attendance-muster': {
    title: 'Monthly muster', roles: [...R.HR_ANY, 'IT_ADMIN'],
    async run(q) {
      const m = month(q);
      const es = await prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, orderBy: { empCode: 'asc' } });
      const map = await monthStatusesBulk(es.map((e) => e.id), m);
      return {
        columns: ['Emp code', 'Name', 'Present', 'On leave', 'LWP', 'Holiday', 'Weekly off', 'Not marked'],
        rows: es.map((e) => { const d = map.get(e.id) ?? []; const c = (s: string) => d.filter((x) => x.status === s).length; return [e.empCode, e.name, c('PRESENT'), c('ON_LEAVE'), c('LWP'), c('HOLIDAY'), c('WEEKLY_OFF'), c('NOT_MARKED')]; }),
      };
    },
  },
  'not-marked': {
    title: 'Not-marked days', roles: R.HR_ANY,
    async run(q) {
      const m = month(q);
      const es = await prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, orderBy: { empCode: 'asc' } });
      const map = await monthStatusesBulk(es.map((e) => e.id), m);
      const rows: (string | number)[][] = [];
      es.forEach((e) => (map.get(e.id) ?? []).filter((d) => d.status === 'NOT_MARKED').forEach((d) => rows.push([e.empCode, e.name, d.date])));
      return { columns: ['Emp code', 'Name', 'Date'], rows };
    },
  },
  'leave-balance': {
    title: 'Leave balances', roles: R.HR_ANY,
    async run() {
      const [bals, types, es] = await Promise.all([prisma.leaveBalance.findMany({ where: { year: new Date().getFullYear() } }), prisma.leaveType.findMany(), prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, orderBy: { empCode: 'asc' } })]);
      const quota = types.filter((t) => t.annualQuota > 0);
      return { columns: ['Emp code', 'Name', ...quota.map((t) => `${t.code} balance`)], rows: es.map((e) => [e.empCode, e.name, ...quota.map((t) => { const b = bals.find((x) => x.empId === e.id && x.typeId === t.id); return b ? b.allocated - b.used : 0; })]) };
    },
  },
  'leave-utilisation': {
    title: 'Leave utilisation', roles: R.HR_ANY,
    async run() {
      const [ls, types] = await Promise.all([prisma.leaveRequest.findMany({ where: { status: 'APPROVED' }, include: { employee: { select: { name: true, empCode: true } } } }), prisma.leaveType.findMany()]);
      return { columns: ['Emp code', 'Name', 'Type', 'From', 'To', 'Days'], rows: ls.map((l) => [l.employee.empCode, l.employee.name, types.find((t) => t.id === l.typeId)?.code ?? '', l.fromDate, l.toDate, l.days]) };
    },
  },
  'worklog-compliance': {
    title: 'Work-log submission compliance (last 14 days)', roles: R.HR_ANY,
    async run() {
      const from = addDays(today(), -14), to = addDays(today(), -1);
      const es = await prisma.employee.findMany({ where: { status: 'ACTIVE' }, orderBy: { empCode: 'asc' } });
      const att = await prisma.attendanceDay.findMany({ where: { date: { gte: from, lte: to } } });
      const logs = await prisma.workLog.findMany({ where: { date: { gte: from, lte: to }, status: { not: 'DRAFT' } } });
      return {
        columns: ['Emp code', 'Name', 'Days present', 'Days logged', 'Missing', 'Hours logged', 'Hours attendance'],
        rows: es.map((e) => { const a = att.filter((x) => x.empId === e.id); const l = logs.filter((x) => x.empId === e.id); const ld = new Set(l.map((x) => x.date)); return [e.empCode, e.name, a.length, ld.size, a.filter((x) => !ld.has(x.date)).length, round(l.reduce((s, x) => s + x.hours, 0)), round(a.reduce((s, x) => s + x.hours, 0))]; }),
      };
    },
  },
  'task-status': {
    title: 'Task status & ageing', roles: R.HR_ANY,
    async run() {
      const ts = await prisma.task.findMany({ include: { assignee: { select: { name: true } } } });
      const t = today();
      return { columns: ['Title', 'Assignee', 'Priority', 'Status', 'Due', 'Overdue (days)'], rows: ts.map((x) => [x.title, x.assignee?.name ?? '—', x.priority, x.status, x.dueDate, x.dueDate && x.dueDate < t && !['COMPLETED', 'CANCELLED'].includes(x.status) ? diffDays(x.dueDate, t) : 0]) };
    },
  },
  'timesheet-ageing': {
    title: 'Timesheet approval ageing', roles: R.HR_ANY,
    async run() {
      const ts = await prisma.timesheet.findMany({ where: { status: { in: ['SUBMITTED', 'PENDING_CLIENT'] } } });
      const [es, cs] = await Promise.all([prisma.employee.findMany(), prisma.client.findMany()]);
      return { columns: ['Employee', 'Client', 'Week', 'Hours', 'Status', 'Age (days)'], rows: ts.map((x) => [es.find((e) => e.id === x.empId)?.name ?? '', cs.find((c) => c.id === x.clientId)?.name ?? 'Internal', x.weekStart, x.hours, x.status, x.submittedAt ? diffDays(x.submittedAt.toISOString().slice(0, 10), today()) : 0]) };
    },
  },
  'approval-turnaround': {
    title: 'Approval turnaround by level', roles: [...R.HR_ANY],
    async run() {
      const steps = await prisma.approvalStep.findMany({ where: { actedAt: { not: null } }, include: { request: true } });
      const m = new Map<string, number[]>();
      steps.forEach((s) => { const k = `${s.level}|${s.request.type}`; m.set(k, [...(m.get(k) ?? []), (+s.actedAt! - +s.request.createdAt) / 3600000]); });
      return { columns: ['Level', 'Request type', 'Decisions', 'Avg hours from request'], rows: [...m].map(([k, v]) => [...k.split('|'), v.length, round(v.reduce((a, b) => a + b, 0) / v.length)]) };
    },
  },
  'payroll-register': {
    title: 'Payroll register', roles: SAL,
    async run(q) {
      const m = month(q);
      const ps = await prisma.payslip.findMany({ where: { period: m }, include: { employee: { include: { department: true } } } });
      return { columns: ['Emp code', 'Name', 'Department', 'Paid days', 'LOP days', 'Gross', 'Deductions', 'TDS', 'Net'], rows: ps.map((p) => [p.employee.empCode, p.employee.name, p.employee.department?.name ?? '', p.paidDays, p.lopDays, p.gross, p.totalDed, p.tds, p.net]) };
    },
  },
  'payroll-cost-department': {
    title: 'Department-wise payroll cost', roles: SAL,
    async run(q) {
      const m = month(q);
      const ps = await prisma.payslip.findMany({ where: { period: m }, include: { employee: { include: { department: true } } } });
      const d = new Map<string, number[]>();
      ps.forEach((p) => d.set(p.employee.department?.name ?? '—', [(d.get(p.employee.department?.name ?? '—')?.[0] ?? 0) + p.gross, (d.get(p.employee.department?.name ?? '—')?.[1] ?? 0) + p.net]));
      return { columns: ['Department', 'Gross', 'Net'], rows: [...d].map(([k, v]) => [k, round(v[0]), round(v[1])]) };
    },
  },
  'client-utilisation': {
    title: 'Client-wise deployment & utilisation', roles: [...R.HR_ANY, 'IT_ADMIN'],
    async run() {
      const as = await prisma.allocation.findMany({ where: { status: 'ACTIVE' }, include: { employee: { select: { name: true } }, contract: { include: { client: true } } } });
      const logs = await prisma.workLog.findMany({ where: { date: { gte: addDays(today(), -30) }, status: 'APPROVED', clientId: { not: null } } });
      return { columns: ['Client', 'Engagement', 'Resource', 'Role', 'Allocation %', 'Contract end', 'Billable hrs (30d)'], rows: as.map((a) => [a.contract.client.name, a.contract.title, a.employee.name, a.role, a.pct, a.contract.endDate, round(logs.filter((l) => l.empId === a.empId && l.clientId === a.contract.clientId && l.billable).reduce((s, l) => s + l.hours, 0))]) };
    },
  },
  'bench-ageing': {
    title: 'Bench (unallocated capacity)', roles: R.HR_ANY,
    async run() {
      const es = await prisma.employee.findMany({ where: { status: 'ACTIVE', type: { not: 'INTERN' } } });
      const g = await prisma.allocation.groupBy({ by: ['empId'], where: { status: 'ACTIVE' }, _sum: { pct: true } });
      return { columns: ['Emp code', 'Name', 'Skills', 'Allocated %', 'Free %'], rows: es.map((e) => [e.empCode, e.name, e.skills, g.find((x) => x.empId === e.id)?._sum.pct ?? 0, 100 - (g.find((x) => x.empId === e.id)?._sum.pct ?? 0)]).filter((r) => (r[4] as number) > 0) };
    },
  },
  'contract-renewals': {
    title: 'Contract renewals (next 90 days)', roles: R.HR_ANY,
    async run() {
      const cs = await prisma.contract.findMany({ where: { endDate: { gte: today(), lte: addDays(today(), 90) } }, include: { client: true } });
      return { columns: ['Client', 'Contract', 'End date', 'Days left'], rows: cs.map((c) => [c.client.name, c.title, c.endDate, diffDays(today(), c.endDate)]) };
    },
  },
  'helpdesk-sla': {
    title: 'Helpdesk tickets & SLA', roles: R.HR_ANY,
    async run() {
      const ts = await prisma.ticket.findMany({ where: { restricted: false } });
      return { columns: ['Subject', 'Category', 'Priority', 'Status', 'SLA due', 'SLA breached', 'Resolution hrs'], rows: ts.map((t) => [t.subject, t.category, t.priority, t.status, t.slaDue.toISOString().slice(0, 16).replace('T', ' '), (t.resolvedAt ?? new Date()) > t.slaDue ? 'YES' : 'no', t.resolvedAt ? round((+t.resolvedAt - +t.createdAt) / 3600000) : null]) };
    },
  },
  'recruitment-funnel': {
    title: 'Recruitment funnel', roles: R.HR_ANY,
    async run() {
      const cs = await prisma.candidate.findMany();
      const stages = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'JOINED', 'REJECTED'];
      return { columns: ['Stage', 'Candidates'], rows: stages.map((s) => [s, cs.filter((c) => c.stage === s).length]) };
    },
  },
  'project-summary': {
    title: 'Projects — delivery summary', roles: R.HR_ANY,
    async run() {
      const ps = await prisma.project.findMany({ include: { members: true } });
      const ts = await prisma.task.findMany({ where: { projectId: { not: null } } });
      const es = await prisma.employee.findMany({ select: { id: true, name: true } });
      return { columns: ['Code', 'Project', 'Type', 'Status', 'Manager', 'Team size', 'Tasks', 'Done', 'Open bugs', 'Story points', 'Points done'], rows: ps.map((p) => { const t = ts.filter((x) => x.projectId === p.id); return [p.code, p.name, p.type, p.status, es.find((e) => e.id === p.managerId)?.name ?? '', p.members.length, t.length, t.filter((x) => x.status === 'COMPLETED').length, t.filter((x) => x.kind === 'BUG' && x.status !== 'COMPLETED').length, t.reduce((a, x) => a + (x.storyPoints ?? 0), 0), t.filter((x) => x.status === 'COMPLETED').reduce((a, x) => a + (x.storyPoints ?? 0), 0)]; }) };
    },
  },
  'sprint-velocity': {
    title: 'Sprint velocity (points completed per sprint)', roles: R.HR_ANY,
    async run() {
      const sp = await prisma.sprint.findMany({ include: { project: true }, orderBy: { startDate: 'desc' } });
      const ts = await prisma.task.findMany({ where: { sprintId: { not: null } } });
      return { columns: ['Project', 'Sprint', 'Status', 'Start', 'End', 'Committed pts', 'Completed pts', 'Completion %'], rows: sp.map((s) => { const t = ts.filter((x) => x.sprintId === s.id); const c = t.reduce((a, x) => a + (x.storyPoints ?? 0), 0); const d = t.filter((x) => x.status === 'COMPLETED').reduce((a, x) => a + (x.storyPoints ?? 0), 0); return [s.project.name, s.name, s.status, s.startDate, s.endDate, c, d, c ? Math.round((d / c) * 100) : 0]; }) };
    },
  },
  'skill-matrix': {
    title: 'Skill matrix (who knows what)', roles: R.HR_ANY,
    async run() {
      const [skills, rows, es] = await Promise.all([prisma.skill.findMany(), prisma.employeeSkill.findMany(), prisma.employee.findMany({ where: { status: { not: 'EXITED' } }, orderBy: { empCode: 'asc' } })]);
      const used = skills.filter((s) => rows.some((r) => r.skillId === s.id));
      return { columns: ['Emp code', 'Name', ...used.map((s) => s.name)], rows: es.map((e) => [e.empCode, e.name, ...used.map((s) => rows.find((r) => r.empId === e.id && r.skillId === s.id)?.level ?? '')]) };
    },
  },
  'certification-expiry': {
    title: 'Certifications — expiry tracker', roles: R.HR_ANY,
    async run() {
      const cs = await prisma.certification.findMany({ orderBy: { expiry: 'asc' } });
      const es = await prisma.employee.findMany({ select: { id: true, name: true } });
      return { columns: ['Employee', 'Certification', 'Issuer', 'Expiry', 'Days left', 'Verified'], rows: cs.map((c) => [es.find((e) => e.id === c.empId)?.name ?? '', c.name, c.issuer ?? '', c.expiry ?? '', c.expiry ? diffDays(today(), c.expiry) : '', c.verified ? 'Yes' : 'No']) };
    },
  },
  'referrals': {
    title: 'Employee referrals', roles: R.HR_ANY,
    async run() {
      const rs = await prisma.referral.findMany({ orderBy: { createdAt: 'desc' } });
      const es = await prisma.employee.findMany({ select: { id: true, name: true } });
      return { columns: ['Referred by', 'Candidate', 'Status', 'Bonus', 'Paid'], rows: rs.map((r) => [es.find((e) => e.id === r.referrerId)?.name ?? '', r.candidateName, r.status, r.bonus, r.bonusPaid ? 'Yes' : 'No']) };
    },
  },
  'security-activity': {
    title: 'Login & sensitive-data activity', roles: ['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN'],
    async run() {
      const rows = await prisma.auditLog.findMany({ where: { action: { in: ['LOGIN_FAILED', 'SENSITIVE_REVEAL', 'USER_UPDATE', 'APPROVAL_OVERRIDE', 'SALARY_VIEW', 'BANK_FILE_DOWNLOAD'] } }, orderBy: { createdAt: 'desc' }, take: 300 });
      return { columns: ['When', 'User', 'Action', 'Entity', 'IP'], rows: rows.map((r) => [r.createdAt.toISOString().slice(0, 19).replace('T', ' '), r.userEmail, r.action, r.entity, r.ip]) };
    },
  },
};

router.get('/reports', h(async (req, res) => {
  const u = me(req);
  res.json(Object.entries(REPORTS).filter(([, r]) => r.roles.includes(u.role)).map(([key, r]) => ({ key, title: r.title, needsMonth: ['attendance-muster', 'not-marked', 'payroll-register', 'payroll-cost-department'].includes(key) })));
}));

router.get('/reports/worklog-daily/pdf', requireRoles('SUPER_ADMIN'), h(async (req, res) => {
  const date = String(req.query.date || today());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw forbidden('Invalid report date');
  const [employees, logs, policy] = await Promise.all([
    prisma.employee.findMany({ where: { status: 'ACTIVE' }, orderBy: { empCode: 'asc' }, select: { id: true, empCode: true, name: true, department: { select: { name: true } } } }),
    prisma.workLog.findMany({ where: { date }, orderBy: { createdAt: 'asc' }, include: { task: { select: { title: true } } } }),
    settings(),
  ]);
  const byEmployee = new Map<string, typeof logs>();
  for (const log of logs) byEmployee.set(log.empId, [...(byEmployee.get(log.empId) ?? []), log]);
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks: Buffer[] = [];
  const pdf = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const ensureSpace = (height = 40) => { if (doc.y + height > 770) doc.addPage(); };
  doc.fontSize(18).font('Helvetica-Bold').fillColor('#173a8f').text('Daily Employee Work Report');
  doc.moveDown(0.3).fontSize(10).font('Helvetica').fillColor('#444').text(`Date: ${date}    |    Active employees: ${employees.length}    |    Company: ${policy.companyName ?? 'ADRS'}`);
  doc.moveDown(0.8);
  const totalHours = logs.reduce((sum, log) => sum + log.hours, 0);
  doc.fontSize(10).font('Helvetica-Bold').fillColor('#111').text(`Total logged hours: ${totalHours.toFixed(2)}    |    Total entries: ${logs.length}`);
  doc.moveDown(0.8);
  for (const employee of employees) {
    const mine = byEmployee.get(employee.id) ?? [];
    ensureSpace(72);
    doc.moveDown(0.35).fontSize(12).font('Helvetica-Bold').fillColor('#173a8f').text(`${employee.empCode} — ${employee.name}`);
    doc.fontSize(9).font('Helvetica').fillColor('#555').text(`Department: ${employee.department?.name ?? '—'}    |    Entries: ${mine.length}    |    Hours: ${mine.reduce((sum, log) => sum + log.hours, 0).toFixed(2)}`);
    if (!mine.length) { doc.fontSize(9).fillColor('#8a3b12').text('No work log submitted for this date.'); continue; }
    for (const log of mine) {
      ensureSpace(55);
      const task = log.task?.title ?? log.activity;
      doc.moveDown(0.25).fontSize(9).font('Helvetica-Bold').fillColor('#222').text(`${task} — ${log.hours}h — ${log.status}${log.billable ? ' — Billable' : ''}`);
      doc.font('Helvetica').fillColor('#333').text(log.description || '—', { indent: 12 });
      if (log.blocker) doc.fillColor('#9b2c2c').text(`Blocker: ${log.blocker}`, { indent: 12 });
    }
    doc.moveTo(40, doc.y + 6).lineTo(555, doc.y + 6).strokeColor('#d8dce5').stroke();
  }
  doc.end();
  const buffer = await pdf;
  await audit(me(req), 'REPORT_EXPORT', 'Report', 'worklog-daily-pdf', undefined, { date, employees: employees.length, entries: logs.length }, req.ip);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="daily-work-report-${date}.pdf"`);
  res.send(buffer);
}));

router.get('/reports/:name', h(async (req, res) => {
  const u = me(req);
  const rep = REPORTS[req.params.name];
  if (!rep) throw notFound('Unknown report');
  if (!rep.roles.includes(u.role)) throw forbidden();
  const out = await rep.run(req.query as Record<string, string>);
  if (out.rows.length > 1000 || req.query.format === 'csv') await audit(u, 'REPORT_EXPORT', 'Report', req.params.name, undefined, { rows: out.rows.length, format: req.query.format });
  if (req.query.format === 'csv') {
    const esc = (c: unknown) => `"${String(c ?? '').replace(/"/g, '""')}"`;
    res.type('text/csv').attachment(`${req.params.name}.csv`).send([out.columns, ...out.rows].map((r) => r.map(esc).join(',')).join('\r\n'));
    return;
  }
  res.json({ title: rep.title, ...out });
}));
void monthRange;
