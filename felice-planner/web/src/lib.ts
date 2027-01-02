import { useCallback, useEffect, useState } from 'react';
import { addMonths, monthKey, monthLabel, parseMonthKey, weekLabel } from '../../shared/categories.ts';

const zar0 = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 });
const zar2 = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', minimumFractionDigits: 2 });
const compactNum = new Intl.NumberFormat('en-ZA', { notation: 'compact', maximumFractionDigits: 1 });

/**
 * The text of a field being edited. It starts as `saved` and follows it when it changes from outside (a save, an import),
 * but it is never reset just because the field appeared. Doing that from an effect is a race: the effect can run after the
 * person has started typing, and puts back the old text, so the first characters are lost or the field is not cleared.
 */
export function useSyncedText(saved: string): [string, (text: string) => void] {
  const [text, setText] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setText(saved);
  }
  return [text, setText];
}
export const money = (n: number) => zar2.format(n);
export const money0 = (n: number) => zar0.format(n);
export const moneyCompact = (n: number) => `R${compactNum.format(n)}`;
export const percent = (n: number) => `${(n * 100).toFixed(1)}%`;

export interface Period {
  from: string;
  to: string;
  /** With `toWeek`: the period runs from this week (1 to 5) of the `from` month to the `toWeek` week of the `to` month. */
  fromWeek?: number;
  toWeek?: number;
}

/** True when the period is a run of weeks rather than whole months. */
export const isWeekly = (p: Period) => p.fromWeek !== undefined && p.toWeek !== undefined;

/** The period as the reports take it: "YYYY-MM", or "YYYY-MM-W2" at an end that names a week. */
export function periodArgs(p: Period): { from: string; to: string } {
  return isWeekly(p) ? { from: `${p.from}-W${p.fromWeek}`, to: `${p.to}-W${p.toWeek}` } : { from: p.from, to: p.to };
}

/** The period in words, short enough for a button: "Jan 2026 – Dec 2026", "Mar 2026", or with weeks "Mar 2026 W2 – Apr 2026 W3". */
export function describePeriod(p: Period): string {
  const end = (month: string, week: number | undefined) => {
    const { year, month: m } = parseMonthKey(month)!;
    return week === undefined ? monthLabel(year, m, true) : weekLabel(year, m, week, true);
  };
  const from = end(p.from, p.fromWeek);
  const to = end(p.to, p.toWeek);
  return from === to ? from : `${from} – ${to}`;
}

/** The whole of the period's last month, as weeks: a starting point for choosing weeks. */
export const toWeekly = (p: Period): Period => ({ from: p.to, to: p.to, fromWeek: 1, toWeek: 5 });

/** The months the period touches, without the weeks. */
export const toMonthly = (p: Period): Period => ({ from: p.from, to: p.to });

export function currentMonthKey(): string {
  const d = new Date();
  return monthKey(d.getFullYear(), d.getMonth() + 1);
}

/** The last `n` months up to and including the current month. */
export function lastMonths(n: number): Period {
  const to = currentMonthKey();
  return { from: addMonths(to, -(n - 1)), to };
}

export function yearToDate(): Period {
  const to = currentMonthKey();
  return { from: `${to.slice(0, 4)}-01`, to };
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

/** Loads data when `deps` change; ignores responses that arrive after a newer request. */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    load()
      .then((d) => active && setData(d))
      .catch((e: unknown) => active && setError(errorMessage(e)))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}
