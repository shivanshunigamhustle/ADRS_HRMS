import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient({ datasources: { db: { url: 'file:./prisma/dev.db' } } });
const u = await prisma.user.findUnique({ where: { email: 'admin@adrs.test' } });
if (!u) { console.log('User not found'); process.exit(1); }
console.log('Before — failedLogins:', u.failedLogins, 'lockedUntil:', u.lockedUntil);
await prisma.user.update({ where: { id: u.id }, data: { failedLogins: 0, lockedUntil: null } });
console.log('Account unlocked.');
await prisma.$disconnect();
