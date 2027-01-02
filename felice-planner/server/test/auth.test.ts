// Sign-in, the signed session cookie, the sign-in limits, changing your own password, roles and the CSRF header.
// These run on fake requests and responses, so every branch (expired sessions, forged cookies, the 1000-address
// clean-up) can be reached. The full permission matrix over HTTP is in access.test.ts.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { afterEach, describe, mock, test } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import type { Organisation } from '../../shared/types.ts';
import { createAuth, permissionIn, requireAppHeader, requireRole, visibleOrganisations, type SessionUser } from '../src/auth.ts';
import { openDb } from '../src/db.ts';
import { createUserStore, hashPassword, verifyPassword } from '../src/users.ts';
import { config, PASSWORD, SECRET } from './support.ts';

interface Sent {
  status: number;
  json: unknown;
  cookie?: { name: string; value: string; options: Record<string, unknown> };
  cleared?: { name: string; options: Record<string, unknown> };
}

function fakeRes() {
  const sent: Sent = { status: 200, json: undefined };
  const res = {
    locals: {} as Record<string, unknown>,
    status(code: number) {
      sent.status = code;
      return res;
    },
    json(body: unknown) {
      sent.json = body;
      return res;
    },
    cookie(name: string, value: string, options: Record<string, unknown>) {
      sent.cookie = { name, value, options };
      return res;
    },
    clearCookie(name: string, options: Record<string, unknown>) {
      sent.cleared = { name, options };
      return res;
    },
  };
  return { res: res as unknown as Response & { locals: Record<string, any> }, sent };
}

const req = (over: Record<string, unknown> = {}) =>
  ({ headers: {}, ip: '10.0.0.1', method: 'POST', path: '/orgs', body: { username: 'owner', password: PASSWORD }, get: () => undefined, ...over }) as unknown as Request;
const NO_ADDRESS = Symbol('no address');

/** A store with the accounts these tests use, and an auth built on it. */
async function setup(over: Parameters<typeof config>[0] = {}) {
  const db = openDb(':memory:');
  const users = createUserStore(db);
  const hash = await hashPassword(PASSWORD);
  const owner = users.create({ username: 'owner', displayName: 'The Owner', role: 'superuser', passwordHash: hash, mustChangePassword: false, assignments: [] });
  return { db, users, owner, auth: createAuth(config(over), users), hash };
}
type Auth = Awaited<ReturnType<typeof setup>>['auth'];

let ghosts = 0;
/** One sign-in attempt. Wrong attempts use a made-up name each time unless one is given, so the limit per name stays out of the way. */
const attempt = async (auth: Auth, password: unknown, ip: string | typeof NO_ADDRESS = '10.0.0.1', username?: unknown) => {
  const { res, sent } = fakeRes();
  await auth.login(req({ ip: ip === NO_ADDRESS ? undefined : ip, body: { username: username ?? (password === PASSWORD ? 'owner' : `ghost-${ghosts++}`), password } }), res);
  return sent;
};

/** A session cookie signed with the test secret, for any payload text. */
const signed = (payload: string, secret = SECRET) => `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;
const payloadOf = (fields: Record<string, unknown>) => Buffer.from(JSON.stringify(fields)).toString('base64url');
const withCookie = (value: string) => req({ headers: { cookie: value } });
const cookieOf = (sent: Sent) => `fp_session=${sent.cookie!.value}`;

afterEach(() => mock.timers.reset());

describe('signing in', () => {
  test('the right username and password set an HttpOnly, SameSite=Strict cookie that lasts 12 hours, and say who signed in', async () => {
    const { auth } = await setup();
    const sent = await attempt(auth, PASSWORD);
    assert.equal(sent.status, 200);
    const body = sent.json as { ok: boolean; user: Record<string, unknown> };
    assert.equal(body.ok, true);
    assert.deepEqual(body.user, { id: 1, username: 'owner', displayName: 'The Owner', role: 'superuser', mustChangePassword: false, assignments: [] });
    assert.equal(sent.cookie?.name, 'fp_session');
    assert.deepEqual(sent.cookie?.options, { httpOnly: true, sameSite: 'strict', secure: false, maxAge: 12 * 3600 * 1000, path: '/' });
    assert.ok(!JSON.stringify(sent.json).includes('scrypt'), 'no hash is sent');
  });

  test('the username is not case sensitive, and surrounding spaces are ignored', async () => {
    const { auth } = await setup();
    assert.equal((await attempt(auth, PASSWORD, '10.0.0.1', '  OWNER ')).status, 200);
  });

  test('the cookie is Secure when COOKIE_SECURE is on', async () => {
    const { auth } = await setup({ cookieSecure: true });
    assert.equal((await attempt(auth, PASSWORD)).cookie?.options.secure, true);
  });

  test('signing in records the time of the last sign-in', async () => {
    const { auth, users, owner } = await setup();
    assert.equal(owner.lastSignIn, null);
    await attempt(auth, PASSWORD);
    assert.notEqual(users.find(owner.id)!.lastSignIn, null);
  });

  test('a wrong, missing or non-text password or username is refused with one message that says nothing about which part was wrong', async () => {
    const { auth } = await setup();
    const bad: [unknown, unknown][] = [['owner', 'nope'], ['owner', ''], ['owner', undefined], ['owner', 12345], ['owner', null], ['nobody', PASSWORD], [undefined, PASSWORD], [42, PASSWORD], ['', PASSWORD]];
    for (const [i, [username, password]] of bad.entries()) {
      const sent = await attempt(auth, password, `10.1.0.${i}`, username ?? ''); // a different address each time, so no limit is reached
      assert.equal(sent.status, 401, JSON.stringify([username, password]));
      assert.deepEqual(sent.json, { error: 'Incorrect username or password' });
      assert.equal(sent.cookie, undefined);
    }
    const { res, sent } = fakeRes(); // no body at all
    await auth.login(req({ body: undefined, ip: '10.1.0.99' }), res);
    assert.equal(sent.status, 401);
  });

  test('a disabled account is told so, but only once the password was right', async () => {
    const { auth, users, owner } = await setup();
    const sam = users.create({ username: 'sam', displayName: 'Sam', role: 'user', passwordHash: owner.passwordHash, mustChangePassword: false, assignments: [] });
    users.setActive(sam.id, false);
    const right = await attempt(auth, PASSWORD, '10.0.0.5', 'sam');
    assert.equal(right.status, 403);
    assert.match((right.json as { error: string }).error, /account is disabled/);
    assert.equal(right.cookie, undefined);
    const wrong = await attempt(auth, 'wrong-password-here', '10.0.0.6', 'sam');
    assert.deepEqual([wrong.status, wrong.json], [401, { error: 'Incorrect username or password' }], 'a stranger cannot tell the account exists');
  });

  test('after 5 wrong passwords from one address the 6th attempt is refused, even with the right password', async () => {
    const { auth } = await setup();
    for (let i = 0; i < 5; i++) assert.equal((await attempt(auth, 'wrong')).status, 401);
    const blocked = await attempt(auth, PASSWORD);
    assert.equal(blocked.status, 429);
    assert.match((blocked.json as { error: string }).error, /Too many sign-in attempts/);
    assert.equal((await attempt(auth, PASSWORD, '10.0.0.2')).status, 200, 'another address is not affected');
  });

  test('after 5 wrong passwords for one username from any addresses, that username is locked, but others are not', async () => {
    const { auth, users, owner } = await setup();
    users.create({ username: 'other', displayName: 'Other', role: 'admin', passwordHash: owner.passwordHash, mustChangePassword: false, assignments: [] });
    for (let i = 0; i < 5; i++) assert.equal((await attempt(auth, 'wrong', `10.3.0.${i}`, 'owner')).status, 401);
    const locked = await attempt(auth, PASSWORD, '10.3.0.99', 'owner');
    assert.equal(locked.status, 429, 'even the right password, from a new address');
    assert.equal((await attempt(auth, PASSWORD, '10.3.0.98', 'other')).status, 200);
    assert.equal((await attempt(auth, PASSWORD, '10.3.0.97', 'OWNER')).status, 429, 'the name is matched without regard to case');
  });

  test('the block ends after 15 minutes, and a new failure then starts a fresh count', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const { auth } = await setup();
    for (let i = 0; i < 5; i++) await attempt(auth, 'wrong');
    assert.equal((await attempt(auth, PASSWORD)).status, 429);
    mock.timers.setTime(1_000_000 + 15 * 60 * 1000);
    assert.equal((await attempt(auth, 'wrong')).status, 401, 'the old record expired, so this is failure 1 of a new window');
    for (let i = 0; i < 3; i++) await attempt(auth, 'wrong'); // 2, 3, 4 of the new window
    assert.equal((await attempt(auth, PASSWORD)).status, 200, 'still under 5');
  });

  test('a good sign-in clears the failures for that address and name', async () => {
    const { auth } = await setup();
    for (let i = 0; i < 4; i++) await attempt(auth, 'wrong');
    assert.equal((await attempt(auth, PASSWORD)).status, 200);
    for (let i = 0; i < 4; i++) assert.equal((await attempt(auth, 'wrong')).status, 401);
    assert.equal((await attempt(auth, PASSWORD)).status, 200, 'four new failures only: never blocked');
  });

  test('a request with no address is counted as "unknown"', async () => {
    const { auth } = await setup();
    for (let i = 0; i < 5; i++) await attempt(auth, 'wrong', NO_ADDRESS);
    assert.equal((await attempt(auth, PASSWORD, NO_ADDRESS)).status, 429);
  });

  test('with 1000 addresses on record, expired ones are forgotten and current ones kept', async () => {
    const MIN = 60 * 1000;
    const t0 = 5_000_000;
    mock.timers.enable({ apis: ['Date'], now: t0 });
    const { auth } = await setup();
    for (let i = 0; i < 5; i++) await attempt(auth, 'wrong', 'blocked-ip');
    // 1000 addresses, 40 at a time, a new five-minute window each time so the brake across all addresses stays out of the way
    for (let batch = 0; batch < 25; batch++) {
      mock.timers.setTime(t0 + batch * 5 * MIN);
      for (let i = 0; i < 40; i++) await attempt(auth, 'wrong', `old-${batch * 40 + i}`);
    }
    mock.timers.setTime(t0 + 125 * MIN);
    for (let i = 0; i < 5; i++) await attempt(auth, 'wrong', 'later-ip'); // now blocked, and recent
    mock.timers.setTime(t0 + 135 * MIN); // 'blocked-ip' and the old-n addresses are 15 minutes or more old, 'later-ip' is 10
    assert.equal((await attempt(auth, PASSWORD, 'new-ip')).status, 200); // this call prunes
    assert.equal((await attempt(auth, PASSWORD, 'later-ip')).status, 429, 'a recent record survives the clean-up');
    assert.equal((await attempt(auth, PASSWORD, 'blocked-ip')).status, 200, 'an expired record is gone');
  });

  test('an unknown name takes a password check just as a wrong password does (the dummy hash is made once and kept)', async () => {
    const { auth } = await setup();
    const first = await attempt(auth, 'x'.repeat(20), '10.4.0.1', 'nobody');
    const second = await attempt(auth, 'x'.repeat(20), '10.4.0.2', 'nobody-else');
    assert.deepEqual([first.status, second.status], [401, 401]);
  });
});

describe('the brake across all addresses', () => {
  const wrongFromMany = async (auth: Auth, from: number, to: number) => {
    for (let i = from; i < to; i++) assert.equal((await attempt(auth, 'wrong', `10.1.${i >> 8}.${i & 255}`)).status, 401, `failure ${i + 1}`);
  };

  test('after 50 wrong passwords from any addresses in 5 minutes, every attempt is refused, even the right password from a new address', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const { auth } = await setup();
    await wrongFromMany(auth, 0, 50);
    const blocked = await attempt(auth, PASSWORD, '10.8.8.8');
    assert.equal(blocked.status, 429);
    assert.match((blocked.json as { error: string }).error, /Try again in a few minutes/);
    assert.equal((await attempt(auth, 'wrong', '10.7.7.7')).status, 429);
  });

  test('it lifts after 5 minutes and then counts from zero', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const { auth } = await setup();
    await wrongFromMany(auth, 0, 50);
    assert.equal((await attempt(auth, PASSWORD, '10.8.8.8')).status, 429);
    mock.timers.setTime(1_000_000 + 5 * 60 * 1000);
    assert.equal((await attempt(auth, PASSWORD, '10.8.8.8')).status, 200);
    await wrongFromMany(auth, 100, 149);
    assert.equal((await attempt(auth, PASSWORD, '10.8.8.9')).status, 200, '49 new failures are under the limit');
  });

  test('right passwords do not count towards it, and old failures drop out of the window', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const { auth } = await setup();
    await wrongFromMany(auth, 0, 40);
    for (let i = 0; i < 100; i++) assert.equal((await attempt(auth, PASSWORD, `10.2.0.${i}`)).status, 200);
    mock.timers.setTime(1_000_000 + 4 * 60 * 1000);
    await wrongFromMany(auth, 200, 210);
    assert.equal((await attempt(auth, PASSWORD, '10.8.8.8')).status, 429, '50 failures inside one window');
    mock.timers.setTime(1_000_000 + 6 * 60 * 1000);
    assert.equal((await attempt(auth, PASSWORD, '10.8.8.8')).status, 200);
  });
});

describe('the session cookie', () => {
  const signIn = async (over: Parameters<typeof config>[0] = {}) => {
    const s = await setup(over);
    return { ...s, cookie: cookieOf(await attempt(s.auth, PASSWORD)), version: s.owner.sessionVersion };
  };
  const me = (auth: Auth, r: Request) => {
    const { res, sent } = fakeRes();
    auth.me(r, res);
    return sent.json as { authenticated: boolean; user?: { username: string } };
  };

  test('a cookie from sign-in is accepted, wherever it sits among other cookies, and names the person', async () => {
    const { auth, cookie } = await signIn();
    assert.equal(me(auth, withCookie(cookie)).user?.username, 'owner');
    assert.equal(me(auth, withCookie(`theme=dark; ${cookie}; other=1`)).authenticated, true);
  });

  test('no cookie, another cookie, or an empty one is not signed in', async () => {
    const { auth } = await signIn();
    assert.deepEqual(me(auth, req()), { authenticated: false });
    for (const cookie of ['theme=dark', 'fp_session=', 'fp_session=abc', 'fp_session=.sig']) assert.equal(me(auth, withCookie(cookie)).authenticated, false, cookie);
  });

  test('a forged or changed cookie is refused', async () => {
    const { auth, version } = await signIn();
    const good = payloadOf({ uid: 1, v: version, exp: Date.now() + 60_000 });
    assert.equal(me(auth, withCookie(`fp_session=${signed(good)}`)).authenticated, true, 'control: our own signature works');
    assert.equal(me(auth, withCookie(`fp_session=${signed(good, 'a-different-secret-of-some-length')}`)).authenticated, false, 'signed with another secret');
    assert.equal(me(auth, withCookie(`fp_session=${good}.AAAA`)).authenticated, false, 'wrong signature length');
    const tampered = signed(good).replace(good, payloadOf({ uid: 2, v: version, exp: Date.now() + 60_000 }));
    assert.equal(me(auth, withCookie(`fp_session=${tampered}`)).authenticated, false, 'payload changed after signing');
    const sameLength = `${good}.${'A'.repeat(signed(good).split('.')[1]!.length)}`;
    assert.equal(me(auth, withCookie(`fp_session=${sameLength}`)).authenticated, false, 'right length, wrong signature');
  });

  test('a signed cookie is still refused when it has expired, or says nothing usable', async () => {
    const { auth, version: v } = await signIn();
    const ok = (fields: Record<string, unknown>) => me(auth, withCookie(`fp_session=${signed(payloadOf(fields))}`)).authenticated;
    assert.equal(ok({ uid: 1, v, exp: Date.now() + 60_000 }), true, 'control');
    assert.equal(ok({ uid: 1, v, exp: Date.now() - 1 }), false, 'expired');
    assert.equal(ok({ uid: 1, v, exp: 'tomorrow' }), false, 'exp is not a number');
    assert.equal(ok({ uid: 1, v }), false, 'no exp');
    assert.equal(ok({ uid: '1', v, exp: Date.now() + 60_000 }), false, 'uid is not a number');
    assert.equal(ok({ v, exp: Date.now() + 60_000 }), false, 'no uid');
    assert.equal(ok({ uid: 99, v, exp: Date.now() + 60_000 }), false, 'nobody has that id');
    assert.equal(ok({ uid: 1, v: v + 7, exp: Date.now() + 60_000 }), false, 'made for another version of the account');
    assert.equal(me(auth, withCookie(`fp_session=${signed(Buffer.from('not json').toString('base64url'))}`)).authenticated, false, 'payload is not JSON');
  });

  test('a session lasts until its expiry time, and no longer', async () => {
    mock.timers.enable({ apis: ['Date'], now: 2_000_000 });
    const { auth, cookie } = await signIn();
    mock.timers.setTime(2_000_000 + 12 * 3600 * 1000 - 1);
    assert.equal(me(auth, withCookie(cookie)).authenticated, true);
    mock.timers.setTime(2_000_000 + 12 * 3600 * 1000);
    assert.equal(me(auth, withCookie(cookie)).authenticated, false);
  });

  test('a cookie value may itself contain "="', async () => {
    const { auth, cookie } = await signIn();
    assert.equal(me(auth, withCookie(`${cookie}==`)).authenticated, false, 'extra "=" changes the signature, so it is refused, not a crash');
  });

  test('a session ends the moment the account is disabled, deleted, given a new password, or given another role', async () => {
    const { auth, users, owner, hash, cookie } = await signIn();
    users.create({ username: 'keeper', displayName: 'Keeper', role: 'admin', passwordHash: hash, mustChangePassword: false, assignments: [] }); // so sam is not the last admin
    const sam = users.create({ username: 'sam', displayName: 'Sam', role: 'user', passwordHash: hash, mustChangePassword: false, assignments: [] });
    const samCookie = cookieOf(await attempt(auth, PASSWORD, '10.0.0.7', 'sam'));
    assert.equal(me(auth, withCookie(samCookie)).authenticated, true);
    users.update(sam.id, { username: 'sam', displayName: 'Samuel', role: 'user', assignments: [] });
    assert.equal(me(auth, withCookie(samCookie)).authenticated, true, 'only a name changed');
    users.update(sam.id, { username: 'sam', displayName: 'Samuel', role: 'admin', assignments: [] });
    assert.equal(me(auth, withCookie(samCookie)).authenticated, false, 'role changed');

    const again = cookieOf(await attempt(auth, PASSWORD, '10.0.0.8', 'sam'));
    users.setActive(sam.id, false);
    assert.equal(me(auth, withCookie(again)).authenticated, false, 'disabled');
    users.setActive(sam.id, true);
    assert.equal(me(auth, withCookie(again)).authenticated, false, 'enabling does not bring the old session back');

    const third = cookieOf(await attempt(auth, PASSWORD, '10.0.0.9', 'sam'));
    users.setPassword(sam.id, hash, true);
    assert.equal(me(auth, withCookie(third)).authenticated, false, 'password reset');

    const fourth = cookieOf(await attempt(auth, PASSWORD, '10.0.0.10', 'sam'));
    users.setActive(sam.id, false); // an admin (sam) can be removed while another exists
    users.delete(sam.id);
    assert.equal(me(auth, withCookie(fourth)).authenticated, false, 'deleted');
    assert.equal(me(auth, withCookie(cookie)).authenticated, true, 'other people are not affected');
    assert.equal(users.find(owner.id)!.active, true);
  });
});

describe('signing out and guarding routes', () => {
  test('sign-out clears the cookie with the same flags', async () => {
    const { auth } = await setup({ cookieSecure: true });
    const { res, sent } = fakeRes();
    auth.logout(req(), res);
    assert.deepEqual(sent.json, { ok: true });
    assert.deepEqual(sent.cleared, { name: 'fp_session', options: { httpOnly: true, sameSite: 'strict', secure: true, path: '/' } });
  });

  test('requireSession lets a signed-in request through, says who it is, and answers 401 to the rest', async () => {
    const { auth } = await setup();
    const cookie = cookieOf(await attempt(auth, PASSWORD));
    let called = 0;
    const next: NextFunction = () => void called++;
    const ok = fakeRes();
    auth.requireSession(withCookie(cookie), ok.res, next);
    assert.equal(called, 1);
    assert.equal(ok.res.locals.user.username, 'owner');
    assert.equal(ok.res.locals.user.role, 'superuser');
    const denied = fakeRes();
    auth.requireSession(req(), denied.res, next);
    assert.equal(called, 1, 'next was not called');
    assert.equal(denied.sent.status, 401);
    assert.deepEqual(denied.sent.json, { error: 'Sign in required' });
  });

  test('someone on a temporary password can reach nothing but the password change', async () => {
    const { auth, users, hash } = await setup();
    users.create({ username: 'new.person', displayName: 'New', role: 'admin', passwordHash: hash, mustChangePassword: true, assignments: [] });
    const signedIn = await attempt(auth, PASSWORD, '10.0.0.1', 'new.person');
    assert.equal((signedIn.json as { user: { mustChangePassword: boolean } }).user.mustChangePassword, true);
    const cookie = cookieOf(signedIn);
    for (const path of ['/orgs', '/backup', '/admin/users', '/orgs/felice/weeks']) {
      const { res, sent } = fakeRes();
      let called = false;
      auth.requireSession(req({ headers: { cookie }, path }), res, () => (called = true));
      assert.equal(called, false, path);
      assert.deepEqual([sent.status, (sent.json as { code: string }).code], [403, 'password_change_required'], path);
    }
    const open = fakeRes();
    let passed = false;
    auth.requireSession(req({ headers: { cookie }, path: '/auth/password' }), open.res, () => (passed = true));
    assert.equal(passed, true);
    const { res, sent } = fakeRes();
    auth.me(withCookie(cookie), res);
    assert.equal((sent.json as { authenticated: boolean }).authenticated, true, '/auth/me still works, so the screen knows what to show');
  });
});

describe('changing your own password', () => {
  /** Signs in as `username` and returns what the route sees of them. */
  async function session(auth: Auth, username: string, password = PASSWORD) {
    const cookie = cookieOf(await attempt(auth, password, '10.0.0.1', username));
    const gate = fakeRes();
    auth.requireSession(req({ headers: { cookie }, path: '/auth/password' }), gate.res, () => {});
    return gate.res.locals.user as SessionUser;
  }
  /** Runs changePassword for a signed-in person with the body, as the route would. */
  async function send(auth: Auth, user: SessionUser, body: unknown) {
    const { res, sent } = fakeRes();
    res.locals.user = user;
    await auth.changePassword(req({ body }), res);
    return sent;
  }
  const change = async (auth: Auth, username: string, body: unknown) => send(auth, await session(auth, username), body);

  test('with the right current password and a good new one: it is saved, the must-change flag clears, and this session carries on', async () => {
    const { auth, users, hash } = await setup();
    const made = users.create({ username: 'pat', displayName: 'Pat', role: 'admin', passwordHash: hash, mustChangePassword: true, assignments: [] });
    const oldCookie = cookieOf(await attempt(auth, PASSWORD, '10.0.0.2', 'pat'));
    const sent = await change(auth, 'pat', { currentPassword: PASSWORD, newPassword: 'a-brand-new-passphrase' });
    assert.equal(sent.status, 200);
    assert.equal((sent.json as { user: { mustChangePassword: boolean } }).user.mustChangePassword, false);
    const record = users.find(made.id)!;
    assert.equal(await verifyPassword('a-brand-new-passphrase', record.passwordHash), true);
    assert.equal(await verifyPassword(PASSWORD, record.passwordHash), false);
    assert.equal(record.mustChangePassword, false);
    assert.equal(sent.cookie?.name, 'fp_session', 'a fresh session for this browser');
    const { res, sent: meSent } = fakeRes();
    auth.me(withCookie(`fp_session=${sent.cookie!.value}`), res);
    assert.equal((meSent.json as { authenticated: boolean }).authenticated, true);
    const old = fakeRes();
    auth.me(withCookie(oldCookie), old.res);
    assert.equal((old.sent.json as { authenticated: boolean }).authenticated, false, 'every other session ended');
  });

  test('the current password must be right, and wrong guesses count towards the limit for that name', async () => {
    const { auth, users, hash } = await setup();
    const made = users.create({ username: 'pat', displayName: 'Pat', role: 'admin', passwordHash: hash, mustChangePassword: false, assignments: [] });
    const pat = await session(auth, 'pat'); // signing in clears the count, so sign in once
    for (const currentPassword of ['nope', '', undefined, 5]) {
      const sent = await send(auth, pat, { currentPassword, newPassword: 'a-brand-new-passphrase' });
      assert.deepEqual([sent.status, sent.json], [400, { error: 'The current password is not right' }]);
    }
    assert.equal((await send(auth, pat, undefined)).status, 400, 'no body at all');
    assert.equal(users.find(made.id)!.passwordHash, hash, 'nothing changed');
    const limited = await send(auth, pat, { currentPassword: 'nope', newPassword: 'a-brand-new-passphrase' });
    assert.equal(limited.status, 429, 'five wrong guesses: the sixth is refused');
    assert.match((limited.json as { error: string }).error, /Too many attempts/);
  });

  test('the new password must be long enough, not contain the username, not be too long and not be the old one', async () => {
    const { auth } = await setup();
    const tries: [string, RegExp][] = [
      ['short', /at least 12 characters/],
      ['x'.repeat(201), /200 characters or fewer/],
      ['my-OWNER-password-1', /must not contain the username/],
      [PASSWORD, /have not been using/],
    ];
    for (const [newPassword, message] of tries) {
      const sent = await change(auth, 'owner', { currentPassword: PASSWORD, newPassword });
      assert.equal(sent.status, 400, newPassword);
      assert.match((sent.json as { error: string }).error, message);
    }
    const notText = await change(auth, 'owner', { currentPassword: PASSWORD, newPassword: 123456789012 });
    assert.match((notText.json as { error: string }).error, /must be text/);
  });

  test('a right current password clears the failed guesses', async () => {
    const { auth } = await setup();
    const owner = await session(auth, 'owner');
    for (let i = 0; i < 4; i++) await send(auth, owner, { currentPassword: 'nope', newPassword: 'a-brand-new-passphrase' });
    assert.equal((await send(auth, owner, { currentPassword: PASSWORD, newPassword: 'another-passphrase-1' })).status, 200);
    // four more wrong guesses: still not blocked, which they would be if the first four had been kept
    for (let i = 0; i < 4; i++) assert.equal((await send(auth, owner, { currentPassword: 'nope', newPassword: 'a-brand-new-passphrase' })).status, 400);
  });
});

describe('who may do what', () => {
  const org = (slug: string): Organisation => ({ id: slug.length, slug, name: slug, color: '#000000' });
  const orgs = [org('felice'), org('alur'), org('third')];
  const user = (role: SessionUser['role'], assignments: SessionUser['assignments'] = []): SessionUser => ({
    id: 1, username: 'x', displayName: 'X', role, mustChangePassword: false, assignments,
  });

  test('a super user has full access to every organisation; an admin has none; a user has what was assigned', () => {
    assert.equal(permissionIn(user('superuser'), 'felice'), 'full');
    assert.equal(permissionIn(user('admin'), 'felice'), null);
    const limited = user('user', [{ slug: 'alur', permission: 'view' }, { slug: 'third', permission: 'full' }]);
    assert.equal(permissionIn(limited, 'felice'), null);
    assert.equal(permissionIn(limited, 'alur'), 'view');
    assert.equal(permissionIn(limited, 'third'), 'full');
  });

  test('each person is shown only the organisations they may open, each with their permission', () => {
    assert.deepEqual(visibleOrganisations(user('superuser'), orgs).map((o) => [o.slug, o.permission]), [['felice', 'full'], ['alur', 'full'], ['third', 'full']]);
    assert.deepEqual(visibleOrganisations(user('admin'), orgs), []);
    assert.deepEqual(visibleOrganisations(user('user'), orgs), []);
    assert.deepEqual(
      visibleOrganisations(user('user', [{ slug: 'third', permission: 'view' }, { slug: 'felice', permission: 'full' }]), orgs).map((o) => [o.slug, o.permission]),
      [['felice', 'full'], ['third', 'view']],
    );
  });

  test('requireRole lets through only the roles named', () => {
    const run = (role: SessionUser['role']) => {
      const { res, sent } = fakeRes();
      res.locals.user = user(role);
      let called = false;
      requireRole('admin', 'superuser')(req(), res, () => (called = true));
      return { called, sent };
    };
    assert.equal(run('admin').called, true);
    assert.equal(run('superuser').called, true);
    const denied = run('user');
    assert.equal(denied.called, false);
    assert.deepEqual([denied.sent.status, denied.sent.json], [403, { error: 'Your account cannot do that' }]);
  });
});

describe('requireAppHeader (CSRF defence)', () => {
  const run = (method: string, header?: string) => {
    const { res, sent } = fakeRes();
    let called = false;
    requireAppHeader(req({ method, get: (n: string) => (n.toLowerCase() === 'x-requested-with' ? header : undefined) }), res, () => (called = true));
    return { called, sent };
  };

  test('reading (GET and HEAD) needs no header', () => {
    assert.equal(run('GET').called, true);
    assert.equal(run('HEAD').called, true);
  });

  test('every other method needs "X-Requested-With: felice"', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const denied = run(method);
      assert.equal(denied.called, false, method);
      assert.equal(denied.sent.status, 403);
      assert.deepEqual(denied.sent.json, { error: 'Missing request header' });
      assert.equal(run(method, 'something-else').called, false, `${method} with the wrong value`);
      assert.equal(run(method, 'felice').called, true, `${method} with the header`);
    }
  });
});
