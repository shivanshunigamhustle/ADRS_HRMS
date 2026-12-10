import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, Btn, Card, FormModal, PageHeader, Stat, Table, fmtDate, title, useAction, useLoad } from '../ui';

export function ShiftsAdmin() {
  const { user } = useAuth();
  const shifts = useLoad(() => api.get<any[]>('/shifts'), []);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const ot = useLoad(() => api.get<any[]>(`/shifts/overtime/${month}`), [month]);
  const [add, setAdd] = useState(false);
  const [assign, setAssign] = useState<any>(null);
  const { run } = useAction();
  const can = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(user!.role);

  return (
    <>
      <PageHeader title="Shifts & Overtime" sub="Define shifts, assign employees and view overtime report" actions={can && <Btn kind="primary" onClick={() => setAdd(true)}>Add shift</Btn>} />
      <div className="grid g-main">
        <Card title="Shifts" pad={false}>
          <Async state={shifts} empty="No shifts defined yet.">{(rows) => (
            <Table cols={[
              { key: 'name', label: 'Shift', render: (r: any) => <b>{r.name}</b> },
              { key: 'startTime', label: 'Start' },
              { key: 'endTime', label: 'End' },
              { key: 'durationHrs', label: 'Duration (h)' },
              { key: 'overtimeAfterHrs', label: 'OT after (h)' },
              { key: 'otMultiplier', label: 'OT rate', render: (r: any) => `${r.otMultiplier}x` },
              { key: 'active', label: 'Status', render: (r: any) => <Badge v={r.active ? 'ACTIVE' : 'INACTIVE'} /> },
              { key: 'x', label: '', render: (r: any) => can && (
                <div className="row gap">
                  <Btn className="sm" onClick={() => setAssign(r)}>Assign employees</Btn>
                  <Btn className="sm" kind="danger" onClick={() => run(async () => { await api.del(`/shifts/${r.id}`); shifts.reload(); }, 'Deleted')}>Delete</Btn>
                </div>
              )},
            ]} rows={rows} />
          )}</Async>
        </Card>

        <Card title="Overtime report" actions={<input className="input inline" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />} pad={false}>
          <Async state={ot} empty="No overtime this month.">{(rows) => (
            <>
              <div className="grid g4" style={{ padding: 14 }}>
                <Stat label="Employees with OT" value={rows.length} tone={rows.length > 0 ? 'warn' : undefined} />
                <Stat label="Total OT hours" value={rows.reduce((a: number, r: any) => a + r.otHours, 0).toFixed(1)} />
              </div>
              <Table cols={[
                { key: 'empId', label: 'Employee', render: (r: any) => emps.data?.find((e) => e.id === r.empId)?.name ?? r.empId },
                { key: 'shiftName', label: 'Shift' },
                { key: 'days', label: 'Days worked' },
                { key: 'totalHours', label: 'Total hours' },
                { key: 'normalHours', label: 'Normal hours' },
                { key: 'otHours', label: 'OT hours', render: (r: any) => <b style={{ color: 'var(--warn)' }}>{r.otHours}</b> },
                { key: 'otMultiplier', label: 'Rate', render: (r: any) => `${r.otMultiplier}x` },
              ]} rows={rows} />
            </>
          )}</Async>
        </Card>
      </div>

      {add && <FormModal wide title="Create shift" fields={[
        { name: 'name', label: 'Shift name (e.g. Morning)', required: true },
        { name: 'startTime', label: 'Start time (HH:MM)', required: true, placeholder: '09:00' },
        { name: 'endTime', label: 'End time (HH:MM)', required: true, placeholder: '18:00' },
        { name: 'durationHrs', label: 'Shift duration (hours)', type: 'number' },
        { name: 'overtimeAfterHrs', label: 'Overtime starts after (hours)', type: 'number' },
        { name: 'otMultiplier', label: 'OT pay multiplier (1.5 = 1.5x)', type: 'number', step: '0.1' },
      ]} initial={{ durationHrs: 8, overtimeAfterHrs: 8, otMultiplier: 1.5 }} onSubmit={async (v) => { await api.post('/shifts', v); shifts.reload(); }} onClose={() => setAdd(false)} />}

      {assign && <FormModal title={`Assign employees to ${assign.name} shift`} wide fields={[
        { name: 'empId', label: 'Employee', type: 'select', required: true, options: (emps.data ?? []).map((e: any) => ({ value: e.id, label: `${e.name} (${e.empCode})` })) },
        { name: 'fromDate', label: 'From date', type: 'date', required: true },
        { name: 'toDate', label: 'To date (blank = ongoing)', type: 'date' },
      ]} onSubmit={async (v) => { await api.post('/shifts/assign', { ...v, shiftId: assign.id }); }} onClose={() => setAssign(null)} />}
    </>
  );
}
