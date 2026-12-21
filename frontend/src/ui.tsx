import { Calendar, Eye, EyeOff, Inbox, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// ---------- formatting ----------
export const inr = (n?: number | null) => (n == null ? '\u2014' : '\u20B9' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
export const fmtDate = (s?: string | Date | null) => {
  if (!s) return '\u2014';
  const d = typeof s === 'string' ? new Date(s.length === 10 ? s + 'T00:00:00' : s) : s;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
export const fmtTime = (s?: string | null) => (s ? new Date(s).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '\u2014');
export const fmtDateTime = (s?: string | null) => (s ? `${fmtDate(s)} ${fmtTime(s)}` : '\u2014');
export const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const monthStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
export const addDaysStr = (s: string, n: number) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const title = (s?: string | null) => (s ?? '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

// ---------- data loading ----------
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const run = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    try { const d = await fn(); if (id === seq.current) { setData(d); setError(''); } }
    catch (e: any) { if (id === seq.current) setError(e.message || 'Failed to load'); }
    finally { if (id === seq.current) setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { data, error, loading, reload: run, setData };
}

// ---------- toast ----------
const ToastCtx = createContext<(msg: string, kind?: 'ok' | 'err') => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const push = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random();
    // Never render an empty toast when an API error has no message.
    setItems((x) => [...x, { id, msg: String(msg || 'Something went wrong'), kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === 'err' ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
/** run an async action with toast feedback */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, okMsg?: string): Promise<T | undefined> => {
    setBusy(true);
    try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
    catch (e: any) { toast(e.message || 'Something went wrong', 'err'); return undefined; }
    finally { setBusy(false); }
  }, [toast]);
  return { run, busy };
}

// ---------- layout atoms ----------
export const PageHeader = ({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) => (
  <div className="page-head">
    <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
    {actions && <div className="row gap">{actions}</div>}
  </div>
);
export const Card = ({ title, actions, children, pad = true, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean; className?: string }) => (
  <section className={`card ${className}`}>
    {(title || actions) && <header className="card-head"><h3>{title}</h3><div className="row gap">{actions}</div></header>}
    <div className={pad ? 'card-body' : ''}>{children}</div>
  </section>
);
export const Stat = ({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: 'warn' | 'bad' | 'good' }) => (
  <div className={`stat ${tone ?? ''}`}><div className="stat-label">{label}</div><div className="stat-value">{value}</div>{hint && <div className="stat-hint">{hint}</div>}</div>
);
const TONES: Record<string, string> = {
  APPROVED: 'good', ACTIVE: 'good', PRESENT: 'good', COMPLETED: 'good', RELEASED: 'good', PAID: 'good', RESOLVED: 'good', DONE: 'good', JOINED: 'good', SETTLED: 'good', CLOSED: 'neutral', ACCEPTED: 'good', VERIFIED: 'good', UP: 'good', AVAILABLE: 'good', SHARED: 'good',
  PENDING: 'warn', SUBMITTED: 'warn', IN_REVIEW: 'warn', PREVIEW: 'warn', PENDING_APPROVAL: 'warn', PENDING_CLIENT: 'warn', OPEN: 'warn', NOT_MARKED: 'bad', ON_HOLD: 'warn', DRAFT: 'neutral', WAITING: 'neutral', IN_PROGRESS: 'info', ASSIGNED: 'info', INTERVIEW: 'info', SCREENING: 'info', OFFER: 'info', ON_LEAVE: 'info', FINANCE_APPROVED: 'info', NOTICE: 'warn', CLEARANCE: 'warn', FNF_PENDING: 'warn', ISSUED: 'info', SHORTLISTING: 'info', ESCALATED: 'warn', OVERRIDDEN: 'warn',
  REJECTED: 'bad', RETURNED: 'bad', BLOCKED: 'bad', CANCELLED: 'neutral', URGENT: 'bad', HIGH: 'warn', EXITED: 'neutral', LWP: 'bad', INACTIVE: 'neutral', HOLIDAY: 'neutral', WEEKLY_OFF: 'neutral',
};
export const Badge = ({ v, text }: { v?: string | null; text?: string }) => <span className={`badge ${TONES[v ?? ''] ?? 'neutral'}`}>{text ?? title(v)}</span>;
export const Empty = ({ children = 'Nothing here yet.' }: { children?: ReactNode }) => <div className="empty"><Inbox size={26} strokeWidth={1.5} /><div>{children}</div></div>;
export const Loading = () => <div className="empty"><span className="spinner" aria-label="Loading" /></div>;
export const ErrorBox = ({ msg, retry }: { msg: string; retry?: () => void }) => (
  <div className="alert bad">{msg} {retry && <button className="link" onClick={retry}>Retry</button>}</div>
);
/** standard loader wrapper */
export function Async<T>({ state, children, empty }: { state: { data: T | null; loading: boolean; error: string; reload: () => void }; children: (d: T) => ReactNode; empty?: ReactNode }) {
  if (state.loading && !state.data) return <Loading />;
  if (state.error) return <ErrorBox msg={state.error} retry={state.reload} />;
  if (!state.data) return null;
  if (Array.isArray(state.data) && !state.data.length && empty !== undefined) return <Empty>{empty}</Empty>;
  return <>{children(state.data)}</>;
}

export const Btn = ({ kind = 'default', busy, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'default' | 'danger' | 'ghost'; busy?: boolean }) => (
  <button {...p} className={`btn ${kind} ${p.className ?? ''}`} disabled={p.disabled || busy}>{busy ? '...' : p.children}</button>
);

export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: ReactNode }[]; value: string; onChange: (k: string) => void }) {
  return <div className="tabs" role="tablist">{tabs.map((t) => <button key={t.key} role="tab" aria-selected={value === t.key} className={value === t.key ? 'on' : ''} onClick={() => onChange(t.key)}>{t.label}</button>)}</div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// ---------- table ----------
export interface Col<T> { key: string; label: string; render?: (r: T) => ReactNode; align?: 'right'; width?: string }
export function Table<T extends Record<string, any>>({ cols, rows, onRow, empty = 'No records.', rowKey = 'id', search }: { cols: Col<T>[]; rows: T[]; onRow?: (r: T) => void; empty?: ReactNode; rowKey?: string; search?: boolean }) {
  const [q, setQ] = useState('');
  const shown = q ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q.toLowerCase())) : rows;
  return (
    <div>
      {search && <input className="input table-search" placeholder="Search..." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search table" />}
      {!shown.length ? <Empty>{empty}</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr>{cols.map((c) => <th key={c.key} style={{ textAlign: c.align, width: c.width }}>{c.label}</th>)}</tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={r[rowKey] ?? i} className={onRow ? 'click' : ''} onClick={() => onRow?.(r)}>
                  {cols.map((c) => <td key={c.key} style={{ textAlign: c.align }}>{c.render ? c.render(r) : (r[c.key] ?? '\u2014')}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const toDisplayDate = (iso?: string | null) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};
const toIsoDate = (disp: string) => {
  const m = disp.trim().match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  if (!m) return null;
  const dd = Number(m[1]), mm = Number(m[2]), yy = Number(m[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const dt = new Date(Date.UTC(yy, mm - 1, dd));
  if (dt.getUTCFullYear() !== yy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
};

/** Date input displaying and accepting DD/MM/YYYY while keeping YYYY-MM-DD state values. */
export function DateInput({ value, onChange, className = 'input', required, ariaLabel, min, max }: {
  value?: string | null; onChange: (iso: string) => void; className?: string; required?: boolean; ariaLabel?: string; min?: string; max?: string;
}) {
  const [text, setText] = useState(() => toDisplayDate(value));
  const nativeRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setText(toDisplayDate(value)); }, [value]);
  const handleText = (next: string) => {
    setText(next);
    if (!next.trim()) { onChange(''); return; }
    const iso = toIsoDate(next);
    if (iso) onChange(iso);
  };
  return (
    <div className={`date-wrap ${className}`}>
      <input
        type="text"
        inputMode="numeric"
        placeholder="dd/mm/yyyy"
        pattern="\d{2}/\d{2}/\d{4}"
        title="DD/MM/YYYY"
        required={required}
        aria-label={ariaLabel}
        value={text}
        onChange={(e) => handleText(e.target.value)}
        onBlur={() => { if (text.trim() && !toIsoDate(text)) setText(toDisplayDate(value)); }}
      />
      <span className="date-cal-btn" aria-hidden="true">
        <Calendar size={15} />
        <input
          ref={nativeRef}
          type="date"
          className="date-native"
          tabIndex={-1}
          value={value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''}
          min={min}
          max={max}
          onChange={(e) => onChange(e.target.value)}
          onClick={() => nativeRef.current?.showPicker?.()}
        />
      </span>
    </div>
  );
}

// ---------- forms ----------
export interface FieldDef {
  name: string; label: string; type?: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'checkbox' | 'email' | 'password' | 'month' | 'days';
  options?: { value: string; label: string }[]; required?: boolean; placeholder?: string; hint?: string; step?: string; half?: boolean;
}
export function FormModal({ title, fields, initial = {}, submitLabel = 'Save', onSubmit, onClose, wide }: {
  title: string; fields: FieldDef[]; initial?: Record<string, any>; submitLabel?: string; wide?: boolean;
  onSubmit: (v: Record<string, any>) => Promise<unknown>; onClose: () => void;
}) {
  const [v, setV] = useState<Record<string, any>>(() => { const o: Record<string, any> = {}; fields.forEach((f) => (o[f.name] = initial[f.name] ?? (f.type === 'checkbox' ? false : f.type === 'days' ? [1, 2, 3, 4, 5, 6] : ''))); return o; });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const out: Record<string, any> = {};
      for (const f of fields) {
        const x = v[f.name];
        if (f.type === 'number') { if (x !== '' && x !== null) out[f.name] = Number(x); }
        else if (f.type === 'days') out[f.name] = Array.isArray(x) ? x.map(Number) : [];
        else if (x !== '' || f.type === 'checkbox') out[f.name] = x;
      }
      await onSubmit(out);
      onClose();
    } catch (ex: any) { setErr(ex.message || 'Failed'); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} wide={wide}>
      <form onSubmit={submit} className="form-grid">
        {fields.map((f) => (
          <label key={f.name} className={`field ${f.type === 'textarea' ? 'full' : ''} ${f.type === 'checkbox' ? 'check' : ''}`}>
            {f.type !== 'checkbox' && <span>{f.label}{f.required && ' *'}</span>}
            {f.type === 'select' ? (
              <select className="input" value={v[f.name]} required={f.required} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}>
                <option value="">Select...</option>
                {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.type === 'textarea' ? (
              <textarea className="input" rows={3} value={v[f.name]} required={f.required} placeholder={f.placeholder} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
            ) : f.type === 'days' ? (
              <div className="days-picker">{[['0', 'Sunday'], ['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday']].map(([value, label]) => <label key={value} className="check"><input type="checkbox" checked={(v[f.name] ?? []).includes(Number(value))} onChange={(e) => { const days = (v[f.name] ?? []) as number[]; setV({ ...v, [f.name]: e.target.checked ? [...days, Number(value)].sort((a, b) => a - b) : days.filter((d) => d !== Number(value)) }); }} /><span>{label}</span></label>)}</div>
            ) : f.type === 'checkbox' ? (
              <><input type="checkbox" checked={!!v[f.name]} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} /><span>{f.label}</span></>
            ) : f.type === 'date' ? (
              <DateInput value={v[f.name]} required={f.required} onChange={(iso) => setV({ ...v, [f.name]: iso })} />
            ) : f.type === 'password' ? (
              <div className="password-field"><input className="input" type={visible[f.name] ? 'text' : 'password'} step={f.step} value={v[f.name]} required={f.required} placeholder={f.placeholder} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} /><button className="password-toggle" type="button" aria-label={visible[f.name] ? 'Hide password' : 'Show password'} onClick={() => setVisible({ ...visible, [f.name]: !visible[f.name] })}>{visible[f.name] ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>
            ) : (
              <input className="input" type={f.type ?? 'text'} step={f.step} value={v[f.name]} required={f.required} placeholder={f.placeholder} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
            )}
            {f.hint && <small className="muted">{f.hint}</small>}
          </label>
        ))}
        {err && <div className="alert bad full" role="alert">{err}</div>}
        <div className="modal-actions full"><Btn type="button" onClick={onClose}>Cancel</Btn><Btn kind="primary" type="submit" busy={busy}>{submitLabel}</Btn></div>
      </form>
    </Modal>
  );
}

export function Confirm({ text, onYes, onClose, withReason }: { text: string; onYes: (reason?: string) => Promise<unknown>; onClose: () => void; withReason?: boolean }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <Modal title="Please confirm" onClose={onClose}>
      <p>{text}</p>
      {withReason && <textarea className="input" rows={2} placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />}
      {err && <div className="alert bad">{err}</div>}
      <div className="modal-actions"><Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={busy} disabled={withReason && reason.trim().length < 3} onClick={async () => { setBusy(true); try { await onYes(reason); onClose(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }}>Confirm</Btn></div>
    </Modal>
  );
}

export const KV = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? '\u2014'}</dd></div>)}</dl>
);

export const EmailNote = ({ emailed, email }: { emailed?: boolean; email?: string }) => (
  <p style={{ margin: '8px 0 0', fontSize: 13 }}>{emailed ? `✓ These credentials were also e-mailed${email ? ' to ' + email : ''}.` : 'E-mail is not configured (or failed), so share this password securely yourself.'}</p>
);

/** Theme-aware ADRS logo: dark artwork on light theme, white artwork on dark theme. `onBrand` forces the white version (for coloured panels). */
export const Logo = ({ height = 36, onBrand = false }: { height?: number; onBrand?: boolean }) => onBrand
  ? <img src="/logo-dark.webp" alt="ADRS Innovation & Tech" height={height} style={{ height, width: 'auto' }} />
  : <><img className="logo-for-light" src="/logo.webp" alt="ADRS Innovation & Tech" style={{ height, width: 'auto' }} /><img className="logo-for-dark" src="/logo-dark.webp" alt="" aria-hidden="true" style={{ height, width: 'auto' }} /></>;
