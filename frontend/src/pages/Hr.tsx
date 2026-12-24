import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import {
  Async, Badge, Btn, Card, Confirm, DateInput, Empty, EmailNote, FormModal, KV, Modal, PageHeader, Stat, Table, Tabs, addDaysStr, fmtDate, fmtDateTime, fmtTime, inr, monthStr, title, todayStr, useAction, useLoad, useToast,
} from '../ui';
import { AttendanceCalendar, LeaveCalendar, UploadModal } from './Employee';

const opts = (rows: any[] | null | undefined, label: (r: any) => string = (r) => r.name) => (rows ?? []).map((r) => ({ value: r.id, label: label(r) }));
const BRANCH_OPTIONS = [{ value: 'Jabalpur', label: 'Jabalpur' }, { value: 'Bhopal', label: 'Bhopal' }];

// ================= Employees =================
export function Employees() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/employees'), []);
  const depts = useLoad(() => api.get<any[]>('/org/departments'), []);
  const desigs = useLoad(() => api.get<any[]>('/org/designations'), []);
  const [add, setAdd] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [created, setCreated] = useState<any>(null);
  const canEdit = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(user!.role);
  return (
    <>
      <PageHeader title="Employees" sub="Employee master — single source of truth" actions={canEdit && <Btn kind="primary" onClick={() => setAdd(true)}>Onboard employee</Btn>} />
      <Card pad={false}><Async state={s}>{(rows) => <div style={{ padding: 14 }}><Table search cols={[
        { key: '_serial', label: 'S.No.' }, { key: 'empCode', label: 'ID' }, { key: 'name', label: 'Name', render: (e: any) => <b>{e.name}</b> }, { key: 'department', label: 'Department', render: (e: any) => e.department?.name }, { key: 'designation', label: 'Designation', render: (e: any) => e.designation?.name },
        { key: 'manager', label: 'Reports to (L1)', render: (e: any) => e.manager?.name }, { key: 'type', label: 'Type', render: (e: any) => title(e.type) }, { key: 'doj', label: 'Joined', render: (e: any) => fmtDate(e.doj) }, { key: 'status', label: 'Status', render: (e: any) => <Badge v={e.status} /> },
      ]} rows={rows.map((e: any, i: number) => ({ ...e, _serial: i + 1 }))} onRow={(e: any) => setSel(e.id)} /></div>}</Async></Card>
      {add && <FormModal wide title="Onboard new employee" submitLabel="Create employee & account" fields={[
        ...(user!.role === 'SUPER_ADMIN' ? [{ name: 'empCode', label: 'Employee ID / Code (Super Admin only)', required: true, placeholder: 'e.g. ADRS-0001' }] : []), { name: 'name', label: 'Full name', required: true }, { name: 'email', label: 'Official email', type: 'email', required: true }, { name: 'phone', label: 'Mobile (10 digits)' }, { name: 'gender', label: 'Gender', type: 'select', options: [{ value: 'F', label: 'Female' }, { value: 'M', label: 'Male' }, { value: 'O', label: 'Other' }] },
        { name: 'dob', label: 'Date of birth', type: 'date' }, { name: 'doj', label: 'Date of joining', type: 'date', required: true }, { name: 'location', label: 'Branch', type: 'select', options: BRANCH_OPTIONS, required: true },
        { name: 'type', label: 'Employment type', type: 'select', options: ['PERMANENT', 'CONTRACT', 'INTERN', 'CONSULTANT'].map((x) => ({ value: x, label: title(x) })) },
        { name: 'departmentId', label: 'Department', type: 'select', options: opts(depts.data) }, { name: 'designationId', label: 'Designation', type: 'select', options: opts(desigs.data) },
        { name: 'role', label: 'System role', type: 'select', options: [{ value: 'EMPLOYEE', label: 'Employee' }, { value: 'HR_EXEC', label: 'HR Executive' }, { value: 'RECRUITER', label: 'Recruiter' }, { value: 'PAYROLL_EXEC', label: 'Payroll Executive' }, ...(['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role) ? [{ value: 'HR_HEAD', label: 'HR Head' }, { value: 'FINANCE', label: 'Finance Head' }, { value: 'IT_ADMIN', label: 'IT Admin' }, { value: 'ADMIN_VIEWER', label: 'Management (read-only)' }] : []), ...(user!.role === 'SUPER_ADMIN' ? [{ value: 'SUPER_ADMIN', label: 'Super Admin (max 5)' }] : [])] },
        { name: 'probationEnd', label: 'Probation end', type: 'date' }, { name: 'workDays', label: 'Working days', type: 'days', hint: 'Check the days on which this employee normally works.' }, { name: 'skills', label: 'Skills', type: 'text' },
        { name: 'pan', label: 'PAN' }, { name: 'aadhaar', label: 'Aadhaar (12 digits)' }, { name: 'bankName', label: 'Bank' }, { name: 'accountNo', label: 'Account number', hint: 'Enter 9–18 digits' }, { name: 'ifsc', label: 'IFSC' }, { name: 'uan', label: 'UAN' },
      ]} initial={{ type: 'PERMANENT', role: 'EMPLOYEE', location: 'Bhopal', doj: todayStr() }}
        onSubmit={async (v) => { const r = await api.post('/employees', { ...v, type: v.type || 'PERMANENT', role: v.role || 'EMPLOYEE' }); setCreated(r); s.reload(); }} onClose={() => setAdd(false)} />}
      {created && <Modal title="Employee created" onClose={() => setCreated(null)}><p><b>{created.employee.name}</b> ({created.employee.empCode}) was onboarded. Leave balances and the onboarding checklist were created automatically.</p><div className="alert warn">Temporary password (shown once): <code style={{ fontSize: 16 }}>{created.tempPassword}</code><br />Share it securely — the user must change it at first login.<EmailNote emailed={created.emailed} email={created.employee.email} /></div></Modal>}
      {sel && <EmployeeDetail id={sel} canEdit={canEdit} onClose={() => { setSel(null); s.reload(); }} depts={depts.data} desigs={desigs.data} emps={s.data} />}
    </>
  );
}
function EmployeeDetail({ id, canEdit, onClose, depts, desigs, emps }: { id: string; canEdit: boolean; onClose: () => void; depts: any; desigs: any; emps: any }) {
  const { user } = useAuth();
  const s = useLoad(() => api.get(`/employees/${id}`), [id]);
  const docs = useLoad(() => api.get<any[]>(`/employees/${id}/documents`), [id]);
  const adminSummary = useLoad(() => user?.role === 'SUPER_ADMIN' ? api.get<any>(`/employees/${id}/admin-summary`) : Promise.resolve(null), [id, user?.role]);
  const [edit, setEdit] = useState(false);
  const [remove, setRemove] = useState(false);
  const [up, setUp] = useState(false);
  const { run } = useAction();
  return (
    <Modal title="Employee record" onClose={onClose} wide>
      <Async state={s}>{(e: any) => (
        <>
          <div className="row between"><h3>{e.name} · {e.empCode}</h3><div className="row gap"><Badge v={e.status} />{canEdit && <><Btn className="sm" onClick={() => run(async () => { const r = await api.post(`/employees/${id}/resend-credentials`); if (!r.emailed) throw new Error(r.emailError || 'Email could not be delivered'); }, 'Login details re-sent')}>Resend login details</Btn><Btn onClick={() => setEdit(true)}>Edit</Btn>{user?.role === 'SUPER_ADMIN' && user.employee?.id !== id && <Btn kind="danger" onClick={() => setRemove(true)}>Delete employee</Btn>}</>}</div></div>
          <KV rows={[['Department', e.department?.name], ['Designation', e.designation?.name], ['Manager (L1)', e.manager?.name], ['Type', title(e.type)], ['Joined', fmtDate(e.doj)], ['Probation ends', fmtDate(e.probationEnd)], ['Email', e.email], ['Mobile', e.phone], ['Location', e.location], ['PAN', e.pan], ['Aadhaar', e.aadhaar], ['Bank a/c', e.accountNo], ['IFSC', e.ifsc], ['UAN', e.uan], ['Skills', e.skills], ['Tax regime', e.taxRegime]]} />
          {user?.role === 'SUPER_ADMIN' && <Card className="mt" title="Confidential employee summary"><Async state={adminSummary}>{(d: any) => <KV rows={[
            [`Leave used (${d.year})`, `${d.leave.used} / ${d.leave.allocated} days`],
            ['Annual CTC', d.salary ? inr(d.salary.ctc) : 'Not set'],
            ['Monthly gross', d.salary ? inr(d.salary.monthlyGross) : 'Not set'],
            [`Paid salary (${d.paid.payslips} payslips)`, inr(d.paid.totalNet)],
            ['Gross processed', inr(d.paid.totalGross)],
          ]} />}</Async><h4 className="mt">Leave history</h4><Async state={adminSummary} empty="No leave records.">{(d: any) => <Table cols={[{ key: 'type', label: 'Leave type' }, { key: 'fromDate', label: 'From' }, { key: 'toDate', label: 'To' }, { key: 'days', label: 'Days' }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'reason', label: 'Reason' }]} rows={d.leave.history} rowKey="id" />}</Async></Card>}
          <h3 className="mt">Teams & allocations</h3>
          <p>{e.teams.map((t: any) => t.name).join(', ') || 'No team'} · {e.allocations.map((a: any) => `${a.client} (${a.role}, ${a.pct}%)`).join('; ') || 'Not allocated to a client'}</p>
          <h3 className="mt">Project assignments</h3>
          {e.projects?.length ? <Table cols={[{ key: 'name', label: 'Project', render: (p: any) => <b>{p.name} ({p.code})</b> }, { key: 'role', label: 'Role' }, { key: 'allocPct', label: 'Allocation %' }, { key: 'status', label: 'Status', render: (p: any) => <Badge v={p.status} /> }]} rows={e.projects} /> : <p className="muted">No project team assignment. Add this employee from Project → Team → Add member.</p>}
          <h3 className="mt">Documents</h3>
          <Async state={docs} empty="No documents.">{(rows) => <Table cols={[{ key: 'type', label: 'Type' }, { key: 'name', label: 'File' }, { key: 'verified', label: 'Verified', render: (d: any) => d.verified ? <Badge v="VERIFIED" text="Verified" /> : canEdit ? <Btn className="sm" onClick={() => run(async () => { await api.post(`/documents/${d.id}/verify`); docs.reload(); }, 'Verified')}>Verify</Btn> : <Badge v="PENDING" /> }, { key: 'x', label: '', render: (d: any) => <Btn className="sm" onClick={() => run(() => api.download(`/documents/${d.id}/download`, d.name))}>Download</Btn> }]} rows={rows} />}</Async>
          {canEdit && <div className="mt"><Btn onClick={() => setUp(true)}>Upload document</Btn></div>}
          <h3 className="mt">Lifecycle</h3>
          <ul className="list">{e.lifecycle.map((l: any) => <li key={l.id}><span><b>{title(l.type)}</b> {l.detail}</span><span className="muted">{fmtDate(l.effective)}</span></li>)}</ul>
          {edit && <FormModal wide title="Edit employee" initial={e} fields={[
            ...(user?.role === 'SUPER_ADMIN' ? [{ name: 'empCode', label: 'Employee ID / Code (Super Admin only)', required: true }] : []), { name: 'name', label: 'Name' }, { name: 'email', label: 'Login email', type: 'email' }, { name: 'phone', label: 'Mobile' }, { name: 'departmentId', label: 'Department', type: 'select', options: opts(depts) }, { name: 'designationId', label: 'Designation', type: 'select', options: opts(desigs) },
            { name: 'type', label: 'Type', type: 'select', options: ['PERMANENT', 'CONTRACT', 'INTERN', 'CONSULTANT'].map((x) => ({ value: x, label: title(x) })) },
            { name: 'location', label: 'Branch', type: 'select', options: BRANCH_OPTIONS }, { name: 'workDays', label: 'Working days', type: 'days', hint: 'For a Monday-only employee, select only Monday.' }, { name: 'skills', label: 'Skills' }, { name: 'probationEnd', label: 'Probation end', type: 'date' }, { name: 'taxRegime', label: 'Tax regime', type: 'select', options: [{ value: 'NEW', label: 'New' }, { value: 'OLD', label: 'Old' }] },
            { name: 'pan', label: 'PAN (leave masked to keep)' }, { name: 'aadhaar', label: 'Aadhaar (leave masked to keep)' }, { name: 'accountNo', label: 'Bank account (leave masked to keep)', hint: 'Enter 9–18 digits' }, { name: 'ifsc', label: 'IFSC' }, { name: 'bankName', label: 'Bank' }, { name: 'uan', label: 'UAN' },
          ]} onSubmit={async (v) => { await api.put(`/employees/${id}`, v); s.reload(); }} onClose={() => setEdit(false)} />}
          {remove && <Confirm text={`Deactivate ${e.name}'s employee account? Payroll, approvals and audit history will be preserved.`} onYes={async () => { await api.del(`/employees/${id}`); onClose(); }} onClose={() => setRemove(false)} />}
          {up && <UploadModal empId={id} onClose={() => setUp(false)} onDone={() => docs.reload()} />}
        </>
      )}</Async>
    </Modal>
  );
}

// ================= Teams =================
export function Teams() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/teams'), []);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const depts = useLoad(() => api.get<any[]>('/org/departments'), []);
  const [add, setAdd] = useState(false);
  const [member, setMember] = useState<any>(null);
  const [lead, setLead] = useState<any>(null);
  const { run } = useAction();
  const canEdit = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(user!.role);
  return (
    <>
      <PageHeader title="Teams & reporting hierarchy" sub="Assigning a Team Lead updates members' L1 reporting line and approval chains automatically" actions={canEdit && <Btn kind="primary" onClick={() => setAdd(true)}>Create team</Btn>} />
      <Async state={s} empty="No teams yet.">{(rows) => <div className="grid g2">{rows.map((t) => (
        <Card key={t.id} title={t.name} actions={canEdit && <><Btn className="sm" onClick={() => setLead(t)}>Change lead</Btn><Btn className="sm" onClick={() => setMember(t)}>Add member</Btn></>}>
          <p className="muted">{t.department?.name} · Team Lead: <b>{t.lead?.name ?? 'none'}</b></p>
          <ul className="list">{t.members.filter((m: any) => m.empId !== t.leadId).map((m: any) => <li key={m.id}><span>{m.employee.name} <span className="muted">{m.employee.empCode}</span></span>{canEdit && <Btn className="sm" onClick={() => run(async () => { await api.del(`/teams/${t.id}/members/${m.empId}`); s.reload(); })}>Remove</Btn>}</li>)}</ul>
        </Card>))}</div>}</Async>
      {add && <FormModal title="Create team" fields={[{ name: 'name', label: 'Team name', required: true }, { name: 'departmentId', label: 'Department', type: 'select', options: opts(depts.data) }, { name: 'leadId', label: 'Team Lead', type: 'select', options: opts(emps.data, (e) => `${e.name} (${e.empCode})`) }]} onSubmit={async (v) => { await api.post('/teams', v); s.reload(); }} onClose={() => setAdd(false)} />}
      {member && <FormModal title={`Add member to ${member.name}`} fields={[{ name: 'empId', label: 'Employee', type: 'select', required: true, options: opts(emps.data, (e) => `${e.name} (${e.empCode})`) }]} onSubmit={async (v) => { await api.post(`/teams/${member.id}/members`, v); s.reload(); }} onClose={() => setMember(null)} />}
      {lead && <FormModal title={`Team Lead for ${lead.name}`} fields={[{ name: 'leadId', label: 'New Team Lead', type: 'select', required: true, options: opts(emps.data, (e) => `${e.name} (${e.empCode})`) }]} onSubmit={async (v) => { await api.put(`/teams/${lead.id}`, v); s.reload(); }} onClose={() => setLead(null)} />}
    </>
  );
}

// ================= Recruitment =================
const STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'JOINED', 'REJECTED'];
export function Recruitment() {
  const { user } = useAuth();
  const [tab, setTab] = useState('pipeline');
  const reqs = useLoad(() => api.get<any[]>('/recruitment/requisitions'), []);
  const cands = useLoad(() => api.get<any[]>('/recruitment/candidates'), []);
  const depts = useLoad(() => api.get<any[]>('/org/departments'), []);
  const desigs = useLoad(() => api.get<any[]>('/org/designations'), []);
  const [addReq, setAddReq] = useState(false);
  const [addC, setAddC] = useState(false);
  const [offer, setOffer] = useState<any>(null);
  const [conv, setConv] = useState<any>(null);
  const [done, setDone] = useState<any>(null);
  const { run } = useAction();
  const head = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);
  return (
    <>
      <PageHeader title="Recruitment (ATS)" actions={<><Btn onClick={() => setAddReq(true)}>New requisition</Btn><Btn kind="primary" onClick={() => setAddC(true)}>Add candidate</Btn></>} />
      <Tabs tabs={[{ key: 'pipeline', label: 'Pipeline' }, { key: 'reqs', label: 'Requisitions' }]} value={tab} onChange={setTab} />
      {tab === 'reqs' ? <Card pad={false}><Async state={reqs} empty="No requisitions.">{(rows) => <Table cols={[{ key: 'title', label: 'Position' }, { key: 'positions', label: 'Openings' }, { key: 'budget', label: 'Budget' }, { key: 'candidateCount', label: 'Candidates' }, { key: 'joined', label: 'Joined' }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'x', label: '', render: (r: any) => r.status === 'OPEN' ? <Btn className="sm" onClick={() => run(async () => { await api.patch(`/recruitment/requisitions/${r.id}`, { status: 'CLOSED' }); reqs.reload(); })}>Close</Btn> : null }]} rows={rows} />}</Async></Card> : (
        <Async state={cands} empty="No candidates yet.">{(rows) => <div className="board" style={{ gridTemplateColumns: 'repeat(6, minmax(190px, 1fr))' }}>{STAGES.map((st) => (
          <div key={st} className="col"><h4>{title(st)} · {rows.filter((c) => c.stage === st).length}</h4>
            {rows.filter((c) => c.stage === st).map((c) => (
              <div key={c.id} className="tcard" style={{ cursor: 'default' }}>
                <b>{c.name}</b><div className="muted">{c.requisition?.title ?? 'General pool'}</div>
                {c.offerCtc && <div>Offer {inr(c.offerCtc)}</div>}
                <div className="row gap wrap" style={{ marginTop: 8 }}>
                  {st !== 'JOINED' && st !== 'REJECTED' && st !== 'OFFER' && <Btn className="sm" onClick={() => run(async () => { await api.patch(`/recruitment/candidates/${c.id}`, { stage: STAGES[STAGES.indexOf(st) + 1] === 'OFFER' ? undefined : STAGES[STAGES.indexOf(st) + 1] }); cands.reload(); })} disabled={st === 'INTERVIEW'}>Next ›</Btn>}
                  {st === 'INTERVIEW' && head && <Btn className="sm" kind="primary" onClick={() => setOffer(c)}>Make offer</Btn>}
                  {st === 'OFFER' && <Btn className="sm" kind="primary" onClick={() => setConv(c)}>Onboard</Btn>}
                  {!['JOINED', 'REJECTED'].includes(st) && <Btn className="sm" onClick={() => run(async () => { await api.patch(`/recruitment/candidates/${c.id}`, { stage: 'REJECTED' }); cands.reload(); })}>Reject</Btn>}
                </div>
              </div>))}
          </div>))}</div>}</Async>
      )}
      {addReq && <FormModal title="New requisition" fields={[{ name: 'title', label: 'Position', required: true }, { name: 'departmentId', label: 'Department', type: 'select', options: opts(depts.data) }, { name: 'positions', label: 'Openings', type: 'number' }, { name: 'budget', label: 'Budget' }]} onSubmit={async (v) => { await api.post('/recruitment/requisitions', v); reqs.reload(); }} onClose={() => setAddReq(false)} />}
      {addC && <FormModal title="Add candidate" fields={[{ name: 'requisitionId', label: 'Requisition', type: 'select', options: opts(reqs.data, (r) => r.title) }, { name: 'name', label: 'Name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'phone', label: 'Phone' }, { name: 'source', label: 'Source' }, { name: 'expectedCtc', label: 'Expected CTC (₹/yr)', type: 'number' }]} onSubmit={async (v) => { await api.post('/recruitment/candidates', v); cands.reload(); reqs.reload(); }} onClose={() => setAddC(false)} />}
      {offer && <FormModal title={`Offer for ${offer.name}`} submitLabel="Approve & release offer" fields={[{ name: 'offerCtc', label: 'Annual CTC (₹)', type: 'number', required: true }]} onSubmit={async (v) => { await api.patch(`/recruitment/candidates/${offer.id}`, { stage: 'OFFER', offerCtc: v.offerCtc }); cands.reload(); }} onClose={() => setOffer(null)} />}
      {conv && <FormModal title={`Onboard ${conv.name}`} submitLabel="Create employee" fields={[{ name: 'doj', label: 'Date of joining', type: 'date', required: true }, { name: 'departmentId', label: 'Department', type: 'select', options: opts(depts.data) }, { name: 'designationId', label: 'Designation', type: 'select', options: opts(desigs.data) }]} initial={{ doj: todayStr() }} onSubmit={async (v) => { setDone(await api.post(`/recruitment/candidates/${conv.id}/convert`, v)); cands.reload(); }} onClose={() => setConv(null)} />}
      {done && <Modal title="Candidate onboarded" onClose={() => setDone(null)}><p>{done.employee.name} is now <b>{done.employee.empCode}</b>. Salary structure was created from the offer — no re-keying.</p><div className="alert warn">Temporary password: <code>{done.tempPassword}</code><EmailNote emailed={done.emailed} /></div></Modal>}
    </>
  );
}

// ================= Attendance admin =================
export function AttendanceAdmin() {
  const { user } = useAuth();
  const [date, setDate] = useState(todayStr());
  const [tab, setTab] = useState('register');
  const s = useLoad(() => api.get<any[]>(`/attendance/register?date=${date}`), [date]);
  const [month, setMonth] = useState(monthStr(new Date(Date.now() - 20 * 86400_000)));
  const chk = useLoad(() => api.get(`/attendance/lock-check?month=${month}`), [month]);
  const locks = useLoad(() => api.get<any[]>('/attendance/locks'), []);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const [manual, setManual] = useState(false);
  const [unlock, setUnlock] = useState(false);
  const [calendarEmp, setCalendarEmp] = useState('');
  const [calendarMonth, setCalendarMonth] = useState(monthStr());
  const calendar = useLoad(() => calendarEmp ? api.get(`/attendance/month?month=${calendarMonth}&empId=${calendarEmp}`) : Promise.resolve(null), [calendarEmp, calendarMonth]);
  const { run } = useAction();
  const head = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);
  const lock = (force = false): Promise<unknown> => run(async (): Promise<void> => {
    try { await api.post('/attendance/lock', { month, force }); chk.reload(); locks.reload(); }
    catch (e: any) { if (e.status === 409 && confirm(`${e.message}\n\nPending regularisations: ${e.data?.checklist?.pendingRegularisations}, pending leaves: ${e.data?.checklist?.pendingLeaves}.\nLock anyway?`)) { await lock(true); return; } throw e; }
  }, 'Month locked — payroll can now be processed');
  return (
    <>
      <PageHeader title="Attendance administration" sub="Daily register, manual corrections and month-end closure" />
      <Tabs tabs={[{ key: 'register', label: 'Daily register' }, { key: 'closure', label: 'Month closure' }]} value={tab} onChange={setTab} />
      {tab === 'register' ? (
        <Card title="Register" actions={<><DateInput className="input inline" value={date} onChange={setDate} />{['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(user!.role) && <Btn onClick={() => setManual(true)}>Manual correction</Btn>}</>} pad={false}>
          <Async state={s}>{(rows) => <><div className="row gap wrap" style={{ padding: '10px 18px' }}>{['PRESENT', 'ON_LEAVE', 'NOT_MARKED'].map((k) => <Badge key={k} v={k} text={`${title(k)}: ${rows.filter((r) => r.status === k).length}`} />)}</div>
            <Table search cols={[{ key: 'empCode', label: 'ID' }, { key: 'name', label: 'Name' }, { key: 'department', label: 'Department' }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'firstIn', label: 'In', render: (r: any) => fmtTime(r.firstIn) }, { key: 'lastOut', label: 'Out', render: (r: any) => fmtTime(r.lastOut) }, { key: 'hours', label: 'Hours' }, { key: 'workMode', label: 'Mode', render: (r: any) => title(r.workMode) }, { key: 'source', label: 'Source', render: (r: any) => r.source ? title(r.source) : '—' }]} rows={rows} rowKey="empId" /></>}</Async>
        </Card>
      ) : (
        <div className="grid g2">
          <Card title="Close month" actions={<input className="input inline" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />}>
            <Async state={chk}>{(c: any) => (
              <>
                <ul className="list"><li><span>Pending regularisations</span><b>{c.pendingRegularisations}</b></li><li><span>Pending leave requests</span><b>{c.pendingLeaves}</b></li><li><span>Not-marked days (become LOP)</span><b>{c.notMarkedDays}</b></li><li><span>Status</span><Badge v={c.locked ? 'APPROVED' : 'OPEN'} text={c.locked ? 'Locked' : 'Open'} /></li></ul>
                <p className="muted">Locking freezes attendance and hands payable/LOP days to the payroll engine. Unlocking needs a reason and is audited.</p>
                {head && (c.locked ? <Btn onClick={() => setUnlock(true)}>Unlock month</Btn> : <Btn kind="primary" onClick={() => lock()}>Lock month</Btn>)}
                {!head && <p className="muted">Only the HR Head can lock or unlock.</p>}
              </>
            )}</Async>
          </Card>
          <Card title="Locked months"><Async state={locks} empty="None locked.">{(rows) => <ul className="list">{rows.map((l) => <li key={l.month}><b>{l.month}</b><span className="muted">{l.lockedBy} · {fmtDateTime(l.lockedAt)}</span></li>)}</ul>}</Async></Card>
        </div>
      )}
      <Card title="Employee attendance calendar" className="mt" actions={<div className="row gap"><select className="input inline" value={calendarEmp} onChange={(e) => setCalendarEmp(e.target.value)}><option value="">Select employee</option>{(emps.data ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.empCode})</option>)}</select><input className="input inline" type="month" value={calendarMonth} onChange={(e) => setCalendarMonth(e.target.value)} /></div>}>
        {!calendarEmp ? <p className="muted">Select an employee to view Present, Leave and Office holiday colours.</p> : <Async state={calendar}>{(d: any) => <AttendanceCalendar data={d} />}</Async>}
      </Card>
      {manual && <FormModal title="Manual attendance correction" fields={[{ name: 'empId', label: 'Employee', type: 'select', required: true, options: opts(emps.data, (e) => `${e.name} (${e.empCode})`) }, { name: 'fromDate', label: 'From', type: 'date', required: true }, { name: 'toDate', label: 'To', type: 'date', required: true }, { name: 'reason', label: 'Reason (audited)', type: 'textarea', required: true }]} initial={{ fromDate: date, toDate: date }} onSubmit={async (v) => { await api.post('/attendance/manual', { empIds: [v.empId], fromDate: v.fromDate, toDate: v.toDate, reason: v.reason }); s.reload(); }} onClose={() => setManual(false)} />}
      {unlock && <FormModal title={`Unlock ${month}`} fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]} onSubmit={async (v) => { await api.post('/attendance/unlock', { month, reason: v.reason }); chk.reload(); locks.reload(); }} onClose={() => setUnlock(false)} />}
    </>
  );
}

// ================= Leave admin =================
export function LeaveAdmin() {
  const { user } = useAuth();
  const isSuper = user?.role === 'SUPER_ADMIN';
  const types = useLoad(() => api.get<any[]>('/leave/types'), []);
  const hol = useLoad(() => api.get<any[]>('/leave/holidays'), []);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const all = useLoad(() => api.get<any[]>('/leave?scope=all'), []);
  const [tab, setTab] = useState('requests');
  const [adj, setAdj] = useState(false);
  const [addT, setAddT] = useState(false);
  const [editT, setEditT] = useState<any>(null);
  const [addH, setAddH] = useState(false);
  const { run } = useAction();
  return (
    <>
      <PageHeader title="Leave & holiday administration" actions={<Btn onClick={() => setAdj(true)}>Adjust balance</Btn>} />
      <Tabs tabs={[{ key: 'requests', label: 'All requests' }, { key: 'calendar', label: 'Leave calendar' }, { key: 'types', label: 'Leave types' }, { key: 'holidays', label: 'Holidays' }]} value={tab} onChange={setTab} />
      {tab === 'requests' && <Card pad={false}><Async state={all} empty="No leave requests.">{(rows) => <Table search cols={[{ key: 'e', label: 'Employee', render: (r: any) => r.employee.name }, { key: 'type', label: 'Type' }, { key: 'fromDate', label: 'From', render: (r: any) => fmtDate(r.fromDate) }, { key: 'toDate', label: 'To', render: (r: any) => fmtDate(r.toDate) }, { key: 'days', label: 'Days' }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }]} rows={rows} />}</Async></Card>}
      {tab === 'calendar' && <LeaveCalendar />}
      {tab === 'types' && <Card pad={false} actions={undefined}><div style={{ padding: 12 }}><Btn onClick={() => setAddT(true)}>Add leave type</Btn></div><Async state={types}>{(rows) => <Table cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'annualQuota', label: 'Annual quota' }, { key: 'paid', label: 'Paid', render: (r: any) => r.paid ? 'Yes' : 'No (LOP)' }, { key: 'carryForward', label: 'Carry-forward limit' }, ...(isSuper ? [{ key: 'edit', label: '', render: (r: any) => <Btn className="sm" onClick={() => setEditT(r)}>Edit</Btn> }] : [])]} rows={rows} />}</Async></Card>}
      {tab === 'holidays' && <Card pad={false}><div style={{ padding: 12 }}><Btn onClick={() => setAddH(true)}>Add holiday</Btn></div><Async state={hol}>{(rows) => <Table cols={[{ key: 'date', label: 'Date', render: (r: any) => fmtDate(r.date) }, { key: 'name', label: 'Holiday' }, { key: 'location', label: 'Location' }, { key: 'x', label: '', render: (r: any) => <Btn className="sm" onClick={() => run(async () => { await api.del(`/leave/holidays/${r.id}`); hol.reload(); })}>Remove</Btn> }]} rows={rows} />}</Async></Card>}
      {adj && <FormModal title="Adjust leave balance" fields={[{ name: 'empId', label: 'Employee', type: 'select', required: true, options: opts(emps.data, (e) => `${e.name} (${e.empCode})`) }, { name: 'typeId', label: 'Leave type', type: 'select', required: true, options: opts(types.data) }, { name: 'delta', label: 'Days to add (negative to deduct)', type: 'number', step: '0.5', required: true }, { name: 'note', label: 'Reason (ledgered)', required: true }]} onSubmit={async (v) => { await api.post('/leave/adjust', v); }} onClose={() => setAdj(false)} />}
      {addT && <FormModal title="Add leave type" fields={[{ name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'annualQuota', label: 'Annual quota', type: 'number', required: true }, { name: 'paid', label: 'Paid leave', type: 'checkbox' }]} initial={{ paid: true }} onSubmit={async (v) => { await api.post('/leave/types', v); types.reload(); }} onClose={() => setAddT(false)} />}
      {editT && <FormModal title={`Edit leave type — ${editT.code}`} fields={[{ name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'annualQuota', label: 'Annual quota', type: 'number', required: true }, { name: 'paid', label: 'Paid leave', type: 'checkbox' }, { name: 'carryForward', label: 'Carry-forward limit', type: 'number', required: true }]} initial={editT} onSubmit={async (v) => { await api.patch(`/leave/types/${editT.id}`, v); setEditT(null); types.reload(); }} onClose={() => setEditT(null)} />}
      {addH && <FormModal title="Add holiday" fields={[{ name: 'date', label: 'Date', type: 'date', required: true }, { name: 'name', label: 'Name', required: true }]} onSubmit={async (v) => { await api.post('/leave/holidays', v); hol.reload(); }} onClose={() => setAddH(false)} />}
    </>
  );
}

// ================= Payroll =================
export function Payroll() {
  const { user } = useAuth();
  const [tab, setTab] = useState('runs');
  const tabs = [{ key: 'runs', label: 'Payroll runs' }, { key: 'structures', label: 'Salary structures' }, ...(user!.role === 'SUPER_ADMIN' ? [{ key: 'calculator', label: 'Salary calculator' }] : []), ...(user!.role !== 'FINANCE' ? [{ key: 'inputs', label: 'Variable inputs' }, { key: 'loans', label: 'Loans & advances' }] : [])];
  return (
    <>
      <PageHeader title="Payroll" sub="Lock attendance → inputs → preview → HR Head approval → Finance bank-file approval → release (maker–checker enforced)" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'runs' && <Runs />}{tab === 'structures' && <Structures />}{tab === 'calculator' && <SalaryCalculator />}{tab === 'inputs' && <Inputs />}{tab === 'loans' && <Loans />}
    </>
  );
}
function SalaryCalculator() {
  const [month, setMonth] = useState(monthStr(new Date(Date.now() - 20 * 86400_000)));
  const s = useLoad(() => api.get<any>(`/payroll/salary-calculation?month=${month}`), [month]);
  return <Card title="Salary calculation by duty days" actions={<input className="input inline" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />}>
    <p className="muted">Payable salary = monthly gross ÷ duty days × payable days. Paid leave is payable; LWP and not-marked days are deducted automatically.</p>
    <Async state={s} empty="No salary structures found.">{(d: any) => <Table search cols={[{ key: 'emp', label: 'Employee', render: (r: any) => <span><b>{r.name}</b><br /><small className="muted">{r.empCode}</small></span> }, { key: 'monthlyGross', label: 'Monthly salary', align: 'right', render: (r: any) => inr(r.monthlyGross) }, { key: 'dutyDays', label: 'Duty days' }, { key: 'presentDays', label: 'Present' }, { key: 'paidLeaveDays', label: 'Paid leave' }, { key: 'lwpDays', label: 'LWP' }, { key: 'notMarkedDays', label: 'Not marked' }, { key: 'payableDays', label: 'Payable days' }, { key: 'payableSalary', label: 'Payable salary', align: 'right', render: (r: any) => <b>{inr(r.payableSalary)}</b> }]} rows={d.rows} />}</Async>
  </Card>;
}
function Runs() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/payroll/runs'), []);
  const [add, setAdd] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const writer = ['SUPER_ADMIN', 'HR_HEAD', 'PAYROLL_EXEC'].includes(user!.role);
  return (
    <>
      <Card title="Runs" actions={writer && <Btn kind="primary" onClick={() => setAdd(true)}>New run</Btn>} pad={false}>
        <Async state={s} empty="No payroll runs yet.">{(rows) => <Table cols={[{ key: 'period', label: 'Period', render: (r: any) => <b>{r.period}</b> }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'headcount', label: 'Employees' }, { key: 'totalGross', label: 'Gross', align: 'right', render: (r: any) => inr(r.totalGross) }, { key: 'totalNet', label: 'Net', align: 'right', render: (r: any) => inr(r.totalNet) }, { key: 'w', label: 'Warnings', render: (r: any) => r.warnings.length || '—' }]} rows={rows} onRow={(r: any) => setOpen(r.id)} />}</Async>
      </Card>
      {add && <FormModal title="New payroll run" fields={[{ name: 'period', label: 'Period', type: 'month', required: true }]} initial={{ period: monthStr(new Date(Date.now() - 20 * 86400_000)) }} onSubmit={async (v) => { await api.post('/payroll/runs', v); s.reload(); }} onClose={() => setAdd(false)} />}
      {open && <RunDetail id={open} onClose={() => { setOpen(null); s.reload(); }} />}
    </>
  );
}
function RunDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { user } = useAuth();
  const s = useLoad(() => api.get(`/payroll/runs/${id}`), [id]);
  const { run, busy } = useAction();
  const role = user!.role;
  const act = (path: string, ok: string) => run(async () => { await api.post(`/payroll/runs/${id}/${path}`); s.reload(); }, ok);
  return (
    <Modal title="Payroll run" onClose={onClose} wide>
      <Async state={s}>{(r: any) => {
        const writer = ['SUPER_ADMIN', 'HR_HEAD', 'PAYROLL_EXEC'].includes(role);
        return (
          <>
            <div className="row between wrap gap"><h3>{r.period}</h3><Badge v={r.status} /></div>
            <div className="row gap wrap mt">
              {writer && ['DRAFT', 'PREVIEW'].includes(r.status) && <Btn busy={busy} kind={r.status === 'DRAFT' ? 'primary' : 'default'} onClick={() => act('preview', 'Preview computed')}>{r.status === 'DRAFT' ? 'Compute preview' : 'Re-run preview'}</Btn>}
              {writer && r.status === 'PREVIEW' && <Btn busy={busy} kind="primary" onClick={() => act('submit', 'Sent to HR Head')}>Submit for approval</Btn>}
              {['HR_HEAD', 'SUPER_ADMIN'].includes(role) && r.status === 'PENDING_APPROVAL' && <Btn busy={busy} kind="primary" onClick={() => act('approve', 'Approved')}>Approve payroll</Btn>}
              {['FINANCE', 'SUPER_ADMIN'].includes(role) && r.status === 'APPROVED' && <Btn busy={busy} kind="primary" onClick={() => act('finance-approve', 'Bank file approved')}>Approve bank payout</Btn>}
              {writer && r.status === 'FINANCE_APPROVED' && <Btn busy={busy} kind="primary" onClick={() => act('release', 'Payslips released')}>Release payslips</Btn>}
              {['APPROVED', 'FINANCE_APPROVED', 'RELEASED'].includes(r.status) && <Btn onClick={() => run(() => api.download(`/payroll/runs/${id}/bank-file`, `bank-advice-${r.period}.csv`))}>Bank file</Btn>}
              {['pf', 'esi', 'pt', 'tds'].map((k) => r.payslips.length > 0 && <Btn key={k} onClick={() => run(() => api.download(`/payroll/runs/${id}/statutory?kind=${k}`, `${k}-${r.period}.csv`))}>{k.toUpperCase()}</Btn>)}
              {r.payslips.length > 0 && <Btn onClick={() => run(async () => { for (const p of r.payslips) { await api.download(`/payroll/payslips/${p.id}/pdf`, `payslip-${r.period}-${p.employee.empCode}.pdf`); await new Promise((res) => setTimeout(res, 150)); } })}>Download all payslips (PDF)</Btn>}
            </div>
            {r.warnings.length > 0 && <div className="alert warn mt"><b>{r.warnings.length} warning(s)</b><ul style={{ margin: '6px 0 0 18px' }}>{r.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul></div>}
            {!r.payslips.length ? <Empty>No payslips yet. Attendance for {r.period} must be locked, then compute the preview.</Empty> : (
              <Table cols={[{ key: 'e', label: 'Employee', render: (p: any) => `${p.employee.name} (${p.employee.empCode})` }, { key: 'paidDays', label: 'Paid days' }, { key: 'lopDays', label: 'LOP' }, { key: 'gross', label: 'Gross', align: 'right', render: (p: any) => inr(p.gross) }, { key: 'ded', label: 'Deductions', align: 'right', render: (p: any) => inr(p.totalDed) }, { key: 'tds', label: 'TDS', align: 'right', render: (p: any) => inr(p.tds) }, { key: 'net', label: 'Net', align: 'right', render: (p: any) => <b>{inr(p.net)}</b> }, { key: 'pdf', label: 'Payslip (PDF)', render: (p: any) => <Btn className="sm" kind="primary" onClick={() => run(() => api.download(`/payroll/payslips/${p.id}/pdf`, `payslip-${r.period}-${p.employee.empCode}.pdf`))}>Download PDF</Btn> }]} rows={r.payslips} />
            )}
          </>
        );
      }}</Async>
    </Modal>
  );
}
function Structures() {
  const s = useLoad(() => api.get<any[]>('/payroll/structures'), []);
  const [edit, setEdit] = useState<any>(null);
  const [hist, setHist] = useState<any>(null);
  const { user } = useAuth();
  const writer = ['SUPER_ADMIN', 'HR_HEAD', 'PAYROLL_EXEC'].includes(user!.role);
  return (
    <>
      <Card pad={false}><Async state={s}>{(rows) => <Table search cols={[{ key: 'empCode', label: 'ID' }, { key: 'name', label: 'Name' }, { key: 'department', label: 'Department' }, { key: 'ctc', label: 'Annual CTC', align: 'right', render: (r: any) => r.structure ? inr(r.structure.ctc) : <Badge v="BLOCKED" text="Not set" /> }, { key: 'eff', label: 'Effective', render: (r: any) => fmtDate(r.structure?.effectiveFrom) },
        { key: 'x', label: '', render: (r: any) => <div className="row gap"><Btn className="sm" onClick={() => setHist(r)}>History</Btn>{writer && <Btn className="sm" onClick={() => setEdit(r)}>{r.structure ? 'Revise' : 'Set'}</Btn>}</div> }]} rows={rows} rowKey="empId" />}</Async></Card>
      {edit && <FormModal wide title={`Salary structure — ${edit.name}`} submitLabel="Save revision" initial={{ effectiveFrom: todayStr(), basicPct: 0.5, hraPctOfBasic: 0.4, fixedAllowances: 0, variableMonthly: 0, declaredDeductions: 0, ...(edit.structure ?? {}) }}
        fields={[{ name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true }, { name: 'ctc', label: 'Annual CTC (₹)', type: 'number', required: true }, { name: 'basicPct', label: 'Basic % of gross (0.3–0.7)', type: 'number', step: '0.01' }, { name: 'hraPctOfBasic', label: 'HRA % of basic', type: 'number', step: '0.01' }, { name: 'fixedAllowances', label: 'Conveyance / medical (₹/month)', type: 'number' }, { name: 'variableMonthly', label: 'Variable pay (₹/month)', type: 'number' }, { name: 'declaredDeductions', label: 'Declared deductions (old regime, ₹/yr)', type: 'number' }, { name: 'note', label: 'Note' }]}
        onSubmit={async (v) => { await api.put(`/payroll/structures/${edit.empId}`, v); s.reload(); }} onClose={() => setEdit(null)} />}
      {hist && <StructHistory emp={hist} onClose={() => setHist(null)} />}
    </>
  );
}
function StructHistory({ emp, onClose }: { emp: any; onClose: () => void }) {
  const s = useLoad(() => api.get<any[]>(`/payroll/structures/${emp.empId}`), []);
  const { user } = useAuth();
  const canDelete = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);
  return (
    <Modal title={`Revision history — ${emp.name}`} onClose={onClose} wide>
      <Async state={s} empty="No structure yet.">{(rows) => <Table rowKey="id" cols={[{ key: 'effectiveFrom', label: 'Effective', render: (r: any) => fmtDate(r.effectiveFrom) }, { key: 'ctc', label: 'CTC', render: (r: any) => inr(r.ctc) }, { key: 'gross', label: 'Monthly gross', render: (r: any) => inr(r.breakup.gross) }, { key: 'basic', label: 'Basic', render: (r: any) => inr(r.breakup.basic) }, { key: 'hra', label: 'HRA', render: (r: any) => inr(r.breakup.hra) }, { key: 'special', label: 'Special', render: (r: any) => inr(r.breakup.special) }, ...(canDelete ? [{ key: 'delete', label: '', render: (r: any) => <Btn className="sm" kind="danger" onClick={() => { if (confirm('Delete this salary history revision? This cannot be undone.')) api.del(`/payroll/structures/${r.id}`).then(() => s.reload()).catch((e: any) => alert(e.message)); }}>Delete</Btn> }] : [])]} rows={rows} />}</Async>
    </Modal>
  );
}
function Inputs() {
  const [period, setPeriod] = useState(monthStr(new Date(Date.now() - 20 * 86400_000)));
  const s = useLoad(() => api.get<any[]>(`/payroll/inputs?period=${period}`), [period]);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const [add, setAdd] = useState(false);
  const { run } = useAction();
  return (
    <Card title="Variable inputs (incentives, arrears, one-off deductions)" actions={<><input className="input inline" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /><Btn kind="primary" onClick={() => setAdd(true)}>Add input</Btn></>} pad={false}>
      <Async state={s} empty="No inputs for this period.">{(rows) => <Table cols={[{ key: 'empId', label: 'Employee', render: (r: any) => emps.data?.find((e) => e.id === r.empId)?.name }, { key: 'kind', label: 'Kind', render: (r: any) => title(r.kind) }, { key: 'name', label: 'Component' }, { key: 'amount', label: 'Amount', align: 'right', render: (r: any) => inr(r.amount) }, { key: 'x', label: '', render: (r: any) => <Btn className="sm" onClick={() => run(async () => { await api.del(`/payroll/inputs/${r.id}`); s.reload(); })}>Remove</Btn> }]} rows={rows} />}</Async>
      {add && <FormModal title="Add payroll input" fields={[{ name: 'empId', label: 'Employee', type: 'select', required: true, options: opts(emps.data, (e) => `${e.name} (${e.empCode})`) }, { name: 'kind', label: 'Kind', type: 'select', required: true, options: [{ value: 'EARNING', label: 'Earning (incentive / arrears)' }, { value: 'DEDUCTION', label: 'Deduction' }] }, { name: 'name', label: 'Component name', required: true }, { name: 'amount', label: 'Amount (₹)', type: 'number', required: true }]} onSubmit={async (v) => { await api.post('/payroll/inputs', { ...v, period }); s.reload(); }} onClose={() => setAdd(false)} />}
    </Card>
  );
}
function Loans() {
  const s = useLoad(() => api.get<any[]>('/payroll/loans'), []);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const [add, setAdd] = useState(false);
  return (
    <Card title="Loans & advances" actions={<Btn kind="primary" onClick={() => setAdd(true)}>New loan / advance</Btn>} pad={false}>
      <Async state={s} empty="No loans.">{(rows) => <Table cols={[{ key: 'e', label: 'Employee', render: (r: any) => r.employee?.name }, { key: 'kind', label: 'Type', render: (r: any) => title(r.kind) }, { key: 'principal', label: 'Principal', render: (r: any) => inr(r.principal) }, { key: 'emi', label: 'EMI', render: (r: any) => inr(r.emi) }, { key: 'balance', label: 'Balance', render: (r: any) => inr(r.balance) }, { key: 'startPeriod', label: 'Starts' }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }]} rows={rows} />}</Async>
      {add && <FormModal title="New loan / advance" fields={[{ name: 'empId', label: 'Employee', type: 'select', required: true, options: opts(emps.data, (e) => `${e.name} (${e.empCode})`) }, { name: 'kind', label: 'Type', type: 'select', options: [{ value: 'LOAN', label: 'Loan' }, { value: 'ADVANCE', label: 'Salary advance' }] }, { name: 'principal', label: 'Amount (₹)', type: 'number', required: true }, { name: 'emi', label: 'Monthly EMI (₹)', type: 'number', required: true }, { name: 'startPeriod', label: 'Recovery starts', type: 'month', required: true }]} initial={{ kind: 'LOAN' }} onSubmit={async (v) => { await api.post('/payroll/loans', { ...v, kind: v.kind || 'LOAN' }); s.reload(); }} onClose={() => setAdd(false)} />}
    </Card>
  );
}

// ================= Clients & resources =================
export function Clients() {
  const { user } = useAuth();
  const [tab, setTab] = useState('clients');
  const cl = useLoad(() => api.get<any[]>('/clients'), []);
  const contracts = useLoad(() => api.get<any[]>('/contracts'), []);
  const allocs = useLoad(() => api.get<any[]>('/allocations'), []);
  const rr = useLoad(() => api.get<any[]>('/resource-requests'), []);
  const inv = useLoad(() => api.get<any[]>('/invoices').catch(() => []), []);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const [skill, setSkill] = useState('');
  const bench = useLoad(() => api.get<any[]>(`/resources/bench?skill=${encodeURIComponent(skill)}`), [skill]);
  const [form, setForm] = useState<string | null>(null);
  const [created, setCreated] = useState<any>(null);
  const { run } = useAction();
  const can = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(user!.role);
  const fin = ['SUPER_ADMIN', 'FINANCE', 'HR_HEAD'].includes(user!.role);
  return (
    <>
      <PageHeader title="Clients, engagements & resources" actions={can && <><Btn onClick={() => setForm('client')}>Add client</Btn><Btn onClick={() => setForm('contract')}>Add contract</Btn><Btn kind="primary" onClick={() => setForm('alloc')}>Allocate resource</Btn></>} />
      <Tabs tabs={[{ key: 'clients', label: 'Clients' }, { key: 'contracts', label: 'Contracts' }, { key: 'alloc', label: 'Allocations' }, { key: 'bench', label: 'Bench & skills' }, { key: 'req', label: 'Resource requests' }, { key: 'inv', label: 'Invoices' }]} value={tab} onChange={setTab} />
      {tab === 'clients' && <Card pad={false}><Async state={cl} empty="No clients.">{(rows) => <Table cols={[{ key: 'name', label: 'Client', render: (c: any) => <b>{c.name}</b> }, { key: 'gstin', label: 'GSTIN' }, { key: 'industry', label: 'Industry' }, { key: 'activeResources', label: 'Resources' }, { key: 'users', label: 'Portal users', render: (c: any) => c.users.length }, { key: 'status', label: 'Status', render: (c: any) => <Badge v={c.status} /> }, { key: 'x', label: '', render: (c: any) => can ? <Btn className="sm" onClick={() => setForm('user:' + c.id)}>Add portal user</Btn> : null }]} rows={rows} />}</Async></Card>}
      {tab === 'contracts' && <Card pad={false}><Async state={contracts} empty="No contracts.">{(rows) => <Table cols={[{ key: 'c', label: 'Client', render: (c: any) => c.client.name }, { key: 'title', label: 'Engagement' }, { key: 'type', label: 'Type' }, { key: 'startDate', label: 'Start', render: (c: any) => fmtDate(c.startDate) }, { key: 'endDate', label: 'End', render: (c: any) => fmtDate(c.endDate) }, { key: 'autoApproveDays', label: 'Timesheet auto-approve', render: (c: any) => c.autoApproveDays ? `${c.autoApproveDays} days` : 'No' }, { key: 'poNumber', label: 'PO' }]} rows={rows} />}</Async></Card>}
      {tab === 'alloc' && <Card pad={false}><Async state={allocs} empty="No allocations.">{(rows) => <Table cols={[{ key: 'e', label: 'Resource', render: (a: any) => a.employee.name }, { key: 'c', label: 'Client', render: (a: any) => a.contract.client.name }, { key: 'role', label: 'Role' }, { key: 'pct', label: '%' }, { key: 'startDate', label: 'Start', render: (a: any) => fmtDate(a.startDate) }, ...(fin ? [{ key: 'billRate', label: 'Bill ₹/h', render: (a: any) => a.billRate }, { key: 'margin', label: 'Margin ₹/h', render: (a: any) => a.billRate - a.costRate }] : []), { key: 'status', label: 'Status', render: (a: any) => <Badge v={a.status} /> }, { key: 'x', label: '', render: (a: any) => can && a.status === 'ACTIVE' ? <Btn className="sm" onClick={() => run(async () => { await api.post(`/allocations/${a.id}/end`); allocs.reload(); }, 'Allocation ended')}>End</Btn> : null }]} rows={rows} />}</Async></Card>}
      {tab === 'bench' && <Card title="Available capacity" actions={<input className="input inline" placeholder="Filter by skill (e.g. Java)" value={skill} onChange={(e) => setSkill(e.target.value)} />} pad={false}><Async state={bench} empty="Nobody matches.">{(rows) => <Table cols={[{ key: 'empCode', label: 'ID' }, { key: 'name', label: 'Name' }, { key: 'designation', label: 'Designation' }, { key: 'skills', label: 'Skills' }, { key: 'allocated', label: 'Allocated %' }]} rows={rows} />}</Async></Card>}
      {tab === 'req' && <Card pad={false}><Async state={rr} empty="No resource requests from clients.">{(rows) => <Table cols={[{ key: 'client', label: 'Client' }, { key: 'kind', label: 'Kind', render: (r: any) => title(r.kind) }, { key: 'title', label: 'Requirement' }, { key: 'skills', label: 'Skills' }, { key: 'count', label: 'Count' }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'x', label: '', render: (r: any) => can ? <select className="input inline" value={r.status} onChange={(e) => run(async () => { await api.patch(`/resource-requests/${r.id}`, { status: e.target.value }); rr.reload(); })}>{['OPEN', 'SHORTLISTING', 'SHARED', 'CLOSED', 'REJECTED'].map((x) => <option key={x}>{x}</option>)}</select> : null }]} rows={rows} />}</Async></Card>}
      {tab === 'inv' && <Card title="Invoice data from client-approved timesheets" actions={fin && <Btn kind="primary" onClick={() => setForm('invoice')}>Generate draft</Btn>} pad={false}><Async state={inv} empty="No invoices.">{(rows) => <Table cols={[{ key: 'client', label: 'Client', render: (i: any) => cl.data?.find((c) => c.id === i.clientId)?.name }, { key: 'period', label: 'Period' }, { key: 'hours', label: 'Billable hours' }, { key: 'amount', label: 'Amount', render: (i: any) => inr(i.amount) }, { key: 'status', label: 'Status', render: (i: any) => <Badge v={i.status} /> }, { key: 'x', label: '', render: (i: any) => fin ? <select className="input inline" value={i.status} onChange={(e) => run(async () => { await api.patch(`/invoices/${i.id}`, { status: e.target.value }); inv.reload(); })}>{['DRAFT', 'SENT', 'PAID'].map((x) => <option key={x}>{x}</option>)}</select> : null }]} rows={rows} />}</Async></Card>}
      {form === 'client' && <FormModal title="Add client" fields={[{ name: 'name', label: 'Legal name', required: true }, { name: 'gstin', label: 'GSTIN' }, { name: 'industry', label: 'Industry' }, { name: 'address', label: 'Address', type: 'textarea' }]} onSubmit={async (v) => { await api.post('/clients', v); cl.reload(); }} onClose={() => setForm(null)} />}
      {form === 'contract' && <FormModal wide title="Add contract / engagement" fields={[{ name: 'clientId', label: 'Client', type: 'select', required: true, options: opts(cl.data) }, { name: 'title', label: 'Engagement', required: true }, { name: 'type', label: 'Type', type: 'select', options: [{ value: 'T&M', label: 'Time & Material' }, { value: 'FIXED', label: 'Fixed price' }, { value: 'MANAGED', label: 'Managed service' }] }, { name: 'startDate', label: 'Start', type: 'date', required: true }, { name: 'endDate', label: 'End', type: 'date', required: true }, { name: 'autoApproveDays', label: 'Auto-approve timesheets after (days)', type: 'number' }, { name: 'poNumber', label: 'PO number' }, { name: 'slaTerms', label: 'SLA terms', type: 'textarea' }]} initial={{ type: 'T&M' }} onSubmit={async (v) => { await api.post('/contracts', { ...v, type: v.type || 'T&M' }); contracts.reload(); }} onClose={() => setForm(null)} />}
      {form === 'alloc' && <FormModal wide title="Allocate resource to engagement" fields={[{ name: 'empId', label: 'Employee', type: 'select', required: true, options: opts(emps.data, (e) => `${e.name} — ${e.skills ?? ''}`) }, { name: 'contractId', label: 'Engagement', type: 'select', required: true, options: opts(contracts.data, (c) => `${c.client.name} — ${c.title}`) }, { name: 'role', label: 'Role', required: true }, { name: 'pct', label: 'Allocation %', type: 'number' }, { name: 'startDate', label: 'Start', type: 'date', required: true }, { name: 'billRate', label: 'Bill rate ₹/hr', type: 'number' }, { name: 'costRate', label: 'Cost rate ₹/hr', type: 'number' }]} initial={{ pct: 100, startDate: todayStr() }} onSubmit={async (v) => { await api.post('/allocations', { ...v, pct: v.pct ?? 100 }); allocs.reload(); }} onClose={() => setForm(null)} />}
      {form?.startsWith('user:') && <FormModal title="Add client portal user" fields={[{ name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role', label: 'Role', type: 'select', options: [{ value: 'CLIENT_ADMIN', label: 'Client admin' }, { value: 'CLIENT_APPROVER', label: 'Approver' }] }]} initial={{ role: 'CLIENT_APPROVER' }} onSubmit={async (v) => { setCreated(await api.post(`/clients/${form.slice(5)}/users`, { ...v, role: v.role || 'CLIENT_APPROVER' })); cl.reload(); }} onClose={() => setForm(null)} />}
      {form === 'invoice' && <FormModal title="Generate invoice draft" fields={[{ name: 'clientId', label: 'Client', type: 'select', required: true, options: opts(cl.data) }, { name: 'period', label: 'Month of timesheet weeks', type: 'month', required: true }]} onSubmit={async (v) => { await api.post('/invoices/generate', v); inv.reload(); }} onClose={() => setForm(null)} />}
      {created && <Modal title="Portal user created" onClose={() => setCreated(null)}><div className="alert warn">{created.email}<br />Temporary password (shown once): <code>{created.tempPassword}</code><EmailNote emailed={created.emailed} email={created.email} /></div></Modal>}
    </>
  );
}

// ================= Oversight =================
export function Oversight() {
  const [from, setFrom] = useState(addDaysStr(todayStr(), -14));
  const s = useLoad(() => api.get<any[]>(`/worklogs/compliance?from=${from}&to=${addDaysStr(todayStr(), -1)}`), [from]);
  return (
    <>
      <PageHeader title="Work-log & task oversight" sub="Submission compliance, hours vs attendance and missing logs" actions={<DateInput className="input inline" value={from} onChange={setFrom} />} />
      <Card pad={false}><Async state={s} empty="No data.">{(rows) => <Table search rowKey="empId" cols={[{ key: 'name', label: 'Employee', render: (r: any) => <b>{r.name}</b> }, { key: 'presentDays', label: 'Days present' }, { key: 'loggedDays', label: 'Days logged' }, { key: 'missingDays', label: 'Missing', render: (r: any) => r.missingDays ? <Badge v="BLOCKED" text={String(r.missingDays)} /> : <Badge v="APPROVED" text="0" /> }, { key: 'hoursLogged', label: 'Hours logged' }, { key: 'hoursAttendance', label: 'Attendance hours', render: (r: any) => Math.round(r.hoursAttendance * 10) / 10 }, { key: 'm', label: 'Missing dates', render: (r: any) => r.missing.slice(0, 4).map((d: string) => fmtDate(d)).join(', ') }]} rows={rows} />}</Async></Card>
    </>
  );
}

// ================= Performance (all) =================
export function PerformanceAll() {
  const s = useLoad(() => api.get<any[]>('/goals?scope=all'), []);
  return (
    <>
      <PageHeader title="Performance — all employees" />
      <Card pad={false}><Async state={s} empty="No goals recorded.">{(rows) => <Table search cols={[{ key: 'employee', label: 'Employee' }, { key: 'cycle', label: 'Cycle' }, { key: 'title', label: 'Goal' }, { key: 'weight', label: 'Weight %' }, { key: 'progress', label: 'Progress %' }, { key: 'selfRating', label: 'Self', render: (g: any) => g.selfRating ?? '—' }, { key: 'managerRating', label: 'Manager', render: (g: any) => g.managerRating ?? '—' }]} rows={rows} />}</Async></Card>
    </>
  );
}

// ================= Asset register =================
export function AssetRegister() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/assets'), []);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const [add, setAdd] = useState(false);
  const [issue, setIssue] = useState<any>(null);
  const { run } = useAction();
  const can = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN'].includes(user!.role);
  return (
    <>
      <PageHeader title="Asset register" actions={can && <Btn kind="primary" onClick={() => setAdd(true)}>Add asset</Btn>} />
      <Card pad={false}><Async state={s} empty="No assets.">{(rows) => <Table search cols={[{ key: 'category', label: 'Category' }, { key: 'name', label: 'Item' }, { key: 'serial', label: 'Serial' }, { key: 'status', label: 'Status', render: (a: any) => <Badge v={a.status} /> }, { key: 'assignedTo', label: 'Assigned to' }, { key: 'warrantyTill', label: 'Warranty', render: (a: any) => fmtDate(a.warrantyTill) }, { key: 'ack', label: 'Ack.', render: (a: any) => a.assignedToId ? (a.acknowledged ? 'Yes' : 'Pending') : '—' },
        { key: 'x', label: '', render: (a: any) => can ? (a.status === 'AVAILABLE' ? <Btn className="sm" onClick={() => setIssue(a)}>Issue</Btn> : <Btn className="sm" onClick={() => run(async () => { await api.post(`/assets/${a.id}/return`); s.reload(); }, 'Returned')}>Mark returned</Btn>) : null }]} rows={rows} />}</Async></Card>
      {add && <FormModal title="Add asset" fields={[{ name: 'category', label: 'Category', required: true }, { name: 'name', label: 'Make / model', required: true }, { name: 'serial', label: 'Serial number', required: true }, { name: 'warrantyTill', label: 'Warranty till', type: 'date' }]} onSubmit={async (v) => { await api.post('/assets', v); s.reload(); }} onClose={() => setAdd(false)} />}
      {issue && <FormModal title={`Issue ${issue.name}`} fields={[{ name: 'empId', label: 'Employee', type: 'select', required: true, options: opts(emps.data, (e) => `${e.name} (${e.empCode})`) }]} onSubmit={async (v) => { await api.post(`/assets/${issue.id}/issue`, v); s.reload(); }} onClose={() => setIssue(null)} />}
    </>
  );
}

// ================= Exits =================
export function Exits() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/exit'), []);
  const [fnf, setFnf] = useState<any>(null);
  const [intv, setIntv] = useState<any>(null);
  const { run } = useAction();
  const role = user!.role;
  const hrw = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(role);
  const clear = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN', 'FINANCE'].includes(role);
  return (
    <>
      <PageHeader title="Exit management & F&F" sub="Resignation → clearance → exit interview → full & final → relieving; access is disabled on the last working day" />
      <Async state={s} empty="No exit cases.">{(rows) => <div className="grid">{rows.map((c) => (
        <Card key={c.id} title={`${c.employee?.name} · ${c.employee?.empCode}`} actions={<Badge v={c.status} />}>
          <KV rows={[['Resigned', fmtDate(c.resignDate)], ['Last working day', fmtDate(c.lastWorkingDay)], ['Reason', c.reason]]} />
          <h3 className="mt">Clearance</h3>
          <ul className="list">{c.clearance.map((x: any, i: number) => <li key={x.item}><span>{x.item}</span>{clear && c.status !== 'SUBMITTED' ? <Btn className="sm" onClick={() => run(async () => { await api.patch(`/exit/${c.id}/clearance`, { index: i, done: !x.done }); s.reload(); })}>{x.done ? '✔ Done' : 'Mark done'}</Btn> : <Badge v={x.done ? 'DONE' : 'PENDING'} />}</li>)}</ul>
          <div className="row gap wrap mt">
            {hrw && <Btn onClick={() => setIntv(c)}>Record exit interview</Btn>}
            {['SUPER_ADMIN', 'HR_HEAD', 'PAYROLL_EXEC', 'FINANCE'].includes(role) && c.status !== 'SUBMITTED' && <Btn onClick={() => run(async () => { setFnf(await api.get(`/exit/${c.id}/fnf`)); s.reload(); })}>Compute F&F</Btn>}
            {['SUPER_ADMIN', 'HR_HEAD'].includes(role) && c.status === 'FNF_PENDING' && c.fnf && <Btn kind="primary" onClick={() => run(async () => { await api.post(`/exit/${c.id}/settle`); s.reload(); }, 'Settled')}>Approve & settle</Btn>}
          </div>
          {c.fnf && <p className="muted mt">Last computed net F&F: <b>{inr(c.fnf.net)}</b></p>}
        </Card>))}</div>}</Async>
      {fnf && <Modal title="Full & final statement" onClose={() => setFnf(null)}>
        <h3>Payable</h3><Table cols={[{ key: 'name', label: 'Component' }, { key: 'amount', label: 'Amount', align: 'right', render: (r: any) => inr(r.amount) }]} rows={fnf.earnings} rowKey="name" />
        <h3 className="mt">Recoveries</h3><Table cols={[{ key: 'name', label: 'Component' }, { key: 'amount', label: 'Amount', align: 'right', render: (r: any) => inr(r.amount) }]} rows={fnf.recoveries} rowKey="name" />
        <p className="mt"><b>Net payable: {inr(fnf.net)}</b></p><p className="muted" style={{ fontSize: 12 }}>{fnf.note}</p></Modal>}
      {intv && <FormModal title="Exit interview" fields={[{ name: 'reasonForLeaving', label: 'Primary reason for leaving', required: true }, { name: 'liked', label: 'What worked well', type: 'textarea' }, { name: 'improve', label: 'What could improve', type: 'textarea' }, { name: 'rehire', label: 'Would rejoin ADRS', type: 'checkbox' }]} onSubmit={async (v) => { await api.post(`/exit/${intv.id}/interview`, v); s.reload(); }} onClose={() => setIntv(null)} />}
    </>
  );
}

void Stat; void Confirm; void useToast;
