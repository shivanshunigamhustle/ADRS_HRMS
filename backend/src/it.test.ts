// IT-company modules: projects/sprints, skills, certifications, referrals, IT role catalogue (runs on the seeded test DB)
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

let server: Server;
let base = '';
const tok: Record<string, string> = {};
async function call(who: string, method: string, path: string, body?: unknown) {
  if (!tok[who]) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Admin@123' }) });
    tok[who] = (await r.json()).accessToken;
  }
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${tok[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
}
before(async () => {
  const { app } = await import('./index.js');
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(() => server.close());

let projectId = '', sprintId = '', sprint2 = '', taskA = '', taskB = '', rahul = '', tl = '', pooja = '';

test('standard IT departments and roles can be added, idempotently', async () => {
  const a = await call('hr.head@adrs.com', 'POST', '/org/seed-it-roles');
  assert.equal(a.status, 200);
  assert.ok(a.json.designationsAdded > 20);
  const b = await call('hr.head@adrs.com', 'POST', '/org/seed-it-roles');
  assert.equal(b.json.designationsAdded, 0);
  assert.equal(b.json.departmentsAdded, 0);
  const d = (await call('hr.head@adrs.com', 'GET', '/org/designations')).json.map((x: any) => x.name);
  for (const n of ['DevOps Engineer', 'QA Engineer', 'Data Scientist', 'Site Reliability Engineer', 'UI/UX Designer', 'Technical Architect']) assert.ok(d.includes(n), n);
  assert.equal((await call('rahul@adrs.com', 'POST', '/org/seed-it-roles')).status, 403);
});

test('manager creates a project; plain employee cannot', async () => {
  rahul = (await call('rahul@adrs.com', 'GET', '/employees/me')).json.id;
  tl = (await call('tl@adrs.com', 'GET', '/employees/me')).json.id;
  pooja = (await call('pooja@adrs.com', 'GET', '/employees/me')).json.id;
  assert.equal((await call('rahul@adrs.com', 'POST', '/projects', { name: 'Nope', type: 'INTERNAL' })).status, 403);
  const client = (await call('hr.head@adrs.com', 'GET', '/clients')).json[0];
  const bad = await call('tl@adrs.com', 'POST', '/projects', { name: 'No client', type: 'CLIENT' });
  assert.equal(bad.status, 400);
  const r = await call('tl@adrs.com', 'POST', '/projects', { name: 'Checkout Revamp', code: 'chk', type: 'CLIENT', clientId: client.id, managerId: tl, techStack: 'React, Node' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'CHK');
  projectId = r.json.id;
  assert.equal((await call('tl@adrs.com', 'POST', '/projects', { name: 'Dup', code: 'CHK', type: 'INTERNAL' })).status, 400);
});

test('only team members (and HR) can see a project', async () => {
  assert.equal((await call('pooja@adrs.com', 'GET', `/projects/${projectId}`)).status, 403);
  assert.equal((await call('rahul@adrs.com', 'GET', `/projects/${projectId}`)).status, 403);
  assert.equal((await call('tl@adrs.com', 'POST', `/projects/${projectId}/members`, { empId: rahul, role: 'Backend Developer', allocPct: 80 })).status, 200);
  assert.equal((await call('rahul@adrs.com', 'GET', `/projects/${projectId}`)).status, 200);
  assert.equal((await call('hr.head@adrs.com', 'GET', `/projects/${projectId}`)).status, 200);
  assert.equal((await call('client.admin@acme.com', 'GET', '/projects')).status, 403);
  const mine = (await call('pooja@adrs.com', 'GET', '/projects')).json;
  assert.ok(!mine.some((p: any) => p.id === projectId));
});

test('sprint lifecycle: one active at a time, close returns unfinished work to backlog', async () => {
  const s1 = await call('tl@adrs.com', 'POST', `/projects/${projectId}/sprints`, { name: 'Sprint 1', startDate: '2026-12-01', endDate: '2026-12-14', goal: 'Payments' });
  sprintId = s1.json.id;
  sprint2 = (await call('tl@adrs.com', 'POST', `/projects/${projectId}/sprints`, { name: 'Sprint 2', startDate: '2026-12-15', endDate: '2026-12-28' })).json.id;
  assert.equal((await call('tl@adrs.com', 'POST', `/projects/${projectId}/sprints`, { name: 'Bad', startDate: '2026-12-10', endDate: '2026-12-01' })).status, 400);
  const a = await call('tl@adrs.com', 'POST', '/tasks', { title: 'Payment gateway API', assigneeId: rahul, projectId, sprintId, storyPoints: 8, kind: 'STORY' });
  const b = await call('tl@adrs.com', 'POST', '/tasks', { title: 'Fix rounding bug', assigneeId: rahul, projectId, sprintId, storyPoints: 3, kind: 'BUG' });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  taskA = a.json.id; taskB = b.json.id;
  assert.equal((await call('tl@adrs.com', 'POST', '/tasks', { title: 'Wrong sprint', assigneeId: rahul, projectId: 'x'.repeat(5), sprintId })).status, 400);
  assert.equal((await call('tl@adrs.com', 'PATCH', `/sprints/${sprintId}`, { status: 'ACTIVE' })).status, 200);
  assert.equal((await call('tl@adrs.com', 'PATCH', `/sprints/${sprint2}`, { status: 'ACTIVE' })).status, 400, 'second active sprint must be refused');
  // complete one item, close sprint -> the other returns to backlog
  assert.equal((await call('tl@adrs.com', 'PATCH', `/tasks/${taskA}/status`, { status: 'COMPLETED' })).status, 200);
  const close = await call('tl@adrs.com', 'PATCH', `/sprints/${sprintId}`, { status: 'CLOSED' });
  assert.equal(close.json.movedToBacklog, 1);
  const d = (await call('tl@adrs.com', 'GET', `/projects/${projectId}`)).json;
  assert.ok(d.backlog.some((t: any) => t.id === taskB));
  const s = d.sprints.find((x: any) => x.id === sprintId);
  assert.equal(s.donePoints, 8);
  // plan the bug into sprint 2 via planning endpoint; a closed sprint is refused
  assert.equal((await call('tl@adrs.com', 'PATCH', `/tasks/${taskB}/planning`, { sprintId })).status, 400);
  assert.equal((await call('tl@adrs.com', 'PATCH', `/tasks/${taskB}/planning`, { sprintId: sprint2, storyPoints: 5 })).status, 200);
  assert.equal((await call('rahul@adrs.com', 'PATCH', `/tasks/${taskB}/planning`, { storyPoints: 99 })).status, 403, 'plain member cannot re-plan');
});

test('skills: save, search by required skills with free capacity', async () => {
  const skills = (await call('rahul@adrs.com', 'GET', '/skills')).json;
  assert.ok(skills.length > 30);
  const react = skills.find((s: any) => s.name === 'React'), aws = skills.find((s: any) => s.name === 'AWS');
  const save = await call('rahul@adrs.com', 'PUT', '/skills/mine', { skills: [{ skillId: react.id, level: 5, years: 4 }, { skillId: aws.id, level: 3, years: 2 }] });
  assert.equal(save.status, 200);
  assert.equal(save.json.length, 2);
  assert.equal((await call('rahul@adrs.com', 'PUT', '/skills/mine', { skills: [{ skillId: react.id, level: 9 }] })).status, 400);
  const dup = await call('rahul@adrs.com', 'POST', '/skills', { name: 'react' });
  assert.equal(dup.json.id, react.id, 'case-insensitive de-duplication');
  const find = (await call('hr.head@adrs.com', 'GET', '/skills/search?skills=React,AWS&minLevel=3')).json;
  assert.ok(find.some((p: any) => p.id === rahul));
  const strict = (await call('hr.head@adrs.com', 'GET', '/skills/search?skills=React,AWS&minLevel=4')).json;
  assert.ok(!strict.some((p: any) => p.id === rahul), 'AWS level 3 must fail minLevel 4');
  assert.equal((await call('rahul@adrs.com', 'GET', '/skills/search?skills=React')).status, 403);
  assert.equal((await call('pooja@adrs.com', 'GET', `/employees/${rahul}/skills`)).status, 403);
});

test('certifications: expiry flags, verification, ownership', async () => {
  const past = await call('rahul@adrs.com', 'POST', '/certifications', { name: 'AWS SAA', issuer: 'Amazon', issuedOn: '2020-01-01', expiry: '2023-01-01' });
  assert.equal(past.status, 200);
  assert.equal((await call('rahul@adrs.com', 'POST', '/certifications', { name: 'Bad dates', issuedOn: '2024-01-01', expiry: '2023-01-01' })).status, 400);
  const list = (await call('rahul@adrs.com', 'GET', '/certifications')).json;
  assert.equal(list.find((c: any) => c.id === past.json.id).expired, true);
  assert.equal((await call('rahul@adrs.com', 'POST', `/certifications/${past.json.id}/verify`)).status, 403);
  assert.equal((await call('hr.exec@adrs.com', 'POST', `/certifications/${past.json.id}/verify`)).status, 200);
  assert.equal((await call('rahul@adrs.com', 'DELETE', `/certifications/${past.json.id}`)).status, 403, 'verified certs are HR-only to delete');
  assert.equal((await call('pooja@adrs.com', 'GET', '/certifications?scope=all')).json.some((c: any) => c.id === past.json.id), false);
});

test('referrals: duplicates refused, status by recruiter, bonus by HR Head only', async () => {
  const r = await call('rahul@adrs.com', 'POST', '/referrals', { candidateName: 'Kiran Rao', email: 'kiran@example.com' });
  assert.equal(r.status, 200);
  assert.equal((await call('sneha@adrs.com', 'POST', '/referrals', { candidateName: 'Kiran Again', email: 'KIRAN@example.com' })).status, 400);
  assert.equal((await call('rahul@adrs.com', 'PATCH', `/referrals/${r.json.id}`, { status: 'HIRED' })).status, 403);
  assert.equal((await call('recruiter@adrs.com', 'PATCH', `/referrals/${r.json.id}`, { status: 'HIRED' })).status, 200);
  assert.equal((await call('recruiter@adrs.com', 'PATCH', `/referrals/${r.json.id}`, { bonus: 20000 })).status, 403);
  assert.equal((await call('hr.head@adrs.com', 'PATCH', `/referrals/${r.json.id}`, { bonus: 20000 })).status, 200);
  assert.equal((await call('sneha@adrs.com', 'GET', '/referrals?scope=all')).json.some((x: any) => x.id === r.json.id), false, 'employees only see their own');
});

test('IT reports run', async () => {
  for (const k of ['project-summary', 'sprint-velocity', 'skill-matrix', 'certification-expiry', 'referrals']) {
    const x = await call('hr.head@adrs.com', 'GET', `/reports/${k}`);
    assert.equal(x.status, 200, k);
    assert.ok(Array.isArray(x.json.rows), k);
  }
});

test('new joiners get the IT onboarding checklist', async () => {
  const dept = (await call('hr.head@adrs.com', 'GET', '/org/departments')).json[0];
  const r = await call('hr.head@adrs.com', 'POST', '/employees', { name: 'New Dev', email: 'newdev@adrs.com', doj: '2026-12-01', role: 'EMPLOYEE', departmentId: dept.id });
  assert.equal(r.status, 200);
  const tasks = (await call('hr.head@adrs.com', 'GET', '/onboarding?all=1')).json.filter((t: any) => t.employee?.id === r.json.employee.id).map((t: any) => t.title).join('|');
  for (const w of ['VPN', 'Git', 'NDA', 'information-security']) assert.ok(tasks.includes(w), w);
});
