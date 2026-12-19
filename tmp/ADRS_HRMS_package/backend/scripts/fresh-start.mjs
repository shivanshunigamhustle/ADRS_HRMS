// Wipe all data and create a clean Super Admin account
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

process.env.DATABASE_URL = `file:${new URL('../prisma/dev.db', import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1')}`;
const prisma = new PrismaClient();

// Delete all users (keeps schema intact)
const deleted = await prisma.user.deleteMany({});
console.log(`Deleted ${deleted.count} existing users`);

// Create fresh Super Admin
const hash = await bcrypt.hash('Admin@1234', 12);
const u = await prisma.user.create({
  data: {
    email: 'admin@adrs.local',
    passwordHash: hash,
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    mustChangePassword: false,
    failedLogins: 0,
    lockedUntil: null,
  }
});

console.log('\n========================================');
console.log('✅ Fresh Super Admin created!');
console.log('   Email   :', u.email);
console.log('   Password: Admin@1234');
console.log('   Role    :', u.role);
console.log('========================================\n');

await prisma.$disconnect();
