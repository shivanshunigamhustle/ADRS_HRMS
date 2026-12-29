import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { prisma, HttpError, audit } from './core.js';
import { runJobs, startJobs } from './jobs.js';
import { loadSmtpFromDb } from './routes/admin.js';
import './routes/leave.js'; // registers approval handlers
import { provisionEnvSuperAdmin, router as authRouter } from './routes/auth.js';
import { router as employees } from './routes/employees.js';
import { router as leave } from './routes/leave.js';
import { router as attendance } from './routes/attendance.js';
import { router as work } from './routes/work.js';
import { router as payroll } from './routes/payroll.js';
import { router as clients } from './routes/clients.js';
import { router as comms, inboundRouter } from './routes/comms.js';
import { router as admin } from './routes/admin.js';
import { router as extra } from './routes/extra.js';
import { router as reports } from './routes/reports.js';
import { router as itmod } from './routes/it.js';

if (process.env.NODE_ENV === 'production' && (/change-me|dev-only/.test(process.env.JWT_SECRET || '') || (process.env.FIELD_KEY || '').length !== 64))
  throw new Error('Refusing to start: set real JWT_SECRET and a 64-hex-char FIELD_KEY');

export const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: (process.env.CORS_ORIGIN || 'http://localhost:5173').split(','), credentials: true }));
app.use(express.json({ limit: '1mb' }));

// Keep the API root useful when opened directly in a browser. The actual
// application is served by the frontend on port 5173.
app.get('/', (_q, res) => res.json({
  name: 'ADRS HRMS API',
  status: 'ok',
  frontend: 'http://localhost:5173',
  health: '/api/v1/health',
}));

// Generic audit of every mutating call (who / what / when / from where) — Spec 9 & AD-11
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  res.on('finish', () => {
    if (req.path.startsWith('/api/v1/auth/login')) return; // logged explicitly
    const u = req.user;
    audit({ userId: u?.userId, email: u?.email }, `${req.method} ${req.path}`, 'HTTP', String(res.statusCode), undefined, undefined, req.ip).catch(() => undefined);
  });
  next();
});

app.get('/api/health', (_q, res) => res.json({ status: 'ok' }));
app.get('/api/v1/health', (_q, res) => res.json({ status: 'ok' }));
// External schedulers (Render Cron, GitHub Actions, UptimeRobot, etc.) can
// wake a sleeping web service and run the same jobs as the in-process timer.
// This keeps scheduled e-mails independent of a Super Admin login.
app.get('/api/v1/cron/jobs', async (req, res) => {
  const secret = process.env.CRON_SECRET?.trim();
  const supplied = req.get('x-cron-secret') || req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!secret || supplied !== secret) return res.status(401).json({ error: 'Unauthorized' });
  await runJobs();
  res.json({ ok: true });
});
// Public, read-only logo used by transactional e-mails when no separate
// frontend URL is configured. Keeping these endpoints outside authentication
// is required because mail clients fetch them without an app session.
const sendMailLogo = (_q: express.Request, res: express.Response) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const logo = [
    path.resolve(here, '../assets/logo.png'),
    path.resolve(process.cwd(), 'assets/logo.png'),
    path.resolve(process.cwd(), 'backend/assets/logo.png'),
  ].find((candidate) => fs.existsSync(candidate));
  if (!logo) return res.status(404).end();
  res.type('png').sendFile(logo);
};
app.get('/api/v1/mail-logo.png', sendMailLogo);
// Backwards-compatible path used by already-generated email HTML.
app.get('/adrs-logo-reference.png', sendMailLogo);
app.use('/api/v1', inboundRouter);
const api = express.Router();
api.use('/auth', authRouter);
for (const r of [employees, leave, attendance, work, payroll, clients, comms, admin, extra, reports, itmod]) api.use(r);
app.use('/api/v1', api);

app.use((_q, res) => res.status(404).json({ error: 'Not found' }));
const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') });
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.code === 'P2002') return res.status(409).json({ error: 'Duplicate value: a record with the same unique field already exists' });
  if (err?.code === 'P2025') return res.status(404).json({ error: 'Record not found' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' }); // no internals leaked
};
app.use(onError);

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT || 4000);
  // Load the SMTP settings before accepting requests. Previously this ran in
  // the listen callback as fire-and-forget, so the first employee created by a
  // non-Super-Admin could be mailed before the saved config was available.
  provisionEnvSuperAdmin().then(() => loadSmtpFromDb()).then(() => {
    const host = process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1';
    app.listen(port, host, () => {
      console.log(`ADRS HRMS API listening on http://localhost:${port}`);
      startJobs();
    });
  }).catch((e) => {
    console.error('[startup] Super Admin provisioning / SMTP loading failed:', e);
    process.exit(1);
  });
  process.on('SIGINT', async () => { await prisma.$disconnect(); process.exit(0); });
}
