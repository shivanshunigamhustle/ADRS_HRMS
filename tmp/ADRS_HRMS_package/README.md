# ADRS HRMS

ERP-style Human Resource Management System with four role-based panels (**Admin, HR, Employee, Client**), built from
`ADRS_HRMS_Requirements_and_Design_Document` (ADRS-HRMS-SRS-001).

## Stack (per Spec §12.2)

| Layer | Technology |
|---|---|
| Frontend | React 18 + TypeScript + Vite, responsive, light/dark, PWA-ready |
| API | Node.js 24 + Express + TypeScript, REST `/api/v1`, JWT access + refresh tokens, zod validation |
| Database | Prisma ORM — SQLite for dev (zero setup), PostgreSQL for production |
| Security | RBAC on every route, row-level scoping, AES-256-GCM field encryption (PAN, Aadhaar, bank a/c), bcrypt, helmet, rate-limited login, account lockout, append-only audit log |
| PDF | pdfkit (payslips, optional password protection) |

## Run it

```bash
npm run setup        # installs dependencies and creates an EMPTY database (no demo data)
npm run dev:api      # http://localhost:4000
npm run dev:web      # http://localhost:5173   (second terminal)
npm test             # 22 tests on a throwaway DB: payroll maths + security acceptance criteria
```

The backend test suite targets the Node.js 24 runtime listed above. On newer Node releases,
Prisma's schema engine may fail during `db push` even when the application and schema validate.

For local development, put the SQLite connection and local secrets in `backend/.env.local`.
The API loads that file before the deployment `.env`, so a machine-level `DATABASE_URL` cannot
accidentally point the local app at a hosted database. Production keeps the deployment `.env`
values and should use the PostgreSQL schema and migration process described below.

**First run:** opening http://localhost:5173 shows a one-time setup screen — enter your company name and create the
real Super Admin (strong password enforced). That screen never appears again. Then, as Super Admin:
add departments/designations/holidays (*Organisation setup*), review *Policies* and the *Approval matrix*, and onboard your
HR Head and Finance Head from *Employees* (pick their system role). They share out the rest (employees, salary
structures, clients). Every new user gets a temporary password shown once and must change it at first login.

Authentication is real: bcrypt password hashes, 30-minute JWT access tokens with 8-hour refresh tokens, lockout after
5 failures, and random `JWT_SECRET` / `FIELD_KEY` values in `backend/.env` (generated for this install; keep `FIELD_KEY`
safe — it decrypts PAN/Aadhaar/bank numbers). The API refuses to start in production with default secrets.


### Registration & sign-in
First run shows a one-time registration form: **company name, e-mail, password, confirm password**. That creates the first Super Admin.
Sign-in is just e-mail + password (no OTP).

### Who can do what
Up to **10 people** can have **Super Admin** access — only an existing Super Admin can grant it (*Users & roles → Add user*, or *Employees* with
role Super Admin); deactivating one frees a seat. Super Admins cannot change their own role. The **HR Head** manages every other role:
onboard people in *Employees* (HR Head, HR Exec, Recruiter, Payroll, Finance, IT, Management, Employee) with their reporting manager — that
reporting line *is* the approval chain (L1 = manager, L2 = manager's manager) — and use *Users & roles* to change roles, unlock, deactivate and
reset passwords. HR Exec can only create Employee/Recruiter/Payroll/HR Exec accounts. HR cannot touch Super Admin accounts or e-mail settings.

### E-mail (optional, for sending login details)
*Email settings* (Super Admin) → Gmail/Outlook/Zoho/other + App Password → *Verify connection & save* → *Send test e-mail*. Once set, every new
account e-mails its login and temporary password. Without it, the temporary password is shown on screen once for you to hand over.

> **Machine note:** `backend/.env` contains two `PRISMA_*_ENGINE` paths pointing at `.engines/`. They exist only because
> this PC's clock was ~5 h behind, which made Node reject Prisma's download host. On a normal machine delete those two
> lines and `.engines/`.

### Optional: demo data for training/testing only
`npm run seed:demo` loads 14 sample users, a client, attendance and two payroll months, but **wipes the database** and
refuses to run if real users exist. Demo logins use password `Admin@123`. Never run it against real data.

## What is built vs. the spec

**Built and working (verified by tests + a live end-to-end run)**

- Roles, RBAC, row/field-level security, masked sensitive fields with logged reveals, forced password change, lockout, idle timeout
- Configurable approval engine: L1/L2/L3/HR/Finance chains from the reporting hierarchy, condition matrix (days / amount / flag), SLA escalation job, delegation, no self-approval, admin override with mandatory reason, full history
- Employee master, onboarding checklist, documents vault (upload/verify/download), profile-change requests (low-risk direct, high-risk via HR approval), lifecycle log, org chart, directory
- Teams & hierarchy (assigning a TL re-points members' L1 automatically), tasks (board/list, transitions, comments, extension, workload warning)
- Attendance Phase-1 (Present-only, web check-in/out, work mode, regularisation, WFH/on-duty, manual HR entry, month lock/unlock with checklist) — biometric-ready source-tagged punch table
- Leave: types, pro-rata allocation, ledger, half-day, overlap/balance checks, LWP conversion, cancel + restore, team-capacity view, holiday calendar
- Daily work log with all §6.4 validations (cut-off/late flag, back-date window → L1→L2, hour caps, leave/holiday blocking, return/approve, reopen) → weekly timesheets → TL → client approval (+ contract auto-approval) → invoice drafts
- Payroll: effective-dated structures, CTC breakup, LOP/pro-rata from attendance, PF (ceiling), ESI, MP professional tax, TDS (new/old regime, YTD true-up), loans/advances EMI, reimbursements, variable inputs, variance/negative-net/missing-bank warnings, maker–checker, bank advice CSV, PF/ESI/PT/TDS working files, payslip PDF (watermark, verification code, optional password), YTD
- Recruitment (requisitions, pipeline, duplicate detection, offer → one-click onboarding), performance goals, assets, exit & F&F (notice recovery, encashment, gratuity, loans)
- Client portal: dashboard, deployed resources (no personal/salary data), read-only attendance, resource/replacement/extension/release requests, feedback, timesheet approvals (bulk), contracts, invoices, user management
- Helpdesk with SLA & anonymous/restricted (POSH) cases, announcements with read-and-accept, in-app notifications, 18 reports with CSV export, audit log, system health

**IT-company modules (added)**

- Standard IT departments & roles catalogue (developer, QA/SDET, DevOps/SRE, data/ML, security, UI/UX, architect, PM/Scrum Master, support, management…) — pre-loaded on new installs, one click under *Organisation setup* on existing ones
- Projects & sprints: client / product / internal projects, team with allocation %, backlog, sprint board, story points, bugs/stories/epics, sprint close returns unfinished work to backlog
- Skill matrix (50 standard skills, levels 1–5 + years), certification tracking with expiry alerts and HR verification, "find people by skills" with free capacity
- Employee referrals with HR Head–controlled bonus; IT-style joining checklist (VPN, Git, Jira, NDA/IP, security training)
- Reports: project summary, sprint velocity, skill matrix, certification expiry, referrals

**Not built yet (be aware before go-live)**

- SSO (Google/Microsoft), authenticator-app (TOTP) MFA — e-mail OTP is built
- SMS/WhatsApp delivery (e-mail works once SMTP is configured)
- Custom role/permission builder (AD-03) — the 11 built-in roles are fixed; the matrix is viewable
- Form 16 / Form 24Q / EPFO ECR official formats, per-bank payout formats, arrears on retro revisions, F&F tax, statutory states other than MP, HRA exemption/old-regime investment declarations
- Training/L&D, 360° feedback & calibration, e-sign, BGV, job-board, calendar and biometric integrations, resume parsing, Hindi localisation, native/PWA offline
- Redis/queue (jobs run in-process on a 15-minute timer), S3 storage (uploads go to `backend/uploads/`), Elasticsearch, observability stack
- **Statutory rates/slabs are configuration defaults, not legal advice** — have a compliance consultant validate them (Spec §1.5), and run the two parallel payroll cycles the spec requires before relying on output.

## Moving to production

1. `docker compose up -d` (PostgreSQL), set `DATABASE_URL` to the PostgreSQL connection string, then run `npm run db:push:postgres -w backend` using `backend/prisma/schema.postgres.prisma`.
2. Generate real secrets: `JWT_SECRET`, and a 32-byte hex `FIELD_KEY` (losing it makes encrypted fields unreadable — keep it in a vault).
3. Put the API behind TLS and a reverse proxy; set `CORS_ORIGIN`; build the web app with `npm run build -w frontend` and serve `frontend/dist`.
4. Replace the demo seed, move uploads to S3-compatible storage, wire SMTP, schedule backups.
5. Commission the independent VAPT and the payroll parallel runs (Spec §14).

## Layout

```
backend/prisma/schema.prisma   data model (Spec §7)        backend/src/approvals.ts   approval engine
backend/src/payrollCalc.ts     pure payroll maths           backend/src/routes/*       API by domain
backend/src/jobs.ts            escalation, reminders        frontend/src/pages/*       Employee / HR / Admin / Client / Shared
```
