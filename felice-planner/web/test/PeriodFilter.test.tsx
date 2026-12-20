import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PeriodFilter } from '../src/components.tsx';
import { isWeekly, periodArgs, toMonthly, toWeekly, type Period } from '../src/lib.ts';

describe('periods that can be weeks', () => {
  const months: Period = { from: '2026-01', to: '2026-03' };
  const weeks: Period = { from: '2026-01', fromWeek: 2, to: '2026-03', toWeek: 4 };

  it('a period is weekly only when both ends name a week', () => {
    expect(isWeekly(months)).toBe(false);
    expect(isWeekly({ ...months, fromWeek: 2 })).toBe(false);
    expect(isWeekly({ ...months, toWeek: 2 })).toBe(false);
    expect(isWeekly(weeks)).toBe(true);
  });

  it('is sent to the reports as months, or as weeks ("YYYY-MM-W2")', () => {
    expect(periodArgs(months)).toEqual({ from: '2026-01', to: '2026-03' });
    expect(periodArgs(weeks)).toEqual({ from: '2026-01-W2', to: '2026-03-W4' });
  });

  it('switching to weeks starts with every week of the last month, and switching back keeps the months', () => {
    expect(toWeekly(months)).toEqual({ from: '2026-03', to: '2026-03', fromWeek: 1, toWeek: 5 });
    expect(toMonthly(weeks)).toEqual({ from: '2026-01', to: '2026-03' });
    expect(isWeekly(toMonthly(weeks))).toBe(false);
  });
});

describe('PeriodFilter', () => {
  function Harness({ initial, spy }: { initial: Period; spy?: (p: Period) => void }) {
    const [period, setPeriod] = useState(initial);
    return (
      <PeriodFilter
        value={period}
        onChange={(p) => {
          spy?.(p);
          setPeriod(p);
        }}
      />
    );
  }
  const show = () => screen.getByRole('group', { name: 'Show' });
  const weeksBox = () => screen.getByRole('group', { name: 'Weeks' });
  const select = (name: string) => within(weeksBox()).getByRole('combobox', { name }) as HTMLSelectElement;
  const field = (name: string) => within(weeksBox()).getByLabelText(name) as HTMLInputElement;

  it('shows the month picker by month, with By month chosen', () => {
    render(<Harness initial={{ from: '2026-01', to: '2026-03' }} />);
    expect(within(show()).getByRole('button', { name: 'By month' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(show()).getByRole('button', { name: 'By week' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('group', { name: 'Quick periods' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Weeks' })).toBeNull();
  });

  it('By week shows every week of the last month, with a month and a week for each end', async () => {
    const spy = vi.fn();
    render(<Harness initial={{ from: '2026-01', to: '2026-03' }} spy={spy} />);
    await userEvent.click(within(show()).getByRole('button', { name: 'By week' }));
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-03', to: '2026-03', fromWeek: 1, toWeek: 5 });
    expect(within(show()).getByRole('button', { name: 'By week' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('group', { name: 'Quick periods' })).toBeNull();
    expect([field('From').value, select('From week').value, field('To').value, select('To week').value]).toEqual(['2026-03', '1', '2026-03', '5']);
    expect(within(select('From week')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Week 1', 'Week 2', 'Week 3', 'Week 4', 'Week 5']);
  });

  it('By month goes back to whole months', async () => {
    const spy = vi.fn();
    render(<Harness initial={{ from: '2026-01', fromWeek: 2, to: '2026-03', toWeek: 4 }} spy={spy} />);
    await userEvent.click(within(show()).getByRole('button', { name: 'By month' }));
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-01', to: '2026-03' });
    expect(screen.getByRole('group', { name: 'Quick periods' })).toBeTruthy();
  });

  it('chooses the first and last week, and the months they are in', () => {
    const spy = vi.fn();
    render(<Harness initial={{ from: '2026-01', fromWeek: 2, to: '2026-03', toWeek: 4 }} spy={spy} />);
    expect([field('From').value, field('From').max, field('To').value, field('To').min]).toEqual(['2026-01', '2026-03', '2026-03', '2026-01']);
    fireEvent.change(select('From week'), { target: { value: '3' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-01', fromWeek: 3, to: '2026-03', toWeek: 4 });
    fireEvent.change(select('To week'), { target: { value: '5' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-01', fromWeek: 3, to: '2026-03', toWeek: 5 });
    fireEvent.change(field('From'), { target: { value: '2026-02' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-02', fromWeek: 3, to: '2026-03', toWeek: 5 });
    fireEvent.change(field('To'), { target: { value: '2026-04' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-02', fromWeek: 3, to: '2026-04', toWeek: 5 });
  });

  it('never lets the period end before it starts: the other end moves along', () => {
    const spy = vi.fn();
    render(<Harness initial={{ from: '2026-03', fromWeek: 2, to: '2026-03', toWeek: 4 }} spy={spy} />);
    // A start week after the end week of the same month.
    fireEvent.change(select('From week'), { target: { value: '5' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-03', fromWeek: 5, to: '2026-03', toWeek: 5 });
    // An end week before the start week of the same month.
    fireEvent.change(select('To week'), { target: { value: '1' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-03', fromWeek: 1, to: '2026-03', toWeek: 1 });
    // A start month after the end month.
    fireEvent.change(field('From'), { target: { value: '2026-06' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-06', fromWeek: 1, to: '2026-06', toWeek: 1 });
    // An end month before the start month.
    fireEvent.change(field('To'), { target: { value: '2026-02' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-02', fromWeek: 1, to: '2026-02', toWeek: 1 });
  });

  it('the same week at both ends is a single week', () => {
    const spy = vi.fn();
    render(<Harness initial={{ from: '2026-03', fromWeek: 2, to: '2026-03', toWeek: 4 }} spy={spy} />);
    fireEvent.change(select('To week'), { target: { value: '2' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-03', fromWeek: 2, to: '2026-03', toWeek: 2 });
  });
});
