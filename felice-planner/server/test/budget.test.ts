// The budget model: the average planned week, the same week moved by a percentage, its report, and how it reaches
// the dashboard (saved percentage) and the combined view.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import ExcelJS from 'exceljs';
import { adjust, buildBudgetModel, combine, figures, parsePercent, withPercent } from '../../shared/budget.ts';
import { emptyByCategory } from '../../shared/categories.ts';
import { start, type Reply, type Running } from './support.ts';

const by = (partial: Partial<ReturnType<typeof emptyByCategory>>) => ({ ...emptyByCategory(), ...partial });
const felice = { slug: 'felice', name: 'Felice' };

describe('percentages', () => {
  test('are numbers from -100 to 1000, kept to two decimals', () => {
    assert.equal(parsePercent(10), 10);
    assert.equal(parsePercent('-5'), -5);
    assert.equal(parsePercent('12.349'), 12.35);
    assert.equal(parsePercent(0), 0);
    assert.equal(parsePercent(-100), -100);
    assert.equal(parsePercent('1000'), 1000);
  });
  test('refuse anything else', () => {
    for (const bad of [-101, 1001, '', '  ', 'abc', null, undefined, NaN, Infinity, {}, true]) assert.equal(parsePercent(bad), null, String(bad));
  });
});

describe('the model', () => {
  test('figures add the categories up, so a breakdown always adds up', () => {
    const f = figures(by({ headline: 10.004, standard: 0.003 }));
    assert.deepEqual([f.byCategory.headline, f.byCategory.standard, f.total], [10, 0, 10]);
    assert.equal(figures(by({ headline: 0.1, resident: 0.2 })).total, 0.3, 'no floating-point drift');
  });

  test('adjusting raises or lowers every category by the percentage', () => {
    const base = figures(by({ headline: 8000, rider: 1000, standard: 500 }));
    const up = adjust(base, 10);
    assert.deepEqual([up.byCategory.headline, up.byCategory.rider, up.byCategory.standard, up.total], [8800, 1100, 550, 10450]);
    const down = adjust(base, -50);
    assert.deepEqual([down.byCategory.headline, down.total], [4000, 4750]);
    assert.equal(adjust(base, -100).total, 0);
    assert.equal(adjust(base, 0).total, base.total);
  });

  test('the average week is the period spend divided by its planned weeks, and the period is the spend itself', () => {
    const m = buildBudgetModel(felice, by({ headline: 16000, standard: 1000 }), 2, 10);
    assert.deepEqual([m.weeks, m.percent], [2, 10]);
    assert.deepEqual([m.weekly.baseline.byCategory.headline, m.weekly.baseline.total], [8000, 8500]);
    assert.deepEqual([m.weekly.adjusted.byCategory.headline, m.weekly.adjusted.total], [8800, 9350]);
    assert.deepEqual([m.period.baseline.total, m.period.adjusted.total], [17000, 18700]);
  });

  test('with no planned weeks there is no average week', () => {
    const m = buildBudgetModel(felice, by({}), 0, 25);
    assert.deepEqual([m.weekly.baseline.total, m.weekly.adjusted.total, m.period.adjusted.total], [0, 0, 0]);
  });

  test('another percentage can be tried on the same figures', () => {
    const m = buildBudgetModel(felice, by({ headline: 1000 }), 1, 0);
    const tried = withPercent(m, 20);
    assert.deepEqual([tried.percent, tried.weekly.adjusted.total, tried.weekly.baseline.total, tried.period.adjusted.total], [20, 1200, 1000, 1200]);
    assert.equal(m.percent, 0, 'the original is untouched');
  });

  test('one organisation keeps its own percentage; several come to the percentage the sums work out to', () => {
    const a = buildBudgetModel(felice, by({ headline: 1000 }), 1, 10);
    const alone = combine('2026-01', '2026-06', [a]);
    assert.equal(alone.combined.percent, 10);
    assert.equal(alone.combined.weeks, 1);
    const b = buildBudgetModel({ slug: 'alur', name: 'Alur' }, by({ standard: 3000 }), 3, 0);
    const both = combine('2026-01', '2026-06', [a, b]);
    assert.deepEqual([both.combined.weekly.baseline.total, both.combined.weekly.adjusted.total, both.combined.percent, both.combined.weeks], [2000, 2100, 5, 3]);
    assert.deepEqual([both.from, both.to, both.orgs.length], ['2026-01', '2026-06', 2]);
    const nothing = combine('2026-01', '2026-06', [buildBudgetModel(felice, by({}), 0, 10), b.weeks === 3 ? buildBudgetModel({ slug: 'alur', name: 'Alur' }, by({}), 0, 5) : b]);
    assert.equal(nothing.combined.percent, 0, 'nothing to adjust');
    assert.equal(combine('2026-01', '2026-06', []).combined.weeks, 0);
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
 * Felice, May: two planned weeks (headline 10000 + rider 2000 and MC 1000; headline 6000 and a lump of 3000 for DJs)
 * and a third week with nothing in it. Alur, June: one week with a camera at 500.
 */
async function seed() {
  const week = async (org: string, month: number, weekNo: number) => (await app.call('POST', `/orgs/${org}/weeks`, { year: 2026, month, weekNo })).body.id as number;
  const add = (org: string, weekId: number, item: Record<string, unknown>) => app.call('POST', `/orgs/${org}/weeks/${weekId}/items`, item);
  const w1 = await week('felice', 5, 1);
  const w2 = await week('felice', 5, 2);
  await week('felice', 5, 3);
  const a1 = await week('alur', 6, 1);
  await add('felice', w1, { category: 'headline', name: 'Act One', amount: 10000, riderCost: 2000 });
  await add('felice', w1, { category: 'standard', name: 'MC', amount: 1000 });
  await add('felice', w2, { category: 'headline', name: 'Act Two', amount: 6000, riderCost: 0 });
  await add('felice', w2, { category: 'resident', name: 'DJs', amount: 3000 });
  await add('alur', a1, { category: 'standard', name: 'Camera', amount: 500 });
}

describe('the budget of one organisation', () => {
  test('is the average planned week by category, and an empty week is not counted', async () => {
    await seed();
    const r = await get(`/orgs/felice/budget?${range}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const m = r.body.orgs[0];
    assert.deepEqual([r.body.from, r.body.to, r.body.orgs.length, m.slug, m.weeks, m.percent], ['2026-05', '2026-06', 1, 'felice', 2, 0]);
    assert.deepEqual(
      [m.weekly.baseline.byCategory.headline, m.weekly.baseline.byCategory.rider, m.weekly.baseline.byCategory.standard, m.weekly.baseline.byCategory.resident, m.weekly.baseline.total],
      [8000, 1000, 500, 1500, 11000],
    );
    assert.equal(m.period.baseline.total, 22000);
    assert.deepEqual(m.weekly.adjusted, m.weekly.baseline, 'no adjustment until one is saved');
    assert.deepEqual(r.body.combined.weekly, m.weekly, 'one organisation is its own combined view');
  });

  test('another organisation has its own figures, and a period with nothing planned has no average week', async () => {
    const alur = (await get(`/orgs/alur/budget?${range}`)).body.orgs[0];
    assert.deepEqual([alur.weeks, alur.weekly.baseline.total], [1, 500]);
    const none = (await get('/orgs/felice/budget?from=2020-01&to=2020-02')).body.orgs[0];
    assert.deepEqual([none.weeks, none.weekly.baseline.total, none.weekly.adjusted.total], [0, 0, 0]);
  });

  test('a saved percentage moves every category and the overall figure', async () => {
    const saved = await app.call('PUT', '/orgs/felice/budget', { percent: 10 });
    assert.deepEqual([saved.status, saved.body], [200, { percent: 10 }]);
    const m = (await get(`/orgs/felice/budget?${range}`)).body.orgs[0];
    assert.equal(m.percent, 10);
    assert.deepEqual([m.weekly.adjusted.byCategory.headline, m.weekly.adjusted.byCategory.rider, m.weekly.adjusted.total], [8800, 1100, 12100]);
    assert.deepEqual([m.weekly.baseline.total, m.period.adjusted.total], [11000, 24200]);
    assert.equal((await app.call('PUT', '/orgs/felice/budget', { percent: '-12.5' })).body.percent, -12.5, 'a percentage sent as text is accepted, and replaces the saved one');
    assert.equal((await get(`/orgs/felice/budget?${range}`)).body.orgs[0].percent, -12.5);
    assert.equal((await get(`/orgs/alur/budget?${range}`)).body.orgs[0].percent, 0, 'the other organisation is not affected');
  });

  test('a percentage in the request is tried without saving it', async () => {
    await app.call('PUT', '/orgs/felice/budget', { percent: 10 });
    const tried = (await get(`/orgs/felice/budget?${range}&percent=-50`)).body.orgs[0];
    assert.deepEqual([tried.percent, tried.weekly.adjusted.total], [-50, 5500]);
    assert.equal((await get(`/orgs/felice/budget?${range}&percent=0`)).body.orgs[0].percent, 0);
    assert.equal((await get(`/orgs/felice/budget?${range}`)).body.orgs[0].percent, 10, 'still the saved one');
  });

  test('refuses a percentage that is not a number from -100 to 1000, and a missing period', async () => {
    for (const percent of ['x', -101, 1001, '', null, undefined]) error(await app.call('PUT', '/orgs/felice/budget', { percent }), 400, /percent must be a number between -100 and 1000/);
    error(await app.call('PUT', '/orgs/felice/budget', {}), 400, /percent must be/);
    error(await get(`/orgs/felice/budget?${range}&percent=abc`), 400, /percent must be/);
    error(await get('/orgs/felice/budget'), 400, /from must be a month/);
    error(await get(`/orgs/nobody/budget?${range}`), 404, /Organisation not found/);
    assert.equal((await app.call('PUT', '/orgs/felice/budget', { percent: -100 })).status, 200);
    assert.equal((await get(`/orgs/felice/budget?${range}`)).body.orgs[0].weekly.adjusted.total, 0, '-100% lowers the budget to nothing');
    await app.call('PUT', '/orgs/felice/budget', { percent: 10 });
  });

  test('needs a signed-in session', async () => {
    assert.equal((await app.bare('GET', `/api/orgs/felice/budget?${range}`)).status, 401);
    assert.equal((await app.bare('PUT', '/api/orgs/felice/budget', { headers: { 'x-requested-with': 'felice' } })).status, 401);
  });
});

describe('the combined budget', () => {
  test('adds each organisation, each with its own saved percentage', async () => {
    await app.call('PUT', '/orgs/felice/budget', { percent: 10 });
    await app.call('PUT', '/orgs/alur/budget', { percent: 0 });
    const r = await get(`/master/budget?${range}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.orgs.map((o: { slug: string; percent: number; weeks: number }) => [o.slug, o.percent, o.weeks]), [['felice', 10, 2], ['alur', 0, 1]]);
    const c = r.body.combined;
    assert.deepEqual([c.weekly.baseline.total, c.weekly.adjusted.total, c.percent], [11500, 12600, 9.57]);
    assert.deepEqual([c.weekly.baseline.byCategory.standard, c.weekly.adjusted.byCategory.standard], [1000, 1050]);
    assert.deepEqual([c.period.baseline.total, c.period.adjusted.total], [22500, 24700]);
  });

  test('can try one percentage for every organisation, without saving it', async () => {
    const r = await get(`/master/budget?${range}&percent=20`);
    assert.deepEqual(r.body.orgs.map((o: { percent: number }) => o.percent), [20, 20]);
    assert.deepEqual([r.body.combined.weekly.adjusted.total, r.body.combined.percent], [13800, 20]);
    assert.equal((await get(`/orgs/alur/budget?${range}`)).body.orgs[0].percent, 0);
  });

  test('cannot change anything', async () => {
    assert.equal((await app.call('PUT', '/master/budget', { percent: 5 })).status, 404);
    error(await get('/master/budget'), 400, /from must be a month/);
  });
});

describe('the budget report', () => {
  const load = async (reply: Reply) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(reply.buffer as unknown as ExcelJS.Buffer);
    return wb;
  };
  const rowOf = (ws: ExcelJS.Worksheet, label: string) => {
    let found: (ExcelJS.CellValue)[] | undefined;
    ws.eachRow((row) => {
      if (row.getCell(1).value === label && found === undefined) found = (row.values as ExcelJS.CellValue[]).slice(1);
    });
    return found;
  };

  test('is an Excel workbook of the organisation: the week and the period, now and adjusted, by category', async () => {
    const r = await get(`/orgs/felice/budget/export.xlsx?${range}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /spreadsheetml/);
    assert.match(r.headers.get('content-disposition') ?? '', /filename=felice_budget_2026-05_to_2026-06\.xlsx/);
    const wb = await load(r);
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['Felice']);
    const ws = wb.worksheets[0]!;
    assert.match(String(ws.getCell('A1').value), /Felice: budget model/);
    assert.match(String(ws.getCell('A2').value), /Period 2026-05 to 2026-06\. Weeks planned: 2\. Budget adjustment: \+10%\./);
    assert.deepEqual(rowOf(ws, 'Headline Acts'), ['Headline Acts', 8000, 8800, 800, 16000, 17600, 1600]);
    assert.deepEqual(rowOf(ws, 'Overall'), ['Overall', 11000, 12100, 1100, 22000, 24200, 2200]);
  });

  test('uses the percentage being tried when one is given, and says when there is no adjustment', async () => {
    const wb = await load(await get(`/orgs/felice/budget/export.xlsx?${range}&percent=-50`));
    const ws = wb.worksheets[0]!;
    assert.match(String(ws.getCell('A2').value), /Budget adjustment: -50%\./);
    assert.deepEqual(rowOf(ws, 'Overall'), ['Overall', 11000, 5500, -5500, 22000, 11000, -11000]);
    const none = await load(await get(`/orgs/alur/budget/export.xlsx?${range}`));
    assert.match(String(none.worksheets[0]!.getCell('A2').value), /Budget adjustment: no adjustment\./);
  });

  test('for the combined view has a Combined sheet first, with each organisation below it, and a sheet per organisation', async () => {
    const r = await get(`/master/budget/export.xlsx?${range}`);
    assert.match(r.headers.get('content-disposition') ?? '', /filename=combined_budget_2026-05_to_2026-06\.xlsx/);
    const wb = await load(r);
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['Combined', 'Felice', 'Alur']);
    const ws = wb.worksheets[0]!;
    assert.match(String(ws.getCell('A1').value), /Combined: budget model/);
    assert.deepEqual(rowOf(ws, 'Overall'), ['Overall', 11500, 12600, 1100, 22500, 24700, 2200]);
    assert.deepEqual(rowOf(ws, 'Felice'), ['Felice', 11000, 12100, 1100, 10]);
    assert.deepEqual(rowOf(ws, 'Alur'), ['Alur', 500, 500, 0, 0]);
    assert.deepEqual(rowOf(wb.getWorksheet('Alur')!, 'Standard Costs'), ['Standard Costs', 500, 500, 0, 500, 500, 0]);
  });

  test('refuses a missing period and a bad percentage', async () => {
    error(await get('/orgs/felice/budget/export.xlsx'), 400, /from must be a month/);
    error(await get(`/master/budget/export.xlsx?${range}&percent=x`), 400, /percent must be/);
  });
});

describe('the saved budget and backups', () => {
  test('a restore brings back the percentages that were saved', async () => {
    await app.call('PUT', '/orgs/felice/budget', { percent: 7.5 });
    const backup = (await (await app.admin()).call('GET', '/backup')).buffer;
    await app.call('PUT', '/orgs/felice/budget', { percent: -3 });
    assert.equal((await (await app.admin()).upload('/backup/restore', backup)).status, 200);
    assert.equal((await get(`/orgs/felice/budget?${range}`)).body.orgs[0].percent, 7.5);
  });
});
