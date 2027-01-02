// Each company has its brand colour: Felice turquoise, Alur deep plum. Databases made before that keep working.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { listOrganisations, openDb } from '../src/db.ts';

const colours = (db: DatabaseSync) => Object.fromEntries(listOrganisations(db).map((o) => [o.slug, o.color]));

describe('company colours', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fp-colours-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('a new database gives Felice turquoise and Alur deep plum', () => {
    assert.deepEqual(colours(openDb(':memory:')), { felice: '#0b8a8f', alur: '#5b1f52' });
  });

  test('a company still on its old default colour moves to the new one when the app starts on that database', () => {
    const path = join(dir, 'old.db');
    const first = openDb(path);
    first.exec("UPDATE organisations SET color = '#4338ca' WHERE slug = 'felice'");
    first.exec("UPDATE organisations SET color = '#0f766e' WHERE slug = 'alur'");
    first.exec('PRAGMA user_version = 0'); // a database from before the seeding was recorded
    first.close();
    const second = openDb(path);
    try {
      assert.deepEqual(colours(second), { felice: '#0b8a8f', alur: '#5b1f52' });
    } finally {
      second.close();
    }
  });

  test('a colour that was set by hand is left alone', () => {
    const path = join(dir, 'custom.db');
    const first = openDb(path);
    first.exec("UPDATE organisations SET color = '#123456' WHERE slug = 'felice'");
    first.exec("UPDATE organisations SET color = '#4338ca' WHERE slug = 'alur'"); // Alur's old default was another colour, so this is a custom one
    first.close();
    const second = openDb(path);
    try {
      assert.deepEqual(colours(second), { felice: '#123456', alur: '#4338ca' });
    } finally {
      second.close();
    }
  });
});
