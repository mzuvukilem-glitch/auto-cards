import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { CurrentUser, Organisation, Permission, Role } from '../../shared/types.ts';
import type { ServerConfig } from './config.ts';
import { hashPassword, passwordProblem, verifyPassword, type Assignment, type UserRecord, type UserStore } from './users.ts';

const COOKIE = 'fp_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
// A brake across all addresses: someone rotating addresses gets 5 tries per address, so on the public internet
// the per-address limit alone is not enough. Once this many wrong passwords arrive in the window, every attempt
// (including the right password) is refused until the window ends.
const GLOBAL_WINDOW_MS = 5 * 60 * 1000;
const GLOBAL_MAX_FAILURES = 50;

/** The signed-in person, with what they may open. Set on `res.locals.user` for every request that passed the sign-in check. */
export interface SessionUser extends CurrentUser {
  assignments: Assignment[];
}

export const userOf = (res: Response): SessionUser => res.locals.user as SessionUser;

const toSession = (u: UserRecord, assignments: Assignment[]): SessionUser => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  role: u.role,
  mustChangePassword: u.mustChangePassword,
  assignments,
});

const forbidden = (message: string) => ({ error: message });

/**
 * What a person may do in an organisation: "full" (read and change), "view" (read only) or null (nothing). A super user has
 * full access everywhere. An admin has none: they administer, they do not see the organisations' figures. A user has what
 * they were assigned.
 */
export function permissionIn(user: SessionUser, slug: string): Permission | null {
  if (user.role === 'superuser') return 'full';
  if (user.role === 'admin') return null;
  return user.assignments.find((a) => a.slug === slug)?.permission ?? null;
}

/** The organisations a person can open, each with what they may do there. */
export function visibleOrganisations(user: SessionUser, all: Organisation[]): Organisation[] {
  return all.flatMap((o) => {
    const permission = permissionIn(user, o.slug);
    return permission ? [{ ...o, permission }] : [];
  });
}

/** A failure counter per key (an address or a username) that forgets a key a window after its first failure. */
function createThrottle(windowMs: number, max: number) {
  const failures = new Map<string, { count: number; first: number }>();
  const prune = (now: number) => {
    if (failures.size < 1000) return;
    for (const [key, f] of failures) if (now - f.first >= windowMs) failures.delete(key);
  };
  return {
    blocked(key: string, now: number): boolean {
      prune(now);
      const f = failures.get(key);
      return f !== undefined && now - f.first < windowMs && f.count >= max;
    },
    fail(key: string, now: number) {
      const f = failures.get(key);
      if (!f || now - f.first >= windowMs) failures.set(key, { count: 1, first: now });
      else f.count += 1;
    },
    clear: (key: string) => void failures.delete(key),
  };
}

/**
 * Sign-in with a username and password, and an HMAC-signed, HttpOnly, SameSite=Strict session cookie. The cookie holds only
 * who the person is and which version of their account it was made for: every request looks the person up again, so a
 * password change, a disabled account or a changed role ends their sessions at once.
 */
export function createAuth(cfg: ServerConfig, users: UserStore) {
  const byAddress = createThrottle(FAIL_WINDOW_MS, MAX_FAILURES);
  const byUsername = createThrottle(FAIL_WINDOW_MS, MAX_FAILURES);
  const everyone = { count: 0, first: 0 };
  // Checked when the username does not exist, so an unknown name takes as long to refuse as a wrong password.
  let dummyHash: Promise<string> | undefined;

  const sign = (payload: string) => createHmac('sha256', cfg.sessionSecret).update(payload).digest('base64url');

  function readCookie(req: Request): string | undefined {
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === COOKIE) return rest.join('=');
    }
    return undefined;
  }

  /** The user a request's cookie belongs to, if the cookie is genuine, current and still matches the account. */
  function sessionUser(req: Request): UserRecord | null {
    const [payload, signature] = (readCookie(req) ?? '').split('.');
    if (!payload || !signature) return null;
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    let parsed: { uid?: unknown; v?: unknown; exp?: unknown };
    try {
      parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now() || typeof parsed.uid !== 'number') return null;
    const user = users.find(parsed.uid);
    return user && user.active && user.sessionVersion === parsed.v ? user : null;
  }

  function startSession(res: Response, user: UserRecord) {
    const payload = Buffer.from(JSON.stringify({ uid: user.id, v: user.sessionVersion, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
    res.cookie(COOKIE, `${payload}.${sign(payload)}`, {
      httpOnly: true,
      sameSite: 'strict',
      secure: cfg.cookieSecure,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
  }

  const current = (user: UserRecord): CurrentUser => toSession(user, users.assignmentsOf(user.id));

  return {
    async login(req: Request, res: Response) {
      const address = req.ip ?? 'unknown';
      const now = Date.now();
      const body = req.body as { username?: unknown; password?: unknown } | undefined;
      const name = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
      const attempt = typeof body?.password === 'string' ? body.password : '';

      if (now - everyone.first >= GLOBAL_WINDOW_MS) {
        everyone.count = 0;
        everyone.first = now;
      }
      if (everyone.count >= GLOBAL_MAX_FAILURES) {
        res.status(429).json({ error: 'Too many sign-in attempts. Try again in a few minutes.' });
        return;
      }
      if (byAddress.blocked(address, now) || byUsername.blocked(name, now)) {
        res.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
        return;
      }

      const user = users.findByUsername(name);
      dummyHash ??= hashPassword('not-a-real-password');
      const ok = await verifyPassword(attempt, user ? user.passwordHash : await dummyHash);
      if (!user || !ok) {
        everyone.count += 1;
        byAddress.fail(address, now);
        byUsername.fail(name, now);
        res.status(401).json({ error: 'Incorrect username or password' });
        return;
      }
      byAddress.clear(address);
      byUsername.clear(name);
      // Said only to someone who knew the password, so the message does not tell a stranger which names exist.
      if (!user.active) {
        res.status(403).json(forbidden('This account is disabled. Ask an administrator.'));
        return;
      }
      users.recordSignIn(user.id);
      startSession(res, user);
      res.json({ ok: true, user: current(user) });
    },

    logout(_req: Request, res: Response) {
      res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: cfg.cookieSecure, path: '/' });
      res.json({ ok: true });
    },

    me(req: Request, res: Response) {
      const user = sessionUser(req);
      res.json(user ? { authenticated: true, user: current(user) } : { authenticated: false });
    },

    /**
     * Lets only signed-in, active people through, and puts them on `res.locals.user`. Someone using a password an administrator
     * gave them can do nothing but choose their own.
     */
    requireSession(req: Request, res: Response, next: NextFunction) {
      const user = sessionUser(req);
      if (!user) {
        res.status(401).json({ error: 'Sign in required' });
        return;
      }
      if (user.mustChangePassword && req.path !== '/auth/password') {
        res.status(403).json({ error: 'Choose your own password first', code: 'password_change_required' });
        return;
      }
      res.locals.user = toSession(user, users.assignmentsOf(user.id));
      next();
    },

    /** A signed-in person changes their own password. Every other session of theirs ends; this one carries on. */
    async changePassword(req: Request, res: Response) {
      const me = userOf(res);
      const body = req.body as { currentPassword?: unknown; newPassword?: unknown } | undefined;
      const key = me.username.toLowerCase();
      const now = Date.now();
      if (byUsername.blocked(key, now)) {
        res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
        return;
      }
      const record = users.find(me.id)!; // requireSession has just found them
      const right = typeof body?.currentPassword === 'string' && (await verifyPassword(body.currentPassword, record.passwordHash));
      if (!right) {
        byUsername.fail(key, now);
        res.status(400).json({ error: 'The current password is not right' });
        return;
      }
      const problem = passwordProblem(body?.newPassword, me.username);
      if (problem) {
        res.status(400).json({ error: problem });
        return;
      }
      if (body!.newPassword === body!.currentPassword) {
        res.status(400).json({ error: 'Choose a password you have not been using' });
        return;
      }
      byUsername.clear(key);
      const updated = users.setPassword(me.id, await hashPassword(body!.newPassword as string), false);
      startSession(res, updated);
      res.json({ ok: true, user: current(updated) });
    },
  };
}

/** Lets through only people with one of these roles. */
export function requireRole(...roles: Role[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    if (!roles.includes(userOf(res).role)) {
      res.status(403).json(forbidden('Your account cannot do that'));
      return;
    }
    next();
  };
}

/**
 * CSRF defence in depth (on top of SameSite=Strict): state-changing requests must carry a custom
 * header, which a cross-site form or image cannot set.
 */
export function requireAppHeader(req: Request, res: Response, next: NextFunction) {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('x-requested-with') !== 'felice') {
    res.status(403).json({ error: 'Missing request header' });
    return;
  }
  next();
}
