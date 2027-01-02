// API contract shared by the server and the web app. All amounts are in rand (ZAR).
import type { CategoryKey, VarianceGroupKey } from './categories.ts';

export type ByCategory = Record<CategoryKey, number>;

/** What a person may do in the app. A super user sees and edits every organisation, an admin only administers, a user works in the organisations they are assigned. */
export type Role = 'superuser' | 'admin' | 'user';

/** What an assigned user may do in one organisation: read it, or read and change it. */
export type Permission = 'view' | 'full';

/** A company with its own planner, recurring costs and reports (for example Felice or Alur). */
export interface Organisation {
  id: number;
  /** URL-safe short name, e.g. "felice". */
  slug: string;
  name: string;
  /** The company's brand colour: it colours the app inside the company's pages and its bars in the charts. */
  color: string;
  /** A second colour for links inside the company's pages. Left out: links take the brand colour. */
  linkColor?: string | null;
  /** True when a logo was uploaded for the company (the bundled Felice and Alur logos are not counted). */
  hasLogo?: boolean;
  /** Changes whenever the logo does, so a browser fetches the new one. */
  logoVersion?: number;
  /** What the signed-in user may do here. Only on the list of organisations the user can open. */
  permission?: Permission;
}

/** The signed-in person. */
export interface CurrentUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  /** True while the person is using a password an administrator gave them: they must choose their own before anything else. */
  mustChangePassword: boolean;
}

/** One organisation a user is assigned to, and what they may do there. */
export interface OrgAssignment {
  slug: string;
  permission: Permission;
}

/** A user as the administrator sees them. */
export interface UserSummary extends CurrentUser {
  active: boolean;
  /** Empty for super users and admins: they are not assigned to organisations. */
  organisations: OrgAssignment[];
  lastSignIn: string | null;
  created: string;
}

/** Totals for one organisation within a report. */
export interface OrgTotals {
  byCategory: ByCategory;
  total: number;
  weeks: number;
}
export type GroupBy = 'month' | 'week';
export type CompareMode = 'month' | 'week';

export interface Week {
  id: number;
  orgId: number;
  year: number;
  month: number;
  weekNo: number;
  notes: string;
}

export interface WeekSummary extends Week {
  byCategory: ByCategory;
  total: number;
  itemCount: number;
}

/** A cost line, either in a week or in the recurring-costs list. */
export interface LineItem {
  id: number;
  category: CategoryKey;
  name: string;
  /**
   * The rate (fee) for headline acts and hosts; the cost for every other category. For a resident DJ it is what the DJ is
   * paid for the week: `rate` times `slots`.
   */
  amount: number;
  /** Rider cost for this booking. Always 0 outside headline acts and hosts. */
  riderCost: number;
  notes: string;
  /** True for an individual Resident DJ (the amount is that DJ's rate). False for every other line. */
  isDj: boolean;
  /** How many slots (nights) a Resident DJ plays in the week. Only on DJ lines; absent or 1 otherwise. */
  slots?: number;
  /** The rate for ONE slot. Only on resident DJ lines (`isDj`), where `amount` is `rate` times `slots`. */
  rate?: number;
  /** How many items the rider calculator holds for this booking. 0 or absent: the rider cost was typed in. */
  riderItems?: number;
}

export interface Item extends LineItem {
  weekId: number;
}

/** A standing cost that is added to every new week. */
export type RecurringItem = LineItem;

/**
 * A lump sum set aside for a week's Resident DJs or Hosts & Promoters, in rand. Null means none is set.
 * The rates of the DJs or hosts booked in the week are taken off it.
 */
export interface WeekAllocations {
  resident: number | null;
  hosts: number | null;
}

export interface WeekDetail extends Week {
  items: Item[];
  allocations: WeekAllocations;
}

export interface SummaryRow {
  key: string;
  label: string;
  year: number;
  month: number;
  weekNo: number | null;
  weekId: number | null;
  weeks: number;
  byCategory: ByCategory;
  total: number;
  /** Total per organisation (keyed by slug). */
  byOrg: Record<string, number>;
}

export interface SummaryReport {
  from: string;
  to: string;
  groupBy: GroupBy;
  rows: SummaryRow[];
  totals: {
    byCategory: ByCategory;
    total: number;
    weeks: number;
    /** Category totals per organisation (keyed by slug). */
    byOrg: Record<string, OrgTotals>;
  };
}

export interface TopEntry {
  name: string;
  /** Rates (or costs) added up. */
  total: number;
  /** Rider costs added up. */
  riderTotal: number;
  count: number;
}

export interface CompareSide {
  key: string;
  label: string;
  weeks: number;
  byCategory: ByCategory;
  total: number;
  headliners: { name: string; amount: number; riderCost: number; week: string }[];
}

export interface CompareReport {
  /** "org" compares two organisations over the same period. */
  mode: CompareMode | 'org';
  a: CompareSide;
  b: CompareSide;
}

// ---------------------------------------------------------------------------
// Resident DJs
// ---------------------------------------------------------------------------

/** What a bulk DJ import does with one DJ. */
export type DjImportStatus = 'new' | 'update' | 'unchanged';

export interface DjImportRow {
  name: string;
  /** The rate for one slot. */
  rate: number;
  notes: string;
  /** The slots after the import: the file's, or the ones the DJ already has (1 for a new DJ that the file gives none for). */
  slots: number;
  /** What the DJ is paid for the week after the import: `rate` times `slots`. */
  total: number;
  status: DjImportStatus;
  /** The rate (for one slot) the DJ has now, when they are already in the week or list. */
  currentRate: number | null;
  /** The slots the DJ has now, when they are already in the week or list. */
  currentSlots: number | null;
}

/** One entry of the rider price list: an item and what it costs, including VAT. */
export interface RiderPrice {
  id: number;
  name: string;
  cost: number;
}

/** One item asked for on a rider, with the price it had when it was calculated. */
export interface RiderLine {
  name: string;
  unitCost: number;
  quantity: number;
  /** unitCost times quantity. */
  total: number;
}

/** The rider of one headline act or host. `total` is that booking's rider cost. */
export interface RiderCalc {
  itemId: number;
  name: string;
  lines: RiderLine[];
  total: number;
}

export type PriceImportStatus = 'new' | 'update' | 'unchanged';

export interface RiderPriceImportRow {
  name: string;
  cost: number;
  status: PriceImportStatus;
  /** The cost in the price list now, when the item is already there. */
  currentCost: number | null;
}

export interface RiderPriceImportResult {
  applied: boolean;
  rows: RiderPriceImportRow[];
  added: number;
  updated: number;
  unchanged: number;
  warnings: string[];
}

/** The lump-sum Resident DJs lines (such as the recurring Resident DJs cost) that a DJ import takes out of a week. */
export interface DjLumpSumRemoval {
  count: number;
  /** What they added up to, which no longer counts towards the Resident DJs cost. */
  total: number;
}
export interface DjImportResult {
  applied: boolean;
  rows: DjImportRow[];
  added: number;
  updated: number;
  unchanged: number;
  /** What the DJs in the file are paid for the week, added up (each rate times its slots). */
  total: number;
  /** Lump-sum Resident DJs lines taken out of the week (in a preview, those that would be). Always none for the recurring list. */
  lumpSum: DjLumpSumRemoval;
  /** True if importing changes the order of the DJs that are already listed, even when no rate changes. */
  reordered: boolean;
  warnings: string[];
}

/** One host or promoter of a bulk import, and what the import does with them. */
export interface HostImportRow {
  name: string;
  rate: number;
  /** The booking's rider cost after the import: the file's, or the one it already has. */
  riderCost: number;
  notes: string;
  status: DjImportStatus;
  /** The rate and rider cost they have now, when they are already in the week or list. */
  currentRate: number | null;
  currentRider: number | null;
  /** True if the file's rider cost was not used, because this booking's rider is worked out in the rider calculator. */
  riderKept: boolean;
}
export interface HostImportResult {
  applied: boolean;
  rows: HostImportRow[];
  added: number;
  updated: number;
  unchanged: number;
  /** The rates in the file added up. */
  total: number;
  /** The rider costs of those bookings after the import, added up. */
  riderTotal: number;
  /** True if importing changes the order of the hosts that are already listed, even when nothing else changes. */
  reordered: boolean;
  warnings: string[];
}

export interface PaymentRow {
  /** Position in the whole schedule, starting at 1. */
  no: number;
  name: string;
  /** What is paid. For a resident DJ it is `rate` times `slots`. */
  amount: number;
  notes: string;
  /** Resident DJs only: the slots (nights) they played, and the rate for one slot. */
  slots?: number;
  rate?: number;
}

export interface PaymentBatch {
  batchNo: number;
  payments: PaymentRow[];
  total: number;
}

/** The resident DJs of one week, grouped into batches for a bulk payment. */
export interface PaymentSchedule {
  weekId: number;
  label: string;
  batchSize: number;
  batches: PaymentBatch[];
  count: number;
  total: number;
}

export interface BookingCell {
  bookings: number;
  paid: number;
}

export interface ResidentBookingRow extends BookingCell {
  name: string;
  /** Keyed by month ("YYYY-MM"). Months with no booking are absent. */
  byMonth: Record<string, BookingCell>;
}

/** How many times each resident DJ was booked in each month. One booking is one week a DJ is on. */
export interface ResidentBookingsReport {
  from: string;
  to: string;
  months: { key: string; label: string }[];
  rows: ResidentBookingRow[];
  totals: BookingCell & { byMonth: Record<string, BookingCell> };
}

/** What one organisation (or all of them) contributes to a DJ's slots, or to the totals. */
export interface DjSlotsCell {
  /** Slots played: every night, as entered on the DJ's lines. */
  slots: number;
  /** Weeks the DJ was booked in. */
  weeks: number;
}
export interface DjSlotsRow extends DjSlotsCell {
  name: string;
  /** Per organisation (keyed by slug), with every organisation in scope present. */
  byOrg: Record<string, DjSlotsCell>;
}
/**
 * How many slots each resident DJ played in a period, most slots first. In the combined (master) report a DJ who plays
 * for more than one organisation is one row, with the split in `byOrg`.
 */
export interface DjSlotsReport {
  from: string;
  to: string;
  rows: DjSlotsRow[];
  totals: DjSlotsCell & {
    /** DJs who played at least one slot. */
    djs: number;
    byOrg: Record<string, DjSlotsCell & { djs: number }>;
  };
}

export interface ImportWeekPreview {
  year: number;
  month: number;
  weekNo: number;
  label: string;
  itemCount: number;
  total: number;
  exists: boolean;
}

export interface ImportResult {
  format: 'planner' | 'flat';
  applied: boolean;
  weeks: ImportWeekPreview[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Actual expenditure, imported one week at a time from the weekly expense workbook as TOTALS ONLY
// (the sheet's section subtotals), and the planned-vs-actual reports built from it.
// ---------------------------------------------------------------------------

export type ByGroup = Record<VarianceGroupKey, number>;

/** One section total of an imported week, for example "LOCAL DJ's". */
export interface ActualSection {
  id: number;
  /** The heading on the sheet. */
  heading: string;
  group: VarianceGroupKey;
  /** The amount used: the sheet's subtotal, unless it was adjusted when importing. */
  amount: number;
  /** The subtotal printed on the sheet. */
  sheetAmount: number;
  paid: number;
}

/** One imported week of actual expenditure. */
export interface ActualWeekSummary {
  id: number;
  orgId: number;
  year: number;
  month: number;
  weekNo: number;
  /** The workbook tab it came from, e.g. "29-05". */
  label: string;
  byGroup: ByGroup;
  /** Actual cost: the sum of the section totals (amount due). */
  total: number;
  /** How much of it has been paid so far. */
  paid: number;
  /** True if any section total was changed from the sheet's figure when importing. */
  adjusted: boolean;
}

export interface ActualWeekDetail extends ActualWeekSummary {
  sections: ActualSection[];
}

export interface PlanActual {
  planned: number;
  actual: number;
}

/**
 * One period of a planned-vs-actual report.
 *
 * Only weeks that have actual expenditure are compared, so a week that has not happened yet can never
 * look "under budget". `planned` is the plan for those same weeks; `plannedAll` is the whole plan for
 * the period, for context. Variance is actual minus planned, so a positive variance is an overspend.
 */
export interface VarianceRow {
  key: string;
  label: string;
  year: number;
  month: number;
  weekNo: number | null;
  /** Weeks with a plan in the period (all of them, compared or not). */
  weeksPlanned: number;
  /** Weeks that have actuals, and so are compared. */
  weeksCompared: number;
  /** Compared weeks that have actuals but were never planned (their plan counts as 0). */
  weeksUnplanned: number;
  plannedAll: number;
  planned: number;
  actual: number;
  paid: number;
  byGroup: Record<VarianceGroupKey, PlanActual>;
  /** Planned and actual per organisation (keyed by slug). */
  byOrg: Record<string, PlanActual>;
}

export type VarianceTotals = Omit<VarianceRow, 'key' | 'label' | 'year' | 'month' | 'weekNo'>;

export interface VarianceReport {
  from: string;
  to: string;
  groupBy: GroupBy;
  rows: VarianceRow[];
  totals: VarianceTotals;
}

/** A tab of an expense workbook, offered when choosing which week to import. */
export interface ActualSheetInfo {
  name: string;
  /** The tab's total: its section subtotals added up. 0 means it is empty or is not a weekly tab. */
  total: number;
  sections: number;
}

export interface ActualSheetList {
  sheets: ActualSheetInfo[];
  /** The tab to pre-select: the last one that has data. */
  suggested: string | null;
}

export interface ActualSectionPreview {
  heading: string;
  group: VarianceGroupKey;
  /** The subtotal on the sheet. */
  sheetAmount: number;
  /** What will be imported (the sheet's figure unless adjusted). */
  amount: number;
}

export interface ActualImportPreview {
  applied: boolean;
  tab: string;
  year: number;
  month: number;
  weekNo: number;
  total: number;
  paid: number;
  byGroup: ByGroup;
  sections: ActualSectionPreview[];
  /** What was planned for this week, or null if the week has no plan. */
  planned: { total: number; byGroup: ByGroup } | null;
  /** True if actuals for this week were imported before and will be replaced. */
  replaces: boolean;
  adjusted: boolean;
  warnings: string[];
}
// ---------------------------------------------------------------------------
// Backup and restore
// ---------------------------------------------------------------------------
/** What one company has in a database, so a backup can be checked against the current data before restoring. */
export interface BackupOrgSummary {
  slug: string;
  name: string;
  weeks: number;
  /** Cost lines across all its weeks. */
  lines: number;
  recurring: number;
  riderPrices: number;
  /** Weeks of imported actual expenditure. */
  actualWeeks: number;
  /** The most recent planned week, for example "May 2026 W3", or null if there are none. */
  latestWeek: string | null;
}
export interface BackupSummary {
  orgs: BackupOrgSummary[];
}
export interface RestoreResult {
  /** False for a check (nothing was changed), true once the backup has been restored. */
  applied: boolean;
  current: BackupSummary;
  backup: BackupSummary;
  /** The file the current data was saved to just before restoring, so a restore can be undone. Only when applied. */
  safetyCopy: string | null;
}
// ---------------------------------------------------------------------------
// Budget model
// ---------------------------------------------------------------------------
/** Spend by category and the overall figure, which is always the categories added up. */
export interface BudgetFigures {
  byCategory: ByCategory;
  total: number;
}
/** What is spent now (the baseline) next to the same figures moved by the budget adjustment. */
export interface BudgetSide {
  baseline: BudgetFigures;
  adjusted: BudgetFigures;
}
/** The budget model of one organisation over a period. */
export interface BudgetModel {
  slug: string;
  name: string;
  /** Weeks in the period that have a plan. Weeks with nothing planned are not counted. */
  weeks: number;
  /** The saved adjustment, in percent. Positive raises the budget, negative lowers it. */
  percent: number;
  /** The average week: planned spend in the period divided by its weeks. */
  weekly: BudgetSide;
  /** The whole period: planned spend added up. */
  period: BudgetSide;
}
/** The budget model for one organisation (one entry in `orgs`) or the combined view (one entry per organisation). */
export interface BudgetReport {
  from: string;
  to: string;
  orgs: BudgetModel[];
  /**
   * The organisations added together: each one's own average week and own adjustment, summed. `percent` is the
   * adjustment that this comes to overall, so it is the saved percentage when there is one organisation.
   */
  combined: Omit<BudgetModel, 'slug' | 'name'>;
}

// ---------------------------------------------------------------------------
// Lump-sum allocations for Resident DJs and Hosts & Promoters
// ---------------------------------------------------------------------------
/** One lump sum against what was spent from it, over one or more weeks. */
export interface AllocationCell {
  /** The lump sums set aside, for the weeks that have one. */
  allocated: number;
  /** The rates booked in those same weeks. Rider costs are not included. */
  spent: number;
  /** What is left: allocated minus spent. Negative means over the lump sum. */
  remaining: number;
  /** Weeks that have a lump sum set. */
  weeks: number;
  /** Of those, weeks where the rates came to more than the lump sum. */
  weeksOver: number;
}
export interface AllocationPair {
  resident: AllocationCell;
  hosts: AllocationCell;
}
export interface AllocationRow extends AllocationPair {
  key: string;
  label: string;
  year: number;
  month: number;
  weekNo: number | null;
  /** Per organisation (keyed by slug). */
  byOrg: Record<string, AllocationPair>;
}
export type AllocationTotals = AllocationPair & { byOrg: Record<string, AllocationPair> };
export interface AllocationReport {
  from: string;
  to: string;
  groupBy: GroupBy;
  rows: AllocationRow[];
  totals: AllocationTotals;
}
