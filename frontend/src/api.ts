const rawApi = (import.meta.env.VITE_API_URL as string | undefined)?.trim().replace(/\/$/, '');
const BASE = rawApi ? (rawApi.endsWith('/api/v1') ? rawApi : rawApi + '/api/v1') : '/api/v1';
const store = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* storage blocked */ } },
};
export const tokens = {
  get access() { return store.get('at'); },
  get refresh() { return store.get('rt'); },
  set(a: string | null, r?: string | null) { store.set('at', a); if (r !== undefined) store.set('rt', r); },
};

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: any) { super(message); }
}

let onLogout: () => void = () => undefined;
export const setLogoutHandler = (fn: () => void) => (onLogout = fn);

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  if (!tokens.refresh) return false;
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: tokens.refresh }) })
    .then(async (r) => { if (!r.ok) return false; tokens.set((await r.json()).accessToken); return true; })
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function request<T>(method: string, path: string, body?: unknown, raw = false): Promise<T> {
  const isForm = body instanceof FormData;
  const go = () => fetch(BASE + path, {
    method,
    headers: { ...(isForm || body === undefined ? {} : { 'content-type': 'application/json' }), ...(tokens.access ? { authorization: `Bearer ${tokens.access}` } : {}) },
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  let r: Response;
  try {
    r = await go();
  } catch {
    throw new ApiError(0, 'API server is unavailable. Start the backend on port 4000 and try again.');
  }
  if (r.status === 401 && !path.startsWith('/auth/login')) {
    if (await refresh()) r = await go();
    else { tokens.set(null, null); onLogout(); }
  }
  if (raw) {
    if (!r.ok) throw new ApiError(r.status, (await r.json().catch(() => ({}))).error ?? 'Download failed');
    return r as unknown as T;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error ?? `Request failed (${r.status})`, data);
  return data as T;
}

export const api = {
  get: <T = any>(p: string) => request<T>('GET', p),
  post: <T = any>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  put: <T = any>(p: string, b?: unknown) => request<T>('PUT', p, b ?? {}),
  patch: <T = any>(p: string, b?: unknown) => request<T>('PATCH', p, b ?? {}),
  del: <T = any>(p: string) => request<T>('DELETE', p),
  upload: <T = any>(p: string, f: FormData) => request<T>('POST', p, f),
  /** authenticated file download (PDF / CSV) */
  async download(p: string, filename: string) {
    const r = await request<Response>('GET', p, undefined, true);
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },
};
