import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Async, Badge, Btn, Card, FormModal, Modal, PageHeader, Table, fmtDate, title, useAction, useLoad } from '../ui';

const LETTER_TYPES = ['OFFER', 'APPOINTMENT', 'CONFIRMATION', 'INCREMENT', 'EXPERIENCE', 'RELIEVING'];

export function LetterTemplates() {
  const { user } = useAuth();
  const templates = useLoad(() => api.get<any[]>('/letter-templates'), []);
  const [edit, setEdit] = useState<any>(null);
  const can = ['SUPER_ADMIN', 'HR_HEAD'].includes(user!.role);

  return (
    <>
      <PageHeader title="Letter templates" sub="Offer, Appointment, Confirmation, Increment, Experience and Relieving letter templates" />
      <Card pad={false}>
        <Async state={templates}>{(rows) => (
          <Table cols={[
            { key: 'type', label: 'Letter type', render: (r: any) => <b>{title(r.type)}</b> },
            { key: 'subject', label: 'Subject template' },
            { key: 'x', label: '', render: (r: any) => can && <Btn className="sm" onClick={() => setEdit(r)}>Edit template</Btn> },
          ]} rows={rows} rowKey="type" />
        )}</Async>
      </Card>
      <div className="alert info mt">
        <b>Available placeholders:</b> {'{{name}} {{empCode}} {{position}} {{department}} {{company}} {{joiningDate}} {{exitDate}} {{ctc}} {{location}} {{hrName}} {{confirmationDate}} {{effectiveDate}} {{date}}'}
      </div>

      {edit && (
        <Modal title={`Edit template — ${title(edit.type)}`} onClose={() => setEdit(null)} wide>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target as HTMLFormElement);
            await api.put(`/letter-templates/${edit.type}`, { subject: fd.get('subject'), body: fd.get('body') });
            templates.reload(); setEdit(null);
          }} className="form-grid">
            <label className="field full"><span>Subject *</span><input name="subject" className="input" required defaultValue={edit.subject} /></label>
            <label className="field full"><span>Body (HTML with {'{{placeholders}}'})</span><textarea name="body" className="input" rows={14} required defaultValue={edit.body} style={{ fontFamily: 'monospace', fontSize: 12 }} /></label>
            <div className="modal-actions full"><Btn kind="primary" type="submit">Save template</Btn></div>
          </form>
        </Modal>
      )}
    </>
  );
}

export function IssueLetter() {
  const emps = useLoad(() => api.get<any[]>('/directory'), []);
  const [empId, setEmpId] = useState('');
  const [type, setType] = useState('OFFER');
  const [vars, setVars] = useState<Record<string, string>>({});
  const { run, busy } = useAction();

  const varFields: Record<string, string[]> = {
    OFFER: ['ctc', 'joiningDate'], APPOINTMENT: ['joiningDate'], CONFIRMATION: ['confirmationDate'],
    INCREMENT: ['ctc', 'effectiveDate'], EXPERIENCE: ['exitDate'], RELIEVING: ['exitDate'],
  };

  return (
    <>
      <PageHeader title="Issue letters" sub="Generate and download offer, appointment, increment and other letters as PDF" />
      <Card title="Generate letter">
        <div className="form-grid">
          <label className="field"><span>Employee *</span>
            <select className="input" value={empId} onChange={(e) => setEmpId(e.target.value)} required>
              <option value="">Select employee…</option>
              {(emps.data ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.empCode})</option>)}
            </select>
          </label>
          <label className="field"><span>Letter type *</span>
            <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
              {LETTER_TYPES.map((t) => <option key={t} value={t}>{title(t)}</option>)}
            </select>
          </label>
          {(varFields[type] ?? []).map((field) => (
            <label key={field} className="field"><span>{title(field.replace(/([A-Z])/g, ' $1'))} *</span>
              <input className="input" type={field.includes('Date') ? 'date' : 'text'} value={vars[field] ?? ''} onChange={(e) => setVars({ ...vars, [field]: e.target.value })} />
            </label>
          ))}
          <div className="full">
            <Btn kind="primary" busy={busy} disabled={!empId} onClick={() => run(async () => {
              await api.download(`/letters/issue/${empId}`, `${type}-${empId}-${new Date().toISOString().slice(0, 10)}.pdf`);
            }, 'Letter generated and downloaded')}>
              ⬇ Generate & Download PDF
            </Btn>
            <p className="muted mt" style={{ fontSize: 12 }}>The letter is auto-saved in the employee's record after download.</p>
          </div>
        </div>
      </Card>
      <Card title="Issued letters history" className="mt" pad={false}>
        <Async state={useLoad(() => empId ? api.get<any[]>(`/letters/${empId}`) : Promise.resolve([]), [empId])} empty="Select an employee to see their letters.">
          {(rows) => <Table cols={[{ key: 'type', label: 'Type', render: (r: any) => <Badge v="INFO" text={title(r.type)} /> }, { key: 'subject', label: 'Subject' }, { key: 'issuedOn', label: 'Issued on', render: (r: any) => fmtDate(r.issuedOn) }, { key: 'issuedByName', label: 'Issued by' }]} rows={rows} rowKey="id" />}
        </Async>
      </Card>
    </>
  );
}

export function MyLetters() {
  const my = useLoad(() => api.get<any[]>('/me/letters'), []);
  return (
    <>
      <PageHeader title="My letters" sub="Offer, appointment, confirmation and other letters issued to you" />
      <Card pad={false}>
        <Async state={my} empty="No letters issued yet.">{(rows) => (
          <Table cols={[
            { key: 'type', label: 'Type', render: (r: any) => <Badge v="INFO" text={title(r.type)} /> },
            { key: 'subject', label: 'Subject' },
            { key: 'issuedOn', label: 'Issued on', render: (r: any) => fmtDate(r.issuedOn) },
            { key: 'issuedByName', label: 'Issued by' },
          ]} rows={rows} rowKey="id" />
        )}</Async>
      </Card>
    </>
  );
}
