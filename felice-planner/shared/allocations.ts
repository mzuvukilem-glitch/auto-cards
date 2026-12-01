// Lump-sum allocations: an amount set aside for a week's Resident DJs or Hosts & Promoters, with the rates booked in
// the week taken off it. Shared so the week screen shows the same figures the reports add up.
import type { CategoryKey } from './categories.ts';
import { isIgnoredLump } from './categories.ts';
import type { AllocationCell } from './types.ts';

export const ALLOCATION_KEYS = ['resident', 'hosts'] as const;
export type AllocationKey = (typeof ALLOCATION_KEYS)[number];
export const ALLOCATIONS: readonly { key: AllocationKey; label: string }[] = [
  { key: 'resident', label: 'Resident DJs' },
  { key: 'hosts', label: 'Hosts & Promoters' },
];

/** The most that can be set aside for one week. */
export const MAX_ALLOCATION = 1_000_000_000;

interface Line {
  category: CategoryKey;
  amount: number;
  isDj: boolean;
}

/**
 * What has been spent from a week's lump sum: the rates of its Resident DJs, or of its Hosts & Promoters. Rider costs
 * are separate and are not taken off. A lump-sum Resident DJs line stops counting once individual DJs exist, as it does
 * everywhere else.
 */
export function allocationSpend(lines: readonly Line[], key: AllocationKey): number {
  const cents = lines
    .filter((l) => l.category === key && !isIgnoredLump(l, lines))
    .reduce((s, l) => s + Math.round(l.amount * 100), 0);
  return cents / 100;
}

export type AllocationState = 'under' | 'over' | 'on';

/** What is left of a lump sum, and whether the spend is under, over or exactly on it. */
export function allocationStatus(allocated: number, spent: number): { remaining: number; state: AllocationState } {
  // `+ 0` turns a negative zero (from rounding a tiny difference) into a plain zero.
  const remaining = Math.round((allocated - spent) * 100) / 100 + 0;
  return { remaining, state: remaining > 0 ? 'under' : remaining < 0 ? 'over' : 'on' };
}

/** An empty cell, for adding weeks into. */
export const emptyCell = (): AllocationCell => ({ allocated: 0, spent: 0, remaining: 0, weeks: 0, weeksOver: 0 });
