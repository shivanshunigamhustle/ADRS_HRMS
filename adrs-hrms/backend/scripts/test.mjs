// Runs the test suite against a throwaway SQLite DB seeded with demo data — never touches your real database.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const env = {
  ...process.env,
  DATABASE_URL: 'file:./test.db',
  ALLOW_WIPE: '1',
  NODE_ENV: 'test',
  JWT_SECRET: 'test-only-jwt-secret',
  FIELD_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
};
// local-engine workaround for machines whose clock blocks Prisma's engine download (see README)
const eng = path.resolve('..', '.engines');
if (fs.existsSync(eng)) {
  env.PRISMA_QUERY_ENGINE_LIBRARY = path.join(eng, 'query_engine.dll.node');
  env.PRISMA_SCHEMA_ENGINE_BINARY = path.join(eng, 'schema-engine.exe');
}
const run = (cmd) => execSync(cmd, { stdio: 'inherit', env });
fs.rmSync('prisma/test.db', { force: true });
try {
  run('npx prisma db push --skip-generate');
  run('npx prisma generate');
  run('npx tsx prisma/seed.ts');
  run('npx tsx --test src/payroll.test.ts src/security.test.ts src/it.test.ts');
} finally {
  for (const f of ['prisma/test.db', 'prisma/test.db-journal']) fs.rmSync(f, { force: true });
}
