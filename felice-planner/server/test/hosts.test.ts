// Hosts & promoters: bulk import (into a week or the recurring list, in the order of the file) and the payment schedule.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import ExcelJS from 'exceljs';
import { buildPaymentSchedule, ImportError, parseHosts } from '../src/excel.ts';
import { openDb } from '../src/db.ts';
import { createStores } from '../src/stores.ts';
import { HttpError } from '../src/validate.ts';
import { start, type Reply, type Running } from './support.ts';

const cents = (n: number) => Math.round(n * 100);
async function sheet(rows: (string | number | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hosts');
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
function setup() {
  const stores = createStores(openDb(':memory:'));
  const felice = stores.forOrg('felice')!;
  const alur = stores.forOrg('alur')!;
  const week = (s: typeof felice, weekNo = 1) => s.repo.createWeek({ year: 2026, month: 11, weekNo, notes: '' }, false);
  const host = (s: typeof felice, weekId: number, name: string, rate: number, rider = 0, notes = '') =>
    s.repo.addItem(weekId, { category: 'hosts', name, amountCents: cents(rate), riderCents: cents(rider), notes });
  const listed = (s: typeof felice, weekId: number) => s.repo.getWeek(weekId).items.filter((i) => i.category === 'hosts');
  return { stores, felice, alur, week, host, listed };
}

describe('reading a list of hosts and promoters', () => {
  test('reads the name, rate, optional rider cost and notes, top to bottom, and reports what it skips', async () => {
    const file = await sheet([
      ['Hosts for the week'], // a title above the header is fine
      ['Host / Promoter', 'Fee', 'Rider', 'Notes'],
      ['Host A', 1500, 'R600,50', 'Friday'],
      ['Host B', 'R1 200,00', null, ''], // rider left blank
      ['host a', 99, 0, ''], // repeat
      ['Host C', 'abc', 0, ''], // not a rate
      ['Host D', 500, 'lots', ''], // not a rider cost
      [null, 100, 0, ''], // no name
      ['x'.repeat(201), 100, 0, ''], // a name that is too long
      ['Host F', 100, 2_000_000_000, ''], // a rider cost that is too large
      [null, null, null, null], // blank row
      ['Host E', 0, 0, 'unpaid'],
    ]);
    const parsed = await parseHosts(file);
    assert.deepEqual(parsed.hosts, [
      { name: 'Host A', rateCents: cents(1500), riderCents: cents(600.5), notes: 'Friday' },
      { name: 'Host B', rateCents: cents(1200), riderCents: null, notes: '' },
      { name: 'Host E', rateCents: 0, riderCents: 0, notes: 'unpaid' },
    ]);
    assert.equal(parsed.warnings.length, 6, parsed.warnings.join(' | '));
    assert.ok(parsed.warnings.some((m) => m.includes('200 characters at most')));
    assert.ok(parsed.warnings.some((m) => m.includes('already in the list')));
    assert.ok(parsed.warnings.some((m) => m.includes('check the rider cost')));
  });

  test('accepts the other headings, a file without a rider column, and a CSV from South African Excel', async () => {
    for (const heading of ['Host', 'Promoter', 'Host & Promoter', 'Host and Promoter', 'Promoter name', 'Name']) {
      const parsed = await parseHosts(await sheet([[heading, 'Rate'], ['Someone', 100]]));
      assert.deepEqual(parsed.hosts, [{ name: 'Someone', rateCents: 10000, riderCents: null, notes: '' }], heading);
    }
    const csv = await parseHosts(Buffer.from('\uFEFFHost;Fee;Rider cost\r\nHost A;1500,50;300\r\nHost B;"2 000";\r\n', 'utf8'));
    assert.deepEqual(csv.hosts.map((h) => [h.name, h.rateCents, h.riderCents]), [['Host A', 150050, 30000], ['Host B', 200000, null]]);
  });

  test('refuses a file with no header, no hosts, too many hosts, or that is not a workbook', async () => {
    await assert.rejects(parseHosts(await sheet([['Artist', 'Price'], ['Host A', 1]])), (e) => e instanceof ImportError && /Name.*Host.*Rate/.test(e.message));
    await assert.rejects(parseHosts(await sheet([['Name', 'Rate']])), (e) => e instanceof ImportError && /No hosts/.test(e.message));
    await assert.rejects(parseHosts(Buffer.from([0x50, 0x4b, 0x00, 0x01])), (e) => e instanceof ImportError);
    const many = [['Name', 'Rate'], ...Array.from({ length: 201 }, (_, i) => [`Host ${i}`, 1])];
    await assert.rejects(parseHosts(await sheet(many)), (e) => e instanceof ImportError && /at most 200 hosts/.test(e.message));
  });
});

describe('importing hosts and promoters into a week', () => {
  test('previews, then adds new hosts and updates existing ones, in the order of the file', async () => {
    const { felice, week, host, listed } = setup();
    const w = week(felice);
    host(felice, w.id, 'Zed', 400, 40); // already there, not in the file
    host(felice, w.id, 'Host One', 1000, 100, 'old note'); // rate and rider typed in
    const calc = host(felice, w.id, 'Host Calc', 500, 0);
    felice.repo.setItemRider(calc.id, [{ name: 'Water', unitCents: cents(10), quantity: 12 }]); // rider worked out: 120
    const file = await sheet([
      ['Name', 'Rate', 'Rider cost', 'Notes'],
      ['Host Calc', 700, 999, ''],
      ['New Host', 300, 50, 'new'],
      ['Host One', 1200, '', ''],
    ]);
    const { hosts } = await parseHosts(file);

    const preview = felice.repo.previewHosts(w.id, hosts);
    assert.deepEqual(preview.rows.map((r) => [r.name, r.status, r.rate, r.riderCost, r.currentRate, r.currentRider, r.riderKept]), [
      ['Host Calc', 'update', 700, 120, 500, 120, true],
      ['New Host', 'new', 300, 50, null, null, false],
      ['Host One', 'update', 1200, 100, 1000, 100, false],
    ]);
    assert.deepEqual([preview.applied, preview.added, preview.updated, preview.unchanged, preview.total, preview.riderTotal, preview.reordered], [false, 1, 2, 0, 2200, 270, true]);
    assert.equal(listed(felice, w.id).length, 3, 'a preview changes nothing');

    const done = felice.repo.importHosts(w.id, hosts);
    assert.deepEqual([done.applied, done.added, done.updated, done.unchanged], [true, 1, 2, 0]);
    const now = listed(felice, w.id);
    assert.deepEqual(now.map((h) => [h.name, h.amount, h.riderCost]), [
      ['Host Calc', 700, 120],
      ['New Host', 300, 50],
      ['Host One', 1200, 100],
      ['Zed', 400, 40],
    ], 'the file order first, then the host that was not in the file');
    assert.equal(now[0]!.riderItems, 1, 'the calculated rider is untouched');
    assert.equal(now[2]!.notes, 'old note', 'a blank note keeps the note');
    assert.equal(now[1]!.notes, 'new');

    const again = felice.repo.importHosts(w.id, hosts);
    assert.deepEqual([again.added, again.updated, again.unchanged, again.reordered], [0, 0, 3, false]);
  });

  test('a rider cost in the file replaces a typed-in one, a blank one keeps it, and a new host with none gets 0', async () => {
    const { felice, week, host, listed } = setup();
    const w = week(felice);
    host(felice, w.id, 'Typed', 1000, 100);
    host(felice, w.id, 'Kept', 1000, 100);
    const { hosts } = await parseHosts(await sheet([['Name', 'Rate', 'Rider cost'], ['Typed', 1000, 250], ['Kept', 1000, null], ['Fresh', 10, null]]));
    const done = felice.repo.importHosts(w.id, hosts);
    assert.deepEqual([done.added, done.updated, done.unchanged], [1, 1, 1]);
    assert.deepEqual(listed(felice, w.id).map((h) => [h.name, h.riderCost]), [['Typed', 250], ['Kept', 100], ['Fresh', 0]]);
    // The rider cost reaches the Rider Costs total.
    assert.equal(felice.repo.weekSummaries(202611, 202611)[0]!.byCategory.rider, 350);
  });

  test('puts hosts in another order when a later file says so, even if nothing else changes', async () => {
    const { felice, week, listed } = setup();
    const w = week(felice);
    const first = (await parseHosts(await sheet([['Name', 'Rate'], ['A', 1], ['B', 2], ['C', 3]]))).hosts;
    felice.repo.importHosts(w.id, first);
    assert.equal(felice.repo.previewHosts(w.id, first).reordered, false);
    const reversed = (await parseHosts(await sheet([['Name', 'Rate'], ['C', 3], ['B', 2], ['A', 1]]))).hosts;
    const preview = felice.repo.previewHosts(w.id, reversed);
    assert.deepEqual([preview.reordered, preview.unchanged], [true, 3]);
    felice.repo.importHosts(w.id, reversed);
    assert.deepEqual(listed(felice, w.id).map((h) => h.name), ['C', 'B', 'A']);
  });

  test('only touches hosts: other categories and other weeks are left alone', async () => {
    const { felice, week, host } = setup();
    const w = week(felice);
    const other = week(felice, 2);
    host(felice, other.id, 'Host One', 1, 1);
    felice.repo.addItem(w.id, { category: 'standard', name: 'Host One', amountCents: cents(100), notes: '' }); // same name, other category
    const { hosts } = await parseHosts(await sheet([['Name', 'Rate'], ['Host One', 900]]));
    assert.equal(felice.repo.importHosts(w.id, hosts).added, 1);
    assert.equal(felice.repo.getWeek(other.id).items[0]!.amount, 1);
    assert.equal(felice.repo.getWeek(w.id).items.find((i) => i.category === 'standard')!.amount, 100);
  });

  test('is refused for an unknown week, another organisation, and the combined view', async () => {
    const { stores, felice, alur, week } = setup();
    const w = week(felice);
    const { hosts } = await parseHosts(await sheet([['Name', 'Rate'], ['A', 1]]));
    const refused = (e: unknown, status: number) => e instanceof HttpError && e.status === status;
    assert.throws(() => felice.repo.importHosts(999999, hosts), (e) => refused(e, 404));
    assert.throws(() => felice.repo.previewHosts(999999, hosts), (e) => refused(e, 404));
    assert.throws(() => alur.repo.importHosts(w.id, hosts), (e) => refused(e, 404));
    assert.throws(() => stores.all().repo.importHosts(w.id, hosts), (e) => refused(e, 400));
    assert.throws(() => stores.all().repo.importRecurringHosts(hosts), (e) => refused(e, 400));
  });
});

describe('importing hosts and promoters into the recurring list', () => {
  test('adds and updates them in the order of the file, and new weeks start with them', async () => {
    const { felice } = setup();
    felice.repo.addRecurring({ category: 'hosts', name: 'Zed', amountCents: cents(100), riderCents: cents(10), notes: '' });
    felice.repo.addRecurring({ category: 'hosts', name: 'Host B', amountCents: cents(200), riderCents: cents(20), notes: 'keep' });
    const { hosts } = await parseHosts(await sheet([['Name', 'Rate', 'Rider cost'], ['Host A', 300, 30], ['Host B', 250, null]]));
    const preview = felice.repo.previewRecurringHosts(hosts);
    assert.deepEqual(preview.rows.map((r) => [r.name, r.status]), [['Host A', 'new'], ['Host B', 'update']]);
    assert.equal(felice.repo.recurringItems().length, 2, 'a preview changes nothing');
    felice.repo.importRecurringHosts(hosts);
    assert.deepEqual(felice.repo.recurringItems().map((r) => [r.name, r.amount, r.riderCost, r.notes]), [
      ['Host A', 300, 30, ''],
      ['Host B', 250, 20, 'keep'],
      ['Zed', 100, 10, ''],
    ]);
    const w = felice.repo.createWeek({ year: 2026, month: 11, weekNo: 1, notes: '' }, true);
    assert.deepEqual(felice.repo.getWeek(w.id).items.map((i) => i.name), ['Host A', 'Host B', 'Zed']);
  });
});

describe('the hosts payment schedule', () => {
  test('lists the hosts in order, in batches of 5, with rates only, and every total adds up', async () => {
    const { felice, week, host } = setup();
    const w = week(felice);
    const names = ['H09', 'h02', 'H11', 'H01', 'H12', 'H05', 'H03'];
    names.forEach((n, i) => host(felice, w.id, n, 1000 + i * 100 + 0.35, 500, i === 0 ? 'first' : ''));
    felice.repo.addItem(w.id, { category: 'standard', name: 'MC', amountCents: cents(77), notes: '' });
    const s = felice.repo.hostPaymentSchedule(w.id);
    assert.equal(s.batchSize, 5);
    assert.deepEqual(s.batches.map((b) => b.payments.length), [5, 2]);
    assert.deepEqual(s.batches.flatMap((b) => b.payments.map((p) => p.name)), names, 'in the order they were added');
    assert.deepEqual(s.batches.flatMap((b) => b.payments.map((p) => p.no)), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(s.count, 7);
    assert.equal(s.total, 9102.45, 'rates only, no rider cost');
    assert.equal(cents(s.batches.reduce((t, b) => t + b.total, 0)), cents(s.total));
    assert.equal(s.batches[0]!.payments[0]!.notes, 'first');
    assert.equal(felice.repo.paymentSchedule(w.id).count, 0, 'the DJ schedule does not include hosts');
  });

  test('an empty week has no batches, and an unknown week is refused', () => {
    const { felice, week } = setup();
    const w = week(felice);
    assert.deepEqual([felice.repo.hostPaymentSchedule(w.id).count, felice.repo.hostPaymentSchedule(w.id).batches], [0, []]);
    assert.throws(() => felice.repo.hostPaymentSchedule(999999), (e) => e instanceof HttpError && e.status === 404);
  });

  test('the Excel file says hosts and promoters, with the same batches and total', async () => {
    const { felice, week, host } = setup();
    const w = week(felice);
    for (let i = 1; i <= 6; i++) host(felice, w.id, `Host ${i}`, 100 * i, 50);
    const s = felice.repo.hostPaymentSchedule(w.id);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildPaymentSchedule(s, 'Felice', 'host')) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet('Payment schedule')!;
    assert.match(String(ws.getCell('A1').value), /Felice hosts & promoters payments: Nov 2026 W1|November 2026 W1/);
    assert.match(String(ws.getCell('A2').value), /6 hosts and promoters in 2 batches of up to 5\. Amounts are the host rates\. Rider costs are separate\./);
    const header = ws.getRow(4).values as ExcelJS.CellValue[];
    assert.equal(header[3], 'Host / promoter');
    const labels = new Map<string, number>();
    ws.eachRow((row) => {
      const label = String(row.getCell(3).value ?? '');
      if (/total/i.test(label)) labels.set(label, Number(row.getCell(4).value));
    });
    assert.equal(labels.get('Total to pay'), 2100);
    assert.equal(labels.get('Batch 1 total'), 1500);
    assert.equal(labels.get('Batch 2 total'), 600);
  });
});

describe('over HTTP', () => {
  let app: Running;
  before(async () => {
    app = await start();
    await app.login();
  });
  after(() => app.close());
  const error = (r: Reply, status: number, pattern: RegExp) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.match(r.body.error, pattern);
  };
  const csv = 'Name,Rate,Rider cost\nHost A,1500,600\nHost B,1200,\nHost A,5,0\n';
  const newWeek = async (org = 'felice', weekNo = 1) => (await app.call('POST', `/orgs/${org}/weeks`, { year: 2030, month: 3, weekNo })).body.id as number;

  test('previews and imports a list into a week, with the warnings', async () => {
    const id = await newWeek();
    const preview = await app.upload(`/orgs/felice/weeks/${id}/hosts/import?dryRun=1`, csv);
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.deepEqual([preview.body.applied, preview.body.added, preview.body.total, preview.body.riderTotal, preview.body.warnings.length], [false, 2, 2700, 600, 1]);
    assert.equal((await app.call('GET', `/orgs/felice/weeks/${id}`)).body.items.length, 0, 'a preview saves nothing');
    const done = await app.upload(`/orgs/felice/weeks/${id}/hosts/import`, csv);
    assert.deepEqual([done.body.applied, done.body.added], [true, 2]);
    assert.deepEqual((await app.call('GET', `/orgs/felice/weeks/${id}`)).body.items.map((i: { name: string; riderCost: number }) => [i.name, i.riderCost]), [['Host A', 600], ['Host B', 0]]);
  });

  test('imports into the recurring list', async () => {
    const preview = await app.upload('/orgs/alur/recurring/hosts/import?dryRun=true', csv);
    assert.deepEqual([preview.body.applied, preview.body.added], [false, 2]);
    assert.equal((await app.call('GET', '/orgs/alur/recurring')).body.length, 0);
    await app.upload('/orgs/alur/recurring/hosts/import', csv);
    assert.deepEqual((await app.call('GET', '/orgs/alur/recurring')).body.map((r: { name: string; category: string }) => [r.name, r.category]), [['Host A', 'hosts'], ['Host B', 'hosts']]);
  });

  test('refuses a missing file, a bad file, an unknown week, another organisation and a missing session', async () => {
    const id = await newWeek('felice', 2);
    error(await app.upload(`/orgs/felice/weeks/${id}/hosts/import`, Buffer.alloc(0)), 400, /Upload an Excel/);
    error(await app.upload(`/orgs/felice/weeks/${id}/hosts/import`, 'nothing useful here'), 400, /No header row found/);
    error(await app.upload('/orgs/felice/weeks/999999/hosts/import', csv), 404, /Week not found/);
    error(await app.upload(`/orgs/alur/weeks/${id}/hosts/import`, csv), 404, /Week not found/);
    error(await app.upload('/recurring/hosts/import', csv), 404, /Not found/);
    assert.equal((await app.bare('POST', `/api/orgs/felice/weeks/${id}/hosts/import`, { headers: { 'x-requested-with': 'felice' }, body: Buffer.from(csv) })).status, 401);
  });

  test('serves the schedule as JSON and as an Excel download, and refuses a week with no hosts', async () => {
    const id = await newWeek('felice', 3);
    error(await app.call('GET', `/orgs/felice/weeks/${id}/host-payment-schedule.xlsx`), 400, /no hosts or promoters to pay yet/);
    assert.equal((await app.call('GET', `/orgs/felice/weeks/${id}/host-payment-schedule`)).body.count, 0);
    await app.upload(`/orgs/felice/weeks/${id}/hosts/import`, csv);
    const json = await app.call('GET', `/orgs/felice/weeks/${id}/host-payment-schedule`);
    assert.deepEqual([json.body.count, json.body.total, json.body.batches[0].payments.map((p: { name: string }) => p.name)], [2, 2700, ['Host A', 'Host B']]);
    const file = await app.call('GET', `/orgs/felice/weeks/${id}/host-payment-schedule.xlsx`);
    assert.equal(file.status, 200);
    assert.match(file.headers.get('content-type') ?? '', /spreadsheetml/);
    assert.match(file.headers.get('content-disposition') ?? '', /filename=felice_host-payments_2030-03-W3\.xlsx/);
    assert.deepEqual([...file.buffer.subarray(0, 2)], [0x50, 0x4b]);
    error(await app.call('GET', `/orgs/alur/weeks/${id}/host-payment-schedule`), 404, /Week not found/);
  });

  test('has downloadable templates', async () => {
    for (const [id, type] of [['hosts', /spreadsheetml/], ['hosts-csv', /text\/csv/]] as const) {
      const r = await app.call('GET', `/templates/${id}`);
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type') ?? '', type);
    }
  });
});
