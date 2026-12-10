import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { HttpError, forbidden, prisma, PANEL, effectiveRoles } from './core.js';

export interface AuthCtx {
  userId: string;
  email: string;
  role: string;
  /** every role key this user effectively holds (custom roles expand to base + grants) */
  roles: string[];
  panel: 'admin' | 'hr' | 'employee' | 'client';
  empId?: string;
  clientId?: string;
}
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthCtx;
    }
  }
}

const SECRET = process.env.JWT_SECRET || 'dev-secret';
export const ACCESS_TTL = '30m'; // idle timeout 15–30 min (Spec 9.1); client silently refreshes while active
export const REFRESH_TTL = '8h';

export const signAccess = (u: { id: string; email: string; role: string; employeeId: string | null; clientId: string | null }) =>
  jwt.sign({ typ: 'access', sub: u.id, email: u.email, role: u.role, empId: u.employeeId, clientId: u.clientId }, SECRET, { expiresIn: ACCESS_TTL });
export const signRefresh = (userId: string) => jwt.sign({ typ: 'refresh', sub: userId }, SECRET, { expiresIn: REFRESH_TTL });
export const verifyRefresh = (t: string) => {
  const p = jwt.verify(t, SECRET) as jwt.JwtPayload;
  if (p.typ !== 'refresh') throw new HttpError(401, 'Invalid token');
  return p.sub as string;
};

export function auth(req: Request, _res: Response, next: NextFunction) {
  const hdr = req.headers.authorization;
  const token = hdr?.startsWith('Bearer ') ? hdr.slice(7) : (req.query.token as string | undefined);
  if (!token) return next(new HttpError(401, 'Authentication required'));
  try {
    const p = jwt.verify(token, SECRET) as jwt.JwtPayload;
    if (p.typ !== 'access') throw new Error('bad type');
    const role = p.role as string;
    req.user = {
      userId: p.sub as string,
      email: p.email,
      role,
      roles: effectiveRoles(role),
      panel: PANEL(role),
      empId: p.empId || undefined,
      clientId: p.clientId || undefined,
    };
    next();
  } catch {
    next(new HttpError(401, 'Session expired'));
  }
}

export function authOptional(req: Request, _res: Response, next: NextFunction) {
  const hdr = req.headers.authorization;
  const token = hdr?.startsWith('Bearer ') ? hdr.slice(7) : (req.query.token as string | undefined);
  if (!token) return next(); // anonymous — callers decide whether that is allowed
  auth(req, _res, next);
}

export const requireRoles =
  (...roles: string[]) =>
  (req: Request, _res: Response, next: NextFunction) =>
    req.user && roles.some((r) => req.user!.roles.includes(r)) ? next() : next(forbidden('Your role cannot perform this action'));

export const me = (req: Request) => {
  if (!req.user) throw new HttpError(401, 'Authentication required');
  return req.user;
};
export const meEmp = (req: Request) => {
  const u = me(req);
  if (!u.empId) throw forbidden('This action needs an employee profile');
  return u.empId;
};

// ---------- reporting hierarchy helpers ----------
/** Manager chain upwards: [L1, L2, L3, ...] (employee ids). */
export async function managerChain(empId: string, max = 6): Promise<string[]> {
  const out: string[] = [];
  let cur = empId;
  const seen = new Set([empId]);
  for (let i = 0; i < max; i++) {
    const e = await prisma.employee.findUnique({ where: { id: cur }, select: { managerId: true } });
    if (!e?.managerId || seen.has(e.managerId)) break;
    out.push(e.managerId);
    seen.add(e.managerId);
    cur = e.managerId;
  }
  return out;
}
/** All direct + indirect reports. */
export async function subordinates(empId: string, direct = false): Promise<string[]> {
  const out: string[] = [];
  let frontier = [empId];
  for (let depth = 0; depth < 8 && frontier.length; depth++) {
    const rows = await prisma.employee.findMany({ where: { managerId: { in: frontier }, status: { not: 'EXITED' } }, select: { id: true } });
    const ids = rows.map((r) => r.id).filter((i) => !out.includes(i) && i !== empId);
    out.push(...ids);
    if (direct) break;
    frontier = ids;
  }
  return out;
}
/** Team leads / managers have people reporting to them or lead a team. */
export async function hasReports(empId: string) {
  const [c, t] = await Promise.all([
    prisma.employee.count({ where: { managerId: empId, status: { not: 'EXITED' } } }),
    prisma.team.count({ where: { leadId: empId } }),
  ]);
  return c + t > 0;
}
/** Can this user act as manager (L1/L2/...) over the employee? Admin/HR roles always can for oversight views. */
export async function isManagerOf(u: AuthCtx, targetEmpId: string) {
  if (u.role === 'SUPER_ADMIN') return true;
  if (!u.empId) return false;
  return (await managerChain(targetEmpId)).includes(u.empId);
}
