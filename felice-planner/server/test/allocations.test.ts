// Lump sums for Resident DJs and Hosts & Promoters: set on a week, the rates booked taken off, and the figures added up
// for the dashboards, the reports, the Excel export and the combined view.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import ExcelJS from 'exceljs';
import { ALLOCATIONS, allocationSpend, allocationStatus, emptyCell } from '../../shared/allocations.ts';
import { parseWorkbook } from '../src/excel.ts';
import { start, type Reply, type Running } from './support.ts';

describe('what has been spent from a lump sum', () => {
  const line = (category: 'resident' | 'hosts' | 'headline' | 'standard', amount: number, isDj = false) => ({ category, amount, isDj });
  test('is the rates of the DJs, or of the hosts, and nothing else', () => {
    const lines = [line('resident', 1000.1, true), line('resident', 500.2, true), line('hosts', 800), line('hosts', 200.05), line('headline', 9999), line('standard', 5)];
    assert.equal(allocationSpend(lines, 'resident'), 1500.3, 'no floating-point drift');
    assert.equal(allocationSpend(lines, 'hosts'), 1000.05);
    assert.equal(allocationSpend([], 'hosts'), 0);
  });
  test('ignores a lump-sum Resident DJs line once individual DJs exist, and counts it when there are none', () => {
    assert.equal(allocationSpend([line('resident', 12000), line('resident', 700, true)], 'resident'), 700);
    assert.equal(allocationSpend([line('resident', 12000)], 'resident'), 12000);
  });
  test('status says how much is left, and which side of the lump sum the rates are on', () => {
    assert.deepEqual(allocationStatus(5000, 4500), { remaining: 500, state: 'under' });
    assert.deepEqual(allocationStatus(5000, 5200.5), { remaining: -200.5, state: 'over' });
    assert.deepEqual(allocationStatus(5000, 5000), { remaining: 0, state: 'on' });
    assert.deepEqual(allocationStatus(0.3, 0.1 + 0.2), { remaining: 0, state: 'on' });
  });
  test('the two lump sums are Resident DJs and Hosts & Promoters, and an empty cell is all zero', () => {
    assert.deepEqual(ALLOCATIONS.map((a) => [a.key, a.label]), [['resident', 'Resident DJs'], ['hosts', 'Hosts & Promoters']]);
    assert.deepEqual(emptyCell(), { allocated: 0, spent: 0, remaining: 0, weeks: 0, weeksOver: 0 });
  });
});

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
const range = 'from=2026-05&to=2026-06';
const get = (path: string) => app.call('GET', path);

/**
 * Felice, May W1: Resident DJs lump sum 5000 with 3000 + 1500 booked (500 under); Hosts lump sum 1000 with a host at 1200
 * and a rider of 300 (200 over, the rider is not counted). May W2: Resident DJs 2000 with 2500 booked (500 over); a host
 * at 900 but no lump sum for hosts, so it is not counted. June W1 has nothing set. Alur, May W1: DJs lump sum 1000, 400 booked.
 */
async function seed() {
  app.db.exec('DELETE FROM week_allocations; DELETE FROM rider_lines; DELETE FROM items; DELETE FROM weeks;');
  const week = async (org: string, month: number, weekNo: number) => (await app.call('POST', `/orgs/${org}/weeks`, { year: 2026, month, weekNo })).body.id as number;
  const add = (org: string, weekId: number, item: Record<string, unknown>) => app.call('POST', `/orgs/${org}/weeks/${weekId}/items`, item);
  const dj = (org: string, weekId: number, name: string, rate: number) => app.call('POST', `/orgs/${org}/weeks/${weekId}/resident-djs`, { name, rate });
  const w1 = await week('felice', 5, 1);
  const w2 = await week('felice', 5, 2);
  const june = await week('felice', 6, 1);
  const a1 = await week('alur', 5, 1);
  await dj('felice', w1, 'DJ A', 3000);
  await dj('felice', w1, 'DJ B', 1500);
  await add('felice', w1, { category: 'hosts', name: 'Host One', amount: 1200, riderCost: 300 });
  await dj('felice', w2, 'DJ C', 2500);
  await add('felice', w2, { category: 'hosts', name: 'Host Two', amount: 900, riderCost: 0 });
  await add('felice', june, { category: 'standard', name: 'MC', amount: 100 });
  await dj('alur', a1, 'DJ X', 400);
  await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, { resident: 5000, hosts: 1000 });
  await app.call('PUT', `/orgs/felice/weeks/${w2}/allocations`, { resident: 2000 });
  await app.call('PUT', `/orgs/alur/weeks/${a1}/allocations`, { resident: 1000 });
  return { w1, w2, june, a1 };
}

describe('setting a lump sum on a week', () => {
  test('sets, changes and clears each lump sum on its own, and the week carries them', async () => {
    const { w1, w2 } = await seed();
    assert.deepEqual((await get(`/orgs/felice/weeks/${w1}`)).body.allocations, { resident: 5000, hosts: 1000 });
    assert.deepEqual((await get(`/orgs/felice/weeks/${w2}`)).body.allocations, { resident: 2000, hosts: null });
    const changed = await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, { resident: 5500.5 });
    assert.deepEqual([changed.status, changed.body], [200, { resident: 5500.5, hosts: 1000 }], 'a key left out is not changed');
    assert.deepEqual((await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, { hosts: null })).body, { resident: 5500.5, hosts: null }, 'null clears it');
    assert.deepEqual((await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, { resident: '0' })).body, { resident: 0, hosts: null }, 'zero is a lump sum, text is accepted');
    assert.deepEqual((await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, {})).body, { resident: 0, hosts: null }, 'nothing to change');
    await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, { resident: 5000, hosts: 1000 });
  });

  test('refuses anything that is not a lump sum of 0 or more', async () => {
    const { w1 } = await seed();
    for (const resident of [-1, 'x', '', 1_000_000_001, true]) error(await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, { resident }), 400, /resident lump sum/);
    error(await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, { hosts: -5 }), 400, /hosts lump sum/);
    assert.deepEqual((await get(`/orgs/felice/weeks/${w1}`)).body.allocations, { resident: 5000, hosts: 1000 }, 'nothing changed');
  });

  test('stays inside the organisation, cannot be set from the combined view, and needs a session', async () => {
    const { w1 } = await seed();
    error(await app.call('PUT', `/orgs/alur/weeks/${w1}/allocations`, { resident: 1 }), 404, /Week not found/);
    error(await app.call('PUT', '/orgs/felice/weeks/999999/allocations', { resident: 1 }), 404, /Week not found/);
    assert.equal((await app.call('PUT', `/master/weeks/${w1}/allocations`, { resident: 1 })).status, 404);
    assert.equal((await app.bare('PUT', `/api/orgs/felice/weeks/${w1}/allocations`, { headers: { 'x-requested-with': 'felice' } })).status, 401);
  });

  test('goes when the week goes', async () => {
    const { w1 } = await seed();
    await app.call('DELETE', `/orgs/felice/weeks/${w1}`);
    assert.equal(Number((app.db.prepare('SELECT COUNT(*) AS n FROM week_allocations WHERE week_id = ?').get(w1) as { n: number }).n), 0);
  });
});

describe('the lump sum report', () => {
  type Cell = { allocated: number; spent: number; remaining: number; weeks: number; weeksOver: number };
  const cell = (c: Cell) => [c.allocated, c.spent, c.remaining, c.weeks, c.weeksOver];

  test('by month: what was set aside, what the rates came to, what is left, and the weeks over', async () => {
    await seed();
    const r = await get(`/orgs/felice/reports/allocations?${range}&groupBy=month`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.from, r.body.to, r.body.groupBy], ['2026-05', '2026-06', 'month']);
    assert.deepEqual(r.body.rows.map((x: { label: string }) => x.label), ['May 2026', 'Jun 2026']);
    const may = r.body.rows[0];
    assert.deepEqual(cell(may.resident), [7000, 7000, 0, 2, 1], 'two weeks: 500 under and 500 over');
    assert.deepEqual(cell(may.hosts), [1000, 1200, -200, 1, 1], 'the rider is not counted, and a week with no lump sum is not counted');
    assert.deepEqual(cell(r.body.rows[1].resident), [0, 0, 0, 0, 0], 'a month with nothing set is empty');
    assert.deepEqual(Object.keys(may.byOrg), ['felice'], 'one organisation only');
    assert.deepEqual([cell(r.body.totals.resident), cell(r.body.totals.hosts)], [[7000, 7000, 0, 2, 1], [1000, 1200, -200, 1, 1]]);
  });

  test('by week: one row for each week that has a lump sum', async () => {
    await seed();
    const r = await get(`/orgs/felice/reports/allocations?${range}&groupBy=week`);
    assert.deepEqual(r.body.rows.map((x: { label: string; weekNo: number }) => [x.label, x.weekNo]), [['May 2026 W1', 1], ['May 2026 W2', 2]]);
    assert.deepEqual([cell(r.body.rows[0].resident), cell(r.body.rows[0].hosts)], [[5000, 4500, 500, 1, 0], [1000, 1200, -200, 1, 1]]);
    assert.deepEqual([cell(r.body.rows[1].resident), cell(r.body.rows[1].hosts)], [[2000, 2500, -500, 1, 1], [0, 0, 0, 0, 0]]);
  });

  test('a lump-sum Resident DJs line counts only while there are no individual DJs, and the period can be narrowed', async () => {
    const { w2 } = await seed();
    await app.call('POST', `/orgs/felice/weeks/${w2}/items`, { category: 'resident', name: 'Old lump', amount: 9000 });
    const may = (await get(`/orgs/felice/reports/allocations?${range}&groupBy=month`)).body.rows[0];
    assert.deepEqual(cell(may.resident), [7000, 7000, 0, 2, 1], 'the lump-sum line is ignored next to the DJs');
    const none = (await get('/orgs/felice/reports/allocations?from=2020-01&to=2020-02&groupBy=week')).body;
    assert.deepEqual([none.rows, cell(none.totals.resident)], [[], [0, 0, 0, 0, 0]]);
  });

  test('the combined view adds the organisations, and keeps each one', async () => {
    await seed();
    const r = await get(`/master/allocations?${range}&groupBy=month`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const may = r.body.rows[0];
    assert.deepEqual(cell(may.resident), [8000, 7400, 600, 3, 1]);
    assert.deepEqual(cell(may.byOrg.felice.resident), [7000, 7000, 0, 2, 1]);
    assert.deepEqual(cell(may.byOrg.alur.resident), [1000, 400, 600, 1, 0]);
    assert.deepEqual(cell(r.body.totals.byOrg.alur.hosts), [0, 0, 0, 0, 0]);
    const weeks = (await get(`/master/allocations?${range}&groupBy=week`)).body.rows;
    assert.deepEqual(weeks.map((x: { label: string }) => x.label), ['May 2026 W1', 'May 2026 W2']);
    assert.deepEqual(cell(weeks[0].resident), [6000, 4900, 1100, 2, 0], 'the same week of both organisations is one row');
    assert.deepEqual((await get(`/orgs/alur/reports/allocations?${range}&groupBy=month`)).body.rows[0].resident.allocated, 1000, 'the other organisation sees only its own');
  });

  test('needs a period and a valid grouping', async () => {
    error(await get('/orgs/felice/reports/allocations'), 400, /from must be a month/);
    error(await get(`/master/allocations?${range}&groupBy=year`), 400, /groupBy/);
    assert.equal((await app.bare('GET', `/api/master/allocations?${range}`)).status, 401);
  });
});

describe('the report in the Excel export', () => {
  const load = async (reply: Reply) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(reply.buffer as unknown as ExcelJS.Buffer);
    return wb;
  };
  const rowOf = (ws: ExcelJS.Worksheet, label: string) => {
    let found: ExcelJS.CellValue[] | undefined;
    ws.eachRow((row) => {
      if (row.getCell(1).value === label && found === undefined) found = (row.values as ExcelJS.CellValue[]).slice(1);
    });
    return found;
  };

  test('has a Lump sums sheet with each period, the total, and the organisation', async () => {
    await seed();
    const r = await get(`/orgs/felice/reports/export.xlsx?${range}&groupBy=month`);
    assert.equal(r.status, 200);
    const wb = await load(r);
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Lump sums', 'Line Items']);
    const ws = wb.getWorksheet('Lump sums')!;
    assert.match(String(ws.getCell('A1').value), /Felice report: lump sums for Resident DJs and Hosts & Promoters, 2026-05 to 2026-06/);
    assert.deepEqual(rowOf(ws, 'Period'), ['Period', 'Resident DJs lump sum', 'Resident DJs spent', 'Resident DJs remaining', 'Hosts & Promoters lump sum', 'Hosts & Promoters spent', 'Hosts & Promoters remaining']);
    assert.deepEqual(rowOf(ws, 'May 2026'), ['May 2026', 7000, 7000, 0, 1000, 1200, -200]);
    assert.deepEqual(rowOf(ws, 'Total'), ['Total', 7000, 7000, 0, 1000, 1200, -200]);
    assert.equal(rowOf(ws, 'By organisation'), undefined, 'one organisation needs no breakdown');
  });

  test('the combined export adds a by-organisation block', async () => {
    await seed();
    const wb = await load(await get(`/master/export.xlsx?${range}&groupBy=week`));
    const ws = wb.getWorksheet('Lump sums')!;
    assert.deepEqual(rowOf(ws, 'May 2026 W1'), ['May 2026 W1', 6000, 4900, 1100, 1000, 1200, -200]);
    assert.ok(rowOf(ws, 'By organisation'));
    assert.deepEqual(rowOf(ws, 'Alur'), ['Alur', 1000, 400, 600, 0, 0, 0]);
    assert.deepEqual(rowOf(ws, 'Felice'), ['Felice', 7000, 7000, 0, 1000, 1200, -200]);
  });

  test('the export can still be imported again', async () => {
    await seed();
    const file = (await get(`/orgs/felice/reports/export.xlsx?${range}&groupBy=month`)).buffer;
    const parsed = await parseWorkbook(file, 2026);
    assert.equal(parsed.format, 'flat');
    assert.equal(parsed.weeks.reduce((n, w) => n + w.items.length, 0), 6);
  });
});

describe('lump sums and backups', () => {
  test('a restore brings back the lump sums that were set', async () => {
    const { w1 } = await seed();
    const backup = (await (await app.admin()).call('GET', '/backup')).buffer;
    await app.call('PUT', `/orgs/felice/weeks/${w1}/allocations`, { resident: null, hosts: 42 });
    assert.equal((await (await app.admin()).upload('/backup/restore', backup)).status, 200);
    assert.deepEqual((await get(`/orgs/felice/weeks/${w1}`)).body.allocations, { resident: 5000, hosts: 1000 });
  });
});
