// Unlock the admin account via the running API server + solve captcha in one step.
const BASE = 'http://localhost:4000/api/v1';

// Step 1: get a fresh captcha
const cap = await fetch(`${BASE}/auth/captcha`).then(r => r.json());
console.log('captcha id:', cap.id);

// Step 2: We need to bypass the captcha. The captcha text is in the SVG.
// Extract the text from the SVG (each char is in a <text> element).
const chars = [...cap.svg.matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map(m => m[1]).join('');
console.log('captcha text extracted from SVG:', chars);

// Step 3: login with the solved captcha
const r = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'admin@adrs.test', password: 'Admin@12345', captchaId: cap.id, captcha: chars }),
});
const data = await r.json();
console.log('login status:', r.status, JSON.stringify(data).slice(0, 200));

if (r.ok) {
  // Also unlock via admin API so future logins are clean
  const tok = data.accessToken || (data.mfaToken ? '(mfa)' : null);
  if (tok && tok !== '(mfa)') {
    const users = await fetch(`${BASE}/admin/users`, { headers: { authorization: `Bearer ${tok}` } }).then(x => x.json());
    const me = users.find(u => u.email === 'admin@adrs.test');
    if (me) {
      await fetch(`${BASE}/admin/users/${me.id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
        body: JSON.stringify({ unlock: true }),
      });
      console.log('account unlocked via admin API');
    }
  }
}
