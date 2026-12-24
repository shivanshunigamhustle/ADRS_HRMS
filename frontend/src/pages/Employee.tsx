import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import {
  Async, Badge, Btn, Card, Confirm, DateInput, Empty, FormModal, KV, Modal, PageHeader, Stat, Table, Tabs, addDaysStr, fmtDate, fmtDateTime, fmtTime, inr, monthStr, title, todayStr, useAction, useLoad, useToast,
} from '../ui';

// ================= Today (daily cycle, Spec 5.8) =================
export function Today() {
  const { user } = useAuth();
  const att = useLoad(() => api.get('/attendance/today'), []);
  const tasks = useLoad(() => api.get<any[]>('/tasks?scope=mine'), []);
  const logs = useLoad(() => api.get<any[]>(`/worklogs?from=${todayStr()}&to=${todayStr()}`), []);
  const onb = useLoad(() => api.get<any[]>('/onboarding'), []);
  const { run, busy } = useAction();
  const [mode, setMode] = useState('OFFICE');
  const [addLog, setAddLog] = useState(false);
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  const a = att.data;
  const total = (logs.data ?? []).reduce((s, l) => s + l.hours, 0);
  const submitted = (logs.data ?? []).length > 0 && (logs.data ?? []).every((l) => l.status !== 'DRAFT' && l.status !== 'RETURNED');
  const checkin = () => run(async () => {
    const pos = await new Promise<GeolocationPosition | null>((res) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: 4000 }) : res(null));
    await api.post('/attendance/checkin', { workMode: mode, ...(pos && mode !== 'OFFICE' ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : {}) });
    att.reload();
  }, 'Checked in — have a productive day!');
  return (
    <>
      <PageHeader title="Today" sub={`${now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`} />
      {onb.data && onb.data.length > 0 && (
        <div className="alert warn onboarding-banner">Onboarding: {onb.data.map((o) => (
          <span key={o.id} style={{ marginRight: 14 }}>{o.title} <button className="link" onClick={async () => { await api.patch(`/onboarding/${o.id}`, { status: 'DONE' }); onb.reload(); }}>mark done</button></span>
        ))}</div>
      )}
      <div className="grid g-main">
        <div className="grid">
          <Card title="Work log for today" actions={<Btn kind="primary" onClick={() => setAddLog(true)} disabled={a?.dayType !== 'WORKING' && !a?.checkedIn}>Add entry</Btn>}>
            <Async state={logs} empty="No entries yet. Add what you worked on — you can also log from the Work logs page.">{(rows) => (
              <>
                <Table cols={[{ key: 'task', label: 'Task / activity', render: (l: any) => l.task?.title ?? title(l.activity) }, { key: 'description', label: 'What you did' }, { key: 'hours', label: 'Hours' }, { key: 'status', label: 'Status', render: (l: any) => <Badge v={l.status} /> }, { key: 'reviewNote', label: 'TL comment' }]} rows={rows} />
                <div className="row between mt"><b>Total: {total}h</b>
                  {!submitted && <Btn kind="primary" onClick={() => run(async () => { const r = await api.post('/worklogs/submit', { date: todayStr() }); logs.reload(); if (r.varianceFlag) alert(`Heads-up: logged ${r.totalHours}h vs attendance ${r.attendanceHours}h — please explain the variance to your TL.`); }, 'Work log submitted for review')}>Submit for review</Btn>}
                  {submitted && <Badge v="SUBMITTED" text="Submitted" />}</div>
              </>
            )}</Async>
          </Card>
          <Card title="My tasks" actions={<a href="/tasks">View all</a>}>
            <Async state={tasks} empty="Nothing assigned right now.">{(rows) => <ul className="list">{rows.filter((t) => !['COMPLETED', 'CANCELLED'].includes(t.status)).slice(0, 6).map((t) => <li key={t.id}><span><b>{t.title}</b><br /><small className={t.overdue ? '' : 'muted'} style={t.overdue ? { color: 'var(--bad)' } : undefined}>Due {fmtDate(t.dueDate)}{t.overdue && ' · overdue'}</small></span><Badge v={t.status} /></li>)}</ul>}</Async>
          </Card>
        </div>
        <Card title="Attendance">
          <Async state={att}>{() => (
            <div className="checkin">
              <div className="time">{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div>
              {a.dayType !== 'WORKING' && !a.checkedIn && <p className="muted">Today is {title(a.dayType)}{a.holiday ? ` (${a.holiday})` : ''}. You can still check in if you are working.</p>}
              {!a.checkedIn && <>
                <select className="input" style={{ margin: '10px 0' }} value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Work mode"><option value="OFFICE">Office</option><option value="WFH">Work from home</option><option value="CLIENT_SITE">Client site</option></select>
                <Btn kind="primary" busy={busy} onClick={checkin} style={{ width: '100%' }}>Check in</Btn></>}
              {a.checkedIn && !a.checkedOut && <>
                <Badge v="PRESENT" text={`Present · in at ${fmtTime(a.firstIn)} · ${title(a.workMode)}`} />
                <p className="muted" style={{ margin: '12px 0' }}>{total === 0 ? 'Remember to add your work log before checking out.' : `${total}h logged today.`}</p>
                <Btn busy={busy} onClick={() => run(async () => { await api.post('/attendance/checkout'); att.reload(); }, 'Checked out')} style={{ width: '100%' }}>Check out</Btn></>}
              {a.checkedOut && <><Badge v="PRESENT" text="Day complete" /><p className="muted">In {fmtTime(a.firstIn)} · Out {fmtTime(a.lastOut)} · {a.hours}h</p></>}
              <p className="muted" style={{ marginTop: 14, fontSize: 12 }}>Signed in as {user?.employee?.name}</p>
            </div>
          )}</Async>
        </Card>
      </div>
      {addLog && <LogForm date={todayStr()} onClose={() => setAddLog(false)} onDone={() => logs.reload()} />}
    </>
  );
}

function LogForm({ date, onClose, onDone, initial, id }: { date: string; onClose: () => void; onDone: () => void; initial?: any; id?: string }) {
  const tasks = useLoad(() => api.get<any[]>('/tasks?scope=mine'), []);
  // Completed tasks can still have work logged against them (especially for
  // back-dated entries). Only cancelled tasks are no longer valid choices.
  const availableTasks = (tasks.data ?? []).filter((t) => t.status !== 'CANCELLED');
  return (
    <FormModal title={id ? 'Edit work log' : `Work log — ${fmtDate(date)}`} submitLabel="Save entry" initial={{ activity: 'TASK', billable: false, ...initial }} onClose={onClose}
      fields={[
        { name: 'activity', label: 'Type', type: 'select', required: true, options: ['TASK', 'MEETING', 'TRAINING', 'SUPPORT', 'ADMIN', 'LEARNING', 'BENCH', 'TRAVEL'].map((x) => ({ value: x, label: title(x) })) },
        { name: 'taskId', label: 'Task (for type Task)', type: 'select', options: availableTasks.map((t) => ({ value: t.id, label: `${t.title}${t.status === 'COMPLETED' ? ' (completed)' : ''}` })) },
        { name: 'hours', label: 'Hours', type: 'number', step: '0.25', required: true },
        { name: 'progress', label: 'Task progress %', type: 'number' },
        { name: 'description', label: 'Work done', type: 'textarea', required: true },
        { name: 'blocker', label: 'Blocker (if any)', type: 'text' },
        { name: 'billable', label: 'Billable', type: 'checkbox' },
      ]}
      onSubmit={async (v) => {
        const body = { ...v, date, taskId: v.taskId || null };
        const r = id ? await api.put(`/worklogs/${id}`, body) : await api.post('/worklogs', body);
        onDone();
        if (r.backdated) alert('This is a back-dated entry beyond the allowed window, so it was sent for L1 → L2 approval.');
      }} />
  );
}

// ================= Attendance =================
export function AttendanceLegend() {
  return <div className="attendance-legend" aria-label="Attendance colour legend">
    <span><i className="legend-dot present" />Present</span>
    <span><i className="legend-dot leave" />Leave</span>
    <span><i className="legend-dot holiday" />Office holiday / weekly off</span>
    <span><i className="legend-dot not-marked" />Not marked</span>
  </div>;
}

export function AttendanceCalendar({ data, onNotMarked }: { data: any; onNotMarked?: (date: string) => void }) {
  const first = new Date(`${data.month}-01T00:00:00`).getDay();
  return <>
    <AttendanceLegend />
    <div className="cal">
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((x) => <div key={x} className="dh">{x}</div>)}
      {Array.from({ length: first }).map((_, i) => <div key={'e' + i} />)}
      {data.days.map((x: any) => (
        <div key={x.date} className={`day ${x.status}`} onClick={() => x.status === 'NOT_MARKED' && onNotMarked?.(x.date)} title={x.note ?? ''}>
          <b>{Number(x.date.slice(8))}</b><small>{x.status === 'PRESENT' ? `${fmtTime(x.firstIn)}${x.source === 'REGULARISED' ? ' (reg.)' : ''}` : title(x.status)}</small>
        </div>
      ))}
    </div>
  </>;
}

export function Attendance() {
  const [month, setMonth] = useState(monthStr());
  const s = useLoad(() => api.get(`/attendance/month?month=${month}`), [month]);
  const [reg, setReg] = useState<string | null>(null);
  const [wfh, setWfh] = useState(false);
  return (
    <>
      <PageHeader title="My attendance" sub="Present is marked by check-in. Not-marked days become loss-of-pay unless regularised." actions={<><input className="input inline" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /><Btn onClick={() => setWfh(true)}>WFH / On-duty request</Btn></>} />
      <Async state={s}>{(d: any) => (
        <>
          <div className="grid g4 mb">
            <Stat label="Present" value={d.summary.PRESENT ?? 0} tone="good" /><Stat label="On leave" value={(d.summary.ON_LEAVE ?? 0) + (d.summary.LWP ?? 0)} />
            <Stat label="Not marked" value={d.summary.NOT_MARKED ?? 0} tone={d.summary.NOT_MARKED ? 'bad' : undefined} hint={d.summary.NOT_MARKED ? 'Click a red day to regularise' : ''} /><Stat label="Month" value={d.locked ? 'Locked' : 'Open'} />
          </div>
          <Card>
            <AttendanceCalendar data={d} onNotMarked={(date) => !d.locked && setReg(date)} />
          </Card>
        </>
      )}</Async>
      {reg && <FormModal title={`Regularise ${fmtDate(reg)}`} submitLabel="Send for approval" fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }, { name: 'workMode', label: 'Work mode', type: 'select', options: [{ value: 'OFFICE', label: 'Office' }, { value: 'WFH', label: 'WFH' }, { value: 'CLIENT_SITE', label: 'Client site' }] }]} initial={{ workMode: 'OFFICE' }}
        onSubmit={async (v) => { const r = await api.post('/attendance/regularise', { date: reg, ...v, workMode: v.workMode || 'OFFICE' }); if (r.beyondLimit) alert('Beyond monthly limit / older than 7 days — routed L1 → L2.'); s.reload(); }} onClose={() => setReg(null)} />}
      {wfh && <FormModal title="WFH / On-duty request" fields={[{ name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'WFH', label: 'Work from home' }, { value: 'ON_DUTY', label: 'On-duty (client visit / travel)' }] }, { name: 'fromDate', label: 'From', type: 'date', required: true }, { name: 'toDate', label: 'To', type: 'date', required: true }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]} onSubmit={async (v) => { await api.post('/attendance/wfh', v); }} onClose={() => setWfh(false)} />}
    </>
  );
}

// ================= Leave =================
export function LeaveCalendar({ onDateClick }: { onDateClick?: (date: string) => void } = {}) {
  const [month, setMonth] = useState(monthStr());
  const leaves = useLoad(() => api.get<any[]>(`/leave/calendar?month=${month}`), [month]);
  const holidays = useLoad(() => api.get<any[]>('/leave/holidays'), []);
  const first = new Date(`${month}-01T00:00:00`).getDay();
  const days = Array.from({ length: new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const holidayDates = new Map((holidays.data ?? []).filter((h: any) => h.date.startsWith(month)).map((h: any) => [h.date, h.name]));
  const rows = leaves.data ?? [];
  return <Card title="Leave calendar" actions={<input className="input inline" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />}>
    <div className="attendance-legend"><span><i className="legend-dot leave" />Leave</span><span><i className="legend-dot holiday" />Office holiday / weekly off</span></div>
    <Async state={leaves}>{() => <div className="leave-cal">
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((x) => <div key={x} className="dh">{x}</div>)}
      {Array.from({ length: first }).map((_, i) => <div key={`blank-${i}`} />)}
      {days.map((date) => {
        const dayLeaves = rows.filter((r: any) => r.fromDate <= date && r.toDate >= date);
        const weekend = [0].includes(new Date(`${date}T00:00:00`).getDay());
        const holiday = holidayDates.get(date);
        const clickable = !!onDateClick && date >= todayStr() && !holiday && !weekend && !dayLeaves.length;
        return <div key={date} className={`leave-day ${dayLeaves.length ? 'has-leave' : ''} ${holiday || weekend ? 'holiday-day' : ''} ${clickable ? 'leave-clickable' : ''}`} onClick={() => clickable && onDateClick(date)} title={clickable ? 'Click to apply for leave' : (holiday ?? '')}>
          <b>{Number(date.slice(8))}</b>{holiday && <small>{holiday}</small>}{weekend && !holiday && <small>Weekly off</small>}
          {dayLeaves.map((r: any) => <small className="leave-name" key={r.id}>{r.name}{r.status === 'PENDING' ? ' · Pending' : ''}</small>)}
        </div>;
      })}
    </div>}</Async>
  </Card>;
}

export function Leave() {
  const bal = useLoad(() => api.get<any[]>('/leave/balance'), []);
  const list = useLoad(() => api.get<any[]>('/leave'), []);
  const hol = useLoad(() => api.get<any[]>('/leave/holidays'), []);
  const [applyDate, setApplyDate] = useState<string | null>(null);
  const [tab, setTab] = useState('mine');
  const { run } = useAction();
  const types = bal.data ?? [];
  return (
    <>
      <PageHeader title="Leave" sub="Click a future working day in Leave calendar to apply for leave." />
      <Async state={bal}>{(rows) => <div className="grid g4 mb">{rows.filter((r) => r.allocated > 0 || r.used > 0).map((b) => <Stat key={b.code} label={b.name} value={b.balance} hint={`${b.used} used of ${b.allocated}`} />)}</div>}</Async>
      <Tabs tabs={[{ key: 'mine', label: 'My leave' }, { key: 'calendar', label: 'Leave calendar' }, { key: 'holidays', label: 'Holiday calendar' }, { key: 'ledger', label: 'Ledger' }]} value={tab} onChange={setTab} />
      {tab === 'mine' && <Card pad={false}><Async state={list} empty="No leave applied yet.">{(rows) => <Table cols={[{ key: 'type', label: 'Type' }, { key: 'fromDate', label: 'From', render: (r: any) => fmtDate(r.fromDate) }, { key: 'toDate', label: 'To', render: (r: any) => fmtDate(r.toDate) }, { key: 'days', label: 'Days' }, { key: 'reason', label: 'Reason' }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> },
        { key: 'x', label: '', render: (r: any) => ['PENDING', 'APPROVED'].includes(r.status) && r.fromDate >= todayStr() ? <Btn className="sm" onClick={() => run(async () => { await api.post(`/leave/${r.id}/cancel`); list.reload(); bal.reload(); }, 'Leave cancelled')}>Cancel</Btn> : null }]} rows={rows} />}</Async></Card>}
      {tab === 'calendar' && <LeaveCalendar onDateClick={setApplyDate} />}
      {tab === 'holidays' && <Card><Async state={hol}>{(rows) => <Table cols={[{ key: 'date', label: 'Date', render: (r: any) => fmtDate(r.date) }, { key: 'name', label: 'Holiday' }, { key: 'location', label: 'Location' }]} rows={rows} />}</Async></Card>}
      {tab === 'ledger' && <Ledger />}
      {applyDate && <FormModal title={`Apply for leave · ${fmtDate(applyDate)}`} submitLabel="Send to Super Admin" fields={[
        { name: 'typeId', label: 'Leave type', type: 'select', required: true, options: types.map((t) => ({ value: t.typeId, label: `${t.name} (${t.balance} left)` })) },
        { name: 'fromDate', label: 'From', type: 'date', required: true }, { name: 'toDate', label: 'To', type: 'date', required: true },
        { name: 'halfDay', label: 'Half day (single date)', type: 'checkbox' }, { name: 'convertToLwp', label: 'If balance is insufficient, convert to Leave Without Pay', type: 'checkbox' },
        { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        initial={{ fromDate: applyDate, toDate: applyDate }}
        onSubmit={async (v) => { const r = await api.post('/leave', v); if (r.convertedToLwp) alert('Your balance was insufficient, so this was filed as Leave Without Pay (LOP in payroll).'); list.reload(); bal.reload(); setApplyDate(null); }} onClose={() => setApplyDate(null)} />}
    </>
  );
}
function Ledger() {
  const s = useLoad(() => api.get<any[]>('/leave/ledger'), []);
  return <Card pad={false}><Async state={s} empty="No ledger entries.">{(rows) => <Table cols={[{ key: 'createdAt', label: 'Date', render: (r: any) => fmtDate(r.createdAt) }, { key: 'note', label: 'Entry' }, { key: 'delta', label: 'Change', align: 'right', render: (r: any) => <b style={{ color: r.delta < 0 ? 'var(--bad)' : 'var(--good)' }}>{r.delta > 0 ? '+' : ''}{r.delta}</b> }]} rows={rows} />}</Async></Card>;
}

// ================= Tasks =================
const COLS = ['ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW', 'COMPLETED'];
export function Tasks() {
  const { user } = useAuth();
  const canSeeAll = ['SUPER_ADMIN', 'ADMIN_VIEWER', 'IT_ADMIN', 'HR_HEAD'].includes(user!.role);
  const [scope, setScope] = useState(canSeeAll ? 'all' : 'mine');
  const [view, setView] = useState('board');
  const s = useLoad(() => api.get<any[]>(`/tasks?scope=${scope}`), [scope]);
  const [open, setOpen] = useState<string | null>(null);
  const [add, setAdd] = useState(false);
  const dir = useLoad(() => (user!.isApprover || ['HR_HEAD', 'HR_EXEC', 'SUPER_ADMIN'].includes(user!.role) ? api.get<any[]>('/directory') : Promise.resolve([])), []);
  const projs = useLoad(() => api.get<any[]>('/projects').catch(() => []), []);
  const canAssign = user!.isApprover || ['HR_HEAD', 'HR_EXEC', 'SUPER_ADMIN'].includes(user!.role);
  const canCreate = canAssign || !!user!.employee?.id;
  return (
    <>
      <PageHeader title="Tasks" actions={<>{canCreate && <Btn kind="primary" onClick={() => setAdd(true)}>New task</Btn>}</>} />
      <div className="row between wrap mb">
        <Tabs tabs={canSeeAll ? [{ key: 'all', label: 'All employees' }] : [{ key: 'mine', label: 'Assigned to me' }, ...(user!.isApprover ? [{ key: 'team', label: 'My team' }] : [])]} value={scope} onChange={setScope} />
        <Tabs tabs={[{ key: 'board', label: 'Board' }, { key: 'list', label: 'List' }]} value={view} onChange={setView} />
      </div>
      <Async state={s} empty="No tasks.">{(rows) => view === 'list' ? (
        <Card pad={false}><Table cols={[{ key: 'title', label: 'Task', render: (t: any) => <span><b>{t.title}</b>{t.kind !== 'TASK' && <> <Badge v={t.kind === 'BUG' ? 'BLOCKED' : 'INFO'} text={title(t.kind)} /></>}{t.project && <span className="muted"> · {t.project.code}</span>}</span> }, { key: 'assignee', label: 'Assignee', render: (t: any) => t.assignee?.name }, { key: 'priority', label: 'Priority', render: (t: any) => <Badge v={t.priority} /> }, { key: 'dueDate', label: 'Due', render: (t: any) => <span style={t.overdue ? { color: 'var(--bad)', fontWeight: 600 } : undefined}>{fmtDate(t.dueDate)}</span> }, { key: 'status', label: 'Status', render: (t: any) => <Badge v={t.status} /> }, { key: 'estHours', label: 'Est. h' }]} rows={rows} onRow={(t: any) => setOpen(t.id)} /></Card>
      ) : (
        <div className="board">{COLS.map((c) => (
          <div key={c} className="col"><h4>{title(c)} · {rows.filter((t) => t.status === c).length}</h4>
            {rows.filter((t) => t.status === c).map((t) => (
              <div key={t.id} className="tcard" onClick={() => setOpen(t.id)}>
                <b>{t.title}</b>
                <div className="row between" style={{ marginTop: 6 }}><Badge v={t.priority} /><span className="muted" style={t.overdue ? { color: 'var(--bad)' } : undefined}>{fmtDate(t.dueDate)}</span></div>
                {scope !== 'mine' && <div className="muted" style={{ marginTop: 4 }}>{t.assignee?.name}</div>}
                <div className="progress" style={{ marginTop: 8 }}><i style={{ width: `${t.progress}%` }} /></div>
              </div>))}
          </div>))}
        </div>
      )}</Async>
      {add && <FormModal wide title="Create task" fields={[
        { name: 'title', label: 'Title', required: true }, ...(canAssign ? [{ name: 'assigneeId', label: 'Assign to', type: 'select' as const, required: true, options: (dir.data ?? []).map((e: any) => ({ value: e.id, label: `${e.name} (${e.empCode})` })) }] : []),
        { name: 'priority', label: 'Priority', type: 'select', options: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((x) => ({ value: x, label: title(x) })) }, { name: 'dueDate', label: 'Due date', type: 'date' },
        { name: 'kind', label: 'Type', type: 'select', options: ['TASK', 'STORY', 'BUG', 'EPIC'].map((x) => ({ value: x, label: title(x) })) }, { name: 'storyPoints', label: 'Story points', type: 'number' }, { name: 'projectId', label: 'Project (optional)', type: 'select', options: (projs.data ?? []).map((p: any) => ({ value: p.id, label: `${p.code} — ${p.name}` })) }, { name: 'estHours', label: 'Estimated hours', type: 'number' }, { name: 'billable', label: 'Billable', type: 'checkbox' }, { name: 'description', label: 'Description', type: 'textarea' }]}
        initial={{ priority: 'MEDIUM', kind: 'TASK' }}
        onSubmit={async (v) => { const r = await api.post('/tasks', { ...v, assigneeId: canAssign ? v.assigneeId : user!.employee!.id, priority: v.priority || 'MEDIUM', kind: v.kind || 'TASK' }); if (r.overloadWarning) alert(`Heads-up: assignee now has ${r.workloadHours}h of open work (over 40h).`); s.reload(); }} onClose={() => setAdd(false)} />}
      {open && <TaskModal id={open} onClose={() => { setOpen(null); s.reload(); }} />}
    </>
  );
}
function TaskModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { user } = useAuth();
  const t = useLoad(() => api.get(`/tasks/${id}`), [id]);
  const [note, setNote] = useState('');
  const { run } = useAction();
  const move = (status: string) => run(async () => {
    let comment: string | undefined;
    if (['BLOCKED', 'ON_HOLD', 'REOPENED'].includes(status)) { comment = prompt('Add a comment (required):') ?? undefined; if (!comment) return; }
    await api.patch(`/tasks/${id}/status`, { status, comment }); t.reload();
  }, 'Updated');
  return (
    <Modal title="Task" onClose={onClose} wide>
      <Async state={t}>{(d: any) => {
        const mine = d.assigneeId === user!.employee?.id;
        const next = mine ? ['IN_PROGRESS', 'ON_HOLD', 'BLOCKED', 'IN_REVIEW'] : ['COMPLETED', 'REOPENED', 'CANCELLED', 'ASSIGNED'];
        return (
          <>
            <div className="row between"><h3>{d.title}</h3><Badge v={d.status} /></div>
            <KV rows={[['Assignee', d.assignee?.name], ['Priority', title(d.priority)], ['Due', fmtDate(d.dueDate)], ['Estimate', `${d.estHours}h`], ['Billable', d.billable ? 'Yes' : 'No'], ['Progress', `${d.progress}%`]]} />
            {d.description && <p className="mt">{d.description}</p>}
            <div className="row gap wrap mt">{next.map((x) => x !== d.status && <Btn key={x} onClick={() => move(x)}>{title(x)}</Btn>)}
              {mine && <Btn onClick={() => run(async () => { const nd = prompt('New due date (YYYY-MM-DD):'); const reason = nd && prompt('Reason:'); if (nd && reason) await api.post(`/tasks/${id}/extension`, { newDate: nd, reason }); }, 'Extension requested')}>Request extension</Btn>}</div>
            <h3 className="mt">Activity</h3>
            {d.comments.map((c: any) => <div key={c.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}><b>{c.userName}</b> <span className="muted">{fmtDateTime(c.createdAt)}</span><div>{c.body}</div></div>)}
            <div className="row gap mt"><input className="input" placeholder="Add a comment…" value={note} onChange={(e) => setNote(e.target.value)} /><Btn kind="primary" disabled={!note.trim()} onClick={() => run(async () => { await api.post(`/tasks/${id}/comments`, { body: note }); setNote(''); t.reload(); })}>Post</Btn></div>
          </>
        );
      }}</Async>
    </Modal>
  );
}

// ================= Work logs =================
export function WorkLogs() {
  const [from, setFrom] = useState(addDaysStr(todayStr(), -13));
  const s = useLoad(() => api.get<any[]>(`/worklogs?from=${from}&to=${todayStr()}`), [from]);
  const [form, setForm] = useState<{ date: string; initial?: any; id?: string } | null>(null);
  const { run } = useAction();
  const byDate = new Map<string, any[]>();
  (s.data ?? []).forEach((l) => byDate.set(l.date, [...(byDate.get(l.date) ?? []), l]));
  const days = [...byDate.keys()].sort().reverse();
  return (
    <>
      <PageHeader title="My work logs" sub="Log each working day, submit for your Team Lead's review. Entries older than 3 days need L1→L2 approval." actions={<><DateInput className="input inline" value={from} onChange={setFrom} ariaLabel="From date" /><Btn kind="primary" onClick={() => setForm({ date: prompt('Date (YYYY-MM-DD)', todayStr()) ?? '' })}>Add entry for a date</Btn></>} />
      <Async state={s} empty="No work logs in this period.">{() => <div className="grid">{days.map((d) => {
        const ls = byDate.get(d)!;
        const editable = ls.some((l) => ['DRAFT', 'RETURNED'].includes(l.status));
        return (
          <Card key={d} title={fmtDate(d)} actions={<><b>{ls.reduce((a, l) => a + l.hours, 0)}h</b>{ls.some((l) => l.late) && <Badge v="BLOCKED" text="Late" />}{editable && <Btn kind="primary" className="sm" onClick={() => run(async () => { await api.post('/worklogs/submit', { date: d }); s.reload(); }, 'Submitted')}>Submit day</Btn>}</>}>
            <Table cols={[{ key: 'task', label: 'Task / activity', render: (l: any) => l.task?.title ?? title(l.activity) }, { key: 'description', label: 'Work done' }, { key: 'hours', label: 'Hrs' }, { key: 'status', label: 'Status', render: (l: any) => <Badge v={l.status} /> }, { key: 'reviewNote', label: 'Reviewer note' },
              { key: 'x', label: '', render: (l: any) => ['DRAFT', 'RETURNED'].includes(l.status) ? <div className="row gap"><Btn className="sm" onClick={() => setForm({ date: d, id: l.id, initial: { ...l, taskId: l.taskId ?? '' } })}>Edit</Btn><Btn className="sm" onClick={() => run(async () => { await api.del(`/worklogs/${l.id}`); s.reload(); })}>✕</Btn></div> : null }]} rows={ls} />
          </Card>);
      })}</div>}</Async>
      {form && form.date && <LogForm date={form.date} id={form.id} initial={form.initial} onClose={() => setForm(null)} onDone={() => s.reload()} />}
    </>
  );
}

// ================= Timesheets =================
export function Timesheets() {
  const s = useLoad(() => api.get<any[]>('/timesheets'), []);
  const { run } = useAction();
  const gen = () => run(async () => {
    const d = prompt('Any date in the week to build the timesheet for (YYYY-MM-DD):', addDaysStr(todayStr(), -7));
    if (d) { await api.post('/timesheets/generate', { weekStart: d }); s.reload(); }
  }, 'Timesheet built from approved work logs');
  return (
    <>
      <PageHeader title="Timesheets" sub="Built automatically from your approved daily work logs → Team Lead → client approver." actions={<Btn kind="primary" onClick={gen}>Build weekly timesheet</Btn>} />
      <Card pad={false}><Async state={s} empty="No timesheets yet.">{(rows) => <Table cols={[{ key: 'weekStart', label: 'Week of', render: (t: any) => fmtDate(t.weekStart) }, { key: 'client', label: 'Client' }, { key: 'hours', label: 'Hours' }, { key: 'billableHours', label: 'Billable' }, { key: 'status', label: 'Status', render: (t: any) => <Badge v={t.status} /> }, { key: 'c', label: 'Comments', render: (t: any) => t.clientComment ?? t.tlComment ?? '—' },
        { key: 'x', label: '', render: (t: any) => ['DRAFT', 'REJECTED'].includes(t.status) ? <Btn kind="primary" className="sm" onClick={() => run(async () => { await api.post(`/timesheets/${t.id}/submit`); s.reload(); }, 'Submitted')}>Submit</Btn> : null }]} rows={rows} />}</Async></Card>
    </>
  );
}

// ================= Payslips =================
export function Payslips() {
  const s = useLoad(() => api.get<any[]>('/me/payslips'), []);
  const tax = useLoad(() => api.get('/me/tax-summary'), []);
  const comp = useLoad(() => api.get<any[]>('/payroll/structures/me'), []);
  const [view, setView] = useState<string | null>(null);
  const { run } = useAction();
  return (
    <>
      <PageHeader title="Payslips & tax" />
      <div className="grid g-main">
        <Card title="Payslips" className="payslips-card" pad={false}><Async state={s} empty="No payslips released yet.">{(rows) => <Table cols={[{ key: 'period', label: 'Month' }, { key: 'gross', label: 'Gross', align: 'right', render: (r: any) => inr(r.gross) }, { key: 'totalDed', label: 'Deductions', align: 'right', render: (r: any) => inr(r.totalDed) }, { key: 'net', label: 'Net pay', align: 'right', render: (r: any) => <b>{inr(r.net)}</b> },
          { key: 'x', label: '', render: (r: any) => <div className="row gap"><Btn className="sm" onClick={() => setView(r.period)}>View</Btn><Btn className="sm" kind="primary" onClick={() => run(() => api.download(`/me/payslips/${r.period}/pdf`, `payslip-${r.period}.pdf`))}>Download PDF</Btn></div> }]} rows={rows} />}</Async></Card>
        <div className="grid">
          <Card title={`Tax summary FY ${tax.data?.fy ?? ''}`}><Async state={tax}>{(t: any) => <><KV rows={[['Gross paid', inr(t.grossPaid)], ['TDS deducted', inr(t.tdsDeducted)], ['Months', t.months]]} /><p className="muted mt" style={{ fontSize: 12 }}>{t.note}</p></>}</Async></Card>
          <Card title="My CTC breakup"><Async state={comp} empty="Not available">{(rows) => { const c = rows[0]; return <KV rows={[['Annual CTC', inr(c.ctc)], ['Monthly gross', inr(c.breakup.gross)], ['Basic', inr(c.breakup.basic)], ['HRA', inr(c.breakup.hra)], ['Special allowance', inr(c.breakup.special)], ['Effective from', fmtDate(c.effectiveFrom)]]} />; }}</Async></Card>
        </div>
      </div>
      {view && <PayslipModal period={view} onClose={() => setView(null)} />}
    </>
  );
}
// ================= Notifications =================
export function Notifications() {
  const s = useLoad(() => api.get<{ unread: number; items: any[] }>('/notifications'), []);
  const { run } = useAction();
  const mark = (id?: string) => run(async () => { await api.post('/notifications/read', id ? { id } : {}); s.reload(); }, id ? 'Notification marked as read' : 'All notifications marked as read');
  return <><PageHeader title="Notifications" sub="Updates about your account, work and approvals" actions={<Btn disabled={!s.data?.unread} onClick={() => mark()}>Mark all as read</Btn>} /><Card pad={false}><Async state={s} empty="No notifications yet.">{(d: any) => <div className="list">{d.items.map((n: any) => <button key={n.id} className={`item ${n.read ? '' : 'unread'}`} style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderBottom: '1px solid var(--line)', background: 'transparent', padding: '16px 20px', cursor: n.read ? 'default' : 'pointer' }} onClick={() => !n.read && mark(n.id)}><div className="row between"><b>{n.title}</b><small className="muted">{fmtDateTime(n.createdAt)}</small></div>{n.body && <div className="muted mt">{n.body}</div>}{!n.read && <small style={{ color: 'var(--primary)' }}>Unread · click to mark as read</small>}</button>)}</div>}</Async></Card></>;
}

function PayslipModal({ period, onClose }: { period: string; onClose: () => void }) {
  const s = useLoad(() => api.get(`/me/payslips/${period}`), [period]);
  const { run } = useAction();
  return (
    <Modal title={`Payslip — ${period}`} onClose={onClose} wide>
      <Async state={s}>{(p: any) => (
        <div className="payslip">
          <KV rows={[['Paid days', p.paidDays], ['LOP days', p.lopDays], ['Net pay', <b key="n">{inr(p.net)}</b>]]} />
          <div className="grid g2 mt">
            <Table cols={[{ key: 'name', label: 'Earnings' }, { key: 'amount', label: 'Amount', align: 'right', render: (r: any) => inr(r.amount) }, { key: 'y', label: 'YTD', align: 'right', render: (r: any) => inr(p.ytd.earnings[r.name]) }]} rows={p.earnings} rowKey="name" />
            <Table cols={[{ key: 'name', label: 'Deductions' }, { key: 'amount', label: 'Amount', align: 'right', render: (r: any) => inr(r.amount) }, { key: 'y', label: 'YTD', align: 'right', render: (r: any) => inr(p.ytd.deductions[r.name]) }]} rows={p.deductions} rowKey="name" />
          </div>
          <div className="row between mt"><span className="muted">Gross {inr(p.gross)} − Deductions {inr(p.totalDed)}</span><Btn kind="primary" onClick={() => run(() => api.download(`/me/payslips/${period}/pdf`, `payslip-${period}.pdf`))}>Download PDF</Btn></div>
        </div>
      )}</Async>
    </Modal>
  );
}

// ================= Claims & loans =================
export function Claims() {
  const s = useLoad(() => api.get<any[]>('/reimbursements'), []);
  const loans = useLoad(() => api.get<any[]>('/payroll/loans'), []);
  const [add, setAdd] = useState(false);
  return (
    <>
      <PageHeader title="Claims, loans & advances" actions={<Btn kind="primary" onClick={() => setAdd(true)}>New claim</Btn>} />
      <Card title="Reimbursements" pad={false}><Async state={s} empty="No claims yet.">{(rows) => <Table cols={[{ key: 'createdAt', label: 'Date', render: (r: any) => fmtDate(r.createdAt) }, { key: 'category', label: 'Category' }, { key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount', align: 'right', render: (r: any) => inr(r.amount) }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }, { key: 'paidPeriod', label: 'Paid in', render: (r: any) => r.paidPeriod ?? '—' }]} rows={rows} />}</Async></Card>
      <Card title="Loans & advances" className="mt" pad={false}><Async state={loans} empty="No active loans or advances.">{(rows) => <Table cols={[{ key: 'kind', label: 'Type', render: (r: any) => title(r.kind) }, { key: 'principal', label: 'Principal', render: (r: any) => inr(r.principal) }, { key: 'emi', label: 'EMI', render: (r: any) => inr(r.emi) }, { key: 'balance', label: 'Balance', render: (r: any) => inr(r.balance) }, { key: 'startPeriod', label: 'Recovery from' }, { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status} /> }]} rows={rows} />}</Async></Card>
      {add && <FormModal title="Submit claim" fields={[{ name: 'category', label: 'Category', type: 'select', required: true, options: ['Travel', 'Medical', 'Internet / Phone', 'Training', 'Client entertainment', 'Other'].map((x) => ({ value: x, label: x })) }, { name: 'amount', label: 'Amount (₹)', type: 'number', required: true }, { name: 'description', label: 'Description', type: 'textarea', required: true }]} onSubmit={async (v) => { await api.post('/reimbursements', v); s.reload(); }} onClose={() => setAdd(false)} />}
    </>
  );
}

// ================= Profile =================
export function Profile() {
  const s = useLoad(() => api.get('/employees/me'), []);
  const docs = useLoad(() => api.get<any[]>('/employees/me/documents'), []);
  const chain = useLoad(() => api.get<any[]>('/me/approval-chain'), []);
  const onb = useLoad(() => api.get<any[]>('/onboarding'), []);
  const [edit, setEdit] = useState(false);
  const [change, setChange] = useState(false);
  const [up, setUp] = useState(false);
  const [reveal, setReveal] = useState<{ field: string; id: string } | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  const toast = useToast();
  const { run } = useAction();
  return (
    <>
      <PageHeader title="My profile" sub="Your complete record. Low-risk fields are editable; sensitive changes go to HR for approval." actions={<><Btn onClick={() => setEdit(true)}>Edit contact details</Btn><Btn onClick={() => setChange(true)}>Request sensitive change</Btn></>} />
      <Async state={s}>{(e: any) => (
        <div className="grid">
          <Card title={`${e.name} · ${e.empCode}`} actions={<Badge v={e.status} />}>
            <KV rows={[['Department', e.department?.name], ['Designation', e.designation?.name], ['Reporting manager (L1)', e.manager?.name], ['Employment type', title(e.type)], ['Date of joining', fmtDate(e.doj)], ['Probation ends', fmtDate(e.probationEnd)], ['Work mode', title(e.workMode)], ['Location', e.location], ['Official email', e.email], ['Mobile', e.phone], ['Address', e.address], ['Emergency contact', e.emergencyName ? `${e.emergencyName} · ${e.emergencyPhone}` : null]]} />
          </Card>
          <div className="grid g2">
            <Card title="Statutory & bank (masked)">
              <KV rows={[
                ['PAN', <Sens key="p" v={shown.pan ?? e.pan} onClick={() => setReveal({ field: 'pan', id: e.id })} />], ['Aadhaar', <Sens key="a" v={shown.aadhaar ?? e.aadhaar} onClick={() => setReveal({ field: 'aadhaar', id: e.id })} />],
                ['Bank account', <Sens key="b" v={shown.accountNo ?? e.accountNo} onClick={() => setReveal({ field: 'accountNo', id: e.id })} />], ['IFSC', e.ifsc], ['Bank', e.bankName], ['UAN', e.uan], ['Tax regime', e.taxRegime]]} />
              <p className="muted mt" style={{ fontSize: 12 }}>Viewing a masked value is recorded in the audit log.</p>
            </Card>
            <Card title="My approval chain"><Async state={chain} empty="You are at the top of the chain.">{(rows) => <ul className="list">{rows.map((c) => <li key={c.level}><span><Badge v="INFO" text={c.level} /> {c.name}</span></li>)}<li><span><Badge v="INFO" text="HR" /> HR Head (policy-based steps)</span></li></ul>}</Async></Card>
          </div>
          {e.allocations?.length > 0 && <Card title="Client assignment"><Table cols={[{ key: 'client', label: 'Client' }, { key: 'contract', label: 'Engagement' }, { key: 'role', label: 'Role' }, { key: 'pct', label: 'Allocation %' }, { key: 'startDate', label: 'Since', render: (r: any) => fmtDate(r.startDate) }]} rows={e.allocations} rowKey="contract" /></Card>}
          <Card title="Documents vault" actions={<Btn onClick={() => setUp(true)}>Upload</Btn>}>
            <Async state={docs} empty="No documents uploaded yet.">{(rows) => <Table cols={[{ key: 'type', label: 'Type' }, { key: 'name', label: 'File' }, { key: 'version', label: 'Ver.' }, { key: 'verified', label: 'Verified', render: (d: any) => <Badge v={d.verified ? 'VERIFIED' : 'PENDING'} /> }, { key: 'x', label: '', render: (d: any) => <Btn className="sm" onClick={() => run(() => api.download(`/documents/${d.id}/download`, d.name))}>Download</Btn> }]} rows={rows} />}</Async>
          </Card>
          {onb.data && onb.data.length > 0 && <Card title="My onboarding checklist"><ul className="list">{onb.data.map((o) => <li key={o.id}><span>{o.title}</span><Btn className="sm" onClick={async () => { await api.patch(`/onboarding/${o.id}`, { status: 'DONE' }); onb.reload(); }}>Mark done</Btn></li>)}</ul></Card>}
        </div>
      )}</Async>
      {edit && s.data && <FormModal title="Edit contact details" initial={s.data} fields={[{ name: 'phone', label: 'Mobile' }, { name: 'address', label: 'Address', type: 'textarea' }, { name: 'emergencyName', label: 'Emergency contact name' }, { name: 'emergencyPhone', label: 'Emergency contact mobile' }]} onSubmit={async (v) => { await api.patch('/employees/me/contact', v); s.reload(); }} onClose={() => setEdit(false)} />}
      {change && <FormModal title="Request sensitive change" submitLabel="Send to HR" fields={[{ name: 'field', label: 'Field', type: 'select', required: true, options: [{ value: 'name', label: 'Name' }, { value: 'pan', label: 'PAN' }, { value: 'aadhaar', label: 'Aadhaar' }, { value: 'accountNo', label: 'Bank account number' }, { value: 'ifsc', label: 'IFSC' }, { value: 'bankName', label: 'Bank name' }] }, { name: 'value', label: 'New value', required: true }, { name: 'reason', label: 'Reason / supporting document reference', type: 'textarea', required: true }]} onSubmit={async (v) => { await api.post('/employees/me/change-request', v); toast('Sent to HR for approval'); }} onClose={() => setChange(false)} />}
      {up && <UploadModal onClose={() => setUp(false)} onDone={() => docs.reload()} />}
      {reveal && <FormModal title="Reveal value" submitLabel="Reveal" fields={[{ name: 'reason', label: 'Reason (logged)', required: true }]} onSubmit={async (v) => { const r = await api.post(`/employees/${reveal.id}/reveal`, { field: reveal.field, reason: v.reason }); setShown({ ...shown, [reveal.field]: r.value }); }} onClose={() => setReveal(null)} />}
    </>
  );
}
const Sens = ({ v, onClick }: { v?: string; onClick: () => void }) => <span>{v ?? '—'} {v && v.includes('X') && <button className="link" onClick={onClick}>show</button>}</span>;

function UploadModal({ onClose, onDone, empId = 'me' }: { onClose: () => void; onDone: () => void; empId?: string }) {
  const [type, setType] = useState('ID_PROOF');
  const [file, setFile] = useState<File | null>(null);
  const [expiry, setExpiry] = useState('');
  const { run, busy } = useAction();
  return (
    <Modal title="Upload document" onClose={onClose}>
      <div className="grid">
        <label className="field"><span>Type</span><select className="input" value={type} onChange={(e) => setType(e.target.value)}>{['ID_PROOF', 'ADDRESS_PROOF', 'EDUCATION', 'EXPERIENCE', 'OFFER_LETTER', 'APPOINTMENT_LETTER', 'CERTIFICATION', 'OTHER'].map((x) => <option key={x} value={x}>{title(x)}</option>)}</select></label>
        <label className="field"><span>File (PDF, image, Word, Excel · max 5 MB)</span><input className="input" type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label className="field"><span>Expiry date (optional)</span><DateInput value={expiry} onChange={setExpiry} /></label>
        <div className="modal-actions"><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" busy={busy} disabled={!file} onClick={async () => { const f = new FormData(); f.append('type', type); f.append('expiry', expiry); f.append('file', file!); const r = await run(() => api.upload(`/employees/${empId}/documents`, f), 'Uploaded'); if (r) { onDone(); onClose(); } }}>Upload</Btn></div>
      </div>
    </Modal>
  );
}
export { UploadModal };

// ================= Performance =================
export function Performance() {
  const s = useLoad(() => api.get<any[]>('/goals?scope=mine'), []);
  const { user } = useAuth();
  const team = useLoad(() => (user!.isApprover ? api.get<any[]>('/goals?scope=team') : Promise.resolve([])), []);
  const [add, setAdd] = useState(false);
  const [upd, setUpd] = useState<any>(null);
  const [rate, setRate] = useState<any>(null);
  const total = (s.data ?? []).reduce((a, g) => a + g.weight, 0);
  return (
    <>
      <PageHeader title="Performance" sub="Goals / KRAs, self-assessment and manager rating" actions={<Btn kind="primary" onClick={() => setAdd(true)}>Add goal</Btn>} />
      <Card title={`My goals · weightage used ${total}%`} pad={false}><Async state={s} empty="No goals yet.">{(rows) => <Table cols={[{ key: 'cycle', label: 'Cycle' }, { key: 'title', label: 'Goal' }, { key: 'weight', label: 'Weight %' }, { key: 'progress', label: 'Progress', render: (g: any) => <div className="progress" style={{ width: 90 }}><i style={{ width: `${g.progress}%` }} /></div> }, { key: 'selfRating', label: 'Self', render: (g: any) => g.selfRating ?? '—' }, { key: 'managerRating', label: 'Manager', render: (g: any) => g.managerRating ?? '—' }, { key: 'x', label: '', render: (g: any) => <Btn className="sm" onClick={() => setUpd(g)}>Update</Btn> }]} rows={rows} />}</Async></Card>
      {user!.isApprover && <Card title="Team goals" className="mt" pad={false}><Async state={team} empty="No team goals.">{(rows) => <Table cols={[{ key: 'employee', label: 'Employee' }, { key: 'title', label: 'Goal' }, { key: 'progress', label: 'Progress %' }, { key: 'selfRating', label: 'Self', render: (g: any) => g.selfRating ?? '—' }, { key: 'managerRating', label: 'Manager', render: (g: any) => g.managerRating ?? '—' }, { key: 'x', label: '', render: (g: any) => <Btn className="sm" onClick={() => setRate(g)}>Rate</Btn> }]} rows={rows} />}</Async></Card>}
      {add && <FormModal title="Add goal" fields={[{ name: 'cycle', label: 'Cycle', required: true, placeholder: '2026-H2' }, { name: 'title', label: 'Goal / KRA', required: true }, { name: 'weight', label: 'Weight %', type: 'number', required: true }]} initial={{ cycle: `${new Date().getFullYear()}-H2` }} onSubmit={async (v) => { await api.post('/goals', v); s.reload(); }} onClose={() => setAdd(false)} />}
      {upd && <FormModal title="Update goal" initial={upd} fields={[{ name: 'progress', label: 'Progress %', type: 'number' }, { name: 'selfRating', label: 'Self rating (1-5)', type: 'number' }, { name: 'comment', label: 'Comment', type: 'textarea' }]} onSubmit={async (v) => { await api.patch(`/goals/${upd.id}`, v); s.reload(); }} onClose={() => setUpd(null)} />}
      {rate && <FormModal title={`Rate: ${rate.title}`} fields={[{ name: 'managerRating', label: 'Rating (1-5)', type: 'number', required: true }, { name: 'comment', label: 'Feedback', type: 'textarea' }]} onSubmit={async (v) => { await api.patch(`/goals/${rate.id}`, v); team.reload(); }} onClose={() => setRate(null)} />}
    </>
  );
}

// ================= Assets & exit =================
export function MyAssets() {
  const s = useLoad(() => api.get<any[]>('/assets/mine'), []);
  const { run } = useAction();
  return (
    <>
      <PageHeader title="My assets" />
      <Card pad={false}><Async state={s} empty="No assets assigned.">{(rows) => <Table cols={[{ key: 'category', label: 'Category' }, { key: 'name', label: 'Item' }, { key: 'serial', label: 'Serial' }, { key: 'issuedOn', label: 'Issued', render: (a: any) => fmtDate(a.issuedOn) }, { key: 'ack', label: 'Acknowledged', render: (a: any) => a.acknowledged ? <Badge v="APPROVED" text="Yes" /> : <Btn kind="primary" className="sm" onClick={() => run(async () => { await api.post(`/assets/${a.id}/ack`); s.reload(); }, 'Acknowledged')}>Acknowledge receipt</Btn> }]} rows={rows} />}</Async></Card>
    </>
  );
}

export function ExitSelf() {
  const s = useLoad(() => api.get<any[]>('/exit'), []);
  const [add, setAdd] = useState(false);
  const c = s.data?.[0];
  return (
    <>
      <PageHeader title="Resignation & exit" actions={!c && <Btn kind="danger" onClick={() => setAdd(true)}>Submit resignation</Btn>} />
      <Async state={s}>{() => c ? (
        <Card title="My exit case" actions={<Badge v={c.status} />}>
          <KV rows={[['Resignation date', fmtDate(c.resignDate)], ['Last working day', fmtDate(c.lastWorkingDay)], ['Reason', c.reason]]} />
          <h3 className="mt">Clearance</h3>
          <ul className="list">{c.clearance.map((x: any) => <li key={x.item}><span>{x.item}</span><Badge v={x.done ? 'DONE' : 'PENDING'} /></li>)}</ul>
          {c.fnf && <><h3 className="mt">Full & final settlement</h3><KV rows={[['Net payable', <b key="n">{inr(c.fnf.net)}</b>]]} /></>}
        </Card>
      ) : <Card><Empty>You have no exit case. If you decide to resign, submit it here — it follows the L1 → L2 → HR approval chain.</Empty></Card>}</Async>
      {add && <FormModal title="Submit resignation" submitLabel="Submit" fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }, { name: 'lastWorkingDay', label: 'Proposed last working day', type: 'date', hint: 'Leave blank to use the standard notice period' }]} onSubmit={async (v) => { await api.post('/exit/resign', v); s.reload(); }} onClose={() => setAdd(false)} />}
    </>
  );
}

// ================= Profile settings =================
export function ProfileSettings() {
  const { reload } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));

  const applyTheme = (next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem('theme', next);
  };

  const changePassword = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setError('');
    setDone(false);
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setDone(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await reload();
    } catch (e: any) {
      setError(e.message ?? 'Could not change password');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Profile settings" sub="Manage your password and display preferences." />
      <div className="grid g2">
        <Card title="Change password">
          <form className="form-grid" onSubmit={changePassword}>
            <label className="field full">
              <span>Current password</span>
              <input className="input" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
            </label>
            <label className="field">
              <span>New password</span>
              <input className="input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
            </label>
            <label className="field">
              <span>Confirm new password</span>
              <input className="input" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
            </label>
            {error && <div className="alert bad full" role="alert">{error}</div>}
            {done && <div className="alert good full">Password updated.</div>}
            <div className="modal-actions full" style={{ justifyContent: 'flex-start' }}>
              <Btn kind="primary" type="submit" busy={busy}>Update password</Btn>
            </div>
          </form>
        </Card>
        <Card title="Appearance">
          <p className="muted" style={{ marginTop: 0 }}>Choose how ADRS HRMS looks on this device.</p>
          <div className="row gap">
            <Btn kind={theme === 'light' ? 'primary' : 'default'} onClick={() => applyTheme('light')}>Light</Btn>
            <Btn kind={theme === 'dark' ? 'primary' : 'default'} onClick={() => applyTheme('dark')}>Dark</Btn>
          </div>
        </Card>
      </div>
    </>
  );
}

// ================= Team (TL / manager view) =================
export function Team() {
  const s = useLoad(() => api.get<any[]>('/attendance/team'), []);
  const cal = useLoad(() => api.get<any[]>(`/leave/calendar?month=${monthStr()}`), []);
  const teams = useLoad(() => api.get<any[]>('/teams'), []);
  return (
    <>
      <PageHeader title="My team" sub="Today's presence, upcoming leave and team structure" />
      <div className="grid g-main">
        <Card title="Team today" pad={false}><Async state={s} empty="No direct or indirect reports.">{(rows) => <Table cols={[{ key: 'name', label: 'Name', render: (r: any) => <b>{r.name}</b> }, { key: 'empCode', label: 'ID' }, { key: 'status', label: 'Today', render: (r: any) => <Badge v={r.status} /> }, { key: 'firstIn', label: 'In', render: (r: any) => fmtTime(r.firstIn) }, { key: 'workMode', label: 'Mode', render: (r: any) => title(r.workMode) }]} rows={rows} />}</Async></Card>
        <div className="grid">
          <Card title="Leave this month"><Async state={cal} empty="No leave planned.">{(rows) => <ul className="list">{rows.map((l) => <li key={l.id}><span>{l.name}<br /><small className="muted">{fmtDate(l.fromDate)} → {fmtDate(l.toDate)}</small></span><Badge v={l.status} /></li>)}</ul>}</Async></Card>
          <Card title="Teams"><Async state={teams} empty="Not part of a team yet.">{(rows) => rows.map((t) => <div key={t.id} style={{ marginBottom: 8 }}><b>{t.name}</b> <span className="muted">Lead: {t.lead?.name ?? '—'}</span><div className="muted">{t.members.map((m: any) => m.employee.name).join(', ')}</div></div>)}</Async></Card>
        </div>
      </div>
    </>
  );
}

void Confirm; void Stat;
