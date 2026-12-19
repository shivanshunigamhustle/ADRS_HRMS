import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, tokens, setLogoutHandler } from './api';

export interface User {
  id: string; email: string; role: string; panel: 'admin' | 'hr' | 'employee' | 'client'; mustChangePassword: boolean;
  employee?: { id: string; empCode: string; name: string; department?: string; designation?: string };
  client?: { id: string; name: string };
  isApprover: boolean;
}
interface Ctx { user: User | null; loading: boolean; login(e: string, p: string, captchaId: string, captchaAnswer: string): Promise<void>; setup(company: string, e: string, p: string): Promise<void>; logout(): void; reload(): Promise<void> }
const AuthCtx = createContext<Ctx>(null as any);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(() => { tokens.set(null, null); setUser(null); }, []);
  const reload = useCallback(async () => setUser(await api.get<User>('/auth/me')), []);

  useEffect(() => {
    setLogoutHandler(logout);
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

  const login = useCallback(async (email: string, password: string, captchaId: string, captchaAnswer: string) => {
    const r = await api.post<{ accessToken: string; refreshToken: string; user: User }>('/auth/login', { email, password, captchaId, captchaAnswer });
    tokens.set(r.accessToken, r.refreshToken);
    setUser(r.user);
  }, []);

  const setup = useCallback(async (companyName: string, email: string, password: string) => {
    const r = await api.post<{ accessToken: string; refreshToken: string; user: User }>('/auth/setup', { companyName, email, password });
    tokens.set(r.accessToken, r.refreshToken);
    setUser(r.user);
  }, []);

  const value = useMemo(() => ({ user, loading, login, setup, logout, reload }), [user, loading, login, setup, logout, reload]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
