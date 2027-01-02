// The user store: passwords, usernames, the rules that keep an administrator and a super user, and the first accounts.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openDb } from '../src/db.ts';
import { bootstrapUsers, createUserStore, generatePassword, hashPassword, passwordProblem, validUsername, verifyPassword, type NewUser } from '../src/users.ts';
import './support.ts'; // lowers the password hashing cost for the tests

const person = (over: Partial<NewUser> = {}): NewUser => ({
  username: 'pat',
  displayName: 'Pat',
  role: 'user',
  passwordHash: 'scrypt$1$8$1$x$y',
  mustChangePassword: false,
  assignments: [],
  ...over,
});
const store = () => createUserStore(openDb(':memory:'));

describe('passwords', () => {
  test('a password is stored as a salted hash, different each time, and only the right one verifies', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    assert.match(a, /^scrypt\$\d+\$8\$1\$[\w-]+\$[\w-]+$/);
    assert.notEqual(a, b);
    assert.ok(!a.includes('correct'));
    assert.equal(await verifyPassword('correct horse battery', a), true);
    assert.equal(await verifyPassword('correct horse batterx', a), false);
    assert.equal(await verifyPassword('', a), false);
  });

  test('anything that is not one of our hashes never verifies', async () => {
    for (const stored of ['', 'plain-text', 'md5$1$2$3$4$5', 'scrypt$1024$8$1$salt', 'scrypt$$8$1$a$b', 'scrypt$3$8$1$c2FsdA$aGFzaA', 'scrypt$1024$1048576$1$c2FsdA$aGFzaA']) assert.equal(await verifyPassword('x', stored), false, stored);
  });

  test('the cost is stored in the hash, so a hash made at another cost still verifies', async () => {
    const before = process.env.PASSWORD_HASH_COST;
    try {
      process.env.PASSWORD_HASH_COST = '11';
      const high = await hashPassword('another passphrase here');
      assert.match(high, /^scrypt\$2048\$/);
      process.env.PASSWORD_HASH_COST = '10';
      assert.equal(await verifyPassword('another passphrase here', high), true);
      delete process.env.PASSWORD_HASH_COST;
      assert.match(await hashPassword('x'), /^scrypt\$32768\$/, 'the default is 2^15');
    } finally {
      process.env.PASSWORD_HASH_COST = before;
    }
  });

  test('generated passwords are long, url-safe and different each time', () => {
    const a = generatePassword();
    assert.match(a, /^[\w-]{16}$/);
    assert.notEqual(a, generatePassword());
    assert.equal(passwordProblem(a, 'pat'), null);
  });

  test('the password rules', () => {
    assert.equal(passwordProblem('a-fine-passphrase', 'pat'), null);
    assert.match(passwordProblem('short', 'pat')!, /at least 12/);
    assert.equal(passwordProblem('123456789012', 'pat'), null, '12 is enough');
    assert.match(passwordProblem('12345678901', 'pat')!, /at least 12/);
    assert.equal(passwordProblem('x'.repeat(200), 'pat'), null);
    assert.match(passwordProblem('x'.repeat(201), 'pat')!, /200 characters or fewer/);
    assert.match(passwordProblem('my PAT password', 'pat')!, /must not contain the username/);
    assert.match(passwordProblem(undefined, 'pat')!, /must be text/);
    assert.match(passwordProblem(123456789012, 'pat')!, /must be text/);
  });
});

describe('usernames', () => {
  test('3 to 60 letters, digits and . _ @ -, with spaces around trimmed', () => {
    assert.equal(validUsername('  sam.jones@x-y_z  '), 'sam.jones@x-y_z');
    assert.equal(validUsername('abc'), 'abc');
    assert.equal(validUsername('a'.repeat(60)), 'a'.repeat(60));
    for (const bad of ['ab', 'a'.repeat(61), 'has space', 'semi;colon', "quote'", 'ünï', '', undefined, 5, null]) {
      assert.throws(() => validUsername(bad), /username must be 3 to 60/, String(bad));
    }
  });
});

describe('the store', () => {
  test('creates, finds (not case sensitive), lists in name order, counts', () => {
    const users = store();
    assert.equal(users.count(), 0);
    const b = users.create(person({ username: 'Bea', displayName: 'Bea B' }));
    users.create(person({ username: 'al' + 'ex' }));
    assert.equal(users.count(), 2);
    assert.equal(users.findByUsername('BEA')!.id, b.id);
    assert.equal(users.findByUsername('nobody'), undefined);
    assert.equal(users.find(999), undefined);
    assert.deepEqual(users.list().map((u) => u.username), ['alex', 'Bea']);
    assert.equal(b.active, true);
    assert.equal(Object.keys(users.list()[0]!).some((k) => /hash|version/i.test(k)), false, 'the list carries neither hash nor version');
    assert.throws(() => users.create(person({ username: 'BEA' })), /already taken/);
  });

  test('only a "user" keeps assignments, listed in the organisations\' order', () => {
    const users = store();
    const u = users.create(person({ assignments: [{ slug: 'alur', permission: 'full' }, { slug: 'felice', permission: 'view' }] }));
    assert.deepEqual(users.assignmentsOf(u.id), [{ slug: 'felice', permission: 'view' }, { slug: 'alur', permission: 'full' }]);
    const a = users.create(person({ username: 'boss', role: 'admin', assignments: [{ slug: 'alur', permission: 'full' }] }));
    assert.deepEqual(users.assignmentsOf(a.id), []);
    assert.throws(() => users.create(person({ username: 'bad', assignments: [{ slug: 'nowhere', permission: 'view' }] })), /no organisation "nowhere"/);
    assert.equal(users.findByUsername('bad'), undefined, 'the failed create is undone entirely');
    assert.throws(() => users.create(person({ username: 'bad', assignments: [{ slug: 'alur', permission: 'view' }, { slug: 'alur', permission: 'full' }] })), /assigned twice/);
  });

  test('the session version rises on a password change, disabling, enabling and a change of role or assignments, but not a rename', () => {
    const users = store();
    const u = users.create(person({ assignments: [{ slug: 'felice', permission: 'view' }] }));
    const start = u.sessionVersion;
    const version = () => users.find(u.id)!.sessionVersion - start;
    users.update(u.id, { username: 'pat', displayName: 'Patricia', role: 'user', assignments: [{ slug: 'felice', permission: 'view' }] });
    assert.equal(version(), 0, 'rename');
    users.update(u.id, { username: 'pat2', displayName: 'Patricia', role: 'user', assignments: [{ slug: 'felice', permission: 'view' }] });
    assert.equal(version(), 0, 'new username');
    users.update(u.id, { username: 'pat2', displayName: 'Patricia', role: 'user', assignments: [{ slug: 'felice', permission: 'full' }] });
    assert.equal(version(), 1, 'permission changed');
    users.update(u.id, { username: 'pat2', displayName: 'Patricia', role: 'user', assignments: [{ slug: 'felice', permission: 'full' }, { slug: 'alur', permission: 'view' }] });
    assert.equal(version(), 2, 'organisation added');
    users.setPassword(u.id, 'scrypt$1$8$1$a$b', true);
    assert.deepEqual([version(), users.find(u.id)!.mustChangePassword], [3, true]);
    users.setPassword(u.id, 'scrypt$1$8$1$a$b', false);
    users.setActive(u.id, false);
    users.setActive(u.id, true);
    assert.equal(version(), 6);
  });

  test('records the last sign-in', () => {
    const users = store();
    const u = users.create(person());
    assert.equal(u.lastSignIn, null);
    users.recordSignIn(u.id);
    assert.match(users.find(u.id)!.lastSignIn!, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  });

  test('operations on someone who does not exist are 404s', () => {
    const users = store();
    assert.throws(() => users.update(5, { username: 'x', displayName: 'x', role: 'user', assignments: [] }), /User not found/);
    assert.throws(() => users.setActive(5, false), /User not found/);
    assert.throws(() => users.setPassword(5, 'h', false), /User not found/);
    assert.throws(() => users.delete(5), /User not found/);
  });

  test('deleting removes the assignments with the person', () => {
    const db = openDb(':memory:');
    const users = createUserStore(db);
    const u = users.create(person({ assignments: [{ slug: 'felice', permission: 'view' }] }));
    users.delete(u.id);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM user_orgs').get() as { n: number }).n), 0);
  });
});

describe('an administrator and a super user always remain', () => {
  for (const [role, label] of [['admin', 'admin'], ['superuser', 'super user']] as const) {
    test(`the last active ${label} cannot be disabled, deleted or given another role`, () => {
      const users = store();
      const only = users.create(person({ username: 'only', role }));
      const message = new RegExp(`at least one active ${label}`);
      assert.throws(() => users.setActive(only.id, false), message);
      assert.throws(() => users.delete(only.id), message);
      assert.throws(() => users.update(only.id, { username: 'only', displayName: 'x', role: 'user', assignments: [] }), message);
      assert.equal(users.find(only.id)!.active, true);
      assert.equal(users.find(only.id)!.role, role);
    });

    test(`with a second active ${label} the first can go; disabled ones do not count`, () => {
      const users = store();
      const first = users.create(person({ username: 'first', role }));
      const second = users.create(person({ username: 'second', role }));
      users.setActive(first.id, false);
      assert.throws(() => users.setActive(second.id, false), new RegExp(`at least one active ${label}`), 'the disabled one does not count');
      users.setActive(first.id, true);
      users.delete(second.id);
      assert.throws(() => users.delete(first.id), new RegExp(`at least one active ${label}`));
    });

    test(`a disabled ${label} can be deleted or changed freely, and a ${label} can change role while another remains`, () => {
      const users = store();
      users.create(person({ username: 'stays', role }));
      const other = users.create(person({ username: 'other', role }));
      users.update(other.id, { username: 'other', displayName: 'x', role: 'user', assignments: [] });
      assert.equal(users.find(other.id)!.role, 'user');
      const gone = users.create(person({ username: 'gone', role }));
      users.setActive(gone.id, false);
      users.setActive(gone.id, false); // already disabled: nothing to protect
      users.update(gone.id, { username: 'gone', displayName: 'x', role: 'user', assignments: [] });
      users.delete(gone.id);
      assert.equal(users.findByUsername('gone'), undefined);
    });
  }

  test('an ordinary user can be removed at any time', () => {
    const users = store();
    const u = users.create(person());
    users.setActive(u.id, false);
    users.delete(u.id);
    assert.equal(users.count(), 0);
  });
});

describe('the first accounts', () => {
  test('are made from the settings when there are no users, and must choose their own password at first sign-in', async () => {
    const db = openDb(':memory:');
    const made = await bootstrapUsers(db, {
      BOOTSTRAP_SUPERUSER_USERNAME: 'first.super',
      BOOTSTRAP_SUPERUSER_PASSWORD: 'temporary-passphrase-1',
      BOOTSTRAP_ADMIN_USERNAME: 'first.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'temporary-passphrase-2',
    });
    assert.deepEqual(made, ['first.super (superuser)', 'first.admin (admin)']);
    const users = createUserStore(db);
    const s = users.findByUsername('first.super')!;
    assert.deepEqual([s.role, s.mustChangePassword, s.displayName], ['superuser', true, 'first.super']);
    assert.equal(await verifyPassword('temporary-passphrase-1', s.passwordHash), true);
    assert.equal(users.findByUsername('first.admin')!.role, 'admin');
  });

  test('either one alone is fine, and with neither nothing is made', async () => {
    const onlyAdmin = openDb(':memory:');
    assert.deepEqual(await bootstrapUsers(onlyAdmin, { BOOTSTRAP_ADMIN_USERNAME: 'a.dmin', BOOTSTRAP_ADMIN_PASSWORD: 'temporary-passphrase-2' }), ['a.dmin (admin)']);
    assert.deepEqual(await bootstrapUsers(openDb(':memory:'), {}), []);
    assert.deepEqual(await bootstrapUsers(openDb(':memory:'), { SOMETHING_ELSE: 'x' }), []);
  });

  test('are never made once anyone exists, so the settings cannot add accounts later or change a password', async () => {
    const db = openDb(':memory:');
    createUserStore(db).create(person());
    assert.deepEqual(await bootstrapUsers(db, { BOOTSTRAP_SUPERUSER_USERNAME: 'intruder', BOOTSTRAP_SUPERUSER_PASSWORD: 'temporary-passphrase-1' }), []);
    assert.equal(createUserStore(db).count(), 1);
  });

  test('a missing or weak password, or a bad name, stops the start-up with a message that names the setting', async () => {
    const run = (env: Record<string, string>) => bootstrapUsers(openDb(':memory:'), env);
    await assert.rejects(run({ BOOTSTRAP_ADMIN_USERNAME: 'a.dmin', BOOTSTRAP_ADMIN_PASSWORD: 'short' }), /BOOTSTRAP_ADMIN_PASSWORD: The password must be at least 12/);
    await assert.rejects(run({ BOOTSTRAP_ADMIN_USERNAME: 'a.dmin' }), /BOOTSTRAP_ADMIN_PASSWORD: The password must be text/);
    await assert.rejects(run({ BOOTSTRAP_SUPERUSER_PASSWORD: 'temporary-passphrase-1' }), /username must be 3 to 60/);
    await assert.rejects(run({ BOOTSTRAP_SUPERUSER_USERNAME: 'x y', BOOTSTRAP_SUPERUSER_PASSWORD: 'temporary-passphrase-1' }), /username must be 3 to 60/);
    await assert.rejects(run({ BOOTSTRAP_SUPERUSER_USERNAME: 'chris', BOOTSTRAP_SUPERUSER_PASSWORD: 'chris-chris-chris' }), /must not contain the username/);
  });
});
