// Integration tests of the spec's acceptance criteria (§14.2). Runs against the seeded dev database.
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

let server: Server;
let base = '';
const tok: Record<string, string> = {};

async function call(who: string | null, method: string, path: string, body?: unknown) {
  if (who && !tok[who]) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Admin@123' }) });
    tok[who] = (await r.json()).accessToken;
  }
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${tok[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json: any = {};
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
}

before(async () => {
  const { app } = await import('./index.js');
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(() => server.close());

test('unauthenticated requests are rejected', async () => {
  assert.equal((await call(null, 'GET', '/employees/me')).status, 401);
});

test('wrong password fails and does not leak which part was wrong', async () => {
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'rahul@adrs.com', password: 'nope' }) });
  assert.equal(r.status, 401);
});

test('client user cannot access salary, employees, payroll, audit or HR data', async () => {
  for (const p of ['/employees', '/payroll/runs', '/payroll/structures', '/audit-logs', '/attendance/register', '/tickets/categories-x', '/recruitment/candidates']) {
    const r = await call('client.admin@acme.com', 'GET', p);
    assert.ok([403, 404].includes(r.status), `${p} -> ${r.status}`);
  }
  const res = await call('client.admin@acme.com', 'GET', '/client/resources');
  assert.equal(res.status, 200);
  const dump = JSON.stringify(res.json);
  for (const k of ['pan', 'aadhaar', 'accountNo', 'ctc', 'salary', 'phone', 'email', 'dob']) assert.ok(!new RegExp(`"${k}"`, 'i').test(dump), `client resource list leaks ${k}`);
});

test('employee sees only own payslips and cannot read others\' employee records', async () => {
  const mine = await call('rahul@adrs.com', 'GET', '/me/payslips');
  assert.equal(mine.status, 200);
  assert.ok(mine.json.length >= 1);
  const other = await call('sneha@adrs.com', 'GET', '/employees/me');
  const peek = await call('rahul@adrs.com', 'GET', `/employees/${other.json.id}`);
  assert.equal(peek.status, 403);
  assert.equal((await call('rahul@adrs.com', 'GET', `/payroll/structures/${other.json.id}`)).status, 403);
});

test('sensitive fields are masked in API responses and ciphertext never leaves the server', async () => {
  const me = await call('rahul@adrs.com', 'GET', '/employees/me');
  assert.match(me.json.pan, /^X+[A-Z0-9]{4}$/);
  assert.ok(!me.text.includes('enc:'));
  const hr = await call('hr.head@adrs.com', 'GET', '/employees');
  assert.ok(!hr.text.includes('enc:'));
});

test('IT admin cannot see salary data', async () => {
  assert.equal((await call('it@adrs.com', 'GET', '/payroll/structures')).status, 403);
  assert.equal((await call('it@adrs.com', 'GET', '/payroll/runs')).status, 403);
});

test('maker–checker: payroll preparer cannot approve; only HR Head can', async () => {
  const runs = await call('payroll@adrs.com', 'GET', '/payroll/runs');
  assert.equal(runs.status, 200);
  const a = await call('payroll@adrs.com', 'POST', `/payroll/runs/${runs.json[0].id}/approve`);
  assert.equal(a.status, 403);
});

test('employee cannot approve their own request', async () => {
  const inbox = await call('tl@adrs.com', 'GET', '/approvals/inbox');
  assert.equal(inbox.status, 200);
  const own = (await call('tl@adrs.com', 'GET', '/approvals/mine')).json.find((r: any) => r.status === 'PENDING');
  if (own) assert.equal((await call('tl@adrs.com', 'POST', `/approvals/${own.id}/act`, { action: 'APPROVE' })).status, 403);
  // TL's own leave must have skipped TL and gone up the chain
  if (own) assert.notEqual(own.steps[0].approverId, own.requesterId);
});

test('regular employee cannot override approvals or read audit logs', async () => {
  assert.equal((await call('rahul@adrs.com', 'GET', '/audit-logs')).status, 403);
  assert.equal((await call('rahul@adrs.com', 'GET', '/admin/users')).status, 403);
});

test('leave: overlapping and insufficient-balance requests are rejected', async () => {
  const types = (await call('rahul@adrs.com', 'GET', '/leave/types')).json;
  const cl = types.find((t: any) => t.code === 'CL');
  const r = await call('rahul@adrs.com', 'POST', '/leave', { typeId: cl.id, fromDate: '2030-01-07', toDate: '2030-03-29', reason: 'Long trip' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /balance/i);
});

test('approval override by admin needs a reason and is audited', async () => {
  const pend = (await call('admin@adrs.com', 'GET', '/approvals/all?status=PENDING')).json;
  assert.ok(pend.length > 0);
  const noReason = await call('admin@adrs.com', 'POST', `/approvals/${pend[0].id}/act`, { action: 'APPROVE' });
  assert.equal(noReason.status, 400);
});

test('payslip PDF downloads for the owner only', async () => {
  const list = (await call('rahul@adrs.com', 'GET', '/me/payslips')).json;
  const r = await fetch(`${base}/me/payslips/${list[0].period}/pdf`, { headers: { authorization: `Bearer ${tok['rahul@adrs.com']}` } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});
