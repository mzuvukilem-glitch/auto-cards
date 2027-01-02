import type { CategoryKey } from '../../shared/categories.ts';
import type {
  ActualImportPreview,
  ActualSheetList,
  ActualWeekDetail,
  ActualWeekSummary,
  AllocationReport,
  BudgetReport,
  CurrentUser,
  OrgAssignment,
  Role,
  UserSummary,
  VarianceReport,
  CompareMode,
  CompareReport,
  DjImportResult,
  DjSlotsReport,
  HostImportResult,
  GroupBy,
  ImportResult,
  Item,
  LineItem,
  Organisation,
  PaymentSchedule,
  RestoreResult,
  ResidentBookingsReport,
  RiderCalc,
  RiderPrice,
  RiderPriceImportResult,
  SummaryReport,
  TopEntry,
  WeekAllocations,
  WeekDetail,
  WeekSummary,
} from '../../shared/types.ts';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;

/** Called whenever the session has expired, so the app can show the sign-in screen. */
export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'felice' };
  let payload: BodyInit | undefined;
  if (body instanceof Blob) {
    payload = body;
    headers['Content-Type'] = 'application/octet-stream';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`/api${path}`, { method, headers, body: payload, credentials: 'same-origin' });
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : undefined;

  if (res.status === 401 && !path.startsWith('/auth/')) unauthorizedHandler?.();
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | undefined)?.error ?? `Request failed (${res.status})`);
  return data as T;
}

const qs = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();

/** Which tab of the expense workbook, and which week it is the actuals for. */
export interface ActualImportParams {
  sheet: string;
  year: number;
  month: number;
  weekNo: number;
  /** Section totals changed from the sheet's figure, in rand, keyed by section heading. */
  adjust?: Record<string, number>;
}

/** One item asked for on a rider: its name, the cost of one (rand) and how many. */
export interface RiderLineInput {
  name: string;
  unitCost: number;
  quantity: number;
}
export interface RiderPriceInput {
  name: string;
  cost: number;
}
export interface ItemInput {
  category: CategoryKey;
  name: string;
  /** Rate for headline acts and hosts; cost for every other category. */
  amount: number;
  /** Required for headline acts and hosts. */
  riderCost?: number;
  notes: string;
  /** Slots (nights) of a Resident DJ line, 1 to 14. Ignored on other lines. */
  slots?: number;
}

/** One resident DJ and their rate. */
export interface DjInput {
  name: string;
  rate: number;
  notes: string;
  /** Slots (nights) in the week, 1 to 14. Left out: 1. */
  slots?: number;
}

/** Everything one organisation can do. */
function orgApi(slug: string) {
  const base = `/orgs/${encodeURIComponent(slug)}`;
  return {
    weeks: () => request<WeekSummary[]>('GET', `${base}/weeks`),
    week: (id: number) => request<WeekDetail>('GET', `${base}/weeks/${id}`),
    createWeek: (input: { year: number; month: number; weekNo: number; copyRecurring: boolean }) =>
      request<WeekDetail>('POST', `${base}/weeks`, input),
    updateWeekNotes: (id: number, notes: string) => request<WeekDetail>('PATCH', `${base}/weeks/${id}`, { notes }),
    deleteWeek: (id: number) => request<void>('DELETE', `${base}/weeks/${id}`),
    /** Sets (a number, in rand), changes or clears (null) a week's lump sums. A key left out is not changed. */
    setAllocations: (weekId: number, patch: { resident?: number | null; hosts?: number | null }) =>
      request<WeekAllocations>('PUT', `${base}/weeks/${weekId}/allocations`, patch),

    addItem: (weekId: number, item: ItemInput) => request<Item>('POST', `${base}/weeks/${weekId}/items`, item),
    updateItem: (id: number, item: ItemInput) => request<Item>('PUT', `${base}/items/${id}`, item),
    deleteItem: (id: number) => request<void>('DELETE', `${base}/items/${id}`),

    itemRider: (id: number) => request<RiderCalc>('GET', `${base}/items/${id}/rider`),
    saveRider: (id: number, lines: RiderLineInput[]) => request<{ item: Item; rider: RiderCalc }>('PUT', `${base}/items/${id}/rider`, { lines }),
    copyRider: (fromId: number, toItemIds: number[]) => request<Item[]>('POST', `${base}/items/${fromId}/rider/copy`, { toItemIds }),
    riderPrices: () => request<RiderPrice[]>('GET', `${base}/rider-prices`),
    addRiderPrice: (price: RiderPriceInput) => request<RiderPrice>('POST', `${base}/rider-prices`, price),
    updateRiderPrice: (id: number, price: RiderPriceInput) => request<RiderPrice>('PUT', `${base}/rider-prices/${id}`, price),
    deleteRiderPrice: (id: number) => request<void>('DELETE', `${base}/rider-prices/${id}`),
    importRiderPrices: (file: File, dryRun: boolean) =>
      request<RiderPriceImportResult>('POST', `${base}/rider-prices/import?${qs({ dryRun: dryRun ? 1 : 0 })}`, file),
    addResidentDj: (weekId: number, dj: DjInput) => request<Item>('POST', `${base}/weeks/${weekId}/resident-djs`, dj),
    importResidentDjs: (weekId: number, file: File, dryRun: boolean) =>
      request<DjImportResult>('POST', `${base}/weeks/${weekId}/resident-djs/import?${qs({ dryRun: dryRun ? 1 : 0 })}`, file),
    paymentSchedule: (weekId: number) => request<PaymentSchedule>('GET', `${base}/weeks/${weekId}/payment-schedule`),
    paymentScheduleUrl: (weekId: number) => `/api${base}/weeks/${weekId}/payment-schedule.xlsx`,
    /** A workbook of resident DJs only, with a tab per week of the month ('YYYY-MM'), or just that week's tab. */
    monthPaymentSchedulesUrl: (month: string, week?: number) => `/api${base}/months/${month}/payment-schedules.xlsx${week ? `?week=${week}` : ''}`,

    importHosts: (weekId: number, file: File, dryRun: boolean) =>
      request<HostImportResult>('POST', `${base}/weeks/${weekId}/hosts/import?${qs({ dryRun: dryRun ? 1 : 0 })}`, file),
    importRecurringHosts: (file: File, dryRun: boolean) =>
      request<HostImportResult>('POST', `${base}/recurring/hosts/import?${qs({ dryRun: dryRun ? 1 : 0 })}`, file),
    hostPaymentSchedule: (weekId: number) => request<PaymentSchedule>('GET', `${base}/weeks/${weekId}/host-payment-schedule`),
    hostPaymentScheduleUrl: (weekId: number) => `/api${base}/weeks/${weekId}/host-payment-schedule.xlsx`,
    /** A workbook of hosts and promoters only, with a tab per week of the month ('YYYY-MM'), or just that week's tab. */
    monthHostPaymentSchedulesUrl: (month: string, week?: number) => `/api${base}/months/${month}/host-payment-schedules.xlsx${week ? `?week=${week}` : ''}`,

    addRecurringDj: (dj: DjInput) => request<LineItem>('POST', `${base}/recurring/resident-djs`, dj),
    importRecurringDjs: (file: File, dryRun: boolean) =>
      request<DjImportResult>('POST', `${base}/recurring/resident-djs/import?${qs({ dryRun: dryRun ? 1 : 0 })}`, file),

    residentBookings: (from: string, to: string) =>
      request<ResidentBookingsReport>('GET', `${base}/reports/resident-bookings?${qs({ from, to })}`),
    /** How many slots each resident DJ played. `from` and `to` are months, or weeks ("2026-03-W2"). */
    djSlots: (from: string, to: string) => request<DjSlotsReport>('GET', `${base}/reports/dj-slots?${qs({ from, to })}`),

    recurring: () => request<LineItem[]>('GET', `${base}/recurring`),
    addRecurring: (item: ItemInput) => request<LineItem>('POST', `${base}/recurring`, item),
    updateRecurring: (id: number, item: ItemInput) => request<LineItem>('PUT', `${base}/recurring/${id}`, item),
    deleteRecurring: (id: number) => request<void>('DELETE', `${base}/recurring/${id}`),

    summary: (from: string, to: string, groupBy: GroupBy) =>
      request<SummaryReport>('GET', `${base}/reports/summary?${qs({ from, to, groupBy })}`),
    top: (from: string, to: string, category: CategoryKey, limit = 10) =>
      request<TopEntry[]>('GET', `${base}/reports/top?${qs({ from, to, category, limit })}`),
    compare: (mode: CompareMode, a: string, b: string) =>
      request<CompareReport>('GET', `${base}/reports/compare?${qs({ mode, a, b })}`),
    exportUrl: (from: string, to: string, groupBy: GroupBy) => `/api${base}/reports/export.xlsx?${qs({ from, to, groupBy })}`,

    importFile: (file: File, year: number, dryRun: boolean) =>
      request<ImportResult>('POST', `${base}/import?${qs({ year, dryRun: dryRun ? 1 : 0 })}`, file),

    // Actual expenditure: one tab of the weekly expense workbook is one week, imported as totals only.
    actuals: () => request<ActualWeekSummary[]>('GET', `${base}/actuals`),
    actualWeek: (id: number) => request<ActualWeekDetail>('GET', `${base}/actuals/${id}`),
    deleteActual: (id: number) => request<void>('DELETE', `${base}/actuals/${id}`),
    actualSheets: (file: File) => request<ActualSheetList>('POST', `${base}/actuals/sheets`, file),
    importActual: (file: File, p: ActualImportParams, dryRun: boolean) =>
      request<ActualImportPreview>(
        'POST',
        `${base}/actuals/import?${qs({
          sheet: p.sheet,
          year: p.year,
          month: p.month,
          weekNo: p.weekNo,
          adjust: p.adjust && Object.keys(p.adjust).length > 0 ? JSON.stringify(p.adjust) : undefined,
          dryRun: dryRun ? 1 : 0,
        })}`,
        file,
      ),
    variance: (from: string, to: string, groupBy: GroupBy) =>
      request<VarianceReport>('GET', `${base}/reports/variance?${qs({ from, to, groupBy })}`),

    allocations: (from: string, to: string, groupBy: GroupBy) =>
      request<AllocationReport>('GET', `${base}/reports/allocations?${qs({ from, to, groupBy })}`),

    /** The budget model. `percent` tries another percentage without saving it. */
    budget: (from: string, to: string, percent?: number) => request<BudgetReport>('GET', `${base}/budget?${qs({ from, to, percent })}`),
    saveBudget: (percent: number) => request<{ percent: number }>('PUT', `${base}/budget`, { percent }),
    budgetExportUrl: (from: string, to: string, percent?: number) => `/api${base}/budget/export.xlsx?${qs({ from, to, percent })}`,
  };
}

export type OrgApi = ReturnType<typeof orgApi>;

/** Combined reports across every organisation (read-only). */
const master = {
  summary: (from: string, to: string, groupBy: GroupBy) =>
    request<SummaryReport>('GET', `/master/summary?${qs({ from, to, groupBy })}`),
  top: (from: string, to: string, category: CategoryKey, limit = 10) =>
    request<TopEntry[]>('GET', `/master/top?${qs({ from, to, category, limit })}`),
  residentBookings: (from: string, to: string) =>
    request<ResidentBookingsReport>('GET', `/master/resident-bookings?${qs({ from, to })}`),
  /** Slots played by each resident DJ across every organisation. */
  djSlots: (from: string, to: string) => request<DjSlotsReport>('GET', `/master/dj-slots?${qs({ from, to })}`),
  /** Planned against actual spend, both organisations together. */
  variance: (from: string, to: string, groupBy: GroupBy) =>
    request<VarianceReport>('GET', `/master/variance?${qs({ from, to, groupBy })}`),
  /** One organisation against another over a period. */
  compareOrgs: (a: string, b: string, from: string, to: string) =>
    request<CompareReport>('GET', `/master/compare?${qs({ mode: 'org', a, b, from, to })}`),
  /** One combined month against another. */
  compareMonths: (a: string, b: string) => request<CompareReport>('GET', `/master/compare?${qs({ mode: 'month', a, b })}`),
  exportUrl: (from: string, to: string, groupBy: GroupBy) => `/api/master/export.xlsx?${qs({ from, to, groupBy })}`,
  /** Lump sums for Resident DJs and Hosts & Promoters against what was spent, both organisations together. */
  allocations: (from: string, to: string, groupBy: GroupBy) =>
    request<AllocationReport>('GET', `/master/allocations?${qs({ from, to, groupBy })}`),
  /** The budget model of every organisation, and the two together. `percent` tries one percentage for all of them. */
  budget: (from: string, to: string, percent?: number) => request<BudgetReport>('GET', `/master/budget?${qs({ from, to, percent })}`),
  budgetExportUrl: (from: string, to: string, percent?: number) => `/api/master/budget/export.xlsx?${qs({ from, to, percent })}`,
};

/** Backing up and restoring the whole database (every organisation). */
const backup = {
  /** A link that downloads the backup file. */
  url: '/api/backup',
  /** Reports what a backup file holds next to the current data. Changes nothing. */
  check: (file: File) => request<RestoreResult>('POST', '/backup/restore?dryRun=1', file),
  /** Saves the current data, then replaces it with the backup. */
  restore: (file: File) => request<RestoreResult>('POST', '/backup/restore', file),
};

/** What the administrator gives when adding or editing a user. */
export interface UserInput {
  username: string;
  displayName: string;
  role: Role;
  /** Only a normal user has any; the others are not assigned to organisations. */
  organisations: OrgAssignment[];
  /** Left out or empty: the server makes a temporary password. Only used when adding. */
  password?: string;
}

/** A password handed to a person once: they must replace it when they first sign in. */
export interface GivenPassword {
  user: UserSummary;
  temporaryPassword: string;
}

/** The fields of an organisation the administrator sets. `linkColor` empty means none. */
export interface OrganisationInput {
  name: string;
  color: string;
  linkColor: string;
}

/** The administrator's tasks: users and organisations. (Backups are under `backup`.) */
const admin = {
  users: () => request<UserSummary[]>('GET', '/admin/users'),
  addUser: (input: UserInput) => request<GivenPassword>('POST', '/admin/users', input),
  updateUser: (id: number, input: Omit<UserInput, 'password'>) => request<UserSummary>('PUT', `/admin/users/${id}`, input),
  disableUser: (id: number) => request<UserSummary>('POST', `/admin/users/${id}/disable`),
  enableUser: (id: number) => request<UserSummary>('POST', `/admin/users/${id}/enable`),
  /** A new temporary password, made by the server, that the person must replace at next sign-in. */
  resetPassword: (id: number) => request<GivenPassword>('POST', `/admin/users/${id}/reset-password`, {}),
  deleteUser: (id: number) => request<void>('DELETE', `/admin/users/${id}`),
  organisations: () => request<Organisation[]>('GET', '/admin/organisations'),
  addOrganisation: (input: OrganisationInput) => request<Organisation>('POST', '/admin/organisations', input),
  updateOrganisation: (id: number, input: OrganisationInput) => request<Organisation>('PUT', `/admin/organisations/${id}`, input),
  /** Deletes the organisation and all its data. The name must be given as confirmation. A copy is saved first; its file name is returned. */
  deleteOrganisation: (id: number, confirmName: string) => request<{ safetyCopy: string }>('DELETE', `/admin/organisations/${id}`, { confirmName }),
  setLogo: (id: number, file: File) => request<Organisation>('PUT', `/admin/organisations/${id}/logo`, file),
  removeLogo: (id: number) => request<Organisation>('DELETE', `/admin/organisations/${id}/logo`),
};

export const api = {
  me: () => request<{ authenticated: boolean; user?: CurrentUser }>('GET', '/auth/me'),
  login: (username: string, password: string) => request<{ ok: true; user: CurrentUser }>('POST', '/auth/login', { username, password }),
  logout: () => request<{ ok: true }>('POST', '/auth/logout'),
  /** The signed-in person chooses a new password. They must give the current one. */
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true; user: CurrentUser }>('POST', '/auth/password', { currentPassword, newPassword }),
  organisations: () => request<Organisation[]>('GET', '/orgs'),
  org: orgApi,
  master,
  backup,
  admin,
};
