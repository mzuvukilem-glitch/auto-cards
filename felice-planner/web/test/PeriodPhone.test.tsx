import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PeriodFilter, PeriodPicker } from '../src/components.tsx';
import { describePeriod, type Period } from '../src/lib.ts';
import { NARROW_QUERY } from '../src/responsive.ts';

/** Makes the screen a phone (or not) for the next render. */
function phone(narrow: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === NARROW_QUERY ? narrow : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

describe('describePeriod', () => {
  it('names the months, or the single month, or the weeks', () => {
    expect(describePeriod({ from: '2026-01', to: '2026-12' })).toBe('Jan 2026 – Dec 2026');
    expect(describePeriod({ from: '2026-03', to: '2026-03' })).toBe('Mar 2026');
    expect(describePeriod({ from: '2026-03', fromWeek: 2, to: '2026-04', toWeek: 3 })).toBe('Mar 2026 W2 – Apr 2026 W3');
    expect(describePeriod({ from: '2026-03', fromWeek: 2, to: '2026-03', toWeek: 2 })).toBe('Mar 2026 W2');
    expect(describePeriod({ from: '2026-03', fromWeek: 1, to: '2026-03', toWeek: 5 })).toBe('Mar 2026 W1 – Mar 2026 W5');
  });
});

describe('the period controls on a phone', () => {
  function Picker({ initial, spy }: { initial: Period; spy?: (p: Period) => void }) {
    const [period, setPeriod] = useState(initial);
    return (
      <PeriodPicker
        value={period}
        onChange={(p) => {
          spy?.(p);
          setPeriod(p);
        }}
      />
    );
  }
  function Filter({ initial }: { initial: Period }) {
    const [period, setPeriod] = useState(initial);
    return <PeriodFilter value={period} onChange={setPeriod} />;
  }
  const summary = () => screen.getByRole('button', { name: /^Period/ });

  it('fold away behind one line that says what is chosen', () => {
    phone(true);
    render(<Picker initial={{ from: '2026-01', to: '2026-03' }} />);
    expect(summary().textContent).toContain('Jan 2026 – Mar 2026');
    expect(summary().getAttribute('aria-expanded')).toBe('false');
    const panel = document.getElementById(summary().getAttribute('aria-controls')!)!;
    expect(panel.hidden).toBe(true);
    expect(screen.queryByRole('group', { name: 'Quick periods' })).toBeNull();
  });

  it('open when the line is pressed, and fold away again', async () => {
    phone(true);
    const spy = vi.fn();
    render(<Picker initial={{ from: '2026-01', to: '2026-03' }} spy={spy} />);
    await userEvent.click(summary());
    expect(summary().getAttribute('aria-expanded')).toBe('true');
    expect(within(document.getElementById(summary().getAttribute('aria-controls')!)!).getByRole('group', { name: 'Quick periods' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-06' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-01', to: '2026-06' });
    expect(summary().textContent).toContain('Jan 2026 – Jun 2026');
    await userEvent.click(summary());
    expect(summary().getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(summary().getAttribute('aria-controls')!)!.hidden).toBe(true);
  });

  it('on the dashboards the months-or-weeks choice is inside the panel, and the line names the weeks', async () => {
    phone(true);
    render(<Filter initial={{ from: '2026-01', to: '2026-03' }} />);
    expect(summary().textContent).toContain('Jan 2026 – Mar 2026');
    await userEvent.click(summary());
    await userEvent.click(screen.getByRole('button', { name: 'By week' }));
    expect(summary().textContent).toContain('Mar 2026 W1 – Mar 2026 W5');
    expect(screen.getByRole('group', { name: 'Weeks' })).toBeTruthy();
    expect(summary().getAttribute('aria-expanded')).toBe('true');
  });

  it('are not folded away on a computer', () => {
    phone(false);
    render(<Filter initial={{ from: '2026-01', to: '2026-03' }} />);
    expect(screen.queryByRole('button', { name: /^Period/ })).toBeNull();
    expect(screen.getByRole('group', { name: 'Quick periods' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Show' })).toBeTruthy();
  });
});
