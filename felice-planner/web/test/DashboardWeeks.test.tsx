import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SummaryReport } from '../../shared/types.ts';
import { DashboardPage } from '../src/pages/Dashboard.tsx';
import { MasterDashboardPage } from '../src/pages/MasterDashboard.tsx';
import { allocationReport, budgetModel, budgetReport, cats, djSlotsReport, djSlotsRow, orgTotals, summaryReport, summaryRow, varianceReport } from './fixtures.ts';
import { freezeToday, mockApi, parts, renderOrgPage, renderPage, zar0 } from './helpers.tsx';

const series = (testId: string) => JSON.parse(screen.getByTestId(testId).getAttribute('data-chart')!) as Record<string, unknown>[];

/** Two planned weeks of April, as a report by week. */
const weeksReport = (): SummaryReport =>
  summaryReport({
    groupBy: 'week',
    rows: [
      summaryRow({ key: '2026-04-W2', label: 'Apr 2026 W2', month: 4, weekNo: 2, weeks: 1, total: 3000, byCategory: cats({ headline: 2000, standard: 1000 }), byOrg: { felice: 2000, alur: 1000 } }),
      summaryRow({ key: '2026-04-W3', label: 'Apr 2026 W3', month: 4, weekNo: 3, weeks: 1, total: 5000, byCategory: cats({ headline: 4000, standard: 1000 }), byOrg: { felice: 4000, alur: 1000 } }),
    ],
    totals: {
      byCategory: cats({ headline: 6000, standard: 2000 }),
      total: 8000,
      weeks: 2,
      byOrg: { felice: orgTotals({ byCategory: cats({ headline: 6000 }), total: 6000, weeks: 2 }), alur: orgTotals({ byCategory: cats({ standard: 2000 }), total: 2000, weeks: 2 }) },
    },
  });
const slots = djSlotsReport([djSlotsRow('DJ Ann', 3, 2, { felice: { slots: 3, weeks: 2 }, alur: { slots: 0, weeks: 0 } })]);

/** Chooses By week, then 2026-04 weeks 2 to 3. */
async function chooseWeeks(user: ReturnType<typeof renderPage>['user']) {
  await user.click(screen.getByRole('button', { name: 'By week' }));
  const weeks = screen.getByRole('group', { name: 'Weeks' });
  fireEvent.change(within(weeks).getByLabelText('From'), { target: { value: '2026-04' } });
  fireEvent.change(within(weeks).getByLabelText('To'), { target: { value: '2026-04' } });
  fireEvent.change(within(weeks).getByRole('combobox', { name: 'From week' }), { target: { value: '2' } });
  fireEvent.change(within(weeks).getByRole('combobox', { name: 'To week' }), { target: { value: '3' } });
}

describe('the organisation dashboard by week', () => {
  const routes = () => ({
    'GET /orgs/felice/reports/summary': weeksReport(),
    'GET /orgs/felice/reports/top': [],
    'GET /orgs/felice/reports/variance': varianceReport(),
    'GET /orgs/felice/budget': budgetReport(),
    'GET /orgs/felice/reports/allocations': allocationReport(),
    'GET /orgs/felice/reports/dj-slots': slots,
  });

  it('asks for the weeks chosen, all by week', async () => {
    freezeToday('2026-06-15T10:00:00');
    const mock = mockApi(routes());
    const { user } = renderOrgPage(<DashboardPage />);
    await chooseWeeks(user);
    await screen.findByText('Busiest week');
    const last = mock.calls.slice(-7);
    expect(last.map((c) => `${c.path} ${c.query.groupBy ?? c.query.category ?? ''}`.trim()).sort()).toEqual([
      '/orgs/felice/budget',
      '/orgs/felice/reports/allocations week',
      '/orgs/felice/reports/dj-slots',
      '/orgs/felice/reports/summary week',
      '/orgs/felice/reports/top headline',
      '/orgs/felice/reports/top hosts',
      '/orgs/felice/reports/variance week',
    ]);
    expect(last.every((c) => c.query.from === '2026-04-W2' && c.query.to === '2026-04-W3')).toBe(true);
  });

  it('shows weekly figures and charts, and nothing that only makes sense by month', async () => {
    mockApi(routes());
    const { user } = renderOrgPage(<DashboardPage />);
    await chooseWeeks(user);
    await screen.findByText('Busiest week');
    const kpi = (label: string) => screen.getByText(label).parentElement!;
    expect(parts(kpi('Busiest week'))).toEqual(['Busiest week', 'Apr 2026 W3', zar0(5000)]);
    expect(parts(kpi('Total spend'))).toEqual(['Total spend', zar0(8000), '2 weeks planned']);
    expect(screen.queryByText('Busiest month')).toBeNull();
    expect(screen.queryByText('Average per active month')).toBeNull();
    expect(screen.getByRole('region', { name: 'Weekly spend by category' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Monthly spend by category' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Weekly totals' })).toBeNull();
    expect(series('bar-chart').map((r) => r.label)).toEqual(['Apr 2026 W2', 'Apr 2026 W3']);
    expect(screen.getByRole('region', { name: 'Resident DJ slots' })).toBeTruthy();
  });

  it('goes back to months with the months the weeks were in', async () => {
    freezeToday('2026-06-15T10:00:00');
    const mock = mockApi({ ...routes(), 'GET /orgs/felice/reports/summary': (c: { query: Record<string, string> }) => (c.query.groupBy === 'week' ? weeksReport() : summaryReport({ ...weeksReport(), groupBy: 'month' })) });
    const { user } = renderOrgPage(<DashboardPage />);
    await chooseWeeks(user);
    await screen.findByText('Busiest week');
    await user.click(screen.getByRole('button', { name: 'By month' }));
    await screen.findByText('Busiest month');
    expect(mock.calls.at(-1)!.query.from).toBe('2026-04');
    expect(screen.getByRole('region', { name: 'Weekly totals' })).toBeTruthy();
  });
});

describe('the master dashboard by week', () => {
  const routes = () => ({
    'GET /master/summary': weeksReport(),
    'GET /master/top': [],
    'GET /master/variance': varianceReport(),
    'GET /master/allocations': allocationReport(),
    'GET /master/budget': budgetReport([budgetModel(), budgetModel('alur', 'Alur', { standard: 2000 }, 2)]),
    'GET /master/dj-slots': slots,
  });

  it('asks for the weeks chosen, all by week, with the slots of every organisation', async () => {
    freezeToday('2026-06-15T10:00:00');
    const mock = mockApi(routes());
    const { user } = renderPage(<MasterDashboardPage />);
    await chooseWeeks(user);
    await screen.findByText('Busiest week');
    const last = mock.calls.slice(-7);
    expect(last.map((c) => `${c.path} ${c.query.groupBy ?? c.query.category ?? ''}`.trim()).sort()).toEqual([
      '/master/allocations week',
      '/master/budget',
      '/master/dj-slots',
      '/master/summary week',
      '/master/top headline',
      '/master/top hosts',
      '/master/variance week',
    ]);
    expect(last.every((c) => c.query.from === '2026-04-W2' && c.query.to === '2026-04-W3')).toBe(true);
  });

  it('shows weekly figures and charts, and the combined slots', async () => {
    mockApi(routes());
    const { user } = renderPage(<MasterDashboardPage />);
    await chooseWeeks(user);
    await screen.findByText('Busiest week');
    expect(parts(screen.getByText('Busiest week').parentElement)).toEqual(['Busiest week', 'Apr 2026 W3', `${zar0(5000)} combined`]);
    expect(screen.queryByText('Average per active month')).toBeNull();
    expect(screen.getByRole('region', { name: 'Weekly spend by organisation' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Weekly spend by category (combined)' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Weekly totals' })).toBeNull();
    const chart = within(screen.getByRole('region', { name: 'Weekly spend by organisation' })).getByTestId('bar-chart');
    expect((JSON.parse(chart.getAttribute('data-chart')!) as { label: string }[]).map((r) => r.label)).toEqual(['Apr 2026 W2', 'Apr 2026 W3']);
    expect(screen.getByRole('region', { name: 'Resident DJ slots (combined)' })).toBeTruthy();
  });
});
