// Shared helpers for the tests that drive the real server (app.ts) over HTTP, in this process.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { createApp } from '../src/app.ts';
import type { ServerConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { createUserStore, hashPassword, type Assignment } from '../src/users.ts';
import type { Role } from '../../shared/types.ts';

// Hashing at full cost takes a fraction of a second per sign-in; the tests make hundreds. Child processes inherit this.
process.env.PASSWORD_HASH_COST ??= '10';

/** The super user every test server starts with. */
export const USERNAME = 'owner';

/** The administrator every test server starts with (backups and user management are theirs alone). */
export const ADMIN = 'keeper';
export const PASSWORD = 'correct-horse-battery';
export const SECRET = 's'.repeat(40);
export const config = (over: Partial<ServerConfig> = {}): ServerConfig => ({
  port: 0,
  host: '127.0.0.1',
  sessionSecret: SECRET,
  cookieSecure: false,
  trustProxy: 0,
  ...over,
});

// Temporary folders made by these helpers are removed when the test process ends.
const tempDirs: string[] = [];
process.on('exit', () => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** A temporary folder that stands in for web/dist. */
export function fakeWebDist(withIndex: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'fp-dist-'));
  tempDirs.push(dir);
  if (withIndex) writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Planner</title>');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
  return dir;
}

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
  buffer: Buffer;
}

/** Requests made as one signed-in person. */
export interface Client {
  call: (method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>) => Promise<Reply>;
  upload: (path: string, data: Buffer | string, method?: string) => Promise<Reply>;
}
export interface Running extends Client {
  base: string;
  db: DatabaseSync;
  /** Signs in (the super user unless another account is named) and remembers the session cookie for the calls below. */
  login: (who?: { username: string; password?: string }) => Promise<void>;
  /** Adds an account straight to the database. Its password is PASSWORD unless another is given. */
  addUser: (spec: { username: string; role: Role; assignments?: Assignment[]; password?: string; mustChangePassword?: boolean; active?: boolean }) => Promise<number>;
  /** Signs in as someone else and returns requests made as them, leaving the default session alone. */
  as: (username: string, password?: string) => Promise<Client>;
  /** Shorthand for as(ADMIN). */
  admin: () => Promise<Client>;
  /** A request with exactly the headers given (no cookie, no CSRF header unless you add them). */
  bare: (method: string, path: string, init?: { headers?: Record<string, string>; body?: string | Buffer }) => Promise<Reply>;
  close: () => Promise<void>;
}

export async function start(opts: { cfg?: Partial<ServerConfig>; webDist?: string; db?: DatabaseSync; backupDir?: string } = {}): Promise<Running> {
  const db = opts.db ?? openDb(':memory:');
  const backupDir = opts.backupDir ?? join(fakeWebDist(false), 'backups'); // never the real server/backups folder
  const users = createUserStore(db);
  if (!users.findByUsername(USERNAME)) {
    users.create({ username: USERNAME, displayName: 'The Owner', role: 'superuser', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false, assignments: [] });
  }
  if (!users.findByUsername(ADMIN)) {
    users.create({ username: ADMIN, displayName: 'The Keeper', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false, assignments: [] });
  }
  const server: Server = createApp(config(opts.cfg), db, opts.webDist ?? fakeWebDist(true), backupDir).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie = '';
  let defaultFor = '';
  let defaultOne: Client | undefined;
  const defaultClient = () => {
    if (defaultFor !== cookie) {
      defaultFor = cookie;
      defaultOne = clientFor(cookie);
    }
    return defaultOne!;
  };

  const toReply = async (res: Response): Promise<Reply> => {
    const buffer = Buffer.from(await res.arrayBuffer());
    const text = buffer.toString('utf8');
    let body: unknown = text;
    if (res.headers.get('content-type')?.includes('application/json')) body = JSON.parse(text);
    return { status: res.status, body, headers: res.headers, buffer };
  };
  const bare: Running['bare'] = async (method, path, init = {}) =>
    toReply(await fetch(base + path, { method, headers: init.headers, body: init.body as never }));

  const signIn = async (username: string, password = PASSWORD): Promise<string> => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'felice' },
      body: JSON.stringify({ username, password }),
    });
    if (res.status !== 200) throw new Error(`sign-in failed (${res.status})`);
    return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  };
  // Like a browser, a client keeps the cookie the server last gave it (a password change starts a new session).
  const clientFor = (first: string): Client => {
    let session = first;
    const remember = (reply: Reply): Reply => {
      const next = reply.headers.get('set-cookie')?.split(';')[0];
      if (next?.startsWith('fp_session=') && next !== 'fp_session=') session = next;
      return reply;
    };
    return {
      async call(method, path, body, extraHeaders = {}) {
        const headers: Record<string, string> = { 'x-requested-with': 'felice', cookie: session, ...extraHeaders };
        if (body !== undefined) headers['content-type'] = 'application/json';
        return remember(await bare(method, `/api${path}`, { headers, body: body === undefined ? undefined : JSON.stringify(body) }));
      },
      async upload(path, data, method = 'POST') {
        return remember(
          await bare(method, `/api${path}`, {
            headers: { 'x-requested-with': 'felice', cookie: session, 'content-type': 'application/octet-stream' },
            body: typeof data === 'string' ? Buffer.from(data) : data,
          }),
        );
      },
    };
  };
  return {
    base,
    db,
    bare,
    async addUser(spec) {
      const made = users.create({
        username: spec.username,
        displayName: spec.username,
        role: spec.role,
        passwordHash: await hashPassword(spec.password ?? PASSWORD),
        mustChangePassword: spec.mustChangePassword ?? false,
        assignments: spec.assignments ?? [],
      });
      if (spec.active === false) users.setActive(made.id, false);
      return made.id;
    },
    async login(who = { username: USERNAME }) {
      cookie = await signIn(who.username, (who as { password?: string }).password);
    },
    as: async (username, password) => clientFor(await signIn(username, password)),
    admin: async () => clientFor(await signIn(ADMIN)),
    call: (...args) => defaultClient().call(...args),
    upload: (...args) => defaultClient().upload(...args),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** Builds an .xlsx file from rows, one sheet per entry. */
export async function workbook(sheets: Record<string, (string | number | null)[][]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name);
    rows.forEach((r) => ws.addRow(r));
  }
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
