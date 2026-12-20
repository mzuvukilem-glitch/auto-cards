import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DjSlotsCard } from '../src/djslots.tsx';
import { djSlotsReport, djSlotsRow } from './fixtures.ts';
import { alur, cells, felice, parts } from './helpers.tsx';

const card = (name = 'Resident DJ slots') => screen.getByRole('region', { name });

describe('DjSlotsCard', () => {
  it('lists each DJ with the slots they played and the weeks they were booked, most slots first', () => {
    render(<DjSlotsCard report={djSlotsReport([djSlotsRow('DJ Ann', 7, 4), djSlotsRow('DJ Bob', 2, 2)])} />);
    expect(parts(within(card()).getByText('Slots played').parentElement)).toEqual(['Slots played', '9', '2 DJs · 6 bookings']);
    expect(within(card()).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['DJ', 'Slots', 'Weeks booked']);
    expect(cells(within(card()).getByRole('row', { name: /DJ Ann/ }))).toEqual(['DJ Ann', '7', '4']);
    expect(cells(within(card()).getByRole('row', { name: /DJ Bob/ }))).toEqual(['DJ Bob', '2', '2']);
    expect(cells(within(card()).getByRole('row', { name: /All DJs/ }))).toEqual(['All DJs', '9', '6']);
  });

  it('says so when no DJ is booked in the period', () => {
    render(<DjSlotsCard report={djSlotsReport([])} />);
    expect(within(card()).getByText('No resident DJs are booked in this period.')).toBeTruthy();
    expect(within(card()).queryByRole('table')).toBeNull();
  });

  it('writes one DJ and one booking in the singular', () => {
    render(<DjSlotsCard report={djSlotsReport([djSlotsRow('DJ Ann', 1, 1)])} />);
    expect(parts(within(card()).getByText('Slots played').parentElement)).toEqual(['Slots played', '1', '1 DJ · 1 booking']);
  });

  it('shows the ten with most slots, and the rest on request', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => djSlotsRow(`DJ ${String(i + 1).padStart(2, '0')}`, 20 - i, 1));
    render(<DjSlotsCard report={djSlotsReport(rows)} />);
    expect(within(card()).queryByRole('row', { name: /DJ 11/ })).toBeNull();
    expect(within(card()).getByRole('row', { name: /DJ 10/ })).toBeTruthy();
    const more = within(card()).getByRole('button', { name: 'Show all 12 DJs' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(more);
    expect(within(card()).getByRole('row', { name: /DJ 12/ })).toBeTruthy();
    const less = within(card()).getByRole('button', { name: 'Show the top 10' });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(less);
    expect(within(card()).queryByRole('row', { name: /DJ 12/ })).toBeNull();
  });

  it('does not offer "show all" for ten DJs or fewer', () => {
    render(<DjSlotsCard report={djSlotsReport(Array.from({ length: 10 }, (_, i) => djSlotsRow(`DJ ${i}`, 1, 1)))} />);
    expect(within(card()).queryByRole('button')).toBeNull();
  });

  it('combined: a column for every organisation, and the split of each DJ', () => {
    const report = djSlotsReport([
      djSlotsRow('DJ Ann', 5, 3, { felice: { slots: 3, weeks: 2 }, alur: { slots: 2, weeks: 1 } }),
      djSlotsRow('DJ Bob', 4, 1, { felice: { slots: 0, weeks: 0 }, alur: { slots: 4, weeks: 1 } }),
    ]);
    render(<DjSlotsCard report={report} orgs={[felice, alur]} title="Resident DJ slots (combined)" />);
    const c = card('Resident DJ slots (combined)');
    expect(within(c).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['DJ', 'Slots', 'Felice', 'Alur', 'Weeks booked']);
    expect(cells(within(c).getByRole('row', { name: /DJ Ann/ }))).toEqual(['DJ Ann', '5', '3', '2', '3']);
    expect(cells(within(c).getByRole('row', { name: /DJ Bob/ }))).toEqual(['DJ Bob', '4', '0', '4', '1']);
    expect(cells(within(c).getByRole('row', { name: /All DJs/ }))).toEqual(['All DJs', '9', '3', '6', '4']);
  });

  it('shows zero for an organisation the report knows nothing about', () => {
    const report = djSlotsReport([djSlotsRow('DJ Ann', 2, 1, { felice: { slots: 2, weeks: 1 } })]);
    render(<DjSlotsCard report={report} orgs={[felice, alur]} />);
    expect(cells(within(card()).getByRole('row', { name: /DJ Ann/ }))).toEqual(['DJ Ann', '2', '2', '0', '1']);
    expect(cells(within(card()).getByRole('row', { name: /All DJs/ }))).toEqual(['All DJs', '2', '2', '0', '1']);
  });
});
