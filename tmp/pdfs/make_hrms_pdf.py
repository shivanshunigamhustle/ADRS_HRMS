from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, Image
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase import pdfmetrics
from reportlab.lib.utils import ImageReader
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'output' / 'pdf' / 'ADRS_HRMS_Features_and_User_Guide.pdf'
OUT.parent.mkdir(parents=True, exist_ok=True)

blue = colors.HexColor('#2f5bea')
navy = colors.HexColor('#17213d')
muted = colors.HexColor('#526181')
light = colors.HexColor('#eef4ff')

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name='TitleBlue', parent=styles['Title'], fontName='Helvetica-Bold', fontSize=24, leading=29, textColor=navy, alignment=TA_CENTER, spaceAfter=8))
styles.add(ParagraphStyle(name='Sub', parent=styles['Normal'], fontSize=10.5, leading=15, textColor=muted, alignment=TA_CENTER, spaceAfter=16))
styles.add(ParagraphStyle(name='H2Blue', parent=styles['Heading2'], fontName='Helvetica-Bold', fontSize=15, leading=19, textColor=blue, spaceBefore=9, spaceAfter=6))
styles.add(ParagraphStyle(name='BodySmall', parent=styles['BodyText'], fontSize=9.5, leading=14, textColor=navy, spaceAfter=4))
styles.add(ParagraphStyle(name='Cell', parent=styles['BodyText'], fontSize=9, leading=12, textColor=navy))
styles.add(ParagraphStyle(name='CellMuted', parent=styles['BodyText'], fontSize=8.5, leading=11, textColor=muted))
styles.add(ParagraphStyle(name='Footer', parent=styles['Normal'], fontSize=8, textColor=muted, alignment=TA_CENTER))

def P(text, style='BodySmall'):
    return Paragraph(text, styles[style])

def bullet(text):
    return P('&#8226;&nbsp; ' + text)

def header_footer(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(blue)
    canvas.rect(0, A4[1]-8*mm, A4[0], 8*mm, stroke=0, fill=1)
    canvas.setFillColor(muted)
    canvas.setFont('Helvetica', 8)
    canvas.drawString(18*mm, 10*mm, 'ADRS HRMS - Features and User Guide')
    canvas.drawRightString(A4[0]-18*mm, 10*mm, f'Page {doc.page}')
    canvas.restoreState()

story = []
logo = ROOT / 'backend' / 'assets' / 'adrs-logo.webp'
if logo.exists():
    im = Image(str(logo), width=68*mm, height=20*mm)
    im.hAlign = 'CENTER'
    logo_banner = Table([[im]], colWidths=[174*mm], rowHeights=[25*mm], style=[('BACKGROUND',(0,0),(-1,-1),blue),('VALIGN',(0,0),(-1,-1),'MIDDLE'),('ALIGN',(0,0),(-1,-1),'CENTER'),('BOX',(0,0),(-1,-1),0,blue)])
    story += [Spacer(1, 8*mm), logo_banner, Spacer(1, 4*mm)]
else:
    story += [Spacer(1, 8*mm)]
story += [P('ADRS HRMS', 'TitleBlue'), P('Implemented modules, access roles, login flow, notifications and email behavior', 'Sub')]

story.append(Table([[P('<b>Purpose</b>', 'Cell'), P('ADRS HRMS is a role-based human resources platform for employee lifecycle, approvals, payroll, client resources and operational communication.', 'Cell')]], colWidths=[35*mm, 135*mm], style=[('BACKGROUND',(0,0),(0,0),light),('BOX',(0,0),(-1,-1),0.5,colors.HexColor('#d8e3f5')),('INNERGRID',(0,0),(-1,-1),0.25,colors.HexColor('#e7edf8')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),8),('RIGHTPADDING',(0,0),(-1,-1),8),('TOPPADDING',(0,0),(-1,-1),8),('BOTTOMPADDING',(0,0),(-1,-1),8)]))

story.append(P('1. Roles and access', 'H2Blue'))
for x in [
    '<b>Super Admin:</b> full system access; maximum 5 active Super Admin accounts.',
    '<b>HR Head / HR Executive:</b> employee onboarding and HR operations according to role permissions.',
    '<b>Admin Viewer / IT Admin:</b> administrative or IT-scoped access without unrestricted HR control.',
    '<b>Employee:</b> personal attendance, leave, tasks, timesheets, payslips and profile.',
    '<b>Client Admin / Client Approver:</b> deployed resources, requests and client-side approvals.',
]: story.append(bullet(x))

story.append(P('2. Employee onboarding and login', 'H2Blue'))
for x in [
    'Super Admin, HR Head or HR Executive opens <b>HR panel - Employees - Onboard employee</b>.',
    'The system creates the employee record, user account, temporary password, leave balances and onboarding checklist.',
    'Login credentials are delivered by Gmail SMTP email with the ADRS logo.',
    'The employee signs in with email, temporary password and server-verified CAPTCHA.',
    'At first login, the employee must choose a new password.',
    'If the email is missing, HR can open the employee record and use <b>Resend login details</b>.',
]: story.append(bullet(x))

story.append(P('3. Core HR and workforce modules', 'H2Blue'))
for x in [
    'Employee master, departments, designations, reporting manager and employment lifecycle.',
    'Employee documents, upload, verification and secure download.',
    'Attendance, leave, leave balances, claims and loans.',
    'Tasks, work logs, timesheets, projects and sprint tracking.',
    'Recruitment, candidates, offers and onboarding checklist.',
    'Teams, client allocations, deployed resources, contracts and invoices.',
]: story.append(bullet(x))

story.append(PageBreak())
story.append(P('4. Payroll, approvals and compliance', 'H2Blue'))
for x in [
    'Payroll processing with PF, ESI, PT and TDS calculations.',
    'Payslip PDF generation with optional password protection and watermark.',
    'Multi-level approval matrix with manager/reporting-line routing.',
    'SLA escalation jobs for pending approvals and operational follow-up.',
    'Audit logs for important changes, login activity and sensitive-data actions.',
    'CSV/export workflows for statutory and bank payout working files.',
]: story.append(bullet(x))

story.append(P('5. Notifications and email', 'H2Blue'))
story.append(P('Notifications work in two channels:', 'BodySmall'))
for x in [
    '<b>In-app:</b> notifications are saved to the database and shown in the dashboard bell with unread count.',
    '<b>Email:</b> Gmail SMTP sends credential, approval, timesheet, task, payslip and other supported notifications.',
    'Opening the bell shows the latest notifications; users can open a linked page or mark notifications as read.',
    'Credential creation and resend actions create both an in-app notification and an email.',
    'SMS/WhatsApp is not configured at present.',
]: story.append(bullet(x))

story.append(P('6. Gmail SMTP configuration', 'H2Blue'))
smtp = [[P('<b>Variable</b>', 'Cell'), P('<b>Purpose</b>', 'Cell')],
        [P('SMTP_HOST', 'Cell'), P('Gmail SMTP host: smtp.gmail.com', 'CellMuted')],
        [P('SMTP_PORT', 'Cell'), P('587', 'CellMuted')],
        [P('SMTP_SECURE', 'Cell'), P('false for port 587', 'CellMuted')],
        [P('SMTP_USER', 'Cell'), P('Gmail sender account', 'CellMuted')],
        [P('SMTP_PASS', 'Cell'), P('Gmail 16-character App Password', 'CellMuted')],
        [P('SMTP_FROM', 'Cell'), P('Displayed sender name and address', 'CellMuted')],
        [P('APP_URL', 'Cell'), P('Login URL included in credential emails; set this to the live frontend URL during deployment.', 'CellMuted')]]
story.append(Table(smtp, colWidths=[42*mm, 128*mm], style=[('BACKGROUND',(0,0),(-1,0),light),('BOX',(0,0),(-1,-1),0.5,colors.HexColor('#d8e3f5')),('INNERGRID',(0,0),(-1,-1),0.25,colors.HexColor('#e7edf8')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),8),('RIGHTPADDING',(0,0),(-1,-1),8),('TOPPADDING',(0,0),(-1,-1),6),('BOTTOMPADDING',(0,0),(-1,-1),6)]))
story.append(P('The SMTP password is kept in backend environment files only. It must never be placed in frontend environment variables.', 'BodySmall'))

story.append(P('7. Admin controls', 'H2Blue'))
for x in [
    'Users and roles, organisation setup, approval matrix and policies.',
    'Audit logs, system health, email delivery status and integration status.',
    'Only a Super Admin can grant Super Admin access; the active limit is five.',
    'Super Admin role changes are restricted and audited.',
]: story.append(bullet(x))

story.append(P('8. Security behavior', 'H2Blue'))
for x in [
    'Role-based route protection and access checks are enforced by the backend.',
    'PAN, Aadhaar and bank account fields are encrypted at rest and masked in views.',
    'CAPTCHA is generated and verified by the backend and is single-use.',
    'Temporary passwords are replaced at first login and after credential resend.',
    'Login failures can lock an account temporarily after repeated attempts.',
]: story.append(bullet(x))

story.append(PageBreak())
story.append(P('9. Deployment checklist', 'H2Blue'))
for x in [
    'Set the production DATABASE_URL, JWT_SECRET and FIELD_KEY in backend environment variables.',
    'Set Gmail SMTP variables in the backend only; use a Gmail App Password.',
    'Set APP_URL to the deployed frontend URL so credential emails contain the correct link.',
    'Set CORS_ORIGIN to the deployed frontend URL.',
    'Run database migrations/seed as required by the deployment environment.',
    'Start backend and frontend services and verify the health endpoint, login, CAPTCHA and a test notification.',
]: story.append(bullet(x))

story.append(P('10. How users operate the system', 'H2Blue'))
workflow = [[P('<b>Actor</b>', 'Cell'), P('<b>Typical action</b>', 'Cell'), P('<b>Result</b>', 'Cell')],
            [P('Super Admin', 'Cell'), P('Creates roles, organisation settings and admin users', 'CellMuted'), P('Controlled access and audit trail', 'CellMuted')],
            [P('HR', 'Cell'), P('Onboards employees and manages HR records', 'CellMuted'), P('Credentials email + employee login', 'CellMuted')],
            [P('Employee', 'Cell'), P('Uses attendance, leave, tasks and payslips', 'CellMuted'), P('Personal self-service portal', 'CellMuted')],
            [P('Client', 'Cell'), P('Reviews deployed resources and approvals', 'CellMuted'), P('Client portal workflow', 'CellMuted')]]
story.append(Table(workflow, colWidths=[35*mm, 78*mm, 57*mm], style=[('BACKGROUND',(0,0),(-1,0),light),('BOX',(0,0),(-1,-1),0.5,colors.HexColor('#d8e3f5')),('INNERGRID',(0,0),(-1,-1),0.25,colors.HexColor('#e7edf8')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),7),('RIGHTPADDING',(0,0),(-1,-1),7),('TOPPADDING',(0,0),(-1,-1),7),('BOTTOMPADDING',(0,0),(-1,-1),7)]))
story.append(Spacer(1, 10*mm))
story.append(P('This guide summarizes the current implemented behavior of the ADRS HRMS project. Environment secrets are intentionally not included.', 'Footer'))

doc = SimpleDocTemplate(str(OUT), pagesize=A4, rightMargin=18*mm, leftMargin=18*mm, topMargin=16*mm, bottomMargin=18*mm, title='ADRS HRMS Features and User Guide', author='ADRS HRMS')
doc.build(story, onFirstPage=header_footer, onLaterPages=header_footer)
print(OUT)
