import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BudgetCard } from '../src/budget.tsx';
import { BudgetPage } from '../src/pages/Budget.tsx';
import { MasterBudgetPage } from '../src/pages/MasterBudget.tsx';
import { budgetModel, budgetReport } from './fixtures.ts';
import { cells, deferred, fail, freezeToday, mockApi, parts, renderOrgPage, renderPage, txt, zar, type MockApi } from './helpers.tsx';
import { renderWithRouter } from './budget-helpers.tsx';

// Felice: 9000 headline, 3000 resident, 1500 standard over 3 planned weeks, so an average week of 3000 + 1000 + 500.
const FELICE = () => budgetModel('felice', 'Felice', { headline: 9000, resident: 3000, standard: 1500 }, 3, 0);
const ALUR = (percent = 0) => budgetModel('alur', 'Alur', { standard: 2000 }, 2, percent);

const percentBox = () => screen.getByLabelText('Adjust the budget by (%)') as HTMLInputElement;
const kpis = () => [...document.querySelectorAll('.kpi')].map((k) => parts(k));
const row = (name: string, region = 'Breakdown of the adjusted week') =>
  cells(within(screen.getByRole('region', { name: region })).getByRole('row', { name: new RegExp(`^${name}`) }));

describe('BudgetPage', () => {
  function install(routes: Record<string, unknown> = {}): MockApi {
    return mockApi({ 'GET /orgs/felice/budget': budgetReport([FELICE()]), 'PUT /orgs/felice/budget': (c: { body: { percent: number } }) => ({ percent: c.body.percent }), ...routes });
  }
  const open = () => renderOrgPage(<BudgetPage />, { url: '/o/felice/budget', patterns: ['budget'] });

  it('asks for the last twelve months and shows the overall cost for the week and its breakdown', async () => {
    freezeToday('2026-06-15T10:00:00');
    const mock = install();
    open();
    expect(screen.getByRole('heading', { level: 1, name: /Budget model/ })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    await screen.findByLabelText('Adjust the budget by (%)');
    expect(mock.of('GET', '/orgs/felice/budget')[0]!.query).toEqual({ from: '2025-07', to: '2026-06' });
    expect(percentBox().value).toBe('0');
    expect(kpis()).toEqual([
      ['Overall cost for the week now', zar(4500), 'Average of 3 planned weeks'],
      ['Overall cost for the week adjusted', zar(4500), 'No adjustment'],
      ['Change per week', zar(0)],
    ]);
    const breakdown = screen.getByRole('region', { name: 'Breakdown of the adjusted week' });
    expect(within(breakdown).getAllByRole('row').map((r) => cells(r))).toEqual([
      ['Category', 'Week now', 'Week adjusted', 'Change', 'Share of adjusted'],
      ['Headline Acts', zar(3000), zar(3000), zar(0), '66.7%'],
      ['Resident DJs', zar(1000), zar(1000), zar(0), '22.2%'],
      ['Rider Costs', zar(0), zar(0), zar(0), '0.0%'],
      ['Standard Costs', zar(500), zar(500), zar(0), '11.1%'],
      ['Physical Marketing', zar(0), zar(0), zar(0), '0.0%'],
      ['Social Media', zar(0), zar(0), zar(0), '0.0%'],
      ['Hosts & Promoters', zar(0), zar(0), zar(0), '0.0%'],
      ['Other', zar(0), zar(0), zar(0), '0.0%'],
      ['Overall', zar(4500), zar(4500), zar(0), '100.0%'],
    ]);
    expect(row('Overall', 'The whole period')).toEqual(['Overall', zar(13500), zar(13500), zar(0), '100.0%']);
  });

  it('works out the adjusted figures as a percentage is typed, without asking the server again', async () => {
    const mock = install();
    const { user } = open();
    await screen.findByLabelText('Adjust the budget by (%)');
    await user.clear(percentBox());
    await user.type(percentBox(), '10');
    expect(kpis()[1]).toEqual(['Overall cost for the week adjusted', zar(4950), '+10%']);
    expect(kpis()[2]).toEqual(['Change per week', `+${zar(450)}`]);
    expect(row('Headline Acts')).toEqual(['Headline Acts', zar(3000), zar(3300), `+${zar(300)}`, '66.7%']);
    expect(row('Overall')).toEqual(['Overall', zar(4500), zar(4950), `+${zar(450)}`, '100.0%']);
    expect(mock.of('GET', '/orgs/felice/budget')).toHaveLength(1);
    expect(document.querySelector('.kpi.over')).toBeTruthy();

    await user.clear(percentBox());
    await user.type(percentBox(), '-20');
    expect(kpis()[1]).toEqual(['Overall cost for the week adjusted', zar(3600), '−20%']);
    expect(row('Overall')[3]).toBe(`−${zar(900)}`);
    expect(document.querySelector('.kpi.under')).toBeTruthy();
  });

  it('steps the percentage up and down, keeping it within the allowed range', async () => {
    install();
    const { user } = open();
    await screen.findByLabelText('Adjust the budget by (%)');
    await user.click(screen.getByRole('button', { name: '+5%' }));
    expect(percentBox().value).toBe('5');
    await user.click(screen.getByRole('button', { name: '+10%' }));
    expect(percentBox().value).toBe('15');
    await user.click(screen.getByRole('button', { name: '−10%' }));
    await user.click(screen.getByRole('button', { name: '−5%' }));
    expect(percentBox().value).toBe('0');
    await user.click(screen.getByRole('button', { name: '−10%' }));
    await user.click(screen.getByRole('button', { name: '−10%' }));
    expect(percentBox().value).toBe('-20');
    fireEvent.change(percentBox(), { target: { value: '995' } });
    await user.click(screen.getByRole('button', { name: '+10%' }));
    expect(percentBox().value).toBe('1000');
    fireEvent.change(percentBox(), { target: { value: '-95' } });
    await user.click(screen.getByRole('button', { name: '−10%' }));
    expect(percentBox().value).toBe('-100');
  });

  it('refuses a percentage outside the range, and cannot save it', async () => {
    install();
    const { user } = open();
    await screen.findByLabelText('Adjust the budget by (%)');
    fireEvent.change(percentBox(), { target: { value: '2000' } });
    expect((await screen.findByRole('alert')).textContent).toBe('Enter a percentage between -100 and 1000.');
    expect((screen.getByRole('button', { name: 'Save as the budget' }) as HTMLButtonElement).disabled).toBe(true);
    // The figures stay as they were, and the report link does not carry the bad percentage.
    expect(row('Overall')[2]).toBe(zar(4500));
    expect(screen.getByRole('link', { name: /Download budget report/ }).getAttribute('href')).not.toContain('percent=');
    await user.click(screen.getByRole('button', { name: '+5%' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(percentBox().value).toBe('5');
  });

  it('saves the percentage, shows it as the saved budget, and says where it is used', async () => {
    const mock = install();
    const { user } = open();
    await screen.findByLabelText('Adjust the budget by (%)');
    expect((screen.getByRole('button', { name: 'Save as the budget' }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(percentBox());
    await user.type(percentBox(), '12.5');
    await user.click(screen.getByRole('button', { name: 'Save as the budget' }));
    await screen.findByText(/Saved\. The dashboard and the combined view now use \+12\.5%\./);
    expect(mock.of('PUT', '/orgs/felice/budget')[0]!.body).toEqual({ percent: 12.5 });
    expect(percentBox().value).toBe('12.5');
    expect(txt(screen.getByText(/Saved budget:/))).toContain('+12.5%');
    expect(row('Overall')[2]).toBe(zar(5062.5));
    expect(mock.of('GET', '/orgs/felice/budget')).toHaveLength(1);
    expect((screen.getByRole('button', { name: 'Save as the budget' }) as HTMLButtonElement).disabled).toBe(true);
    // Editing again clears the message.
    await user.click(screen.getByRole('button', { name: '+5%' }));
    expect(screen.queryByText(/Saved\. The dashboard/)).toBeNull();
  });

  it('can go back to the saved percentage', async () => {
    install({ 'GET /orgs/felice/budget': budgetReport([budgetModel('felice', 'Felice', { headline: 9000 }, 3, 10)]) });
    const { user } = open();
    await screen.findByLabelText('Adjust the budget by (%)');
    expect(percentBox().value).toBe('10');
    expect((screen.getByRole('button', { name: 'Reset to saved' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: '+5%' }));
    expect(percentBox().value).toBe('15');
    await user.click(screen.getByRole('button', { name: 'Reset to saved' }));
    expect(percentBox().value).toBe('10');
  });

  it('shows the error and keeps the typed percentage when saving fails', async () => {
    install({ 'PUT /orgs/felice/budget': fail(500, 'Could not save') });
    const { user } = open();
    await screen.findByLabelText('Adjust the budget by (%)');
    await user.click(screen.getByRole('button', { name: '+5%' }));
    await user.click(screen.getByRole('button', { name: 'Save as the budget' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not save');
    expect(percentBox().value).toBe('5');
    expect((screen.getByRole('button', { name: 'Save as the budget' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('downloads the report for the percentage in the box', async () => {
    freezeToday('2026-06-15T10:00:00');
    install();
    const { user } = open();
    await screen.findByLabelText('Adjust the budget by (%)');
    const link = () => screen.getByRole('link', { name: 'Download budget report (Excel)' });
    expect(link().getAttribute('href')).toBe('/api/orgs/felice/budget/export.xlsx?from=2025-07&to=2026-06&percent=0');
    expect(link().hasAttribute('download')).toBe(true);
    await user.click(screen.getByRole('button', { name: '−10%' }));
    expect(link().getAttribute('href')).toBe('/api/orgs/felice/budget/export.xlsx?from=2025-07&to=2026-06&percent=-10');
  });

  it('loads again for a new period, keeping the typed percentage', async () => {
    freezeToday('2026-06-15T10:00:00');
    const mock = install();
    const { user } = open();
    await screen.findByLabelText('Adjust the budget by (%)');
    await user.click(screen.getByRole('button', { name: '+5%' }));
    await user.click(screen.getByRole('button', { name: 'Year to date' }));
    await waitFor(() => expect(mock.of('GET', '/orgs/felice/budget')).toHaveLength(2));
    expect(mock.of('GET', '/orgs/felice/budget')[1]!.query).toEqual({ from: '2026-01', to: '2026-06' });
    expect(percentBox().value).toBe('5');
  });

  it('says so when nothing is planned in the period, and offers no figures', async () => {
    install({ 'GET /orgs/felice/budget': budgetReport([budgetModel('felice', 'Felice', {}, 0, 0)]) });
    open();
    await screen.findByRole('region', { name: 'No planned weeks' });
    expect(screen.queryByRole('region', { name: 'Breakdown of the adjusted week' })).toBeNull();
    expect(screen.getByRole('link', { name: /Download budget report/ })).toBeTruthy();
  });

  it('says "1 planned week" for one week', async () => {
    install({ 'GET /orgs/felice/budget': budgetReport([budgetModel('felice', 'Felice', { headline: 900 }, 1, 0)]) });
    open();
    await screen.findByText('Average of 1 planned week');
  });

  it('shows the error from the server', async () => {
    install({ 'GET /orgs/felice/budget': fail(500, 'Budget failed') });
    open();
    expect((await screen.findByRole('alert')).textContent).toBe('Budget failed');
  });

  it('waits for the figures before showing the form', async () => {
    const pending = deferred<unknown>();
    install({ 'GET /orgs/felice/budget': () => pending.promise.then((r) => r) });
    open();
    expect(screen.queryByLabelText('Adjust the budget by (%)')).toBeNull();
    pending.resolve(budgetReport([FELICE()]));
    await screen.findByLabelText('Adjust the budget by (%)');
  });
});

describe('MasterBudgetPage', () => {
  const COMBINED = () => budgetReport([budgetModel('felice', 'Felice', { headline: 9000, resident: 3000, standard: 1500 }, 3, 10), ALUR(0)]);
  function install(routes: Record<string, unknown> = {}): MockApi {
    return mockApi({ 'GET /master/budget': COMBINED(), ...routes });
  }

  it('adds each company with its own saved percentage, and breaks the combined week down', async () => {
    freezeToday('2026-06-15T10:00:00');
    const mock = install();
    renderPage(<MasterBudgetPage />, { url: '/master/budget' });
    expect(screen.getByRole('heading', { level: 1, name: /Budget model/ })).toBeTruthy();
    expect(screen.getAllByRole('img', { name: /logo$/ })).toHaveLength(2);
    await screen.findByRole('region', { name: 'By company' });
    expect(mock.of('GET', '/master/budget')[0]!.query).toEqual({ from: '2025-07', to: '2026-06' });
    // Felice: 4500 a week, +10% = 4950. Alur: 1000 a week. Together 5500, adjusted 5950.
    expect(kpis()).toEqual([
      ['Overall cost for the combined week now', zar(5500), 'Average of 3 planned weeks'],
      ['Overall cost for the combined week adjusted', zar(5950), '+8.18%'],
      ['Change per week', `+${zar(450)}`],
    ]);
    const byCompany = screen.getByRole('region', { name: 'By company' });
    expect(within(byCompany).getAllByRole('row').map((r) => cells(r))).toEqual([
      ['Organisation', 'Budget adjustment', 'Week now', 'Week adjusted', 'Change'],
      ['Felice', '+10%', zar(4500), zar(4950), `+${zar(450)}`],
      ['Alur', 'No adjustment', zar(1000), zar(1000), zar(0)],
    ]);
    expect(row('Standard Costs', 'Breakdown of the adjusted combined week')).toEqual(['Standard Costs', zar(1500), zar(1550), `+${zar(50)}`, '26.1%']);
    expect(screen.getByRole('link', { name: 'Felice' }).getAttribute('href')).toBe('/o/felice/budget');
    expect(screen.getByRole('link', { name: 'Alur' }).getAttribute('href')).toBe('/o/alur/budget');
  });

  it('tries one percentage for every company without asking the server or saving it', async () => {
    const mock = install();
    const { user } = renderPage(<MasterBudgetPage />, { url: '/master/budget' });
    await screen.findByRole('region', { name: 'By company' });
    await user.type(screen.getByLabelText('Try one percentage for every company (%)'), '-50');
    const byCompany = screen.getByRole('region', { name: 'By company' });
    expect(within(byCompany).getAllByRole('row').slice(1).map((r) => cells(r))).toEqual([
      ['Felice', '−50%', zar(4500), zar(2250), `−${zar(2250)}`],
      ['Alur', '−50%', zar(1000), zar(500), `−${zar(500)}`],
    ]);
    expect(mock.of('GET', '/master/budget')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Download budget report (Excel)' }).getAttribute('href')).toContain('percent=-50');
    await user.click(screen.getByRole('button', { name: "Use each company's own" }));
    expect(cells(within(byCompany).getAllByRole('row')[1]!)[1]).toBe('+10%');
    expect(screen.getByRole('link', { name: 'Download budget report (Excel)' }).getAttribute('href')).not.toContain('percent');
  });

  it('refuses a percentage outside the range and keeps showing the saved ones', async () => {
    install();
    const { user } = renderPage(<MasterBudgetPage />, { url: '/master/budget' });
    await screen.findByRole('region', { name: 'By company' });
    await user.type(screen.getByLabelText('Try one percentage for every company (%)'), '5000');
    expect((await screen.findByRole('alert')).textContent).toBe('Enter a percentage between -100 and 1000.');
    expect(cells(within(screen.getByRole('region', { name: 'By company' })).getAllByRole('row')[1]!)[1]).toBe('+10%');
    expect(screen.getByRole('link', { name: 'Download budget report (Excel)' }).getAttribute('href')).not.toContain('percent');
  });

  it('says so when nothing is planned in any company', async () => {
    install({ 'GET /master/budget': budgetReport([budgetModel('felice', 'Felice', {}, 0, 0), budgetModel('alur', 'Alur', {}, 0, 0)]) });
    renderPage(<MasterBudgetPage />, { url: '/master/budget' });
    await screen.findByRole('region', { name: 'No planned weeks' });
    expect(screen.queryByRole('region', { name: 'By company' })).toBeNull();
  });

  it('shows the error from the server, and loading', async () => {
    install({ 'GET /master/budget': fail(500, 'Combined budget failed') });
    renderPage(<MasterBudgetPage />, { url: '/master/budget' });
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    expect((await screen.findByRole('alert')).textContent).toBe('Combined budget failed');
  });

  it('loads again when the period changes', async () => {
    freezeToday('2026-06-15T10:00:00');
    const mock = install();
    const { user } = renderPage(<MasterBudgetPage />, { url: '/master/budget' });
    await screen.findByRole('region', { name: 'By company' });
    await user.click(screen.getByRole('button', { name: 'Year to date' }));
    await waitFor(() => expect(mock.of('GET', '/master/budget')).toHaveLength(2));
  });
});

describe('BudgetCard', () => {
  it('shows a single organisation without a by-company table', () => {
    renderWithRouter(<BudgetCard report={budgetReport([FELICE()])} to="/o/felice/budget" />);
    const card = screen.getByRole('region', { name: 'Budget model' });
    expect(within(card).getByRole('link', { name: 'Open budget model' }).getAttribute('href')).toBe('/o/felice/budget');
    expect(within(card).queryByRole('columnheader', { name: 'Organisation' })).toBeNull();
  });

  it('says there is no average week when nothing is planned', () => {
    renderWithRouter(<BudgetCard report={budgetReport([budgetModel('felice', 'Felice', {}, 0, 0)])} to="/x" title="Budget model (combined)" />);
    expect(screen.getByRole('region', { name: 'Budget model (combined)' })).toBeTruthy();
    expect(screen.getByText(/no average week to adjust/)).toBeTruthy();
  });

  it('shows no share when the adjusted week costs nothing', () => {
    renderWithRouter(<BudgetCard report={budgetReport([budgetModel('felice', 'Felice', { headline: 900 }, 1, -100)])} to="/x" />);
    expect(row('Overall', 'Budget model')).toEqual(['Overall', zar(900), zar(0), `−${zar(900)}`, '–']);
    expect(row('Headline Acts', 'Budget model')[4]).toBe('–');
  });
});
