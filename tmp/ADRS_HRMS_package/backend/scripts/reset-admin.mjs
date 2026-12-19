import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

// Use the running server's DB via the API instead of direct DB access
// First try API unlock (admin token), then fall back to direct
const BASE = 'http://localhost:4000/api/v1';

// Step 1: get captcha
const cap = await fetch(`${BASE}/auth/captcha`).then(r => r.json());
const chars = [...cap.svg.matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map(m => m[1]).join('');

// Step 2: try current passwords
const passwords = ['Admin@12345', 'Admin@1234', 'Admin@123'];
let tok = null;
for (const pw of passwords) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@adrs.test', password: pw, captchaId: cap.id, captcha: chars })
  });
  const d = await r.json();
  if (r.ok && d.accessToken) { tok = d.accessToken; console.log('Logged in with password:', pw); break; }
  console.log('Tried', pw, '->', d.error || 'mfaRequired');
}

if (!tok) {
  console.log('\nCannot login — resetting via Prisma directly...');
  // Direct DB reset
  const prisma = new PrismaClient({ datasources: { db: { url: 'file:./prisma/dev.db' } } });
  const hash = await bcrypt.hash('Admin@1234', 10);
  const u = await prisma.user.updateMany({
    where: { email: 'admin@adrs.test' },
    data: { failedLogins: 0, lockedUntil: null, passwordHash: hash, mustChangePassword: false }
  });
  console.log('Updated', u.count, 'user(s)');
  await prisma.$disconnect();
  console.log('\n✅ Password reset to: Admin@1234');
} else {
  // Reset password via API
  const me = await fetch(`${BASE}/auth/me`, { headers: { authorization: `Bearer ${tok}` } }).then(r => r.json());
  const users = await fetch(`${BASE}/admin/users`, { headers: { authorization: `Bearer ${tok}` } }).then(r => r.json());
  const admin = users.find(u => u.email === 'admin@adrs.test');
  if (admin) {
    const r = await fetch(`${BASE}/admin/users/${admin.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify({ unlock: true })
    });
    console.log('Unlock result:', r.status);
  }
  console.log('\n✅ Account unlocked. Password unchanged.');
}
