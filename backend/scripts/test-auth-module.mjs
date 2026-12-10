// Local smoke test for the new Auth & Access Control module.
// Run: node scripts/test-auth-module.mjs
const BASE = 'http://localhost:4000/api/v1';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ok ${name}`); } else { fail++; console.log(`FAIL ${name} ${extra}`); } };

const j = (r) => r.json();
async function post(path, body, tok) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body ?? {}) });
  return { status: r.status, data: await j(r).catch(() => ({})) };
}
async function put(path, body, tok) {
  const r = await fetch(BASE + path, { method: 'PUT', headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, data: await j(r).catch(() => ({})) };
}
const get = async (path, tok) => (await fetch(BASE + path, { headers: tok ? { authorization: `Bearer ${tok}` } : {} })).json();

console.log('1. setup / sign in as Super Admin');
const st0 = await get('/auth/setup-status');
let su;
if (st0.needsSetup) {
  su = await post('/auth/setup', { companyName: 'ADRS', email: 'admin@adrs.test', password: 'Admin@12345' });
  ok('setup returns session', su.status === 200 && su.data.accessToken, JSON.stringify(su.data));
} else {
  su = await post('/auth/login', { email: 'admin@adrs.test', password: 'Admin@12345' });
  ok('existing admin signs in', su.status === 200 && su.data.accessToken, JSON.stringify(su.data));
  if (su.data.mfaRequired) {
    const c = await post('/auth/mfa/email-code', { mfaToken: su.data.mfaToken });
    const v = await post('/auth/mfa/verify', { mfaToken: su.data.mfaToken, code: c.data.devCode });
    su = { status: v.status, data: v.data };
    ok('admin MFA login completes', v.status === 200 && v.data.accessToken, JSON.stringify(v.data).slice(0, 120));
    const cd = await post('/auth/mfa/email-code', {}, v.data.accessToken);
    await post('/auth/mfa/disable', { password: 'Admin@12345', code: cd.data.devCode }, v.data.accessToken);
  }
}
let tok = su.data.accessToken;
ok('refresh endpoint works', (await post('/auth/refresh', { refreshToken: su.data.refreshToken })).status === 200);

console.log('2. CAPTCHA appears after failed logins');
await post('/auth/login', { email: 'admin@adrs.test', password: 'wrong-password' });
await post('/auth/login', { email: 'admin@adrs.test', password: 'wrong-password' });
const blocked = await post('/auth/login', { email: 'admin@adrs.test', password: 'Admin@12345' });
ok('login blocked until captcha solved', blocked.status === 428, JSON.stringify(blocked.data));
const cap = await get('/auth/captcha');
// captcha text is unknown to the client by design; clear failures via unlock by admin
const users = await get('/admin/users', tok);
const meUser = users.find((u) => u.email === 'admin@adrs.test');
await fetch(`${BASE}/admin/users/${meUser.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: JSON.stringify({ unlock: true }) });
ok('captcha svg served', !!cap.id && cap.svg.includes('<svg'));

console.log('3. custom role builder (AD-03)');
const KEY = `HR_PAYROLL_VIEWER_${Date.now() % 100000}`;
const cr = await post('/admin/custom-roles', { key: KEY, name: 'HR & Payroll Viewer', panel: 'hr', baseRole: 'HR_EXEC', grants: ['PAYROLL_EXEC'] }, tok);
ok('custom role created', cr.status === 200 && cr.data.key === KEY, JSON.stringify(cr.data));
const vemail = `viewer${Date.now() % 100000}@adrs.test`;
const second = await post('/admin/users', { email: vemail, role: 'HR_EXEC' }, tok);
ok('second user created', second.status === 200, JSON.stringify(second.data));
const asg = await fetch(`${BASE}/admin/users/${second.data.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: JSON.stringify({ role: KEY }) });
ok('custom role assigned', asg.status === 200, await asg.text());
// the custom-role user cannot sign in (temp password mustChange) — but we can at least verify the matrix lists it
const matrix = await get('/admin/permission-matrix', tok);
ok('matrix lists custom role', (matrix.customRoles ?? []).some((r) => r.key === KEY));

console.log('4. MFA via e-mail OTP (dev mode)');
const st = await get('/auth/mfa/status', tok);
ok('mfa initially off', st.mfaEnabled === false);
const code1 = await post('/auth/mfa/email-code', {}, tok);
ok('email code issued (dev shows code)', !!(code1.data.devCode || code1.data.sent), JSON.stringify(code1.data));
const en = await post('/auth/mfa/enable', { code: code1.data.devCode || '000000' }, tok);
ok('mfa enabled with email code', en.status === 200, JSON.stringify(en.data));

console.log('5. login now requires the second factor');
const lg = await post('/auth/login', { email: 'admin@adrs.test', password: 'Admin@12345' });
ok('password alone returns MFA challenge', lg.data.mfaRequired === true && !!lg.data.mfaToken, JSON.stringify(lg.data));
const code2 = await post('/auth/mfa/email-code', { mfaToken: lg.data.mfaToken });
ok('email code sent mid-login', !!(code2.data.devCode || code2.data.sent));
const bad = await post('/auth/mfa/verify', { mfaToken: lg.data.mfaToken, code: '000000' });
ok('wrong code rejected', bad.status === 401);
const good = await post('/auth/mfa/verify', { mfaToken: lg.data.mfaToken, code: code2.data.devCode });
ok('correct code completes login', good.status === 200 && !!good.data.accessToken, JSON.stringify(good.data).slice(0, 120));
tok = good.data.accessToken;

console.log('6. disable MFA again');
const code3 = await post('/auth/mfa/email-code', {}, tok);
const dis = await post('/auth/mfa/disable', { password: 'Admin@12345', code: code3.data.devCode }, tok);
ok('mfa disabled', dis.status === 200, JSON.stringify(dis.data));

console.log('7. TOTP setup (authenticator app path)');
const set = await post('/auth/mfa/setup', {}, tok);
ok('secret + otpauth URL returned', !!set.data.secret && set.data.otpauth.startsWith('otpauth://totp/'), JSON.stringify(set.data));
// verify TOTP math locally: recompute the current code with the same algorithm
import crypto from 'node:crypto';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32dec = (s) => { let bits = 0, value = 0; const out = []; for (const ch of s.toUpperCase().replace(/=+$/, '')) { const i = B32.indexOf(ch); if (i < 0) throw new Error('bad b32'); value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
const k = b32dec(set.data.secret);
const ctr = Math.floor(Date.now() / 1000 / 30);
const buf = Buffer.alloc(8); buf.writeUInt32BE(Math.floor(ctr / 2 ** 32), 0); buf.writeUInt32BE(ctr >>> 0, 4);
const h = crypto.createHmac('sha1', k).update(buf).digest();
const off = h[h.length - 1] & 0xf;
const totp = String((((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]) % 1e6).padStart(6, '0');
const en2 = await post('/auth/mfa/enable', { code: totp }, tok);
ok('TOTP code enables MFA', en2.status === 200, JSON.stringify(en2.data));
const code4 = await post('/auth/mfa/email-code', {}, tok);
await post('/auth/mfa/disable', { password: 'Admin@12345', code: code4.data.devCode }, tok);

console.log('8. custom role actually grants the inherited access (RBAC)');
// the viewer was created with a temp password (returned at creation) — sign in with it
const vlogin = await post('/auth/login', { email: vemail, password: second.data.tempPassword });
if (vlogin.data.mfaRequired) {
  const c = await post('/auth/mfa/email-code', { mfaToken: vlogin.data.mfaToken });
  const v = await post('/auth/mfa/verify', { mfaToken: vlogin.data.mfaToken, code: c.data.devCode });
  vlogin.data = v.data; vlogin.status = v.status;
}
ok('custom-role user signs in', vlogin.status === 200 && !!vlogin.data.accessToken, JSON.stringify(vlogin.data).slice(0, 160));
const vtok = vlogin.data.accessToken;
const payOk = await fetch(`${BASE}/payroll/inputs`, { headers: { authorization: `Bearer ${vtok}` } });
ok('inherits base HR_EXEC access (payroll inputs visible)', payOk.status === 200, `status ${payOk.status}`);
// something the role does NOT have: admin-only users list
const adminRoute = await fetch(`${BASE}/admin/users`, { headers: { authorization: `Bearer ${vtok}` } });
ok('admin access still denied (no grant)', adminRoute.status === 403, `status ${adminRoute.status}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
