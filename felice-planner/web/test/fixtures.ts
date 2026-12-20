import { buildBudgetModel, combine } from '../../shared/budget.ts';
import { VARIANCE_GROUP_KEYS, emptyByCategory, emptyByGroup, type CategoryKey, type VarianceGroupKey } from '../../shared/categories.ts';
import type {
  AllocationCell,
  AllocationPair,
  AllocationReport,
  AllocationRow,
  BudgetModel,
  ByCategory,
  CompareReport,
  CompareSide,
  DjSlotsCell,
  DjSlotsReport,
  DjSlotsRow,
  Item,
  LineItem,
  OrgTotals,
  PlanActual,
  RiderCalc,
  SummaryReport,
  SummaryRow,
  VarianceReport,
  VarianceRow,
  VarianceTotals,
  WeekDetail,
  WeekSummary,
} from '../../shared/types.ts';

export const cats = (partial: Partial<ByCategory> = {}): ByCategory => ({ ...emptyByCategory(), ...partial });
export const groups = (partial: Partial<Record<VarianceGroupKey, number>> = {}) => ({ ...emptyByGroup(), ...partial });

export function line(partial: Partial<Item> & { id: number; category: CategoryKey; name: string }): Item {
  return { weekId: 1, amount: 0, riderCost: 0, notes: '', isDj: false, ...partial };
}
export const lineItem = (partial: Partial<LineItem> & { id: number; category: CategoryKey; name: string }): LineItem => ({
  amount: 0,
  riderCost: 0,
  notes: '',
  isDj: false,
  ...partial,
});

export function weekSummary(partial: Partial<WeekSummary> & { id: number }): WeekSummary {
  return { orgId: 1, year: 2026, month: 5, weekNo: 1, notes: '', byCategory: cats(), total: 0, itemCount: 0, ...partial };
}
export function weekDetail(partial: Partial<WeekDetail> & { id: number }): WeekDetail {
  return { orgId: 1, year: 2026, month: 5, weekNo: 1, notes: '', items: [], allocations: { resident: null, hosts: null }, ...partial };
}

export function summaryRow(partial: Partial<SummaryRow> & { key: string; label: string }): SummaryRow {
  return { year: 2026, month: 5, weekNo: null, weekId: null, weeks: 1, byCategory: cats(), total: 0, byOrg: {}, ...partial };
}
export function orgTotals(partial: Partial<OrgTotals> = {}): OrgTotals {
  return { byCategory: cats(), total: 0, weeks: 0, ...partial };
}
export function summaryReport(partial: Partial<SummaryReport> = {}): SummaryReport {
  return {
    from: '2026-01',
    to: '2026-06',
    groupBy: 'month',
    rows: [],
    totals: { byCategory: cats(), total: 0, weeks: 0, byOrg: {} },
    ...partial,
  };
}

export function side(partial: Partial<CompareSide> & { key: string; label: string }): CompareSide {
  return { weeks: 1, byCategory: cats(), total: 0, headliners: [], ...partial };
}
export function compareReport(partial: Partial<CompareReport> & Pick<CompareReport, 'a' | 'b'>): CompareReport {
  return { mode: 'month', ...partial };
}

export const planActual = (planned: number, actual: number): PlanActual => ({ planned, actual });
export function varianceByGroup(partial: Partial<Record<VarianceGroupKey, PlanActual>> = {}): Record<VarianceGroupKey, PlanActual> {
  return Object.fromEntries(VARIANCE_GROUP_KEYS.map((k) => [k, partial[k] ?? planActual(0, 0)])) as Record<VarianceGroupKey, PlanActual>;
}
export function varianceTotals(partial: Partial<VarianceTotals> = {}): VarianceTotals {
  return {
    weeksPlanned: 1,
    weeksCompared: 1,
    weeksUnplanned: 0,
    plannedAll: 0,
    planned: 0,
    actual: 0,
    paid: 0,
    byGroup: varianceByGroup(),
    byOrg: {},
    ...partial,
  };
}
export function varianceRow(partial: Partial<VarianceRow> & { key: string; label: string }): VarianceRow {
  return { year: 2026, month: 5, weekNo: null, ...varianceTotals(), ...partial };
}
export function varianceReport(partial: Partial<VarianceReport> = {}): VarianceReport {
  return { from: '2026-01', to: '2026-06', groupBy: 'month', rows: [], totals: varianceTotals(), ...partial };
}

export const riderCalc = (itemId: number, name: string, lines: RiderCalc['lines'] = []): RiderCalc => ({
  itemId,
  name,
  lines,
  total: lines.reduce((s, l) => s + l.total, 0),
});

/** An organisation's budget model: `byCategory` is its spend over the period, shared across `weeks` planned weeks. */
export const budgetModel = (
  slug = 'felice',
  name = 'Felice',
  byCategory: Partial<ByCategory> = { headline: 9000, resident: 3000, standard: 1500 },
  weeks = 3,
  percent = 0,
): BudgetModel => buildBudgetModel({ slug, name }, cats(byCategory), weeks, percent);
export const budgetReport = (orgs: BudgetModel[] = [budgetModel()], from = '2025-07', to = '2026-06') => combine(from, to, orgs);

/** A lump sum cell: `remaining` is worked out from the lump sum and what was spent. */
export const allocationCell = (partial: Partial<AllocationCell> = {}): AllocationCell => {
  const c = { allocated: 0, spent: 0, weeks: 0, weeksOver: 0, ...partial };
  return { remaining: Math.round((c.allocated - c.spent) * 100) / 100, ...c };
};
export const allocationPair = (resident: Partial<AllocationCell> = {}, hosts: Partial<AllocationCell> = {}): AllocationPair => ({
  resident: allocationCell(resident),
  hosts: allocationCell(hosts),
});
export const allocationRow = (partial: Partial<AllocationRow> & { key: string; label: string }): AllocationRow => ({
  year: 2026,
  month: 5,
  weekNo: null,
  ...allocationPair(),
  byOrg: {},
  ...partial,
});
export const allocationReport = (partial: Partial<AllocationReport> = {}): AllocationReport => ({
  from: '2025-07',
  to: '2026-06',
  groupBy: 'month',
  rows: [],
  totals: { ...allocationPair(), byOrg: {} },
  ...partial,
});
/** A DJ's slots, for one organisation or split across several. */
export const djSlotsRow = (name: string, slots: number, weeks: number, byOrg: Record<string, DjSlotsCell> = {}): DjSlotsRow => ({ name, slots, weeks, byOrg });
/** Slots played, with the totals worked out from the rows. */
export function djSlotsReport(rows: DjSlotsRow[] = [], partial: Partial<DjSlotsReport> = {}): DjSlotsReport {
  const byOrg: DjSlotsReport['totals']['byOrg'] = {};
  for (const r of rows) {
    for (const [slug, cell] of Object.entries(r.byOrg)) {
      const t = (byOrg[slug] ??= { slots: 0, weeks: 0, djs: 0 });
      t.slots += cell.slots;
      t.weeks += cell.weeks;
      if (cell.slots > 0) t.djs += 1;
    }
  }
  return {
    from: '2025-07',
    to: '2026-06',
    rows,
    totals: { slots: rows.reduce((s, r) => s + r.slots, 0), weeks: rows.reduce((s, r) => s + r.weeks, 0), djs: rows.length, byOrg },
    ...partial,
  };
}
