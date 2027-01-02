// DJ slots (the nights a resident DJ plays) and periods that run from one week to another.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.ts';
import ExcelJS from 'exceljs';
import { buildPaymentSchedule, parseResidentDjs, parseWorkbook } from '../src/excel.ts';
import { createStores } from '../src/stores.ts';
import { start, workbook, type Reply, type Running } from './support.ts';

const cents = (n: number) => Math.round(n * 100);
const error = (r: Reply, status: number, pattern: RegExp) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.match((r.body as { error: string }).error, pattern);
};

describe('slots on a resident DJ', () => {
  const setup = () => {
    const felice = createStores(openDb(':memory:')).forOrg('felice')!;
    const week = felice.repo.createWeek({ year: 2026, month: 11, weekNo: 1, notes: '' }, false);
    return { felice, week };
  };

  test('a DJ has one slot unless more are given, and the slots can be changed on the line', () => {
    const { felice, week } = setup();
    const a = felice.repo.addResidentDj(week.id, { name: 'DJ A', rateCents: cents(1000), notes: '' });
    const b = felice.repo.addResidentDj(week.id, { name: 'DJ B', rateCents: cents(1500), notes: '', slots: 3 });
    assert.deepEqual([a.slots, b.slots], [1, 3]);
    const edited = felice.repo.updateItem(a.id, { category: 'resident', name: 'DJ A', amountCents: cents(1000), notes: '', slots: 2 });
    assert.equal(edited.slots, 2);
    const untouched = felice.repo.updateItem(b.id, { category: 'resident', name: 'DJ B', amountCents: cents(1600), notes: '' });
    assert.deepEqual([untouched.slots, untouched.rate, untouched.amount], [3, 1600, 4800], 'a change that gives no slots leaves them alone, and the rate is for one slot');
  });

  test('a DJ is paid the rate for one slot times their slots, everywhere', () => {
    const { felice, week } = setup();
    const a = felice.repo.addResidentDj(week.id, { name: 'DJ A', rateCents: cents(1000), notes: '', slots: 4 });
    felice.repo.addResidentDj(week.id, { name: 'DJ B', rateCents: cents(500), notes: '' });
    assert.deepEqual([a.rate, a.slots, a.amount], [1000, 4, 4000]);
    assert.equal(felice.repo.weekSummaries(202611, 202611)[0]!.byCategory.resident, 4500, 'the week\'s Resident DJs cost');
    const schedule = felice.repo.paymentSchedule(week.id);
    assert.equal(schedule.total, 4500);
    assert.deepEqual(schedule.batches[0]!.payments.map((p) => [p.name, p.slots, p.rate, p.amount]), [
      ['DJ A', 4, 1000, 4000],
      ['DJ B', 1, 500, 500],
    ]);
    felice.repo.updateItem(a.id, { category: 'resident', name: 'DJ A', amountCents: cents(1000), notes: '', slots: 2 });
    assert.equal(felice.repo.paymentSchedule(week.id).total, 2500, 'changing the slots changes the payment');
    assert.equal(felice.repo.weekSummaries(202611, 202611)[0]!.byCategory.resident, 2500);
  });

  test('the Excel schedule pays the rate times the slots, and shows how it is made up to the right of the usual columns', async () => {
    const { felice, week } = setup();
    felice.repo.addResidentDj(week.id, { name: 'DJ A', rateCents: cents(1000), notes: 'ref A', slots: 3 });
    felice.repo.addItem(week.id, { category: 'hosts', name: 'Host', amountCents: cents(900), riderCents: 0, notes: '' });
    const read = async (file: Buffer) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(file as unknown as ArrayBuffer);
      const ws = wb.worksheets[0]!;
      const rows: unknown[][] = [];
      ws.eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
      return rows;
    };
    const dj = await read(await buildPaymentSchedule(felice.repo.paymentSchedule(week.id), 'Felice'));
    assert.deepEqual(dj[2], ['Batch', 'No.', 'DJ', 'Amount', 'Notes', 'Paid', 'Slots', 'Rate per slot']);
    assert.deepEqual(dj[3], [1, 1, 'DJ A', 3000, 'ref A', '', 3, 1000]);
    assert.match(String(dj[1]![0]), /the rate for one slot times the slots/);
    const hosts = await read(await buildPaymentSchedule(felice.repo.hostPaymentSchedule(week.id), 'Felice', 'host'));
    assert.deepEqual(hosts[2], ['Batch', 'No.', 'Host / promoter', 'Amount', 'Notes', 'Paid'], 'the host schedule is unchanged');
  });

  test('hosts have no slots in their schedule', () => {
    const { felice, week } = setup();
    felice.repo.addItem(week.id, { category: 'hosts', name: 'Host', amountCents: cents(900), riderCents: 0, notes: '' });
    assert.deepEqual(Object.keys(felice.repo.hostPaymentSchedule(week.id).batches[0]!.payments[0]!).sort(), ['amount', 'name', 'no', 'notes']);
  });

  test('slots only mean something on a DJ line: other lines stay at one', () => {
    const { felice, week } = setup();
    const act = felice.repo.addItem(week.id, { category: 'headline', name: 'Act', amountCents: cents(500), riderCents: 0, notes: '', slots: 5 });
    assert.equal(act.slots, 1);
    assert.equal(felice.repo.updateItem(act.id, { category: 'headline', name: 'Act', amountCents: cents(500), riderCents: 0, notes: '', slots: 5 }).slots, 1);
    const lump = felice.repo.addItem(week.id, { category: 'resident', name: 'Resident DJs', amountCents: cents(100), notes: '', slots: 6 });
    assert.equal(lump.slots, 1);
  });

  test('recurring DJs carry their slots, can change them, and a new week starts with them', () => {
    const { felice } = setup();
    const r = felice.repo.addRecurringDj({ name: 'Standing DJ', rateCents: cents(800), notes: '', slots: 2 });
    assert.equal(r.slots, 2);
    assert.equal(felice.repo.addRecurringDj({ name: 'Other DJ', rateCents: cents(800), notes: '' }).slots, 1);
    const changed = felice.repo.updateRecurring(r.id, { category: 'resident', name: 'Standing DJ', amountCents: cents(800), notes: '', slots: 3 });
    assert.equal(changed.slots, 3);
    const same = felice.repo.updateRecurring(r.id, { category: 'resident', name: 'Standing DJ', amountCents: cents(900), notes: '' });
    assert.equal(same.slots, 3);
    const host = felice.repo.addRecurring({ category: 'hosts', name: 'Host', amountCents: cents(100), riderCents: 0, notes: '' });
    assert.equal(felice.repo.updateRecurring(host.id, { category: 'hosts', name: 'Host', amountCents: cents(100), riderCents: 0, notes: '', slots: 4 }).slots, 1);
    const week = felice.repo.createWeek({ year: 2026, month: 12, weekNo: 1, notes: '' }, true);
    const copied = felice.repo.getWeek(week.id).items.filter((i) => i.isDj);
    assert.deepEqual(Object.fromEntries(copied.map((i) => [i.name, i.slots])), { 'Standing DJ': 3, 'Other DJ': 1 });
    assert.deepEqual(Object.fromEntries(copied.map((i) => [i.name, [i.rate, i.amount]])), { 'Standing DJ': [900, 2700], 'Other DJ': [800, 800] }, 'each is paid its rate times its slots');
  });

  test('an import keeps, sets and previews slots', () => {
    const { felice, week } = setup();
    felice.repo.addResidentDj(week.id, { name: 'Keep', rateCents: cents(100), notes: '', slots: 2 });
    felice.repo.addResidentDj(week.id, { name: 'Change', rateCents: cents(100), notes: '', slots: 2 });
    felice.repo.addResidentDj(week.id, { name: 'Same', rateCents: cents(100), notes: '', slots: 2 });
    const file = [
      { name: 'Keep', rateCents: cents(100), notes: '' }, // no slots in the file: unchanged
      { name: 'Change', rateCents: cents(100), notes: '', slots: 5 },
      { name: 'Same', rateCents: cents(100), notes: '', slots: 2 },
      { name: 'Fresh', rateCents: cents(100), notes: '', slots: 4 },
      { name: 'Fresh too', rateCents: cents(100), notes: '' },
    ];
    const preview = felice.repo.previewResidentDjs(week.id, file);
    assert.deepEqual(
      preview.rows.map((r) => [r.name, r.status, r.slots, r.currentSlots]),
      [
        ['Keep', 'unchanged', 2, 2],
        ['Change', 'update', 5, 2],
        ['Same', 'unchanged', 2, 2],
        ['Fresh', 'new', 4, null],
        ['Fresh too', 'new', 1, null],
      ],
    );
    assert.deepEqual(preview.rows.map((r) => r.total), [200, 500, 200, 400, 100], 'what each DJ is paid for the week: a rate of 100 times the slots');
    assert.equal(preview.total, 1400, 'the preview total is what the file pays, not the rates added up');
    const done = felice.repo.importResidentDjs(week.id, file);
    assert.equal(done.total, 1400);
    const slots = Object.fromEntries(felice.repo.getWeek(week.id).items.filter((i) => i.isDj).map((i) => [i.name, i.slots]));
    assert.deepEqual(slots, { Keep: 2, Change: 5, Same: 2, Fresh: 4, 'Fresh too': 1 });
    assert.equal(felice.repo.weekSummaries(202611, 202611)[0]!.byCategory.resident, 1400);
    felice.repo.importRecurringDjs([{ name: 'Standing', rateCents: cents(100), notes: '', slots: 3 }]);
    assert.equal(felice.repo.recurringItems().find((i) => i.name === 'Standing')!.slots, 3);
  });

  test('a file can have a Slots (or Nights) column, left empty to keep the slots, and a bad number skips the row', async () => {
    const data = await workbook({
      DJs: [
        ['Name', 'Rate', 'Slots'],
        ['One', 100, 2],
        ['Two', 100, null],
        ['Three', 100, 0],
        ['Four', 100, 15],
        ['Five', 100, 1.5],
        ['Six', 100, 'x'],
      ],
    });
    const parsed = await parseResidentDjs(data);
    assert.deepEqual(
      parsed.djs.map((d) => [d.name, d.slots]),
      [
        ['One', 2],
        ['Two', undefined],
      ],
    );
    assert.equal(parsed.warnings.length, 4);
    assert.match(parsed.warnings[0]!, /Row 4 skipped: check the slots/);
    const nights = await parseResidentDjs(await workbook({ DJs: [['DJ', 'Fee', 'Nights'], ['A', 50, 3]] }));
    assert.equal(nights.djs[0]!.slots, 3);
    const csv = await parseResidentDjs(Buffer.from('Name,Rate,Slots\nA,50,2\n'));
    assert.equal(csv.djs[0]!.slots, 2);
    assert.equal('slots' in (await parseResidentDjs(await workbook({ DJs: [['Name', 'Rate'], ['A', 50]] }))).djs[0]!, false);
  });
});

describe('a DJ listed more than once is a DJ with more than one slot', () => {
  const names = (djs: { name: string; rateCents: number; slots?: number; notes: string }[]) => djs.map((d) => [d.name, d.rateCents, d.slots, d.notes]);

  test('a DJ listed once for each night gets that many slots, not just the first', async () => {
    const parsed = await parseResidentDjs(
      await workbook({
        DJs: [
          ['Name', 'Rate', 'Notes'],
          ['DJ Ann', 1500, 'Friday'],
          ['DJ Bob', 1200, ''],
          ['dj ann', 1500, 'Saturday'],
          ['DJ Ann', 1500, 'Friday'],
          ['DJ Cy', 900, ''],
        ],
      }),
    );
    assert.deepEqual(parsed.warnings, [], 'the same rate each time is nothing to check');
    assert.deepEqual(names(parsed.djs), [
      ['DJ Ann', cents(1500), 3, 'Friday; Saturday'],
      ['DJ Bob', cents(1200), undefined, ''],
      ['DJ Cy', cents(900), undefined, ''],
    ]);
  });

  test('a DJ listed once keeps their slots as they were, and the rows of a Slots column are added up', async () => {
    const parsed = await parseResidentDjs(
      await workbook({
        DJs: [
          ['Name', 'Rate', 'Slots'],
          ['DJ Ann', 1000, 2],
          ['DJ Ann', 1000, null],
          ['DJ Bob', 500, 3],
          ['DJ Cy', 400, null],
        ],
      }),
    );
    assert.deepEqual(parsed.djs.map((d) => [d.name, d.slots]), [['DJ Ann', 3], ['DJ Bob', 3], ['DJ Cy', undefined]]);
  });

  test('it is the same from a CSV file, and the import pays the rate for every slot', async () => {
    const { djs, warnings } = await parseResidentDjs(Buffer.from('Name,Rate\nDJ Ann,1500\nDJ Ann,1500\nDJ Ann,1500\nDJ Bob,1200\n'));
    assert.deepEqual(warnings, []);
    const felice = createStores(openDb(':memory:')).forOrg('felice')!;
    const week = felice.repo.createWeek({ year: 2026, month: 11, weekNo: 1, notes: '' }, false);
    const preview = felice.repo.previewResidentDjs(week.id, djs);
    assert.deepEqual(preview.rows.map((r) => [r.name, r.slots, r.total]), [['DJ Ann', 3, 4500], ['DJ Bob', 1, 1200]]);
    felice.repo.importResidentDjs(week.id, djs);
    const lines = felice.repo.getWeek(week.id).items;
    assert.deepEqual(lines.map((i) => [i.name, i.slots, i.rate, i.amount]), [['DJ Ann', 3, 1500, 4500], ['DJ Bob', 1, 1200, 1200]]);
    assert.equal(felice.repo.paymentSchedule(week.id).total, 5700);
  });

  test('rows with different rates are paid at the average rate, so the total is the file\'s, and it says so', async () => {
    const parsed = await parseResidentDjs(
      await workbook({
        DJs: [
          ['Name', 'Rate'],
          ['DJ Ann', 1000],
          ['DJ Ann', 1500],
        ],
      }),
    );
    assert.equal(parsed.djs[0]!.slots, 2);
    assert.equal(parsed.djs[0]!.rateCents, cents(1250));
    assert.equal(parsed.warnings.length, 1);
    assert.match(parsed.warnings[0]!, /DJ Ann is listed 2 times with different rates.*2 slots at the average rate/);
  });

  test('a DJ cannot go past 14 slots: the extra rows are skipped and reported', async () => {
    const rows: (string | number)[][] = [['Name', 'Rate'], ...Array.from({ length: 16 }, () => ['DJ Ann', 100])];
    const parsed = await parseResidentDjs(await workbook({ DJs: rows }));
    assert.equal(parsed.djs[0]!.slots, 14);
    assert.equal(parsed.warnings.length, 2);
    assert.match(parsed.warnings[0]!, /skipped: DJ Ann would have more than 14 slots/);
  });

  const flat = (rows: (string | number)[][]) =>
    workbook({ 'Line Items': [['Year', 'Month', 'Week', 'Category', 'Name', 'Amount', 'Rider cost', 'Notes', 'Resident DJ'], ...rows] });

  test('in a planned-weeks file a DJ listed again in the same week has another slot; another week is its own', async () => {
    const parsed = await parseWorkbook(
      await flat([
        [2026, 11, 1, 'Resident DJs', 'DJ Ann', 1000, 0, 'Friday', 'Yes'],
        [2026, 11, 1, 'Resident DJs', 'DJ Bob', 500, 0, '', 'Yes'],
        [2026, 11, 1, 'Resident DJs', 'dj ann', 1000, 0, 'Saturday', 'Yes'],
        [2026, 11, 1, 'Resident DJs', 'DJ Ann', 1000, 0, 'Friday', 'Yes'],
        [2026, 11, 2, 'Resident DJs', 'DJ Ann', 1000, 0, '', 'Yes'],
      ]),
      2026,
    );
    assert.deepEqual(parsed.warnings, []);
    const [w1, w2] = parsed.weeks;
    assert.deepEqual(w1!.items.map((i) => [i.name, i.amountCents, i.slots, i.notes]), [
      ['DJ Ann', cents(1000), 3, 'Friday; Saturday'],
      ['DJ Bob', cents(500), undefined, ''],
    ]);
    assert.deepEqual(w2!.items.map((i) => [i.name, i.slots]), [['DJ Ann', undefined]]);
  });

  test('in a planned-weeks file, different rates are averaged with a warning, and 14 slots is the most', async () => {
    const parsed = await parseWorkbook(
      await flat([
        [2026, 11, 1, 'Resident DJs', 'DJ Ann', 1000, 0, '', 'Yes'],
        [2026, 11, 1, 'Resident DJs', 'DJ Ann', 1500, 0, '', 'Yes'],
        ...Array.from({ length: 14 }, () => [2026, 11, 2, 'Resident DJs', 'DJ Bob', 100, 0, '', 'Yes']),
        [2026, 11, 2, 'Resident DJs', 'DJ Bob', 100, 0, '', 'Yes'],
      ]),
      2026,
    );
    const [w1, w2] = parsed.weeks;
    assert.deepEqual([w1!.items[0]!.slots, w1!.items[0]!.amountCents], [2, cents(1250)]);
    assert.equal(w2!.items[0]!.slots, 14);
    assert.equal(parsed.warnings.length, 2);
    assert.match(parsed.warnings[0]!, /DJ Ann is listed with different rates/);
    assert.match(parsed.warnings[1]!, /skipped: DJ Bob would have more than 14 slots/);
  });
});

describe('a database from before slots existed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fp-slots-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('every existing line counts as one slot, and the data is kept', () => {
    const path = join(dir, 'old.db');
    const first = openDb(path);
    const felice = createStores(first).forOrg('felice')!;
    const week = felice.repo.createWeek({ year: 2026, month: 11, weekNo: 1, notes: '' }, false);
    felice.repo.addResidentDj(week.id, { name: 'Old DJ', rateCents: cents(700), notes: '', slots: 3 });
    felice.repo.addRecurringDj({ name: 'Old standing', rateCents: cents(100), notes: '', slots: 2 });
    first.exec('ALTER TABLE items DROP COLUMN slots; ALTER TABLE recurring_items DROP COLUMN slots;');
    first.exec('ALTER TABLE items DROP COLUMN rate_cents; ALTER TABLE recurring_items DROP COLUMN rate_cents;');
    first.close();

    const old = new DatabaseSync(path, { readOnly: true });
    assert.equal((old.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('items') WHERE name = 'slots'").get() as { n: number }).n, 0);
    old.close();

    const upgraded = openDb(path);
    try {
      const store = createStores(upgraded).forOrg('felice')!;
      const items = store.repo.getWeek(week.id).items;
      // The amount the line had (3 slots at 700) is kept, so no total changes; it is now one slot at that rate.
      assert.deepEqual(items.map((i) => [i.name, i.amount, i.slots, i.rate]), [['Old DJ', 2100, 1, 2100]]);
      assert.deepEqual(store.repo.recurringItems().map((i) => [i.slots, i.amount, i.rate]), [[1, 200, 200]]);
    } finally {
      upgraded.close();
    }
  });
});

describe('a database that has slots but was not yet paid per slot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fp-rate-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('every line keeps what it was paid, and its rate is that shared over its slots', () => {
    const path = join(dir, 'slots-only.db');
    const first = openDb(path);
    const felice = createStores(first).forOrg('felice')!;
    const week = felice.repo.createWeek({ year: 2026, month: 11, weekNo: 1, notes: '' }, false);
    felice.repo.addResidentDj(week.id, { name: 'Three nights', rateCents: cents(700), notes: '', slots: 3 });
    felice.repo.addResidentDj(week.id, { name: 'One night', rateCents: cents(500), notes: '' });
    felice.repo.addRecurringDj({ name: 'Standing', rateCents: cents(250), notes: '', slots: 2 });
    felice.repo.addItem(week.id, { category: 'standard', name: 'MC', amountCents: cents(300), notes: '' });
    first.exec('ALTER TABLE items DROP COLUMN rate_cents; ALTER TABLE recurring_items DROP COLUMN rate_cents;');
    first.close();
    const second = openDb(path);
    try {
      const store = createStores(second).forOrg('felice')!;
      const lines = store.repo.getWeek(week.id).items;
      assert.deepEqual(lines.filter((i) => i.isDj).map((i) => [i.name, i.slots, i.rate, i.amount]), [['Three nights', 3, 700, 2100], ['One night', 1, 500, 500]]);
      assert.equal(lines.find((i) => i.category === 'standard')!.rate, undefined, 'only DJ lines have a rate');
      assert.deepEqual(store.repo.recurringItems().map((i) => [i.slots, i.rate, i.amount]), [[2, 250, 500]]);
      assert.equal(store.repo.weekSummaries(202611, 202611)[0]!.total, 2900, 'no total changed');
    } finally {
      second.close();
    }
  });
});

describe('the slots report and periods that start or end in a week', () => {
  let app: Running;
  const week = async (org: string, year: number, month: number, weekNo: number) => (await app.call('POST', `/orgs/${org}/weeks`, { year, month, weekNo })).body.id as number;
  const dj = (org: string, weekId: number, name: string, slots?: number) => app.call('POST', `/orgs/${org}/weeks/${weekId}/resident-djs`, { name, rate: 1000, slots });
  const act = (org: string, weekId: number, amount: number) =>
    app.call('POST', `/orgs/${org}/weeks/${weekId}/items`, { category: 'headline', name: 'Act', amount, riderCost: 0 });

  before(async () => {
    app = await start();
    await app.login();
    // Felice: November W1 to W3, December W1.
    const f = [await week('felice', 2040, 11, 1), await week('felice', 2040, 11, 2), await week('felice', 2040, 11, 3), await week('felice', 2040, 12, 1)];
    await dj('felice', f[0]!, 'DJ Ann', 2);
    await dj('felice', f[0]!, 'DJ Bob');
    await dj('felice', f[1]!, 'DJ Ann', 3);
    await dj('felice', f[2]!, 'dj ann'); // the same DJ, written differently
    await dj('felice', f[3]!, 'DJ Cy', 5);
    for (const [i, amount] of [100, 200, 400, 800].entries()) await act('felice', f[i]!, amount);
    // Alur: one week in November, with a DJ who also plays for Felice.
    const a = await week('alur', 2040, 11, 2);
    await dj('alur', a, 'DJ Bob', 4);
    await dj('alur', a, 'DJ Zed');
    await dj('alur', a, 'DJ Abe'); // the same slots and weeks as DJ Zed: ordered by name
    await act('alur', a, 50);
  });
  after(() => app.close());

  const slotsOf = (rows: { name: string; slots: number }[]) => rows.map((r) => [r.name, r.slots]);

  test('one organisation: slots and weeks for each DJ, most slots first', async () => {
    const r = await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11&to=2040-12');
    assert.equal(r.status, 200);
    assert.deepEqual(slotsOf(r.body.rows), [['DJ Ann', 6], ['DJ Cy', 5], ['DJ Bob', 1]]);
    const ann = r.body.rows.find((x: { name: string }) => x.name === 'DJ Ann');
    assert.deepEqual([ann.slots, ann.weeks], [6, 3]);
    assert.deepEqual(r.body.totals, { slots: 12, weeks: 5, djs: 3, byOrg: { felice: { slots: 12, weeks: 5, djs: 3 } } });
    assert.deepEqual([r.body.from, r.body.to], ['2040-11', '2040-12']);
  });

  test('a period of weeks counts only the weeks in it', async () => {
    const r = await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11-W2&to=2040-12-W1');
    assert.deepEqual(slotsOf(r.body.rows), [['DJ Cy', 5], ['DJ Ann', 4]], 'W1 of November is outside the period');
    assert.deepEqual([r.body.from, r.body.to], ['2040-11', '2040-12'], 'the answer names the months');
    const one = await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11-W3&to=2040-11-W3');
    assert.deepEqual(slotsOf(one.body.rows), [['dj ann', 1]], 'the name is as written in the weeks that are counted');
    assert.deepEqual((await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11-W4&to=2040-11-W5')).body.rows, []);
  });

  test('a period inside one month can run from one week to another, and must not end before it starts', async () => {
    const r = await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11-W1&to=2040-11-W2');
    assert.equal(r.body.totals.slots, 6);
    error(await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11-W3&to=2040-11-W2'), 400, /from must be on or before to/);
    assert.equal((await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11-W2&to=2040-11')).status, 200, 'a week to the end of a month');
    assert.equal((await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11&to=2040-11-W1')).status, 200, 'the start of a month to a week');
  });

  test('a week number must be 1 to 5', async () => {
    for (const bad of ['2040-11-W0', '2040-11-W6', '2040-11-2', '2040-11-W']) {
      error(await app.call('GET', `/orgs/felice/reports/dj-slots?from=${bad}&to=2040-12`), 400, /from must be a month in the form YYYY-MM/);
    }
    error(await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11&to=2040-12-W9'), 400, /to must be a month/);
  });

  test('combined: one row per DJ across organisations, with the split, and every organisation present', async () => {
    const r = await app.call('GET', '/master/dj-slots?from=2040-11&to=2040-12');
    assert.deepEqual(slotsOf(r.body.rows), [['DJ Ann', 6], ['DJ Bob', 5], ['DJ Cy', 5], ['DJ Abe', 1], ['DJ Zed', 1]]);
    const bob = r.body.rows.find((x: { name: string }) => x.name === 'DJ Bob');
    assert.deepEqual(bob.byOrg, { felice: { slots: 1, weeks: 1 }, alur: { slots: 4, weeks: 1 } });
    const cy = r.body.rows.find((x: { name: string }) => x.name === 'DJ Cy');
    assert.deepEqual(cy.byOrg.alur, { slots: 0, weeks: 0 });
    assert.deepEqual(r.body.totals, {
      slots: 18,
      weeks: 8,
      djs: 5,
      byOrg: { felice: { slots: 12, weeks: 5, djs: 3 }, alur: { slots: 6, weeks: 3, djs: 3 } },
    });
  });

  test('with nothing in the period there are no rows, and still a total for every organisation', async () => {
    const r = await app.call('GET', '/master/dj-slots?from=2039-01&to=2039-02');
    assert.deepEqual(r.body.rows, []);
    assert.deepEqual(r.body.totals, { slots: 0, weeks: 0, djs: 0, byOrg: { felice: { slots: 0, weeks: 0, djs: 0 }, alur: { slots: 0, weeks: 0, djs: 0 } } });
  });

  test('the other reports follow the weeks too', async () => {
    const months = await app.call('GET', '/orgs/felice/reports/summary?from=2040-11&to=2040-12');
    assert.deepEqual([months.body.totals.weeks, months.body.totals.total], [4, 13500], 'each DJ is paid their rate times their slots');
    const some = await app.call('GET', '/orgs/felice/reports/summary?from=2040-11-W2&to=2040-12-W1');
    assert.deepEqual([some.body.totals.weeks, some.body.totals.total], [3, 10400]);
    const weekly = await app.call('GET', '/orgs/felice/reports/summary?from=2040-11-W2&to=2040-11-W3&groupBy=week');
    assert.deepEqual(weekly.body.rows.map((r: { weekNo: number }) => r.weekNo), [2, 3]);
    const top = await app.call('GET', '/orgs/felice/reports/top?from=2040-11-W2&to=2040-11-W3&category=headline');
    assert.deepEqual([top.body[0].name, top.body[0].count, top.body[0].total], ['Act', 2, 600]);
    const bookings = await app.call('GET', '/orgs/felice/reports/resident-bookings?from=2040-11-W3&to=2040-12-W1');
    assert.deepEqual(bookings.body.rows.map((r: { name: string; bookings: number }) => [r.name, r.bookings]), [['dj ann', 1], ['DJ Cy', 1]]);
    assert.equal((await app.call('GET', '/orgs/felice/reports/variance?from=2040-11-W2&to=2040-11-W3')).body.totals.weeksPlanned, 2);
    assert.equal((await app.call('GET', '/orgs/felice/reports/allocations?from=2040-11-W2&to=2040-11-W3')).status, 200);
    assert.equal((await app.call('GET', '/orgs/felice/budget?from=2040-11-W2&to=2040-11-W3')).body.combined.weeks, 2);
    assert.equal((await app.call('GET', '/orgs/felice/weeks?from=2040-11-W2&to=2040-11-W3')).body.length, 2);
    assert.equal((await app.call('GET', '/orgs/felice/weeks?from=2040-11&to=2040-12')).body.length, 4);
    assert.equal((await app.call('GET', '/master/summary?from=2040-11-W2&to=2040-11-W2')).body.totals.weeks, 2, 'both organisations have a week 2');

    // Actuals, and the lump sums, follow the weeks as well.
    const felice = createStores(app.db).forOrg('felice')!;
    const section = [{ heading: 'Residents', group: 'resident' as const, amountCents: 1000, sheetCents: 1000, paidCents: 0 }];
    for (const weekNo of [2, 3]) felice.repo.importActualWeek({ year: 2040, month: 11, weekNo, label: `W${weekNo}`, sections: section });
    assert.equal((await app.call('GET', '/orgs/felice/actuals?from=2040-11&to=2040-11')).body.length, 2);
    assert.equal((await app.call('GET', '/orgs/felice/actuals?from=2040-11-W3&to=2040-11-W3')).body.length, 1);
    assert.equal((await app.call('GET', '/orgs/felice/reports/variance?from=2040-11-W3&to=2040-11-W3')).body.totals.weeksCompared, 1);
    const w2 = felice.repo.weekSummaries(204011, 204011, 2, 2)[0]!;
    felice.repo.setAllocations(w2.id, { resident: 5000 });
    assert.equal((await app.call('GET', '/orgs/felice/reports/allocations?from=2040-11-W2&to=2040-11-W2')).body.totals.resident.weeks, 1);
    assert.equal((await app.call('GET', '/orgs/felice/reports/allocations?from=2040-11-W3&to=2040-12-W1')).body.totals.resident.weeks, 0);
  });

  test('slots are validated when a DJ is added or changed', async () => {
    const w = await week('felice', 2041, 1, 1);
    for (const bad of [0, 15, 1.5, 'x']) error(await dj('felice', w, `Bad ${bad}`, bad as number), 400, /slots must be a whole number between 1 and 14/);
    const ok = await dj('felice', w, 'Good', 14);
    assert.equal(ok.status, 201);
    assert.equal(ok.body.slots, 14);
    const empty = await app.call('POST', `/orgs/felice/weeks/${w}/resident-djs`, { name: 'Blank', rate: 10, slots: '' });
    assert.equal(empty.body.slots, 1);
    const changed = await app.call('PUT', `/orgs/felice/items/${ok.body.id}`, { category: 'resident', name: 'Good', amount: 1000, notes: '', slots: 7 });
    assert.equal(changed.body.slots, 7);
    error(await app.call('PUT', `/orgs/felice/items/${ok.body.id}`, { category: 'resident', name: 'Good', amount: 1000, notes: '', slots: 99 }), 400, /slots must be/);
    const rec = await app.call('POST', '/orgs/felice/recurring/resident-djs', { name: 'Standing', rate: 10, slots: 2 });
    assert.equal(rec.body.slots, 2);
    assert.equal((await app.call('PUT', `/orgs/felice/recurring/${rec.body.id}`, { category: 'resident', name: 'Standing', amount: 10, notes: '', slots: 6 })).body.slots, 6);
  });

  test('a backup keeps the slots, and restoring a backup made before slots existed gives every DJ one slot', async () => {
    const withSlots = await (await app.admin()).call('GET', '/backup');
    assert.equal(withSlots.status, 200);
    const restored = await (await app.admin()).upload('/backup/restore', withSlots.buffer);
    assert.equal(restored.status, 200, JSON.stringify(restored.body));
    assert.equal((await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11&to=2040-12')).body.totals.slots, 12);

    const dir = mkdtempSync(join(tmpdir(), 'fp-old-backup-'));
    try {
      const path = join(dir, 'old.db');
      const old = openDb(path);
      const felice = createStores(old).forOrg('felice')!;
      const w = felice.repo.createWeek({ year: 2040, month: 11, weekNo: 1, notes: '' }, false);
      felice.repo.addResidentDj(w.id, { name: 'Before slots', rateCents: 100, notes: '', slots: 4 });
      old.exec('ALTER TABLE items DROP COLUMN slots; ALTER TABLE recurring_items DROP COLUMN slots;');
      const copy = join(dir, 'copy.db');
      old.exec(`VACUUM INTO '${copy}'`);
      old.close();
      const { readFileSync } = await import('node:fs');
      const done = await (await app.admin()).upload('/backup/restore', readFileSync(copy));
      assert.equal(done.status, 200, JSON.stringify(done.body));
      const r = await app.call('GET', '/orgs/felice/reports/dj-slots?from=2040-11&to=2040-12');
      assert.deepEqual(slotsOf(r.body.rows), [['Before slots', 1]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
