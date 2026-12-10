import { useState } from 'react';
import { api } from '../api';
import { Badge, Btn, Card, PageHeader, Table, useAction } from '../ui';

export function BulkImport() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<any[]>([]);
  const [results, setResults] = useState<any[] | null>(null);
  const [summary, setSummary] = useState<{ created: number; errors: number } | null>(null);
  const { run, busy } = useAction();

  const parseCSV = (text: string) => {
    const lines = text.trim().split('\n');
    const headers = lines[0].split(',').map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const vals = line.split(',').map((v) => v.trim());
      return Object.fromEntries(headers.map((h, i) => [h, vals[i] ?? '']));
    });
  };

  const handleFile = (f: File | null) => {
    setFile(f); setResults(null); setSummary(null);
    if (!f) { setPreview([]); return; }
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      setPreview(parseCSV(text).slice(0, 5));
    };
    reader.readAsText(f);
  };

  const doImport = () => {
    if (!file) return;
    run(async () => {
      const text = await file.text();
      const rows = parseCSV(text);
      const r = await api.post<any>('/bulk-import/employees', { rows });
      setResults(r.results);
      setSummary({ created: r.created, errors: r.errors });
    }, '');
  };

  return (
    <>
      <PageHeader title="Bulk employee import" sub="Upload a CSV to onboard multiple employees at once" />
      <Card title="Upload CSV file">
        <div className="form-grid">
          <div className="field full">
            <Btn onClick={() => run(() => api.download('/bulk-import/template', 'employee-bulk-import-template.csv'), 'Template downloaded')}>⬇ Download CSV template</Btn>
            <p className="muted mt" style={{ fontSize: 12 }}>Download the template, fill in employee data, then upload below.</p>
          </div>
          <label className="field full"><span>Select CSV file *</span>
            <input className="input" type="file" accept=".csv" onChange={(e) => handleFile(e.target.files?.[0] ?? null)} />
          </label>
          {preview.length > 0 && (
            <div className="full">
              <p className="muted">Preview (first 5 rows):</p>
              <div style={{ overflowX: 'auto', fontSize: 12 }}>
                <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                  <thead><tr>{Object.keys(preview[0]).map((h) => <th key={h} style={{ padding: '4px 8px', background: 'var(--surface-2)', textAlign: 'left', borderBottom: '1px solid var(--line)' }}>{h}</th>)}</tr></thead>
                  <tbody>{preview.map((row, i) => <tr key={i}>{Object.values(row).map((v: any, j) => <td key={j} style={{ padding: '4px 8px', borderBottom: '1px solid var(--line)' }}>{v}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </div>
          )}
          {file && <div className="full"><Btn kind="primary" busy={busy} onClick={doImport}>🚀 Import {file.name}</Btn></div>}
        </div>
      </Card>

      {summary && (
        <div className={`alert ${summary.errors > 0 ? 'warn' : 'info'} mt`}>
          ✅ Created: <b>{summary.created}</b> &nbsp;|&nbsp; ❌ Errors: <b>{summary.errors}</b>
        </div>
      )}

      {results && (
        <Card title="Import results" className="mt" pad={false}>
          <Table cols={[
            { key: 'row', label: 'Row' },
            { key: 'status', label: 'Status', render: (r: any) => <Badge v={r.status === 'ok' ? 'ACTIVE' : 'BLOCKED'} text={r.status === 'ok' ? 'Created' : 'Error'} /> },
            { key: 'empCode', label: 'Emp code', render: (r: any) => r.empCode ?? '—' },
            { key: 'error', label: 'Error', render: (r: any) => r.error ? <span style={{ color: 'var(--bad)', fontSize: 12 }}>{r.error}</span> : '—' },
          ]} rows={results} rowKey="row" />
        </Card>
      )}
    </>
  );
}
