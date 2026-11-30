// The budget model: the average week of an organisation, and the same week moved up or down by a percentage.
// Shared by the server (saved figures, the report) and the web app (the figures as the percentage is typed).
import { CATEGORY_KEYS, emptyByCategory } from './categories.ts';
import type { BudgetFigures, BudgetModel, BudgetReport, BudgetSide, ByCategory } from './types.ts';

/** The adjustment can lower a budget to nothing but not below it, and is capped at a sensible rise. */
export const MIN_BUDGET_PERCENT = -100;
export const MAX_BUDGET_PERCENT = 1000;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A budget percentage as typed: a number of at most two decimals within the allowed range, otherwise null. */
export function parsePercent(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < MIN_BUDGET_PERCENT || n > MAX_BUDGET_PERCENT) return null;
  return round2(n);
}

/** Figures from category amounts. The overall figure is the categories added up, so a breakdown always adds up. */
export function figures(byCategory: ByCategory): BudgetFigures {
  const rounded = emptyByCategory();
  let cents = 0;
  for (const k of CATEGORY_KEYS) {
    rounded[k] = round2(byCategory[k]);
    cents += Math.round(rounded[k] * 100);
  }
  return { byCategory: rounded, total: cents / 100 };
}

/** The same figures moved by `percent`: every category is changed, and the overall figure is their sum. */
export function adjust(base: BudgetFigures, percent: number): BudgetFigures {
  const moved = emptyByCategory();
  for (const k of CATEGORY_KEYS) moved[k] = base.byCategory[k] * (1 + percent / 100);
  return figures(moved);
}

export const side = (baseline: BudgetFigures, percent: number): BudgetSide => ({ baseline, adjusted: adjust(baseline, percent) });

/** The model of one organisation from what it plans over a period. `byCategory` is the whole period's spend. */
export function buildBudgetModel(org: { slug: string; name: string }, byCategory: ByCategory, weeks: number, percent: number): BudgetModel {
  const period = figures(byCategory);
  const perWeek = emptyByCategory();
  if (weeks > 0) for (const k of CATEGORY_KEYS) perWeek[k] = byCategory[k] / weeks;
  return { slug: org.slug, name: org.name, weeks, percent, weekly: side(figures(perWeek), percent), period: side(period, percent) };
}

/** The same model with another percentage, for showing what a typed percentage would give. */
export function withPercent(model: BudgetModel, percent: number): BudgetModel {
  return { ...model, percent, weekly: side(model.weekly.baseline, percent), period: side(model.period.baseline, percent) };
}

function sum(parts: BudgetFigures[]): BudgetFigures {
  const byCategory = emptyByCategory();
  for (const p of parts) for (const k of CATEGORY_KEYS) byCategory[k] += p.byCategory[k];
  return figures(byCategory);
}

/** Adds organisations together. Each keeps its own average week and its own adjustment. */
export function combine(from: string, to: string, orgs: BudgetModel[]): BudgetReport {
  const weekly = { baseline: sum(orgs.map((o) => o.weekly.baseline)), adjusted: sum(orgs.map((o) => o.weekly.adjusted)) };
  const period = { baseline: sum(orgs.map((o) => o.period.baseline)), adjusted: sum(orgs.map((o) => o.period.adjusted)) };
  // One organisation keeps its own percentage. Several come to whatever the sums work out to (0 with nothing to adjust).
  const derived = weekly.baseline.total === 0 ? 0 : round2((weekly.adjusted.total / weekly.baseline.total - 1) * 100);
  const percent = orgs.length === 1 ? orgs[0]!.percent : derived;
  return { from, to, orgs, combined: { weeks: Math.max(0, ...orgs.map((o) => o.weeks)), percent, weekly, period } };
}
