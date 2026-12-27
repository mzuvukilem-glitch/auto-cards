import type { DatabaseSync } from 'node:sqlite';
import {
  emptyByCategory,
  emptyByGroup,
  hasRiderCost,
  isCategory,
  PAYMENT_BATCH_SIZE,
  RECURRING_CATEGORIES,
  weekLabel,
  type CategoryKey,
  type VarianceGroupKey,
} from '../../shared/categories.ts';
import { ALLOCATION_KEYS, type AllocationKey } from '../../shared/allocations.ts';
import type {
  ActualSection,
  ActualWeekDetail,
  ActualWeekSummary,
  DjImportResult,
  DjImportRow,
  HostImportResult,
  HostImportRow,
  Item,
  PaymentSchedule,
  RecurringItem,
  RiderCalc,
  RiderLine,
  RiderPrice,
  RiderPriceImportResult,
  RiderPriceImportRow,
  Week,
  WeekAllocations,
  WeekDetail,
  WeekSummary,
} from '../../shared/types.ts';
import { COUNTED_ITEM, transaction } from './db.ts';
import { HttpError } from './validate.ts';

type Row = Record<string, unknown>;

export interface NewItem {
  category: CategoryKey;
  name: string;
  /**
   * Rate for headline acts and hosts; the cost for every other category. For a Resident DJ (`dj`) it is the rate for ONE
   * slot: the line's amount is this times `slots`.
   */
  amountCents: number;
  /** Rider cost of this booking. Only meaningful for headline acts and hosts; defaults to 0. */
  riderCents?: number;
  notes: string;
  /** True for an individual Resident DJ (category "resident"). */
  dj?: boolean;
  /** Slots (nights) of a Resident DJ in the week, 1 to 14. Left out: 1 when the line is added, unchanged when it is edited. */
  slots?: number;
}

/** One entry of the rider price list. */
export interface NewPrice {
  name: string;
  costCents: number;
}

/** One item asked for on a rider. */
export interface NewRiderLine {
  name: string;
  unitCents: number;
  quantity: number;
}

/** One resident DJ with their rate. */
export interface NewDj {
  name: string;
  /** The rate for ONE slot. The DJ is paid this times their slots. */
  rateCents: number;
  notes: string;
  /** Slots (nights) in the week, 1 to 14. Left out: 1 for a new DJ, and a DJ already listed keeps theirs. */
  slots?: number;
}

/** One host or promoter of an import. `riderCents` is null when the file does not give a rider cost. */
export interface NewHost {
  name: string;
  rateCents: number;
  riderCents: number | null;
  notes: string;
}

export interface WeekInput {
  year: number;
  month: number;
  weekNo: number;
  notes?: string;
  items: NewItem[];
}

const toWeek = (r: Row): Week => ({
  id: Number(r.id),
  orgId: Number(r.org_id),
  year: Number(r.year),
  month: Number(r.month),
  weekNo: Number(r.week_no),
  notes: String(r.notes),
});

const toItem = (r: Row): Item => ({
  id: Number(r.id),
  weekId: Number(r.week_id),
  category: r.category as CategoryKey,
  name: String(r.name),
  amount: Number(r.amount_cents) / 100,
  riderCost: Number(r.rider_cents) / 100,
  notes: String(r.notes),
  isDj: Number(r.dj) === 1,
  slots: Number(r.slots),
  ...(Number(r.dj) === 1 ? { rate: Number(r.rate_cents) / 100 } : {}),
  riderItems: Number(r.rider_n ?? 0),
});

const toRiderPrice = (r: Row): RiderPrice => ({ id: Number(r.id), name: String(r.name), cost: Number(r.cost_cents) / 100 });

const toRecurring = (r: Row): RecurringItem => ({
  id: Number(r.id),
  category: r.category as CategoryKey,
  name: String(r.name),
  amount: Number(r.amount_cents) / 100,
  riderCost: Number(r.rider_cents) / 100,
  notes: String(r.notes),
  isDj: Number(r.dj) === 1,
  slots: Number(r.slots),
  ...(Number(r.dj) === 1 ? { rate: Number(r.rate_cents) / 100 } : {}),
});

/** The total of one section of the weekly expense sheet, to store. */
export interface NewActualSection {
  heading: string;
  group: VarianceGroupKey;
  amountCents: number;
  /** The subtotal printed on the sheet, kept so a later change can be seen. */
  sheetCents: number;
  paidCents: number;
}

export interface ActualWeekInput {
  year: number;
  month: number;
  weekNo: number;
  label: string;
  sections: NewActualSection[];
}

const toActualSection = (r: Row): ActualSection => ({
  id: Number(r.id),
  heading: String(r.heading),
  group: r.grp as VarianceGroupKey,
  amount: Number(r.amount_cents) / 100,
  sheetAmount: Number(r.sheet_cents) / 100,
  paid: Number(r.paid_cents) / 100,
});

/** Where a bulk list of DJs goes: one week, or the organisation's recurring list. */
interface DjTarget {
  find(name: string): Row | undefined;
  insert(dj: NewDj): void;
  update(id: number, rateCents: number, notes: string, slots: number): void;
  /** Puts these DJs first, in this order, and keeps any other DJs after them in the order they were in. */
  reorder(firstIds: number[]): void;
  /** The lump-sum Resident DJs lines (not individual DJs) that an import takes out. Only a week has any to take out. */
  lumpSums(): number[];
  removeLumpSums(): void;
  /** The ids of the DJs, in the order they are listed. */
  ids(): number[];
}

/** One lump sum set aside for one week, with what was spent from it. */
export interface AllocationWeek {
  orgId: number;
  year: number;
  month: number;
  weekNo: number;
  key: AllocationKey;
  allocated: number;
  spent: number;
}

export type Repo = ReturnType<typeof createRepo>;

/**
 * Data access for the organisations in `orgIds`.
 * With one organisation the repo can read and change its data. With several (the master view) it can
 * only read, so a combined screen can never write to the wrong company.
 */
export function createRepo(db: DatabaseSync, orgIds: readonly number[]) {
  if (orgIds.length === 0) throw new Error('A repo needs at least one organisation');
  const ids = [...orgIds];
  const inOrgs = `(${ids.map(() => '?').join(',')})`;

  /** The organisation that changes are made to. */
  const writeOrg = (): number => {
    if (ids.length !== 1) throw new HttpError(400, 'Choose one organisation to make changes');
    return ids[0]!;
  };

  const q = {
    weeksInRange: db.prepare(
      `SELECT * FROM weeks WHERE org_id IN ${inOrgs} AND ((year * 100 + month) * 100 + week_no) BETWEEN ? AND ? ORDER BY year, month, week_no, org_id`,
    ),
    totalsInRange: db.prepare(`
      SELECT i.week_id, i.category, SUM(i.amount_cents) AS cents, SUM(i.rider_cents) AS rider_cents, COUNT(*) AS n
      FROM items i JOIN weeks w ON w.id = i.week_id
      WHERE w.org_id IN ${inOrgs} AND ((w.year * 100 + w.month) * 100 + w.week_no) BETWEEN ? AND ? AND ${COUNTED_ITEM}
      GROUP BY i.week_id, i.category`),
    weekById: db.prepare(`SELECT * FROM weeks WHERE id = ? AND org_id IN ${inOrgs}`),
    weekByKey: db.prepare('SELECT * FROM weeks WHERE org_id = ? AND year = ? AND month = ? AND week_no = ?'),
    insertWeek: db.prepare('INSERT INTO weeks (org_id, year, month, week_no, notes) VALUES (?, ?, ?, ?, ?)'),
    updateWeekNotes: db.prepare('UPDATE weeks SET notes = ? WHERE id = ?'),
    deleteWeek: db.prepare('DELETE FROM weeks WHERE id = ?'),
    itemsByWeek: db.prepare(
      'SELECT i.*, (SELECT COUNT(*) FROM rider_lines l WHERE l.item_id = i.id) AS rider_n FROM items i WHERE i.week_id = ? ORDER BY i.category, i.sort, i.id',
    ),
    itemById: db.prepare(
      `SELECT i.*, (SELECT COUNT(*) FROM rider_lines l WHERE l.item_id = i.id) AS rider_n
       FROM items i JOIN weeks w ON w.id = i.week_id WHERE i.id = ? AND w.org_id IN ${inOrgs}`,
    ),
    riderPrices: db.prepare(`SELECT * FROM rider_prices WHERE org_id IN ${inOrgs} ORDER BY lower(name), id`),
    riderPriceById: db.prepare(`SELECT * FROM rider_prices WHERE id = ? AND org_id IN ${inOrgs}`),
    riderPriceByName: db.prepare('SELECT * FROM rider_prices WHERE org_id = ? AND lower(trim(name)) = lower(trim(?))'),
    insertRiderPrice: db.prepare('INSERT INTO rider_prices (org_id, name, cost_cents) VALUES (?, ?, ?)'),
    updateRiderPrice: db.prepare('UPDATE rider_prices SET name = ?, cost_cents = ? WHERE id = ?'),
    deleteRiderPrice: db.prepare('DELETE FROM rider_prices WHERE id = ?'),
    riderLinesByItem: db.prepare('SELECT * FROM rider_lines WHERE item_id = ? ORDER BY sort, id'),
    insertRiderLine: db.prepare('INSERT INTO rider_lines (item_id, name, unit_cents, quantity, sort) VALUES (?, ?, ?, ?, ?)'),
    deleteRiderLines: db.prepare('DELETE FROM rider_lines WHERE item_id = ?'),
    setItemRider: db.prepare('UPDATE items SET rider_cents = ? WHERE id = ?'),
    nextSort: db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM items WHERE week_id = ? AND category = ?'),
    insertItem: db.prepare(
      'INSERT INTO items (week_id, category, name, amount_cents, rider_cents, notes, sort, dj, slots, rate_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    updateDjItem: db.prepare('UPDATE items SET category = ?, name = ?, amount_cents = ?, rate_cents = ?, notes = ?, slots = ? WHERE id = ?'),
    updateRecurringDjItem: db.prepare('UPDATE recurring_items SET category = ?, name = ?, amount_cents = ?, rate_cents = ?, notes = ?, slots = ? WHERE id = ?'),
    updateItem: db.prepare('UPDATE items SET category = ?, name = ?, amount_cents = ?, rider_cents = ?, notes = ? WHERE id = ?'),
    djInWeek: db.prepare('SELECT * FROM items WHERE week_id = ? AND dj = 1 AND lower(trim(name)) = lower(trim(?))'),
    // The DJs of a week in the order they were added or imported, which is the order of the file they came from.
    djsInWeek: db.prepare('SELECT * FROM items WHERE week_id = ? AND dj = 1 ORDER BY sort, id'),
    hostInWeek: db.prepare(
      `SELECT i.*, (SELECT COUNT(*) FROM rider_lines l WHERE l.item_id = i.id) AS rider_n FROM items i
       WHERE i.week_id = ? AND i.category = 'hosts' AND lower(trim(i.name)) = lower(trim(?)) ORDER BY i.sort, i.id`,
    ),
    hostsInWeek: db.prepare(
      `SELECT i.*, (SELECT COUNT(*) FROM rider_lines l WHERE l.item_id = i.id) AS rider_n FROM items i
       WHERE i.week_id = ? AND i.category = 'hosts' ORDER BY i.sort, i.id`,
    ),
    updateHost: db.prepare('UPDATE items SET amount_cents = ?, rider_cents = ?, notes = ? WHERE id = ?'),
    hostInRecurring: db.prepare(
      "SELECT * FROM recurring_items WHERE org_id = ? AND category = 'hosts' AND lower(trim(name)) = lower(trim(?)) ORDER BY sort, id",
    ),
    hostsInRecurring: db.prepare("SELECT * FROM recurring_items WHERE org_id = ? AND category = 'hosts' ORDER BY sort, id"),
    updateRecurringHost: db.prepare('UPDATE recurring_items SET amount_cents = ?, rider_cents = ?, notes = ? WHERE id = ?'),
    lumpsInWeek: db.prepare("SELECT amount_cents FROM items WHERE week_id = ? AND category = 'resident' AND dj = 0"),
    deleteLumpsInWeek: db.prepare("DELETE FROM items WHERE week_id = ? AND category = 'resident' AND dj = 0"),
    setItemSort: db.prepare('UPDATE items SET sort = ? WHERE id = ?'),
    djsInRecurring: db.prepare('SELECT * FROM recurring_items WHERE org_id = ? AND dj = 1 ORDER BY sort, id'),
    setRecurringSort: db.prepare('UPDATE recurring_items SET sort = ? WHERE id = ?'),
    updateDj: db.prepare('UPDATE items SET amount_cents = ?, rate_cents = ?, notes = ?, slots = ? WHERE id = ?'),
    djInRecurring: db.prepare('SELECT * FROM recurring_items WHERE org_id = ? AND dj = 1 AND lower(trim(name)) = lower(trim(?))'),
    updateRecurringDj: db.prepare('UPDATE recurring_items SET amount_cents = ?, rate_cents = ?, notes = ?, slots = ? WHERE id = ?'),
    deleteItem: db.prepare('DELETE FROM items WHERE id = ?'),
    deleteItemsForWeek: db.prepare('DELETE FROM items WHERE week_id = ?'),
    allRecurring: db.prepare(`SELECT * FROM recurring_items WHERE org_id IN ${inOrgs} ORDER BY category, sort, id`),
    recurringById: db.prepare(`SELECT * FROM recurring_items WHERE id = ? AND org_id IN ${inOrgs}`),
    nextRecurringSort: db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM recurring_items WHERE org_id = ? AND category = ?'),
    insertRecurring: db.prepare(
      'INSERT INTO recurring_items (org_id, category, name, amount_cents, rider_cents, notes, sort, dj, slots, rate_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    updateRecurring: db.prepare(
      'UPDATE recurring_items SET category = ?, name = ?, amount_cents = ?, rider_cents = ?, notes = ? WHERE id = ?',
    ),
    deleteRecurring: db.prepare('DELETE FROM recurring_items WHERE id = ?'),
    allocationsByWeek: db.prepare('SELECT category, amount_cents FROM week_allocations WHERE week_id = ?'),
    saveAllocation: db.prepare(
      'INSERT INTO week_allocations (week_id, category, amount_cents) VALUES (?, ?, ?) ON CONFLICT (week_id, category) DO UPDATE SET amount_cents = excluded.amount_cents',
    ),
    deleteAllocation: db.prepare('DELETE FROM week_allocations WHERE week_id = ? AND category = ?'),
    // Every lump sum in the months, with the rates booked in its week for that category.
    allocationWeeks: db.prepare(`
      SELECT w.org_id, w.year, w.month, w.week_no, a.category, a.amount_cents AS allocated_cents,
             COALESCE((SELECT SUM(i.amount_cents) FROM items i WHERE i.week_id = w.id AND i.category = a.category AND ${COUNTED_ITEM}), 0) AS spent_cents
      FROM week_allocations a JOIN weeks w ON w.id = a.week_id
      WHERE w.org_id IN ${inOrgs} AND ((w.year * 100 + w.month) * 100 + w.week_no) BETWEEN ? AND ?
      ORDER BY w.year, w.month, w.week_no, w.org_id, a.category`),
    budgetPercents: db.prepare(`SELECT org_id, percent FROM budget_settings WHERE org_id IN ${inOrgs}`),
    saveBudgetPercent: db.prepare('INSERT INTO budget_settings (org_id, percent) VALUES (?, ?) ON CONFLICT (org_id) DO UPDATE SET percent = excluded.percent'),
    actualWeeksInRange: db.prepare(
      `SELECT * FROM actual_weeks WHERE org_id IN ${inOrgs} AND ((year * 100 + month) * 100 + week_no) BETWEEN ? AND ? ORDER BY year, month, week_no, org_id`,
    ),
    actualTotalsInRange: db.prepare(`
      SELECT s.actual_week_id, s.grp, SUM(s.amount_cents) AS cents, SUM(s.paid_cents) AS paid_cents,
             MAX(CASE WHEN s.amount_cents <> s.sheet_cents THEN 1 ELSE 0 END) AS changed
      FROM actual_sections s JOIN actual_weeks w ON w.id = s.actual_week_id
      WHERE w.org_id IN ${inOrgs} AND ((w.year * 100 + w.month) * 100 + w.week_no) BETWEEN ? AND ?
      GROUP BY s.actual_week_id, s.grp`),
    actualWeekById: db.prepare(`SELECT * FROM actual_weeks WHERE id = ? AND org_id IN ${inOrgs}`),
    actualWeekByKey: db.prepare('SELECT * FROM actual_weeks WHERE org_id = ? AND year = ? AND month = ? AND week_no = ?'),
    insertActualWeek: db.prepare('INSERT INTO actual_weeks (org_id, year, month, week_no, label) VALUES (?, ?, ?, ?, ?)'),
    updateActualLabel: db.prepare('UPDATE actual_weeks SET label = ? WHERE id = ?'),
    deleteActualWeek: db.prepare('DELETE FROM actual_weeks WHERE id = ?'),
    actualSectionsByWeek: db.prepare('SELECT * FROM actual_sections WHERE actual_week_id = ? ORDER BY sort, id'),
    deleteActualSections: db.prepare('DELETE FROM actual_sections WHERE actual_week_id = ?'),
    insertActualSection: db.prepare(
      'INSERT INTO actual_sections (actual_week_id, heading, grp, amount_cents, sheet_cents, paid_cents, sort) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ),
  };

  function requireActualWeek(id: number): Row {
    const row = q.actualWeekById.get(id, ...ids) as Row | undefined;
    if (!row) throw new HttpError(404, 'Actual expenditure not found');
    return row;
  }

  const emptyActualSummary = (r: Row): ActualWeekSummary => ({
    id: Number(r.id),
    orgId: Number(r.org_id),
    year: Number(r.year),
    month: Number(r.month),
    weekNo: Number(r.week_no),
    label: String(r.label),
    byGroup: emptyByGroup(),
    total: 0,
    paid: 0,
    adjusted: false,
  });

  function requireWeek(id: number): Week {
    const row = q.weekById.get(id, ...ids) as Row | undefined;
    if (!row) throw new HttpError(404, 'Week not found');
    return toWeek(row);
  }

  function requireItem(id: number): Item {
    const row = q.itemById.get(id, ...ids) as Row | undefined;
    if (!row) throw new HttpError(404, 'Line item not found');
    return toItem(row);
  }

  function requireRiderPrice(id: number): RiderPrice {
    const row = q.riderPriceById.get(id, ...ids) as Row | undefined;
    if (!row) throw new HttpError(404, 'Rider price not found');
    return toRiderPrice(row);
  }

  function toRiderCalc(item: Item): RiderCalc {
    const lines: RiderLine[] = (q.riderLinesByItem.all(item.id) as Row[]).map((r) => {
      const unit = Number(r.unit_cents);
      const quantity = Number(r.quantity);
      return { name: String(r.name), unitCost: unit / 100, quantity, total: (unit * quantity) / 100 };
    });
    // The rider cost of the booking is the total when there are lines, and what was typed when there are none.
    return { itemId: item.id, name: item.name, lines, total: lines.length ? lines.reduce((s, l) => s + Math.round(l.total * 100), 0) / 100 : item.riderCost };
  }

  function planPrices(orgId: number, prices: NewPrice[]): RiderPriceImportRow[] {
    return prices.map((p) => {
      const existing = q.riderPriceByName.get(orgId, p.name) as Row | undefined;
      if (!existing) return { name: p.name, cost: p.costCents / 100, status: 'new', currentCost: null };
      const current = Number(existing.cost_cents);
      return { name: p.name, cost: p.costCents / 100, status: current === p.costCents ? 'unchanged' : 'update', currentCost: current / 100 };
    });
  }

  function summarisePrices(rows: RiderPriceImportRow[], applied: boolean): RiderPriceImportResult {
    return {
      applied,
      rows,
      added: rows.filter((r) => r.status === 'new').length,
      updated: rows.filter((r) => r.status === 'update').length,
      unchanged: rows.filter((r) => r.status === 'unchanged').length,
      warnings: [],
    };
  }

  function requireRecurring(id: number): RecurringItem {
    const row = q.recurringById.get(id, ...ids) as Row | undefined;
    if (!row) throw new HttpError(404, 'Recurring cost not found');
    return toRecurring(row);
  }

  function requireRecurringCategory(category: CategoryKey) {
    if (!RECURRING_CATEGORIES.includes(category)) {
      throw new HttpError(400, 'That category cannot be a recurring cost');
    }
  }

  function insertItem(weekId: number, item: NewItem): Item {
    const sort = Number((q.nextSort.get(weekId, item.category) as Row).s);
    // A resident DJ is paid their rate for one slot times their slots. Any other line is paid its amount.
    const slots = item.dj ? (item.slots ?? 1) : 1;
    const { lastInsertRowid } = q.insertItem.run(
      weekId,
      item.category,
      item.name,
      item.amountCents * slots,
      item.riderCents ?? 0,
      item.notes,
      sort,
      item.dj ? 1 : 0,
      slots,
      item.amountCents,
    );
    return requireItem(Number(lastInsertRowid));
  }

  const alreadyBooked = (name: string, where: string) => new HttpError(409, `${name} is already ${where}`);

  /** A Resident DJ can be in a week once. Another DJ with the same name (any capitalisation) is a clash. */
  function requireDjNameFree(weekId: number, name: string, exceptId?: number) {
    const clash = q.djInWeek.get(weekId, name) as Row | undefined;
    if (clash && Number(clash.id) !== exceptId) throw alreadyBooked(String(clash.name), 'booked in this week');
  }

  const weekDjTarget = (weekId: number): DjTarget => ({
    find: (name) => q.djInWeek.get(weekId, name) as Row | undefined,
    insert: (dj) =>
      void insertItem(weekId, { category: 'resident', name: dj.name, amountCents: dj.rateCents, notes: dj.notes, dj: true, slots: dj.slots }),
    update: (id, rateCents, notes, slots) => void q.updateDj.run(rateCents * slots, rateCents, notes, slots, id),
    reorder: (firstIds) => {
      const rest = (q.djsInWeek.all(weekId) as Row[]).map((r) => Number(r.id)).filter((id) => !firstIds.includes(id));
      [...firstIds, ...rest].forEach((id, i) => q.setItemSort.run(i + 1, id));
    },
    ids: () => (q.djsInWeek.all(weekId) as Row[]).map((r) => Number(r.id)),
    lumpSums: () => (q.lumpsInWeek.all(weekId) as Row[]).map((r) => Number(r.amount_cents)),
    removeLumpSums: () => void q.deleteLumpsInWeek.run(weekId),
  });

  const recurringDjTarget = (orgId: number): DjTarget => ({
    find: (name) => q.djInRecurring.get(orgId, name) as Row | undefined,
    insert: (dj) => {
      const sort = Number((q.nextRecurringSort.get(orgId, 'resident') as Row).s);
      const slots = dj.slots ?? 1;
      q.insertRecurring.run(orgId, 'resident', dj.name, dj.rateCents * slots, 0, dj.notes, sort, 1, slots, dj.rateCents);
    },
    update: (id, rateCents, notes, slots) => void q.updateRecurringDj.run(rateCents * slots, rateCents, notes, slots, id),
    reorder: (firstIds) => {
      const rest = (q.djsInRecurring.all(orgId) as Row[]).map((r) => Number(r.id)).filter((id) => !firstIds.includes(id));
      [...firstIds, ...rest].forEach((id, i) => q.setRecurringSort.run(i + 1, id));
    },
    ids: () => (q.djsInRecurring.all(orgId) as Row[]).map((r) => Number(r.id)),
    // The recurring list is where the Resident DJs cost is kept, so importing DJs into it takes nothing out of it.
    lumpSums: () => [],
    removeLumpSums: () => undefined,
  });

  // --- Hosts and promoters: bulk import into a week or the recurring list, in the order of the file ----------

  /** Where a bulk list of hosts goes: one week, or the organisation's recurring list. */
  interface HostTarget {
    find(name: string): Row | undefined;
    insert(host: NewHost): void;
    update(id: number, rateCents: number, riderCents: number, notes: string): void;
    /** Puts these hosts first, in this order, and keeps any other hosts after them in the order they were in. */
    reorder(firstIds: number[]): void;
    /** The ids of the hosts, in the order they are listed. */
    ids(): number[];
  }

  const weekHostTarget = (weekId: number): HostTarget => ({
    find: (name) => q.hostInWeek.get(weekId, name) as Row | undefined,
    insert: (h) => void insertItem(weekId, { category: 'hosts', name: h.name, amountCents: h.rateCents, riderCents: h.riderCents ?? 0, notes: h.notes }),
    update: (id, rateCents, riderCents, notes) => void q.updateHost.run(rateCents, riderCents, notes, id),
    reorder: (firstIds) => {
      const rest = (q.hostsInWeek.all(weekId) as Row[]).map((r) => Number(r.id)).filter((id) => !firstIds.includes(id));
      [...firstIds, ...rest].forEach((id, i) => q.setItemSort.run(i + 1, id));
    },
    ids: () => (q.hostsInWeek.all(weekId) as Row[]).map((r) => Number(r.id)),
  });

  const recurringHostTarget = (orgId: number): HostTarget => ({
    find: (name) => q.hostInRecurring.get(orgId, name) as Row | undefined,
    insert: (h) => {
      const sort = Number((q.nextRecurringSort.get(orgId, 'hosts') as Row).s);
      q.insertRecurring.run(orgId, 'hosts', h.name, h.rateCents, h.riderCents ?? 0, h.notes, sort, 0, 1, h.rateCents);
    },
    update: (id, rateCents, riderCents, notes) => void q.updateRecurringHost.run(rateCents, riderCents, notes, id),
    reorder: (firstIds) => {
      const rest = (q.hostsInRecurring.all(orgId) as Row[]).map((r) => Number(r.id)).filter((id) => !firstIds.includes(id));
      [...firstIds, ...rest].forEach((id, i) => q.setRecurringSort.run(i + 1, id));
    },
    ids: () => (q.hostsInRecurring.all(orgId) as Row[]).map((r) => Number(r.id)),
  });

  /**
   * What importing `hosts` would do. A host already there gets the new rate, and the file's rider cost when it gives one,
   * except that a rider worked out in the rider calculator is kept, because it can only be changed there.
   */
  function planHosts(target: HostTarget, hosts: NewHost[]): HostImportRow[] {
    return hosts.map((h) => {
      const existing = target.find(h.name);
      if (!existing) {
        return { name: h.name, rate: h.rateCents / 100, riderCost: (h.riderCents ?? 0) / 100, notes: h.notes, status: 'new', currentRate: null, currentRider: null, riderKept: false };
      }
      const currentRate = Number(existing.amount_cents);
      const currentRider = Number(existing.rider_cents);
      const calculated = Number(existing.rider_n ?? 0) > 0;
      const riderKept = calculated && h.riderCents !== null && h.riderCents !== currentRider;
      const rider = calculated || h.riderCents === null ? currentRider : h.riderCents;
      const sameNotes = h.notes === '' || h.notes === String(existing.notes ?? '');
      return {
        name: h.name,
        rate: h.rateCents / 100,
        riderCost: rider / 100,
        notes: h.notes,
        status: currentRate === h.rateCents && rider === currentRider && sameNotes ? 'unchanged' : 'update',
        currentRate: currentRate / 100,
        currentRider: currentRider / 100,
        riderKept,
      };
    });
  }

  /** Whether the file would put hosts that are already listed in a different order. A host that is new does not count. */
  function reordersHosts(target: HostTarget, hosts: NewHost[]): boolean {
    const now = target.ids();
    const file = hosts.map((h) => target.find(h.name)).filter((r): r is Row => r !== undefined).map((r) => Number(r.id));
    const next = [...file, ...now.filter((id) => !file.includes(id))];
    return next.some((id, i) => id !== now[i]);
  }

  function summariseHosts(rows: HostImportRow[], applied: boolean, reordered: boolean): HostImportResult {
    return {
      applied,
      rows,
      added: rows.filter((r) => r.status === 'new').length,
      updated: rows.filter((r) => r.status === 'update').length,
      unchanged: rows.filter((r) => r.status === 'unchanged').length,
      total: rows.reduce((s, r) => s + Math.round(r.rate * 100), 0) / 100,
      riderTotal: rows.reduce((s, r) => s + Math.round(r.riderCost * 100), 0) / 100,
      reordered,
      warnings: [],
    };
  }

  function previewHostList(target: HostTarget, hosts: NewHost[]): HostImportResult {
    return summariseHosts(planHosts(target, hosts), false, reordersHosts(target, hosts));
  }

  /** Adds the new hosts, updates the others, and puts them in the order of the file. All or nothing. */
  function applyHosts(target: HostTarget, hosts: NewHost[]): HostImportResult {
    const reordered = reordersHosts(target, hosts);
    const rows = transaction(db, () => {
      const plan = planHosts(target, hosts);
      hosts.forEach((h, i) => {
        const row = plan[i]!;
        if (row.status === 'new') target.insert(h);
        else if (row.status === 'update') {
          // An update is only planned for a host that is already there.
          const existing = target.find(h.name)!;
          target.update(Number(existing.id), h.rateCents, Math.round(row.riderCost * 100), h.notes === '' ? String(existing.notes ?? '') : h.notes);
        }
      });
      target.reorder(hosts.map((h) => Number(target.find(h.name)!.id)));
      return plan;
    });
    return summariseHosts(rows, true, reordered);
  }

  /** What importing `djs` would do: add the new ones, update the rate of the ones already there. */
  function planDjs(target: DjTarget, djs: NewDj[]): DjImportRow[] {
    return djs.map((dj) => {
      const existing = target.find(dj.name);
      const currentCents = existing ? Number(existing.rate_cents) : null;
      const currentSlots = existing ? Number(existing.slots) : null;
      const sameNotes = dj.notes === '' || (existing !== undefined && dj.notes === String(existing.notes ?? ''));
      // A file with no slots column (or an empty cell) leaves a DJ's slots as they are.
      const slots = dj.slots ?? currentSlots ?? 1;
      const status = !existing ? 'new' : currentCents === dj.rateCents && sameNotes && slots === currentSlots ? 'unchanged' : 'update';
      return {
        name: dj.name,
        rate: dj.rateCents / 100,
        notes: dj.notes,
        slots,
        total: (dj.rateCents * slots) / 100,
        status,
        currentRate: currentCents === null ? null : currentCents / 100,
        currentSlots,
      };
    });
  }

  /** Whether the file would put DJs that are already listed in a different order. A DJ that is new does not count. */
  function reorders(target: DjTarget, djs: NewDj[]): boolean {
    const now = target.ids();
    const file = djs.map((dj) => target.find(dj.name)).filter((r): r is Row => r !== undefined).map((r) => Number(r.id));
    const next = [...file, ...now.filter((id) => !file.includes(id))];
    return next.some((id, i) => id !== now[i]);
  }

  function applyDjs(target: DjTarget, djs: NewDj[]): DjImportResult {
    let lumps: number[] = [];
    const reordered = reorders(target, djs);
    const rows = transaction(db, () => {
      const plan = planDjs(target, djs);
      djs.forEach((dj, i) => {
        const row = plan[i]!;
        if (row.status === 'new') target.insert(dj);
        else if (row.status === 'update') {
          // An update is only planned for a DJ that is already there.
          const existing = target.find(dj.name)!;
          target.update(Number(existing.id), dj.rateCents, dj.notes === '' ? String(existing.notes) : dj.notes, row.slots);
        }
      });
      // The DJs end up in the order of the file, ahead of any DJs that were already there but are not in it.
      target.reorder(djs.map((dj) => Number(target.find(dj.name)!.id)));
      // The DJs now make up the Resident DJs cost, so a lump-sum line (such as the recurring Resident DJs cost that
      // came into the week) is taken out of the week and cannot be counted next to them.
      lumps = target.lumpSums();
      target.removeLumpSums();
      return plan;
    });
    return summariseDjs(rows, true, lumps, reordered);
  }

  function summariseDjs(rows: DjImportRow[], applied: boolean, lumps: number[], reordered: boolean): DjImportResult {
    return {
      applied,
      rows,
      added: rows.filter((r) => r.status === 'new').length,
      updated: rows.filter((r) => r.status === 'update').length,
      unchanged: rows.filter((r) => r.status === 'unchanged').length,
      total: rows.reduce((s, r) => s + Math.round(r.total * 100), 0) / 100,
      lumpSum: { count: lumps.length, total: lumps.reduce((s, c) => s + c, 0) / 100 },
      reordered,
      warnings: [],
    };
  }

  /** People to pay, in the order given, in batches of PAYMENT_BATCH_SIZE, with a total for each batch and overall. */
  function scheduleOf(week: Week, people: Item[], withSlots = false): PaymentSchedule {
    const batches: PaymentSchedule['batches'] = [];
    for (let start = 0; start < people.length; start += PAYMENT_BATCH_SIZE) {
      const payments = people.slice(start, start + PAYMENT_BATCH_SIZE).map((d, i) => ({
        no: start + i + 1,
        name: d.name,
        amount: d.amount,
        notes: d.notes,
        // For resident DJs the amount is the rate for one slot times the slots, so show both.
        ...(withSlots ? { slots: d.slots, rate: d.rate } : {}),
      }));
      const cents = payments.reduce((s, p) => s + Math.round(p.amount * 100), 0);
      batches.push({ batchNo: batches.length + 1, payments, total: cents / 100 });
    }
    const totalCents = people.reduce((s, d) => s + Math.round(d.amount * 100), 0);
    return {
      weekId: week.id,
      label: weekLabel(week.year, week.month, week.weekNo),
      batchSize: PAYMENT_BATCH_SIZE,
      batches,
      count: people.length,
      total: totalCents / 100,
    };
  }

  function findWeek(year: number, month: number, weekNo: number): Week | null {
    const row = q.weekByKey.get(writeOrg(), year, month, weekNo) as Row | undefined;
    return row ? toWeek(row) : null;
  }

  function allocationsOf(weekId: number): WeekAllocations {
    const out: WeekAllocations = { resident: null, hosts: null };
    for (const r of q.allocationsByWeek.all(weekId) as Row[]) out[String(r.category) as AllocationKey] = Number(r.amount_cents) / 100;
    return out;
  }

  function getWeek(id: number): WeekDetail {
    const week = requireWeek(id);
    return { ...week, items: (q.itemsByWeek.all(id) as Row[]).map(toItem), allocations: allocationsOf(id) };
  }

  return {
    findWeek,
    getWeek,

    /**
     * Weeks with per-category totals, for months fromYm..toYm (YYYYMM, inclusive). `fromWeekNo` (1 to 5) starts the
     * range part-way through the first month and `toWeekNo` ends it part-way through the last.
     */
    weekSummaries(fromYm: number, toYm: number, fromWeekNo = 1, toWeekNo = 99): WeekSummary[] {
      const [fromKey, toKey] = [fromYm * 100 + fromWeekNo, toYm * 100 + toWeekNo];
      const weeks = new Map<number, WeekSummary>();
      for (const r of q.weeksInRange.all(...ids, fromKey, toKey) as Row[]) {
        const w = toWeek(r);
        weeks.set(w.id, { ...w, byCategory: emptyByCategory(), total: 0, itemCount: 0 });
      }
      for (const r of q.totalsInRange.all(...ids, fromKey, toKey) as Row[]) {
        const w = weeks.get(Number(r.week_id));
        if (!w || !isCategory(r.category)) continue;
        const cents = Number(r.cents);
        const riderCents = Number(r.rider_cents);
        w.byCategory[r.category] += cents;
        // Rider costs captured on headline acts and hosts are reported under Rider Costs.
        w.byCategory.rider += riderCents;
        w.total += cents + riderCents;
        w.itemCount += Number(r.n);
      }
      // Sum in cents, convert once at the end.
      for (const w of weeks.values()) {
        for (const k of Object.keys(w.byCategory) as CategoryKey[]) w.byCategory[k] /= 100;
        w.total /= 100;
      }
      return [...weeks.values()];
    },

    createWeek(input: { year: number; month: number; weekNo: number; notes: string }, copyRecurring: boolean): WeekDetail {
      const orgId = writeOrg();
      if (findWeek(input.year, input.month, input.weekNo)) throw new HttpError(409, 'That week already exists');
      const id = transaction(db, () => {
        const { lastInsertRowid } = q.insertWeek.run(orgId, input.year, input.month, input.weekNo, input.notes);
        const weekId = Number(lastInsertRowid);
        if (copyRecurring) {
          // New weeks start from this organisation's Recurring costs list.
          for (const r of q.allRecurring.all(orgId) as Row[]) {
            const item = toRecurring(r);
            insertItem(weekId, {
              category: item.category,
              name: item.name,
              // A standing DJ is copied with the rate for one slot, so the week works out its own amount.
              amountCents: Math.round((item.isDj ? item.rate! : item.amount) * 100),
              riderCents: Math.round(item.riderCost * 100),
              notes: item.notes,
              dj: item.isDj,
              slots: item.slots,
            });
          }
        }
        return weekId;
      });
      return getWeek(id);
    },

    updateWeekNotes(id: number, notes: string): WeekDetail {
      writeOrg();
      requireWeek(id);
      q.updateWeekNotes.run(notes, id);
      return getWeek(id);
    },

    deleteWeek(id: number): void {
      writeOrg();
      requireWeek(id);
      q.deleteWeek.run(id);
    },

    addItem(weekId: number, item: NewItem): Item {
      writeOrg();
      requireWeek(weekId);
      return insertItem(weekId, item);
    },

    updateItem(id: number, item: NewItem): Item {
      writeOrg();
      const current = requireItem(id);
      if (current.isDj) {
        // An individual Resident DJ stays a Resident DJ, and can only be in the week once.
        if (item.category !== 'resident') throw new HttpError(400, 'A Resident DJ must stay under Resident DJs');
        requireDjNameFree(current.weekId, item.name, id);
      }
      if (current.riderItems) {
        // The rider cost is the total of the rider calculator, so it can only change there. Moving the line
        // out of headline acts and hosts ends the calculation.
        if (!hasRiderCost(item.category)) q.deleteRiderLines.run(id);
        else if (Math.round(current.riderCost * 100) !== (item.riderCents ?? 0)) {
          throw new HttpError(400, 'This rider cost is worked out in the rider calculator. Change it there.');
        }
      }
      if (current.isDj) {
        // `amountCents` of a DJ is the rate for one slot: the line is paid that times its slots.
        const slots = item.slots ?? current.slots!;
        q.updateDjItem.run(item.category, item.name, item.amountCents * slots, item.amountCents, item.notes, slots, id);
      } else {
        q.updateItem.run(item.category, item.name, item.amountCents, item.riderCents ?? 0, item.notes, id);
      }
      return requireItem(id);
    },

    deleteItem(id: number): void {
      writeOrg();
      requireItem(id);
      q.deleteItem.run(id);
    },

    // --- Rider prices and the rider calculator -------------------------------------------------

    riderPrices(): RiderPrice[] {
      return (q.riderPrices.all(...ids) as Row[]).map(toRiderPrice);
    },

    addRiderPrice(price: NewPrice): RiderPrice {
      const orgId = writeOrg();
      if (q.riderPriceByName.get(orgId, price.name)) throw new HttpError(409, `${price.name} is already in the price list`);
      const { lastInsertRowid } = q.insertRiderPrice.run(orgId, price.name, price.costCents);
      return toRiderPrice(q.riderPriceById.get(Number(lastInsertRowid), ...ids) as Row);
    },

    updateRiderPrice(id: number, price: NewPrice): RiderPrice {
      const orgId = writeOrg();
      requireRiderPrice(id);
      const clash = q.riderPriceByName.get(orgId, price.name) as Row | undefined;
      if (clash && Number(clash.id) !== id) throw new HttpError(409, `${price.name} is already in the price list`);
      q.updateRiderPrice.run(price.name, price.costCents, id);
      return requireRiderPrice(id);
    },

    deleteRiderPrice(id: number): void {
      writeOrg();
      requireRiderPrice(id);
      q.deleteRiderPrice.run(id);
    },

    /** Adds new items and updates the cost of items already listed. Nothing is removed. */
    previewRiderPrices(prices: NewPrice[]): RiderPriceImportResult {
      return summarisePrices(planPrices(writeOrg(), prices), false);
    },

    importRiderPrices(prices: NewPrice[]): RiderPriceImportResult {
      const orgId = writeOrg();
      const rows = transaction(db, () => {
        const plan = planPrices(orgId, prices);
        prices.forEach((p, i) => {
          const status = plan[i]!.status;
          if (status === 'new') q.insertRiderPrice.run(orgId, p.name, p.costCents);
          else if (status === 'update') {
            const existing = q.riderPriceByName.get(orgId, p.name) as Row;
            q.updateRiderPrice.run(String(existing.name), p.costCents, Number(existing.id));
          }
        });
        return plan;
      });
      return summarisePrices(rows, true);
    },

    /** The rider of one headline act or host: the items asked for, and their total. */
    itemRider(itemId: number): RiderCalc {
      const item = requireItem(itemId);
      if (!hasRiderCost(item.category)) throw new HttpError(400, 'Only headline acts and hosts have a rider');
      return toRiderCalc(item);
    },

    /**
     * Replaces the rider of a headline act or host, and sets that booking's rider cost to its total. The prices
     * are kept as given, so a later change to the price list never rewrites this week. No lines clears the rider
     * and sets the cost to 0.
     */
    setItemRider(itemId: number, lines: NewRiderLine[]): { item: Item; rider: RiderCalc } {
      writeOrg();
      const item = requireItem(itemId);
      if (!hasRiderCost(item.category)) throw new HttpError(400, 'Only headline acts and hosts have a rider');
      const totalCents = lines.reduce((s, l) => s + l.unitCents * l.quantity, 0);
      if (totalCents > 1_000_000_000_00) throw new HttpError(400, 'The rider total is too large');
      transaction(db, () => {
        q.deleteRiderLines.run(itemId);
        lines.forEach((l, i) => q.insertRiderLine.run(itemId, l.name, l.unitCents, l.quantity, i));
        q.setItemRider.run(totalCents, itemId);
      });
      return { item: requireItem(itemId), rider: toRiderCalc(requireItem(itemId)) };
    },

    /**
     * Copies the rider of one headline act or host onto others, replacing whatever rider they had. The items are
     * copied with the prices they have now, and a rider cost that was typed in is copied as typed. All or nothing.
     */
    copyItemRider(fromId: number, toIds: number[]): Item[] {
      writeOrg();
      const source = requireItem(fromId);
      if (!hasRiderCost(source.category)) throw new HttpError(400, 'Only headline acts and hosts have a rider');
      const lines = q.riderLinesByItem.all(fromId) as Row[];
      if (lines.length === 0 && source.riderCost === 0) throw new HttpError(400, `${source.name} has no rider to copy`);
      const targets = [...new Set(toIds)].map((id) => {
        const target = requireItem(id);
        if (target.id === fromId) throw new HttpError(400, 'Choose a different booking to copy the rider to');
        if (!hasRiderCost(target.category)) throw new HttpError(400, `${target.name} is not a headline act or host`);
        return target;
      });
      if (targets.length === 0) throw new HttpError(400, 'Choose at least one booking to copy the rider to');
      const costCents = Math.round(source.riderCost * 100);
      transaction(db, () => {
        for (const target of targets) {
          q.deleteRiderLines.run(target.id);
          lines.forEach((l, i) => q.insertRiderLine.run(target.id, String(l.name), Number(l.unit_cents), Number(l.quantity), i));
          q.setItemRider.run(costCents, target.id);
        }
      });
      return targets.map((t) => requireItem(t.id));
    },

    /**
     * Sets, changes or clears the lump sums of a week. A key that is left out is not touched; null clears it.
     * Amounts are in rand.
     */
    setAllocations(weekId: number, patch: { [K in AllocationKey]?: number | null }): WeekAllocations {
      writeOrg();
      requireWeek(weekId);
      transaction(db, () => {
        for (const key of ALLOCATION_KEYS) {
          const value = patch[key];
          if (value === undefined) continue;
          if (value === null) q.deleteAllocation.run(weekId, key);
          else q.saveAllocation.run(weekId, key, Math.round(value * 100));
        }
      });
      return allocationsOf(weekId);
    },

    /** Every lump sum in months fromYm..toYm (YYYYMM, inclusive, narrowed by the weeks as in weekSummaries), with the rates booked in its week. */
    allocationWeeks(fromYm: number, toYm: number, fromWeekNo = 1, toWeekNo = 99): AllocationWeek[] {
      return (q.allocationWeeks.all(...ids, fromYm * 100 + fromWeekNo, toYm * 100 + toWeekNo) as Row[]).map((r) => ({
        orgId: Number(r.org_id),
        year: Number(r.year),
        month: Number(r.month),
        weekNo: Number(r.week_no),
        key: String(r.category) as AllocationKey,
        allocated: Number(r.allocated_cents) / 100,
        spent: Number(r.spent_cents) / 100,
      }));
    },

    /** The saved budget adjustment of each organisation in scope, in percent. An organisation with none is absent. */
    budgetPercents(): Map<number, number> {
      return new Map((q.budgetPercents.all(...ids) as Row[]).map((r) => [Number(r.org_id), Number(r.percent)]));
    },

    /** Saves the budget adjustment (percent, positive or negative) of the organisation. */
    setBudgetPercent(percent: number): number {
      q.saveBudgetPercent.run(writeOrg(), percent);
      return percent;
    },

    recurringItems(): RecurringItem[] {
      return (q.allRecurring.all(...ids) as Row[]).map(toRecurring);
    },

    addRecurring(item: NewItem): RecurringItem {
      const orgId = writeOrg();
      requireRecurringCategory(item.category);
      const sort = Number((q.nextRecurringSort.get(orgId, item.category) as Row).s);
      const { lastInsertRowid } = q.insertRecurring.run(
        orgId,
        item.category,
        item.name,
        item.amountCents,
        item.riderCents ?? 0,
        item.notes,
        sort,
        0, // standing Resident DJs are added with addRecurringDj
        1,
        item.amountCents,
      );
      return requireRecurring(Number(lastInsertRowid));
    },

    updateRecurring(id: number, item: NewItem): RecurringItem {
      const orgId = writeOrg();
      const current = requireRecurring(id);
      requireRecurringCategory(item.category);
      if (current.isDj) {
        if (item.category !== 'resident') throw new HttpError(400, 'A Resident DJ must stay under Resident DJs');
        const clash = q.djInRecurring.get(orgId, item.name) as Row | undefined;
        if (clash && Number(clash.id) !== id) throw alreadyBooked(String(clash.name), 'in the recurring list');
      }
      if (current.isDj) {
        const slots = item.slots ?? current.slots!;
        q.updateRecurringDjItem.run(item.category, item.name, item.amountCents * slots, item.amountCents, item.notes, slots, id);
      } else {
        q.updateRecurring.run(item.category, item.name, item.amountCents, item.riderCents ?? 0, item.notes, id);
      }
      return requireRecurring(id);
    },

    deleteRecurring(id: number): void {
      writeOrg();
      requireRecurring(id);
      q.deleteRecurring.run(id);
    },

    // --- Resident DJs: individual DJs with a rate, linked to a week -----------------------------

    /** Adds one resident DJ to a week. The week's Resident DJs cost is then the sum of its DJs. */
    addResidentDj(weekId: number, dj: NewDj): Item {
      writeOrg();
      requireWeek(weekId);
      requireDjNameFree(weekId, dj.name);
      return insertItem(weekId, { category: 'resident', name: dj.name, amountCents: dj.rateCents, notes: dj.notes, dj: true, slots: dj.slots });
    },

    /** What a bulk import into this week would do. Changes nothing. */
    previewResidentDjs(weekId: number, djs: NewDj[]): DjImportResult {
      writeOrg();
      requireWeek(weekId);
      const target = weekDjTarget(weekId);
      return summariseDjs(planDjs(target, djs), false, target.lumpSums(), reorders(target, djs));
    },

    /**
     * Adds the DJs that are new and updates the rate of the ones already in the week, in the order of the file, and
     * takes the lump-sum Resident DJs line(s) out of the week. All or nothing.
     */
    importResidentDjs(weekId: number, djs: NewDj[]): DjImportResult {
      writeOrg();
      requireWeek(weekId);
      return applyDjs(weekDjTarget(weekId), djs);
    },

    /** What importing a list of hosts and promoters into this week would do. Changes nothing. */
    previewHosts(weekId: number, hosts: NewHost[]): HostImportResult {
      writeOrg();
      requireWeek(weekId);
      return previewHostList(weekHostTarget(weekId), hosts);
    },

    /** Adds the hosts that are new and updates the ones already in the week, in the order of the file. All or nothing. */
    importHosts(weekId: number, hosts: NewHost[]): HostImportResult {
      writeOrg();
      requireWeek(weekId);
      return applyHosts(weekHostTarget(weekId), hosts);
    },

    previewRecurringHosts(hosts: NewHost[]): HostImportResult {
      return previewHostList(recurringHostTarget(writeOrg()), hosts);
    },

    importRecurringHosts(hosts: NewHost[]): HostImportResult {
      return applyHosts(recurringHostTarget(writeOrg()), hosts);
    },

    /** Adds a resident DJ to the standing list, so every new week starts with them. */
    addRecurringDj(dj: NewDj): RecurringItem {
      const orgId = writeOrg();
      const clash = q.djInRecurring.get(orgId, dj.name) as Row | undefined;
      if (clash) throw alreadyBooked(String(clash.name), 'in the recurring list');
      recurringDjTarget(orgId).insert(dj);
      return toRecurring(q.djInRecurring.get(orgId, dj.name) as Row);
    },

    previewRecurringDjs(djs: NewDj[]): DjImportResult {
      const target = recurringDjTarget(writeOrg());
      return summariseDjs(planDjs(target, djs), false, target.lumpSums(), reorders(target, djs));
    },

    importRecurringDjs(djs: NewDj[]): DjImportResult {
      return applyDjs(recurringDjTarget(writeOrg()), djs);
    },

    /**
     * The week's resident DJs, in the order they were added or imported, grouped into batches for a bulk payment.
     * Only the DJ rates are paid here: rider costs are separate lines and are not part of it.
     */
    paymentSchedule(weekId: number): PaymentSchedule {
      return scheduleOf(requireWeek(weekId), (q.djsInWeek.all(weekId) as Row[]).map(toItem), true);
    },

    /**
     * The week's hosts and promoters, in the order they were added or imported, grouped into batches for a bulk payment.
     * Only the rates are paid here: each booking's rider cost is separate and is not part of it.
     */
    hostPaymentSchedule(weekId: number): PaymentSchedule {
      return scheduleOf(requireWeek(weekId), (q.hostsInWeek.all(weekId) as Row[]).map(toItem));
    },

    /** Imported actual expenditure (section totals only), for months fromYm..toYm (YYYYMM, inclusive, narrowed by the weeks as in weekSummaries). */
    actualSummaries(fromYm: number, toYm: number, fromWeekNo = 1, toWeekNo = 99): ActualWeekSummary[] {
      const [fromKey, toKey] = [fromYm * 100 + fromWeekNo, toYm * 100 + toWeekNo];
      const weeks = new Map<number, ActualWeekSummary>();
      for (const r of q.actualWeeksInRange.all(...ids, fromKey, toKey) as Row[]) weeks.set(Number(r.id), emptyActualSummary(r));
      for (const r of q.actualTotalsInRange.all(...ids, fromKey, toKey) as Row[]) {
        const w = weeks.get(Number(r.actual_week_id))!; // the totals query covers the same months as the weeks query
        const cents = Number(r.cents);
        w.byGroup[r.grp as VarianceGroupKey] += cents;
        w.total += cents;
        w.paid += Number(r.paid_cents);
        if (Number(r.changed) === 1) w.adjusted = true;
      }
      // Sum in cents, convert once at the end.
      for (const w of weeks.values()) {
        for (const k of Object.keys(w.byGroup) as VarianceGroupKey[]) w.byGroup[k] /= 100;
        w.total /= 100;
        w.paid /= 100;
      }
      return [...weeks.values()];
    },

    getActualWeek(id: number): ActualWeekDetail {
      const row = requireActualWeek(id);
      const ym = Number(row.year) * 100 + Number(row.month);
      const summary = this.actualSummaries(ym, ym).find((w) => w.id === id)!;
      return { ...summary, sections: (q.actualSectionsByWeek.all(id) as Row[]).map(toActualSection) };
    },

    /** Stores one week of actual totals, replacing any earlier import of the same week. */
    importActualWeek(input: ActualWeekInput): number {
      const orgId = writeOrg();
      return transaction(db, () => {
        const existing = q.actualWeekByKey.get(orgId, input.year, input.month, input.weekNo) as Row | undefined;
        let id: number;
        if (existing) {
          id = Number(existing.id);
          q.updateActualLabel.run(input.label, id);
          q.deleteActualSections.run(id);
        } else {
          id = Number(q.insertActualWeek.run(orgId, input.year, input.month, input.weekNo, input.label).lastInsertRowid);
        }
        input.sections.forEach((s, i) =>
          q.insertActualSection.run(id, s.heading, s.group, s.amountCents, s.sheetCents, s.paidCents, i + 1),
        );
        return id;
      });
    },

    hasActualWeek(year: number, month: number, weekNo: number): boolean {
      return q.actualWeekByKey.get(writeOrg(), year, month, weekNo) !== undefined;
    },

    deleteActualWeek(id: number): void {
      writeOrg();
      requireActualWeek(id);
      q.deleteActualWeek.run(id);
    },

    /** Creates or updates each week and replaces its line items. All-or-nothing. */
    importWeeks(weeks: WeekInput[]): void {
      const orgId = writeOrg();
      transaction(db, () => {
        for (const w of weeks) {
          let existing = findWeek(w.year, w.month, w.weekNo);
          if (!existing) {
            q.insertWeek.run(orgId, w.year, w.month, w.weekNo, w.notes ?? '');
            existing = findWeek(w.year, w.month, w.weekNo)!;
          } else if (w.notes) {
            q.updateWeekNotes.run(w.notes, existing.id);
          }
          q.deleteItemsForWeek.run(existing.id);
          for (const item of w.items) insertItem(existing.id, item);
        }
      });
    },
  };
}
