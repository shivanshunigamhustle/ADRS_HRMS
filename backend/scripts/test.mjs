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
// Prefer a checked-in local engine workaround, then fall back to the engines
// shipped in node_modules. This keeps the throwaway test database independent
// from the machine's global Prisma cache and clock/TLS settings.
const engineRoots = [
  path.resolve('..', '.engines'),
  path.resolve('..', 'node_modules', '@prisma', 'engines'),
  path.resolve('node_modules', '@prisma', 'engines'),
];
const eng = engineRoots.find((root) => fs.existsSync(root));
if (eng) {
  const queryEngine = [
    path.join(eng, 'query_engine.dll.node'),
    path.join(eng, 'query_engine-windows.dll.node'),
  ].find((file) => fs.existsSync(file));
  const schemaEngine = [
    path.join(eng, 'schema-engine.exe'),
    path.join(eng, 'schema-engine-windows.exe'),
  ].find((file) => fs.existsSync(file));
  if (queryEngine) env.PRISMA_QUERY_ENGINE_LIBRARY = queryEngine;
  if (schemaEngine) env.PRISMA_SCHEMA_ENGINE_BINARY = schemaEngine;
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
