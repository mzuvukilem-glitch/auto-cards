// A user who was given view-only access can look at everything in their organisation but is not offered a way to change it.
// (The server refuses every change anyway; these tests are about not showing screens that can only fail.)
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Organisation } from '../../shared/types.ts';
import { BudgetPage } from '../src/pages/Budget.tsx';
import { DataPage } from '../src/pages/Data.tsx';
import { PlannerPage } from '../src/pages/Planner.tsx';
import { RecurringPage } from '../src/pages/Recurring.tsx';
import { RiderPricesPage } from '../src/pages/RiderPrices.tsx';
import { budgetModel, budgetReport, line, lineItem, weekDetail, weekSummary } from './fixtures.ts';
import { alur, felice, mockApi, renderOrgPage } from './helpers.tsx';

const viewOnly: Organisation = { ...felice, permission: 'view' };
const full: Organisation = { ...felice, permission: 'full' };
const as = (org: Organisation) => ({ orgs: [org, alur] });

const WEEK = weekDetail({
  id: 5,
  year: 2026,
  month: 5,
  weekNo: 1,
  allocations: { resident: 5000, hosts: null },
  items: [
    line({ id: 10, weekId: 5, category: 'headline', name: 'DJ Max', amount: 5000, riderCost: 800 }),
    line({ id: 11, weekId: 5, category: 'standard', name: 'MC', amount: 1000 }),
    line({ id: 12, weekId: 5, category: 'resident', name: 'DJ Neo', amount: 650, isDj: true }),
    line({ id: 13, weekId: 5, category: 'resident', name: 'Old lump', amount: 9000 }),
    line({ id: 14, weekId: 5, category: 'hosts', name: 'Host Hannah', amount: 800, riderCost: 200 }),
  ],
});
const schedule = { weekId: 5, label: 'x', batchSize: 5, batches: [], count: 0, total: 0 };
const plannerRoutes = () =>
  mockApi({
    'GET /orgs/felice/weeks': [weekSummary({ id: 5, year: 2026, month: 5, weekNo: 1, total: 4000 })],
    'GET /orgs/felice/weeks/5': WEEK,
    'GET /orgs/felice/rider-prices': [],
    'GET /orgs/felice/weeks/5/payment-schedule': schedule,
    'GET /orgs/felice/weeks/5/host-payment-schedule': schedule,
  });
const openPlanner = (org: Organisation) => renderOrgPage(<PlannerPage />, { url: '/o/felice/planner/5', patterns: ['planner', 'planner/:weekId'], ...as(org) });

describe('the organisation page for a view-only user', () => {
  it('says so at the top of every page of the organisation', async () => {
    plannerRoutes();
    openPlanner(viewOnly);
    expect((await screen.findByText(/view-only access to Felice/)).textContent).toMatch(/You can look at everything, but not change it/);
  });

  it('says nothing for someone with full access, or when no permission is given', async () => {
    plannerRoutes();
    openPlanner(full);
    await screen.findByRole('heading', { name: 'May 2026 W1' });
    expect(screen.queryByText(/view-only/)).toBeNull();
  });
});

describe('the weekly planner', () => {
  it('full access has the add-week form, delete, notes, line editing, importing and lump sums', async () => {
    plannerRoutes();
    openPlanner(full);
    await screen.findByRole('heading', { name: 'May 2026 W1' });
    expect(screen.getByRole('button', { name: 'Add week' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete week' })).toBeTruthy();
    expect((screen.getByLabelText('Week notes') as HTMLTextAreaElement).readOnly).toBe(false);
    expect(screen.getByRole('button', { name: 'Remove MC' })).toBeTruthy();
    expect(screen.getByRole('form', { name: /Add a line to Standard Costs/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rider calculator for DJ Max' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Import resident DJs from a file' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Import hosts & promoters from a file' })).toBeTruthy();
    expect((screen.getByLabelText(/Lump sum for Resident DJs/) as HTMLInputElement).readOnly).toBe(false);
    expect(screen.getByRole('button', { name: 'Remove Old lump' })).toBeTruthy();
  });

  it('view-only shows every figure but no way to add, change, remove or import', async () => {
    plannerRoutes();
    openPlanner(viewOnly);
    await screen.findByRole('heading', { name: 'May 2026 W1' });
    for (const name of ['Add week', 'Delete week']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('heading', { name: /Add a week to/ })).toBeNull();
    expect((screen.getByLabelText('Week notes') as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    expect(screen.queryByRole('form', { name: /^Add a line to/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Rider calculator for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy rider of/ })).toBeNull();
    expect(screen.queryByRole('region', { name: /Import resident DJs/ })).toBeNull();
    expect(screen.queryByRole('region', { name: /Import hosts/ })).toBeNull();
    // the figures are there, in read-only boxes
    for (const box of [screen.getByLabelText('Name', { selector: '[value="MC"]' }), screen.getByLabelText('Rate for DJ Max'), screen.getByLabelText('Rider cost for DJ Max'), screen.getByLabelText('Slots for DJ Neo'), screen.getByLabelText('Notes for MC'), screen.getByLabelText(/Lump sum for Resident DJs/)]) {
      expect((box as HTMLInputElement).readOnly).toBe(true);
    }
    expect((screen.getByLabelText('Amount for MC') as HTMLInputElement).value).toBe('1000');
    expect(screen.getByRole('region', { name: 'Lump-sum Resident DJs line' }).textContent).not.toMatch(/Remove them/);
    expect(within(screen.getByRole('region', { name: 'Lump-sum Resident DJs line' })).queryByRole('button')).toBeNull();
  });

  it('view-only on the list of weeks has no add-week form and a shorter hint', async () => {
    plannerRoutes();
    renderOrgPage(<PlannerPage />, { url: '/o/felice/planner', patterns: ['planner', 'planner/:weekId'], ...as(viewOnly) });
    await screen.findByRole('link', { name: /Week 1/ });
    expect(screen.queryByRole('button', { name: 'Add week' })).toBeNull();
    expect(screen.getByText('Choose a week on the left.')).toBeTruthy();
  });
});

describe('recurring costs', () => {
  const items = [
    lineItem({ id: 1, category: 'standard', name: 'MC', amount: 1000 }),
    lineItem({ id: 3, category: 'hosts', name: 'Host Hannah', amount: 800, riderCost: 200 }),
    lineItem({ id: 4, category: 'resident', name: 'DJ Neo', amount: 650, isDj: true }),
  ];
  it('view-only can read the list but not change it or import hosts or DJs', async () => {
    mockApi({ 'GET /orgs/felice/recurring': items });
    renderOrgPage(<RecurringPage />, as(viewOnly));
    await screen.findByRole('region', { name: 'Standard Costs' });
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    expect(screen.queryByRole('form', { name: /^Add a line to/ })).toBeNull();
    expect(screen.queryByRole('region', { name: /Import/ })).toBeNull();
    expect((screen.getByLabelText('Amount for MC') as HTMLInputElement).readOnly).toBe(true);
  });
  it('full access keeps them', async () => {
    mockApi({ 'GET /orgs/felice/recurring': items });
    renderOrgPage(<RecurringPage />, as(full));
    await screen.findByRole('region', { name: 'Standard Costs' });
    expect(screen.getByRole('button', { name: 'Remove MC' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Import hosts & promoters from a file' })).toBeTruthy();
  });
});

describe('rider prices', () => {
  const prices = [{ id: 1, name: 'Water', cost: 12.5 }];
  it('view-only shows the list with no add, import or remove', async () => {
    mockApi({ 'GET /orgs/felice/rider-prices': prices });
    renderOrgPage(<RiderPricesPage />, as(viewOnly));
    await screen.findByRole('region', { name: 'Price list (1 item)' });
    expect((screen.getByLabelText('Item') as HTMLInputElement).readOnly).toBe(true);
    expect((screen.getByLabelText('Cost of Water') as HTMLInputElement).readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    expect(screen.queryByRole('form', { name: 'Add an item to the price list' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Import price list' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull();
  });
  it('an empty list does not tell a view-only user to add items', async () => {
    mockApi({ 'GET /orgs/felice/rider-prices': [] });
    renderOrgPage(<RiderPricesPage />, as(viewOnly));
    expect((await screen.findByText('The list is empty.')).textContent).toBe('The list is empty.');
  });
  it('full access has the add form and the import', async () => {
    mockApi({ 'GET /orgs/felice/rider-prices': prices });
    renderOrgPage(<RiderPricesPage />, as(full));
    await screen.findByRole('region', { name: 'Price list (1 item)' });
    expect(screen.getByRole('form', { name: 'Add an item to the price list' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Import price list' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Water' })).toBeTruthy();
  });
});

describe('the budget model', () => {
  const model = () => budgetReport([budgetModel('felice', 'Felice', { headline: 9000 }, 3, 0)]);
  it('view-only can try percentages and download, but not save one', async () => {
    mockApi({ 'GET /orgs/felice/budget': model() });
    renderOrgPage(<BudgetPage />, { url: '/o/felice/budget', patterns: ['budget'], ...as(viewOnly) });
    await screen.findByLabelText('Adjust the budget by (%)');
    expect(screen.queryByRole('button', { name: 'Save as the budget' })).toBeNull();
    expect(screen.getByRole('button', { name: '+5%' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Download budget report/ })).toBeTruthy();
  });
  it('full access can save', async () => {
    mockApi({ 'GET /orgs/felice/budget': model() });
    renderOrgPage(<BudgetPage />, { url: '/o/felice/budget', patterns: ['budget'], ...as(full) });
    await screen.findByLabelText('Adjust the budget by (%)');
    expect(screen.getByRole('button', { name: 'Save as the budget' })).toBeTruthy();
  });
});

describe('import and export', () => {
  const routes = () =>
    mockApi({
      'GET /orgs/felice/actuals': [{ id: 1, orgId: 1, year: 2026, month: 5, weekNo: 1, label: 'Tab', total: 100, paid: 50, adjusted: false }],
      'GET /orgs/felice/weeks': [],
    });
  it('view-only has the export and the list of imported actuals, without the imports or the remove buttons', async () => {
    routes();
    renderOrgPage(<DataPage />, as(viewOnly));
    await screen.findByRole('region', { name: 'Imported actuals' });
    expect(screen.queryByRole('region', { name: 'Import from Excel' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Import actual expenditure' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Export to Excel' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remove actuals/ })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Remove' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Imported actuals' }).querySelectorAll('tbody tr')).toHaveLength(1);
  });
  it('full access has them all', async () => {
    routes();
    renderOrgPage(<DataPage />, as(full));
    await screen.findByRole('region', { name: 'Imported actuals' });
    expect(screen.getByRole('region', { name: 'Import from Excel' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Import actual expenditure' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Remove actuals for/ })).toBeTruthy();
  });
});
