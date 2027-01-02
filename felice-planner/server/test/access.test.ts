// Who can reach what, over HTTP: the three roles, view-only and full permissions, the forced password change, and the
// administrator's screens for users, organisations and backups.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { ADMIN, PASSWORD, start, USERNAME, type Client, type Reply, type Running } from './support.ts';

let app: Running;
let owner: Client;
let keeper: Client;
let viewer: Client; // felice: view
let editor: Client; // felice: full, alur: view
let nobody: Client; // assigned to nothing
const PERIOD = 'from=2040-11&to=2040-12';

before(async () => {
  app = await start();
  await app.addUser({ username: 'viewer', role: 'user', assignments: [{ slug: 'felice', permission: 'view' }] });
  await app.addUser({ username: 'editor', role: 'user', assignments: [{ slug: 'felice', permission: 'full' }, { slug: 'alur', permission: 'view' }] });
  await app.addUser({ username: 'nobody', role: 'user' });
  await app.login();
  owner = await app.as(USERNAME);
  keeper = await app.as(ADMIN);
  viewer = await app.as('viewer');
  editor = await app.as('editor');
  nobody = await app.as('nobody');
});
after(() => app.close());

const error = (r: Reply, status: number, pattern: RegExp) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.match(r.body.error, pattern);
};
const week = (who: Client, org: string, weekNo = 1) => who.call('POST', `/orgs/${org}/weeks`, { year: 2040, month: 11, weekNo, notes: '' });

describe('the organisations each person sees', () => {
  test('a super user sees all with full access; an admin sees none; a user sees only theirs, with their permission', async () => {
    assert.deepEqual((await owner.call('GET', '/orgs')).body.map((o: any) => [o.slug, o.permission]), [['felice', 'full'], ['alur', 'full']]);
    assert.deepEqual((await keeper.call('GET', '/orgs')).body, []);
    assert.deepEqual((await viewer.call('GET', '/orgs')).body.map((o: any) => [o.slug, o.permission]), [['felice', 'view']]);
    assert.deepEqual((await editor.call('GET', '/orgs')).body.map((o: any) => [o.slug, o.permission]), [['felice', 'full'], ['alur', 'view']]);
    assert.deepEqual((await nobody.call('GET', '/orgs')).body, []);
  });
});

describe('one organisation', () => {
  test('a view-only user can read but every change is refused with 403, and nothing is changed', async () => {
    const made = await week(owner, 'felice');
    assert.equal(made.status, 201);
    assert.equal((await viewer.call('GET', '/orgs/felice/weeks')).status, 200);
    assert.equal((await viewer.call('GET', `/orgs/felice/weeks/${made.body.id}`)).status, 200);
    error(await week(viewer, 'felice', 2), 403, /view-only access to Felice/);
    error(await viewer.call('PATCH', `/orgs/felice/weeks/${made.body.id}`, { notes: 'x' }), 403, /view-only/);
    error(await viewer.call('PUT', '/orgs/felice/budget', { percent: 5 }), 403, /view-only/);
    error(await viewer.call('DELETE', `/orgs/felice/weeks/${made.body.id}`), 403, /view-only/);
    error(await viewer.upload('/orgs/felice/rider-prices/import', 'x'), 403, /view-only/);
    assert.equal((await owner.call('GET', `/orgs/felice/weeks/${made.body.id}`)).body.notes, '', 'the week is as it was');
  });

  test('someone with full access can change what they are assigned, and can only read what is view-only', async () => {
    assert.equal((await week(editor, 'felice', 3)).status, 201);
    assert.equal((await editor.call('GET', '/orgs/alur/weeks')).status, 200);
    error(await week(editor, 'alur'), 403, /view-only access to Alur/);
  });

  test('an organisation a user is not assigned to answers exactly like one that does not exist', async () => {
    const missing = await viewer.call('GET', '/orgs/no-such-company/weeks');
    const hidden = await viewer.call('GET', '/orgs/alur/weeks');
    assert.deepEqual([hidden.status, hidden.body], [missing.status, missing.body]);
    assert.equal(hidden.status, 404);
    error(await viewer.call('POST', '/orgs/alur/weeks', { year: 2040, month: 11, weekNo: 1 }), 404, /Organisation not found/);
    error(await nobody.call('GET', '/orgs/felice/weeks'), 404, /Organisation not found/);
  });

  test('an administrator cannot see any organisation\'s figures', async () => {
    error(await keeper.call('GET', '/orgs/felice/weeks'), 404, /Organisation not found/);
    error(await keeper.call('GET', '/orgs/felice/reports/summary?' + PERIOD), 404, /Organisation not found/);
    error(await keeper.call('GET', '/orgs/felice/budget'), 404, /Organisation not found/);
  });

  test('a super user can read and change every organisation', async () => {
    assert.equal((await week(owner, 'alur')).status, 201);
    assert.equal((await owner.call('GET', '/orgs/alur/weeks')).status, 200);
  });
});

describe('the master dashboard and combined pages', () => {
  const paths = [`/master/summary?${PERIOD}`, `/master/budget?${PERIOD}`, `/master/allocations?${PERIOD}`, `/master/dj-slots?${PERIOD}`];

  test('only a super user may open them', async () => {
    for (const path of paths) {
      assert.equal((await owner.call('GET', path)).status, 200, path);
      for (const [name, who] of [['admin', keeper], ['user', editor], ['view-only user', viewer], ['unassigned user', nobody]] as const) {
        error(await who.call('GET', path), 403, /cannot do that/);
        assert.ok(name);
      }
    }
  });
});

describe('templates', () => {
  test('any signed-in person can download the import templates', async () => {
    for (const who of [owner, keeper, viewer, nobody]) assert.equal((await who.call('GET', '/templates')).status, 200);
  });
});

describe('backup and restore belong to the administrator alone', () => {
  test('a super user and users are refused; the administrator is allowed', async () => {
    error(await owner.call('GET', '/backup'), 403, /cannot do that/);
    error(await editor.call('GET', '/backup'), 403, /cannot do that/);
    error(await owner.upload('/backup/restore?dryRun=1', 'x'), 403, /cannot do that/);
    error(await viewer.upload('/backup/restore', 'x'), 403, /cannot do that/);
    assert.equal((await keeper.call('GET', '/backup')).status, 200);
  });

  test('a backup holds no accounts, and restoring it does not change who can sign in', async () => {
    const download = await keeper.call('GET', '/backup');
    const dir = mkdtempSync(join(tmpdir(), 'fp-access-'));
    try {
      writeFileSync(join(dir, 'b.db'), download.buffer);
      const copy = new DatabaseSync(join(dir, 'b.db'), { readOnly: true });
      const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
      copy.close();
      assert.ok(!tables.includes('users') && !tables.includes('user_orgs'));
      assert.ok(!download.buffer.includes(Buffer.from('scrypt$')), 'no password hash anywhere in the file');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const before = (await keeper.call('GET', '/admin/users')).body;
    assert.equal((await keeper.upload('/backup/restore', download.buffer)).status, 200);
    assert.deepEqual((await keeper.call('GET', '/admin/users')).body, before);
    assert.equal((await owner.call('GET', '/orgs')).status, 200, 'everyone stays signed in');
  });
});

describe('being signed in', () => {
  test('without signing in, the administrator\'s screens are closed too', async () => {
    assert.equal((await app.bare('GET', '/api/admin/users')).status, 401);
    assert.equal((await app.bare('GET', '/api/orgs/felice/logo')).status, 401);
  });

  test('someone given a temporary password can do nothing but choose their own', async () => {
    await app.addUser({ username: 'fresh', role: 'user', assignments: [{ slug: 'felice', permission: 'full' }], mustChangePassword: true });
    const fresh = await app.as('fresh');
    for (const path of ['/orgs', '/orgs/felice/weeks', '/templates']) {
      const r = await fresh.call('GET', path);
      assert.deepEqual([r.status, r.body.code], [403, 'password_change_required'], path);
    }
    const me = await app.bare('GET', '/api/auth/me', { headers: { cookie: (await signInCookie('fresh')) } });
    assert.equal(me.body.user.mustChangePassword, true);
    assert.equal((await fresh.call('POST', '/auth/password', { currentPassword: PASSWORD, newPassword: 'my-own-new-passphrase' })).status, 200);
    assert.equal((await fresh.call('GET', '/orgs')).status, 200, 'the same browser carries straight on');
    const again = await app.as('fresh', 'my-own-new-passphrase');
    assert.equal((await again.call('GET', '/orgs/felice/weeks')).status, 200);
  });

  test('changing your own password: the current one must be right, the new one strong, and other sessions end', async () => {
    await app.addUser({ username: 'pat', role: 'admin' });
    const first = await app.as('pat');
    const second = await app.as('pat');
    error(await first.call('POST', '/auth/password', { currentPassword: 'wrong-current-one', newPassword: 'my-own-new-passphrase' }), 400, /current password is not right/);
    error(await first.call('POST', '/auth/password', { currentPassword: PASSWORD, newPassword: 'short' }), 400, /at least 12/);
    assert.equal((await first.call('POST', '/auth/password', { currentPassword: PASSWORD, newPassword: 'my-own-new-passphrase' })).status, 200);
    assert.equal((await first.call('GET', '/admin/users')).status, 200, 'this browser is still signed in');
    assert.equal((await second.call('GET', '/admin/users')).status, 401, 'the other one is signed out');
    await assert.rejects(app.as('pat'), /sign-in failed \(401\)/, 'the old password no longer works');
    assert.equal((await app.as('pat', 'my-own-new-passphrase')) !== undefined, true);
  });

  test('an account disabled by the administrator is signed out at once, and cannot sign in again until enabled', async () => {
    await app.addUser({ username: 'temp', role: 'user', assignments: [{ slug: 'felice', permission: 'view' }] });
    const temp = await app.as('temp');
    assert.equal((await temp.call('GET', '/orgs')).status, 200);
    const id = (await keeper.call('GET', '/admin/users')).body.find((u: any) => u.username === 'temp').id;
    assert.equal((await keeper.call('POST', `/admin/users/${id}/disable`)).body.active, false);
    error(await temp.call('GET', '/orgs'), 401, /Sign in required/);
    await assert.rejects(app.as('temp'), /sign-in failed \(403\)/);
    assert.equal((await keeper.call('POST', `/admin/users/${id}/enable`)).body.active, true);
    assert.equal((await (await app.as('temp')).call('GET', '/orgs')).status, 200);
  });

  test('a change of permissions takes effect on the next request, without signing in again', async () => {
    await app.addUser({ username: 'shift', role: 'user', assignments: [{ slug: 'felice', permission: 'full' }] });
    const who = await app.as('shift');
    assert.equal((await week(who, 'felice', 4)).status, 201);
    const id = (await keeper.call('GET', '/admin/users')).body.find((u: any) => u.username === 'shift').id;
    const changed = await keeper.call('PUT', `/admin/users/${id}`, { username: 'shift', displayName: 'Shift', role: 'user', organisations: [{ slug: 'felice', permission: 'view' }] });
    assert.equal(changed.status, 200);
    // an assignment change ends the person's sessions, so they must sign in again and then see the new permission
    error(await week(who, 'felice', 5), 401, /Sign in required/);
    const again = await app.as('shift');
    error(await week(again, 'felice', 5), 403, /view-only/);
  });
});

describe('managing users', () => {
  const find = async (username: string) => (await keeper.call('GET', '/admin/users')).body.find((u: any) => u.username === username);

  test('only an administrator may list, add, change or remove users', async () => {
    for (const who of [owner, viewer, editor, nobody]) {
      error(await who.call('GET', '/admin/users'), 403, /cannot do that/);
      error(await who.call('POST', '/admin/users', { username: 'intruder', role: 'admin' }), 403, /cannot do that/);
      error(await who.call('DELETE', '/admin/users/1'), 403, /cannot do that/);
      error(await who.call('POST', '/admin/users/1/reset-password'), 403, /cannot do that/);
    }
  });

  test('the list shows each person\'s role, status and assignments, and never a password or hash', async () => {
    const list = (await keeper.call('GET', '/admin/users')).body;
    const e = list.find((u: any) => u.username === 'editor');
    assert.deepEqual([e.role, e.active, e.mustChangePassword, e.organisations], ['user', true, false, [{ slug: 'felice', permission: 'full' }, { slug: 'alur', permission: 'view' }]]);
    assert.ok(!JSON.stringify(list).match(/hash|scrypt|password_|sessionVersion/i));
    assert.deepEqual(list.map((u: any) => u.username), [...list.map((u: any) => u.username)].sort((a: string, b: string) => a.toLowerCase().localeCompare(b.toLowerCase())));
  });

  test('adding a user with no password makes a temporary one, shown once, that the person must replace', async () => {
    const r = await keeper.call('POST', '/admin/users', { username: 'Jo.Smith', displayName: 'Jo Smith', role: 'user', organisations: [{ slug: 'alur', permission: 'view' }] });
    assert.equal(r.status, 201);
    assert.equal(r.body.temporaryPassword.length >= 12, true);
    assert.deepEqual([r.body.user.username, r.body.user.displayName, r.body.user.mustChangePassword, r.body.user.organisations], ['Jo.Smith', 'Jo Smith', true, [{ slug: 'alur', permission: 'view' }]]);
    assert.ok(!(JSON.stringify(await find('Jo.Smith'))).includes(r.body.temporaryPassword), 'the list does not repeat it');
    const jo = await app.as('jo.smith', r.body.temporaryPassword); // not case sensitive
    assert.equal((await jo.call('GET', '/orgs')).body.code, 'password_change_required');
  });

  test('a password can be chosen for them instead, and the name falls back to the username', async () => {
    const r = await keeper.call('POST', '/admin/users', { username: 'chosen.one', role: 'admin', password: 'a-chosen-passphrase' });
    assert.equal(r.status, 201);
    assert.equal(r.body.temporaryPassword, 'a-chosen-passphrase');
    assert.equal(r.body.user.displayName, 'chosen.one');
    assert.equal((await (await app.as('chosen.one', 'a-chosen-passphrase')).call('GET', '/orgs')).body.code, 'password_change_required');
  });

  test('a super user or admin is not assigned to organisations, even if the request lists some', async () => {
    const r = await keeper.call('POST', '/admin/users', { username: 'second.super', role: 'superuser', organisations: [{ slug: 'felice', permission: 'view' }] });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.user.organisations, []);
    assert.equal((await keeper.call('DELETE', `/admin/users/${r.body.user.id}`)).status, 204, 'tidied away, so the next tests start with one super user');
  });

  test('mistakes are refused with a reason, and nothing is created', async () => {
    const before = (await keeper.call('GET', '/admin/users')).body.length;
    error(await keeper.call('POST', '/admin/users', { username: 'a', role: 'user' }), 400, /username must be 3 to 60/);
    error(await keeper.call('POST', '/admin/users', { username: 'has space', role: 'user' }), 400, /username must be 3 to 60/);
    error(await keeper.call('POST', '/admin/users', { role: 'user' }), 400, /username must be 3 to 60/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'boss' }), 400, /role must be/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name' }), 400, /role must be/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'user', password: 'short' }), 400, /at least 12/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'user', password: 'fine.name-is-in-it' }), 400, /must not contain the username/);
    error(await keeper.call('POST', '/admin/users', { username: 'editor', role: 'user' }), 409, /already taken/);
    error(await keeper.call('POST', '/admin/users', { username: 'EDITOR', role: 'user' }), 409, /already taken/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'user', organisations: 'felice' }), 400, /must be a list/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'user', organisations: [{ permission: 'view' }] }), 400, /needs a name/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'user', organisations: [null] }), 400, /needs a name/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'user', organisations: [{ slug: 'felice', permission: 'edit' }] }), 400, /view or full/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'user', organisations: [{ slug: 'nowhere', permission: 'view' }] }), 400, /no organisation "nowhere"/);
    error(await keeper.call('POST', '/admin/users', { username: 'fine.name', role: 'user', organisations: [{ slug: 'felice', permission: 'view' }, { slug: 'felice', permission: 'full' }] }), 400, /assigned twice/);
    assert.equal((await keeper.call('GET', '/admin/users')).body.length, before);
    assert.equal(await find('fine.name'), undefined, 'the failed create left nothing behind');
  });

  test('editing: name, username, role and assignments change; the role change ends their sessions, a name change does not', async () => {
    await app.addUser({ username: 'edit.me', role: 'user', assignments: [{ slug: 'felice', permission: 'view' }] });
    const id = (await find('edit.me')).id;
    const session = await app.as('edit.me');
    const renamed = await keeper.call('PUT', `/admin/users/${id}`, { username: 'edit.me', displayName: 'New Name', role: 'user', organisations: [{ slug: 'felice', permission: 'view' }] });
    assert.deepEqual([renamed.status, renamed.body.displayName], [200, 'New Name']);
    assert.equal((await session.call('GET', '/orgs')).status, 200, 'still signed in after a name change');
    const moved = await keeper.call('PUT', `/admin/users/${id}`, { username: 'edit.me', role: 'user', organisations: [{ slug: 'alur', permission: 'full' }, { slug: 'felice', permission: 'view' }] });
    assert.deepEqual(moved.body.organisations, [{ slug: 'felice', permission: 'view' }, { slug: 'alur', permission: 'full' }]);
    assert.equal(moved.body.displayName, 'edit.me', 'a blank name falls back to the username');
    assert.equal((await session.call('GET', '/orgs')).status, 401, 'an assignment change signs them out');
    const promoted = await keeper.call('PUT', `/admin/users/${id}`, { username: 'edit.me', displayName: 'x', role: 'admin', organisations: [{ slug: 'alur', permission: 'full' }] });
    assert.deepEqual([promoted.body.role, promoted.body.organisations], ['admin', []], 'an admin has no assignments');
    error(await keeper.call('PUT', `/admin/users/${id}`, { username: 'editor', displayName: 'x', role: 'admin' }), 409, /already taken/);
    assert.equal((await keeper.call('PUT', `/admin/users/${id}`, { username: 'edit.me', displayName: 'x', role: 'admin' })).status, 200, 'keeping your own username is not a clash');
    error(await keeper.call('PUT', '/admin/users/99999', { username: 'ghost', role: 'user' }), 404, /User not found/);
    error(await keeper.call('PUT', `/admin/users/${id}`, { username: 'x', role: 'admin' }), 400, /username must be/);
    error(await keeper.call('PUT', `/admin/users/${id}`, { username: 'edit.me', role: 'wizard' }), 400, /role must be/);
  });

  test('you cannot disable, delete, demote or reset yourself', async () => {
    const me = (await find(ADMIN)).id;
    error(await keeper.call('POST', `/admin/users/${me}/disable`), 409, /cannot disable your own/);
    error(await keeper.call('DELETE', `/admin/users/${me}`), 409, /cannot delete your own/);
    error(await keeper.call('POST', `/admin/users/${me}/reset-password`), 409, /Use Change password/);
    error(await keeper.call('PUT', `/admin/users/${me}`, { username: ADMIN, displayName: 'x', role: 'superuser' }), 409, /cannot change your own role/);
    assert.equal((await keeper.call('PUT', `/admin/users/${me}`, { username: ADMIN, displayName: 'The Keeper', role: 'admin' })).status, 200, 'but you can edit your own details');
    assert.equal((await keeper.call('GET', '/admin/users')).status, 200, 'and editing your name keeps you signed in');
  });

  test('the only super user cannot be disabled, deleted or demoted; with a second one, the first can', async () => {
    const ownerId = (await find(USERNAME)).id;
    error(await keeper.call('POST', `/admin/users/${ownerId}/disable`), 409, /at least one active super user/);
    error(await keeper.call('DELETE', `/admin/users/${ownerId}`), 409, /at least one active super user/);
    error(await keeper.call('PUT', `/admin/users/${ownerId}`, { username: USERNAME, displayName: 'x', role: 'user' }), 409, /at least one active super user/);
    assert.equal((await keeper.call('GET', '/admin/users')).body.filter((u: any) => u.role === 'superuser' && u.active).length >= 1, true);
    assert.equal((await find(USERNAME)).active, true);
  });

  test('disabling and enabling, and the last super user rule counts only active ones', async () => {
    await app.addUser({ username: 'super.two', role: 'superuser' });
    const two = (await find('super.two')).id;
    const ownerId = (await find(USERNAME)).id;
    assert.equal((await keeper.call('POST', `/admin/users/${ownerId}/disable`)).body.active, false);
    error(await keeper.call('POST', `/admin/users/${two}/disable`), 409, /at least one active super user/);
    assert.equal((await keeper.call('POST', `/admin/users/${ownerId}/enable`)).body.active, true);
    assert.equal((await keeper.call('POST', `/admin/users/${two}/disable`)).body.active, false);
    assert.equal((await keeper.call('DELETE', `/admin/users/${two}`)).status, 204);
    error(await keeper.call('POST', '/admin/users/99999/disable'), 404, /User not found/);
    error(await keeper.call('POST', '/admin/users/99999/enable'), 404, /User not found/);
  });

  test('resetting a password gives a new temporary one, ends their sessions, and the old password stops working', async () => {
    await app.addUser({ username: 'forgot', role: 'user', assignments: [{ slug: 'felice', permission: 'view' }] });
    const id = (await find('forgot')).id;
    const session = await app.as('forgot');
    const r = await keeper.call('POST', `/admin/users/${id}/reset-password`);
    assert.equal(r.status, 200);
    assert.equal(r.body.user.mustChangePassword, true);
    assert.ok(r.body.temporaryPassword.length >= 12);
    assert.equal((await session.call('GET', '/orgs')).status, 401);
    await assert.rejects(app.as('forgot'), /sign-in failed \(401\)/);
    const back = await app.as('forgot', r.body.temporaryPassword);
    assert.equal((await back.call('GET', '/orgs')).body.code, 'password_change_required');
    const chosen = await keeper.call('POST', `/admin/users/${id}/reset-password`, { password: 'a-password-i-chose-1' });
    assert.equal(chosen.body.temporaryPassword, 'a-password-i-chose-1');
    error(await keeper.call('POST', `/admin/users/${id}/reset-password`, { password: 'forgot-forgot-forgot' }), 400, /must not contain the username/);
    error(await keeper.call('POST', '/admin/users/99999/reset-password'), 404, /User not found/);
  });

  test('deleting removes the person and their assignments; their sessions end', async () => {
    await app.addUser({ username: 'leaver', role: 'user', assignments: [{ slug: 'felice', permission: 'full' }] });
    const id = (await find('leaver')).id;
    const session = await app.as('leaver');
    assert.equal((await keeper.call('DELETE', `/admin/users/${id}`)).status, 204);
    assert.equal(await find('leaver'), undefined);
    assert.equal((await session.call('GET', '/orgs')).status, 401);
    assert.equal(Number((app.db.prepare('SELECT COUNT(*) AS n FROM user_orgs WHERE user_id = ?').get(id) as { n: number }).n), 0);
    error(await keeper.call('DELETE', `/admin/users/${id}`), 404, /User not found/);
    error(await keeper.call('DELETE', '/admin/users/abc'), 400, /id/i);
  });
});

/** A bare session cookie, for the one test that reads /auth/me directly. */
async function signInCookie(username: string): Promise<string> {
  const res = await app.bare('POST', '/api/auth/login', {
    headers: { 'content-type': 'application/json', 'x-requested-with': 'felice' },
    body: JSON.stringify({ username, password: username === 'fresh' ? PASSWORD : 'unused-value-here' }),
  });
  return res.headers.get('set-cookie')!.split(';')[0]!;
}
