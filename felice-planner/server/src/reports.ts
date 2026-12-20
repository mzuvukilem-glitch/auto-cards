import type { DatabaseSync } from 'node:sqlite';
import {
  CATEGORY_KEYS,
  emptyByCategory,
  emptyByGroup,
  groupTotals,
  monthKey,
  monthLabel,
  monthRange,
  parseMonthKey,
  VARIANCE_GROUP_KEYS,
  weekLabel,
  type CategoryKey,
  type VarianceGroupKey,
} from '../../shared/categories.ts';
import { ALLOCATION_KEYS, emptyCell } from '../../shared/allocations.ts';
import { buildBudgetModel, combine } from '../../shared/budget.ts';
import type {
  ActualWeekSummary,
  AllocationCell,
  AllocationPair,
  AllocationReport,
  AllocationRow,
  BudgetReport,
  ByCategory,
  CompareReport,
  CompareSide,
  DjSlotsCell,
  DjSlotsReport,
  DjSlotsRow,
  GroupBy,
  Organisation,
  OrgTotals,
  PlanActual,
  ResidentBookingRow,
  ResidentBookingsReport,
  SummaryReport,
  SummaryRow,
  TopEntry,
  VarianceReport,
  VarianceRow,
  WeekSummary,
} from '../../shared/types.ts';
import { COUNTED_ITEM } from './db.ts';
import type { Repo } from './repo.ts';

type Row = Record<string, unknown>;
/** One end of a period: a month, or one week of it when `weekNo` is given (then the period starts or ends in that week). */
type Month = { key: string; ym: number; year: number; month: number; weekNo?: number | null };
/** The sortable number (YYYYMMWW) of the first week a period starting at `m` can hold, and of the last one a period ending at `m` can hold. */
const startKey = (m: Month) => m.ym * 100 + (m.weekNo ?? 1);
const endKey = (m: Month) => m.ym * 100 + (m.weekNo ?? 99);
/** The arguments that narrow the repo's range queries to the period. */
const span = (from: Month, to: Month) => [from.ym, to.ym, from.weekNo ?? 1, to.weekNo ?? 99] as const;

const round2 = (n: number) => Math.round(n * 100) / 100;

function addInto(target: ByCategory, source: ByCategory) {
  for (const k of CATEGORY_KEYS) target[k] += source[k];
}

function roundAll(by: ByCategory): ByCategory {
  for (const k of CATEGORY_KEYS) by[k] = round2(by[k]);
  return by;
}

function rollUp(weeks: WeekSummary[]): OrgTotals {
  const byCategory = emptyByCategory();
  let total = 0;
  for (const w of weeks) {
    addInto(byCategory, w.byCategory);
    total += w.total;
  }
  return { byCategory: roundAll(byCategory), total: round2(total), weeks: weeks.length };
}

export type Reports = ReturnType<typeof createReports>;

/**
 * Reports over the organisations in `scope`. One organisation gives that company's reports;
 * several give the combined (master) reports, with a per-organisation breakdown.
 */
export function createReports(db: DatabaseSync, repo: Repo, scope: readonly Organisation[]) {
  if (scope.length === 0) throw new Error('Reports need at least one organisation');
  const ids = scope.map((o) => o.id);
  const inOrgs = `(${ids.map(() => '?').join(',')})`;
  const slugOf = new Map(scope.map((o) => [o.id, o.slug]));
  const nameOf = new Map(scope.map((o) => [o.id, o.name]));

  const q = {
    top: db.prepare(`
      SELECT MIN(i.name) AS name, SUM(i.amount_cents) AS cents, SUM(i.rider_cents) AS rider_cents, COUNT(*) AS n
      FROM items i JOIN weeks w ON w.id = i.week_id
      WHERE i.category = ? AND w.org_id IN ${inOrgs} AND ((w.year * 100 + w.month) * 100 + w.week_no) BETWEEN ? AND ? AND ${COUNTED_ITEM}
      GROUP BY lower(trim(i.name))
      ORDER BY SUM(i.amount_cents + i.rider_cents) DESC
      LIMIT ?`),
    headliners: db.prepare(`
      SELECT i.name, i.amount_cents, i.rider_cents, w.year, w.month, w.week_no
      FROM items i JOIN weeks w ON w.id = i.week_id
      WHERE i.category = 'headline' AND w.org_id IN ${inOrgs} AND ((w.year * 100 + w.month) * 100 + w.week_no) BETWEEN ? AND ?
      ORDER BY w.year, w.month, w.week_no, i.sort, i.id`),
    headlinersInWeek: db.prepare(`
      SELECT i.name, i.amount_cents, i.rider_cents, w.year, w.month, w.week_no
      FROM items i JOIN weeks w ON w.id = i.week_id
      WHERE i.category = 'headline' AND w.id = ? AND w.org_id IN ${inOrgs}
      ORDER BY i.sort, i.id`),
    lineItems: db.prepare(`
      SELECT w.org_id, w.year, w.month, w.week_no, i.category, i.name, i.amount_cents, i.rider_cents, i.notes, i.dj
      FROM items i JOIN weeks w ON w.id = i.week_id
      WHERE w.org_id IN ${inOrgs} AND ((w.year * 100 + w.month) * 100 + w.week_no) BETWEEN ? AND ? AND ${COUNTED_ITEM}
      ORDER BY w.org_id, w.year, w.month, w.week_no, i.category, i.sort, i.id`),
    djSlots: db.prepare(`
      SELECT MIN(i.name) AS name, lower(trim(i.name)) AS who, w.org_id, COUNT(*) AS weeks, SUM(i.slots) AS slots
      FROM items i JOIN weeks w ON w.id = i.week_id
      WHERE i.category = 'resident' AND i.dj = 1 AND w.org_id IN ${inOrgs} AND ((w.year * 100 + w.month) * 100 + w.week_no) BETWEEN ? AND ?
      GROUP BY lower(trim(i.name)), w.org_id`),
    bookings: db.prepare(`
      SELECT MIN(i.name) AS name, lower(trim(i.name)) AS who, w.year, w.month, COUNT(*) AS n, SUM(i.amount_cents) AS cents
      FROM items i JOIN weeks w ON w.id = i.week_id
      WHERE i.category = 'resident' AND i.dj = 1 AND w.org_id IN ${inOrgs} AND ((w.year * 100 + w.month) * 100 + w.week_no) BETWEEN ? AND ?
      GROUP BY lower(trim(i.name)), w.year, w.month`),
  };

  const toHeadliners = (rows: Row[]) =>
    rows.map((r) => ({
      name: String(r.name),
      amount: Number(r.amount_cents) / 100,
      riderCost: Number(r.rider_cents) / 100,
      week: weekLabel(Number(r.year), Number(r.month), Number(r.week_no), true),
    }));

  /** Total per organisation, with every organisation in scope present (even if it has nothing). */
  function byOrgTotal(weeks: WeekSummary[]): Record<string, number> {
    const out: Record<string, number> = Object.fromEntries(scope.map((o) => [o.slug, 0]));
    for (const w of weeks) {
      const slug = slugOf.get(w.orgId);
      if (slug) out[slug]! += w.total;
    }
    for (const k of Object.keys(out)) out[k] = round2(out[k]!);
    return out;
  }

  function byOrgDetail(weeks: WeekSummary[]): Record<string, OrgTotals> {
    return Object.fromEntries(scope.map((o) => [o.slug, rollUp(weeks.filter((w) => w.orgId === o.id))]));
  }

  function summary(from: Month, to: Month, groupBy: GroupBy): SummaryReport {
    const weeks = repo.weekSummaries(...span(from, to));
    let rows: SummaryRow[];

    if (groupBy === 'week') {
      // The same week number in different organisations is shown as one row in the combined view.
      const groups = new Map<string, WeekSummary[]>();
      for (const w of weeks) {
        const key = `${monthKey(w.year, w.month)}-W${w.weekNo}`;
        groups.set(key, [...(groups.get(key) ?? []), w]);
      }
      rows = [...groups].map(([key, list]) => {
        const first = list[0]!;
        const r = rollUp(list);
        return {
          key,
          label: weekLabel(first.year, first.month, first.weekNo, true),
          year: first.year,
          month: first.month,
          weekNo: first.weekNo,
          weekId: scope.length === 1 ? first.id : null,
          weeks: list.length,
          byCategory: r.byCategory,
          total: r.total,
          byOrg: byOrgTotal(list),
        };
      });
    } else {
      // One row per month in the period, including months with nothing planned.
      rows = monthRange(from.key, to.key).map((key) => {
        const { year, month } = parseMonthKey(key)!;
        const inMonth = weeks.filter((w) => w.year === year && w.month === month);
        const r = rollUp(inMonth);
        return {
          key,
          label: monthLabel(year, month, true),
          year,
          month,
          weekNo: null,
          weekId: null,
          weeks: r.weeks,
          byCategory: r.byCategory,
          total: r.total,
          byOrg: byOrgTotal(inMonth),
        };
      });
    }

    const all = rollUp(weeks);
    return { from: from.key, to: to.key, groupBy, rows, totals: { ...all, byOrg: byOrgDetail(weeks) } };
  }

  function top(from: Month, to: Month, category: CategoryKey, limit: number): TopEntry[] {
    return (q.top.all(category, ...ids, startKey(from), endKey(to), limit) as Row[]).map((r) => ({
      name: String(r.name),
      total: Number(r.cents) / 100,
      riderTotal: Number(r.rider_cents) / 100,
      count: Number(r.n),
    }));
  }

  function monthSide(m: Month): CompareSide {
    return periodSide(m, m, monthLabel(m.year, m.month), m.key);
  }

  /** Everything in scope between two months, as one side of a comparison. */
  function periodSide(from: Month, to: Month, label: string, key: string): CompareSide {
    const r = rollUp(repo.weekSummaries(...span(from, to)));
    return {
      key,
      label,
      weeks: r.weeks,
      byCategory: r.byCategory,
      total: r.total,
      headliners: toHeadliners(q.headliners.all(...ids, startKey(from), endKey(to)) as Row[]),
    };
  }

  function weekSide(weekId: number): CompareSide {
    const week = repo.getWeek(weekId);
    const ym = week.year * 100 + week.month;
    const summaryRow = repo.weekSummaries(ym, ym).find((w) => w.id === weekId)!; // getWeek has just found the week
    return {
      key: String(weekId),
      label: weekLabel(week.year, week.month, week.weekNo),
      weeks: 1,
      byCategory: roundAll({ ...summaryRow.byCategory }),
      total: round2(summaryRow.total),
      headliners: toHeadliners(q.headlinersInWeek.all(weekId, ...ids) as Row[]),
    };
  }

  function compareMonths(a: Month, b: Month): CompareReport {
    return { mode: 'month', a: monthSide(a), b: monthSide(b) };
  }

  function compareWeeks(a: number, b: number): CompareReport {
    return { mode: 'week', a: weekSide(a), b: weekSide(b) };
  }

  function lineItems(from: Month, to: Month) {
    return (q.lineItems.all(...ids, startKey(from), endKey(to)) as Row[]).map((r) => ({
      org: nameOf.get(Number(r.org_id))!,
      year: Number(r.year),
      month: Number(r.month),
      weekNo: Number(r.week_no),
      category: r.category as CategoryKey,
      name: String(r.name),
      amount: Number(r.amount_cents) / 100,
      riderCost: Number(r.rider_cents) / 100,
      notes: String(r.notes),
      isDj: Number(r.dj) === 1,
    }));
  }

  /**
   * How many times each resident DJ was booked in each month, and what their rates came to.
   * A booking is one week a DJ is on, so a DJ on four weeks of a month was booked four times.
   * Most-booked first, then by name.
   */
  function residentBookings(from: Month, to: Month): ResidentBookingsReport {
    const months = monthRange(from.key, to.key).map((key) => {
      const { year, month } = parseMonthKey(key)!;
      return { key, label: monthLabel(year, month, true) };
    });
    const byDj = new Map<string, ResidentBookingRow>();
    const totals: ResidentBookingsReport['totals'] = { bookings: 0, paid: 0, byMonth: {} };
    const cents = new Map<string, number>(); // "who|month" -> cents, converted once at the end

    for (const r of q.bookings.all(...ids, startKey(from), endKey(to)) as Row[]) {
      const who = String(r.who);
      const key = monthKey(Number(r.year), Number(r.month));
      const n = Number(r.n);
      const c = Number(r.cents);
      const row = byDj.get(who) ?? { name: String(r.name), bookings: 0, paid: 0, byMonth: {} };
      byDj.set(who, row);
      row.bookings += n;
      row.byMonth[key] = { bookings: n, paid: c / 100 };
      cents.set(`${who}|${key}`, c);
      const t = (totals.byMonth[key] ??= { bookings: 0, paid: 0 });
      t.bookings += n;
      totals.bookings += n;
    }

    // Money is summed in cents and converted once, so the columns always add up to the totals.
    const monthCents = new Map<string, number>();
    let allCents = 0;
    for (const [id, c] of cents) {
      const who = id.slice(0, id.lastIndexOf('|'));
      const key = id.slice(id.lastIndexOf('|') + 1);
      monthCents.set(key, (monthCents.get(key) ?? 0) + c);
      allCents += c;
      byDj.get(who)!.paid += c;
    }
    for (const row of byDj.values()) row.paid = round2(row.paid / 100);
    for (const [key, c] of monthCents) totals.byMonth[key]!.paid = c / 100;
    totals.paid = allCents / 100;

    const rows = [...byDj.values()].sort((a, b) => b.bookings - a.bookings || a.name.localeCompare(b.name));
    return { from: from.key, to: to.key, months, rows, totals };
  }

  /**
   * How many slots (nights) each resident DJ played in the period, and in how many weeks, most slots first, then by name.
   * The period can be months or a run of weeks. A DJ who plays for several organisations is one row, with the split in
   * `byOrg`. Every organisation in scope is present in `byOrg`, even with nothing.
   */
  function djSlots(from: Month, to: Month): DjSlotsReport {
    const empty = () => ({ slots: 0, weeks: 0 });
    const emptyOrgs = () => Object.fromEntries(scope.map((o) => [o.slug, empty()])) as Record<string, DjSlotsCell>;
    const byDj = new Map<string, DjSlotsRow>();
    const totals: DjSlotsReport['totals'] = {
      ...empty(),
      djs: 0,
      byOrg: Object.fromEntries(scope.map((o) => [o.slug, { ...empty(), djs: 0 }])),
    };
    for (const r of q.djSlots.all(...ids, startKey(from), endKey(to)) as Row[]) {
      const who = String(r.who);
      const slug = slugOf.get(Number(r.org_id))!;
      const weeks = Number(r.weeks);
      const slots = Number(r.slots);
      const row = byDj.get(who) ?? { name: String(r.name), ...empty(), byOrg: emptyOrgs() };
      byDj.set(who, row);
      row.slots += slots;
      row.weeks += weeks;
      row.byOrg[slug] = { slots, weeks };
      totals.slots += slots;
      totals.weeks += weeks;
      totals.byOrg[slug]!.slots += slots;
      totals.byOrg[slug]!.weeks += weeks;
      totals.byOrg[slug]!.djs += 1;
    }
    totals.djs = byDj.size;
    const rows = [...byDj.values()].sort((a, b) => b.slots - a.slots || b.weeks - a.weeks || a.name.localeCompare(b.name));
    return { from: from.key, to: to.key, rows, totals };
  }

  /**
   * Planned against actual spend.
   *
   * Actuals are imported as totals only, so the comparison is on totals: the whole week, and each group
   * (headline acts, resident DJs, hosts, riders, standard costs, marketing and other). Only weeks that have
   * actuals are compared, so a week that has not happened yet never looks "under budget".
   */
  function variance(from: Month, to: Month, groupBy: GroupBy): VarianceReport {
    const planned = repo.weekSummaries(...span(from, to));
    const actual = repo.actualSummaries(...span(from, to));
    const weekKey = (orgId: number, y: number, m: number, w: number) => `${orgId}:${y}-${m}-${w}`;
    const plannedByWeek = new Map(planned.map((w) => [weekKey(w.orgId, w.year, w.month, w.weekNo), w]));

    const plannedGroups = (w: WeekSummary) => groupTotals(w.byCategory);

    function build(
      key: string,
      label: string,
      year: number,
      month: number,
      weekNo: number | null,
      plannedWeeks: WeekSummary[],
      actualWeeks: ActualWeekSummary[],
    ): VarianceRow {
      const byGroup = Object.fromEntries(VARIANCE_GROUP_KEYS.map((g) => [g, { planned: 0, actual: 0 }])) as Record<VarianceGroupKey, PlanActual>;
      const byOrg: Record<string, PlanActual> = Object.fromEntries(scope.map((o) => [o.slug, { planned: 0, actual: 0 }]));
      let plannedSum = 0;
      let actualSum = 0;
      let paid = 0;
      let unplanned = 0;

      for (const a of actualWeeks) {
        const p = plannedByWeek.get(weekKey(a.orgId, a.year, a.month, a.weekNo));
        const pg = p ? plannedGroups(p) : emptyByGroup();
        for (const g of VARIANCE_GROUP_KEYS) {
          byGroup[g].planned += pg[g];
          byGroup[g].actual += a.byGroup[g];
        }
        const slug = slugOf.get(a.orgId);
        if (slug) {
          byOrg[slug]!.planned += p?.total ?? 0;
          byOrg[slug]!.actual += a.total;
        }
        plannedSum += p?.total ?? 0;
        actualSum += a.total;
        paid += a.paid;
        if (!p) unplanned++;
      }
      for (const g of VARIANCE_GROUP_KEYS) {
        byGroup[g].planned = round2(byGroup[g].planned);
        byGroup[g].actual = round2(byGroup[g].actual);
      }
      for (const v of Object.values(byOrg)) {
        v.planned = round2(v.planned);
        v.actual = round2(v.actual);
      }
      return {
        key,
        label,
        year,
        month,
        weekNo,
        weeksPlanned: plannedWeeks.length,
        weeksCompared: actualWeeks.length,
        weeksUnplanned: unplanned,
        plannedAll: round2(plannedWeeks.reduce((s, w) => s + w.total, 0)),
        planned: round2(plannedSum),
        actual: round2(actualSum),
        paid: round2(paid),
        byGroup,
        byOrg,
      };
    }

    let rows: VarianceRow[];
    if (groupBy === 'week') {
      // The same week number in different organisations is one row in the combined view.
      const keys = new Map<string, { y: number; m: number; w: number; p: WeekSummary[]; a: ActualWeekSummary[] }>();
      const slot = (y: number, m: number, w: number) => {
        const k = `${monthKey(y, m)}-W${w}`;
        if (!keys.has(k)) keys.set(k, { y, m, w, p: [], a: [] });
        return keys.get(k)!;
      };
      for (const w of planned) slot(w.year, w.month, w.weekNo).p.push(w);
      for (const w of actual) slot(w.year, w.month, w.weekNo).a.push(w);
      rows = [...keys]
        .sort(([, x], [, y]) => x.y - y.y || x.m - y.m || x.w - y.w)
        .map(([k, v]) => build(k, weekLabel(v.y, v.m, v.w, true), v.y, v.m, v.w, v.p, v.a));
    } else {
      // One row per month in the period, including months with nothing in them.
      rows = monthRange(from.key, to.key).map((key) => {
        const { year, month } = parseMonthKey(key)!;
        return build(
          key,
          monthLabel(year, month, true),
          year,
          month,
          null,
          planned.filter((w) => w.year === year && w.month === month),
          actual.filter((w) => w.year === year && w.month === month),
        );
      });
    }

    const { key: _k, label: _l, year: _y, month: _m, weekNo: _w, ...totals } = build('total', 'Total', 0, 0, null, planned, actual);
    return { from: from.key, to: to.key, groupBy, rows, totals };
  }

  /**
   * The lump sums set aside for Resident DJs and Hosts & Promoters against the rates booked from them, by month or by
   * week. Only weeks that have a lump sum are counted, so a week with none does not look under budget.
   */
  function allocations(from: Month, to: Month, groupBy: GroupBy): AllocationReport {
    const weeks = repo.allocationWeeks(...span(from, to));
    const pair = (): AllocationPair => ({ resident: emptyCell(), hosts: emptyCell() });
    const add = (cell: AllocationCell, allocated: number, spent: number) => {
      cell.allocated += allocated;
      cell.spent += spent;
      cell.weeks += 1;
      if (spent > allocated) cell.weeksOver += 1;
    };
    const finish = (cell: AllocationCell) => {
      cell.allocated = round2(cell.allocated);
      cell.spent = round2(cell.spent);
      cell.remaining = round2(cell.allocated - cell.spent);
    };
    function build(key: string, label: string, year: number, month: number, weekNo: number | null, inRow: typeof weeks): AllocationRow {
      const row: AllocationRow = { key, label, year, month, weekNo, ...pair(), byOrg: Object.fromEntries(scope.map((o) => [o.slug, pair()])) };
      for (const w of inRow) {
        const slug = slugOf.get(w.orgId)!;
        add(row[w.key], w.allocated, w.spent);
        add(row.byOrg[slug]![w.key], w.allocated, w.spent);
      }
      for (const k of ALLOCATION_KEYS) {
        finish(row[k]);
        for (const o of Object.values(row.byOrg)) finish(o[k]);
      }
      return row;
    }
    let rows: AllocationRow[];
    if (groupBy === 'week') {
      // The same week number in different organisations is one row in the combined view.
      const keys = new Map<string, { y: number; m: number; w: number; list: typeof weeks }>();
      for (const w of weeks) {
        const k = `${monthKey(w.year, w.month)}-W${w.weekNo}`;
        if (!keys.has(k)) keys.set(k, { y: w.year, m: w.month, w: w.weekNo, list: [] });
        keys.get(k)!.list.push(w);
      }
      rows = [...keys].map(([k, v]) => build(k, weekLabel(v.y, v.m, v.w, true), v.y, v.m, v.w, v.list));
    } else {
      rows = monthRange(from.key, to.key).map((key) => {
        const { year, month } = parseMonthKey(key)!;
        return build(key, monthLabel(year, month, true), year, month, null, weeks.filter((w) => w.year === year && w.month === month));
      });
    }
    const { key: _k, label: _l, year: _y, month: _m, weekNo: _w, ...totals } = build('total', 'Total', 0, 0, null, weeks);
    return { from: from.key, to: to.key, groupBy, rows, totals };
  }

  /**
   * The budget model: each organisation's average planned week and the same week moved by its saved percentage,
   * and the organisations added together. A week counts only if something is planned in it. `override` models
   * another percentage for every organisation without saving it.
   */
  function budget(from: Month, to: Month, override?: number): BudgetReport {
    const planned = repo.weekSummaries(...span(from, to)).filter((w) => w.total > 0);
    const saved = repo.budgetPercents();
    const orgs = scope.map((o) => {
      const totals = rollUp(planned.filter((w) => w.orgId === o.id));
      return buildBudgetModel(o, totals.byCategory, totals.weeks, override ?? saved.get(o.id) ?? 0);
    });
    return combine(from.key, to.key, orgs);
  }

  return { summary, top, compareMonths, compareWeeks, periodSide, lineItems, residentBookings, djSlots, variance, budget, allocations };
}
