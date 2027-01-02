// The administrator adds and restyles organisations, and gives them logos. A new organisation works at once, with no restart.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { openDb } from '../src/db.ts';
import { createOrganisationStore, imageType, slugOf } from '../src/organisations.ts';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADMIN, fakeWebDist, start, USERNAME, type Client, type Reply, type Running } from './support.ts';

let app: Running;
let owner: Client;
let keeper: Client;
let viewer: Client;
let outsider: Client;

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(200, 3)]);

before(async () => {
  app = await start();
  await app.addUser({ username: 'viewer', role: 'user', assignments: [{ slug: 'felice', permission: 'view' }] });
  await app.addUser({ username: 'outsider', role: 'user', assignments: [{ slug: 'alur', permission: 'view' }] });
  owner = await app.as(USERNAME);
  keeper = await app.as(ADMIN);
  viewer = await app.as('viewer');
  outsider = await app.as('outsider');
});
after(() => app.close());

const error = (r: Reply, status: number, pattern: RegExp) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.match(r.body.error, pattern);
};
const create = (body: Record<string, unknown>) => keeper.call('POST', '/admin/organisations', body);

describe('adding an organisation', () => {
  test('needs a name and a brand colour; the address is made from the name', async () => {
    const r = await create({ name: '  Moonlight Events ', color: '#1F3A5F' });
    assert.equal(r.status, 201);
    assert.deepEqual([r.body.slug, r.body.name, r.body.color, r.body.linkColor, r.body.hasLogo], ['moonlight-events', 'Moonlight Events', '#1f3a5f', null, false]);
    assert.ok(r.body.id > 2);
  });

  test('it is usable straight away, by the people who may open it and nobody else', async () => {
    await create({ name: 'Brand New', color: '#7a1f3d', linkColor: '#0b5cad' });
    assert.deepEqual((await owner.call('GET', '/orgs')).body.map((o: any) => o.slug), ['felice', 'alur', 'moonlight-events', 'brand-new']);
    assert.equal((await owner.call('GET', '/orgs')).body.at(-1).linkColor, '#0b5cad');
    assert.equal((await owner.call('POST', '/orgs/brand-new/weeks', { year: 2040, month: 11, weekNo: 1 })).status, 201);
    assert.deepEqual((await owner.call('GET', '/orgs/brand-new/weeks')).body.map((w: any) => w.weekNo), [1]);
    assert.equal((await owner.call('GET', '/orgs/felice/weeks')).body.length, 0, 'the other company did not get it');
    error(await viewer.call('GET', '/orgs/brand-new/weeks'), 404, /not found/);
    assert.equal((await owner.call('GET', `/master/summary?from=2040-11&to=2040-12`)).status, 200, 'the master view covers it');
    const assigned = await keeper.call('POST', '/admin/users', { username: 'brand.new.user', role: 'user', password: 'a-long-passphrase-1', organisations: [{ slug: 'brand-new', permission: 'full' }] });
    assert.equal(assigned.status, 201);
  });

  test('names that make the same address get a number', async () => {
    const a = await create({ name: 'Café Noir', color: '#222222' });
    const b = await create({ name: 'Cafe Noir!', color: '#222222' });
    const c = await create({ name: 'CAFE noir', color: '#222222' });
    assert.deepEqual([a.body.slug, b.body.slug, c.body.slug], ['cafe-noir', 'cafe-noir-2', 'cafe-noir-3']);
    const long = await create({ name: 'x'.repeat(60), color: '#222222' });
    const again = await create({ name: 'x'.repeat(60), color: '#222222' });
    assert.deepEqual([long.body.slug.length, again.body.slug], [40, `${'x'.repeat(36)}-2`]);
  });

  test('a name with fewer than two letters or digits is refused, and so is a name of the wrong length', async () => {
    error(await create({ name: '!!', color: '#222222' }), 400, /at least two letters or numbers/);
    error(await create({ name: 'A', color: '#222222' }), 400, /2 to 60 characters/);
    error(await create({ name: 'x'.repeat(61), color: '#222222' }), 400, /2 to 60 characters/);
    error(await create({ color: '#222222' }), 400, /2 to 60 characters/);
    error(await create({ name: 42, color: '#222222' }), 400, /2 to 60 characters/);
  });

  test('the brand colour must be a hex colour dark enough for white text, and the link colour readable on white', async () => {
    for (const color of [undefined, 'blue', '#12', '#ggg000', 12345, '#1234567']) error(await create({ name: 'Colour Test', color }), 400, /form #rrggbb/);
    error(await create({ name: 'Colour Test', color: '#ffff00' }), 400, /too light for white text/);
    error(await create({ name: 'Colour Test', color: '#a0a0a0' }), 400, /too light for white text/);
    assert.equal((await create({ name: 'Colour Test Dark', color: '#000000' })).status, 201);
    error(await create({ name: 'Colour Test', color: '#222222', linkColor: '#ffee00' }), 400, /link colour is too light/);
    error(await create({ name: 'Colour Test', color: '#222222', linkColor: 'red' }), 400, /link colour must be a colour/);
    for (const linkColor of [undefined, null, '']) assert.equal((await create({ name: `No Link ${String(linkColor)}`, color: '#222222', linkColor })).body.linkColor, null);
    assert.equal((await keeper.call('GET', '/admin/organisations')).body.some((o: any) => o.slug === 'colour-test'), false, 'refused means not created');
  });

  test('only an administrator may add or change organisations', async () => {
    for (const who of [owner, viewer, outsider]) {
      error(await who.call('POST', '/admin/organisations', { name: 'Intruder', color: '#222222' }), 403, /cannot do that/);
      error(await who.call('PUT', '/admin/organisations/1', { name: 'Intruder', color: '#222222' }), 403, /cannot do that/);
      error(await who.upload('/admin/organisations/1/logo', PNG, 'PUT'), 403, /cannot do that/);
    }
  });
});

describe('changing an organisation', () => {
  test('its name and colours can be changed, and everyone sees the change without a restart; the address stays', async () => {
    const made = (await create({ name: 'Before Name', color: '#222222' })).body;
    const r = await keeper.call('PUT', `/admin/organisations/${made.id}`, { name: 'After Name', color: '#334455', linkColor: '#0a4d8c' });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.slug, r.body.name, r.body.color, r.body.linkColor], ['before-name', 'After Name', '#334455', '#0a4d8c']);
    const seen = (await owner.call('GET', '/orgs')).body.find((o: any) => o.slug === 'before-name');
    assert.deepEqual([seen.name, seen.color], ['After Name', '#334455']);
    const cleared = await keeper.call('PUT', `/admin/organisations/${made.id}`, { name: 'After Name', color: '#334455' });
    assert.equal(cleared.body.linkColor, null, 'leaving the link colour out removes it');
    error(await keeper.call('PUT', `/admin/organisations/${made.id}`, { name: 'After Name', color: '#ffff00' }), 400, /too light/);
    error(await keeper.call('PUT', '/admin/organisations/99999', { name: 'Ghost', color: '#222222' }), 404, /Organisation not found/);
    assert.deepEqual((await keeper.call('GET', '/admin/organisations')).body.find((o: any) => o.id === made.id).color, '#334455');
  });

  test('the original companies can be restyled too', async () => {
    const felice = (await keeper.call('GET', '/admin/organisations')).body.find((o: any) => o.slug === 'felice');
    assert.equal(felice.linkColor, '#1d4ed8');
    const r = await keeper.call('PUT', `/admin/organisations/${felice.id}`, { name: felice.name, color: felice.color, linkColor: felice.linkColor });
    assert.equal(r.status, 200);
  });
});

describe('logos', () => {
  let id: number;
  let slug: string;
  before(async () => {
    const made = (await create({ name: 'Logo Company', color: '#222222' })).body;
    [id, slug] = [made.id, made.slug];
    await app.addUser({ username: 'logo.viewer', role: 'user', assignments: [{ slug, permission: 'view' }] });
  });

  test('a PNG, JPEG or WebP is accepted, whatever it is called; each upload raises the version so browsers fetch the new one', async () => {
    const versions: number[] = [];
    for (const [file, type] of [[PNG, 'image/png'], [JPEG, 'image/jpeg'], [WEBP, 'image/webp']] as const) {
      const r = await keeper.upload(`/admin/organisations/${id}/logo`, file, 'PUT');
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.hasLogo, true);
      versions.push(r.body.logoVersion);
      const served = await owner.call('GET', `/orgs/${slug}/logo`);
      assert.equal(served.status, 200);
      assert.equal(served.headers.get('content-type'), type);
      assert.ok(served.buffer.equals(file));
    }
    assert.deepEqual(versions, [versions[0], versions[0]! + 1, versions[0]! + 2]);
  });

  test('it is served to those who may open the company, and to the administrator, and to nobody else', async () => {
    const assigned = await app.as('logo.viewer');
    for (const who of [owner, assigned, keeper]) {
      const r = await who.call('GET', `/orgs/${slug}/logo`);
      assert.equal(r.status, 200);
      assert.match(r.headers.get('cache-control')!, /private/);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    }
    error(await viewer.call('GET', `/orgs/${slug}/logo`), 404, /No logo/);
    error(await outsider.call('GET', `/orgs/${slug}/logo`), 404, /No logo/);
  });

  test('no logo, or an unknown company, is a 404', async () => {
    const plain = (await create({ name: 'Plain Company', color: '#222222' })).body;
    error(await owner.call('GET', `/orgs/${plain.slug}/logo`), 404, /No logo/);
    error(await owner.call('GET', '/orgs/nowhere/logo'), 404, /No logo/);
  });

  test('files that are not a PNG, JPEG or WebP are refused, even when they claim to be', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    for (const bad of [svg, Buffer.from('GIF89a' + 'x'.repeat(100)), Buffer.from('just text'), Buffer.from('RIFF....WAVE' + 'x'.repeat(50)), Buffer.alloc(5, 0xff)]) {
      error(await keeper.upload(`/admin/organisations/${id}/logo`, bad, 'PUT'), 400, /PNG, JPEG or WebP/);
    }
    error(await keeper.upload(`/admin/organisations/${id}/logo`, Buffer.alloc(0), 'PUT'), 400, /Choose an image file/);
    error(await keeper.call('PUT', `/admin/organisations/${id}/logo`), 400, /Choose an image file/); // no body at all
    assert.equal((await owner.call('GET', `/orgs/${slug}/logo`)).headers.get('content-type'), 'image/webp', 'the good logo is still there');
  });

  test('a logo over 1 MB is refused', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]);
    error(await keeper.upload(`/admin/organisations/${id}/logo`, big, 'PUT'), 400, /1 MB or smaller/);
    const huge = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]);
    error(await keeper.upload(`/admin/organisations/${id}/logo`, huge, 'PUT'), 413, /too large/);
    assert.equal((await keeper.upload(`/admin/organisations/${id}/logo`, Buffer.concat([PNG, Buffer.alloc(1024 * 1024 - PNG.length)]), 'PUT')).status, 200, 'exactly 1 MB is fine');
  });

  test('a logo can be removed, and an unknown company is a 404', async () => {
    const r = await keeper.call('DELETE', `/admin/organisations/${id}/logo`);
    assert.deepEqual([r.status, r.body.hasLogo], [200, false]);
    error(await owner.call('GET', `/orgs/${slug}/logo`), 404, /No logo/);
    error(await keeper.call('DELETE', '/admin/organisations/99999/logo'), 404, /Organisation not found/);
    error(await keeper.upload('/admin/organisations/99999/logo', PNG, 'PUT'), 404, /Organisation not found/);
  });

  test('the bundled helpers recognise the formats by their first bytes', () => {
    assert.equal(imageType(PNG), 'image/png');
    assert.equal(imageType(JPEG), 'image/jpeg');
    assert.equal(imageType(WEBP), 'image/webp');
    assert.equal(imageType(Buffer.from('RIFF....WAVEfmt ')), null);
    assert.equal(imageType(Buffer.alloc(0)), null);
    assert.equal(slugOf('  Hello, World! 2'), 'hello-world-2');
    assert.equal(slugOf('Ünïcode Évents'), 'unicode-events');
    const store = createOrganisationStore(openDb(':memory:'));
    for (const nothing of [undefined, {}, 'text', null]) assert.throws(() => store.setLogo(1, nothing), /Choose an image file/, `a body of ${String(nothing)}`);
  });
});

describe('backups and new organisations', () => {
  test('restoring a backup made before an organisation was added empties that organisation and keeps the rest of the restore intact', async () => {
    const before = await keeper.call('GET', '/backup');
    const made = (await create({ name: 'Added Later', color: '#222222' })).body;
    assert.equal((await owner.call('POST', `/orgs/${made.slug}/weeks`, { year: 2041, month: 1, weekNo: 1 })).status, 201);
    const check = await keeper.upload('/backup/restore?dryRun=1', before.buffer);
    assert.equal(check.status, 200);
    assert.ok(check.body.current.orgs.some((o: any) => o.slug === made.slug && o.weeks === 1), 'the check shows the new company and its week');
    assert.ok(!check.body.backup.orgs.some((o: any) => o.slug === made.slug), 'the backup does not have it');
    const done = await keeper.upload('/backup/restore', before.buffer);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual((await owner.call('GET', `/orgs/${made.slug}/weeks`)).body, [], 'its data went, as the restore said it would');
    assert.ok((await owner.call('GET', '/orgs')).body.some((o: any) => o.slug === made.slug), 'but the company is still there');
  });

  test('a backup of a company that does not exist here is refused', async () => {
    const good = await keeper.call('GET', '/backup');
    const other = await start();
    try {
      const theirs = await other.as(ADMIN);
      await theirs.call('POST', '/admin/organisations', { name: 'Only There', color: '#222222' });
      const foreign = await theirs.call('GET', '/backup');
      error(await keeper.upload('/backup/restore', foreign.buffer), 400, /different companies/);
    } finally {
      await other.close();
    }
    assert.equal((await keeper.upload('/backup/restore?dryRun=1', good.buffer)).status, 200);
  });
});

describe('deleting an organisation', () => {
  const count = (app: Running, sql: string, ...args: number[]) => Number((app.db.prepare(sql).get(...args) as { n: number }).n);

  /** A server with one extra organisation that has a bit of everything in it, and a user assigned to it. */
  async function withData() {
    const backupDir = join(fakeWebDist(false), 'backups');
    const run = await start({ backupDir });
    const admin = await run.admin();
    const boss = await run.as(USERNAME);
    const made = (await admin.call('POST', '/admin/organisations', { name: 'Doomed Events', color: '#222222' })).body;
    await run.addUser({ username: 'staff', role: 'user', assignments: [{ slug: made.slug, permission: 'full' }, { slug: 'felice', permission: 'view' }] });
    const week = (await boss.call('POST', `/orgs/${made.slug}/weeks`, { year: 2041, month: 2, weekNo: 1 })).body;
    await boss.call('POST', `/orgs/${made.slug}/weeks/${week.id}/items`, { category: 'standard', name: 'MC', amount: 1000 });
    await boss.call('POST', `/orgs/${made.slug}/weeks/${week.id}/items`, { category: 'headline', name: 'DJ X', amount: 5000, riderCost: 0 });
    await boss.call('PUT', `/orgs/${made.slug}/weeks/${week.id}/allocations`, { resident: 5000 });
    await boss.call('POST', `/orgs/${made.slug}/recurring`, { category: 'standard', name: 'Rent', amount: 100 });
    await boss.call('POST', `/orgs/${made.slug}/rider-prices`, { name: 'Water', cost: 10 });
    await boss.call('PUT', `/orgs/${made.slug}/budget`, { percent: 5 });
    run.db.prepare("INSERT INTO actual_weeks (org_id, year, month, week_no) VALUES (?, 2041, 2, 1)").run(made.id);
    run.db.prepare("INSERT INTO actual_sections (actual_week_id, heading, grp, amount_cents, sheet_cents) VALUES (1, 'Hosts', 'hosts', 100, 100)").run();
    await boss.call('POST', `/orgs/felice/weeks`, { year: 2041, month: 2, weekNo: 1 });
    return { run, admin, boss, made, week, backupDir };
  }

  test('only an administrator can, and the name must be typed exactly', async () => {
    const { run, admin, boss, made } = await withData();
    try {
      error(await boss.call('DELETE', `/admin/organisations/${made.id}`, { confirmName: made.name }), 403, /cannot do that/);
      error(await admin.call('DELETE', `/admin/organisations/${made.id}`), 400, /Type the name of the organisation \(Doomed Events\)/);
      error(await admin.call('DELETE', `/admin/organisations/${made.id}`, { confirmName: 'doomed events' }), 400, /Type the name/);
      error(await admin.call('DELETE', `/admin/organisations/${made.id}`, { confirmName: 42 }), 400, /Type the name/);
      error(await admin.call('DELETE', '/admin/organisations/99999', { confirmName: 'Anything' }), 404, /Organisation not found/);
      assert.equal((await boss.call('GET', `/orgs/${made.slug}/weeks`)).body.length, 1, 'nothing was deleted');
    } finally {
      await run.close();
    }
  });

  test('it removes the company and everything in it, and nothing of any other company', async () => {
    const { run, admin, boss, made } = await withData();
    try {
      const done = await admin.call('DELETE', `/admin/organisations/${made.id}`, { confirmName: '  Doomed Events ' });
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.match(done.body.safetyCopy, /^before-delete-doomed-events-.*\.db$/);
      for (const table of ['weeks', 'recurring_items', 'rider_prices', 'budget_settings', 'actual_weeks', 'user_orgs']) {
        assert.equal(count(run, `SELECT COUNT(*) AS n FROM ${table} WHERE org_id = ?`, made.id), 0, table);
      }
      assert.equal(count(run, 'SELECT COUNT(*) AS n FROM items'), 0);
      assert.equal(count(run, 'SELECT COUNT(*) AS n FROM actual_sections'), 0);
      assert.equal(count(run, 'SELECT COUNT(*) AS n FROM week_allocations'), 0);
      assert.equal(count(run, 'SELECT COUNT(*) AS n FROM weeks'), 1, "Felice's week is untouched");
      assert.deepEqual((await boss.call('GET', '/orgs')).body.map((o: any) => o.slug), ['felice', 'alur']);
      error(await boss.call('GET', `/orgs/${made.slug}/weeks`), 404, /Organisation not found/);
      assert.deepEqual((await admin.call('GET', '/admin/organisations')).body.map((o: any) => o.slug), ['felice', 'alur']);
      error(await admin.call('DELETE', `/admin/organisations/${made.id}`, { confirmName: 'Doomed Events' }), 404, /not found/);
    } finally {
      await run.close();
    }
  });

  test('people who had access lose it at once and are signed out; the person keeps their other organisations', async () => {
    const { run, admin, made } = await withData();
    try {
      const staff = await run.as('staff');
      assert.deepEqual((await staff.call('GET', '/orgs')).body.map((o: any) => o.slug), ['felice', made.slug]);
      await admin.call('DELETE', `/admin/organisations/${made.id}`, { confirmName: made.name });
      error(await staff.call('GET', '/orgs'), 401, /Sign in required/);
      const again = await run.as('staff');
      assert.deepEqual((await again.call('GET', '/orgs')).body.map((o: any) => [o.slug, o.permission]), [['felice', 'view']]);
      const listed = (await admin.call('GET', '/admin/users')).body.find((u: any) => u.username === 'staff');
      assert.deepEqual(listed.organisations, [{ slug: 'felice', permission: 'view' }]);
    } finally {
      await run.close();
    }
  });

  test('the copy saved first puts the company back, with its data, its logo and its colours, when it is restored', async () => {
    const { run, admin, boss, made, week, backupDir } = await withData();
    try {
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
      await admin.upload(`/admin/organisations/${made.id}/logo`, png, 'PUT');
      const done = await admin.call('DELETE', `/admin/organisations/${made.id}`, { confirmName: made.name });
      const copy = readFileSync(join(backupDir, done.body.safetyCopy));
      const check = await admin.upload('/backup/restore?dryRun=1', copy);
      assert.equal(check.status, 200, JSON.stringify(check.body));
      assert.ok(check.body.backup.orgs.some((o: any) => o.slug === made.slug), 'the backup has it');
      assert.ok(!check.body.current.orgs.some((o: any) => o.slug === made.slug), 'the server does not');
      assert.equal((await admin.upload('/backup/restore', copy)).status, 200);
      const back = (await boss.call('GET', '/orgs')).body.find((o: any) => o.slug === made.slug);
      assert.deepEqual([back.id, back.name, back.color, back.hasLogo], [made.id, 'Doomed Events', '#222222', true]);
      assert.equal((await boss.call('GET', `/orgs/${made.slug}/weeks/${week.id}`)).body.items.length, 2);
      assert.equal((await boss.call('GET', `/orgs/${made.slug}/rider-prices`)).body.length, 1);
      assert.equal((await boss.call('GET', `/orgs/${made.slug}/logo`)).buffer.length, png.length);
      assert.equal((await run.as('staff').then((c) => c.call('GET', '/orgs'))).body.length, 1, 'access is not part of a backup, so it has to be given again');
    } finally {
      await run.close();
    }
  });

  test('the last organisation cannot be deleted, and nothing is saved or changed when it is refused', async () => {
    const backupDir = join(fakeWebDist(false), 'backups');
    const run = await start({ backupDir });
    try {
      const admin = await run.admin();
      const [first, second] = (await admin.call('GET', '/admin/organisations')).body;
      assert.equal((await admin.call('DELETE', `/admin/organisations/${first.id}`, { confirmName: first.name })).status, 200);
      error(await admin.call('DELETE', `/admin/organisations/${second.id}`, { confirmName: second.name }), 409, /at least one organisation/);
      assert.deepEqual((await admin.call('GET', '/admin/organisations')).body.map((o: any) => o.slug), [second.slug]);
      assert.equal(readdirSync(backupDir).length, 1, 'only the first deletion saved a copy');
    } finally {
      await run.close();
    }
  });
});
