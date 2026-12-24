import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import {
  Async, Badge, Btn, Card, Confirm, Empty, FormModal, KV, Modal, PageHeader, Stat, Table, Tabs, addDaysStr, fmtDate, fmtDateTime, inr, monthStr, title, todayStr, useAction, useLoad, useToast,
} from '../ui';

// ================= Dashboard =================
export function Dashboard() {
  const { user } = useAuth();
  if (!user) return null;
  if (user.panel === 'client') return <ClientDash />;
  if (user.panel === 'employee') return <EmployeeDash />;
  return <StaffDash />;
}

function StaffDash() {
  const { user } = useAuth();
  const s = useLoad(() => api.get('/dashboard'), []);
  return (
    <>
      <PageHeader title="Dashboard" sub={`Welcome back, ${user!.employee?.name ?? user!.email}`} actions={user!.employee && <Link to="/today"><Btn kind="primary">Open my day</Btn></Link>} />
 <Async state={s}>{(d: any) => (
        <>
          {d.headcount === 0 && (
            <Card title="Get started" className="mb">
              <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 2 }}>
                <li>Add <Link to="/org">departments and designations</Link> and your <b>holiday calendar</b>.</li>
                <li>Review <Link to="/settings">policies</Link> and the <Link to="/approval-matrix">approval matrix</Link>.</li>
                <li>Onboard your HR Head and Finance Head from <Link to="/employees">Employees</Link> (choose their system role), then give them their temporary passwords.</li>
                <li>Hand over to HR: employees, salary structures, clients and contracts.</li>
              </ol>
            </Card>
          )}
          <div className="grid g4">
            <Stat label="Headcount" value={d.headcount} hint={`Attrition (12m): ${d.attritionPct}%`} />
            <Stat label="Present today" value={d.presentToday} hint={`${d.onLeaveToday} on leave`} tone="good" />
            <Stat label="Not marked today" value={d.notMarkedToday} tone={d.notMarkedToday ? 'warn' : undefined} />
            <Stat label="Pending approvals" value={d.pendingApprovals} hint={`${d.pendingLeaves} leave requests`} tone={d.pendingApprovals ? 'warn' : undefined} />
          </div>
          <div className="grid g4 mt">
            <Stat label="Open requisitions" value={d.openRequisitions} />
            <Stat label="Open helpdesk tickets" value={d.openTickets} hint={`${d.slaBreached} past SLA`} tone={d.slaBreached ? 'bad' : undefined} />
            <Stat label="Deployed to clients" value={d.deployedResources} hint={`${d.activeClients} active clients`} />
            <Stat label="Timesheets awaiting approval" value={d.pendingTimesheets} />
          </div>
          <div className="grid g4 mt">
            <Stat label="Payroll payable" value={d.latestPayroll ? inr(d.latestPayroll.totalNet) : '—'} hint={d.latestPayroll ? `${d.latestPayroll.period} · ${d.latestPayroll.employees} employees` : 'No payroll run yet'} />
            <Stat label="Leave taken this month" value={`${d.leaveSummary?.days ?? 0} days`} hint={`${d.leaveSummary?.requests ?? 0} approved requests`} />
            <Stat label="On leave today" value={d.onLeaveToday} tone={d.onLeaveToday ? 'warn' : undefined} />
            <Stat label="Upcoming holidays" value={d.upcomingHolidays?.length ?? 0} />
          </div>
          <div className="grid g2 mt">
            <Card title="Compliance & workflow alerts">
              <ul className="list">
                <li><span>Attendance lock this month</span><Badge v={d.attendanceLocked ? 'APPROVED' : 'OPEN'} text={d.attendanceLocked ? 'Locked' : 'Open'} /></li>
                <li><span>Latest payroll run</span>{d.latestPayroll ? <span>{d.latestPayroll.period} · {inr(d.latestPayroll.totalNet)} <Badge v={d.latestPayroll.status} /></span> : <span className="muted">None</span>}</li>
                <li><span>Probation confirmations due (30d)</span><b>{d.probationDue}</b></li>
                <li><span>Open onboarding tasks</span><b>{d.openOnboardingTasks}</b></li>
                <li><span>Joiners today</span><b>{d.joinersToday}</b></li>
              </ul>
            </Card>
            <Card title="Headcount by department">
              {d.byDepartment.map((x: any) => (
                <div key={x.name} style={{ marginBottom: 10 }}>
                  <div className="row between"><span>{x.name}</span><b>{x.count}</b></div>
                  <div className="progress"><i style={{ width: `${Math.min(100, (x.count / Math.max(1, d.headcount)) * 100)}%` }} /></div>
                </div>
              ))}
            </Card>
          </div>
        </>
      )}</Async>
    </>
  );
}

function EmployeeDash() {
  const { user } = useAuth();
  const s = useLoad(() => api.get('/dashboard'), []);
  return (
    <>
      <PageHeader title={`Hello, ${user!.employee?.name.split(' ')[0]}`} sub={`${user!.employee?.designation ?? ''} · ${user!.employee?.department ?? ''}`} actions={<Link to="/today"><Btn kind="primary">Open my day</Btn></Link>} />
      <Async state={s}>{(d: any) => (
        <>
          <div className="grid g4">
            <Stat label="Leave balance (days)" value={d.leaveBalance} />
            <Stat label="My pending requests" value={d.pendingRequests} />
            {d.isApprover && <Stat label="Waiting for my approval" value={d.pendingForMe} tone={d.pendingForMe ? 'warn' : undefined} hint={`Team of ${d.teamSize}`} />}
            {d.isApprover && <Stat label="Work logs to review" value={d.logsToReview} tone={d.logsToReview ? 'warn' : undefined} />}
          </div>
          <div className="grid g4 mt">
            <Stat label="Attendance today" value={title(d.attendanceToday?.status ?? 'NOT_MARKED')} hint={d.attendanceToday?.hours ? `${d.attendanceToday.hours} hours` : 'Open My day to check in'} tone={d.attendanceToday?.status === 'PRESENT' ? 'good' : undefined} />
            <Stat label="Present this month" value={d.attendanceSummary?.PRESENT ?? 0} />
            <Stat label="Work logs this month" value={d.workLogsThisMonth ?? 0} />
            <Stat label="Latest timesheet" value={d.latestTimesheet ? title(d.latestTimesheet.status) : '—'} />
          </div>
          <div className="row gap wrap mt">
            <Link to="/leave"><Btn kind="primary">Apply leave</Btn></Link>
            <Link to="/worklogs"><Btn>Add work log</Btn></Link>
            <Link to="/timesheets"><Btn>View timesheet</Btn></Link>
            <Link to="/payslips"><Btn>Open payslip</Btn></Link>
          </div>
          {d.onboarding?.length > 0 && <div className="alert warn mt">You have {d.onboarding.length} onboarding task(s): {d.onboarding.map((o: any) => o.title).join('; ')}. <Link to="/profile">Open profile</Link></div>}
          <div className="grid g-main mt">
            <Card title="My open tasks" actions={<Link to="/tasks">All tasks</Link>}>
              {!d.tasks.length ? <Empty>No open tasks.</Empty> : <ul className="list">{d.tasks.map((t: any) => <li key={t.id}><span>{t.title}<br /><small className="muted">Due {fmtDate(t.dueDate)}</small></span><Badge v={t.status} /></li>)}</ul>}
            </Card>
            <div className="grid">
              <Card title="Upcoming holidays">{d.holidays.length ? <ul className="list">{d.holidays.map((h: any) => <li key={h.id}><span>{h.name}</span><span className="muted">{fmtDate(h.date)}</span></li>)}</ul> : <Empty>None scheduled</Empty>}</Card>
              <Card title="Announcements" actions={<Link to="/announcements">All</Link>}>{d.announcements.map((a: any) => <div key={a.id} style={{ marginBottom: 8 }}><b>{a.title}</b><div className="muted">{a.body.slice(0, 90)}…</div></div>)}</Card>
            </div>
          </div>
        </>
      )}</Async>
    </>
  );
}

function ClientDash() {
  const s = useLoad(() => api.get('/client/dashboard'), []);
  return (
    <>
      <PageHeader title="Client dashboard" sub="Your engagements with ADRS" />
      <Async state={s}>{(d: any) => (
        <>
          <div className="grid g4">
            <Stat label="Active engagements" value={d.activeEngagements} />
            <Stat label="Deployed resources" value={d.deployedResources} />
            <Stat label="Timesheets to approve" value={d.pendingTimesheets} tone={d.pendingTimesheets ? 'warn' : undefined} />
            <Stat label="Invoices due" value={d.invoicesDue} />
          </div>
          <Card title="Upcoming renewals" className="mt">{d.renewals.length ? <ul className="list">{d.renewals.map((r: any) => <li key={r.title}><span>{r.title}</span><span>{fmtDate(r.endDate)} <Badge v={r.daysLeft < 30 ? 'BLOCKED' : 'PENDING'} text={`${r.daysLeft} days`} /></span></li>)}</ul> : <Empty>No renewals in the next 60 days.</Empty>}</Card>
        </>
      )}</Async>
    </>
  );
}

// ================= Approvals =================
function Chain({ steps }: { steps: any[] }) {
  return <div className="chain">{steps.map((s, i) => <span key={s.id} className="row gap" style={{ gap: 4 }}>{i > 0 && '→'}<span className={`step ${s.status}`} title={s.comment ?? ''}>{s.level}{s.approverRole ? ` (${title(s.approverRole)})` : ''} · {title(s.status)}{s.actedBy ? ` · ${s.actedBy.name} (${s.actedBy.number})` : ''}</span></span>)}</div>;
}

export function Approvals() {
  const { user } = useAuth();
  const [tab, setTab] = useState('inbox');
  const tabs = [
    { key: 'inbox', label: 'Inbox' },
    ...(user!.isApprover ? [{ key: 'logs', label: 'Work logs' }, { key: 'ts', label: 'Timesheets' }] : []),
    ...(user!.employee ? [{ key: 'mine', label: 'My requests' }] : []),
    { key: 'history', label: 'My decisions' },
    ...(user!.employee ? [{ key: 'deleg', label: 'Delegation' }] : []),
    ...(['SUPER_ADMIN', 'ADMIN_VIEWER', 'HR_HEAD'].includes(user!.role) ? [{ key: 'all', label: 'All requests' }] : []),
  ];
  return (
    <>
      <PageHeader title="Approvals" sub="Multi-level approvals (L1 → L2 → L3) with SLA escalation and delegation" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'inbox' && <Inbox />}
      {tab === 'logs' && <LogReview />}
      {tab === 'ts' && <TsReview />}
      {tab === 'mine' && <MyRequests />}
      {tab === 'history' && <History />}
      {tab === 'deleg' && <Delegation />}
      {tab === 'all' && <AllRequests />}
    </>
  );
}

function Inbox() {
  const s = useLoad(() => api.get<any[]>('/approvals/inbox'), []);
  const [act, setAct] = useState<{ id: string; action: string } | null>(null);
  const { user } = useAuth();
  const toast = useToast();
  return (
    <>
      <Async state={s} empty="No approvals waiting for you. 🎉">{(rows) => (
        <div className="grid">
          {rows.map((r) => (
            <Card key={r.stepId} title={r.request.summary} actions={<><Badge v={r.request.type} /> <span className="muted nowrap">Level {r.level}{r.dueAt && ` · due ${fmtDateTime(r.dueAt)}`}</span></>}>
              <div className="row between wrap gap">
                <div>
                  <div className="muted">Requested by <b>{r.request.requester?.name}</b> on {fmtDate(r.request.createdAt)}</div>
                  <div style={{ marginTop: 8 }}><Chain steps={r.request.steps} /></div>
                  {r.request.type === 'LEAVE' && <LeaveCapacity leaveId={r.request.payload.leaveId} />}
                  {r.request.payload?.reason && <div style={{ marginTop: 8 }}>Reason: {r.request.payload.reason}</div>}
                </div>
                <div className="row gap">
                  <Btn kind="primary" onClick={async () => { try { await api.post(`/approvals/${r.request.id}/act`, { action: 'APPROVE' }); toast('Approved'); s.reload(); } catch (e: any) { toast(e.message, 'err'); } }}>Approve</Btn>
                  <Btn onClick={() => setAct({ id: r.request.id, action: 'RETURN' })}>Return</Btn>
                  <Btn kind="danger" onClick={() => setAct({ id: r.request.id, action: 'REJECT' })}>Reject</Btn>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}</Async>
      {act && <FormModal title={`${title(act.action)} request`} submitLabel={title(act.action)} fields={[{ name: 'comment', label: 'Comments (required)', type: 'textarea', required: true }]}
        onSubmit={async (v) => { await api.post(`/approvals/${act.id}/act`, { action: act.action, comment: v.comment }); s.reload(); }} onClose={() => setAct(null)} />}
      {user?.role === 'SUPER_ADMIN' && <p className="muted mt">Admin override of any pending request is available under <b>All requests</b>.</p>}
    </>
  );
}
function LeaveCapacity({ leaveId }: { leaveId: string }) {
  const c = useLoad(() => api.get(`/leave/capacity?leaveId=${leaveId}`), [leaveId]);
  if (!c.data) return null;
  return <div className={`alert ${c.data.warning ? 'warn' : 'info'}`}>Team capacity: {c.data.onLeave.length ? `${c.data.onLeave.map((x: any) => x.name).join(', ')} also off in this window.` : 'nobody else is off in this window.'} {c.data.warning && '⚠ Minimum team presence may be breached.'}</div>;
}

function LogReview() {
  const s = useLoad(() => api.get<any[]>('/worklogs/review'), []);
  const [ret, setRet] = useState<any>(null);
  const { run } = useAction();
  return (
    <>
      <Async state={s} empty="No submitted work logs to review.">{(rows) => (
        <div className="grid">{rows.map((g) => (
          <Card key={g.empId + g.date} title={`${g.name} · ${fmtDate(g.date)}`} actions={<><b>{g.hours}h</b>{g.late && <Badge v="BLOCKED" text="Late" />}</>}>
            <Table cols={[{ key: 'task', label: 'Task / activity', render: (e: any) => e.task?.title ?? title(e.activity) }, { key: 'description', label: 'Work done' }, { key: 'hours', label: 'Hours' }, { key: 'blocker', label: 'Blocker', render: (e: any) => e.blocker ?? '—' }]} rows={g.entries} />
            <div className="row gap mt"><Btn kind="primary" onClick={() => run(async () => { await api.post('/worklogs/review', { empId: g.empId, date: g.date, action: 'APPROVE' }); s.reload(); }, 'Approved')}>Approve day</Btn><Btn onClick={() => setRet(g)}>Return with comments</Btn></div>
          </Card>
        ))}</div>
      )}</Async>
      {ret && <FormModal title="Return work log" fields={[{ name: 'comment', label: 'What needs to change?', type: 'textarea', required: true }]} onSubmit={async (v) => { await api.post('/worklogs/review', { empId: ret.empId, date: ret.date, action: 'RETURN', comment: v.comment }); s.reload(); }} onClose={() => setRet(null)} />}
    </>
  );
}

function TsReview() {
  const s = useLoad(() => api.get<any[]>('/timesheets?scope=team&status=SUBMITTED'), []);
  const [ret, setRet] = useState<any>(null);
  const { run } = useAction();
  return (
    <>
      <Async state={s} empty="No timesheets waiting for your review.">{(rows) => (
        <Table cols={[
          { key: 'e', label: 'Employee', render: (t: any) => t.employee?.name }, { key: 'weekStart', label: 'Week of', render: (t: any) => fmtDate(t.weekStart) }, { key: 'client', label: 'Client' }, { key: 'hours', label: 'Hours' },
          { key: 'a', label: '', render: (t: any) => <div className="row gap"><Btn kind="primary" className="sm" onClick={() => run(async () => { await api.post(`/timesheets/${t.id}/review`, { action: 'APPROVE' }); s.reload(); }, t.clientId ? 'Approved — sent to client' : 'Approved')}>Approve</Btn><Btn className="sm" onClick={() => setRet(t)}>Return</Btn></div> },
        ]} rows={rows} />
      )}</Async>
      {ret && <FormModal title="Return timesheet" fields={[{ name: 'comment', label: 'Comments', type: 'textarea', required: true }]} onSubmit={async (v) => { await api.post(`/timesheets/${ret.id}/review`, { action: 'RETURN', comment: v.comment }); s.reload(); }} onClose={() => setRet(null)} />}
    </>
  );
}

function MyRequests() {
  const s = useLoad(() => api.get<any[]>('/approvals/mine'), []);
  const { run } = useAction();
  return (
    <Async state={s} empty="You have not raised any requests.">{(rows) => (
      <Table cols={[
        { key: 'summary', label: 'Request' }, { key: 'type', label: 'Type', render: (r: any) => title(r.type) }, { key: 'createdAt', label: 'Raised', render: (r: any) => fmtDate(r.createdAt) },
        { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'steps', label: 'Chain', render: (r: any) => <Chain steps={r.steps} /> },
        { key: 'x', label: '', render: (r: any) => r.status === 'PENDING' ? <Btn className="sm" onClick={() => run(async () => { await api.post(`/approvals/${r.id}/cancel`); s.reload(); }, 'Cancelled')}>Cancel</Btn> : null },
      ]} rows={rows} />
    )}</Async>
  );
}
function History() {
  const s = useLoad(() => api.get<any[]>('/approvals/history'), []);
  return <Async state={s} empty="No decisions yet.">{(rows) => <Table rowKey="actedAt" cols={[{ key: 'summary', label: 'Request' }, { key: 'level', label: 'Level' }, { key: 'actedBy', label: 'Approved/rejected by', render: (r: any) => r.actedBy ? `${r.actedBy.name} (${r.actedBy.number})` : '—' }, { key: 'status', label: 'My action', render: (r: any) => <Badge v={r.status} /> }, { key: 'comment', label: 'Comment' }, { key: 'actedAt', label: 'When', render: (r: any) => fmtDateTime(r.actedAt) }, { key: 'requestStatus', label: 'Final', render: (r: any) => <Badge v={r.requestStatus} /> }]} rows={rows} />}</Async>;
}
function Delegation() {
  const s = useLoad(() => api.get<any[]>('/approvals/delegations'), []);
  const dir = useLoad(() => api.get<any[]>('/directory'), []);
  const [add, setAdd] = useState(false);
  const { run } = useAction();
  return (
    <Card title="Approval delegation" actions={<Btn kind="primary" onClick={() => setAdd(true)}>New delegation</Btn>}>
      <p className="muted">While you are away, requests addressed to you also reach your delegate for the chosen dates.</p>
      <Async state={s} empty="No delegations.">{(rows) => <Table cols={[{ key: 'toId', label: 'Delegate', render: (r: any) => dir.data?.find((e) => e.id === r.toId)?.name ?? r.toId }, { key: 'start', label: 'From', render: (r: any) => fmtDate(r.start) }, { key: 'end', label: 'To', render: (r: any) => fmtDate(r.end) }, { key: 'x', label: '', render: (r: any) => <Btn className="sm" onClick={() => run(async () => { await api.del(`/approvals/delegations/${r.id}`); s.reload(); })}>Remove</Btn> }]} rows={rows} />}</Async>
      {add && <FormModal title="Delegate approvals" fields={[{ name: 'toId', label: 'Delegate to', type: 'select', required: true, options: (dir.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.empCode})` })) }, { name: 'start', label: 'From', type: 'date', required: true }, { name: 'end', label: 'To', type: 'date', required: true }]} onSubmit={async (v) => { await api.post('/approvals/delegations', v); s.reload(); }} onClose={() => setAdd(false)} />}
    </Card>
  );
}
function AllRequests() {
  const [st, setSt] = useState('PENDING');
  const s = useLoad(() => api.get<any[]>(`/approvals/all?status=${st}`), [st]);
  const [ov, setOv] = useState<{ id: string; action: string } | null>(null);
  const { user } = useAuth();
  return (
    <>
      <div className="row gap mb"><select className="input inline" value={st} onChange={(e) => setSt(e.target.value)}>{['PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED'].map((x) => <option key={x}>{x}</option>)}</select></div>
      <Async state={s} empty="No requests.">{(rows) => <Table search cols={[
        { key: 'summary', label: 'Request' }, { key: 'requester', label: 'Requester' }, { key: 'type', label: 'Type', render: (r: any) => title(r.type) }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'steps', label: 'Chain', render: (r: any) => <Chain steps={r.steps} /> },
        { key: 'x', label: '', render: (r: any) => r.status === 'PENDING' && user?.role === 'SUPER_ADMIN' ? <div className="row gap"><Btn className="sm" kind="primary" onClick={() => setOv({ id: r.id, action: 'APPROVE' })}>Approve</Btn><Btn className="sm" kind="danger" onClick={() => setOv({ id: r.id, action: 'REJECT' })}>Reject</Btn></div> : null },
      ]} rows={rows} />}</Async>
      {ov && <FormModal title={`${title(ov.action)} request`} fields={[{ name: 'comment', label: ov.action === 'REJECT' ? 'Reason (required)' : 'Comment (optional)', type: 'textarea', required: ov.action === 'REJECT' }]} onSubmit={async (v) => { await api.post(`/approvals/${ov.id}/act`, { action: ov.action, comment: v.comment }); s.reload(); }} onClose={() => setOv(null)} />}
    </>
  );
}

// ================= Directory =================
export function Directory() {
  const [q, setQ] = useState('');
  const s = useLoad(() => api.get<any[]>(`/directory?q=${encodeURIComponent(q)}`), [q]);
  const chart = useLoad(() => api.get<any[]>('/org/chart'), []);
  const [view, setView] = useState('list');
  const byMgr = (id: string | null) => (chart.data ?? []).filter((e) => e.managerId === id);
  const Node = ({ id, depth }: { id: string | null; depth: number }) => (
    <ul className="list" style={{ marginLeft: depth ? 22 : 0 }}>{byMgr(id).map((e) => <li key={e.id} style={{ display: 'block' }}><b>{e.name}</b> <span className="muted">{e.designation} · {e.department}</span><Node id={e.id} depth={depth + 1} /></li>)}</ul>
  );
  return (
    <>
      <PageHeader title="Directory" sub="Find colleagues and view the organisation chart" />
      <Tabs tabs={[{ key: 'list', label: 'People' }, { key: 'org', label: 'Org chart' }]} value={view} onChange={setView} />
      {view === 'list' ? (
        <Card>
          <input className="input table-search" placeholder="Search by name, role, department, skill…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search directory" />
          <Async state={s} empty="No matches.">{(rows) => <Table cols={[{ key: 'name', label: 'Name', render: (e: any) => <b>{e.name}</b> }, { key: 'empCode', label: 'ID' }, { key: 'designation', label: 'Designation' }, { key: 'department', label: 'Department' }, { key: 'location', label: 'Location' }, { key: 'email', label: 'Email' }, { key: 'skills', label: 'Skills' }]} rows={rows} />}</Async>
        </Card>
      ) : <Card><Async state={chart}>{() => <Node id={null} depth={0} />}</Async></Card>}
    </>
  );
}

// ================= Announcements =================
export function Announcements() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/announcements'), []);
  const [add, setAdd] = useState(false);
  const canPost = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(user!.role);
  const { run } = useAction();
  return (
    <>
      <PageHeader title="Announcements & policies" actions={canPost && <Btn kind="primary" onClick={() => setAdd(true)}>New announcement</Btn>} />
      <Async state={s} empty="No announcements.">{(rows) => <div className="grid">{rows.map((a) => (
        <Card key={a.id} title={a.title} actions={<><Badge v="NEUTRAL" text={title(a.audience)} /><span className="muted">{fmtDate(a.createdAt)}</span></>}>
          <p style={{ whiteSpace: 'pre-wrap' }}>{a.body}</p>
          <div className="row between mt">
            <span className="muted">{a.mustAck ? `Acknowledgement required · ${a.ackCount} acknowledged` : ''}</span>
            {a.mustAck && (a.acknowledged ? <Badge v="APPROVED" text="Acknowledged ✓" /> : <Btn kind="primary" onClick={() => run(async () => { await api.post(`/announcements/${a.id}/ack`); s.reload(); }, 'Acknowledged')}>I have read and accept</Btn>)}
          </div>
        </Card>
      ))}</div>}</Async>
      {add && <FormModal title="New announcement" fields={[{ name: 'title', label: 'Title', required: true }, { name: 'audience', label: 'Audience', type: 'select', options: [{ value: 'ALL', label: 'Everyone' }, { value: 'EMPLOYEES', label: 'Employees' }, { value: 'CLIENTS', label: 'Clients' }] }, { name: 'body', label: 'Message', type: 'textarea', required: true }, { name: 'mustAck', label: 'Require read-and-accept', type: 'checkbox' }]}
        initial={{ audience: 'ALL' }} onSubmit={async (v) => { await api.post('/announcements', { ...v, audience: v.audience || 'ALL' }); s.reload(); }} onClose={() => setAdd(false)} />}
    </>
  );
}

// ================= Helpdesk =================
export function Tickets() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/tickets'), []);
  const cats = useLoad(() => api.get<string[]>('/tickets/categories'), []);
  const [add, setAdd] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const staff = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'IT_ADMIN'].includes(user!.role);
  const isClient = user!.panel === 'client';
  const categories = (cats.data ?? []).filter((c) => !isClient || ['Client issue', 'Payroll', 'Admin'].includes(c));
  return (
    <>
      <PageHeader title="Helpdesk & grievance" sub={staff ? 'All tickets you are responsible for' : 'Raise and track your requests'} actions={<Btn kind="primary" onClick={() => setAdd(true)}>Raise ticket</Btn>} />
      <Async state={s} empty="No tickets.">{(rows) => <Table search cols={[
        { key: 'subject', label: 'Subject', render: (t: any) => <b>{t.subject}</b> }, { key: 'category', label: 'Category' }, { key: 'priority', label: 'Priority', render: (t: any) => <Badge v={t.priority} /> },
        { key: 'status', label: 'Status', render: (t: any) => <Badge v={t.status} /> }, ...(staff ? [{ key: 'raisedBy', label: 'Raised by' }] : []),
        { key: 'slaDue', label: 'SLA', render: (t: any) => t.slaBreached ? <Badge v="BLOCKED" text="Breached" /> : <span className="muted">{fmtDateTime(t.slaDue)}</span> },
      ]} rows={rows} onRow={(t: any) => setOpen(t.id)} />}</Async>
      {add && <FormModal title="Raise a ticket" submitLabel="Submit" fields={[{ name: 'category', label: 'Category', type: 'select', required: true, options: categories.map((c) => ({ value: c, label: c })) }, { name: 'priority', label: 'Priority', type: 'select', options: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((x) => ({ value: x, label: title(x) })) }, { name: 'subject', label: 'Subject', required: true }, { name: 'body', label: 'Details', type: 'textarea', required: true }, ...(!isClient ? [{ name: 'anonymous', label: 'Raise anonymously (grievance)', type: 'checkbox' as const }] : [])]}
        initial={{ priority: 'MEDIUM' }} onSubmit={async (v) => { await api.post('/tickets', { ...v, priority: v.priority || 'MEDIUM' }); s.reload(); }} onClose={() => setAdd(false)} />}
      {open && <TicketModal id={open} staff={staff} onClose={() => { setOpen(null); s.reload(); }} />}
    </>
  );
}
function TicketModal({ id, staff, onClose }: { id: string; staff: boolean; onClose: () => void }) {
  const t = useLoad(() => api.get(`/tickets/${id}`), [id]);
  const [msg, setMsg] = useState('');
  const { run } = useAction();
  return (
    <Modal title="Ticket" onClose={onClose} wide>
      <Async state={t}>{(d: any) => (
        <>
          <div className="row between"><b>{d.subject}</b><Badge v={d.status} /></div>
          <p className="muted">{d.category} · {title(d.priority)} priority</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{d.body}</p>
          <h3 className="mt">Conversation</h3>
          {!d.comments.length ? <Empty>No replies yet.</Empty> : d.comments.map((c: any) => <div key={c.id} className="card-body" style={{ borderBottom: '1px solid var(--line)' }}><b>{c.userName}</b> <span className="muted">{fmtDateTime(c.createdAt)}</span><div>{c.body}</div></div>)}
          <div className="row gap mt"><input className="input" placeholder="Write a reply…" value={msg} onChange={(e) => setMsg(e.target.value)} /><Btn kind="primary" disabled={!msg.trim()} onClick={() => run(async () => { await api.post(`/tickets/${id}/comments`, { body: msg }); setMsg(''); t.reload(); })}>Send</Btn></div>
          <div className="row gap mt wrap">
            {staff && ['IN_PROGRESS', 'RESOLVED', 'CLOSED'].map((x) => <Btn key={x} onClick={() => run(async () => { await api.patch(`/tickets/${id}`, { status: x }); t.reload(); }, 'Updated')}>Mark {title(x)}</Btn>)}
            {!staff && d.status === 'RESOLVED' && <Btn onClick={() => run(async () => { await api.patch(`/tickets/${id}`, { status: 'CLOSED' }); t.reload(); })}>Close ticket</Btn>}
          </div>
        </>
      )}</Async>
    </Modal>
  );
}

// ================= Reports =================
export function Reports() {
  const { user } = useAuth();
  const list = useLoad(() => api.get<any[]>('/reports'), []);
  const [key, setKey] = useState('');
  const [month, setMonth] = useState(monthStr(new Date(Date.now() - 30 * 86400_000)));
  const [dailyDate, setDailyDate] = useState(todayStr());
  const rep = list.data?.find((r) => r.key === key);
  const data = useLoad(() => (key ? api.get(`/reports/${key}?month=${month}`) : Promise.resolve(null)), [key, month]);
  const { run } = useAction();
  return (
    <>
      <PageHeader title="Reports & analytics" sub="Filter, review and export (CSV exports are audit-logged)" />
      {user?.role === 'SUPER_ADMIN' && <Card title="Daily employee work report" className="mb">
        <div className="row gap wrap"><input className="input inline" type="date" value={dailyDate} onChange={(e) => setDailyDate(e.target.value)} /><Btn kind="primary" onClick={() => run(() => api.download(`/reports/worklog-daily/pdf?date=${dailyDate}`, `daily-work-report-${dailyDate}.pdf`), 'Daily work report downloaded')}>Download PDF</Btn></div>
        <p className="muted mt">Includes every active employee, work entries, hours, task/activity, description, billable flag and status.</p>
      </Card>}
      <div className="grid g-main">
        <Card title="Catalogue" pad={false}>
          <ul className="list" style={{ padding: '0 8px' }}>{list.data?.map((r) => <li key={r.key} style={{ cursor: 'pointer', background: key === r.key ? 'var(--brand-soft)' : undefined, padding: '10px', borderRadius: 8 }} onClick={() => setKey(r.key)}>{r.title}</li>)}</ul>
        </Card>
        <div style={{ gridColumn: 'span 1' }} />
      </div>
      {key && (
        <Card title={rep?.title} className="mt" actions={<>
          {rep?.needsMonth && <input className="input inline" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />}
          <Btn onClick={() => run(() => api.download(`/reports/${key}?format=csv&month=${month}`, `${key}.csv`))}>Export CSV</Btn></>}>
          <Async state={data}>{(d: any) => d && <Table search rowKey="__i" cols={d.columns.map((c: string, i: number) => ({ key: String(i), label: c }))} rows={d.rows.map((r: any[], ix: number) => ({ __i: ix, ...Object.fromEntries(r.map((v, i) => [String(i), v ?? '—'])) }))} empty="No data for this selection." />}</Async>
        </Card>
      )}
    </>
  );
}

void inr; void KV; void Confirm; void addDaysStr; void todayStr;
