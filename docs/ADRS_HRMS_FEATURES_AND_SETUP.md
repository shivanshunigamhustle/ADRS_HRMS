# ADRS HRMS — Features and Setup Guide

## Project overview

ADRS HRMS is a role-based HR management system with Admin, HR, Employee, Client, Payroll and Operations workflows.

## Navigation

### HR

- Employees
- Teams & hierarchy
- Recruitment
- Attendance admin
- Leave
- Payroll
- Performance
- Exit & F&F

### Operations

- Clients & resources
- Work-log oversight
- Asset register
- Project oversight
- Reports

### Employee

- Today
- Attendance
- Leave
- Tasks
- Work logs
- Timesheets
- Payslips & tax
- Claims & loans
- Profile and notifications

## Attendance

- Employees can check in and check out from `My Work → Today`.
- Check-in stores work mode and optional location data.
- Check-out stores out time and total hours.
- Check-in and check-out confirmation notifications are sent to the employee.
- Duplicate notifications are suppressed for the same event within the duplicate-protection window.

## Automatic attendance reminders

Super Admin or HR Head can configure these under `Admin → Policies`:

- Common check-in time
- Common check-out time
- Reminder lead time in minutes
- Send attendance reminder emails on/off
- Weekly off days

Default schedule:

- Check-in: 09:45
- Check-out: 17:45
- Reminder: 5 minutes before the configured time

Reminder behavior:

- Check-in reminder is sent only when the employee has not checked in.
- Check-out reminder is sent only when the employee has checked in but not checked out.
- Approved leave, configured weekly offs and holiday-calendar dates are skipped.
- Brevo/SMTP must be configured for email delivery.

## Email delivery

The backend supports Brevo API delivery and SMTP delivery.

Required Render backend variables for Brevo:

```text
BREVO_API_KEY=your_brevo_api_key
BREVO_FROM_EMAIL=verified_sender_email
BREVO_FROM_NAME=ADRS HRMS
BREVO_REPLY_TO_EMAIL=verified_sender_email
```

The sender email must be verified in Brevo under `Senders & IP → Senders`.

## Render deployment

Backend:

```text
Build: npm install && npx prisma generate --schema prisma/schema.postgres.prisma && npx prisma db push --schema prisma/schema.postgres.prisma --skip-generate && npm run build
Start: npm run start
```

Frontend environment variable:

```text
VITE_API_URL=https://YOUR-BACKEND.onrender.com/api/v1
```

Backend CORS variable:

```text
CORS_ORIGIN=https://YOUR-FRONTEND.onrender.com
FRONTEND_URL=https://YOUR-FRONTEND.onrender.com
```

`FRONTEND_URL` is used in employee e-mails so their login and notification
links open the website rather than the backend API.

Health check:

```text
https://YOUR-BACKEND.onrender.com/api/v1/health
```

Expected response:

```json
{"status":"ok"}
```

### Scheduled e-mails on sleeping hosts

The API also runs jobs in-process, but a sleeping web service cannot execute a
timer. Configure a scheduler to call this endpoint every minute so reminders,
escalations and automatic approvals continue without a Super Admin login:

```text
GET https://YOUR-BACKEND.onrender.com/api/v1/cron/jobs
Header: x-cron-secret: <same value as CRON_SECRET>
```

Set `CRON_SECRET` on the backend and configure Render Cron or another trusted
HTTP scheduler to send the request every minute. The daily reminder is
idempotent and will run once if the service wakes shortly after its configured
time.

## Payroll and payslips

- HR can create payroll runs and calculate salary.
- Attendance must be locked before payroll calculation.
- Payroll follows HR approval and Finance approval.
- After `Release payslips`, employees can open `Payslips & tax` and download PDFs.
- HR can download individual or all payslips from the payroll run.

## Salary structures

- Salary structures are effective-dated revisions.
- `Revise` creates a new salary revision; history is retained for audit.
- The latest revision for the same effective date is used as the current revision.
- Super Admin and HR Head can delete history entries only when no payroll records exist for that employee.

## Tasks and projects

- Employees see tasks under `My Work → Tasks`.
- Project managers and authorized HR roles can assign tasks.
- Admin users see project status through `Operations → Project oversight`.
- Open a project and use `Team` to see who is assigned to the project.
- Use `Board` and `Backlog` to see task assignees and status.

## Important deployment notes

- Frontend environment variables are embedded during the frontend build; redeploy after changing `VITE_API_URL`.
- Backend environment variables must be entered in the Render backend service, not only in a local `.env` file.
- Do not commit or share real API keys, database URLs, JWT secrets or field-encryption keys.
- Existing emails sent before duplicate protection was deployed cannot be recalled.
