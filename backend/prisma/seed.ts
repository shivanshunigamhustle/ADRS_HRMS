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
    'asset', 'candidate', 'requisition', 'goal', 'exitCase', 'onboardingTask', 'employeeDocument', 'lifecycleEvent', 'teamMember', 'team', 'user', 'client', 'employee', 'department', 'designation', 'holiday', 'approvalRule', 'setting'] as const;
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
    await prisma.user.create({ data: { email: p.email, passwordHash: pwHash, role: p.role ?? 'EMPLOYEE', employeeId: e.id, status: 'ACTIVE' } });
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
  try { await call('tl@adrs.com', 'POST', '/leave', { typeId: (await prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } })).id, fromDate: addDays(mon, 14), toDate: addDays(mon, 14), reason: 'Personal work', halfDay: false }); } catch { /* skip if no balance */ }
  const nm = (await call('aman@adrs.com', 'GET', `/attendance/month?month=${LAST}`)).days.find((d: any) => d.status === 'NOT_MARKED');
  if (nm) await call('aman@adrs.com', 'POST', '/attendance/regularise', { date: nm.date, reason: 'Was at client location, forgot to check in' });
  server.close();
  await prisma.auditLog.deleteMany({ where: { userEmail: null } });
  console.log(`\nSeeded. All demo accounts use password: ${DEMO_PASSWORD}`);
  console.log(`  Open payroll month for live demo: ${LAST} (lock attendance -> create run -> preview ...)`);
  console.log('  Accounts: admin@ viewer@ it@ hr.head@ hr.exec@ recruiter@ payroll@ finance@ manager@ tl@ rahul@ sneha@ aman@ pooja@adrs.com, client.admin@ client.approver@acme.com');
  void monthRange;
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
