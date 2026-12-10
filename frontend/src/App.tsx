import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  LayoutDashboard, Sun, Clock, Plane, ListChecks, PencilLine, Table2, IndianRupee, Wallet, UserRound, Star, Laptop, DoorOpen, CheckCheck, Users, UsersRound, UserPlus,
  CalendarCheck, CalendarDays, Building2, Trophy, Boxes, LogOut, ShieldCheck, Network, GitBranch, SlidersHorizontal, ScrollText, HeartPulse, Contact, FileText, Megaphone,
  LifeBuoy, BarChart3, Bell as BellIcon, Menu, Briefcase, Circle, Moon, SunMedium, Mail, ChevronDown, FolderKanban, Award, Gift, AlertTriangle, KeyRound, Eye, EyeOff,
  BookOpen, Clock3, FileText as FileTextIcon, Upload, type LucideIcon,
} from 'lucide-react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, type User } from './auth';
import { api } from './api';
import { Btn, Card, FormModal, Loading, Logo, fmtDateTime, useLoad } from './ui';
import * as Me from './pages/Employee';
import * as Hr from './pages/Hr';
import * as Ad from './pages/Admin';
import * as Sh from './pages/Shared';
import * as Cl from './pages/Client';
import * as It from './pages/It';
import * as Sec from './pages/Security';
import * as Tr from './pages/Training';
import * as ShiftsPg from './pages/Shifts';
import * as Lt from './pages/Letters';
import { BulkImport } from './pages/BulkImport';

const ICON: Record<string, LucideIcon> = {
  '/': LayoutDashboard, '/today': Sun, '/attendance': Clock, '/leave': Plane, '/tasks': ListChecks, '/worklogs': PencilLine, '/timesheets': Table2, '/payslips': IndianRupee, '/claims': Wallet,
  '/profile': UserRound, '/performance': Star, '/assets': Laptop, '/exit': DoorOpen, '/approvals': CheckCheck, '/team': UsersRound, '/employees': Users, '/teams': Network, '/recruitment': UserPlus,
  '/attendance-admin': CalendarCheck, '/leave-admin': CalendarDays, '/payroll': IndianRupee, '/clients': Building2, '/oversight': Eye, '/hr-performance': Trophy, '/asset-register': Boxes, '/exits': DoorOpen,
  '/users': ShieldCheck, '/org': Building2, '/approval-matrix': GitBranch, '/settings': SlidersHorizontal, '/audit': ScrollText, '/health': HeartPulse, '/email-settings': Mail, '/projects': FolderKanban, '/skills': Award, '/referrals': Gift, '/resources': Contact, '/requests': UserPlus, '/pending-logins': UserPlus,
  '/client-timesheets': Table2, '/contracts': FileText, '/client-users': Users, '/directory': Contact, '/announcements': Megaphone, '/tickets': LifeBuoy, '/reports': BarChart3, '/security': KeyRound,
  '/training': BookOpen, '/my-training': BookOpen, '/shifts': Clock3, '/letters': FileTextIcon, '/my-letters': FileTextIcon, '/bulk-import': Upload, '/sa-dashboard': ShieldCheck,
};

const ADMIN = ['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN'];
const HRALL = ['HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'FINANCE'];
const isEmp = (u: User) => !!u.employee;
const inRoles = (...r: string[]) => (u: User) => r.includes(u.role);
const any = (...f: ((u: User) => boolean)[]) => (u: User) => f.some((x) => x(u));
const HR_OR_ADMIN = inRoles(...ADMIN, ...HRALL);

interface RouteDef { path: string; label: string; group: string; show: (u: User) => boolean; el: ReactNode; nav?: boolean }
const ROUTES: RouteDef[] = [
  { path: '/', label: 'Dashboard', group: 'Overview', show: () => true, el: <Sh.Dashboard /> },
  // self-service
  { path: '/today', label: 'Today', group: 'My Work', show: isEmp, el: <Me.Today /> },
  { path: '/attendance', label: 'Attendance', group: 'My Work', show: isEmp, el: <Me.Attendance /> },
  { path: '/leave', label: 'Leave', group: 'My Work', show: isEmp, el: <Me.Leave /> },
  { path: '/projects', label: 'Projects & sprints', group: 'My Work', show: (u) => u.panel !== 'client', el: <It.Projects /> },
  { path: '/tasks', label: 'Tasks', group: 'My Work', show: isEmp, el: <Me.Tasks /> },
  { path: '/worklogs', label: 'Work logs', group: 'My Work', show: isEmp, el: <Me.WorkLogs /> },
  { path: '/timesheets', label: 'Timesheets', group: 'My Work', show: isEmp, el: <Me.Timesheets /> },
  { path: '/payslips', label: 'Payslips & tax', group: 'My Pay', show: isEmp, el: <Me.Payslips /> },
  { path: '/claims', label: 'Claims & loans', group: 'My Pay', show: isEmp, el: <Me.Claims /> },
  { path: '/profile', label: 'My profile', group: 'Me', show: isEmp, el: <Me.Profile /> },
  { path: '/skills', label: 'Skills & certs', group: 'Me', show: (u) => isEmp(u) || ['SUPER_ADMIN', 'ADMIN_VIEWER', 'RECRUITER'].includes(u.role), el: <It.Skills /> },
  { path: '/referrals', label: 'Referrals', group: 'Me', show: isEmp, el: <It.Referrals /> },
  { path: '/performance', label: 'Performance', group: 'Me', show: isEmp, el: <Me.Performance /> },
  { path: '/assets', label: 'My assets', group: 'Me', show: isEmp, el: <Me.MyAssets /> },
  { path: '/exit', label: 'Resignation', group: 'Me', show: isEmp, el: <Me.ExitSelf /> },
  // manager
  { path: '/approvals', label: 'Approvals', group: 'Approvals', show: (u) => u.isApprover || ADMIN.concat(HRALL).includes(u.role), el: <Sh.Approvals /> },
  { path: '/team', label: 'My team', group: 'Approvals', show: (u) => u.isApprover, el: <Me.Team /> },
  // HR
  { path: '/employees', label: 'Employees', group: 'HR', show: any(inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC')), el: <Hr.Employees /> },
  { path: '/teams', label: 'Teams & hierarchy', group: 'HR', show: inRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'ADMIN_VIEWER'), el: <Hr.Teams /> },
  { path: '/recruitment', label: 'Recruitment', group: 'HR', show: inRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'RECRUITER'), el: <Hr.Recruitment /> },
  { path: '/attendance-admin', label: 'Attendance admin', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC', 'PAYROLL_EXEC'), el: <Hr.AttendanceAdmin /> },
  { path: '/leave-admin', label: 'Leave admin', group: 'HR', show: inRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'), el: <Hr.LeaveAdmin /> },
  { path: '/payroll', label: 'Payroll', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'PAYROLL_EXEC', 'FINANCE'), el: <Hr.Payroll /> },
  { path: '/clients', label: 'Clients & resources', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD', 'HR_EXEC', 'FINANCE', 'RECRUITER', 'PAYROLL_EXEC'), el: <Hr.Clients /> },
  { path: '/oversight', label: 'Work-log oversight', group: 'HR', show: any(inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC'), (u) => u.isApprover), el: <Hr.Oversight /> },
  { path: '/hr-performance', label: 'Performance (all)', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC'), el: <Hr.PerformanceAll /> },
  { path: '/asset-register', label: 'Asset register', group: 'HR', show: inRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN', 'ADMIN_VIEWER'), el: <Hr.AssetRegister /> },
  { path: '/exits', label: 'Exit & F&F', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC', 'PAYROLL_EXEC', 'IT_ADMIN', 'FINANCE'), el: <Hr.Exits /> },
  // admin
  { path: '/users', label: 'Users & roles', group: 'Admin', show: inRoles('SUPER_ADMIN', 'IT_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD'), el: <Ad.Users /> },
  { path: '/sa-dashboard', label: 'SA Dashboard', group: 'Admin', show: inRoles('SUPER_ADMIN'), el: <Ad.SaDashboard /> },
  { path: '/pending-logins', label: 'Pending logins', group: 'Admin', show: inRoles('SUPER_ADMIN'), el: <Ad.PendingLogins /> },
  { path: '/org', label: 'Organisation setup', group: 'Admin', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD'), el: <Ad.Org /> },
  { path: '/approval-matrix', label: 'Approval matrix', group: 'Admin', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'), el: <Ad.ApprovalMatrix /> },
  { path: '/settings', label: 'Policies', group: 'Admin', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'), el: <Ad.Settings /> },
  { path: '/audit', label: 'Audit logs', group: 'Admin', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'), el: <Ad.Audit /> },
  { path: '/email-settings', label: 'Email settings', group: 'Admin', show: inRoles('SUPER_ADMIN'), el: <Ad.EmailSettings /> },
  { path: '/health', label: 'System health', group: 'Admin', show: inRoles(...ADMIN), el: <Ad.Health /> },
  // client
  { path: '/resources', label: 'Deployed resources', group: 'Client', show: inRoles('CLIENT_ADMIN', 'CLIENT_APPROVER'), el: <Cl.Resources /> },
  { path: '/requests', label: 'Resource requests', group: 'Client', show: inRoles('CLIENT_ADMIN', 'CLIENT_APPROVER'), el: <Cl.Requests /> },
  { path: '/client-timesheets', label: 'Timesheet approvals', group: 'Client', show: inRoles('CLIENT_ADMIN', 'CLIENT_APPROVER'), el: <Cl.ClientTimesheets /> },
  { path: '/contracts', label: 'Contracts & invoices', group: 'Client', show: inRoles('CLIENT_ADMIN', 'CLIENT_APPROVER'), el: <Cl.Contracts /> },
  { path: '/client-users', label: 'Client users', group: 'Client', show: inRoles('CLIENT_ADMIN'), el: <Cl.ClientUsers /> },
  // shared
  { path: '/directory', label: 'Directory', group: 'Company', show: (u) => u.panel !== 'client', el: <Sh.Directory /> },
  { path: '/announcements', label: 'Announcements', group: 'Company', show: () => true, el: <Sh.Announcements /> },
  { path: '/tickets', label: 'Helpdesk', group: 'Company', show: () => true, el: <Sh.Tickets /> },
  { path: '/reports', label: 'Reports', group: 'Company', show: (u) => u.panel === 'admin' || u.panel === 'hr', el: <Sh.Reports /> },
  { path: '/security', label: 'Sign-in & security', group: 'Me', show: () => true, el: <Sec.Security /> },
  // Training
  { path: '/training', label: 'Training admin', group: 'HR', show: inRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'), el: <Tr.TrainingAdmin /> },
  { path: '/my-training', label: 'My training', group: 'Me', show: isEmp, el: <Tr.MyTraining /> },
  // Shifts
  { path: '/shifts', label: 'Shifts & overtime', group: 'HR', show: inRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'ADMIN_VIEWER'), el: <ShiftsPg.ShiftsAdmin /> },
  // Letters
  { path: '/letters', label: 'Issue letters', group: 'HR', show: inRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'), el: <Lt.IssueLetter /> },
  { path: '/letter-templates', label: 'Letter templates', group: 'Admin', show: inRoles('SUPER_ADMIN', 'HR_HEAD'), el: <Lt.LetterTemplates /> },
  { path: '/my-letters', label: 'My letters', group: 'Me', show: isEmp, el: <Lt.MyLetters /> },
  // Bulk import
  { path: '/bulk-import', label: 'Bulk import', group: 'Admin', show: inRoles('SUPER_ADMIN', 'HR_HEAD'), el: <BulkImport /> },
];

function useTheme() {
  const [t, setT] = useState<'light' | 'dark'>(() => { try { return localStorage.getItem('theme') === 'dark' ? 'dark' : 'light'; } catch { return 'light'; } });
  useEffect(() => { document.documentElement.dataset.theme = t; try { localStorage.setItem('theme', t); } catch { /* storage blocked */ } }, [t]);
  return [t, () => setT(t === 'light' ? 'dark' : 'light')] as const;
}

function Layout({ user, children }: { user: User; children: ReactNode }) {
  const { logout } = useAuth();
  const [theme, toggleTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const visible = ROUTES.filter((r) => r.show(user));
  const groups = [...new Set(visible.map((r) => r.group))];
  // collapsible sidebar groups: remembered per browser; the group of the current page always opens
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('navOpen') || '{}'); } catch { return {}; } });
  const activeGroup = visible.filter((r) => r.path !== '/' && loc.pathname.startsWith(r.path)).sort((a, b) => b.path.length - a.path.length)[0]?.group;
  const isOpen = (g: string) => g === activeGroup || (openGroups[g] ?? ['Overview', 'My Work', 'Approvals'].includes(g));
  const toggleGroup = (g: string) => setOpenGroups((o) => { const n = { ...o, [g]: !isOpen(g) }; try { localStorage.setItem('navOpen', JSON.stringify(n)); } catch { /* storage blocked */ } return n; });
  const panelLabel = { admin: 'Admin panel', hr: 'HR panel', employee: 'Employee portal', client: 'Client portal' }[user.panel];
  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Primary">
        <div className="brand"><Logo height={54} /></div>
        <nav className="nav">
          {groups.map((g) => (
            <div key={g}>
              <button type="button" className="nav-group" aria-expanded={isOpen(g)} onClick={() => toggleGroup(g)}>{g}<ChevronDown size={14} className={isOpen(g) ? '' : 'rot'} /></button>
              {isOpen(g) && visible.filter((r) => r.group === g).map((r) => (
                <NavLink key={r.path} to={r.path} end={r.path === '/'} className={({ isActive }) => (isActive ? 'active' : '')}><span className="ico">{(() => { const I = ICON[r.path] ?? Circle; return <I size={17} strokeWidth={1.9} />; })()}</span>{r.label}</NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="row gap"><button className="icon-btn menu-btn" onClick={() => setOpen(!open)} aria-label="Menu"><Menu size={19} /></button><span className="muted">{panelLabel}{user.client ? ` · ${user.client.name}` : ''}</span></div>
          <div className="row gap">
            <button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`} title="Toggle theme">{theme === 'light' ? <Moon size={19} /> : <SunMedium size={19} />}</button>
            <Bell />
            <div className="userchip">
              <div className="avatar">{(user.employee?.name ?? user.email)[0].toUpperCase()}</div>
              <div className="who"><div style={{ fontWeight: 600 }}>{user.employee?.name ?? user.email}</div><div className="muted" style={{ fontSize: 12 }}>{user.role.replace(/_/g, ' ')}</div></div>
            </div>
            <Btn kind="ghost" onClick={logout}><LogOut size={16} style={{ marginRight: 6, verticalAlign: -3 }} />Sign out</Btn>
          </div>
        </header>
        {user.role === 'SUPER_ADMIN' && <EmailBanner />}
        <main className="content" id="main">{children}</main>
      </div>
    </div>
  );
}

function EmailBanner() {
  const s = useLoad(() => api.get<{ configured: boolean }>('/admin/email-status'), []);
  if (!s.data || s.data.configured) return null;
  return <div className="banner" role="alert"><AlertTriangle size={18} /><span>E-mail is not set up, so new users cannot be e-mailed their login details (you can still copy the temporary password from the screen). <a href="/email-settings">Set up e-mail now</a></span></div>;
}

function Bell() {
  const [open, setOpen] = useState(false);
  const n = useLoad(() => api.get<{ unread: number; items: any[] }>('/notifications'), []);
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = setInterval(n.reload, 60_000); return () => clearInterval(t); }, [n.reload]);
  useEffect(() => { const f = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f); }, []);
  const unread = n.data?.unread ?? 0;
  return (
    <div className="bell" ref={ref}>
      <button className="icon-btn" aria-label={`Notifications (${unread} unread)`} onClick={() => { setOpen(!open); if (!open) n.reload(); }}><BellIcon size={19} />{unread > 0 && <span className="dot">{unread}</span>}</button>
      {open && (
        <div className="dropdown">
          <div className="row between" style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)' }}><b>Notifications</b>{unread > 0 && <button className="link" onClick={async () => { await api.post('/notifications/read'); n.reload(); }}>Mark all read</button>}</div>
          {!n.data?.items.length && <div className="empty">You're all caught up.</div>}
          {n.data?.items.map((i) => (
            <div key={i.id} className={`item ${i.read ? '' : 'unread'}`} onClick={async () => { await api.post('/notifications/read', { id: i.id }); setOpen(false); n.reload(); if (i.link) nav(i.link); }}>
              <b>{i.title}</b>{i.body && <div>{i.body}</div>}<small>{fmtDateTime(i.createdAt)}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Login() {
  const { login, setup, verifyMfa } = useAuth();
  const status = useLoad(() => api.get<{ needsSetup: boolean }>('/auth/setup-status'), []);
  const sso = useLoad(() => api.get<{ providers: string[] }>('/auth/sso/providers').catch(() => ({ providers: [] })), []);
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPw, setShowPw] = useState(false);
  // MFA step (after password, or arriving from SSO with ?mfa=<token>)
  const [mfa, setMfa] = useState<string | null>(() => new URLSearchParams(window.location.search).get('mfa'));
  const [code, setCode] = useState('');
  const [emailSent, setEmailSent] = useState(false);
  // CAPTCHA — always shown on login page
  const [cap, setCap] = useState<{ id: string; svg: string } | null>(null);
  const [capIn, setCapIn] = useState('');
  const loadCap = useCallback(async () => { try { setCap(await api.get('/auth/captcha')); setCapIn(''); } catch { /* ignore */ } }, []);
  // Load captcha as soon as setup-status is known and it's a login (not first-run setup)
  useEffect(() => { if (status.data && !status.data.needsSetup && !cap) loadCap(); }, [status.data, cap, loadCap]);
  const ssoErr = new URLSearchParams(window.location.search).get('sso');
  useEffect(() => { if (ssoErr) history.replaceState(null, '', window.location.pathname); }, [ssoErr]);
  const first = !!status.data?.needsSetup;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      if (first) { if (pw !== pw2) throw new Error('Passwords do not match'); await setup(company, email, pw); }
      else {
        const r = await login(email, pw, cap ? { id: cap.id, text: capIn } : undefined);
        if (r) setMfa(r.mfaToken);
      }
    } catch (x: any) {
      setErr(x.status === 428 ? 'Captcha incorrect — a new one has been loaded. Try again.' : x.message);
      loadCap(); // always refresh captcha after any attempt
    } finally { setBusy(false); }
  };

  const sendCode = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api.post<{ sent: boolean; devCode?: string }>('/auth/mfa/email-code', { mfaToken: mfa });
      setEmailSent(true);
      if (r.devCode) setErr(`Dev mode (no SMTP): your code is ${r.devCode}`);
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const confirmMfa = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await verifyMfa(mfa!, code); }
    catch (x: any) { setErr(x.message); }
    finally { setBusy(false); }
  };

  const feats = [[ShieldCheck, 'Role-based access with full audit trail'], [CheckCheck, 'Multi-level approvals with SLA escalation'], [IndianRupee, 'Payroll with PF, ESI, PT and TDS'], [Building2, 'Client portal for deployed resources']] as const;
  if (mfa) return (
    <div className="login-wrap">
      <div className="login-hero">
        <div className="brand"><Logo onBrand height={74} /></div>
        <div><h2>Two-step verification.</h2><ul className="feat"><li><ShieldCheck size={18} />Enter the 6-digit code from your authenticator app or e-mail</li></ul></div>
        <small style={{ opacity: .7 }}>Confidential — authorised users only</small>
      </div>
      <div className="login-form">
        <form className="login-card" onSubmit={confirmMfa}>
          <div><h1>Verification code</h1><p className="muted">Open your authenticator app, or ask for a code by e-mail, and enter it below.</p></div>
          <label className="field"><span>6-digit code</span><input className="input" inputMode="numeric" pattern="\d{6}" maxLength={6} autoFocus required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>
          {err && <div className="alert bad" role="alert">{err}</div>}
          <Btn kind="primary" type="submit" busy={busy} disabled={code.length !== 6}>Verify & sign in</Btn>
          <div className="row between" style={{ marginTop: 8 }}>
            <button type="button" className="link" onClick={sendCode} disabled={busy || emailSent}>{emailSent ? 'Code sent — check your e-mail' : 'Send a code to my e-mail instead'}</button>
            <button type="button" className="link" onClick={() => { setMfa(null); setEmailSent(false); setErr(''); }}>← Back to sign in</button>
          </div>
        </form>
      </div>
    </div>
  );
  return (
    <div className="login-wrap">
      <div className="login-hero">
        <div className="brand"><Logo onBrand height={74} /></div>
        <div>
          <h2>One platform for every people process.</h2>
          <ul className="feat">{feats.map(([I, t]) => <li key={t}><I size={18} />{t}</li>)}</ul>
        </div>
        <small style={{ opacity: .7 }}>Confidential — authorised users only</small>
      </div>
      <div className="login-form">
        {status.loading ? <Loading /> : status.error ? <div className="alert bad">Cannot reach the server. Is the API running on port 4000?</div> : (
          <form className="login-card" onSubmit={submit}>
            <div><h1>{first ? 'Set up ADRS HRMS' : 'Sign in'}</h1><p className="muted">{first ? 'Create the first Super Admin account. This screen appears only once.' : 'Use your ADRS work account.'}</p></div>
            {first && <label className="field"><span>Company name</span><input className="input" required value={company} onChange={(e) => setCompany(e.target.value)} autoFocus /></label>}
            <label className="field"><span>Email</span><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={!first} /></label>
            <label className="field"><span>Password</span>
              <div style={{ position: 'relative' }}>
                <input className="input" type={showPw ? 'text' : 'password'} autoComplete={first ? 'new-password' : 'current-password'} required value={pw} onChange={(e) => setPw(e.target.value)} style={{ paddingRight: 40 }} />
                <button type="button" onClick={() => setShowPw(!showPw)} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted, #888)', padding: 0 }} aria-label={showPw ? 'Hide password' : 'Show password'}>
                  {showPw ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              {first && <small className="muted">Min 8 characters with upper-case, lower-case, a digit and a special character.</small>}</label>
            {first && <label className="field"><span>Confirm password</span><input className="input" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>}
            {!first && (
              <div className="field">
                <span>Security check</span>
                <div className="row gap" style={{ alignItems: 'center' }}>
                  {cap ? (
                    <span dangerouslySetInnerHTML={{ __html: cap.svg }} style={{ borderRadius: 8, overflow: 'hidden', display: 'inline-block' }} />
                  ) : (
                    <div style={{ width: 150, height: 50, background: 'var(--surface-2)', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <span className="spinner" />
                    </div>
                  )}
                  <input className="input" style={{ width: 140 }} placeholder="Type the text above" required={!first} value={capIn} onChange={(e) => setCapIn(e.target.value)} aria-label="Captcha" />
                  <button type="button" className="icon-btn" onClick={loadCap} title="Refresh captcha">↻</button>
                </div>
              </div>
            )}
            {ssoErr && <div className="alert bad" role="alert">{ssoErr === 'nouser' ? 'No ADRS account exists for that e-mail. Ask HR to create it first.' : ssoErr === 'state' ? 'The sign-in attempt expired — try again.' : 'Single sign-in failed. Try again or use your password.'}</div>}
            {err && <div className="alert bad" role="alert">{err}</div>}
            <Btn kind="primary" type="submit" busy={busy}>{first ? 'Create admin & continue' : 'Sign in'}</Btn>
            {!first && !!(sso.data?.providers?.length) && (
              <>
                <div className="row" style={{ alignItems: 'center', gap: 8, margin: '4px 0' }}><span style={{ flex: 1, height: 1, background: 'var(--line)' }} /><span className="muted" style={{ fontSize: 12 }}>or</span><span style={{ flex: 1, height: 1, background: 'var(--line)' }} /></div>
                <div className="row gap" style={{ flexWrap: 'wrap' }}>
                  {sso.data.providers.map((p) => (
                    <a key={p} className="btn default" href={`/api/v1/auth/sso/${p}/start`} style={{ textDecoration: 'none' }}>
                      Sign in with {p === 'google' ? 'Google' : 'Microsoft'}
                    </a>
                  ))}
                </div>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

function ForcePassword() {
  const { reload, logout } = useAuth();
  return (
    <div className="login-form" style={{ minHeight: '100vh' }}>
      <Card title="Set a new password">
        <p className="muted">Your account uses a temporary password. Choose a new one to continue.</p>
        <p className="muted" style={{ fontSize: 12 }}>Min 8 characters with upper-case, lower-case, a digit and a special character.</p>
        <PwForm onDone={reload} onCancel={logout} />
      </Card>
    </div>
  );
}
function PwForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [open, setOpen] = useState(true);
  const done = useRef(false);
  if (!open) return null;
  return <FormModal title="Change password" submitLabel="Update password" onClose={() => { setOpen(false); if (!done.current) onCancel(); }}
    fields={[{ name: 'currentPassword', label: 'Temporary / current password', type: 'password', required: true }, { name: 'newPassword', label: 'New password', type: 'password', required: true }]}
    onSubmit={async (v) => { await api.post('/auth/change-password', v); done.current = true; onDone(); }} />;
}

export default function App() {
  const { user, loading } = useAuth();
  useEffect(() => { try { document.documentElement.dataset.theme = localStorage.getItem('theme') === 'dark' ? 'dark' : 'light'; } catch { /* ignore */ } }, []);
  if (loading) return <Loading />;
  if (!user) return <Login />;
  if (user.mustChangePassword) return <ForcePassword />;
  const allowed = ROUTES.filter((r) => r.show(user));
  return (
    <Layout user={user}>
      <Routes>
        {allowed.map((r) => <Route key={r.path} path={r.path} element={r.el} />)}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
