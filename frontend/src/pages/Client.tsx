import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, Btn, Card, Empty, EmailNote, FormModal, Modal, PageHeader, Table, Tabs, fmtDate, inr, monthStr, title, useAction, useLoad } from '../ui';

export function Resources() {
  const s = useLoad(() => api.get<any[]>('/client/resources'), []);
  const [att, setAtt] = useState<any>(null);
  const [fb, setFb] = useState<any>(null);
  const [work, setWork] = useState(false);
  return (
    <>
      <PageHeader title="Deployed resources" sub="Names, roles and skills only — personal and salary data is never shared with clients" actions={<Btn onClick={() => setWork(true)}>Weekly work summary</Btn>} />
      <Card pad={false}><Async state={s} empty="No resources deployed yet.">{(rows) => <Table cols={[{ key: 'name', label: 'Resource', render: (r: any) => <b>{r.name}</b> }, { key: 'designation', label: 'Designation' }, { key: 'role', label: 'Role on engagement' }, { key: 'skills', label: 'Skills' }, { key: 'pct', label: 'Allocation' , render: (r: any) => `${r.pct}%` }, { key: 'startDate', label: 'Since', render: (r: any) => fmtDate(r.startDate) }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> },
        { key: 'x', label: '', render: (r: any) => <div className="row gap"><Btn className="sm" onClick={() => setAtt(r)}>Attendance</Btn><Btn className="sm" onClick={() => setFb(r)}>Feedback</Btn></div> }]} rows={rows} />}</Async></Card>
      {att && <Attendance r={att} onClose={() => setAtt(null)} />}
      {fb && <FormModal title={`Feedback — ${fb.name}`} fields={[{ name: 'rating', label: 'Rating (1 poor – 5 excellent)', type: 'number', required: true }, { name: 'comment', label: 'Comments', type: 'textarea' }]} onSubmit={async (v) => { await api.post('/client/feedback', { ...v, empId: fb.empId }); }} onClose={() => setFb(null)} />}
      {work && <WorkSummary onClose={() => setWork(false)} />}
    </>
  );
}
function Attendance({ r, onClose }: { r: any; onClose: () => void }) {
  const [m, setM] = useState(monthStr());
  const s = useLoad(() => api.get<any[]>(`/client/resources/${r.empId}/attendance?month=${m}`), [m]);
  return (
    <Modal title={`${r.name} — attendance & approved leave`} onClose={onClose} wide>
      <input className="input inline mb" type="month" value={m} onChange={(e) => setM(e.target.value)} />
      <Async state={s}>{(days) => <div className="cal">{days.map((d) => <div key={d.date} className={`day ${d.status}`}><b>{Number(d.date.slice(8))}</b><small>{title(d.status)}</small></div>)}</div>}</Async>
      <p className="muted mt" style={{ fontSize: 12 }}>Read-only. Punch times and locations are not shared.</p>
    </Modal>
  );
}
function WorkSummary({ onClose }: { onClose: () => void }) {
  const s = useLoad(() => api.get<any[]>('/client/work-summary'), []);
  return <Modal title="Work summary — last week" onClose={onClose} wide><Async state={s} empty="No approved work logged against your engagements last week.">{(rows) => <Table rowKey="date" cols={[{ key: 'date', label: 'Date', render: (r: any) => fmtDate(r.date) }, { key: 'name', label: 'Resource' }, { key: 'task', label: 'Task' }, { key: 'hours', label: 'Hours' }, { key: 'status', label: 'Task status', render: (r: any) => <Badge v={r.status} /> }]} rows={rows.map((r, i) => ({ ...r, date: r.date + i }))} />}</Async></Modal>;
}

export function Requests() {
  const s = useLoad(() => api.get<any[]>('/client/resource-requests'), []);
  const res = useLoad(() => api.get<any[]>('/client/resources'), []);
  const [add, setAdd] = useState(false);
  return (
    <>
      <PageHeader title="Resource requests" sub="Raise new requirements, replacements, extensions or releases" actions={<Btn kind="primary" onClick={() => setAdd(true)}>New request</Btn>} />
      <Card pad={false}><Async state={s} empty="No requests yet.">{(rows) => <Table cols={[{ key: 'kind', label: 'Kind', render: (r: any) => title(r.kind) }, { key: 'title', label: 'Requirement' }, { key: 'skills', label: 'Skills' }, { key: 'count', label: 'Count' }, { key: 'duration', label: 'Duration' }, { key: 'createdAt', label: 'Raised', render: (r: any) => fmtDate(r.createdAt) }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }]} rows={rows} />}</Async></Card>
      {add && <FormModal wide title="New resource request" fields={[{ name: 'kind', label: 'Kind', type: 'select', required: true, options: [{ value: 'NEW', label: 'New resource' }, { value: 'REPLACEMENT', label: 'Replacement' }, { value: 'EXTENSION', label: 'Extension' }, { value: 'RELEASE', label: 'Release' }] }, { name: 'title', label: 'Requirement', required: true }, { name: 'skills', label: 'Skills' }, { name: 'count', label: 'Count', type: 'number' }, { name: 'duration', label: 'Duration' }, { name: 'budget', label: 'Budget' }, { name: 'empId', label: 'Existing resource (replacement / extension / release)', type: 'select', options: (res.data ?? []).map((r) => ({ value: r.empId, label: r.name })) }, { name: 'notes', label: 'Notes', type: 'textarea' }]} initial={{ kind: 'NEW', count: 1 }} onSubmit={async (v) => { await api.post('/client/resource-requests', { ...v, kind: v.kind || 'NEW' }); s.reload(); }} onClose={() => setAdd(false)} />}
    </>
  );
}

export function ClientTimesheets() {
  const s = useLoad(() => api.get<any[]>('/client/timesheets'), []);
  const [sel, setSel] = useState<string[]>([]);
  const [rej, setRej] = useState(false);
  const [open, setOpen] = useState<any>(null);
  const { run } = useAction();
  const pending = (s.data ?? []).filter((t) => t.status === 'PENDING_CLIENT');
  return (
    <>
      <PageHeader title="Timesheet approvals" sub="Review hours submitted by resources on your engagements" actions={<><Btn disabled={!sel.length} kind="primary" onClick={() => run(async () => { await api.post('/client/timesheets/decide', { ids: sel, action: 'APPROVE' }); setSel([]); s.reload(); }, 'Approved')}>Approve selected ({sel.length})</Btn><Btn disabled={!sel.length} kind="danger" onClick={() => setRej(true)}>Reject selected</Btn></>} />
      <Card pad={false}><Async state={s} empty="No timesheets to show.">{(rows) => <Table cols={[
        { key: 'sel', label: '', render: (t: any) => t.status === 'PENDING_CLIENT' ? <input type="checkbox" aria-label="Select timesheet" checked={sel.includes(t.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setSel(e.target.checked ? [...sel, t.id] : sel.filter((x) => x !== t.id))} /> : null },
        { key: 'employee', label: 'Resource' }, { key: 'weekStart', label: 'Week of', render: (t: any) => fmtDate(t.weekStart) }, { key: 'hours', label: 'Hours' }, { key: 'status', label: 'Status', render: (t: any) => <Badge v={t.status} /> }, { key: 'clientComment', label: 'Remarks' }]} rows={rows} onRow={(t: any) => setOpen(t)} />}</Async></Card>
      {pending.length > 1 && <div className="mt"><Btn onClick={() => setSel(pending.map((p) => p.id))}>Select all pending</Btn></div>}
      {rej && <FormModal title="Reject timesheets" fields={[{ name: 'comment', label: 'Remarks (required)', type: 'textarea', required: true }]} onSubmit={async (v) => { await api.post('/client/timesheets/decide', { ids: sel, action: 'REJECT', comment: v.comment }); setSel([]); s.reload(); }} onClose={() => setRej(false)} />}
      {open && <Modal title={`${open.employee} — week of ${fmtDate(open.weekStart)}`} onClose={() => setOpen(null)}><Table rowKey="date" cols={[{ key: 'date', label: 'Date', render: (l: any) => fmtDate(l.date) }, { key: 'task', label: 'Work' }, { key: 'hours', label: 'Hours' }]} rows={open.lines} /></Modal>}
    </>
  );
}

export function Contracts() {
  const c = useLoad(() => api.get<any[]>('/client/contracts'), []);
  const i = useLoad(() => api.get<any[]>('/client/invoices'), []);
  return (
    <>
      <PageHeader title="Contracts & invoices" />
      <Card title="Contracts & SLAs" pad={false}><Async state={c} empty="No contracts.">{(rows) => <Table cols={[{ key: 'title', label: 'Engagement', render: (r: any) => <b>{r.title}</b> }, { key: 'type', label: 'Type' }, { key: 'startDate', label: 'Start', render: (r: any) => fmtDate(r.startDate) }, { key: 'endDate', label: 'Renewal / end', render: (r: any) => fmtDate(r.endDate) }, { key: 'poNumber', label: 'PO' }, { key: 'noticeDays', label: 'Notice (days)' }, { key: 'slaTerms', label: 'SLA terms' }]} rows={rows} />}</Async></Card>
      <Card title="Invoices" className="mt" pad={false}><Async state={i} empty="No invoices yet.">{(rows) => <Table cols={[{ key: 'period', label: 'Period' }, { key: 'hours', label: 'Billable hours' }, { key: 'amount', label: 'Amount', render: (r: any) => inr(r.amount) }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }]} rows={rows} />}</Async></Card>
    </>
  );
}

export function ClientUsers() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/client/users'), []);
  const [add, setAdd] = useState(false);
  const [pw, setPw] = useState<any>(null);
  const { run } = useAction();
  return (
    <>
      <PageHeader title="Client users" sub="Add or remove people who can access this portal" actions={<Btn kind="primary" onClick={() => setAdd(true)}>Add user</Btn>} />
      <Card pad={false}><Async state={s}>{(rows) => <Table cols={[{ key: 'email', label: 'Email' }, { key: 'role', label: 'Role', render: (r: any) => title(r.role) }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'lastLogin', label: 'Last login', render: (r: any) => r.lastLogin ? fmtDate(r.lastLogin) : '—' }, { key: 'x', label: '', render: (r: any) => r.email !== user!.email ? <Btn className="sm" onClick={() => run(async () => { await api.patch(`/client/users/${r.id}`, { status: r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }); s.reload(); })}>{r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</Btn> : null }]} rows={rows} />}</Async></Card>
      {add && <FormModal title="Add client user" fields={[{ name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role', label: 'Role', type: 'select', options: [{ value: 'CLIENT_APPROVER', label: 'Approver' }, { value: 'CLIENT_ADMIN', label: 'Admin' }] }]} initial={{ role: 'CLIENT_APPROVER' }} onSubmit={async (v) => { setPw(await api.post('/client/users', { ...v, role: v.role || 'CLIENT_APPROVER' })); s.reload(); }} onClose={() => setAdd(false)} />}
      {pw && <Modal title="User created" onClose={() => setPw(null)}><div className="alert warn">{pw.email}<br />Temporary password (shown once): <code>{pw.tempPassword}</code><EmailNote emailed={pw.emailed} email={pw.email} /></div></Modal>}
    </>
  );
}
void Empty; void Tabs; void Card;
