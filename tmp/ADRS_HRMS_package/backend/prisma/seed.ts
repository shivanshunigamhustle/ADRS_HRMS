// Demo data. Every account uses the password in DEMO_PASSWORD — dev only, never use in production.
process.env.NODE_ENV = 'test'; // lets us import the app without starting its listener
import bcrypt from 'bcryptjs';
import type { AddressInfo } from 'node:net';
import { prisma, encrypt, today, addDays, dow, eachDay, monthRange } from '../src/core.js';
import { DEFAULT_RULES } from '../src/approvals.js';
import { DEFAULT_LEAVE_TYPES, initLeaveBalances } from '../src/routes/leave.js';

const DEMO_PASSWORD = 'Admin@123';
const pwHash = bcrypt.hashSync(DEMO_PASSWORD, 10);

const t0 = today();
const [cy, cm] = t0.split('-').map(Number);
const monthOf = (back: number) => { const d = new Date(Date.UTC(cy, cm - 1 - back, 1)); return d.toISOString().slice(0, 7); };
const LAST = monthOf(1); // left open so the payroll cycle can be demoed live
const PREV = monthOf(2); // pre-processed and released

async function wipe() {
  const tables = ['approvalStep', 'request', 'delegation', 'notification', 'auditLog', 'announcementAck', 'announcement', 'ticketComment', 'ticket', 'invoice', 'clientFeedback', 'resourceRequest', 'allocation', 'contract',
    'payslip', 'payrollRun', 'payrollInput', 'loan', 'reimbursement', 'salaryStructure', 'timesheet', 'workLog', 'taskComment', 'task', 'leaveLedger', 'leaveRequest', 'leaveBalance', 'leaveType', 'attendanceLock', 'attendanceDay', 'punch',
    'asset', 'candidate', 'requisition', 'goal', 'exitCase', 'onboardingTask', 'employeeDocument', 'lifecycleEvent', 'teamMember', 'team', 'user', 'client', 'employee', 'department', 'designation', 'holiday', 'approvalRule', 'setting',
    'referral', 'certification', 'employeeSkill', 'skill', 'projectMember', 'sprint', 'project', 'invoice', 'clientFeedback'] as const;
  for (const t of tables) await (prisma as any)[t].deleteMany();
}

async function main() {
  if ((await prisma.user.count()) > 0 && process.env.ALLOW_WIPE !== '1') {
    throw new Error('Refusing to run: this database already has users and the demo seed WIPES everything. Use a fresh DB (or set ALLOW_WIPE=1 on a throwaway one).');
  }
  await wipe();
  const dept = Object.fromEntries(await Promise.all(['Engineering', 'Human Resources', 'Finance', 'Operations'].map(async (name) => [name, await prisma.department.create({ data: { name } })])));
  const desig = Object.fromEntries(await Promise.all([['Engineering Manager', 'M2'], ['Team Lead', 'M1'], ['Software Engineer', 'E2'], ['QA Engineer', 'E2'], ['HR Head', 'M2'], ['HR Executive', 'E3'], ['Recruiter', 'E3'], ['Payroll Executive', 'E3'], ['Finance Head', 'M2']].map(async ([name, grade]) => [name, await prisma.designation.create({ data: { name, grade } })])));

  for (const lt of DEFAULT_LEAVE_TYPES) await prisma.leaveType.create({ data: lt });
  for (const r of DEFAULT_RULES) await prisma.approvalRule.create({ data: { ...r, maxVal: r.maxVal ?? null } });
  const hol: [string, string][] = [['01-01', "New Year's Day"], ['01-26', 'Republic Day'], ['03-04', 'Holi'], ['08-15', 'Independence Day'], ['10-02', 'Gandhi Jayanti'], ['10-20', 'Dussehra'], ['11-08', 'Diwali'], ['12-25', 'Christmas']];
  for (const y of [cy, cy + 1]) for (const [d, name] of hol) await prisma.holiday.create({ data: { date: `${y}-${d}`, name } });

  // ---- people ----
  let n = 0;
  const mk = async (p: { name: string; email: string; role?: string; dept: string; desig: string; doj: string; mgr?: string; ctc?: number; skills?: string; type?: string; gender?: string; dob?: string; probationEnd?: string }) => {
    n++;
    const e = await prisma.employee.create({
      data: {
        empCode: `ADRS-${String(n).padStart(4, '0')}`, name: p.name, email: p.email, phone: `98${String(10000000 + n * 137).slice(0, 8)}`, gender: p.gender ?? 'F', dob: p.dob ?? '1993-04-12', doj: p.doj,
        type: p.type ?? 'PERMANENT', departmentId: dept[p.dept].id, designationId: desig[p.desig].id, managerId: p.mgr, skills: p.skills, location: 'Bhopal', probationEnd: p.probationEnd,
        pan: encrypt(`ABCDE${1000 + n}${String.fromCharCode(65 + n)}`), accountNo: encrypt(`5010${String(10000000 + n * 7919)}`), ifsc: 'HDFC0001234', bankName: 'HDFC Bank', uan: `1012345${String(n).padStart(5, '0')}`,
        emergencyName: 'Family contact', emergencyPhone: '9876500000', address: 'Arera Colony, Bhopal',
      },
    });
    await prisma.user.create({ data: { email: p.email, passwordHash: pwHash, role: p.role ?? 'EMPLOYEE', employeeId: e.id } });
    await initLeaveBalances(e.id, e.doj, e.type);
    await prisma.lifecycleEvent.create({ data: { empId: e.id, type: 'JOINED', detail: 'Joined organisation', effective: e.doj } });
    if (p.ctc) await prisma.salaryStructure.create({ data: { empId: e.id, effectiveFrom: p.doj, ctc: p.ctc, fixedAllowances: p.ctc > 600000 ? 1600 : 0, variableMonthly: p.ctc > 1500000 ? 5000 : 0 } });
    return e;
  };
  const hrHead = await mk({ name: 'Meera Sharma', email: 'hr.head@adrs.com', role: 'HR_HEAD', dept: 'Human Resources', desig: 'HR Head', doj: '2021-04-01', ctc: 1800000 });
  await mk({ name: 'Rohit Verma', email: 'hr.exec@adrs.com', role: 'HR_EXEC', dept: 'Human Resources', desig: 'HR Executive', doj: '2022-06-15', mgr: hrHead.id, ctc: 540000, gender: 'M' });
  await mk({ name: 'Kavya Iyer', email: 'recruiter@adrs.com', role: 'RECRUITER', dept: 'Human Resources', desig: 'Recruiter', doj: '2023-02-01', mgr: hrHead.id, ctc: 480000 });
  await mk({ name: 'Sanjay Gupta', email: 'payroll@adrs.com', role: 'PAYROLL_EXEC', dept: 'Finance', desig: 'Payroll Executive', doj: '2022-01-10', mgr: hrHead.id, ctc: 600000, gender: 'M' });
  await mk({ name: 'Neha Kapoor', email: 'finance@adrs.com', role: 'FINANCE', dept: 'Finance', desig: 'Finance Head', doj: '2020-08-03', ctc: 1500000 });
  const mgr = await mk({ name: 'Vikram Singh', email: 'manager@adrs.com', dept: 'Engineering', desig: 'Engineering Manager', doj: '2020-01-06', mgr: hrHead.id, ctc: 2400000, gender: 'M' });
  const tl = await mk({ name: 'Anita Desai', email: 'tl@adrs.com', dept: 'Engineering', desig: 'Team Lead', doj: '2021-09-01', mgr: mgr.id, ctc: 1500000 });
  const dev1 = await mk({ name: 'Rahul Jain', email: 'rahul@adrs.com', dept: 'Engineering', desig: 'Software Engineer', doj: '2023-07-10', mgr: tl.id, ctc: 900000, skills: 'React, Node.js, PostgreSQL', gender: 'M' });
  const dev2 = await mk({ name: 'Sneha Patil', email: 'sneha@adrs.com', dept: 'Engineering', desig: 'Software Engineer', doj: '2024-01-15', mgr: tl.id, ctc: 780000, skills: 'Java, Spring, AWS' });
  const dev3 = await mk({ name: 'Aman Khan', email: 'aman@adrs.com', dept: 'Engineering', desig: 'Software Engineer', doj: PREV + '-03', mgr: tl.id, ctc: 660000, skills: 'Python, Django', gender: 'M', probationEnd: addDays(t0, 20) });
  await mk({ name: 'Pooja Nair', email: 'pooja@adrs.com', dept: 'Engineering', desig: 'QA Engineer', doj: '2024-05-20', mgr: tl.id, ctc: 600000, skills: 'Selenium, API testing' });
  await prisma.user.create({ data: { email: 'admin@adrs.com', passwordHash: pwHash, role: 'SUPER_ADMIN' } });
  await prisma.user.create({ data: { email: 'viewer@adrs.com', passwordHash: pwHash, role: 'ADMIN_VIEWER' } });
  await prisma.user.create({ data: { email: 'it@adrs.com', passwordHash: pwHash, role: 'IT_ADMIN' } });
  await prisma.department.update({ where: { id: dept['Engineering'].id }, data: { headId: mgr.id } });
  await prisma.department.update({ where: { id: dept['Human Resources'].id }, data: { headId: hrHead.id } });

  // an employee who joins mid-month (pro-rata demo) and onboarding checklists
  for (const e of await prisma.employee.findMany({ where: { doj: { gte: PREV } } }))
    for (const [title, owner] of [['Issue laptop', 'IT'], ['Verify profile and accept policies', 'EMPLOYEE'], ['Induction plan', 'MANAGER']]) await prisma.onboardingTask.create({ data: { empId: e.id, title, owner, dueDate: e.doj, status: e.doj < LAST ? 'DONE' : 'OPEN' } });

  // ---- team ----
  const team = await prisma.team.create({ data: { name: 'Platform Squad', departmentId: dept['Engineering'].id, leadId: tl.id } });
  for (const [e, role] of [[tl, 'LEAD'], [dev1, 'MEMBER'], [dev2, 'MEMBER'], [dev3, 'MEMBER']] as const)
    await prisma.teamMember.create({ data: { teamId: team.id, empId: e.id, role, fromDate: e.doj, primary: role !== 'LEAD' } });

  // ---- client ----
  const acme = await prisma.client.create({ data: { name: 'Acme Retail Pvt Ltd', gstin: '23ABCDE1234F1Z5', industry: 'Retail', address: 'Indore, MP', accountManagerId: hrHead.id } });
  await prisma.user.create({ data: { email: 'client.admin@acme.com', passwordHash: pwHash, role: 'CLIENT_ADMIN', clientId: acme.id } });
  await prisma.user.create({ data: { email: 'client.approver@acme.com', passwordHash: pwHash, role: 'CLIENT_APPROVER', clientId: acme.id } });
  const contract = await prisma.contract.create({ data: { clientId: acme.id, title: 'E-commerce platform build', type: 'T&M', startDate: addDays(t0, -200), endDate: addDays(t0, 45), autoApproveDays: 7, poNumber: 'PO-2026-118', slaTerms: '99.5% uptime; P1 response 1h', noticeDays: 30 } });
  for (const [e, role, rate] of [[dev1, 'Senior Developer', 1800], [dev2, 'Backend Developer', 1600]] as const)
    await prisma.allocation.create({ data: { empId: e.id, contractId: contract.id, role, pct: 100, startDate: addDays(t0, -180), billRate: rate, costRate: 700 } });

  // ---- attendance history (two payroll months + this month so far) ----
  let skipSeed = 0;
  const emps = await prisma.employee.findMany();
  const hset = new Set((await prisma.holiday.findMany()).map((h) => h.date));
  for (const e of emps) {
    skipSeed++;
    const from = PREV + '-01' > e.doj ? PREV + '-01' : e.doj;
    let i = 0;
    for (const d of eachDay(from, addDays(t0, -1))) {
      i++;
      if ([0, 6].includes(dow(d)) || hset.has(d)) continue;
      if ((skipSeed * 5 + i) % 29 === 0 && d < addDays(t0, -7)) continue; // occasional unmarked day -> LOP / regularisation demo
      const inT = new Date(`${d}T${String(9 + (i % 2)).padStart(2, "0")}:${String(10 + (i % 40)).padStart(2, '0')}:00`);
      const outT = new Date(inT.getTime() + (8.5 + (i % 3) * 0.5) * 3600_000);
      await prisma.attendanceDay.create({ data: { empId: e.id, date: d, firstIn: inT, lastOut: outT, hours: Math.round(((+outT - +inT) / 3600000) * 100) / 100, workMode: i % 9 === 0 ? 'WFH' : 'OFFICE' } });
    }
  }
  await prisma.attendanceLock.create({ data: { month: PREV, lockedBy: 'hr.head@adrs.com' } });

  // ---- tasks & work logs for the squad ----
  const tUser = (await prisma.user.findUniqueOrThrow({ where: { employeeId: tl.id } })).id;
  const mkTask = (title: string, a: string, status: string, due: number, est: number, billable = true) =>
    prisma.task.create({ data: { title, assigneeId: a, createdById: tUser, teamId: team.id, status, dueDate: addDays(t0, due), estHours: est, priority: due < 3 ? 'HIGH' : 'MEDIUM', billable, clientId: billable ? acme.id : null, progress: status === 'IN_PROGRESS' ? 40 : 0 } });
  const tk1 = await mkTask('Checkout API: payment gateway integration', dev1.id, 'IN_PROGRESS', 4, 24);
  const tk2 = await mkTask('Order service: inventory reservation', dev2.id, 'IN_PROGRESS', 6, 20);
  await mkTask('Product search relevance tuning', dev1.id, 'ASSIGNED', 10, 16);
  await mkTask('Fix cart total rounding bug', dev2.id, 'IN_REVIEW', 1, 6);
  await mkTask('Update internal API docs', dev3.id, 'ASSIGNED', -2, 8, false); // overdue
  const logDays = eachDay(addDays(t0, -12), addDays(t0, -1)).filter((d) => ![0, 6].includes(dow(d)) && !hset.has(d));
  for (const d of logDays) {
    const recent = d >= addDays(t0, -2);
    for (const [e, task] of [[dev1, tk1], [dev2, tk2]] as const) {
      const att = await prisma.attendanceDay.findUnique({ where: { empId_date: { empId: e.id, date: d } } });
      if (!att) continue;
      await prisma.workLog.create({ data: { empId: e.id, date: d, taskId: task.id, hours: 8, description: `Worked on ${task.title} — implementation and unit tests`, billable: true, clientId: acme.id, progress: 40, status: recent ? 'SUBMITTED' : 'APPROVED', reviewedBy: recent ? null : 'tl@adrs.com' } });
    }
  }
  const lastMon = (() => { let d = addDays(t0, -7); while (dow(d) !== 1) d = addDays(d, -1); return d; })();
  for (const e of [dev1, dev2]) {
    const logs = await prisma.workLog.findMany({ where: { empId: e.id, date: { gte: lastMon, lte: addDays(lastMon, 6) }, status: 'APPROVED' } });
    if (logs.length) await prisma.timesheet.create({ data: { empId: e.id, weekStart: lastMon, clientId: acme.id, hours: logs.reduce((a, l) => a + l.hours, 0), billableHours: logs.reduce((a, l) => a + l.hours, 0), status: 'PENDING_CLIENT', submittedAt: new Date(Date.now() - 2 * 86400_000), tlComment: 'Reviewed', lines: JSON.stringify(logs.map((l) => ({ date: l.date, hours: l.hours, task: 'Delivery', billable: true }))) } });
  }

  // ---- misc modules ----
  await prisma.announcement.create({ data: { title: 'Welcome to the ADRS HRMS', body: 'Check in daily from the Today screen, submit your work log before checkout, and raise any issue through the Helpdesk.', audience: 'ALL', createdBy: 'hr.head@adrs.com', mustAck: true } });
  await prisma.announcement.create({ data: { title: 'Year-end payroll calendar', body: 'December payroll will be processed on 28th. Please complete all attendance regularisations before 26th.', audience: 'EMPLOYEES', createdBy: 'hr.head@adrs.com' } });
  await prisma.asset.create({ data: { category: 'Laptop', name: 'Dell Latitude 5440', serial: 'DL5440-0001', status: 'ISSUED', assignedToId: dev1.id, issuedOn: dev1.doj, acknowledged: true, warrantyTill: addDays(t0, 400) } });
  await prisma.asset.create({ data: { category: 'Laptop', name: 'Lenovo ThinkPad T14', serial: 'TP-T14-0007', warrantyTill: addDays(t0, 600) } });
  await prisma.asset.create({ data: { category: 'Mobile', name: 'iPhone 14', serial: 'IP14-4471' } });
  const req1 = await prisma.requisition.create({ data: { title: 'Senior React Developer', departmentId: dept['Engineering'].id, positions: 2, budget: '14-18 LPA', createdBy: 'hr.head@adrs.com' } });
  await prisma.candidate.create({ data: { requisitionId: req1.id, name: 'Ishaan Mehta', email: 'ishaan.m@example.com', phone: '9811122233', source: 'LinkedIn', stage: 'INTERVIEW', expectedCtc: 1500000 } });
  await prisma.candidate.create({ data: { requisitionId: req1.id, name: 'Tara Bose', email: 'tara.b@example.com', source: 'Referral', stage: 'OFFER', expectedCtc: 1600000, offerCtc: 1550000 } });
  await prisma.candidate.create({ data: { requisitionId: req1.id, name: 'Dev Malhotra', email: 'dev.m@example.com', source: 'Careers site', stage: 'APPLIED' } });
  await prisma.goal.create({ data: { empId: dev1.id, cycle: `${cy}-H2`, title: 'Deliver checkout module with <1% defect leakage', weight: 40, progress: 55 } });
  await prisma.goal.create({ data: { empId: dev1.id, cycle: `${cy}-H2`, title: 'Mentor one junior engineer', weight: 20, progress: 30 } });
  await prisma.loan.create({ data: { empId: dev2.id, kind: 'ADVANCE', principal: 30000, emi: 5000, balance: 30000, startPeriod: LAST } });
  await prisma.ticket.create({ data: { raisedById: (await prisma.user.findUniqueOrThrow({ where: { employeeId: dev3.id } })).id, category: 'IT', priority: 'HIGH', subject: 'VPN access not working', body: 'Unable to connect to client VPN since this morning.', slaDue: new Date(Date.now() + 6 * 3600_000) } });
  const acmeUser = await prisma.user.findUniqueOrThrow({ where: { email: 'client.admin@acme.com' } });
  await prisma.resourceRequest.create({ data: { clientId: acme.id, requestedBy: acmeUser.id, title: '2 Java developers for payments module', skills: 'Java, Spring Boot, Kafka', count: 2, duration: '6 months', budget: '₹1.6k/hr' } });

  // ---- drive the REAL workflows over HTTP (doubles as an integration smoke test) ----
  const { app } = await import('../src/index.js');
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const tokens: Record<string, string> = {};
  const call = async (who: string, method: string, path: string, body?: unknown) => {
    if (!tokens[who]) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: DEMO_PASSWORD }) });
      tokens[who] = (await r.json()).accessToken;
    }
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${who} ${method} ${path} -> ${r.status} ${JSON.stringify(j)}`);
    return j;
  };

  // payroll for PREV month: full maker–checker flow, released so payslips exist
  const run = await call('payroll@adrs.com', 'POST', '/payroll/runs', { period: PREV });
  const pv = await call('payroll@adrs.com', 'POST', `/payroll/runs/${run.id}/preview`);
  await call('payroll@adrs.com', 'POST', `/payroll/runs/${run.id}/submit`);
  await call('hr.head@adrs.com', 'POST', `/payroll/runs/${run.id}/approve`);
  await call('finance@adrs.com', 'POST', `/payroll/runs/${run.id}/finance-approve`);
  await call('payroll@adrs.com', 'POST', `/payroll/runs/${run.id}/release`);
  console.log(`  payroll ${PREV}: released (${pv.warnings.length} warnings)`);

  // pending approvals in flight
  const mon = (() => { let d = addDays(t0, 9); while (dow(d) !== 1) d = addDays(d, 1); return d; })();
  await call('sneha@adrs.com', 'POST', '/leave', { typeId: (await prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } })).id, fromDate: mon, toDate: addDays(mon, 3), reason: 'Family function', halfDay: false });
  await call('rahul@adrs.com', 'POST', '/reimbursements', { category: 'Travel', amount: 3200, description: 'Client site visit — cab and tolls' });
  await call('tl@adrs.com', 'POST', '/leave', { typeId: (await prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } })).id, fromDate: addDays(mon, 14), toDate: addDays(mon, 14), reason: 'Personal work', halfDay: false, convertToLwp: true });
  const nm = (await call('aman@adrs.com', 'GET', `/attendance/month?month=${LAST}`)).days.find((d: any) => d.status === 'NOT_MARKED');
  if (nm) await call('aman@adrs.com', 'POST', '/attendance/regularise', { date: nm.date, reason: 'Was at client location, forgot to check in' });

  // ---- more leave requests (approved) ----
  const prevMonFirstMon = (() => { let d = PREV + '-07'; while (dow(d) !== 1) d = addDays(d, 1); return d; })();
  const slType = await prisma.leaveType.findFirst({ where: { code: 'SL' } });
  if (slType) {
    await call('pooja@adrs.com', 'POST', '/leave', { typeId: slType.id, fromDate: prevMonFirstMon, toDate: prevMonFirstMon, reason: 'Not feeling well', halfDay: false });
    await call('rahul@adrs.com', 'POST', '/leave', { typeId: slType.id, fromDate: addDays(prevMonFirstMon, 7), toDate: addDays(prevMonFirstMon, 7), reason: 'Medical appointment', halfDay: true });
  }

  // ---- projects (3 projects with sprints & tasks) ----
  const proj1 = await call('manager@adrs.com', 'POST', '/projects', { name: 'Acme E-Commerce Platform', code: 'ECOM', type: 'CLIENT', clientId: acme.id, managerId: mgr.id, status: 'ACTIVE', startDate: addDays(t0, -200), endDate: addDays(t0, 60), techStack: 'React, Node.js, PostgreSQL, AWS', description: 'Full-stack e-commerce rebuild for Acme Retail' });
  const proj2 = await call('manager@adrs.com', 'POST', '/projects', { name: 'Internal HR Portal Upgrade', code: 'HRPF', type: 'INTERNAL', managerId: mgr.id, status: 'ACTIVE', startDate: addDays(t0, -60), endDate: addDays(t0, 90), techStack: 'React, TypeScript', description: 'Upgrade internal HR tooling and reporting' });
  const proj3 = await call('manager@adrs.com', 'POST', '/projects', { name: 'Mobile App MVP', code: 'MAPP', type: 'PRODUCT', managerId: mgr.id, status: 'PLANNING', startDate: addDays(t0, 10), endDate: addDays(t0, 150), techStack: 'React Native, Node.js', description: 'Mobile companion app for field employees' });
  console.log('  projects: 3 created');

  // Add team members to proj1
  await call('manager@adrs.com', 'POST', `/projects/${proj1.id}/members`, { empId: tl.id, role: 'Tech Lead', allocPct: 80 });
  await call('manager@adrs.com', 'POST', `/projects/${proj1.id}/members`, { empId: dev1.id, role: 'Frontend Developer', allocPct: 100 });
  await call('manager@adrs.com', 'POST', `/projects/${proj1.id}/members`, { empId: dev2.id, role: 'Backend Developer', allocPct: 100 });

  // Add team members to proj2
  await call('manager@adrs.com', 'POST', `/projects/${proj2.id}/members`, { empId: dev3.id, role: 'Full Stack Developer', allocPct: 50 });

  // Sprints for proj1
  const sp1 = await call('tl@adrs.com', 'POST', `/projects/${proj1.id}/sprints`, { name: 'Sprint 1', goal: 'Auth, product catalogue, cart', startDate: addDays(t0, -60), endDate: addDays(t0, -46) });
  const sp2 = await call('tl@adrs.com', 'POST', `/projects/${proj1.id}/sprints`, { name: 'Sprint 2', goal: 'Checkout, payment gateway', startDate: addDays(t0, -45), endDate: addDays(t0, -31) });
  const sp3 = await call('tl@adrs.com', 'POST', `/projects/${proj1.id}/sprints`, { name: 'Sprint 3', goal: 'Orders, inventory, search', startDate: addDays(t0, -14), endDate: addDays(t0, 0) });

  // Close sprint 1 & 2, then start sprint 3 AFTER adding tasks to it
  await call('tl@adrs.com', 'PATCH', `/sprints/${sp1.id}`, { status: 'ACTIVE' });
  await call('tl@adrs.com', 'PATCH', `/sprints/${sp1.id}`, { status: 'CLOSED' });
  await call('tl@adrs.com', 'PATCH', `/sprints/${sp2.id}`, { status: 'ACTIVE' });
  await call('tl@adrs.com', 'PATCH', `/sprints/${sp2.id}`, { status: 'CLOSED' });
  // Note: sp3 will be started AFTER tasks are added to it

  // Tasks in proj1 — sprints 1 & 2 items go into backlog first, then we assign sprintId via planning
  // Sprint 3 tasks added directly to sp3; sp1/sp2 completed tasks seeded directly in DB
  const pTasks = [
    // Sprint 3 (active sprint) tasks
    { title: 'Inventory reservation on order', kind: 'STORY', storyPoints: 13, status: 'IN_PROGRESS', assigneeId: dev2.id, sprintId: sp3.id },
    { title: 'Product search with Elasticsearch', kind: 'STORY', storyPoints: 21, status: 'IN_PROGRESS', assigneeId: dev1.id, sprintId: sp3.id },
    { title: 'Bug: order status not updating on webhook', kind: 'BUG', storyPoints: 3, status: 'IN_REVIEW', assigneeId: dev2.id, sprintId: sp3.id },
    { title: 'Order history page (customer-facing)', kind: 'STORY', storyPoints: 8, status: 'ASSIGNED', assigneeId: dev1.id, sprintId: sp3.id },
    // Backlog items (no sprint)
    { title: 'Admin dashboard — sales analytics', kind: 'STORY', storyPoints: 13, status: 'ASSIGNED', assigneeId: dev2.id, sprintId: null },
    { title: 'Mobile responsive fixes for checkout', kind: 'TASK', storyPoints: 5, status: 'ASSIGNED', assigneeId: dev1.id, sprintId: null },
    { title: 'Performance: image CDN & lazy loading', kind: 'TASK', storyPoints: 8, status: 'ASSIGNED', assigneeId: dev2.id, sprintId: null },
    { title: 'Write integration tests for payment flow', kind: 'TASK', storyPoints: 5, status: 'ASSIGNED', assigneeId: dev1.id, sprintId: null },
  ];
  for (const t of pTasks) {
    await call('tl@adrs.com', 'POST', '/tasks', { ...t, projectId: proj1.id, dueDate: addDays(t0, 14), priority: t.kind === 'BUG' ? 'HIGH' : 'MEDIUM', billable: true, clientId: acme.id, estHours: (t.storyPoints ?? 5) * 1.5 });
  }

  // Insert completed tasks for closed sprints directly in DB (bypasses sprint-closed API guard)
  const tlUserId = (await prisma.user.findUniqueOrThrow({ where: { employeeId: tl.id } })).id;
  await prisma.task.createMany({ data: [
    { title: 'User auth — login, OTP, JWT refresh', kind: 'STORY', storyPoints: 8, status: 'COMPLETED', assigneeId: dev1.id, createdById: tlUserId, projectId: proj1.id, sprintId: sp1.id, billable: true, clientId: acme.id, priority: 'MEDIUM', estHours: 12, dueDate: addDays(t0, -50), progress: 100 },
    { title: 'Product catalogue API', kind: 'STORY', storyPoints: 13, status: 'COMPLETED', assigneeId: dev2.id, createdById: tlUserId, projectId: proj1.id, sprintId: sp1.id, billable: true, clientId: acme.id, priority: 'MEDIUM', estHours: 20, dueDate: addDays(t0, -50), progress: 100 },
    { title: 'Shopping cart — add, remove, persist', kind: 'STORY', storyPoints: 8, status: 'COMPLETED', assigneeId: dev1.id, createdById: tlUserId, projectId: proj1.id, sprintId: sp1.id, billable: true, clientId: acme.id, priority: 'MEDIUM', estHours: 12, dueDate: addDays(t0, -50), progress: 100 },
    { title: 'Checkout flow — address, shipping', kind: 'STORY', storyPoints: 13, status: 'COMPLETED', assigneeId: dev2.id, createdById: tlUserId, projectId: proj1.id, sprintId: sp2.id, billable: true, clientId: acme.id, priority: 'HIGH', estHours: 20, dueDate: addDays(t0, -35), progress: 100 },
    { title: 'Payment gateway integration (Razorpay)', kind: 'STORY', storyPoints: 21, status: 'COMPLETED', assigneeId: dev1.id, createdById: tlUserId, projectId: proj1.id, sprintId: sp2.id, billable: true, clientId: acme.id, priority: 'HIGH', estHours: 32, dueDate: addDays(t0, -32), progress: 100 },
    { title: 'Bug: price rounding on cart subtotal', kind: 'BUG', storyPoints: 2, status: 'COMPLETED', assigneeId: dev1.id, createdById: tlUserId, projectId: proj1.id, sprintId: sp2.id, billable: true, clientId: acme.id, priority: 'HIGH', estHours: 3, dueDate: addDays(t0, -34), progress: 100 },
  ]});

  // Now start sprint 3
  await call('tl@adrs.com', 'PATCH', `/sprints/${sp3.id}`, { status: 'ACTIVE' }).catch(() => null);

  // ---- skills & certifications ----
  // Create skill master list
  const skillList = [
    { name: 'React', category: 'Framework' }, { name: 'Node.js', category: 'Framework' }, { name: 'TypeScript', category: 'Language' },
    { name: 'PostgreSQL', category: 'Database' }, { name: 'Java', category: 'Language' }, { name: 'Spring Boot', category: 'Framework' },
    { name: 'AWS', category: 'Cloud' }, { name: 'Python', category: 'Language' }, { name: 'Django', category: 'Framework' },
    { name: 'Selenium', category: 'Testing' }, { name: 'Docker', category: 'DevOps' }, { name: 'Kubernetes', category: 'DevOps' },
    { name: 'Redis', category: 'Database' }, { name: 'REST API', category: 'Tool' }, { name: 'SQL', category: 'Database' },
  ];
  for (const s of skillList) await prisma.skill.upsert({ where: { name: s.name }, update: {}, create: s });
  const skillsDb = await prisma.skill.findMany();
  const sid = (name: string) => skillsDb.find((s) => s.name === name)!.id;

  // Assign skills to employees
  const empSkillData: Array<{ empId: string; skills: Array<{ name: string; level: number; years: number }> }> = [
    { empId: dev1.id, skills: [{ name: 'React', level: 4, years: 3 }, { name: 'Node.js', level: 4, years: 3 }, { name: 'TypeScript', level: 4, years: 2 }, { name: 'PostgreSQL', level: 3, years: 2 }, { name: 'REST API', level: 4, years: 3 }] },
    { empId: dev2.id, skills: [{ name: 'Java', level: 5, years: 4 }, { name: 'Spring Boot', level: 4, years: 3 }, { name: 'AWS', level: 3, years: 2 }, { name: 'SQL', level: 4, years: 4 }, { name: 'Docker', level: 3, years: 2 }] },
    { empId: dev3.id, skills: [{ name: 'Python', level: 4, years: 2 }, { name: 'Django', level: 3, years: 2 }, { name: 'REST API', level: 3, years: 2 }, { name: 'SQL', level: 3, years: 2 }] },
    { empId: (await prisma.employee.findUniqueOrThrow({ where: { email: 'pooja@adrs.com' } })).id, skills: [{ name: 'Selenium', level: 4, years: 3 }, { name: 'REST API', level: 3, years: 2 }, { name: 'SQL', level: 2, years: 1 }] },
    { empId: tl.id, skills: [{ name: 'React', level: 5, years: 5 }, { name: 'Node.js', level: 4, years: 4 }, { name: 'TypeScript', level: 5, years: 4 }, { name: 'PostgreSQL', level: 4, years: 4 }, { name: 'Docker', level: 4, years: 3 }, { name: 'Kubernetes', level: 3, years: 2 }] },
    { empId: mgr.id, skills: [{ name: 'REST API', level: 3, years: 5 }, { name: 'AWS', level: 4, years: 4 }, { name: 'Docker', level: 3, years: 3 }, { name: 'TypeScript', level: 3, years: 3 }] },
  ];
  for (const { empId, skills } of empSkillData) {
    for (const s of skills) {
      await prisma.employeeSkill.upsert({ where: { empId_skillId: { empId, skillId: sid(s.name) } }, update: {}, create: { empId, skillId: sid(s.name), level: s.level, years: s.years } });
    }
  }

  // Certifications
  await prisma.certification.createMany({ data: [
    { empId: dev1.id, name: 'AWS Certified Developer – Associate', issuer: 'Amazon Web Services', issuedOn: addDays(t0, -300), expiry: addDays(t0, 765), credentialId: 'AWS-DA-2024-9871', verified: true },
    { empId: dev2.id, name: 'Oracle Certified Professional – Java SE 11', issuer: 'Oracle', issuedOn: addDays(t0, -500), expiry: addDays(t0, 865), credentialId: 'OCP-J11-5544', verified: true },
    { empId: dev2.id, name: 'AWS Certified Solutions Architect', issuer: 'Amazon Web Services', issuedOn: addDays(t0, -120), expiry: addDays(t0, 1095), credentialId: 'AWS-SAA-7823', verified: false },
    { empId: tl.id, name: 'Google Professional Cloud Architect', issuer: 'Google', issuedOn: addDays(t0, -200), expiry: addDays(t0, 525), credentialId: 'GCP-PCA-3301', verified: true },
    { empId: dev3.id, name: 'Python Institute PCEP', issuer: 'Python Institute', issuedOn: addDays(t0, -60), expiry: addDays(t0, 1065), credentialId: 'PCEP-2026-0442', verified: false },
    { empId: (await prisma.employee.findUniqueOrThrow({ where: { email: 'pooja@adrs.com' } })).id, name: 'ISTQB Foundation Level', issuer: 'ISTQB', issuedOn: addDays(t0, -400), expiry: null, credentialId: 'ISTQB-FL-8810', verified: true },
  ]});
  console.log('  skills & certifications: seeded');

  // ---- referrals ----
  await prisma.referral.createMany({ data: [
    { referrerId: dev1.id, candidateName: 'Arjun Mehta', email: 'arjun.m@gmail.com', phone: '9900112233', requisitionId: req1.id, notes: 'Ex-colleague from previous company, strong React skills', status: 'INTERVIEW', bonus: 25000, bonusPaid: false },
    { referrerId: dev2.id, candidateName: 'Priya Sharma', email: 'priya.s@gmail.com', phone: '9900334455', notes: 'College friend, Java developer with 4 years exp', status: 'SCREENING', bonus: 20000, bonusPaid: false },
    { referrerId: tl.id, candidateName: 'Karan Patel', email: 'karan.p@gmail.com', requisitionId: req1.id, notes: 'Open source contributor, saw his GitHub', status: 'HIRED', bonus: 25000, bonusPaid: true },
    { referrerId: mgr.id, candidateName: 'Riya Joshi', email: 'riya.j@gmail.com', notes: 'DevOps engineer, strong k8s background', status: 'SUBMITTED' },
  ]});
  console.log('  referrals: 4 seeded');

  // ---- variable payroll inputs (incentives for PREV month) ----
  await prisma.payrollInput.createMany({ data: [
    { period: PREV, empId: dev1.id, kind: 'EARNING', name: 'Performance bonus', amount: 15000 },
    { period: PREV, empId: dev2.id, kind: 'EARNING', name: 'Performance bonus', amount: 10000 },
    { period: PREV, empId: tl.id, kind: 'EARNING', name: 'Team excellence award', amount: 20000 },
    { period: PREV, empId: mgr.id, kind: 'EARNING', name: 'Delivery incentive', amount: 30000 },
    { period: LAST, empId: dev1.id, kind: 'EARNING', name: 'Sprint completion bonus', amount: 8000 },
    { period: LAST, empId: dev2.id, kind: 'EARNING', name: 'Sprint completion bonus', amount: 8000 },
    { period: LAST, empId: dev3.id, kind: 'DEDUCTION', name: 'Tool licence recovery', amount: 1200 },
  ]});
  console.log('  payroll inputs: seeded');

  // ---- more assets (issued to more employees) ----
  const pooja = await prisma.employee.findUniqueOrThrow({ where: { email: 'pooja@adrs.com' } });
  const hrExec = await prisma.employee.findUniqueOrThrow({ where: { email: 'hr.exec@adrs.com' } });
  await prisma.asset.createMany({ data: [
    { category: 'Laptop', name: 'Dell Latitude 5540', serial: 'DL5540-0022', status: 'ISSUED', assignedToId: dev2.id, issuedOn: dev2.doj, acknowledged: true, warrantyTill: addDays(t0, 550) },
    { category: 'Laptop', name: 'HP EliteBook 840', serial: 'HP840-0033', status: 'ISSUED', assignedToId: dev3.id, issuedOn: dev3.doj, acknowledged: false, warrantyTill: addDays(t0, 300) },
    { category: 'Laptop', name: 'MacBook Pro M3', serial: 'MBP-M3-0044', status: 'ISSUED', assignedToId: tl.id, issuedOn: tl.doj, acknowledged: true, warrantyTill: addDays(t0, 900) },
    { category: 'Laptop', name: 'Lenovo ThinkPad E14', serial: 'TPE14-0055', status: 'ISSUED', assignedToId: mgr.id, issuedOn: mgr.doj, acknowledged: true, warrantyTill: addDays(t0, 400) },
    { category: 'Laptop', name: 'Dell Inspiron 15', serial: 'DINS15-0066', status: 'ISSUED', assignedToId: pooja.id, issuedOn: pooja.doj, acknowledged: true, warrantyTill: addDays(t0, 200) },
    { category: 'Laptop', name: 'Asus Zenbook 14', serial: 'AZ14-0077', status: 'ISSUED', assignedToId: hrExec.id, issuedOn: hrExec.doj, acknowledged: true, warrantyTill: addDays(t0, 480) },
    { category: 'Monitor', name: 'Dell 27" 4K Monitor', serial: 'D27-4K-001', status: 'ISSUED', assignedToId: dev1.id, issuedOn: dev1.doj, acknowledged: true, warrantyTill: addDays(t0, 800) },
    { category: 'Monitor', name: 'LG UltraWide 34"', serial: 'LG34-UW-002', warrantyTill: addDays(t0, 700) },
    { category: 'Mobile', name: 'Samsung Galaxy S23', serial: 'SGS23-001', status: 'ISSUED', assignedToId: mgr.id, issuedOn: mgr.doj, acknowledged: true },
    { category: 'Accessory', name: 'Logitech MX Keys keyboard', serial: 'LMX-KB-001' },
    { category: 'Accessory', name: 'Jabra Evolve 65 headset', serial: 'JAB65-001', status: 'ISSUED', assignedToId: tl.id, issuedOn: tl.doj, acknowledged: true },
  ]});
  console.log('  assets: 11 more seeded');

  // ---- more performance goals (all employees) ----
  const goalsData = [
    { empId: dev2.id, cycle: `${cy}-H2`, title: 'Complete AWS Solutions Architect certification', weight: 30, progress: 65 },
    { empId: dev2.id, cycle: `${cy}-H2`, title: 'Migrate order service to microservices', weight: 40, progress: 20 },
    { empId: dev3.id, cycle: `${cy}-H2`, title: 'Complete probation successfully with 0 critical bugs', weight: 50, progress: 70 },
    { empId: dev3.id, cycle: `${cy}-H2`, title: 'Learn React and contribute to frontend', weight: 30, progress: 40 },
    { empId: tl.id, cycle: `${cy}-H2`, title: 'Deliver ECOM project Sprint 3 on time', weight: 40, progress: 60 },
    { empId: tl.id, cycle: `${cy}-H2`, title: 'Mentor 2 junior developers to senior level', weight: 30, progress: 50 },
    { empId: tl.id, cycle: `${cy}-H2`, title: 'Achieve 95%+ sprint velocity', weight: 30, progress: 80 },
    { empId: mgr.id, cycle: `${cy}-H2`, title: 'On-board 2 new hires into Engineering', weight: 25, progress: 50 },
    { empId: mgr.id, cycle: `${cy}-H2`, title: 'Zero SLA breaches on Acme contract', weight: 40, progress: 90 },
    { empId: hrHead.id, cycle: `${cy}-H2`, title: 'Reduce time-to-hire to under 30 days', weight: 50, progress: 60 },
    { empId: hrHead.id, cycle: `${cy}-H2`, title: 'Complete payroll automation rollout', weight: 50, progress: 85 },
    { empId: dev1.id, cycle: `${cy}-H1`, title: 'Migrate frontend to TypeScript', weight: 30, progress: 100, selfRating: 5, managerRating: 4 },
    { empId: dev2.id, cycle: `${cy}-H1`, title: 'Set up CI/CD pipeline', weight: 40, progress: 100, selfRating: 4, managerRating: 4 },
  ];
  for (const g of goalsData) await prisma.goal.create({ data: g });
  console.log('  goals: seeded for all key employees');

  // ---- more helpdesk tickets (variety) ----
  const rahulUser = await prisma.user.findUniqueOrThrow({ where: { employeeId: dev1.id } });
  const snehaUser = await prisma.user.findUniqueOrThrow({ where: { employeeId: dev2.id } });
  const poojaUser = await prisma.user.findUniqueOrThrow({ where: { employeeId: pooja.id } });
  await prisma.ticket.createMany({ data: [
    { raisedById: rahulUser.id, category: 'Payroll', priority: 'MEDIUM', subject: 'TDS deduction seems incorrect for October', body: 'My TDS for October looks higher than expected. Requesting a review of my tax calculations.', status: 'IN_PROGRESS', slaDue: new Date(Date.now() + 24 * 3600_000) },
    { raisedById: snehaUser.id, category: 'Admin', priority: 'LOW', subject: 'Request for official address proof letter', body: 'I need an official letter stating my employment and address for bank loan application.', status: 'OPEN', slaDue: new Date(Date.now() + 72 * 3600_000) },
    { raisedById: poojaUser.id, category: 'IT', priority: 'MEDIUM', subject: 'Need access to staging environment', body: 'QA testing requires direct access to the staging server. Please provide credentials.', status: 'RESOLVED', resolvedAt: new Date(Date.now() - 2 * 3600_000), slaDue: new Date(Date.now() - 1 * 3600_000) },
    { raisedById: rahulUser.id, category: 'HR', priority: 'LOW', subject: 'Work from home policy clarification', body: 'Can I work from home more than 2 days per week if my manager approves? Need clarity on the policy.', status: 'CLOSED', resolvedAt: new Date(Date.now() - 86400_000), slaDue: new Date(Date.now() - 86400_000) },
  ]});
  console.log('  helpdesk tickets: 4 more seeded');

  // ---- exit case (one employee resigned) ----
  // Create a fictitious resigned employee for exit demo
  const exitEmpData = await mk({ name: 'Ritesh Nair', email: 'ritesh@adrs.com', dept: 'Engineering', desig: 'Software Engineer', doj: '2022-03-14', mgr: tl.id, ctc: 720000, skills: 'Angular, Java', gender: 'M' });
  await prisma.exitCase.create({ data: {
    empId: exitEmpData.id,
    resignDate: addDays(t0, -20),
    lastWorkingDay: addDays(t0, 10),
    status: 'CLEARANCE',
    reason: 'Better opportunity abroad',
    clearance: JSON.stringify([
      { item: 'Laptop return', done: true },
      { item: 'Access revocation (IT)', done: true },
      { item: 'Knowledge transfer', done: false },
      { item: 'F&F calculation (Finance)', done: false },
      { item: 'NOC from manager', done: false },
    ]),
  }});
  await prisma.employee.update({ where: { id: exitEmpData.id }, data: { status: 'NOTICE', exitDate: addDays(t0, 10) } });
  console.log('  exit case: seeded');

  // ---- invoice (from client-approved timesheets) ----
  await prisma.invoice.create({ data: { clientId: acme.id, contractId: contract.id, period: PREV, hours: 160, amount: 288000, status: 'SENT' } });
  await prisma.invoice.create({ data: { clientId: acme.id, contractId: contract.id, period: LAST, hours: 80, amount: 144000, status: 'DRAFT' } });
  console.log('  invoices: 2 seeded');

  // ---- more work logs for other employees (compliance view) ----
  const poojaEmp = await prisma.employee.findUniqueOrThrow({ where: { email: 'pooja@adrs.com' } });
  const extraLogDays = eachDay(addDays(t0, -10), addDays(t0, -1)).filter((d) => ![0, 6].includes(dow(d)) && !hset.has(d));
  for (const d of extraLogDays.slice(0, 8)) {
    const att = await prisma.attendanceDay.findUnique({ where: { empId_date: { empId: poojaEmp.id, date: d } } });
    if (!att) continue;
    await prisma.workLog.create({ data: { empId: poojaEmp.id, date: d, activity: 'TASK', hours: 7.5, description: 'Regression testing for ECOM sprint 3 features', billable: false, status: d < addDays(t0, -3) ? 'APPROVED' : 'SUBMITTED', reviewedBy: d < addDays(t0, -3) ? 'tl@adrs.com' : null } });
  }
  for (const d of extraLogDays.slice(0, 6)) {
    const att = await prisma.attendanceDay.findUnique({ where: { empId_date: { empId: dev3.id, date: d } } });
    if (!att) continue;
    await prisma.workLog.create({ data: { empId: dev3.id, date: d, activity: 'TASK', hours: 8, description: 'Internal API docs update and Python service development', billable: false, status: d < addDays(t0, -4) ? 'APPROVED' : 'SUBMITTED', reviewedBy: d < addDays(t0, -4) ? 'tl@adrs.com' : null } });
  }
  console.log('  extra work logs: seeded for pooja, aman');

  // ---- candidate feedback / client feedback ----
  await prisma.clientFeedback.createMany({ data: [
    { clientId: acme.id, empId: dev1.id, rating: 5, comment: 'Excellent delivery on payment gateway integration, well ahead of schedule.' },
    { clientId: acme.id, empId: dev2.id, rating: 4, comment: 'Good work on backend APIs, minor delays on order service but communicated well.' },
    { clientId: acme.id, empId: tl.id, rating: 5, comment: 'Anita is a great tech lead — proactive, organized, and always prepared.' },
  ]});
  console.log('  client feedback: 3 seeded');

  // ---- additional reimbursements (more employees) ----
  await call('pooja@adrs.com', 'POST', '/reimbursements', { category: 'Internet', amount: 1500, description: 'Broadband reimbursement for WFH — October' });
  await call('aman@adrs.com', 'POST', '/reimbursements', { category: 'Transport', amount: 850, description: 'Auto fare to client office for onboarding' });
  await call('tl@adrs.com', 'POST', '/reimbursements', { category: 'Software', amount: 4800, description: 'JetBrains IntelliJ license annual renewal' });
  console.log('  extra reimbursements: 3 more seeded');

  server.close();
  await prisma.auditLog.deleteMany({ where: { userEmail: null } });
  console.log(`\nSeeded. All demo accounts use password: ${DEMO_PASSWORD}`);
  console.log(`  Open payroll month for live demo: ${LAST} (lock attendance -> create run -> preview ...)`);
  console.log('  Accounts: admin@ viewer@ it@ hr.head@ hr.exec@ recruiter@ payroll@ finance@ manager@ tl@ rahul@ sneha@ aman@ pooja@adrs.com, client.admin@ client.approver@acme.com');
  void monthRange;
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
