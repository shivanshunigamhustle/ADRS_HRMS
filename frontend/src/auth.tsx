import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, tokens, setLogoutHandler } from './api';

export interface User {
  id: string; email: string; role: string; panel: 'admin' | 'hr' | 'employee' | 'client'; mustChangePassword: boolean;
  mfaEnabled?: boolean; ssoLinked?: string;
  employee?: { id: string; empCode: string; name: string; department?: string; designation?: string };
  client?: { id: string; name: string };
  isApprover: boolean;
}
/** Login result: either a session, or the second-factor challenge. */
export interface LoginResult { mfaRequired: true; mfaToken: string }
interface Ctx {
  user: User | null; loading: boolean;
  login(e: string, p: string, captcha?: { id: string; text: string }): Promise<LoginResult | void>;
  verifyMfa(mfaToken: string, code: string): Promise<void>;
  setup(company: string, e: string, p: string): Promise<void>;
  logout(): void; reload(): Promise<void>;
}
const AuthCtx = createContext<Ctx>(null as any);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(() => { tokens.set(null, null); setUser(null); }, []);
  const reload = useCallback(async () => setUser(await api.get<User>('/auth/me')), []);

  useEffect(() => {
    setLogoutHandler(logout);
    // SSO callback lands on `#at=...&rt=...` — capture the tokens before anything else
    if (window.location.hash.includes('at=') && window.location.hash.includes('rt=')) {
      const at = window.location.hash.match(/at=([^&]+)/)?.[1];
      const rt = window.location.hash.match(/rt=([^&]+)/)?.[1];
      if (at && rt) {
        tokens.set(decodeURIComponent(at), decodeURIComponent(rt));
        history.replaceState(null, '', window.location.pathname);
      }
    }
    if (!tokens.access) { setLoading(false); return; }
    reload().catch(() => logout()).finally(() => setLoading(false));
  }, [logout, reload]);

  // idle timeout: sign out after 30 min with no interaction (Spec 9.1)
  useEffect(() => {
    if (!user) return;
    let t: number;
    const reset = () => { clearTimeout(t); t = window.setTimeout(logout, 30 * 60_000); };
    const ev = ['click', 'keydown', 'mousemove', 'touchstart'];
    ev.forEach((e) => window.addEventListener(e, reset));
    reset();
    return () => { clearTimeout(t); ev.forEach((e) => window.removeEventListener(e, reset)); };
  }, [user, logout]);

  const login = useCallback(async (email: string, password: string, captcha?: { id: string; text: string }) => {
    const r = await api.post<{ accessToken?: string; refreshToken?: string; user?: User; mfaRequired?: true; mfaToken?: string }>(
      '/auth/login', { email, password, ...(captcha ? { captchaId: captcha.id, captcha: captcha.text } : {}) });
    if (r.mfaRequired && r.mfaToken) return { mfaRequired: true as const, mfaToken: r.mfaToken };
    tokens.set(r.accessToken!, r.refreshToken);
    setUser(r.user!);
  }, []);

  const verifyMfa = useCallback(async (mfaToken: string, code: string) => {
    const r = await api.post<{ accessToken: string; refreshToken: string; user: User }>('/auth/mfa/verify', { mfaToken, code });
    tokens.set(r.accessToken, r.refreshToken);
    setUser(r.user);
  }, []);

  const setup = useCallback(async (companyName: string, email: string, password: string) => {
    const r = await api.post<{ accessToken: string; refreshToken: string; user: User }>('/auth/setup', { companyName, email, password });
    tokens.set(r.accessToken, r.refreshToken);
    setUser(r.user);
  }, []);

  const value = useMemo(() => ({ user, loading, login, verifyMfa, setup, logout, reload }), [user, loading, login, verifyMfa, setup, logout, reload]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
