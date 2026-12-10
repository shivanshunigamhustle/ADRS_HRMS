// Direct DB unlock — uses a WAL-mode compatible path
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.resolve(__dirname, '../prisma/dev.db');

// Use better-sqlite3 if available, otherwise fall back to Prisma with absolute path
let done = false;

// Try Prisma with absolute path override
try {
  process.env.DATABASE_URL = `file:${dbPath}`;
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  const u = await prisma.user.findUnique({ where: { email: 'admin@adrs.test' } });
  console.log('User found:', u?.email, '| failedLogins:', u?.failedLogins, '| lockedUntil:', u?.lockedUntil);
  if (u) {
    await prisma.user.update({ where: { id: u.id }, data: { failedLogins: 0, lockedUntil: null } });
    console.log('✅ Account unlocked successfully!');
  }
  await prisma.$disconnect();
  done = true;
} catch (e) {
  console.error('Prisma error:', e.message);
}
