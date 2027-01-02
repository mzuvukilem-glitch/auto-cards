// Reading and validating the server's settings.
import assert from 'node:assert/strict';
import { isAbsolute, resolve } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { backupDir, dbPath, loadServerConfig } from '../src/config.ts';

const KEYS = ['DB_PATH', 'SESSION_SECRET', 'PORT', 'HOST', 'COOKIE_SECURE', 'TRUST_PROXY', 'BACKUP_DIR'] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
const good = () => {
  process.env.SESSION_SECRET = 'x'.repeat(32);
};

describe('dbPath', () => {
  const serverDir = resolve(import.meta.dirname, '..');

  test('defaults to server/data/planner.db whatever folder the command was started from', () => {
    assert.equal(dbPath(), resolve(serverDir, 'data/planner.db'));
  });

  test('a relative path starts in the server folder', () => {
    process.env.DB_PATH = './elsewhere/my.db';
    assert.equal(dbPath(), resolve(serverDir, 'elsewhere/my.db'));
  });

  test('an absolute path is used as given', () => {
    const abs = resolve('/var/lib/planner.db');
    process.env.DB_PATH = abs;
    assert.ok(isAbsolute(abs));
    assert.equal(dbPath(), abs);
  });

  test('":memory:" is passed through untouched', () => {
    process.env.DB_PATH = ':memory:';
    assert.equal(dbPath(), ':memory:');
  });
});

describe('backupDir', () => {
  const serverDir = resolve(import.meta.dirname, '..');
  test('defaults to server/backups', () => {
    assert.equal(backupDir(), resolve(serverDir, 'backups'));
  });
  test('a relative BACKUP_DIR starts in the server folder, an absolute one is used as given', () => {
    process.env.BACKUP_DIR = './saved';
    assert.equal(backupDir(), resolve(serverDir, 'saved'));
    const abs = resolve('/data/backups');
    process.env.BACKUP_DIR = abs;
    assert.equal(backupDir(), abs);
  });
});
describe('loadServerConfig', () => {
  test('reads the settings, with local-only defaults', () => {
    good();
    assert.deepEqual(loadServerConfig(), {
      port: 4000,
      host: '127.0.0.1',
      sessionSecret: 'x'.repeat(32),
      cookieSecure: false,
      trustProxy: 0,
    });
  });

  test('PORT, HOST and COOKIE_SECURE are honoured; only the exact word "true" turns secure cookies on', () => {
    good();
    process.env.PORT = '8080';
    process.env.HOST = '0.0.0.0';
    process.env.COOKIE_SECURE = 'true';
    assert.deepEqual([loadServerConfig().port, loadServerConfig().host, loadServerConfig().cookieSecure], [8080, '0.0.0.0', true]);
    process.env.COOKIE_SECURE = 'yes';
    assert.equal(loadServerConfig().cookieSecure, false);
  });

  test('it refuses to start without a strong session secret, and no longer asks for a shared password', () => {
    assert.throws(loadServerConfig, /SESSION_SECRET must be set and at least 32/);
    process.env.SESSION_SECRET = 'x'.repeat(31);
    assert.throws(loadServerConfig, /SESSION_SECRET/);
    process.env.SESSION_SECRET = 'x'.repeat(32);
    assert.doesNotThrow(loadServerConfig);
  });

  test('a PORT that is not a whole number from 1 to 65535 is refused', () => {
    good();
    for (const bad of ['abc', '0', '65536', '40.5', '-1']) {
      process.env.PORT = bad;
      assert.throws(loadServerConfig, /PORT must be a whole number between 1 and 65535/, `PORT=${bad}`);
    }
    process.env.PORT = '65535';
    assert.equal(loadServerConfig().port, 65535);
  });
});
describe('TRUST_PROXY', () => {
  test('is the number of reverse proxies in front of the app, 0 when not set', () => {
    good();
    assert.equal(loadServerConfig().trustProxy, 0);
    process.env.TRUST_PROXY = '1';
    assert.equal(loadServerConfig().trustProxy, 1);
    process.env.TRUST_PROXY = '10';
    assert.equal(loadServerConfig().trustProxy, 10);
  });
  test('anything but a whole number from 0 to 10 is refused', () => {
    good();
    for (const bad of ['true', '-1', '1.5', '11', 'abc']) {
      process.env.TRUST_PROXY = bad;
      assert.throws(loadServerConfig, /TRUST_PROXY must be a whole number between 0 and 10/, `TRUST_PROXY=${bad}`);
    }
  });
});
