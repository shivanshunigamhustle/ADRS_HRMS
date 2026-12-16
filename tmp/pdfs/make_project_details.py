from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether

OUT = 'output/pdf/ADRS_HRMS_Project_Details.pdf'

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name='CoverTitle', parent=styles['Title'], fontSize=27, leading=33, textColor=colors.HexColor('#0b2d59'), alignment=TA_CENTER, spaceAfter=12))
styles.add(ParagraphStyle(name='CoverSub', parent=styles['Normal'], fontSize=13, leading=20, textColor=colors.HexColor('#41617e'), alignment=TA_CENTER))
styles.add(ParagraphStyle(name='H1Blue', parent=styles['Heading1'], fontSize=18, leading=23, textColor=colors.HexColor('#0b4e8c'), spaceBefore=10, spaceAfter=8))
styles.add(ParagraphStyle(name='H2Blue', parent=styles['Heading2'], fontSize=13, leading=17, textColor=colors.HexColor('#174f7d'), spaceBefore=8, spaceAfter=5))
styles.add(ParagraphStyle(name='BodySmall', parent=styles['BodyText'], fontSize=9.5, leading=14, spaceAfter=4))
styles.add(ParagraphStyle(name='BulletSmall', parent=styles['BodyText'], fontSize=9.5, leading=13, leftIndent=12, firstLineIndent=-8, bulletIndent=2, spaceAfter=2))

def p(text, style='BodySmall'):
    return Paragraph(text, styles[style])

def bullets(items):
    return [p('&bull; ' + x, 'BulletSmall') for x in items]

def table(rows, widths):
    t = Table([[Paragraph(str(c), styles['BodySmall']) for c in row] for row in rows], colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,0), colors.HexColor('#0b4e8c')),
        ('TEXTCOLOR', (0,0), (-1,0), colors.white),
        ('GRID', (0,0), (-1,-1), .35, colors.HexColor('#c7d7e8')),
        ('VALIGN', (0,0), (-1,-1), 'TOP'),
        ('BACKGROUND', (0,1), (-1,-1), colors.HexColor('#f4f8fc')),
        ('ROWBACKGROUNDS', (0,1), (-1,-1), [colors.white, colors.HexColor('#f4f8fc')]),
        ('LEFTPADDING', (0,0), (-1,-1), 7), ('RIGHTPADDING', (0,0), (-1,-1), 7),
        ('TOPPADDING', (0,0), (-1,-1), 6), ('BOTTOMPADDING', (0,0), (-1,-1), 6),
    ]))
    return t

def footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(colors.HexColor('#c7d7e8'))
    canvas.line(18*mm, 14*mm, 192*mm, 14*mm)
    canvas.setFont('Helvetica', 8)
    canvas.setFillColor(colors.HexColor('#60758b'))
    canvas.drawString(18*mm, 9*mm, 'ADRS HRMS Project Details')
    canvas.drawRightString(192*mm, 9*mm, f'Page {doc.page}')
    canvas.restoreState()

story = []
story += [Spacer(1, 42*mm), p('ADRS HRMS', 'CoverTitle'), p('Project Details and Functional Guide', 'CoverSub'), Spacer(1, 12*mm), p('ERP-style Human Resource Management System for Admin, HR, Employee and Client operations.', 'CoverSub'), Spacer(1, 28*mm), p('Prepared for project understanding, handover and development reference.', 'CoverSub'), PageBreak()]

story += [p('1. Project overview', 'H1Blue'), p('ADRS HRMS is a role-based HR and operations platform. It manages employee lifecycle, attendance, leave, approvals, payroll, projects, helpdesk, reports and client resource workflows from one system.'), p('The system has separate permissions and dashboards for Super Admin, HR, Employee and Client users.')]
story += [p('2. Technology stack', 'H1Blue'), table([
    ['Layer', 'Technology / purpose'],
    ['Frontend', 'React 18, TypeScript, Vite, React Router, Lucide React, responsive CSS'],
    ['Backend', 'Node.js, Express, TypeScript, REST API under /api/v1'],
    ['Database', 'Prisma ORM; SQLite for local development; PostgreSQL for production'],
    ['Security', 'JWT authentication, bcrypt, Zod validation, Helmet, CORS, rate limiting, audit logs'],
    ['Payroll/PDF', 'PDFKit for payslips and payroll documents'],
    ['Email', 'Nodemailer for optional login and notification email delivery'],
], [38*mm, 136*mm])]
story += [p('Languages used', 'H2Blue')] + bullets(['TypeScript for frontend and backend logic.', 'CSS for layout, responsive design, glass/theme styling and animation.', 'Prisma schema for database models; Prisma generates SQL for SQLite/PostgreSQL.', 'JSON for REST API request and response data.'])

story += [p('3. Initial setup and business flow', 'H1Blue')] + bullets([
    'Create the first Super Admin from the one-time sign-up screen.',
    'Set company details, departments, designations, locations and holidays.',
    'Configure policies and the approval matrix.',
    'Create HR Head, Finance and other user accounts from Employees and Users & roles.',
    'Assign reporting managers; the reporting hierarchy creates the approval chain.',
    'Create leave types, salary structures, attendance rules and client/resource data.',
    'Employees use attendance, leave, work logs, timesheets and payslips.',
    'HR reviews attendance and leave, then prepares and approves monthly payroll.',
])
story += [p('4. Navigation and modules', 'H1Blue')]
story += [p('Dashboard', 'H2Blue')] + bullets(['Headcount, present, on leave, not marked, pending approvals, helpdesk, requisitions and timesheets.', 'Payroll payable, monthly leave summary, upcoming holidays, latest payroll status and department headcount.', 'Quick entry point to daily work and operational alerts.'])
story += [p('Projects & sprints', 'H2Blue')] + bullets(['Create client, product or internal projects.', 'Assign project manager and team members.', 'Manage backlog, tasks, bugs, stories, epics, sprints and story points.', 'Track completed work, team size, active sprint and progress.'])
story += [p('Approvals', 'H2Blue')] + bullets(['Inbox, work-log approval, timesheet approval, my requests, decision history and delegation.', 'Approve, reject or return requests with comments.', 'Supports multi-level L1, L2 and L3 approval chains.'])
story += [p('HR', 'H2Blue')] + bullets(['Employees, teams and hierarchy, recruitment, attendance admin, leave, payroll, clients/resources, work-log oversight, performance, asset register, exit/F&F and reports.'])
story += [p('Admin', 'H2Blue')] + bullets(['Users & roles, organisation setup, approval matrix, policies and audit logs. Notifications are available from the top bell icon.'])
story += [p('Company', 'H2Blue')] + bullets(['Directory, announcements and helpdesk. Reports are placed under HR because they include attendance, leave and payroll data.'])

story += [PageBreak(), p('5. Employee functions', 'H1Blue')] + bullets([
    'Employee dashboard with leave balance, pending requests, tasks, holidays and announcements.',
    'Attendance check-in/check-out, work mode, WFH/on-duty and regularisation.',
    'Leave calendar with present, leave, office holiday and weekly-off indicators.',
    'Leave request from a future working date; request goes to the configured approver.',
    'Payslips, claims, loans, tasks, work logs, timesheets, profile, assets and resignation.',
])
story += [p('6. Leave and attendance logic', 'H1Blue')] + bullets([
    'Leave balance, overlap and insufficient-balance checks are applied.',
    'Paid leave is payable; LWP is treated as loss of pay.',
    'Half-day leave, leave ledger, cancellation and balance restoration are supported.',
    'Attendance can be locked monthly after pending regularisations and leaves are reviewed.',
    'Calendar colors: present green, employee leave red, office holiday/weekly off grey.',
])
story += [p('7. Payroll and salary result', 'H1Blue')] + bullets([
    'Payroll uses monthly gross, duty days, present days, paid leave, LWP and not-marked days.',
    'Payable salary is calculated automatically using payable days.',
    'Supports salary structures, CTC breakup, PF, ESI, professional tax, TDS, loans, EMI, reimbursements and variable inputs.',
    'Payroll has warnings for missing bank data, negative net salary and unusual salary variation.',
    'Generates payslip PDFs, bank advice CSV and statutory working files.',
    'Main result location: HR -> Payroll -> Salary calculation. Detailed exports: HR -> Reports.',
])
story += [p('8. Reports', 'H1Blue')] + bullets(['Attendance muster, not-marked report, leave balance, leave utilisation, payroll register, payroll cost by department, project summary, sprint velocity, skills, certifications and referrals. Reports can be exported to CSV where enabled.'])

story += [PageBreak(), p('9. Role permissions', 'H1Blue'), table([
    ['Role/panel', 'Main responsibility'],
    ['Super Admin', 'Full organisation control, users/roles, policies, approvals, HR data, payroll and audit.'],
    ['HR Head / HR', 'Employees, attendance, leave, payroll, recruitment, assets, reports and exits.'],
    ['Employee', 'Own attendance, leave, tasks, work logs, timesheets, payslips and profile.'],
    ['Approver / Manager', 'Team approvals, work logs, timesheets and delegated approvals.'],
    ['Client', 'Assigned resources, limited attendance, timesheets, requests, contracts and invoices; no salary data.'],
], [43*mm, 131*mm])]
story += [p('10. Important project files', 'H1Blue'), table([
    ['File/folder', 'Purpose'],
    ['frontend/src/App.tsx', 'Routing, navigation, topbar, profile menu and application layout.'],
    ['frontend/src/pages/Employee.tsx', 'Employee attendance, leave, payslip and self-service pages.'],
    ['frontend/src/pages/Hr.tsx', 'HR, leave, attendance, payroll and reports-related screens.'],
    ['frontend/src/pages/Admin.tsx', 'Users, organisation setup, policies, approvals and audit screens.'],
    ['frontend/src/pages/Shared.tsx', 'Dashboard, approvals, reports and shared pages.'],
    ['frontend/src/styles.css', 'Global theme, blue background, responsive layout and component styling.'],
    ['backend/src/routes/*', 'REST API grouped by business domain.'],
    ['backend/src/payrollCalc.ts', 'Payroll calculation logic.'],
    ['backend/src/approvals.ts', 'Approval chain and workflow engine.'],
    ['backend/prisma/schema.prisma', 'Database models and relationships.'],
], [55*mm, 119*mm])]
story += [p('11. Local run commands', 'H1Blue'), p('<b>Install/setup:</b> npm run setup'), p('<b>Start API:</b> npm run dev:api &nbsp;&nbsp; (http://localhost:4000)'), p('<b>Start frontend:</b> npm run dev:web &nbsp;&nbsp; (http://localhost:5173)'), p('<b>Build:</b> npm run build'), p('<b>Tests:</b> npm test'), p('<b>Demo data:</b> npm run seed:demo -w backend (training only; it resets the database)')]
story += [p('12. Production checklist', 'H1Blue')] + bullets(['Use PostgreSQL and run the production Prisma schema.', 'Set strong JWT_SECRET and FIELD_KEY values and store FIELD_KEY securely.', 'Enable TLS/reverse proxy, configure CORS and SMTP.', 'Move uploaded files to durable object storage and schedule backups.', 'Validate statutory payroll rates with a compliance professional before go-live.', 'Run parallel payroll verification before relying on production salary output.'])

doc = SimpleDocTemplate(OUT, pagesize=A4, rightMargin=18*mm, leftMargin=18*mm, topMargin=16*mm, bottomMargin=20*mm, title='ADRS HRMS Project Details', author='ADRS HRMS')
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print(OUT)
