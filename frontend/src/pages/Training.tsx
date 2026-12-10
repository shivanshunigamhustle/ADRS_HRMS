import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, Btn, Card, FormModal, Modal, PageHeader, Table, fmtDate, title, useAction, useLoad } from '../ui';

export function TrainingAdmin() {
  const { user } = useAuth();
  const courses = useLoad(() => api.get<any[]>('/training/courses'), []);
  const enrollments = useLoad(() => api.get<any[]>('/training/enrollments'), []);
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const [add, setAdd] = useState(false);
  const [enroll, setEnroll] = useState<any>(null);
  const { run } = useAction();
  const can = ['SUPER_ADMIN', 'HR_HEAD', 'HR_EXEC'].includes(user!.role);

  return (
    <>
      <PageHeader title="Training & L&D" sub="Courses, enrollments and completion tracking" actions={can && <Btn kind="primary" onClick={() => setAdd(true)}>Add course</Btn>} />
      <div className="grid g-main">
        <Card title="Courses" pad={false}>
          <Async state={courses} empty="No courses yet.">{(rows) => (
            <Table cols={[
              { key: 'title', label: 'Course', render: (r: any) => <b>{r.title}</b> },
              { key: 'category', label: 'Category' },
              { key: 'mode', label: 'Mode' },
              { key: 'durationHrs', label: 'Duration (h)' },
              { key: 'mandatory', label: 'Type', render: (r: any) => <Badge v={r.mandatory ? 'URGENT' : 'INFO'} text={r.mandatory ? 'Mandatory' : 'Optional'} /> },
              { key: 'x', label: '', render: (r: any) => can && (
                <div className="row gap">
                  <Btn className="sm" kind="primary" onClick={() => setEnroll(r)}>Enroll employee</Btn>
                  <Btn className="sm" kind="danger" onClick={() => run(async () => { await api.del(`/training/courses/${r.id}`); courses.reload(); enrollments.reload(); }, 'Deleted')}>Delete</Btn>
                </div>
              )},
            ]} rows={rows} search />
          )}</Async>
        </Card>
        <Card title="All enrollments" pad={false}>
          <Async state={enrollments} empty="No enrollments.">{(rows) => (
            <Table search cols={[
              { key: 'course', label: 'Course', render: (r: any) => r.course?.title },
              { key: 'empId', label: 'Employee', render: (r: any) => emps.data?.find((e) => e.id === r.empId)?.name ?? r.empId },
              { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status === 'COMPLETED' ? 'ACTIVE' : r.status === 'DROPPED' ? 'BLOCKED' : 'PENDING'} text={title(r.status)} /> },
              { key: 'enrolledOn', label: 'Enrolled', render: (r: any) => fmtDate(r.enrolledOn) },
              { key: 'completedOn', label: 'Completed', render: (r: any) => fmtDate(r.completedOn) },
              { key: 'score', label: 'Score', render: (r: any) => r.score ?? '—' },
              { key: 'x', label: '', render: (r: any) => can && r.status !== 'COMPLETED' && (
                <Btn className="sm" kind="primary" onClick={() => run(async () => { await api.patch(`/training/enrollments/${r.id}`, { status: 'COMPLETED' }); enrollments.reload(); }, 'Marked complete')}>Mark done</Btn>
              )},
            ]} rows={rows} />
          )}</Async>
        </Card>
      </div>

      {add && <FormModal wide title="Add training course" fields={[
        { name: 'title', label: 'Title', required: true },
        { name: 'description', label: 'Description', type: 'textarea' },
        { name: 'category', label: 'Category', type: 'select', options: ['Technical', 'Soft Skills', 'Compliance', 'Induction', 'Other'].map((x) => ({ value: x, label: x })) },
        { name: 'mode', label: 'Mode', type: 'select', options: ['Online', 'Classroom', 'On-the-job', 'External'].map((x) => ({ value: x, label: x })) },
        { name: 'durationHrs', label: 'Duration (hours)', type: 'number' },
        { name: 'mandatory', label: 'Mandatory for all employees', type: 'checkbox' },
      ]} onSubmit={async (v) => { await api.post('/training/courses', v); courses.reload(); }} onClose={() => setAdd(false)} />}

      {enroll && <FormModal title={`Enroll employee — ${enroll.title}`} fields={[
        { name: 'empId', label: 'Employee', type: 'select', required: true, options: (emps.data ?? []).map((e: any) => ({ value: e.id, label: `${e.name} (${e.empCode})` })) },
      ]} onSubmit={async (v) => { await api.post('/training/enroll', { empId: v.empId, courseId: enroll.id }); enrollments.reload(); }} onClose={() => setEnroll(null)} />}
    </>
  );
}

export function MyTraining() {
  const courses = useLoad(() => api.get<any[]>('/training/courses'), []);
  const my = useLoad(() => api.get<any[]>('/me/training'), []);
  const { run } = useAction();

  const enrolledIds = new Set((my.data ?? []).map((e: any) => e.courseId));

  return (
    <>
      <PageHeader title="My training" sub="Courses enrolled, in progress and completed" />
      <div className="grid g-main">
        <Card title="My enrollments" pad={false}>
          <Async state={my} empty="No enrollments yet.">{(rows) => (
            <Table cols={[
              { key: 'course', label: 'Course', render: (r: any) => <b>{r.course?.title}</b> },
              { key: 'category', label: 'Category', render: (r: any) => r.course?.category },
              { key: 'mode', label: 'Mode', render: (r: any) => r.course?.mode },
              { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status === 'COMPLETED' ? 'ACTIVE' : r.status === 'IN_PROGRESS' ? 'PENDING' : 'INFO'} text={title(r.status)} /> },
              { key: 'enrolledOn', label: 'Enrolled', render: (r: any) => fmtDate(r.enrolledOn) },
              { key: 'completedOn', label: 'Completed', render: (r: any) => fmtDate(r.completedOn) },
              { key: 'x', label: '', render: (r: any) => r.status !== 'COMPLETED' && (
                <div className="row gap">
                  {r.status === 'ENROLLED' && <Btn className="sm" onClick={() => run(async () => { await api.patch(`/me/training/enrollments/${r.id}`, { status: 'IN_PROGRESS' }); my.reload(); }, 'Started')}>Start</Btn>}
                  {r.status === 'IN_PROGRESS' && <Btn className="sm" kind="primary" onClick={() => run(async () => { await api.patch(`/me/training/enrollments/${r.id}`, { status: 'COMPLETED' }); my.reload(); }, 'Completed!')}>Mark complete</Btn>}
                </div>
              )},
            ]} rows={rows} />
          )}</Async>
        </Card>
        <Card title="Available courses" pad={false}>
          <Async state={courses} empty="No courses available.">{(rows) => (
            <Table cols={[
              { key: 'title', label: 'Course', render: (r: any) => <b>{r.title}</b> },
              { key: 'category', label: 'Category' },
              { key: 'mode', label: 'Mode' },
              { key: 'durationHrs', label: 'Hours' },
              { key: 'mandatory', label: '', render: (r: any) => r.mandatory ? <Badge v="URGENT" text="Mandatory" /> : null },
              { key: 'x', label: '', render: (r: any) => !enrolledIds.has(r.id) && (
                <Btn className="sm" kind="primary" onClick={() => run(async () => { await api.post(`/me/training/enroll/${r.id}`); my.reload(); }, `Enrolled in ${r.title}`)}>Enroll</Btn>
              )},
            ]} rows={rows} />
          )}</Async>
        </Card>
      </div>
    </>
  );
}
