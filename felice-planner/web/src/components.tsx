import { useId, useState, type ReactNode } from 'react';
import { MONTH_NAMES, parseMonthKey, monthKey } from '../../shared/categories.ts';
import { NARROW_QUERY, useMediaQuery } from './responsive.ts';
import { describePeriod, isWeekly, lastMonths, toMonthly, toWeekly, yearToDate, type Period } from './lib.ts';

/**
 * True when the browser has a real month picker. Chrome, Edge and iOS Safari do. Firefox and some
 * desktop Safari versions silently turn the field into a plain text box, where people can type
 * anything, so there we show a month list and a year list instead.
 */
const HAS_NATIVE_MONTH_INPUT = (() => {
  try {
    const probe = document.createElement('input');
    probe.type = 'month';
    return probe.type === 'month';
  } catch {
    return false;
  }
})();

/** A month ("YYYY-MM") picker that behaves the same in every browser. Only valid months are ever reported. */
export function MonthField({
  id,
  value,
  onChange,
  label,
  min,
  max,
}: {
  id: string;
  value: string;
  onChange: (month: string) => void;
  /** Names the field for screen readers, e.g. "From". */
  label: string;
  min?: string;
  max?: string;
}) {
  if (HAS_NATIVE_MONTH_INPUT) {
    return <input id={id} type="month" value={value} min={min} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} />;
  }

  const parsed = parseMonthKey(value) ?? { year: new Date().getFullYear(), month: 1 };
  const thisYear = new Date().getFullYear();
  const first = Math.min(parsed.year, thisYear - 10);
  const last = Math.max(parsed.year, thisYear + 3);
  const years = Array.from({ length: last - first + 1 }, (_, i) => first + i);

  return (
    <span className="month-field">
      <select id={id} aria-label={`${label} month`} value={parsed.month} onChange={(e) => onChange(monthKey(parsed.year, Number(e.target.value)))}>
        {MONTH_NAMES.map((name, i) => (
          <option key={name} value={i + 1}>
            {name}
          </option>
        ))}
      </select>
      <select aria-label={`${label} year`} value={parsed.year} onChange={(e) => onChange(monthKey(Number(e.target.value), parsed.month))}>
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </span>
  );
}

const PRESETS: { label: string; get: () => Period }[] = [
  { label: '3 months', get: () => lastMonths(3) },
  { label: '6 months', get: () => lastMonths(6) },
  { label: '12 months', get: () => lastMonths(12) },
  { label: 'Year to date', get: yearToDate },
];

/**
 * On a phone the period controls take a lot of room, so they fold away behind one line that says what is chosen, and open
 * when it is pressed. On a wide screen the controls are simply shown.
 */
function PhoneCollapse({ period, children }: { period: Period; children: ReactNode }) {
  const phone = useMediaQuery(NARROW_QUERY);
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (!phone) return <>{children}</>;
  return (
    <div className="phone-collapse">
      <button type="button" className="phone-collapse-button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((o) => !o)}>
        <span className="muted">Period</span> <strong>{describePeriod(period)}</strong>
        <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      <div id={panel} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

/** The period fields, without the phone fold-away: the part PeriodPicker and PeriodFilter share. */
function PeriodFields({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const id = useId();
  return (
    <fieldset className="period">
      <legend>Period</legend>
      <div className="period-presets" role="group" aria-label="Quick periods">
        {PRESETS.map((p) => {
          const preset = p.get();
          const active = preset.from === value.from && preset.to === value.to;
          return (
            <button key={p.label} type="button" className={active ? 'chip active' : 'chip'} aria-pressed={active} onClick={() => onChange(preset)}>
              {p.label}
            </button>
          );
        })}
      </div>
      <label htmlFor={`${id}-from`}>From</label>
      {/* The other end moves along if you pass it, so the period can never end before it starts. */}
      <MonthField
        id={`${id}-from`}
        label="From"
        value={value.from}
        max={value.to}
        onChange={(from) => onChange({ from, to: from > value.to ? from : value.to })}
      />
      <label htmlFor={`${id}-to`}>To</label>
      <MonthField
        id={`${id}-to`}
        label="To"
        value={value.to}
        min={value.from}
        onChange={(to) => onChange({ from: to < value.from ? to : value.from, to })}
      />
    </fieldset>
  );
}

/** Chooses a period of months. Folds away behind a one-line summary on a phone. */
export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <PhoneCollapse period={value}>
      <PeriodFields value={value} onChange={onChange} />
    </PhoneCollapse>
  );
}

const WEEK_NUMBERS = [1, 2, 3, 4, 5] as const;

/** A run of weeks: from a week of one month to a week of another (or the same) month. */
function WeekRangePicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const id = useId();
  // Only shown for a weekly period, which always has both weeks.
  const fromWeek = value.fromWeek!;
  const toWeek = value.toWeek!;
  // "YYYY-MM-W" plus a single digit sorts in time order, so a plain comparison says which end is later.
  const at = (month: string, week: number) => `${month}-${week}`;
  const setFrom = (from: string, week: number) => {
    const late = at(from, week) > at(value.to, toWeek);
    onChange({ from, fromWeek: week, to: late ? from : value.to, toWeek: late ? week : toWeek });
  };
  const setTo = (to: string, week: number) => {
    const early = at(to, week) < at(value.from, fromWeek);
    onChange({ from: early ? to : value.from, fromWeek: early ? week : fromWeek, to, toWeek: week });
  };
  const weekSelect = (label: string, week: number, set: (n: number) => void) => (
    <select aria-label={`${label} week`} value={week} onChange={(e) => set(Number(e.target.value))}>
      {WEEK_NUMBERS.map((n) => (
        <option key={n} value={n}>
          Week {n}
        </option>
      ))}
    </select>
  );
  return (
    <fieldset className="period weeks">
      <legend>Weeks</legend>
      <label htmlFor={`${id}-from`}>From</label>
      <MonthField id={`${id}-from`} label="From" value={value.from} max={value.to} onChange={(m) => setFrom(m, fromWeek)} />
      {weekSelect('From', fromWeek, (n) => setFrom(value.from, n))}
      <label htmlFor={`${id}-to`}>To</label>
      <MonthField id={`${id}-to`} label="To" value={value.to} min={value.from} onChange={(m) => setTo(m, toWeek)} />
      {weekSelect('To', toWeek, (n) => setTo(value.to, n))}
    </fieldset>
  );
}

/**
 * Chooses what a page shows: whole months, or a run of weeks. Switching to weeks starts with every week of the last
 * month chosen, so nothing changes until a week is picked; switching back keeps the months the weeks were in.
 */
export function PeriodFilter({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const weekly = isWeekly(value);
  return (
    <PhoneCollapse period={value}>
      <div className="period-filter">
        <Toggle
          label="Show"
          value={weekly ? 'week' : 'month'}
          options={[
            { value: 'month', label: 'By month' },
            { value: 'week', label: 'By week' },
          ]}
          onChange={(mode) => onChange(mode === 'week' ? toWeekly(value) : toMonthly(value))}
        />
        {weekly ? <WeekRangePicker value={value} onChange={onChange} /> : <PeriodFields value={value} onChange={onChange} />}
      </div>
    </PhoneCollapse>
  );
}

export function Toggle<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="toggle" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={o.value === value ? 'chip active' : 'chip'} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'over' | 'under' }) {
  return (
    <div className={tone ? `kpi ${tone}` : 'kpi'}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  );
}

/** A download link for an import template: an example file for one of the imports. */
export function TemplateLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <a href={`/api/templates/${id}`} download>
      {children}
    </a>
  );
}

export function Card({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card" aria-label={title}>
      <header className="card-header">
        <h2>{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="error" role="alert">
      {message}
    </p>
  );
}

export function Loading() {
  return (
    <p className="muted" role="status">
      Loading…
    </p>
  );
}

/** Text arrow plus sign, so change direction doesn't rely on colour alone. */
export function Change({ a, b }: { a: number; b: number }) {
  const diff = b - a;
  if (Math.abs(diff) < 0.005) return <span className="muted">no change</span>;
  const pct = a === 0 ? null : diff / a;
  return (
    <span className={diff > 0 ? 'up' : 'down'}>
      {diff > 0 ? '▲' : '▼'} {pct === null ? 'new' : `${(Math.abs(pct) * 100).toFixed(1)}%`}
    </span>
  );
}
