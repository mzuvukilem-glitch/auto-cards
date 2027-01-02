// The people who use the app: their passwords, roles and organisation assignments.
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import type { Permission, Role, UserSummary } from '../../shared/types.ts';
import { transaction } from './db.ts';
import { HttpError } from './validate.ts';

export const ROLES: readonly Role[] = ['superuser', 'admin', 'user'];
export const PERMISSIONS: readonly Permission[] = ['view', 'full'];
export const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 200;

// --- Passwords ---------------------------------------------------------------------------------------------------------

/**
 * scrypt with a random salt per password. The cost parameters are stored in the hash, so they can be raised later and old
 * hashes still verify. PASSWORD_HASH_COST (log2 of N, default 15) is only lowered by the tests, to keep them quick.
 */
const logCost = () => Number(process.env.PASSWORD_HASH_COST || 15);
const KEY_BYTES = 32;

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number, options: ScryptOptions) => Promise<Buffer>;
const derive = (password: string, salt: Buffer, N: number, r: number, p: number) => scryptAsync(password, salt, KEY_BYTES, { N, r, p, maxmem: 256 * 1024 * 1024 });

/** "scrypt$N$r$p$salt$hash", everything after the first field in base64url. */
export async function hashPassword(password: string): Promise<string> {
  const N = 2 ** logCost();
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, 8, 1);
  return `scrypt$${N}$8$1$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !r || !p || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  try {
    const key = await derive(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p));
    return key.length === expected.length && timingSafeEqual(key, expected);
  } catch {
    return false; // cost settings scrypt refuses: a damaged hash is a wrong password, not a crash
  }
}

/** A strong random password to hand over. The person must replace it when they first sign in. */
export const generatePassword = () => randomBytes(12).toString('base64url');

/** What is wrong with a new password, or null when it is fine. */
export function passwordProblem(password: unknown, username: string): string | null {
  if (typeof password !== 'string') return 'The password must be text';
  if (password.length < MIN_PASSWORD_LENGTH) return `The password must be at least ${MIN_PASSWORD_LENGTH} characters long`;
  if (password.length > MAX_PASSWORD_LENGTH) return `The password must be ${MAX_PASSWORD_LENGTH} characters or fewer`;
  if (password.toLowerCase().includes(username.toLowerCase())) return 'The password must not contain the username';
  return null;
}

// --- Users -------------------------------------------------------------------------------------------------------------

type Row = Record<string, unknown>;

/** A user as the server uses them: the public fields, plus what decides whether a session still counts. */
export interface UserRecord extends Omit<UserSummary, 'organisations'> {
  sessionVersion: number;
  passwordHash: string;
}

const toRecord = (r: Row): UserRecord => ({
  id: Number(r.id),
  username: String(r.username),
  displayName: String(r.display_name),
  role: r.role as Role,
  mustChangePassword: Number(r.must_change_password) === 1,
  active: Number(r.active) === 1,
  lastSignIn: r.last_login_at === null ? null : String(r.last_login_at),
  created: String(r.created_at),
  sessionVersion: Number(r.session_version),
  passwordHash: String(r.password_hash),
});

export interface Assignment {
  slug: string;
  permission: Permission;
}

export interface NewUser {
  username: string;
  displayName: string;
  role: Role;
  passwordHash: string;
  mustChangePassword: boolean;
  assignments: Assignment[];
}

const USERNAME_PATTERN = /^[A-Za-z0-9._@-]{3,60}$/;

export function validUsername(value: unknown): string {
  if (typeof value !== 'string' || !USERNAME_PATTERN.test(value.trim())) {
    throw new HttpError(400, 'The username must be 3 to 60 characters: letters, numbers, and . _ @ -');
  }
  return value.trim();
}

export function createUserStore(db: DatabaseSync) {
  const q = {
    all: db.prepare('SELECT * FROM users ORDER BY lower(username)'),
    byId: db.prepare('SELECT * FROM users WHERE id = ?'),
    byName: db.prepare('SELECT * FROM users WHERE lower(username) = lower(?)'),
    insert: db.prepare(
      'INSERT INTO users (username, display_name, role, password_hash, must_change_password) VALUES (?, ?, ?, ?, ?)',
    ),
    update: db.prepare('UPDATE users SET username = ?, display_name = ?, role = ? WHERE id = ?'),
    bump: db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?'),
    setActive: db.prepare('UPDATE users SET active = ?, session_version = session_version + 1 WHERE id = ?'),
    setPassword: db.prepare('UPDATE users SET password_hash = ?, must_change_password = ?, session_version = session_version + 1 WHERE id = ?'),
    signedIn: db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?"),
    delete: db.prepare('DELETE FROM users WHERE id = ?'),
    count: db.prepare('SELECT COUNT(*) AS n FROM users'),
    activeOfRole: db.prepare('SELECT COUNT(*) AS n FROM users WHERE role = ? AND active = 1'),
    assignments: db.prepare('SELECT o.slug, a.permission FROM user_orgs a JOIN organisations o ON o.id = a.org_id WHERE a.user_id = ? ORDER BY o.sort, o.id'),
    clearAssignments: db.prepare('DELETE FROM user_orgs WHERE user_id = ?'),
    assign: db.prepare('INSERT INTO user_orgs (user_id, org_id, permission) VALUES (?, ?, ?)'),
    orgId: db.prepare('SELECT id FROM organisations WHERE slug = ?'),
  };

  const assignmentsOf = (id: number): Assignment[] =>
    (q.assignments.all(id) as Row[]).map((r) => ({ slug: String(r.slug), permission: r.permission as Permission }));

  /** Replaces the user's assignments. Only a "user" has any: a super user and an admin are not assigned to organisations. */
  function assign(id: number, role: Role, assignments: Assignment[]) {
    q.clearAssignments.run(id);
    if (role !== 'user') return;
    const seen = new Set<string>();
    for (const a of assignments) {
      const org = q.orgId.get(a.slug) as Row | undefined;
      if (!org) throw new HttpError(400, `There is no organisation "${a.slug}"`);
      if (seen.has(a.slug)) throw new HttpError(400, `${a.slug} is assigned twice`);
      seen.add(a.slug);
      q.assign.run(id, Number(org.id), a.permission);
    }
  }

  const find = (id: number): UserRecord | undefined => {
    const r = q.byId.get(id) as Row | undefined;
    return r && toRecord(r);
  };
  const findByUsername = (username: string): UserRecord | undefined => {
    const r = q.byName.get(username) as Row | undefined;
    return r && toRecord(r);
  };

  const requireUser = (id: number): UserRecord => {
    const u = find(id);
    if (!u) throw new HttpError(404, 'User not found');
    return u;
  };

  /** The app always keeps at least one active super user and one active admin, so the last of either cannot go. */
  function requireAnother(user: UserRecord) {
    if (user.role === 'user' || !user.active) return;
    const n = Number((q.activeOfRole.get(user.role) as Row).n);
    if (n <= 1) {
      throw new HttpError(409, `There must always be at least one active ${user.role === 'superuser' ? 'super user' : 'admin'}`);
    }
  }

  return {
    count: () => Number((q.count.get() as Row).n),
    find,
    findByUsername,
    assignmentsOf,

    list(): UserSummary[] {
      return (q.all.all() as Row[]).map((r) => {
        const { sessionVersion: _v, passwordHash: _h, ...user } = toRecord(r);
        return { ...user, organisations: assignmentsOf(user.id) };
      });
    },

    create(input: NewUser): UserRecord {
      if (findByUsername(input.username)) throw new HttpError(409, `The username ${input.username} is already taken`);
      return transaction(db, () => {
        const { lastInsertRowid } = q.insert.run(input.username, input.displayName, input.role, input.passwordHash, input.mustChangePassword ? 1 : 0);
        const id = Number(lastInsertRowid);
        assign(id, input.role, input.assignments);
        return requireUser(id);
      });
    },

    /** Changes the username, the name, the role and the assignments. If the role or the assignments change, every session of the user ends. */
    update(id: number, input: { username: string; displayName: string; role: Role; assignments: Assignment[] }): UserRecord {
      const current = requireUser(id);
      const clash = findByUsername(input.username);
      if (clash && clash.id !== id) throw new HttpError(409, `The username ${input.username} is already taken`);
      return transaction(db, () => {
        if (current.role !== input.role) requireAnother(current);
        const before = JSON.stringify(assignmentsOf(id));
        q.update.run(input.username, input.displayName, input.role, id);
        assign(id, input.role, input.assignments);
        if (current.role !== input.role || before !== JSON.stringify(assignmentsOf(id))) q.bump.run(id);
        return requireUser(id);
      });
    },

    setActive(id: number, active: boolean): UserRecord {
      const current = requireUser(id);
      if (!active) requireAnother(current);
      q.setActive.run(active ? 1 : 0, id);
      return requireUser(id);
    },

    setPassword(id: number, passwordHash: string, mustChangePassword: boolean): UserRecord {
      requireUser(id);
      q.setPassword.run(passwordHash, mustChangePassword ? 1 : 0, id);
      return requireUser(id);
    },

    delete(id: number) {
      const current = requireUser(id);
      requireAnother(current);
      q.delete.run(id);
    },

    recordSignIn: (id: number) => void q.signedIn.run(id),
  };
}

export type UserStore = ReturnType<typeof createUserStore>;

// --- The first accounts ------------------------------------------------------------------------------------------------

/**
 * Creates the first super user and admin when there are no users yet, from the BOOTSTRAP_* settings. Both must choose their
 * own password at first sign-in. Returns the usernames created, for the log.
 */
export async function bootstrapUsers(db: DatabaseSync, env: Record<string, string | undefined>): Promise<string[]> {
  const store = createUserStore(db);
  if (store.count() > 0) return [];
  const created: string[] = [];
  for (const [role, prefix] of [['superuser', 'BOOTSTRAP_SUPERUSER'], ['admin', 'BOOTSTRAP_ADMIN']] as const) {
    const username = env[`${prefix}_USERNAME`];
    const password = env[`${prefix}_PASSWORD`];
    if (!username && !password) continue;
    const name = validUsername(username);
    const problem = passwordProblem(password, name);
    if (problem) throw new Error(`${prefix}_PASSWORD: ${problem}`);
    store.create({ username: name, displayName: name, role, passwordHash: await hashPassword(password!), mustChangePassword: true, assignments: [] });
    created.push(`${name} (${role})`);
  }
  return created;
}
