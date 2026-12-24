import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, Btn, Card, Empty, FormModal, KV, Modal, PageHeader, Stat, Table, Tabs, fmtDate, title, todayStr, useAction, useLoad } from '../ui';

const opts = (rows: any[] | null | undefined, label: (r: any) => string = (r) => r.name) => (rows ?? []).map((r) => ({ value: r.id, label: label(r) }));
const COLS = ['ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW', 'COMPLETED'];
const KIND_TONE: Record<string, string> = { BUG: 'BLOCKED', STORY: 'INFO', EPIC: 'ESCALATED', TASK: 'NEUTRAL' };

// ================= Projects =================
export function Projects() {
  const { user } = useAuth();
  const s = useLoad(() => api.get<any[]>('/projects'), []);
  const clients = useLoad(() => api.get<any[]>('/clients').catch(() => []), []);
  const dir = useLoad(() => api.get<any[]>('/directory'), []);
  const [add, setAdd] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const canCreate = user!.isApprover || ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(user!.role);
  return (
    <>
      <PageHeader title="Projects & sprints" sub="Delivery projects, teams, sprints and story points" actions={canCreate && <Btn kind="primary" onClick={() => setAdd(true)}>New project</Btn>} />
      <Async state={s} empty="No projects yet. Create the first one.">{(rows) => (
        <div className="grid g3 project-grid">{rows.map((p) => (
          <Card className="project-card" key={p.id} title={<span>{p.name} <span className="muted" style={{ fontWeight: 400 }}>{p.code}</span></span>} actions={<Badge v={p.status} />}>
            <div className="muted" style={{ marginBottom: 8 }}>{title(p.type)}{p.client ? ` · ${p.client}` : ''}{p.manager ? ` · PM: ${p.manager}` : ''}</div>
            <div className="row between"><span>{p.taskDone}/{p.taskTotal} items done</span><span className="muted">{p.memberCount} people</span></div>
            {p.memberNames?.length > 0 && <div className="muted" style={{ marginTop: 5 }}>Team: {p.memberNames.join(', ')}</div>}
            <div className="progress" style={{ margin: '8px 0' }}><i style={{ width: `${p.taskTotal ? (p.taskDone / p.taskTotal) * 100 : 0}%` }} /></div>
            <div className="row between"><span className="muted">{p.activeSprint ? `Sprint: ${p.activeSprint}` : 'No active sprint'}</span><Btn className="sm" onClick={() => setOpen(p.id)}>Open</Btn></div>
          </Card>
        ))}</div>
      )}</Async>
      {add && <FormModal wide title="New project" fields={[
        { name: 'name', label: 'Project name', required: true }, { name: 'code', label: 'Code (optional, e.g. ECOM)' },
        { name: 'type', label: 'Type', type: 'select', required: true, options: [{ value: 'CLIENT', label: 'Client project' }, { value: 'PRODUCT', label: 'Own product' }, { value: 'INTERNAL', label: 'Internal' }] },
        { name: 'clientId', label: 'Client (for client projects)', type: 'select', options: opts(clients.data) },
        { name: 'managerId', label: 'Project / delivery manager', type: 'select', options: opts(dir.data, (e) => `${e.name} (${e.empCode})`) },
        { name: 'status', label: 'Status', type: 'select', options: ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED'].map((x) => ({ value: x, label: title(x) })) },
        { name: 'startDate', label: 'Start', type: 'date' }, { name: 'endDate', label: 'End', type: 'date' },
        { name: 'techStack', label: 'Tech stack', placeholder: 'React, Node.js, PostgreSQL, AWS' }, { name: 'description', label: 'Description', type: 'textarea' }]}
        initial={{ type: 'CLIENT', status: 'ACTIVE', startDate: todayStr() }}
        onSubmit={async (v) => { await api.post('/projects', { ...v, type: v.type || 'CLIENT', status: v.status || 'ACTIVE' }); s.reload(); }} onClose={() => setAdd(false)} />}
      {open && <ProjectDetail id={open} onClose={() => { setOpen(null); s.reload(); }} />}
    </>
  );
}

function ProjectDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useLoad(() => api.get(`/projects/${id}`), [id]);
  const dir = useLoad(() => api.get<any[]>('/directory'), []);
  const [tab, setTab] = useState('board');
  const [form, setForm] = useState<string | null>(null);
  const { run } = useAction();
  return (
    <Modal title="Project" onClose={onClose} wide>
      <Async state={s}>{(p: any) => {
        const active = p.sprints.find((x: any) => x.status === 'ACTIVE');
        const sprintTasks = active ? p.tasks.filter((t: any) => t.sprintId === active.id) : [];
        const planSprints = p.sprints.filter((x: any) => x.status !== 'CLOSED');
        return (
          <>
            <div className="row between wrap gap"><div><h3>{p.name} <span className="muted">{p.code}</span></h3><div className="muted">{title(p.type)}{p.client ? ` · ${p.client}` : ''} · PM {p.manager ?? '—'}</div></div><Badge v={p.status} /></div>
            <div className="grid g4 mt">
              <Stat label="Work items" value={`${p.stats.done}/${p.stats.tasks}`} /><Stat label="Story points" value={`${p.stats.donePoints}/${p.stats.points}`} /><Stat label="Open bugs" value={p.stats.bugs} tone={p.stats.bugs ? 'warn' : undefined} /><Stat label="Team" value={p.members.length} />
            </div>
            <div className="mt"><Tabs tabs={[{ key: 'board', label: active ? `Sprint board — ${active.name}` : 'Sprint board' }, { key: 'backlog', label: `Backlog (${p.backlog.length})` }, { key: 'sprints', label: 'Sprints' }, { key: 'team', label: 'Team' }, { key: 'about', label: 'Details' }]} value={tab} onChange={setTab} /></div>
            {p.canWrite && <div className="row gap mb">
              <Btn kind="primary" onClick={() => setForm('item')}>Add work item</Btn>
              {tab === 'sprints' && <Btn onClick={() => setForm('sprint')}>New sprint</Btn>}{tab === 'team' && <Btn onClick={() => setForm('member')}>Add member</Btn>}</div>}
            {tab === 'board' && (active ? <>
              <p className="muted">{active.goal ? `Goal: ${active.goal} · ` : ''}{fmtDate(active.startDate)} → {fmtDate(active.endDate)} · {active.donePoints}/{active.points} points done</p>
              <div className="board">{COLS.map((c) => <div key={c} className="col"><h4>{title(c)} · {sprintTasks.filter((t: any) => t.status === c).length}</h4>
                {sprintTasks.filter((t: any) => t.status === c).map((t: any) => <div key={t.id} className="tcard" style={{ cursor: 'default' }}><b>{t.title}</b><div className="row between" style={{ marginTop: 6 }}><Badge v={KIND_TONE[t.kind]} text={title(t.kind)} /><span className="muted">{t.storyPoints ?? 0} pts</span></div><div className="muted" style={{ marginTop: 4 }}>{t.assignee?.name ?? 'Unassigned'}</div></div>)}</div>)}</div>
            </> : <Empty>No active sprint. Create one under Sprints and start it, then pull items in from the backlog.</Empty>)}
            {tab === 'backlog' && (p.backlog.length ? <Table cols={[{ key: 'title', label: 'Item', render: (t: any) => <b>{t.title}</b> }, { key: 'kind', label: 'Type', render: (t: any) => <Badge v={KIND_TONE[t.kind]} text={title(t.kind)} /> }, { key: 'storyPoints', label: 'Pts', render: (t: any) => t.storyPoints ?? '—' }, { key: 'assignee', label: 'Assignee', render: (t: any) => t.assignee?.name }, { key: 'status', label: 'Status', render: (t: any) => <Badge v={t.status} /> },
              { key: 'x', label: 'Add to sprint', render: (t: any) => p.canWrite && planSprints.length ? <select className="input inline" value="" onChange={(e) => e.target.value && run(async () => { await api.patch(`/tasks/${t.id}/planning`, { sprintId: e.target.value }); s.reload(); }, 'Moved to sprint')}><option value="">Select…</option>{planSprints.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : null }]} rows={p.backlog} /> : <Empty>Backlog is empty.</Empty>)}
            {tab === 'sprints' && (p.sprints.length ? <Table cols={[{ key: 'name', label: 'Sprint', render: (x: any) => <b>{x.name}</b> }, { key: 'd', label: 'Dates', render: (x: any) => `${fmtDate(x.startDate)} → ${fmtDate(x.endDate)}` }, { key: 'status', label: 'Status', render: (x: any) => <Badge v={x.status === 'ACTIVE' ? 'IN_PROGRESS' : x.status} text={title(x.status)} /> }, { key: 'points', label: 'Points', render: (x: any) => `${x.donePoints}/${x.points}` }, { key: 'tasks', label: 'Items' },
              { key: 'a', label: '', render: (x: any) => p.canWrite ? <div className="row gap">{x.status === 'PLANNED' && <Btn className="sm" kind="primary" onClick={() => run(async () => { await api.patch(`/sprints/${x.id}`, { status: 'ACTIVE' }); s.reload(); }, 'Sprint started')}>Start</Btn>}{x.status === 'ACTIVE' && <Btn className="sm" onClick={() => run(async () => { const r = await api.patch(`/sprints/${x.id}`, { status: 'CLOSED' }); s.reload(); return r; }, 'Sprint closed — unfinished items returned to backlog')}>Close</Btn>}</div> : null }]} rows={p.sprints} /> : <Empty>No sprints yet.</Empty>)}
            {tab === 'team' && <Table cols={[{ key: 'name', label: 'Name', render: (m: any) => <b>{m.name}</b> }, { key: 'empCode', label: 'ID' }, { key: 'role', label: 'Role' }, { key: 'allocPct', label: 'Allocation %' }, { key: 'skills', label: 'Skills' }, { key: 'x', label: '', render: (m: any) => p.canWrite ? <Btn className="sm" onClick={() => run(async () => { await api.del(`/projects/${id}/members/${m.empId}`); s.reload(); })}>Remove</Btn> : null }]} rows={p.members} />}
            {tab === 'about' && <><KV rows={[['Tech stack', p.techStack], ['Start', fmtDate(p.startDate)], ['End', fmtDate(p.endDate)], ['Type', title(p.type)]]} />{p.description && <p className="mt">{p.description}</p>}</>}
            {form === 'item' && <FormModal wide title="Add work item" fields={[{ name: 'title', label: 'Title', required: true }, { name: 'kind', label: 'Type', type: 'select', options: ['TASK', 'STORY', 'BUG', 'EPIC'].map((x) => ({ value: x, label: title(x) })) }, { name: 'assigneeId', label: 'Assign to', type: 'select', required: true, options: p.members.map((m: any) => ({ value: m.empId, label: m.name })) }, { name: 'storyPoints', label: 'Story points', type: 'number' }, { name: 'priority', label: 'Priority', type: 'select', options: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((x) => ({ value: x, label: title(x) })) }, { name: 'sprintId', label: 'Sprint (optional)', type: 'select', options: planSprints.map((x: any) => ({ value: x.id, label: x.name })) }, { name: 'dueDate', label: 'Due', type: 'date' }, { name: 'description', label: 'Description', type: 'textarea' }]} initial={{ kind: 'STORY', priority: 'MEDIUM' }} onSubmit={async (v) => { await api.post('/tasks', { ...v, kind: v.kind || 'TASK', priority: v.priority || 'MEDIUM', projectId: id }); s.reload(); }} onClose={() => setForm(null)} />}
            {form === 'sprint' && <FormModal title="New sprint" fields={[{ name: 'name', label: 'Name', required: true, placeholder: 'Sprint 1' }, { name: 'goal', label: 'Goal' }, { name: 'startDate', label: 'Start', type: 'date', required: true }, { name: 'endDate', label: 'End', type: 'date', required: true }]} initial={{ name: `Sprint ${p.sprints.length + 1}`, startDate: todayStr() }} onSubmit={async (v) => { await api.post(`/projects/${id}/sprints`, v); s.reload(); }} onClose={() => setForm(null)} />}
            {form === 'member' && <FormModal title="Add team member" fields={[{ name: 'empId', label: 'Employee', type: 'select', required: true, options: opts(dir.data, (e) => `${e.name} — ${e.designation ?? ''} (${e.empCode})`) }, { name: 'role', label: 'Role on project', placeholder: 'Backend Developer' }, { name: 'allocPct', label: 'Allocation %', type: 'number' }]} initial={{ allocPct: 100 }} onSubmit={async (v) => { await api.post(`/projects/${id}/members`, v); s.reload(); }} onClose={() => setForm(null)} />}
          </>
        );
      }}</Async>
    </Modal>
  );
}

// ================= Skills & certifications =================
export function Skills() {
  const { user } = useAuth();
  const [tab, setTab] = useState('skills');
  const hr = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'RECRUITER', 'ADMIN_VIEWER'].includes(user!.role);
  return (
    <>
      <PageHeader title="Skills & certifications" sub="Keep your skills current — HR uses them to staff projects" />
      <Tabs tabs={[{ key: 'skills', label: 'My skills' }, { key: 'certs', label: 'Certifications' }, ...(hr ? [{ key: 'find', label: 'Find people (HR)' }] : [])]} value={tab} onChange={setTab} />
      {tab === 'skills' && <MySkills />}{tab === 'certs' && <Certs />}{tab === 'find' && <FindPeople />}
    </>
  );
}
function MySkills() {
  const mine = useLoad(() => api.get<any[]>('/skills/mine'), []);
  const master = useLoad(() => api.get<any[]>('/skills'), []);
  const [edit, setEdit] = useState<any[] | null>(null);
  const [pick, setPick] = useState('');
  const [custom, setCustom] = useState('');
  const { run, busy } = useAction();
  const list = edit ?? mine.data ?? [];
  const add = (skillId: string, name: string, category: string) => setEdit([...(edit ?? mine.data ?? []).filter((x) => x.skillId !== skillId), { skillId, name, category, level: 3, years: 1 }]);
  return (
    <Card title={`${list.length} skills`} actions={edit ? <><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn kind="primary" busy={busy} onClick={() => run(async () => { await api.put('/skills/mine', { skills: edit.map((x) => ({ skillId: x.skillId, level: x.level, years: x.years })) }); setEdit(null); mine.reload(); }, 'Skills saved')}>Save</Btn></> : <Btn onClick={() => setEdit(mine.data ?? [])}>Edit skills</Btn>}>
      {edit && <div className="row gap wrap mb">
        <select className="input inline" value={pick} onChange={(e) => { const sk = master.data?.find((m) => m.id === e.target.value); if (sk) add(sk.id, sk.name, sk.category); setPick(''); }}><option value="">Add from list…</option>{master.data?.map((m) => <option key={m.id} value={m.id}>{m.category} · {m.name}</option>)}</select>
        <input className="input inline" placeholder="Or type a new skill" value={custom} onChange={(e) => setCustom(e.target.value)} />
        <Btn disabled={!custom.trim()} onClick={() => run(async () => { const sk = await api.post('/skills', { name: custom }); add(sk.id, sk.name, sk.category); setCustom(''); master.reload(); })}>Add</Btn></div>}
      {!list.length ? <Empty>No skills yet. Click “Edit skills” to add yours.</Empty> : <Table rowKey="skillId" cols={[{ key: 'name', label: 'Skill', render: (r: any) => <b>{r.name}</b> }, { key: 'category', label: 'Category' },
        { key: 'level', label: 'Level (1–5)', render: (r: any) => edit ? <input className="input inline" type="number" min={1} max={5} style={{ width: 70 }} value={r.level} onChange={(e) => setEdit(edit.map((x) => x.skillId === r.skillId ? { ...x, level: Number(e.target.value) } : x))} /> : <span>{'●'.repeat(r.level)}{'○'.repeat(5 - r.level)}</span> },
        { key: 'years', label: 'Years', render: (r: any) => edit ? <input className="input inline" type="number" min={0} step="0.5" style={{ width: 80 }} value={r.years} onChange={(e) => setEdit(edit.map((x) => x.skillId === r.skillId ? { ...x, years: Number(e.target.value) } : x))} /> : r.years },
        { key: 'x', label: '', render: (r: any) => edit ? <Btn className="sm" onClick={() => setEdit(edit.filter((x) => x.skillId !== r.skillId))}>Remove</Btn> : null }]} rows={list} />}
    </Card>
  );
}
function Certs() {
  const { user } = useAuth();
  const [scope, setScope] = useState('mine');
  const s = useLoad(() => api.get<any[]>(`/certifications?scope=${scope}`), [scope]);
  const [add, setAdd] = useState(false);
  const { run } = useAction();
  const hr = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'ADMIN_VIEWER'].includes(user!.role);
  return (
    <>
      <div className="row between wrap mb">{hr ? <Tabs tabs={[{ key: 'mine', label: 'Mine' }, { key: 'all', label: 'Everyone' }]} value={scope} onChange={setScope} /> : <span />}<Btn kind="primary" onClick={() => setAdd(true)}>Add certification</Btn></div>
      <Card pad={false}><Async state={s} empty="No certifications recorded.">{(rows) => <Table cols={[...(scope === 'all' ? [{ key: 'employee', label: 'Employee' }] : []), { key: 'name', label: 'Certification', render: (c: any) => <b>{c.name}</b> }, { key: 'issuer', label: 'Issuer' }, { key: 'expiry', label: 'Expires', render: (c: any) => <span>{c.expiry ? fmtDate(c.expiry) : 'No expiry'} {c.expired && <Badge v="BLOCKED" text="Expired" />}{c.expiringSoon && <Badge v="PENDING" text="Expiring soon" />}</span> }, { key: 'verified', label: 'Verified', render: (c: any) => <Badge v={c.verified ? 'VERIFIED' : 'PENDING'} /> },
        { key: 'x', label: '', render: (c: any) => <div className="row gap">{hr && !c.verified && <Btn className="sm" onClick={() => run(async () => { await api.post(`/certifications/${c.id}/verify`); s.reload(); }, 'Verified')}>Verify</Btn>}{(hr || !c.verified) && <Btn className="sm" onClick={() => run(async () => { await api.del(`/certifications/${c.id}`); s.reload(); })}>Delete</Btn>}</div> }]} rows={rows} />}</Async></Card>
      {add && <FormModal title="Add certification" fields={[{ name: 'name', label: 'Certification', required: true, placeholder: 'AWS Solutions Architect – Associate' }, { name: 'issuer', label: 'Issuer' }, { name: 'issuedOn', label: 'Issued on', type: 'date' }, { name: 'expiry', label: 'Expires on', type: 'date' }, { name: 'credentialId', label: 'Credential ID' }]} onSubmit={async (v) => { await api.post('/certifications', v); s.reload(); }} onClose={() => setAdd(false)} />}
    </>
  );
}
function FindPeople() {
  const [q, setQ] = useState('');
  const [min, setMin] = useState(1);
  const s = useLoad(() => api.get<any[]>(`/skills/search?skills=${encodeURIComponent(q)}&minLevel=${min}`), [q, min]);
  return (
    <Card title="Find people by skill" actions={<><input className="input inline" placeholder="e.g. React, AWS (all must match)" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} /><select className="input inline" value={min} onChange={(e) => setMin(Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Level ≥ {n}</option>)}</select></>} pad={false}>
      <Async state={s} empty="Nobody matches all these skills.">{(rows) => <Table cols={[{ key: 'name', label: 'Name', render: (r: any) => <b>{r.name}</b> }, { key: 'designation', label: 'Role' }, { key: 'matched', label: 'Matching skills', render: (r: any) => r.matched.map((m: any) => `${m.skill} (L${m.level}, ${m.years}y)`).join(', ') || '—' }, { key: 'free', label: 'Free capacity', render: (r: any) => <Badge v={r.free >= 50 ? 'APPROVED' : r.free > 0 ? 'PENDING' : 'BLOCKED'} text={`${r.free}%`} /> }]} rows={rows} />}</Async>
    </Card>
  );
}

// ================= Referrals =================
export function Referrals() {
  const { user } = useAuth();
  const [scope, setScope] = useState('mine');
  const s = useLoad(() => api.get<any[]>(`/referrals?scope=${scope}`), [scope]);
  const reqs = useLoad(() => api.get<any[]>('/recruitment/requisitions').catch(() => []), []);
  const [add, setAdd] = useState(false);
  const { run } = useAction();
  const recruiter = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC', 'RECRUITER'].includes(user!.role);
  const head = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);
  return (
    <>
      <PageHeader title="Employee referrals" sub="Refer great engineers; HR tracks them and sets the referral bonus" actions={<Btn kind="primary" onClick={() => setAdd(true)}>Refer someone</Btn>} />
      {recruiter && <Tabs tabs={[{ key: 'mine', label: 'My referrals' }, { key: 'all', label: 'All referrals' }]} value={scope} onChange={setScope} />}
      <Card pad={false}><Async state={s} empty="No referrals yet.">{(rows) => <Table cols={[...(scope === 'all' ? [{ key: 'referrer', label: 'Referred by' }] : []), { key: 'candidateName', label: 'Candidate', render: (r: any) => <b>{r.candidateName}</b> }, { key: 'email', label: 'Email' }, { key: 'status', label: 'Status', render: (r: any) => scope === 'all' && recruiter ? <select className="input inline" value={r.status} onChange={(e) => run(async () => { await api.patch(`/referrals/${r.id}`, { status: e.target.value }); s.reload(); })}>{['SUBMITTED', 'SCREENING', 'INTERVIEW', 'HIRED', 'REJECTED'].map((x) => <option key={x}>{x}</option>)}</select> : <Badge v={r.status} /> },
        { key: 'bonus', label: 'Bonus', render: (r: any) => scope === 'all' && head ? <input className="input inline" type="number" style={{ width: 100 }} defaultValue={r.bonus} onBlur={(e) => Number(e.target.value) !== r.bonus && run(async () => { await api.patch(`/referrals/${r.id}`, { bonus: Number(e.target.value) }); s.reload(); }, 'Bonus saved')} /> : r.bonus ? `₹${r.bonus}` : '—' }]} rows={rows} />}</Async></Card>
      {add && <FormModal title="Refer a candidate" fields={[{ name: 'candidateName', label: 'Candidate name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'phone', label: 'Phone' }, { name: 'requisitionId', label: 'For which opening', type: 'select', options: opts(reqs.data, (r) => r.title) }, { name: 'notes', label: 'Why are they a good fit?', type: 'textarea' }]} onSubmit={async (v) => { await api.post('/referrals', v); s.reload(); }} onClose={() => setAdd(false)} />}
    </>
  );
}
