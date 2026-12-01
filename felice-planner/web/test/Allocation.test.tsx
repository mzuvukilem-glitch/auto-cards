import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AllocationBar, AllocationCard, AllocationReportCard, LumpSums, remainingText } from '../src/allocation.tsx';
import { allocationPair, allocationReport, allocationRow } from './fixtures.ts';
import { cells, deferred, fail, felice, alur, mockApi, renderPage, txt, zar } from './helpers.tsx';
import { renderWithRouter } from './budget-helpers.tsx';
import { render } from '@testing-library/react';

describe('remainingText', () => {
  it('says how much is under or over the lump sum, or that it is on it', () => {
    const plain = (t: string) => t.replace(/\s/g, ' ');
    expect(plain(remainingText(500))).toBe(`${zar(500)} under`);
    expect(plain(remainingText(-200.5))).toBe(`${zar(200.5)} over`);
    expect(remainingText(0)).toBe('on the lump sum');
  });
});

describe('AllocationBar', () => {
  const bar = (over: Partial<Parameters<typeof AllocationBar>[0]> = {}) => {
    const onSave = vi.fn(async (_v: number | null) => undefined);
    const view = render(<AllocationBar label="Resident DJs" allocated={null} spent={0} onSave={onSave} {...over} />);
    const group = () => screen.getByRole('group', { name: 'Resident DJs lump sum' });
    const input = () => screen.getByLabelText('Lump sum for Resident DJs (R)') as HTMLInputElement;
    return { onSave, group, input, user: userEvent.setup(), ...view };
  };

  it('with no lump sum, invites you to set one and shows the rates so far', () => {
    const { group, input } = bar({ spent: 4500 });
    expect(input().value).toBe('');
    expect(input().placeholder).toBe('None set');
    expect(txt(group())).toContain(`Rates so far: ${zar(4500)}. Set a lump sum to see how close the Resident DJs rates are to it.`);
    expect(group().querySelector('.alloc-meter')).toBeNull();
  });

  it('under the lump sum: shows the lump sum, the rates booked and what is left', () => {
    const { group, input } = bar({ allocated: 5000, spent: 4500 });
    expect(input().value).toBe('5000');
    const text = txt(group());
    expect(text).toContain(`Lump sum ${zar(5000)}`);
    expect(text).toContain(`Rates booked ${zar(4500)}`);
    expect(text).toContain(`Remaining ${zar(500)} under`);
    expect(group().querySelector('.alloc-under')).toBeTruthy();
    expect((group().querySelector('.alloc-meter span') as HTMLElement).style.width).toBe('90%');
  });

  it('over the lump sum: says so in words and fills the bar', () => {
    const { group } = bar({ allocated: 5000, spent: 5200 });
    expect(txt(group())).toContain(`Remaining ${zar(200)} over`);
    expect(group().querySelector('.alloc-over')).toBeTruthy();
    expect((group().querySelector('.alloc-meter span') as HTMLElement).style.width).toBe('100%');
  });

  it('exactly on the lump sum', () => {
    const { group } = bar({ allocated: 5000, spent: 5000 });
    expect(txt(group())).toContain('Remaining on the lump sum');
    expect(group().querySelector('.alloc-under, .alloc-over')).toBeNull();
  });

  it('a lump sum of nothing is over as soon as anything is booked', () => {
    const empty = bar({ allocated: 0, spent: 0 });
    expect((empty.group().querySelector('.alloc-meter span') as HTMLElement).style.width).toBe('0%');
    empty.unmount();
    const over = bar({ allocated: 0, spent: 100 });
    expect((over.group().querySelector('.alloc-meter span') as HTMLElement).style.width).toBe('100%');
  });

  it('saves a changed lump sum when the box is left, and clears it when emptied', async () => {
    const { input, onSave, user } = bar({ allocated: 5000, spent: 100 });
    await user.clear(input());
    await user.type(input(), '6000.5');
    await user.tab();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(6000.5));
    await user.clear(input());
    await user.tab();
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(null));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it('saves on Enter, and does nothing when the value has not changed', async () => {
    const { input, onSave, user } = bar({ allocated: 5000, spent: 0 });
    await user.click(input());
    await user.tab();
    expect(onSave).not.toHaveBeenCalled();
    await user.clear(input());
    await user.type(input(), '700{Enter}');
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(700));
    fireEvent.keyDown(input(), { key: 'a' });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('leaving an empty box empty does nothing', async () => {
    const { input, onSave, user } = bar();
    await user.click(input());
    await user.tab();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('refuses a lump sum below nothing or too large, without saving', async () => {
    const { input, onSave, user, group } = bar({ allocated: 5000 });
    await user.clear(input());
    await user.type(input(), '-5');
    await user.tab();
    expect(within(group()).getByRole('alert').textContent).toBe('Enter a lump sum of 0 or more');
    fireEvent.change(input(), { target: { value: '2000000000' } });
    await user.tab();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(input(), { target: { value: '5000' } });
    fireEvent.blur(input());
    await waitFor(() => expect(within(group()).queryByRole('alert')).toBeNull());
  });

  it('shows why a save failed', async () => {
    const onSave = vi.fn(async () => Promise.reject(new Error('Week not found')));
    const { input, user, group } = bar({ allocated: 100, onSave });
    await user.clear(input());
    await user.type(input(), '200');
    await user.tab();
    expect((await within(group()).findByRole('alert')).textContent).toBe('Week not found');
  });

  it('follows the saved value when it changes from outside', () => {
    const { input, rerender } = bar({ allocated: 100 });
    rerender(<AllocationBar label="Resident DJs" allocated={250} spent={0} onSave={vi.fn()} />);
    expect(input().value).toBe('250');
    rerender(<AllocationBar label="Resident DJs" allocated={null} spent={0} onSave={vi.fn()} />);
    expect(input().value).toBe('');
  });
});

const report = () =>
  allocationReport({
    rows: [
      allocationRow({
        key: '2026-05',
        label: 'May 2026',
        ...allocationPair({ allocated: 7000, spent: 7000, weeks: 2, weeksOver: 1 }, { allocated: 1000, spent: 1200, weeks: 1, weeksOver: 1 }),
        byOrg: {},
      }),
      allocationRow({ key: '2026-06', label: 'Jun 2026' }),
    ],
    totals: {
      ...allocationPair({ allocated: 8000, spent: 7400, weeks: 3, weeksOver: 1 }, { allocated: 1000, spent: 1200, weeks: 1, weeksOver: 1 }),
      byOrg: {
        felice: allocationPair({ allocated: 7000, spent: 7000, weeks: 2, weeksOver: 1 }, { allocated: 1000, spent: 1200, weeks: 1, weeksOver: 1 }),
        alur: allocationPair({ allocated: 1000, spent: 400, weeks: 1 }),
      },
    },
  });

describe('AllocationCard', () => {
  it('shows what was set aside, what the rates came to and what is left, for each lump sum', () => {
    renderWithRouter(<AllocationCard report={report()} to="/o/felice/reports" />);
    const card = screen.getByRole('region', { name: 'Lump sums' });
    expect(within(card).getByRole('link', { name: 'See in reports' }).getAttribute('href')).toBe('/o/felice/reports');
    const resident = within(card).getByRole('region', { name: 'Resident DJs' });
    expect(txt(resident)).toContain(`Lump sums${zar(8000)}`);
    expect(txt(resident)).toContain(`Rates booked${zar(7400)}`);
    expect(txt(resident)).toContain(`Remaining${zar(600)} under`);
    expect(txt(resident)).toContain('3 weeks with a lump sum, 1 over it.');
    const hosts = within(card).getByRole('region', { name: 'Hosts & Promoters' });
    expect(txt(hosts)).toContain(`Remaining${zar(200)} over`);
    expect(txt(hosts)).toContain('1 week with a lump sum, 1 over it.');
    expect(within(card).queryByRole('columnheader', { name: 'Organisation' })).toBeNull();
  });

  it('with several organisations also shows each one', () => {
    renderWithRouter(<AllocationCard report={report()} orgs={[felice, alur]} to="/master/reports" title="Lump sums (combined)" />);
    const card = screen.getByRole('region', { name: 'Lump sums (combined)' });
    const rows = within(card).getAllByRole('row').map((r) => cells(r));
    expect(rows.at(-2)).toEqual(['Felice', zar(7000), zar(7000), 'on the lump sum', zar(1000), zar(1200), `${zar(200)} over`]);
    expect(rows.at(-1)).toEqual(['Alur', zar(1000), zar(400), `${zar(600)} under`, '–', '–', '–']);
  });

  it('says so when no lump sum is set in the period', () => {
    renderWithRouter(<AllocationCard report={allocationReport()} to="/x" />);
    expect(screen.getByText(/No lump sums are set in this period/)).toBeTruthy();
  });
});

describe('AllocationReportCard', () => {
  it('lists each period that has a lump sum, with totals, and leaves out the ones that do not', () => {
    render(<AllocationReportCard report={report()} groupBy="month" orgs={[]} />);
    const rows = screen.getAllByRole('row').map((r) => cells(r));
    expect(rows.find((r) => r[0] === 'May 2026')).toEqual(['May 2026', zar(7000), zar(7000), 'on the lump sum', zar(1000), zar(1200), `${zar(200)} over`]);
    expect(rows.find((r) => r[0] === 'Jun 2026')).toBeUndefined();
    expect(rows.find((r) => r[0] === 'Total')).toEqual(['Total', zar(8000), zar(7400), `${zar(600)} under`, zar(1000), zar(1200), `${zar(200)} over`]);
    expect(screen.getByRole('columnheader', { name: 'Month' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'By organisation' })).toBeNull();
  });

  it('by week, and with organisations, adds the by-organisation table', () => {
    render(<AllocationReportCard report={report()} groupBy="week" orgs={[felice, alur]} />);
    expect(screen.getByRole('columnheader', { name: 'Week' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'By organisation' })).toBeTruthy();
    expect(screen.getAllByRole('row').some((r) => cells(r)[0] === 'Alur')).toBe(true);
  });

  it('says so when no period has a lump sum', () => {
    render(<AllocationReportCard report={allocationReport({ rows: [allocationRow({ key: 'a', label: 'A' })] })} groupBy="month" orgs={[felice, alur]} />);
    expect(screen.getByText('No lump sums are set in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'By organisation' })).toBeNull();
  });
});

describe('LumpSums', () => {
  it('loads the report for the period and grouping', async () => {
    const load = vi.fn(async (_f: string, _t: string, _g: string) => report());
    renderPage(<LumpSums from="2026-05" to="2026-06" groupBy="week" load={load} />);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    await screen.findByRole('region', { name: 'Lump sums: Resident DJs and Hosts & Promoters' });
    expect(load).toHaveBeenCalledWith('2026-05', '2026-06', 'week');
  });

  it('shows its own error', async () => {
    mockApi({ 'GET /x': fail(500, 'Nope') });
    renderPage(<LumpSums from="a" to="b" groupBy="month" load={async () => Promise.reject(new Error('Lump sums failed'))} />);
    expect((await screen.findByRole('alert')).textContent).toBe('Lump sums failed');
  });

  it('waits for the figures', async () => {
    const pending = deferred<ReturnType<typeof report>>();
    renderPage(<LumpSums from="a" to="b" groupBy="month" load={() => pending.promise} orgs={[felice, alur]} />);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    pending.resolve(report());
    await screen.findByRole('heading', { name: 'By organisation' });
  });
});
