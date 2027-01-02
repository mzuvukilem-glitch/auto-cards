import express, { Router, type Request, type Response } from 'express';
import { ALLOCATION_KEYS } from '../../shared/allocations.ts';
import { categoryLabel, groupTotals, hasRiderCost, monthLabel, weekLabel } from '../../shared/categories.ts';
import type { ActualImportPreview, CompareReport, GroupBy, ImportResult } from '../../shared/types.ts';
import { applyAdjustments, listSheets, loadWorkbook, readSheet, summarise, toPreviewSections } from './actuals.ts';
import { TEMPLATES, templateById } from './templates.ts';
import { buildBudgetExport, buildExport, buildMonthPaymentSchedules, buildPaymentSchedule, parseHosts, parseResidentDjs, parseRiderPrices, parseWorkbook } from './excel.ts';
import type { NewDj, NewItem, NewPrice, NewRiderLine } from './repo.ts';
import { adminRoutes } from './admin.ts';
import { permissionIn, requireRole, userOf, visibleOrganisations } from './auth.ts';
import type { OrganisationStore } from './organisations.ts';
import type { Backups } from './snapshot.ts';
import type { Scope, Stores } from './stores.ts';
import type { UserStore } from './users.ts';
import * as v from './validate.ts';

type Body = Record<string, unknown>;

const body = (req: Request): Body => (req.body && typeof req.body === 'object' ? (req.body as Body) : {});

/** The organisation (or combined scope) the request is for, set by the :org route guard. */
const scopeOf = (res: Response): Scope => res.locals.scope as Scope;

function itemFrom(b: Body): NewItem {
  const category = v.category(b.category);
  const isBlank = (x: unknown) => x === undefined || x === null || (typeof x === 'string' && x.trim() === '');
  const needsRider = hasRiderCost(category);

  // Headline acts and hosts must be captured with both a Rate and a Rider Cost (0 is allowed if there is no rider).
  if (needsRider && isBlank(b.amount)) throw new v.HttpError(400, `${categoryLabel(category)}: the rate is required`);
  if (needsRider && isBlank(b.riderCost)) throw new v.HttpError(400, `${categoryLabel(category)}: the rider cost is required (enter 0 if there is none)`);

  return {
    category,
    name: v.text(b.name, 'name', 200, true),
    amountCents: v.money(b.amount, needsRider ? 'rate' : 'amount'),
    riderCents: needsRider ? v.money(b.riderCost, 'rider cost') : 0,
    notes: v.text(b.notes, 'notes', 1000),
    slots: slotsFrom(b),
  };
}

/** One entry of the rider price list. */
function priceFrom(b: Body): NewPrice {
  if (b.cost === undefined || b.cost === null || (typeof b.cost === 'string' && b.cost.trim() === '')) {
    throw new v.HttpError(400, 'Rider price: the cost is required');
  }
  return { name: v.text(b.name, 'name', 200, true), costCents: v.money(b.cost, 'cost') };
}

/** The items asked for on one rider: a name, the price of one, and how many. */
function riderLinesFrom(b: Body): NewRiderLine[] {
  if (!Array.isArray(b.lines)) throw new v.HttpError(400, 'lines must be a list');
  if (b.lines.length > 100) throw new v.HttpError(400, 'A rider can have at most 100 items');
  return b.lines.map((raw, i) => {
    const line = raw && typeof raw === 'object' ? (raw as Body) : {};
    const n = `item ${i + 1}`;
    if (line.unitCost === undefined || line.unitCost === null || (typeof line.unitCost === 'string' && line.unitCost.trim() === '')) {
      throw new v.HttpError(400, `Rider ${n}: the cost is required`);
    }
    const unitCents = v.money(line.unitCost, `Rider ${n} cost`);
    if (unitCents > 1_000_000_00) throw new v.HttpError(400, `Rider ${n} cost must be at most 1,000,000`);
    return { name: v.text(line.name, `Rider ${n} name`, 200, true), unitCents, quantity: v.int(line.quantity, `Rider ${n} quantity`, 1, 9999) };
  });
}

/** The slots (nights) of a Resident DJ, 1 to 14, or undefined when the request does not give them. */
function slotsFrom(b: Body): number | undefined {
  return b.slots === undefined || b.slots === null || b.slots === '' ? undefined : v.int(b.slots, 'slots', 1, 14);
}

/** One resident DJ: a name and a rate (0 is allowed, for example an unpaid guest slot). */
function djFrom(b: Body): NewDj {
  if (b.rate === undefined || b.rate === null || (typeof b.rate === 'string' && b.rate.trim() === '')) {
    throw new v.HttpError(400, 'Resident DJs: the rate is required');
  }
  return {
    name: v.text(b.name, 'name', 200, true),
    rateCents: v.money(b.rate, 'rate'),
    notes: v.text(b.notes, 'notes', 1000),
    slots: slotsFrom(b),
  };
}

/** Reads an uploaded .xlsx or .csv list of resident DJs. */
async function djListFrom(req: Request) {
  const data = req.body;
  if (!Buffer.isBuffer(data) || data.length === 0) throw new v.HttpError(400, 'Upload an Excel (.xlsx) or CSV file');
  return parseResidentDjs(data);
}

/** Reads an uploaded .xlsx or .csv list of hosts and promoters. */
async function hostListFrom(req: Request) {
  const data = req.body;
  if (!Buffer.isBuffer(data) || data.length === 0) throw new v.HttpError(400, 'Upload an Excel (.xlsx) or CSV file');
  return parseHosts(data);
}

/** Reads an uploaded .xlsx or .csv rider price list. */
async function priceListFrom(req: Request) {
  const data = req.body;
  if (!Buffer.isBuffer(data) || data.length === 0) throw new v.HttpError(400, 'Upload an Excel (.xlsx) or CSV file');
  return parseRiderPrices(data);
}
/** Reads an uploaded expense workbook (.xlsx). */
async function expenseWorkbookFrom(req: Request) {
  const data = req.body;
  if (!Buffer.isBuffer(data) || data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) {
    throw new v.HttpError(400, 'Upload an Excel .xlsx file');
  }
  return loadWorkbook(data);
}

/** Section totals the person changed in the preview: { "MISCELLENIOUS": 9500 }. */
function adjustmentsFrom(value: unknown): Record<string, number> {
  if (value === undefined || value === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(value));
  } catch {
    throw new v.HttpError(400, 'adjust must be JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new v.HttpError(400, 'adjust must be an object');
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length > 20) throw new v.HttpError(400, 'Too many adjusted sections');
  const out: Record<string, number> = {};
  for (const [heading, amount] of entries) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000) {
      throw new v.HttpError(400, `The adjusted amount for "${heading}" must be a number from 0 to 1,000,000,000`);
    }
    out[heading] = amount;
  }
  return out;
}

const isDryRun = (req: Request) => req.query.dryRun === '1' || req.query.dryRun === 'true';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The percentage in the query, when the person is trying one out. Undefined means use the saved one. */
const budgetOverride = (req: Request) => (req.query.percent === undefined ? undefined : v.percent(req.query.percent));

function groupBy(value: unknown): GroupBy {
  if (value === undefined || value === 'month') return 'month';
  if (value === 'week') return 'week';
  throw new v.HttpError(400, 'groupBy must be "month" or "week"');
}

export function apiRoutes(stores: Stores, backups: Backups, users: UserStore, organisations: OrganisationStore): Router {
  const root = Router();

  // Only the organisations this person may open, each with what they may do there.
  root.get('/orgs', (_req, res) => {
    res.json(visibleOrganisations(userOf(res), stores.organisations));
  });

  // A company's logo. Anyone who may open the company can load it, and so can an administrator (who sets it up).
  root.get('/orgs/:org/logo', (req, res) => {
    const slug = String(req.params.org);
    const user = userOf(res);
    const logo = user.role === 'admin' || permissionIn(user, slug) ? organisations.logo(slug) : undefined;
    if (!logo) throw new v.HttpError(404, 'No logo');
    res.set('Cache-Control', 'private, max-age=31536000, immutable').type(logo.type).send(logo.data);
  });

  // --- Administration: users, organisations, backup and restore (administrators only) ---------------
  root.use('/admin', requireRole('admin'), adminRoutes(users, organisations, stores, backups));

  // --- Backup and restore (the whole database, every company) -----------------------
  root.use('/backup', requireRole('admin'));
  root.get('/backup', (_req, res) => {
    const { data, filename } = backups.download();
    res.set('Cache-Control', 'no-store').type('application/octet-stream').attachment(filename).send(data);
  });

  // Upload a backup file as the raw request body. ?dryRun=1 only checks it and reports what it holds.
  root.post('/backup/restore', express.raw({ type: () => true, limit: '200mb' }), (req, res) => {
    const data = req.body;
    if (!Buffer.isBuffer(data) || data.length === 0) throw new v.HttpError(400, 'Upload a backup (.db) file');
    if (isDryRun(req)) {
      res.json(backups.check(data));
      return;
    }
    const result = backups.restore(data);
    stores.refresh(); // a company that was deleted and is in the backup is back
    res.json(result);
  });

  // --- Import templates --------------------------------------------------------
  // Example files for every import, generated on request so they always match what the importers accept.
  root.get('/templates', (_req, res) => {
    res.json(TEMPLATES.map(({ id, file, title, description }) => ({ id, file, title, description })));
  });

  root.get('/templates/:id', async (req, res) => {
    const template = templateById(String(req.params.id));
    if (!template) throw new v.HttpError(404, 'Template not found');
    res.type(template.type).attachment(template.file).send(await template.build());
  });

  // ===========================================================================
  // One organisation: /api/orgs/:org/...
  // ===========================================================================
  const org = Router();

  // --- Weeks -----------------------------------------------------------------
  org.get('/weeks', (req, res) => {
    const { from, to } = req.query;
    const range = from || to ? v.period(from, to) : null;
    res.json(scopeOf(res).repo.weekSummaries(range?.from.ym ?? 200001, range?.to.ym ?? 210012, range?.from.weekNo, range?.to.weekNo));
  });

  org.post('/weeks', (req, res) => {
    const b = body(req);
    const week = scopeOf(res).repo.createWeek(
      {
        year: v.int(b.year, 'year', 2000, 2100),
        month: v.int(b.month, 'month', 1, 12),
        weekNo: v.int(b.weekNo, 'weekNo', 1, 5),
        notes: v.text(b.notes, 'notes', 1000),
      },
      b.copyRecurring === true,
    );
    res.status(201).json(week);
  });

  org.get('/weeks/:id', (req, res) => {
    res.json(scopeOf(res).repo.getWeek(v.id(req.params.id)));
  });

  org.patch('/weeks/:id', (req, res) => {
    res.json(scopeOf(res).repo.updateWeekNotes(v.id(req.params.id), v.text(body(req).notes, 'notes', 1000)));
  });

  org.delete('/weeks/:id', (req, res) => {
    scopeOf(res).repo.deleteWeek(v.id(req.params.id));
    res.status(204).end();
  });

  // --- Lump sums for Resident DJs and Hosts & Promoters ----------------------------
  // Body: { resident?: number | null, hosts?: number | null } in rand. A key left out is not changed; null clears it.
  org.put('/weeks/:id/allocations', (req, res) => {
    const b = body(req);
    const patch: { resident?: number | null; hosts?: number | null } = {};
    for (const key of ALLOCATION_KEYS) if (b[key] !== undefined) patch[key] = v.allocation(b[key], `${key} lump sum`);
    res.json(scopeOf(res).repo.setAllocations(v.id(req.params.id), patch));
  });

  // --- Line items ------------------------------------------------------------
  org.post('/weeks/:id/items', (req, res) => {
    res.status(201).json(scopeOf(res).repo.addItem(v.id(req.params.id), itemFrom(body(req))));
  });

  org.put('/items/:id', (req, res) => {
    res.json(scopeOf(res).repo.updateItem(v.id(req.params.id), itemFrom(body(req))));
  });

  org.delete('/items/:id', (req, res) => {
    scopeOf(res).repo.deleteItem(v.id(req.params.id));
    res.status(204).end();
  });

  // --- Rider prices and the rider calculator ------------------------------------------------
  org.get('/rider-prices', (_req, res) => {
    res.json(scopeOf(res).repo.riderPrices());
  });
  org.post('/rider-prices', (req, res) => {
    res.status(201).json(scopeOf(res).repo.addRiderPrice(priceFrom(body(req))));
  });
  // Upload an .xlsx or .csv as the raw request body. ?dryRun=1 previews without saving.
  org.post('/rider-prices/import', express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
    const { repo } = scopeOf(res);
    const parsed = await priceListFrom(req);
    const result = isDryRun(req) ? repo.previewRiderPrices(parsed.prices) : repo.importRiderPrices(parsed.prices);
    res.json({ ...result, warnings: parsed.warnings });
  });
  org.put('/rider-prices/:id', (req, res) => {
    res.json(scopeOf(res).repo.updateRiderPrice(v.id(req.params.id), priceFrom(body(req))));
  });
  org.delete('/rider-prices/:id', (req, res) => {
    scopeOf(res).repo.deleteRiderPrice(v.id(req.params.id));
    res.status(204).end();
  });
  // The rider of a headline act or host. Saving it sets that booking's rider cost to the total.
  org.get('/items/:id/rider', (req, res) => {
    res.json(scopeOf(res).repo.itemRider(v.id(req.params.id)));
  });
  org.put('/items/:id/rider', (req, res) => {
    res.json(scopeOf(res).repo.setItemRider(v.id(req.params.id), riderLinesFrom(body(req))));
  });
  // Copies this booking's rider onto other headline acts and hosts, replacing their riders.
  org.post('/items/:id/rider/copy', (req, res) => {
    const { toItemIds } = body(req);
    if (!Array.isArray(toItemIds)) throw new v.HttpError(400, 'toItemIds must be a list');
    if (toItemIds.length > 100) throw new v.HttpError(400, 'A rider can be copied to at most 100 bookings at once');
    res.json(scopeOf(res).repo.copyItemRider(v.id(req.params.id), toItemIds.map((x) => v.id(x, 'toItemIds'))));
  });

  // --- Resident DJs (individual DJs, each with a rate, linked to a week) -----
  org.post('/weeks/:id/resident-djs', (req, res) => {
    res.status(201).json(scopeOf(res).repo.addResidentDj(v.id(req.params.id), djFrom(body(req))));
  });

  // Upload an .xlsx or .csv as the raw request body. ?dryRun=1 previews without saving.
  org.post('/weeks/:id/resident-djs/import', express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
    const { repo } = scopeOf(res);
    const weekId = v.id(req.params.id);
    const { djs, warnings } = await djListFrom(req);
    const result = isDryRun(req) ? repo.previewResidentDjs(weekId, djs) : repo.importResidentDjs(weekId, djs);
    res.json({ ...result, warnings });
  });

  org.get('/weeks/:id/payment-schedule', (req, res) => {
    res.json(scopeOf(res).repo.paymentSchedule(v.id(req.params.id)));
  });

  org.get('/weeks/:id/payment-schedule.xlsx', async (req, res) => {
    const { repo, orgs } = scopeOf(res);
    const week = repo.getWeek(v.id(req.params.id));
    const schedule = repo.paymentSchedule(week.id);
    if (schedule.count === 0) throw new v.HttpError(400, 'This week has no resident DJs to pay yet');
    const file = await buildPaymentSchedule(schedule, orgs[0]!.name);
    const stamp = `${week.year}-${String(week.month).padStart(2, '0')}-W${week.weekNo}`;
    res.type(XLSX).attachment(`${orgs[0]!.slug}_resident-dj-payments_${stamp}.xlsx`).send(file);
  });

  // Payment schedules as a workbook with a tab per week, for Google Sheets (File > Import). Without ?week the whole
  // month is one workbook; with ?week=2 only that week's tab, to add to the month's spreadsheet as the weeks go by.
  // Resident DJs and hosts & promoters are always separate workbooks.
  const monthSchedules = (kind: 'dj' | 'host') => async (req: Request, res: Response) => {
    const { repo, orgs } = scopeOf(res);
    const m = v.month(req.params.month, 'month');
    const only = req.query.week === undefined ? null : v.int(req.query.week, 'week', 1, 5);
    const weeks = repo
      .weekSummaries(m.ym, m.ym)
      .filter((w) => only === null || w.weekNo === only)
      .map((w) => ({ weekNo: w.weekNo, schedule: kind === 'dj' ? repo.paymentSchedule(w.id) : repo.hostPaymentSchedule(w.id) }));
    const file = await buildMonthPaymentSchedules(weeks, orgs[0]!.name, monthLabel(m.year, m.month), kind);
    const name = kind === 'dj' ? 'resident-dj-payments' : 'host-payments';
    res.type(XLSX).attachment(`${orgs[0]!.slug}_${name}_${m.key}${only === null ? '' : `-W${only}`}.xlsx`).send(file);
  };
  org.get('/months/:month/payment-schedules.xlsx', monthSchedules('dj'));
  org.get('/months/:month/host-payment-schedules.xlsx', monthSchedules('host'));

  // --- Hosts & promoters: bulk import and the payment schedule ---------------
  // Upload an .xlsx or .csv as the raw request body. ?dryRun=1 previews without saving.
  org.post('/weeks/:id/hosts/import', express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
    const { repo } = scopeOf(res);
    const weekId = v.id(req.params.id);
    const { hosts, warnings } = await hostListFrom(req);
    const result = isDryRun(req) ? repo.previewHosts(weekId, hosts) : repo.importHosts(weekId, hosts);
    res.json({ ...result, warnings });
  });
  org.get('/weeks/:id/host-payment-schedule', (req, res) => {
    res.json(scopeOf(res).repo.hostPaymentSchedule(v.id(req.params.id)));
  });
  org.get('/weeks/:id/host-payment-schedule.xlsx', async (req, res) => {
    const { repo, orgs } = scopeOf(res);
    const week = repo.getWeek(v.id(req.params.id));
    const schedule = repo.hostPaymentSchedule(week.id);
    if (schedule.count === 0) throw new v.HttpError(400, 'This week has no hosts or promoters to pay yet');
    const file = await buildPaymentSchedule(schedule, orgs[0]!.name, 'host');
    const stamp = `${week.year}-${String(week.month).padStart(2, '0')}-W${week.weekNo}`;
    res.type(XLSX).attachment(`${orgs[0]!.slug}_host-payments_${stamp}.xlsx`).send(file);
  });
  // --- Recurring costs (added to every new week) ----------------------------
  org.post('/recurring/hosts/import', express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
    const { repo } = scopeOf(res);
    const { hosts, warnings } = await hostListFrom(req);
    const result = isDryRun(req) ? repo.previewRecurringHosts(hosts) : repo.importRecurringHosts(hosts);
    res.json({ ...result, warnings });
  });
  org.post('/recurring/resident-djs', (req, res) => {
    res.status(201).json(scopeOf(res).repo.addRecurringDj(djFrom(body(req))));
  });

  org.post('/recurring/resident-djs/import', express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
    const { repo } = scopeOf(res);
    const { djs, warnings } = await djListFrom(req);
    const result = isDryRun(req) ? repo.previewRecurringDjs(djs) : repo.importRecurringDjs(djs);
    res.json({ ...result, warnings });
  });

  org.get('/recurring', (_req, res) => {
    res.json(scopeOf(res).repo.recurringItems());
  });

  org.post('/recurring', (req, res) => {
    res.status(201).json(scopeOf(res).repo.addRecurring(itemFrom(body(req))));
  });

  org.put('/recurring/:id', (req, res) => {
    res.json(scopeOf(res).repo.updateRecurring(v.id(req.params.id), itemFrom(body(req))));
  });

  org.delete('/recurring/:id', (req, res) => {
    scopeOf(res).repo.deleteRecurring(v.id(req.params.id));
    res.status(204).end();
  });

  // --- Reports ---------------------------------------------------------------
  org.get('/reports/summary', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.summary(from, to, groupBy(req.query.groupBy)));
  });

  org.get('/reports/allocations', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.allocations(from, to, groupBy(req.query.groupBy)));
  });
  org.get('/reports/top', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    const limit = req.query.limit === undefined ? 10 : v.int(req.query.limit, 'limit', 1, 100);
    res.json(scopeOf(res).reports.top(from, to, v.category(req.query.category), limit));
  });

  org.get('/reports/resident-bookings', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.residentBookings(from, to));
  });

  org.get('/reports/dj-slots', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.djSlots(from, to));
  });
  org.get('/reports/compare', (req, res) => {
    const { reports } = scopeOf(res);
    const { mode, a, b } = req.query;
    if (mode === 'week') {
      res.json(reports.compareWeeks(v.id(a, 'a'), v.id(b, 'b')));
    } else if (mode === 'month' || mode === undefined) {
      res.json(reports.compareMonths(v.month(a, 'a'), v.month(b, 'b')));
    } else {
      throw new v.HttpError(400, 'mode must be "month" or "week"');
    }
  });

  org.get('/reports/export.xlsx', async (req, res) => {
    const { reports, orgs } = scopeOf(res);
    const { from, to } = v.period(req.query.from, req.query.to);
    const by = groupBy(req.query.groupBy);
    const report = reports.summary(from, to, by);
    const file = await buildExport(report, reports.lineItems(from, to), `${orgs[0]!.name} report`, orgs, reports.allocations(from, to, by));
    res
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .attachment(`${orgs[0]!.slug}_${from.key}_to_${to.key}.xlsx`)
      .send(file);
  });

  // --- Budget model -----------------------------------------------------------
  // The average planned week and the same week moved by a percentage. ?percent= models another percentage
  // without saving it; PUT saves the organisation's percentage, which the dashboard and the combined view use.
  org.get('/budget', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.budget(from, to, budgetOverride(req)));
  });
  org.put('/budget', (req, res) => {
    res.json({ percent: scopeOf(res).repo.setBudgetPercent(v.percent(body(req).percent)) });
  });
  org.get('/budget/export.xlsx', async (req, res) => {
    const { reports, orgs } = scopeOf(res);
    const { from, to } = v.period(req.query.from, req.query.to);
    const file = await buildBudgetExport(reports.budget(from, to, budgetOverride(req)), `${orgs[0]!.name}`);
    res.type(XLSX).attachment(`${orgs[0]!.slug}_budget_${from.key}_to_${to.key}.xlsx`).send(file);
  });
  // --- Actual expenditure ----------------------------------------------------
  // One tab of the weekly expense workbook is one week. Only the section totals are read and stored.
  org.get('/actuals', (req, res) => {
    const { from, to } = req.query;
    const range = from || to ? v.period(from, to) : null;
    res.json(scopeOf(res).repo.actualSummaries(range?.from.ym ?? 200001, range?.to.ym ?? 210012, range?.from.weekNo, range?.to.weekNo));
  });

  org.get('/actuals/:id', (req, res) => {
    res.json(scopeOf(res).repo.getActualWeek(v.id(req.params.id)));
  });

  org.delete('/actuals/:id', (req, res) => {
    scopeOf(res).repo.deleteActualWeek(v.id(req.params.id));
    res.status(204).end();
  });

  // Upload the workbook as the raw request body to list its tabs.
  org.post('/actuals/sheets', express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
    res.json(listSheets(await expenseWorkbookFrom(req)));
  });

  // Upload the workbook as the raw body, and say which tab and which week. ?dryRun=1 previews without saving.
  org.post('/actuals/import', express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
    const { repo } = scopeOf(res);
    const wb = await expenseWorkbookFrom(req);
    const sheet = v.text(req.query.sheet, 'sheet', 100, true);
    const ws = wb.getWorksheet(sheet);
    if (!ws) throw new v.HttpError(400, `The workbook has no tab called "${sheet}"`);
    const year = v.int(req.query.year, 'year', 2000, 2100);
    const month = v.int(req.query.month, 'month', 1, 12);
    const weekNo = v.int(req.query.weekNo, 'weekNo', 1, 5);

    const read = readSheet(ws);
    const chosen = applyAdjustments(read.sections, adjustmentsFrom(req.query.adjust));
    const sum = summarise(chosen.sections);
    const ym = year * 100 + month;
    const plan = repo.weekSummaries(ym, ym).find((w) => w.weekNo === weekNo);
    const warnings = [...read.warnings];
    if (!plan) warnings.push(`${weekLabel(year, month, weekNo)} has no plan, so its planned total is R0.00.`);

    const preview: ActualImportPreview = {
      applied: false,
      tab: read.tab,
      year,
      month,
      weekNo,
      total: sum.total,
      paid: sum.paid,
      byGroup: sum.byGroup,
      sections: toPreviewSections(chosen.sections),
      planned: plan ? { total: plan.total, byGroup: groupTotals(plan.byCategory) } : null,
      replaces: repo.hasActualWeek(year, month, weekNo),
      adjusted: chosen.adjusted,
      warnings,
    };

    if (!isDryRun(req)) {
      repo.importActualWeek({
        year,
        month,
        weekNo,
        label: read.tab,
        sections: chosen.sections.map((s) => ({
          heading: s.heading.slice(0, 200),
          group: s.group,
          amountCents: s.cents,
          sheetCents: s.sheetCents,
          paidCents: s.paidCents,
        })),
      });
      preview.applied = true;
    }
    res.json(preview);
  });

  org.get('/reports/variance', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.variance(from, to, groupBy(req.query.groupBy)));
  });

  // --- Import ----------------------------------------------------------------
  // Upload the .xlsx as the raw request body. ?dryRun=1 previews without saving.
  org.post('/import', express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
    const { repo, orgs } = scopeOf(res);
    const data = req.body;
    if (!Buffer.isBuffer(data) || data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) {
      throw new v.HttpError(400, 'Upload an Excel .xlsx file');
    }
    const year = req.query.year === undefined ? new Date().getFullYear() : v.int(req.query.year, 'year', 2000, 2100);
    const dryRun = req.query.dryRun === '1' || req.query.dryRun === 'true';

    const parsed = await parseWorkbook(data, year, orgs[0]);
    if (parsed.weeks.length === 0) throw new v.HttpError(400, 'No weeks were found in the file');

    const result: ImportResult = {
      format: parsed.format,
      applied: false,
      warnings: parsed.warnings,
      weeks: parsed.weeks.map((w) => ({
        year: w.year,
        month: w.month,
        weekNo: w.weekNo,
        label: weekLabel(w.year, w.month, w.weekNo, true),
        itemCount: w.items.length,
        total: w.items.reduce((s, i) => s + i.amountCents + (i.riderCents ?? 0), 0) / 100,
        exists: repo.findWeek(w.year, w.month, w.weekNo) !== null,
      })),
    };

    if (!dryRun) {
      repo.importWeeks(parsed.weeks);
      result.applied = true;
    }
    res.json(result);
  });

  root.use(
    '/orgs/:org',
    (req, res, next) => {
      const slug = String(req.params.org);
      const permission = permissionIn(userOf(res), slug);
      const scope = permission ? stores.forOrg(slug) : undefined;
      // Someone with no access to a company gets the same answer as for one that does not exist.
      if (!scope) {
        res.status(404).json({ error: 'Organisation not found' });
        return;
      }
      if (permission === 'view' && req.method !== 'GET' && req.method !== 'HEAD') {
        res.status(403).json({ error: `You have view-only access to ${scope.orgs[0]!.name}` });
        return;
      }
      res.locals.scope = scope;
      next();
    },
    org,
  );

  // ===========================================================================
  // Master (all organisations combined, read-only): /api/master/...
  // ===========================================================================
  const master = Router();
  master.use(requireRole('superuser'));
  master.use((_req, res, next) => {
    res.locals.scope = stores.all();
    next();
  });

  master.get('/summary', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.summary(from, to, groupBy(req.query.groupBy)));
  });

  master.get('/allocations', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.allocations(from, to, groupBy(req.query.groupBy)));
  });
  master.get('/top', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    const limit = req.query.limit === undefined ? 10 : v.int(req.query.limit, 'limit', 1, 100);
    res.json(scopeOf(res).reports.top(from, to, v.category(req.query.category), limit));
  });

  master.get('/variance', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.variance(from, to, groupBy(req.query.groupBy)));
  });

  master.get('/dj-slots', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.djSlots(from, to));
  });
  master.get('/resident-bookings', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.residentBookings(from, to));
  });

  // mode=org: one organisation against another over a period (a and b are organisation slugs).
  // mode=month: one combined month against another (a and b are YYYY-MM).
  master.get('/compare', (req, res) => {
    const { mode, a, b } = req.query;
    if (mode === 'org') {
      const { from, to } = v.period(req.query.from, req.query.to);
      const sideFor = (slug: unknown) => {
        const scope = stores.forOrg(String(slug));
        if (!scope) throw new v.HttpError(404, 'Organisation not found');
        const o = scope.orgs[0]!;
        return scope.reports.periodSide(from, to, o.name, o.slug);
      };
      const result: CompareReport = { mode: 'org', a: sideFor(a), b: sideFor(b) };
      res.json(result);
    } else if (mode === 'month' || mode === undefined) {
      res.json(scopeOf(res).reports.compareMonths(v.month(a, 'a'), v.month(b, 'b')));
    } else {
      throw new v.HttpError(400, 'mode must be "org" or "month"');
    }
  });

  master.get('/export.xlsx', async (req, res) => {
    const { reports, orgs } = scopeOf(res);
    const { from, to } = v.period(req.query.from, req.query.to);
    const by = groupBy(req.query.groupBy);
    const report = reports.summary(from, to, by);
    const file = await buildExport(report, reports.lineItems(from, to), 'Combined report', orgs, reports.allocations(from, to, by));
    res
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .attachment(`combined_${from.key}_to_${to.key}.xlsx`)
      .send(file);
  });

  master.get('/budget', (req, res) => {
    const { from, to } = v.period(req.query.from, req.query.to);
    res.json(scopeOf(res).reports.budget(from, to, budgetOverride(req)));
  });
  master.get('/budget/export.xlsx', async (req, res) => {
    const { reports } = scopeOf(res);
    const { from, to } = v.period(req.query.from, req.query.to);
    const file = await buildBudgetExport(reports.budget(from, to, budgetOverride(req)), 'Combined');
    res.type(XLSX).attachment(`combined_budget_${from.key}_to_${to.key}.xlsx`).send(file);
  });
  root.use('/master', master);

  return root;
}
