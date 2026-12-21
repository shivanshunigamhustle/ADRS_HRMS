import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, Btn, Card, EmailNote, FormModal, Modal, PageHeader, Stat, Table, Tabs, fmtDate, fmtDateTime, title, useAction, useLoad } from '../ui';

// ================= Users & roles =================
export function Users() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/admin/users'), []);
  const pm = useLoad(() => api.get('/admin/permission-matrix').catch(() => null), []);
  const [tab, setTab] = useState('users');
  const [accountTab, setAccountTab] = useState<'employees' | 'access' | 'super'>('employees');
  const [add, setAdd] = useState(false);
  const [role, setRole] = useState<any>(null);
  const [shown, setShown] = useState<{ email: string; pw: string; emailed?: boolean } | null>(null);
  const { run } = useAction();
  const can = ['SUPER_ADMIN', 'HR_HEAD', 'IT_ADMIN'].includes(user!.role);
  const roleAdmin = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);
  const isSuper = user!.role === 'SUPER_ADMIN';
  const ROLES = [...(isSuper ? ['SUPER_ADMIN'] : []), 'EMPLOYEE', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'HR_HEAD', 'FINANCE', 'IT_ADMIN', 'ADMIN_VIEWER'];
  return (
    <>
      <PageHeader title="Users & roles" sub="Account control, unlock, password reset and role assignment" actions={roleAdmin && <Btn kind="primary" onClick={() => setAdd(true)}>Add user (no employee record)</Btn>} />
      <div className="alert info">Up to <b>5 people</b> can have <b>Super Admin</b> access (only a Super Admin can grant it). To remove access, use <b>Deactivate</b> or change the user&apos;s role; accounts are not permanently deleted so payroll, approvals and audit history remain available. The <b>HR Head</b> manages every other account: onboard people from <b>Employees</b> (choose their role and who they report to) so they get a profile, payslips and approvals; use <b>Add user</b> here only for accounts with no employee record. Credentials are e-mailed automatically once e-mail is set up.</div>
      <Tabs tabs={[{ key: 'users', label: 'Users' }, { key: 'matrix', label: 'Permission matrix' }]} value={tab} onChange={setTab} />
      {tab === 'users' ? (<>
        <Tabs tabs={[{ key: 'employees', label: 'Employees' }, { key: 'access', label: 'Website access' }, { key: 'super', label: 'Super Admins' }]} value={accountTab} onChange={(v) => setAccountTab(v as typeof accountTab)} />
        <Card pad={false}><Async state={s}>{(rows) => <Table search cols={[{ key: 'name', label: 'Name', render: (u: any) => <b>{u.name ?? '—'}</b> }, { key: 'email', label: 'Email' }, { key: 'role', label: 'Role', render: (u: any) => title(u.role) }, { key: 'panel', label: 'Panel', render: (u: any) => title(u.panel) }, { key: 'status', label: 'Status', render: (u: any) => <Badge v={u.locked ? 'BLOCKED' : u.status} text={u.locked ? 'Locked' : undefined} /> }, { key: 'lastLogin', label: 'Last login', render: (u: any) => fmtDateTime(u.lastLogin) },
          { key: 'x', label: '', render: (u: any) => can && (u.role !== 'SUPER_ADMIN' || user!.role === 'SUPER_ADMIN') ? <div className="row gap wrap">
            <Btn className="sm" onClick={() => run(async () => { await api.patch(`/admin/users/${u.id}`, { status: u.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }); s.reload(); }, 'Updated')}>{u.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</Btn>
            {u.locked && <Btn className="sm" onClick={() => run(async () => { await api.patch(`/admin/users/${u.id}`, { unlock: true }); s.reload(); }, 'Unlocked')}>Unlock</Btn>}
            {isSuper && u.email === user!.email && <Btn className="sm" onClick={() => { const email = prompt('New login email:', u.email)?.trim(); if (email && email !== u.email) run(async () => { await api.patch(`/admin/users/${u.id}`, { email }); s.reload(); }, 'Email updated — use the new email next time you sign in'); }}>Change email</Btn>}
            <Btn className="sm" onClick={() => run(async () => { const r = await api.patch(`/admin/users/${u.id}`, { resetPassword: true }); setShown({ email: u.email, pw: r.tempPassword, emailed: r.emailed }); })}>Reset password</Btn>
            {roleAdmin && (u.role !== 'SUPER_ADMIN' || isSuper) && u.email !== user!.email && <Btn className="sm" onClick={() => setRole(u)}>Role</Btn>}</div> : null }]} rows={rows.filter((u: any) => accountTab === 'super' ? u.role === 'SUPER_ADMIN' : accountTab === 'employees' ? u.role === 'EMPLOYEE' : u.role !== 'EMPLOYEE' && u.role !== 'SUPER_ADMIN')} />}</Async></Card></>
      ) : (
        <Card><Async state={pm}>{(m: any) => m ? <>
          <p className="muted">{m.note}</p>
          <Table rowKey="0" cols={['Module', 'Admin', 'HR', 'Employee', 'Client'].map((l, i) => ({ key: String(i), label: l }))} rows={m.modules.map((r: string[]) => Object.fromEntries(r.map((v, i) => [String(i), v])))} />
          <p className="mt"><b>Roles:</b> {m.roles.map((r: string) => title(r)).join(' · ')}</p></> : null}</Async></Card>
      )}
      {add && <FormModal title="Add user" fields={[{ name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role', label: 'Role', type: 'select', required: true, options: [...(isSuper ? ['SUPER_ADMIN'] : []), 'HR_HEAD', 'HR_EXEC', 'RECRUITER', 'PAYROLL_EXEC', 'FINANCE', 'IT_ADMIN', 'ADMIN_VIEWER'].map((r) => ({ value: r, label: title(r) })) }]} onSubmit={async (v) => { const r = await api.post('/admin/users', v); setShown({ email: r.email, pw: r.tempPassword, emailed: r.emailed }); s.reload(); }} onClose={() => setAdd(false)} />}
      {role && <FormModal title={`Change role — ${role.email}`} fields={[{ name: 'role', label: 'Role', type: 'select', required: true, options: ROLES.map((r) => ({ value: r, label: title(r) })) }]} initial={{ role: role.role }} onSubmit={async (v) => { await api.patch(`/admin/users/${role.id}`, v); s.reload(); }} onClose={() => setRole(null)} />}
      {shown && <Modal title="Temporary password" onClose={() => setShown(null)}><div className="alert warn">{shown.email}<br />Shown once: <code style={{ fontSize: 16 }}>{shown.pw}</code><EmailNote emailed={shown.emailed} email={shown.email} /></div></Modal>}
    </>
  );
}

// ================= Organisation setup =================
export function Org() {
  const dep = useLoad(() => api.get<any[]>('/org/departments'), []);
  const des = useLoad(() => api.get<any[]>('/org/designations'), []);
  const hol = useLoad(() => api.get<any[]>('/leave/holidays'), []);
  const [form, setForm] = useState<string | null>(null);
  const { user } = useAuth();
  const can = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);
  const holidayCan = user!.role === 'SUPER_ADMIN';
  const { run } = useAction();
  return (
    <>
      <PageHeader title="Organisation setup" sub="Departments, designations and the working calendar" actions={can && <Btn onClick={() => run(async () => { const r = await api.post('/org/seed-it-roles'); dep.reload(); des.reload(); return r; }, 'Standard IT departments and roles added (existing ones kept)')}>Add standard IT roles</Btn>} />
      <div className="grid g3">
        <Card title="Departments" actions={can && <Btn className="sm" onClick={() => setForm('dep')}>Add</Btn>}><Async state={dep}>{(rows) => <ul className="list">{rows.map((d) => <li key={d.id}>{d.name}</li>)}</ul>}</Async></Card>
        <Card title="Designations" actions={can && <Btn className="sm" onClick={() => setForm('des')}>Add</Btn>}><Async state={des}>{(rows) => <ul className="list">{rows.map((d) => <li key={d.id}><span>{d.name}</span><span className="muted">{d.grade}</span></li>)}</ul>}</Async></Card>
        <Card title="Holiday calendar" actions={holidayCan && <Btn className="sm" onClick={() => setForm('hol')}>Add</Btn>}><Async state={hol}>{(rows) => <ul className="list">{rows.map((h) => <li key={h.id}><span>{h.name}</span><span className="muted">{fmtDate(h.date)} {holidayCan && <button className="link" onClick={() => run(async () => { await api.del(`/leave/holidays/${h.id}`); hol.reload(); })}>✕</button>}</span></li>)}</ul>}</Async></Card>
      </div>
      {form === 'dep' && <FormModal title="Add department" fields={[{ name: 'name', label: 'Name', required: true }]} onSubmit={async (v) => { await api.post('/org/departments', v); dep.reload(); }} onClose={() => setForm(null)} />}
      {form === 'des' && <FormModal title="Add designation" fields={[{ name: 'name', label: 'Name', required: true }, { name: 'grade', label: 'Grade' }]} onSubmit={async (v) => { await api.post('/org/designations', v); des.reload(); }} onClose={() => setForm(null)} />}
      {form === 'hol' && holidayCan && <FormModal title="Add holiday" fields={[{ name: 'date', label: 'Date', type: 'date', required: true }, { name: 'name', label: 'Name', required: true }]} onSubmit={async (v) => { await api.post('/leave/holidays', v); hol.reload(); }} onClose={() => setForm(null)} />}
    </>
  );
}

// ================= Approval matrix =================
export function ApprovalMatrix() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/admin/approval-rules'), []);
  const [form, setForm] = useState<any>(null);
  const { run } = useAction();
  const can = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);
  const fields = [{ name: 'requestType', label: 'Request type', required: true }, { name: 'measure', label: 'Condition measured', type: 'select' as const, options: ['days', 'amount', 'flag', 'none'].map((x) => ({ value: x, label: x })) }, { name: 'minVal', label: 'Min value', type: 'number' as const }, { name: 'maxVal', label: 'Max value (blank = no limit)', type: 'number' as const }, { name: 'chain', label: 'Approval chain', required: true, hint: 'e.g. L1,L2,HR — L1/L2/L3 follow the reporting hierarchy; HR, FINANCE, ADMIN are fixed role steps' }, { name: 'slaHours', label: 'SLA hours per level', type: 'number' as const }, { name: 'description', label: 'Description' }];
  return (
    <>
      <PageHeader title="Approval hierarchy & matrix" sub="Chains are built from each employee's reporting line — no approver is hard-coded. Lapsed SLAs escalate automatically." actions={can && <Btn kind="primary" onClick={() => setForm({})}>Add rule</Btn>} />
      <Card pad={false}><Async state={s}>{(rows) => <Table cols={[{ key: 'requestType', label: 'Request', render: (r: any) => <b>{title(r.requestType)}</b> }, { key: 'description', label: 'Condition' }, { key: 'range', label: 'Range', render: (r: any) => r.measure === 'none' ? 'Any' : `${r.measure}: ${r.minVal} – ${r.maxVal ?? '∞'}` }, { key: 'chain', label: 'Chain', render: (r: any) => r.chain.split(',').map((c: string, i: number) => <span key={i}>{i > 0 && ' → '}<Badge v="INFO" text={c} /></span>) }, { key: 'slaHours', label: 'SLA (h)' }, { key: 'active', label: 'Active', render: (r: any) => <Badge v={r.active ? 'ACTIVE' : 'INACTIVE'} /> },
          { key: 'x', label: '', render: (r: any) => can ? <div className="row gap"><Btn className="sm" onClick={() => setForm(r)}>Edit</Btn><Btn className="sm" onClick={() => run(async () => { await api.put(`/admin/approval-rules/${r.id}`, { active: !r.active }); s.reload(); })}>{r.active ? 'Disable' : 'Enable'}</Btn></div> : null }]} rows={rows} />}</Async></Card>
      {form && <FormModal wide title={form.id ? 'Edit rule' : 'Add rule'} fields={fields} initial={{ measure: 'none', minVal: 0, slaHours: 48, ...form }} onSubmit={async (v) => { const body = { ...v, maxVal: v.maxVal ?? null }; form.id ? await api.put(`/admin/approval-rules/${form.id}`, body) : await api.post('/admin/approval-rules', body); s.reload(); }} onClose={() => setForm(null)} />}
    </>
  );
}

// ================= Settings =================
const LABELS: Record<string, string> = {
  regularisationMonthlyLimit: 'Regularisations per month (before L2 needed)', regularisationWindowDays: 'Regularisation window (days)', worklogBackdateDays: 'Work-log back-date window (days)', worklogMaxHoursPerDay: 'Max logged hours per day', worklogMinDescription: 'Min work-log description length',
  wfhMonthlyLimit: 'WFH days per month', noticePeriodDays: 'Notice period (days)', approvalSlaHours: 'Default approval SLA (hours)', pfWageCeiling: 'PF wage ceiling (₹)', pfCapped: 'Cap PF at ceiling', esiWageLimit: 'ESI wage limit (₹)', esiEmployeePct: 'ESI employee rate', esiEmployerPct: 'ESI employer rate',
  stdDeductionNew: 'Standard deduction — new regime (₹)', stdDeductionOld: 'Standard deduction — old regime (₹)', payslipPasswordProtect: 'Password-protect payslip PDFs (DOB: DDMMYYYY)', companyName: 'Company name', companyAddress: 'Company address',
  attendanceCheckInTime: 'Common check-in time', attendanceCheckOutTime: 'Common check-out time', attendanceReminderMinutes: 'Attendance reminder lead time (minutes)', attendanceRemindersEnabled: 'Send attendance reminder emails',
};
export function Settings() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<Record<string, any>>('/admin/settings'), []);
  const [v, setV] = useState<Record<string, any> | null>(null);
  const { run, busy } = useAction();
  const can = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);
  const cur = v ?? s.data ?? {};
  const weeklyOffs = Array.isArray(cur.weeklyOffs) ? cur.weeklyOffs : [];
  const weekDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return (
    <>
      <PageHeader title="Policy configuration" sub="Statutory rates and thresholds are configuration, not code. Have your compliance consultant validate them each financial year." actions={can && v && <Btn kind="primary" busy={busy} onClick={() => run(async () => { await api.put('/admin/settings', v); setV(null); s.reload(); }, 'Policies saved (audited)')}>Save changes</Btn>} />
      <Async state={s}>{(d) => (
        <Card><div className="form-grid">
           <div className="field full"><span>Weekly off days</span><div className="row gap wrap">{weekDays.map((day, i) => <label key={day} className="check"><input type="checkbox" disabled={!can} checked={weeklyOffs.includes(i)} onChange={(e) => setV({ ...cur, weeklyOffs: e.target.checked ? [...weeklyOffs, i].sort() : weeklyOffs.filter((x: number) => x !== i) })} /><span>{day}</span></label>)}</div><small className="muted">Saturday is working unless selected here.</small></div>
           {Object.keys(LABELS).map((k) => (
            <label key={k} className={`field ${typeof d[k] === 'boolean' ? 'check' : ''}`}>
              {typeof d[k] !== 'boolean' && <span>{LABELS[k]}</span>}
              {typeof d[k] === 'boolean' ? <><input type="checkbox" disabled={!can} checked={!!cur[k]} onChange={(e) => setV({ ...cur, [k]: e.target.checked })} /><span>{LABELS[k]}</span></>
                : <input className="input" disabled={!can} type={typeof d[k] === 'number' ? 'number' : /Time$/.test(k) ? 'time' : 'text'} step="any" value={cur[k]} onChange={(e) => setV({ ...cur, [k]: typeof d[k] === 'number' ? Number(e.target.value) : e.target.value })} />}
            </label>
          ))}
          <div className="full"><h3>Professional tax slabs (Madhya Pradesh)</h3><Table rowKey="amount" cols={[{ key: 'upTo', label: 'Monthly gross up to (₹)', render: (r: any) => r.upTo ?? 'above' }, { key: 'amount', label: 'PT per month (₹)' }]} rows={d.ptSlabsMP} /></div>
        </div></Card>
      )}</Async>
    </>
  );
}

// ================= Audit =================
export function Audit() {
  const [q, setQ] = useState('');
  const s = useLoad(() => api.get<any[]>(`/audit-logs?q=${encodeURIComponent(q)}`), [q]);
  const sec = useLoad(() => api.get('/audit-logs/security').catch(() => null), []);
  const [open, setOpen] = useState<any>(null);
  return (
    <>
      <PageHeader title="Audit & activity logs" sub="Append-only record of who did what, when and from where" />
      {sec.data && <div className="grid g3 mb"><Stat label="Failed logins (24h)" value={sec.data.failedLogins24h} tone={sec.data.failedLogins24h > 5 ? 'bad' : undefined} /><Stat label="Sensitive-data reveals (7d)" value={sec.data.sensitiveReveals7d} /><Stat label="Permission changes & overrides (7d)" value={sec.data.permissionChanges7d} /></div>}
      <Card pad={false}>
        <div style={{ padding: 14 }}><input className="input table-search" placeholder="Filter by action, user or entity…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter audit log" />
          <Async state={s} empty="No log entries.">{(rows) => <Table cols={[{ key: 'createdAt', label: 'When', render: (r: any) => fmtDateTime(r.createdAt) }, { key: 'userEmail', label: 'User' }, { key: 'action', label: 'Action', render: (r: any) => <b>{r.action}</b> }, { key: 'entity', label: 'Entity' }, { key: 'ip', label: 'IP' }]} rows={rows} onRow={(r: any) => setOpen(r)} />}</Async></div>
      </Card>
      {open && <Modal title="Log entry" onClose={() => setOpen(null)} wide><pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{JSON.stringify({ ...open, oldValue: open.oldValue && JSON.parse(open.oldValue), newValue: open.newValue && JSON.parse(open.newValue) }, null, 2)}</pre></Modal>}
    </>
  );
}

// ================= Health & integrations =================
export function Health() {
  const s = useLoad(() => api.get('/admin/health'), []);
  const ig = useLoad(() => api.get<any[]>('/admin/integrations'), []);
  const { user } = useAuth();
  const { run } = useAction();
  return (
    <>
      <PageHeader title="System health & integrations" actions={<Btn onClick={s.reload}>Refresh</Btn>} />
      <Async state={s}>{(h: any) => <div className="grid g4"><Stat label="API status" value={h.status} tone="good" hint={`Uptime ${Math.floor(h.uptimeSec / 60)} min`} /><Stat label="DB latency" value={`${h.dbLatencyMs} ms`} /><Stat label="Memory" value={`${h.memoryMB} MB`} hint={h.node} /><Stat label="DB size" value={`${h.dbSizeMB} MB`} hint={`${h.uploadedFiles} uploaded files`} />
        <Stat label="Users" value={h.users} /><Stat label="Pending approvals" value={h.pendingApprovals} /><Stat label="Unread notifications" value={h.unreadNotifications} /></div>}</Async>
      {user!.role === 'SUPER_ADMIN' && <div className="mt row gap"><Btn onClick={() => { const to = prompt('Send a test e-mail to:', user!.email); if (to) run(() => api.post('/admin/integrations/test-email', { to }), 'Test e-mail sent — check the inbox'); }}>Send test e-mail</Btn></div>}
      {user!.role === 'SUPER_ADMIN' && <div className="mt"><Btn onClick={() => run(async () => { const r = await api.post('/admin/jobs/escalate'); return r; }, 'Escalation job executed')}>Run SLA escalation now</Btn></div>}
      <Card title="Integration console" className="mt" pad={false}><Async state={ig}>{(rows) => <Table rowKey="name" cols={[{ key: 'name', label: 'Integration', render: (r: any) => <b>{r.name}</b> }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status === 'ACTIVE' || r.status === 'READY' ? 'ACTIVE' : r.status === 'NOT_CONFIGURED' ? 'INACTIVE' : 'PENDING'} text={title(r.status)} /> }, { key: 'note', label: 'Notes' }]} rows={rows} />}</Async></Card>
    </>
  );
}

// ================= Email settings (Super Admin) =================
const PRESETS: Record<string, { host: string; port: number; secure: boolean; hint: string }> = {
  gmail: { host: 'smtp.gmail.com', port: 587, secure: false, hint: 'Use a Gmail App Password (16 characters), not your normal password. Create one at myaccount.google.com → Security → 2-Step Verification → App passwords.' },
  outlook: { host: 'smtp.office365.com', port: 587, secure: false, hint: 'Use your Microsoft 365 address. SMTP AUTH must be enabled for the mailbox by your tenant admin.' },
  zoho: { host: 'smtp.zoho.in', port: 587, secure: false, hint: 'Use a Zoho app-specific password. Use smtp.zoho.com if your account is outside India.' },
  custom: { host: '', port: 587, secure: false, hint: 'Enter your provider’s SMTP details. Port 465 usually means SSL/TLS on; 587 means off (STARTTLS).' },
};
export function EmailSettings() {
  const { user } = useAuth();
  const s = useLoad(() => api.get('/admin/email-settings'), []);
  const [preset, setPreset] = useState('gmail');
  const [f, setF] = useState({ host: 'smtp.gmail.com', port: 587, secure: false, user: '', pass: '', from: '' });
  const [loaded, setLoaded] = useState(false);
  const { run, busy } = useAction();
  if (s.data && !loaded) { setLoaded(true); if (s.data.current) { setF({ ...f, host: s.data.current.host, port: s.data.current.port, secure: s.data.current.secure, user: s.data.current.user ?? '', from: s.data.current.from ?? '' }); setPreset('custom'); } }
  const pick = (k: string) => { setPreset(k); const p = PRESETS[k]; setF({ ...f, host: p.host || f.host, port: p.port, secure: p.secure }); };
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  return (
    <>
      <PageHeader title="Email settings" sub="Used to e-mail each new user their login details, plus approval and payslip notifications" />
      <Async state={s}>{(d: any) => (
        <div className="grid g-main">
          <Card title="SMTP server" actions={<Badge v={d.configured ? 'ACTIVE' : 'INACTIVE'} text={d.configured ? `Active (${d.current.source === 'app' ? 'saved in app' : '.env file'})` : 'Not configured'} />}>
            <div className="form-grid">
              <label className="field full"><span>Provider</span><select className="input" value={preset} onChange={(e) => pick(e.target.value)}><option value="gmail">Gmail / Google Workspace</option><option value="outlook">Outlook / Microsoft 365</option><option value="zoho">Zoho Mail</option><option value="custom">Other SMTP server</option></select><small className="muted">{PRESETS[preset].hint}</small></label>
              <label className="field"><span>SMTP host</span><input className="input" value={f.host} onChange={(e) => set('host', e.target.value)} /></label>
              <label className="field"><span>Port</span><input className="input" type="number" value={f.port} onChange={(e) => set('port', Number(e.target.value))} /></label>
              <label className="field"><span>Username (usually the full e-mail)</span><input className="input" autoComplete="off" value={f.user} onChange={(e) => { set('user', e.target.value); if (!f.from || f.from === f.user) setF((x) => ({ ...x, user: e.target.value, from: e.target.value })); }} /></label>
              <label className="field"><span>Password / App password {d.hasPassword && <small className="muted">(saved — leave blank to keep)</small>}</span><input className="input" type="password" autoComplete="new-password" value={f.pass} onChange={(e) => set('pass', e.target.value)} /></label>
              <label className="field"><span>"From" address</span><input className="input" placeholder='ADRS HRMS <hr@yourcompany.com>' value={f.from} onChange={(e) => set('from', e.target.value)} /></label>
              <label className="field check"><input type="checkbox" checked={f.secure} onChange={(e) => set('secure', e.target.checked)} /><span>Use SSL/TLS directly (tick for port 465)</span></label>
              <div className="modal-actions full">
                {d.configured && d.current.source === 'app' && <Btn kind="danger" onClick={() => run(async () => { await api.del('/admin/email-settings'); s.reload(); }, 'Removed')}>Remove</Btn>}
                <Btn kind="primary" busy={busy} disabled={!f.host || !f.from} onClick={() => run(async () => { await api.put('/admin/email-settings', { ...f, user: f.user || undefined, pass: f.pass || undefined }); set('pass', ''); s.reload(); }, 'Connected to the mail server and saved')}>Verify connection & save</Btn>
              </div>
            </div>
          </Card>
          <Card title="Send a test e-mail">
            <p className="muted">After saving, send yourself a test to confirm delivery.</p>
            <Btn disabled={!d.configured} onClick={() => { const to = prompt('Send a test e-mail to:', user!.email); if (to) run(() => api.post('/admin/integrations/test-email', { to }), 'Test e-mail sent — check the inbox (and spam)'); }}>Send test e-mail</Btn>
            <h3 className="mt">Where e-mails are used</h3>
            <ul className="list"><li>Login credentials for every new account</li><li>Approval, leave, payslip and task notifications</li></ul>
          </Card>
        </div>
      )}</Async>
    </>
  );
}

// ================= Email centre (Super Admin) =================
export function EmailCenter() {
  const employees = useLoad(() => api.get<any[]>('/admin/users'), []);
  const deliveries = useLoad(() => api.get<any[]>('/admin/email-deliveries?take=300'), []);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const { run, busy } = useAction();
  const send = async () => {
    if (!subject.trim() || !message.trim()) throw new Error('Subject and message are required');
    await api.post('/admin/send-email', { userId: to || undefined, subject, message });
    setSubject(''); setMessage(''); deliveries.reload();
  };
  return (
    <>
      <PageHeader title="Email centre" sub="Send a message and check delivery status for holiday and manual emails" />
      <div className="grid g-main">
        <Card title="Send email">
          <div className="form-grid">
            <label className="field full"><span>Send to</span><select className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">All active employees</option>{(employees.data ?? []).filter((u: any) => u.name && u.status === 'ACTIVE').map((u: any) => <option key={u.id} value={u.id}>{u.name} — {u.email}</option>)}</select></label>
            <label className="field full"><span>Subject</span><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" /></label>
            <label className="field full"><span>Message</span><textarea className="input" rows={7} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Write your message..." /></label>
            <div className="modal-actions full"><Btn kind="primary" busy={busy} onClick={() => run(send, 'Email queued and delivery report updated')}>Send email</Btn></div>
          </div>
        </Card>
        <Card title="Recent delivery report" pad={false}><Async state={deliveries} empty="No email deliveries yet.">{(rows) => <Table search cols={[
          { key: 'createdAt', label: 'When', render: (r: any) => fmtDateTime(r.createdAt) },
          { key: 'recipient', label: 'Employee', render: (r: any) => <span><b>{r.recipientName ?? r.recipientUser?.employee?.name ?? '—'}</b><br /><small className="muted">{r.recipientEmail}</small></span> },
          { key: 'subject', label: 'Subject' }, { key: 'kind', label: 'Type' },
          { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status === 'SENT' ? 'ACTIVE' : r.status === 'FAILED' ? 'REJECTED' : 'PENDING'} text={r.status} /> },
          { key: 'error', label: 'Details', render: (r: any) => r.error ?? '—' },
        ]} rows={rows} />}</Async></Card>
      </div>
    </>
  );
}
