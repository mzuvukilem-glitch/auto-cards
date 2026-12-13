import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import ExcelJS from 'exceljs';
import { buildMonthPaymentSchedules } from '../src/excel.ts';
import type { PaymentSchedule } from '../../shared/types.ts';
import { start, type Reply, type Running } from './support.ts';

const schedule = (weekId: number, names: string[]): PaymentSchedule => ({
  weekId,
  label: `May 2031 W${weekId}`,
  batchSize: 5,
  count: names.length,
  total: names.length * 100,
  batches: names.length
    ? [{ batchNo: 1, total: names.length * 100, payments: names.map((name, i) => ({ no: i + 1, name, amount: 100, notes: '' })) }]
    : [],
});

async function load(file: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file as unknown as ExcelJS.Buffer);
  return wb;
}
const column = (ws: ExcelJS.Worksheet, col: number) => {
  const out: string[] = [];
  ws.eachRow((row) => out.push(String(row.getCell(col).value ?? '')));
  return out;
};

describe('building a month of payment schedules', () => {
  test('makes a tab per week that has someone to pay, laid out like the single-week schedule', async () => {
    const weeks = [
      { weekNo: 1, schedule: schedule(1, ['DJ A', 'DJ B']) },
      { weekNo: 2, schedule: schedule(2, []) },
      { weekNo: 3, schedule: schedule(3, ['DJ C']) },
    ];
    const wb = await load(await buildMonthPaymentSchedules(weeks, 'Felice', 'May 2031', 'dj'));
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['Week 1', 'Week 3']);
    const first = wb.getWorksheet('Week 1')!;
    assert.match(String(first.getCell('A1').value), /Felice resident DJ payments: May 2031 W1/);
    assert.match(String(first.getCell('A2').value), /2 DJs in 1 batches of up to 5/);
    assert.equal(first.getCell('C4').value, 'DJ');
    assert.deepEqual(column(first, 3).filter((t) => /^DJ [A-Z]$|total/i.test(t)), ['DJ A', 'DJ B', 'Batch 1 total', 'Total to pay']);
    assert.equal((first.views[0] as { ySplit?: number }).ySplit, 4);
  });

  test('uses the host wording for hosts and promoters', async () => {
    const wb = await load(await buildMonthPaymentSchedules([{ weekNo: 2, schedule: schedule(2, ['Host A']) }], 'Alur', 'May 2031', 'host'));
    const ws = wb.getWorksheet('Week 2')!;
    assert.match(String(ws.getCell('A1').value), /Alur hosts & promoters payments/);
    assert.equal(ws.getCell('C4').value, 'Host / promoter');
  });

  test('says so in one tab when nobody is booked in the month', async () => {
    const dj = await load(await buildMonthPaymentSchedules([{ weekNo: 1, schedule: schedule(1, []) }], 'Felice', 'May 2031', 'dj'));
    assert.deepEqual(dj.worksheets.map((w) => w.name), ['No payments']);
    assert.equal(dj.worksheets[0]!.getCell('A1').value, 'Felice has no resident DJs booked in May 2031.');
    const host = await load(await buildMonthPaymentSchedules([], 'Felice', 'May 2031', 'host'));
    assert.equal(host.worksheets[0]!.getCell('A1').value, 'Felice has no hosts and promoters booked in May 2031.');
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
  const newWeek = async (org: string, month: number, weekNo: number) => (await app.call('POST', `/orgs/${org}/weeks`, { year: 2031, month, weekNo })).body.id as number;

  test('keeps resident DJs and hosts in separate workbooks, with a tab per week of the month', async () => {
    const w1 = await newWeek('felice', 5, 1);
    const w2 = await newWeek('felice', 5, 2);
    const other = await newWeek('felice', 6, 1);
    await app.call('POST', `/orgs/felice/weeks/${w1}/resident-djs`, { name: 'DJ One', rate: 1000 });
    await app.call('POST', `/orgs/felice/weeks/${w2}/resident-djs`, { name: 'DJ Two', rate: 900 });
    await app.call('POST', `/orgs/felice/weeks/${w2}/items`, { category: 'hosts', name: 'Host Two', amount: 700, riderCost: 0 });
    await app.call('POST', `/orgs/felice/weeks/${other}/resident-djs`, { name: 'June DJ', rate: 500 });

    const djs = await app.call('GET', '/orgs/felice/months/2031-05/payment-schedules.xlsx');
    assert.equal(djs.status, 200);
    assert.match(djs.headers.get('content-type') ?? '', /spreadsheetml/);
    assert.match(djs.headers.get('content-disposition') ?? '', /filename=felice_resident-dj-payments_2031-05\.xlsx/);
    const djBook = await load(djs.buffer);
    assert.deepEqual(djBook.worksheets.map((w) => w.name), ['Week 1', 'Week 2']);
    const djNames = djBook.worksheets.flatMap((w) => column(w, 3));
    assert.ok(djNames.includes('DJ One') && djNames.includes('DJ Two'));
    assert.ok(!djNames.includes('Host Two') && !djNames.includes('June DJ'));

    const hosts = await app.call('GET', '/orgs/felice/months/2031-05/host-payment-schedules.xlsx');
    assert.equal(hosts.status, 200);
    assert.match(hosts.headers.get('content-disposition') ?? '', /filename=felice_host-payments_2031-05\.xlsx/);
    const hostBook = await load(hosts.buffer);
    assert.deepEqual(hostBook.worksheets.map((w) => w.name), ['Week 2']);
    const hostNames = column(hostBook.worksheets[0]!, 3);
    assert.ok(hostNames.includes('Host Two'));
    assert.ok(!hostNames.some((n) => n.startsWith('DJ')));
  });

  test('exports just one week as a single tab to add to the month spreadsheet', async () => {
    const w1 = await newWeek('felice', 7, 1);
    const w2 = await newWeek('felice', 7, 2);
    await app.call('POST', `/orgs/felice/weeks/${w1}/resident-djs`, { name: 'Early DJ', rate: 100 });
    await app.call('POST', `/orgs/felice/weeks/${w2}/resident-djs`, { name: 'Later DJ', rate: 200 });
    await app.call('POST', `/orgs/felice/weeks/${w2}/items`, { category: 'hosts', name: 'Later Host', amount: 300, riderCost: 0 });

    const dj = await app.call('GET', '/orgs/felice/months/2031-07/payment-schedules.xlsx?week=2');
    assert.match(dj.headers.get('content-disposition') ?? '', /filename=felice_resident-dj-payments_2031-07-W2\.xlsx/);
    const djBook = await load(dj.buffer);
    assert.deepEqual(djBook.worksheets.map((w) => w.name), ['Week 2']);
    assert.ok(column(djBook.worksheets[0]!, 3).includes('Later DJ') && !column(djBook.worksheets[0]!, 3).includes('Early DJ'));

    const host = await app.call('GET', '/orgs/felice/months/2031-07/host-payment-schedules.xlsx?week=2');
    assert.match(host.headers.get('content-disposition') ?? '', /filename=felice_host-payments_2031-07-W2\.xlsx/);
    const hostBook = await load(host.buffer);
    assert.deepEqual(hostBook.worksheets.map((w) => w.name), ['Week 2']);
    assert.ok(column(hostBook.worksheets[0]!, 3).includes('Later Host'));

    const none = await load((await app.call('GET', '/orgs/felice/months/2031-07/host-payment-schedules.xlsx?week=1')).buffer);
    assert.deepEqual(none.worksheets.map((w) => w.name), ['No payments']);
  });

  test('gives a note instead of an error for a month with nobody to pay, and never shows another company', async () => {
    const empty = await load((await app.call('GET', '/orgs/felice/months/2031-09/payment-schedules.xlsx')).buffer);
    assert.deepEqual(empty.worksheets.map((w) => w.name), ['No payments']);
    const alur = await load((await app.call('GET', '/orgs/alur/months/2031-05/payment-schedules.xlsx')).buffer);
    assert.deepEqual(alur.worksheets.map((w) => w.name), ['No payments']);
  });

  test('refuses a bad month and a missing session', async () => {
    error(await app.call('GET', '/orgs/felice/months/2031-13/payment-schedules.xlsx'), 400, /month must be a month in the form YYYY-MM/);
    error(await app.call('GET', '/orgs/felice/months/May/host-payment-schedules.xlsx'), 400, /month must be a month in the form YYYY-MM/);
    error(await app.call('GET', '/orgs/felice/months/2031-05/payment-schedules.xlsx?week=6'), 400, /week/);
    error(await app.call('GET', '/orgs/felice/months/2031-05/payment-schedules.xlsx?week=abc'), 400, /week/);
    assert.equal((await app.bare('GET', '/api/orgs/felice/months/2031-05/payment-schedules.xlsx', {})).status, 401);
  });
});
