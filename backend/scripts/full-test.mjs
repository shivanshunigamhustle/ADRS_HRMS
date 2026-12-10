// Full system test
const BASE = 'http://localhost:4000/api/v1';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name} ${extra}`); } };

const post = async (path, body, tok) => {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body ?? {}) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const get = async (path, tok) => {
  const r = await fetch(BASE + path, { headers: tok ? { authorization: `Bearer ${tok}` } : {} });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};

console.log('\n========================================');
console.log('   ADRS HRMS - Full System Test');
console.log('========================================\n');

// 1. HEALTH
console.log('1️⃣  Health & connectivity');
const health = await get('/health').catch(() => ({ status: 0, data: {} }));
const hData = await fetch('http://localhost:4000/api/health').then(r => r.json()).catch(() => ({}));
ok('API health check', hData.status === 'ok', JSON.stringify(hData));
ok('Frontend running', await fetch('http://localhost:5173').then(r => r.ok).catch(() => false));

// 2. AUTH
console.log('\n2️⃣  Authentication');
const cap = await get('/auth/captcha');
ok('CAPTCHA endpoint', cap.status === 200 && !!cap.data.id && cap.data.svg?.includes('<svg'));
const chars = [...(cap.data.svg || '').matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map(m => m[1]).join('');

// Login
const loginR = await post('/auth/login', { email: 'admin@adrs.com', password: 'Admin@123', captchaId: cap.data.id, captcha: chars });
let tok = loginR.data.accessToken;
// If MFA required
if (loginR.data.mfaRequired) {
  const codeR = await post('/auth/mfa/email-code', { mfaToken: loginR.data.mfaToken });
  const verR = await post('/auth/mfa/verify', { mfaToken: loginR.data.mfaToken, code: codeR.data.devCode });
  tok = verR.data.accessToken;
  ok('Login with MFA', !!tok, JSON.stringify(verR.data).slice(0, 80));
} else {
  ok('Login (admin@adrs.com)', loginR.status === 200 && !!tok, JSON.stringify(loginR.data).slice(0, 80));
}

// Refresh token
const rr = await post('/auth/refresh', { refreshToken: loginR.data.refreshToken || '' });
ok('Token refresh', rr.status === 200 && !!rr.data.accessToken, `status ${rr.status}`);

// /me endpoint
const me = await get('/auth/me', tok);
ok('/auth/me returns user', me.status === 200 && me.data.role === 'SUPER_ADMIN');

// 3. EMAIL
console.log('\n3️⃣  Email (SMTP)');
const emailStatus = await get('/admin/email-status', tok);
ok('SMTP configured', emailStatus.data.configured === true, JSON.stringify(emailStatus.data));

// Test email send
const testEmail = await post('/admin/integrations/test-email', { to: 'shubhamsen12481632@gmail.com' }, tok);
ok('Test email sent', testEmail.status === 200, JSON.stringify(testEmail.data));

// 4. ADMIN
console.log('\n4️⃣  Admin features');
const users = await get('/admin/users', tok);
ok('Users list', users.status === 200 && Array.isArray(users.data));
const saCount = users.data.filter(u => u.role === 'SUPER_ADMIN').length;
ok(`Super Admins <= 5 (found ${saCount})`, saCount <= 5);

const settings = await get('/admin/settings', tok);
ok('Settings loaded', settings.status === 200 && settings.data.companyName === 'ADRS');
ok('Company address = Jabalpur', settings.data.companyAddress?.includes('Jabalpur'));

const pending = await get('/admin/pending-users', tok);
ok('Pending logins endpoint', pending.status === 200);

const saDash = await get('/admin/sa-dashboard', tok);
ok('SA Dashboard data', saDash.status === 200 && saDash.data.totalUsers > 0, JSON.stringify(saDash.data).slice(0, 100));

// 5. EMPLOYEES
console.log('\n5️⃣  Employees');
const emps = await get('/employees', tok);
ok('Employees list', emps.status === 200 && Array.isArray(emps.data));
ok('Has employees', emps.data.length > 0, `found ${emps.data.length}`);

const dir = await get('/directory', tok);
ok('Directory endpoint', dir.status === 200);

// 6. PAYROLL
console.log('\n6️⃣  Payroll');
const runs = await get('/payroll/runs', tok);
ok('Payroll runs', runs.status === 200);
const releasedRun = (runs.data || []).find(r => r.status === 'RELEASED');
if (releasedRun) {
  ok('Has released payroll run', true, `period: ${releasedRun.period}`);
  
  // Test payslip PDF
  const pdfR = await fetch(`${BASE}/payroll/runs/${releasedRun.id}`, { headers: { authorization: `Bearer ${tok}` } });
  const runDetail = await pdfR.json();
  if (runDetail.payslips?.length > 0) {
    const slipId = runDetail.payslips[0].id;
    const pdfResp = await fetch(`${BASE}/payroll/payslip/${slipId}`, { headers: { authorization: `Bearer ${tok}` } });
    ok('Payslip PDF download', pdfResp.ok && pdfResp.headers.get('content-type')?.includes('pdf'), `status ${pdfResp.status}`);
  }
} else {
  ok('Payroll runs exist', false, 'No released run found');
}

// 7. ATTENDANCE  
console.log('\n7️⃣  Attendance & Leave');
const att = await get('/attendance/status', tok);
ok('Attendance status', att.status === 200 || att.status === 404);
const leaves = await get('/leave/types', tok);
ok('Leave types', leaves.status === 200 && Array.isArray(leaves.data));

// 8. NEW FEATURES
console.log('\n8️⃣  New features');

// Shifts
const shifts = await get('/shifts', tok);
ok('Shifts endpoint', shifts.status === 200);

// Training
const courses = await get('/training/courses', tok);
ok('Training courses', courses.status === 200);

// Letter templates
const templates = await get('/letter-templates', tok);
ok('Letter templates', templates.status === 200 && templates.data.length === 6, `found ${templates.data.length} types`);

// Bulk import template
const bulkTmpl = await fetch(`${BASE}/bulk-import/template`, { headers: { authorization: `Bearer ${tok}` } });
ok('Bulk import CSV template', bulkTmpl.ok && bulkTmpl.headers.get('content-type')?.includes('csv'));

// Custom roles
const roles = await get('/admin/custom-roles', tok);
ok('Custom roles endpoint', roles.status === 200);

// Permission matrix
const matrix = await get('/admin/permission-matrix', tok);
ok('Permission matrix', matrix.status === 200 && matrix.data.roles?.length > 0);

// Audit logs
const audit = await get('/audit-logs?take=10', tok);
ok('Audit logs', audit.status === 200 && Array.isArray(audit.data));

// 9. DASHBOARD
console.log('\n9️⃣  Dashboard');
const dash = await get('/dashboard', tok);
ok('Dashboard data', dash.status === 200 && dash.data.headcount >= 0);

console.log('\n========================================');
console.log(`  Results: ${pass} passed ✅ | ${fail} failed ❌`);
console.log('========================================\n');

if (fail > 0) {
  console.log('⚠️  Kuch tests fail hue. Upar dekho kya issue hai.');
  process.exit(1);
} else {
  console.log('🎉 Sab kuch theek chal raha hai!');
}
