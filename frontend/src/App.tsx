import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  LayoutDashboard, Sun, Clock, Plane, ListChecks, PencilLine, Table2, IndianRupee, Wallet, UserRound, Star, Laptop, DoorOpen, CheckCheck, Users, UsersRound, UserPlus,
  CalendarCheck, CalendarDays, Building2, Eye, Trophy, Boxes, LogOut, ShieldCheck, Network, GitBranch, SlidersHorizontal, ScrollText, HeartPulse, Contact, FileText, Megaphone,
  LifeBuoy, BarChart3, Bell as BellIcon, Menu, Briefcase, Circle, ChevronDown, FolderKanban, Award, Gift, Search, Settings2, Mail, LockKeyhole, RefreshCw, LogIn, EyeOff, type LucideIcon,
} from 'lucide-react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, type User } from './auth';
import { api } from './api';
import { Btn, Card, FormModal, Loading, Logo, Modal, fmtDateTime, useLoad } from './ui';
import * as Me from './pages/Employee';
import * as Hr from './pages/Hr';
import * as Ad from './pages/Admin';
import * as Sh from './pages/Shared';
import * as Cl from './pages/Client';
import * as It from './pages/It';

const ICON: Record<string, LucideIcon> = {
  '/': LayoutDashboard, '/today': Sun, '/attendance': Clock, '/leave': Plane, '/tasks': ListChecks, '/worklogs': PencilLine, '/timesheets': Table2, '/payslips': IndianRupee, '/claims': Wallet,
  '/profile': UserRound, '/profile-settings': Settings2, '/notifications': BellIcon, '/admin-notifications': BellIcon, '/performance': Star, '/assets': Laptop, '/exit': DoorOpen, '/approvals': CheckCheck, '/team': UsersRound, '/employees': Users, '/teams': Network, '/recruitment': UserPlus,
  '/attendance-admin': CalendarCheck, '/leave-admin': CalendarDays, '/payroll': IndianRupee, '/clients': Building2, '/oversight': Eye, '/hr-performance': Trophy, '/asset-register': Boxes, '/exits': DoorOpen,
  '/users': ShieldCheck, '/org': Building2, '/approval-matrix': GitBranch, '/settings': SlidersHorizontal, '/audit': ScrollText, '/health': HeartPulse, '/email-center': Mail, '/projects': FolderKanban, '/project-overview': FolderKanban, '/skills': Award, '/referrals': Gift, '/resources': Contact, '/requests': UserPlus,
  '/client-timesheets': Table2, '/contracts': FileText, '/client-users': Users, '/directory': Contact, '/announcements': Megaphone, '/tickets': LifeBuoy, '/reports': BarChart3,
};

const ADMIN = ['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN'];
const HRALL = ['HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'FINANCE'];
const isEmp = (u: User) => !!u.employee;
const inRoles = (...r: string[]) => (u: User) => r.includes(u.role);
const any = (...f: ((u: User) => boolean)[]) => (u: User) => f.some((x) => x(u));
const HR_OR_ADMIN = inRoles(...ADMIN, ...HRALL);

interface RouteDef { path: string; label: string; group: string; show: (u: User) => boolean; el: ReactNode; nav?: (u: User) => boolean; top?: boolean }
const ROUTES: RouteDef[] = [
  { path: '/', label: 'Dashboard', group: 'Overview', show: () => true, el: <Sh.Dashboard /> },
  // self-service
  { path: '/today', label: 'Today', group: 'My Work', show: isEmp, el: <Me.Today /> },
  { path: '/attendance', label: 'Attendance', group: 'My Work', show: isEmp, el: <Me.Attendance /> },
  { path: '/leave', label: 'Leave', group: 'My Work', show: (u) => isEmp(u) && !['SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC'].includes(u.role), el: <Me.Leave /> },
  { path: '/projects', label: 'Projects & sprints', group: 'My Work', top: true, show: (u) => isEmp(u) && u.panel !== 'client' && !['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'].includes(u.role), el: <It.Projects /> },
  // Managers and HR roles can create/assign tasks even when their account has
  // no employee profile, so keep Tasks visible for those roles too.
  { path: '/tasks', label: 'Tasks', group: 'Operations', top: true, nav: isEmp, show: (u) => isEmp(u) || ['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'].includes(u.role), el: <Me.Tasks /> },
  { path: '/worklogs', label: 'Work logs', group: 'My Work', show: isEmp, el: <Me.WorkLogs /> },
  { path: '/timesheets', label: 'Timesheets', group: 'My Work', show: isEmp, el: <Me.Timesheets /> },
  { path: '/payslips', label: 'Payslips & tax', group: 'My Pay', show: isEmp, el: <Me.Payslips /> },
  { path: '/claims', label: 'Claims & loans', group: 'My Pay', show: isEmp, el: <Me.Claims /> },
  { path: '/profile', label: 'My profile', group: 'Me', show: isEmp, el: <Me.Profile /> },
  { path: '/profile-settings', label: 'Profile settings', group: 'Me', show: isEmp, el: <Me.ProfileSettings /> },
  { path: '/notifications', label: 'Notifications', group: 'Me', show: isEmp, el: <Me.Notifications /> },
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
  { path: '/leave-admin', label: 'Leave', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC'), el: <Hr.LeaveAdmin /> },
  { path: '/payroll', label: 'Payroll', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'PAYROLL_EXEC', 'FINANCE'), el: <Hr.Payroll /> },
  { path: '/clients', label: 'Clients & resources', group: 'Operations', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD', 'HR_EXEC', 'FINANCE', 'RECRUITER', 'PAYROLL_EXEC'), el: <Hr.Clients /> },
  { path: '/oversight', label: 'Work-log oversight', group: 'Operations', show: any(inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC'), (u) => u.isApprover), el: <Hr.Oversight /> },
  { path: '/hr-performance', label: 'Performance (all)', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC'), el: <Hr.PerformanceAll /> },
  { path: '/asset-register', label: 'Asset register', group: 'Operations', show: inRoles('SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN', 'ADMIN_VIEWER'), el: <Hr.AssetRegister /> },
  { path: '/exits', label: 'Exit & F&F', group: 'HR', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD', 'HR_EXEC', 'PAYROLL_EXEC', 'IT_ADMIN', 'FINANCE'), el: <Hr.Exits /> },
  { path: '/project-overview', label: 'Project oversight', group: 'Projects', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'), el: <It.Projects /> },
  // admin
  { path: '/users', label: 'Users & roles', group: 'Admin', show: inRoles('SUPER_ADMIN', 'IT_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD'), el: <Ad.Users /> },
  { path: '/org', label: 'Organisation setup', group: 'Admin', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD'), el: <Ad.Org /> },
  { path: '/approval-matrix', label: 'Approval matrix', group: 'Admin', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'), el: <Ad.ApprovalMatrix /> },
  { path: '/settings', label: 'Policies', group: 'Admin', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'), el: <Ad.Settings /> },
  { path: '/audit', label: 'Audit logs', group: 'Admin', show: inRoles('SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'), el: <Ad.Audit /> },
  { path: '/health', label: 'System health', group: 'Admin', show: inRoles(...ADMIN), el: <Ad.Health /> },
  { path: '/email-center', label: 'Email centre', group: 'Admin', show: inRoles('SUPER_ADMIN'), el: <Ad.EmailCenter /> },
  { path: '/admin-notifications', label: 'Notifications', group: 'Admin', show: inRoles('SUPER_ADMIN'), el: <Me.Notifications /> },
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
  { path: '/reports', label: 'Reports', group: 'Operations', show: (u) => u.panel === 'admin' || u.panel === 'hr', el: <Sh.Reports /> },
];

function Layout({ user, children }: { user: User; children: ReactNode }) {
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  const [instantPath, setInstantPath] = useState(loc.pathname);
  useEffect(() => { document.documentElement.dataset.theme = 'dark'; try { localStorage.setItem('theme', 'dark'); } catch { /* storage blocked */ } }, []);
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => setInstantPath(loc.pathname), [loc.pathname]);
  useEffect(() => {
    const closeProfile = (event: MouseEvent) => { if (!profileRef.current?.contains(event.target as Node)) setProfileOpen(false); };
    document.addEventListener('mousedown', closeProfile);
    return () => document.removeEventListener('mousedown', closeProfile);
  }, []);
  const visible = ROUTES.filter((r) => r.show(user) && (!r.nav || r.nav(user)));
  const hiddenFromMenus = new Set(['/projects', '/profile', '/notifications', '/admin-notifications', '/health']);
  const groups = [...new Set(visible.filter((r) => r.path !== '/' && !r.top && r.group !== 'Approvals' && (r.group !== 'Me' || isEmp(user)) && !hiddenFromMenus.has(r.path)).map((r) => r.group))];
  // Sidebar groups use an exclusive accordion: opening one closes every other group.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('navOpen') || '{}'); } catch { return {}; } });
  const activeGroup = visible.filter((r) => r.path !== '/' && !r.top && loc.pathname.startsWith(r.path)).sort((a, b) => b.path.length - a.path.length)[0]?.group;
  const isOpen = (g: string) => openGroups[g] ?? (g === 'Overview');
  const closeGroups = () => {
    setOpenGroups({});
    try { localStorage.setItem('navOpen', '{}'); } catch { /* storage blocked */ }
  };
  const markNav = (path: string) => { setInstantPath(path); closeGroups(); };
  useEffect(() => {
    const closeOnPageClick = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && !target.closest('.sidebar')) closeGroups();
    };
    document.addEventListener('pointerdown', closeOnPageClick);
    return () => document.removeEventListener('pointerdown', closeOnPageClick);
  }, []);
  const toggleGroup = (g: string) => setOpenGroups((o) => {
    const next = !isOpen(g);
    const n = Object.fromEntries(groups.map((name) => [name, name === g && next]));
    try { localStorage.setItem('navOpen', JSON.stringify(n)); } catch { /* storage blocked */ }
    return n;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to main content</a>
      {open && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Primary">
        <nav className="nav" aria-label="Primary navigation">
          {visible.filter((r) => r.path === '/').map((r) => (
            <NavLink key={r.path} to={r.path} end onClick={() => markNav(r.path)} className={({ isActive }) => `top-dashboard-link ${(isActive || instantPath === r.path) ? 'active' : ''}`}><span className="ico"><LayoutDashboard size={17} strokeWidth={1.9} /></span>{r.label}</NavLink>
          ))}
          {visible.filter((r) => r.path === '/approvals').map((r) => (
            <NavLink key={r.path} to={r.path} onClick={() => markNav(r.path)} className={({ isActive }) => `top-project-link ${(isActive || instantPath === r.path) ? 'active' : ''}`}>{r.label}</NavLink>
          ))}
          {visible.filter((r) => r.top).map((r) => (
            <NavLink key={r.path} to={r.path} onClick={() => markNav(r.path)} className={({ isActive }) => `top-project-link ${(isActive || instantPath === r.path) ? 'active' : ''}`}>{r.label}</NavLink>
          ))}
          {groups.map((g) => (
            <div key={g}>
              <button type="button" className={`nav-group ${activeGroup === g ? 'active' : ''}`} aria-expanded={isOpen(g)} onClick={() => toggleGroup(g)}>{g}<ChevronDown size={14} className={isOpen(g) ? '' : 'rot'} /></button>
              {isOpen(g) && <div className="nav-menu">{visible.filter((r) => r.group === g && !hiddenFromMenus.has(r.path)).map((r) => (
                <NavLink key={r.path} to={r.path} end={r.path === '/'} onClick={() => markNav(r.path)} className={({ isActive }) => ((isActive || instantPath === r.path) ? 'active' : '')}><span className="ico">{(() => { const I = ICON[r.path] ?? Circle; return <I size={17} strokeWidth={1.9} />; })()}</span>{r.label}</NavLink>
              ))}</div>}
            </div>
          ))}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="row gap"><button className="icon-btn menu-btn" onClick={() => setOpen(!open)} aria-label="Menu"><Menu size={19} /></button><div className="topbar-brand"><Logo height={48} /></div></div>
          <div className="row gap">
            <button className="icon-btn global-search-button" onClick={() => setSearchOpen(true)} aria-label="Search pages" title="Search pages (Ctrl+K)"><Search size={19} /><span>Search</span><kbd>Ctrl K</kbd></button>
            <Bell />
            <div className="profile-menu-wrap" ref={profileRef}>
              <button className="userchip" type="button" aria-expanded={profileOpen} onClick={() => setProfileOpen(!profileOpen)}>
                <div className="avatar">{(user.employee?.name ?? user.email)[0].toUpperCase()}</div>
                <div className="who"><div style={{ fontWeight: 600 }}>{user.employee?.name ?? user.email}</div><div className="muted" style={{ fontSize: 12 }}>{user.role.replace(/_/g, ' ')}</div></div>
              </button>
              {profileOpen && <div className="dropdown profile-dropdown"><div className="profile-role">{user.role.replace(/_/g, ' ')}</div><button type="button" className="profile-signout" onClick={logout}><LogOut size={16} /> Sign out</button></div>}
            </div>
          </div>
        </header>
        <main className="content" id="main">{children}</main>
      </div>
      {searchOpen && <GlobalSearch routes={visible} onClose={() => setSearchOpen(false)} />}
    </div>
  );
}


function GlobalSearch({ routes, onClose }: { routes: RouteDef[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const people = useLoad(() => q.trim().length >= 2 ? api.get<any[]>(`/directory?q=${encodeURIComponent(q.trim())}`) : Promise.resolve([]), [q]);
  const needle = q.trim().toLowerCase();
  const pages = needle ? routes.filter((route) => `${route.label} ${route.group}`.toLowerCase().includes(needle)) : routes.filter((route) => route.path !== '/').slice(0, 8);
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [onClose]);
  const open = (path: string) => { nav(path); onClose(); };
  return (
    <Modal title="Search ADRS HRMS" onClose={onClose}>
      <label className="field"><span>Pages or people</span><input className="input global-search-input" autoFocus value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search pages or colleagues..." /></label>
      <div className="search-results">
        {pages.length > 0 && <><h3>Pages</h3>{pages.map((route) => (<button key={route.path} type="button" className="search-result" onClick={() => open(route.path)}><span>{route.label}</span><small>{route.group}</small></button>))}</>}
        {needle.length >= 2 && <><h3>People</h3>{people.loading ? <div className="muted">Searching...</div> : (people.data ?? []).slice(0, 8).map((person) => (<button key={person.id} type="button" className="search-result" onClick={() => open('/directory')}><span>{person.name}</span><small>{person.designation} - {person.department}</small></button>))}{people.data?.length === 0 && <div className="muted">No people found.</div>}</>}
      </div>
    </Modal>
  );
}
function Bell() {
  const [open, setOpen] = useState(false);
  const n = useLoad(() => api.get<{ unread: number; items: any[] }>('/notifications'), []);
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
            <div key={i.id} className={`item ${i.read ? '' : 'unread'}`} onClick={async () => { await api.post('/notifications/read', { id: i.id }); setOpen(false); n.reload(); }}>
              <b>{i.title}</b>{i.body && <div>{i.body}</div>}<small>{fmtDateTime(i.createdAt)}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Login() {
  const { login, setup } = useAuth();
  const status = useLoad(() => api.get<{ needsSetup: boolean }>('/auth/setup-status'), []);
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [captcha, setCaptcha] = useState<{ id: string; question: string } | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [screen, setScreen] = useState<'login' | 'forgot' | 'reset'>(() => new URLSearchParams(window.location.search).has('resetToken') ? 'reset' : 'login');
  const [resetToken] = useState(() => new URLSearchParams(window.location.search).get('resetToken') || '');
  const [notice, setNotice] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showPw2, setShowPw2] = useState(false);
  const first = !!status.data?.needsSetup;
  const loadCaptcha = async () => { setCaptcha(await api.get<{ id: string; question: string }>('/auth/captcha')); setCaptchaAnswer(''); };
  useEffect(() => { if (!first && !status.loading && !status.error) loadCaptcha().catch(() => undefined); }, [first, status.loading, status.error]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      if (first) { if (pw !== pw2) throw new Error('Passwords do not match'); await setup(company, email, pw); }
      else { if (!captcha) throw new Error('CAPTCHA is loading. Please retry.'); await login(email, pw, captcha.id, captchaAnswer); }
    } catch (x: any) { setErr(x.message); if (!first) loadCaptcha().catch(() => undefined); } finally { setBusy(false); }
  };
  const forgot = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(''); setNotice('');
    try { const r = await api.post<{ message: string }>('/auth/forgot-password', { email }); setNotice(r.message); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const reset = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      if (pw !== pw2) throw new Error('Passwords do not match');
      await api.post('/auth/reset-password', { token: resetToken, newPassword: pw });
      window.history.replaceState({}, '', window.location.pathname);
      setScreen('login'); setPw(''); setPw2(''); setNotice('Password reset successfully. You can now sign in.');
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const feats = [[ShieldCheck, 'Role-based access with full audit trail'], [CheckCheck, 'Multi-level approvals with SLA escalation'], [IndianRupee, 'Payroll with PF, ESI, PT and TDS'], [Building2, 'Client portal for deployed resources']] as const;
  return (
    <div className="login-wrap">
      
      <div className="login-hero">
        <picture className="login-logo">
          <img className="login-logo-image" src="/adrs-logo-mobile.png" alt="ADRS Innovation & Tech" />
        </picture>
        <span className="mobile-login-brand" aria-label="ADRS">ADRS</span>
        <div className="login-hero-copy">
          <h2>One platform for every people process.</h2>
          <ul className="feat">{feats.map(([I, t]) => <li key={t}><I size={18} />{t}</li>)}</ul>
        </div>
        <small style={{ opacity: .7 }}>Confidential — authorised users only</small>
      </div>
      <div className="login-form">
        {status.loading ? <Loading /> : status.error ? <div className="alert bad">Cannot reach the server. Is the API running on port 4000? <button className="btn" type="button" style={{ marginLeft: 8 }} onClick={status.reload}>Retry</button><div className="muted" style={{ marginTop: 6, fontSize: 12 }}>{status.error}</div></div> : (
          screen === 'forgot' ? <form className="login-card" onSubmit={forgot}>
            <div className="login-heading"><h1>Forgot password?</h1><p className="muted">Enter your work email and we’ll send a reset link if the account is active.</p><div className="card-rule" /></div>
            <label className="field login-field"><span><Mail size={17} /> Email</span><div className="login-input-wrap"><Mail size={18} /><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></div></label>
            {notice && <div className="alert ok" role="status">{notice}</div>}{err && <div className="alert bad" role="alert">{err}</div>}
            <Btn kind="primary" type="submit" busy={busy}>Send reset link</Btn>
            <button className="link" type="button" onClick={() => { setScreen('login'); setNotice(''); setErr(''); }}>← Back to sign in</button>
          </form> : screen === 'reset' ? <form className="login-card" onSubmit={reset}>
            <div className="login-heading"><h1>Reset password</h1><p className="muted">Choose a new password for your ADRS HRMS account.</p><div className="card-rule" /></div>
            <label className="field login-field"><span><LockKeyhole size={17} /> New password</span><div className="login-input-wrap"><LockKeyhole size={18} /><input className="input" type={showPw ? 'text' : 'password'} autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /><button className="password-toggle" type="button" aria-label={showPw ? 'Hide password' : 'Show password'} onClick={() => setShowPw(!showPw)}>{showPw ? <EyeOff size={18} /> : <Eye size={18} />}</button></div><small className="muted">Min 8 characters with upper-case, lower-case, a digit and a special character.</small></label>
            <label className="field login-field"><span>Confirm password</span><div className="login-input-wrap"><input className="input" type={showPw2 ? 'text' : 'password'} autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /><button className="password-toggle" type="button" aria-label={showPw2 ? 'Hide password' : 'Show password'} onClick={() => setShowPw2(!showPw2)}>{showPw2 ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
            {err && <div className="alert bad" role="alert">{err}</div>}
            <Btn kind="primary" type="submit" busy={busy}>Reset password</Btn>
          </form> : <form className="login-card" onSubmit={submit}>
            <div className="login-heading"><h1>{first ? 'Set up ADRS HRMS' : 'Sign in'}</h1><p className="muted">{first ? 'Create the first Super Admin account. This screen appears only once.' : 'Use your ADRS work account.'}</p><div className="card-rule" /></div>
            {first && <label className="field"><span>Company name</span><input className="input" required value={company} onChange={(e) => setCompany(e.target.value)} autoFocus /></label>}
            <label className="field login-field"><span><Mail size={17} /> Email</span><div className="login-input-wrap"><Mail size={18} /><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={!first} /></div></label>
            <label className="field login-field"><span><LockKeyhole size={17} /> Password</span><div className="login-input-wrap"><LockKeyhole size={18} /><input className="input" type={showPw ? 'text' : 'password'} autoComplete={first ? 'new-password' : 'current-password'} required value={pw} onChange={(e) => setPw(e.target.value)} /><button className="password-toggle" type="button" aria-label={showPw ? 'Hide password' : 'Show password'} onClick={() => setShowPw(!showPw)}>{showPw ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>
              {first && <small className="muted">Min 8 characters with upper-case, lower-case, a digit and a special character.</small>}</label>
            {!first && captcha && <div className="captcha-row"><label className="field login-field"><span><span className="captcha-label">CAPTCHA: {captcha.question}</span></span><input className="input" inputMode="numeric" pattern="[0-9]*" required value={captchaAnswer} onChange={(e) => setCaptchaAnswer(e.target.value)} /></label><button className="link captcha-refresh" type="button" onClick={loadCaptcha}><RefreshCw size={19} /> Get a new CAPTCHA</button></div>}
            {first && <label className="field"><span>Confirm password</span><div className="login-input-wrap"><input className="input" type={showPw2 ? 'text' : 'password'} autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /><button className="password-toggle" type="button" aria-label={showPw2 ? 'Hide password' : 'Show password'} onClick={() => setShowPw2(!showPw2)}>{showPw2 ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>}
            {!first && <button className="link" type="button" onClick={() => { setScreen('forgot'); setErr(''); setNotice(''); }}>Forgot password?</button>}
            {notice && <div className="alert ok" role="status">{notice}</div>}
            {err && <div className="alert bad" role="alert">{err}</div>}
            <Btn kind="primary" type="submit" busy={busy}>{!first && <LogIn size={19} />} {first ? 'Create admin & continue' : 'Sign in'}</Btn>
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
