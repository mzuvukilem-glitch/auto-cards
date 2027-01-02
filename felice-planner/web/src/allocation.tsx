// Lump sums for Resident DJs and Hosts & Promoters: set on a week, shown with what has been taken off them, and
// added up on the dashboards and reports.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ALLOCATIONS, MAX_ALLOCATION, allocationStatus, type AllocationState } from '../../shared/allocations.ts';
import type { AllocationCell, AllocationPair, AllocationReport, GroupBy, Organisation } from '../../shared/types.ts';
import { Card, ErrorBanner, Loading } from './components.tsx';
import { errorMessage, money, useAsync } from './lib.ts';
import { useCanEdit } from './org.tsx';

/** "R 500,00 under", "R 200,00 over" or "on the lump sum", so which side of it you are on never depends on colour. */
export function remainingText(remaining: number): string {
  const { state } = allocationStatus(remaining, 0);
  return state === 'on' ? 'on the lump sum' : `${money(Math.abs(remaining))} ${state === 'under' ? 'under' : 'over'}`;
}

const stateClass = (state: AllocationState) => (state === 'over' ? 'alloc-over' : state === 'under' ? 'alloc-under' : '');

/**
 * The lump sum of one week and one category (Resident DJs or Hosts & Promoters), with the rates booked so far taken off it.
 * `allocated` is null when none is set. Changing the box and leaving it saves it; emptying it clears the lump sum.
 */
export function AllocationBar({
  label,
  allocated,
  spent,
  onSave,
}: {
  label: string;
  allocated: number | null;
  /** The rates booked in the week for this category. Rider costs are not included. */
  spent: number;
  onSave: (value: number | null) => Promise<void>;
}) {
  const canEdit = useCanEdit();
  const [text, setText] = useState(allocated === null ? '' : String(allocated));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setText(allocated === null ? '' : String(allocated)), [allocated]);

  async function save() {
    const value = text.trim() === '' ? null : Number(text);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > MAX_ALLOCATION)) {
      setError('Enter a lump sum of 0 or more');
      return;
    }
    if (value === allocated) {
      setError(null);
      return;
    }
    try {
      await onSave(value);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const status = allocated === null ? null : allocationStatus(allocated, spent);
  const used = allocated ? Math.min(100, (spent / allocated) * 100) : spent > 0 ? 100 : 0;
  return (
    <div className="alloc" role="group" aria-label={`${label} lump sum`}>
      <div className="alloc-input">
        <label htmlFor={`alloc-${label}`}>Lump sum for {label} (R)</label>
        <input
          id={`alloc-${label}`}
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          placeholder="None set"
          readOnly={!canEdit}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </div>
      {status === null ? (
        <p className="muted small alloc-note">
          Rates so far: <strong>{money(spent)}</strong>. Set a lump sum to see how close the {label} rates are to it.
        </p>
      ) : (
        <div className="alloc-figures">
          <span>
            Lump sum <strong>{money(allocated!)}</strong>
          </span>
          <span>
            Rates booked <strong>{money(spent)}</strong>
          </span>
          <span className={stateClass(status.state)}>
            Remaining <strong>{remainingText(status.remaining)}</strong>
          </span>
          <div className={`alloc-meter ${stateClass(status.state)}`} aria-hidden="true">
            <span style={{ width: `${used}%` }} />
          </div>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function CellFigures({ cell }: { cell: AllocationCell }) {
  return (
    <dl className="alloc-cell">
      <div>
        <dt>Lump sums</dt>
        <dd>{money(cell.allocated)}</dd>
      </div>
      <div>
        <dt>Rates booked</dt>
        <dd>{money(cell.spent)}</dd>
      </div>
      <div className={stateClass(allocationStatus(cell.allocated, cell.spent).state)}>
        <dt>Remaining</dt>
        <dd>
          {remainingText(cell.remaining)}
        </dd>
      </div>
    </dl>
  );
}

/**
 * The lump sums on a dashboard: for Resident DJs and for Hosts & Promoters, what was set aside, what the rates came to and
 * what is left over the period. With several organisations it also shows each one.
 */
export function AllocationCard({ report, orgs = [], to, title = 'Lump sums' }: { report: AllocationReport; orgs?: Organisation[]; to: string; title?: string }) {
  const none = ALLOCATIONS.every((a) => report.totals[a.key].weeks === 0);
  return (
    <Card
      title={title}
      actions={
        <Link className="button" to={to}>
          See in reports
        </Link>
      }
    >
      {none ? (
        <p className="muted">No lump sums are set in this period. Set one for Resident DJs or Hosts &amp; Promoters on a week in the weekly planner.</p>
      ) : (
        <>
          <p className="muted small">Only weeks that have a lump sum are counted. The rates of the DJs or hosts booked are taken off it; rider costs are not.</p>
          <div className="grid-2">
            {ALLOCATIONS.map((a) => (
              <section key={a.key} aria-label={a.label}>
                <h3>{a.label}</h3>
                <CellFigures cell={report.totals[a.key]} />
                <p className="muted small">
                  {report.totals[a.key].weeks} week{report.totals[a.key].weeks === 1 ? '' : 's'} with a lump sum, {report.totals[a.key].weeksOver} over it.
                </p>
              </section>
            ))}
          </div>
          {orgs.length > 1 && <AllocationByOrganisation report={report} orgs={orgs} />}
        </>
      )}
    </Card>
  );
}

function pairCells(pair: AllocationPair) {
  return ALLOCATIONS.flatMap((a) => {
    const c = pair[a.key];
    return [
      <td key={`${a.key}-a`} className="num">
        {c.weeks ? money(c.allocated) : '–'}
      </td>,
      <td key={`${a.key}-s`} className="num">
        {c.weeks ? money(c.spent) : '–'}
      </td>,
      <td key={`${a.key}-r`} className={`num ${c.weeks ? stateClass(allocationStatus(c.allocated, c.spent).state) : ''}`}>
        {c.weeks ? remainingText(c.remaining) : '–'}
      </td>,
    ];
  });
}

function AllocationHead({ first }: { first: string }) {
  return (
    <thead>
      <tr>
        <th scope="col" rowSpan={2}>
          {first}
        </th>
        {ALLOCATIONS.map((a) => (
          <th key={a.key} scope="colgroup" colSpan={3} className="num">
            {a.label}
          </th>
        ))}
      </tr>
      <tr>
        {ALLOCATIONS.flatMap((a) =>
          ['Lump sum', 'Rates booked', 'Remaining'].map((h) => (
            <th key={`${a.key}-${h}`} scope="col" className="num">
              {h}
            </th>
          )),
        )}
      </tr>
    </thead>
  );
}

/** Each organisation's lump sums against its rates, for the combined view. */
export function AllocationByOrganisation({ report, orgs }: { report: AllocationReport; orgs: Organisation[] }) {
  return (
    <div className="table-scroll">
      <table className="report">
        <caption className="sr-only">Lump sums by organisation</caption>
        <AllocationHead first="Organisation" />
        <tbody>
          {orgs.map((o) => (
            <tr key={o.slug}>
              <th scope="row">{o.name}</th>
              {pairCells(report.totals.byOrg[o.slug]!)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The lump sums by month or week, for the Reports pages. */
export function AllocationReportCard({ report, groupBy, orgs }: { report: AllocationReport; groupBy: GroupBy; orgs: Organisation[] }) {
  const rows = report.rows.filter((r) => ALLOCATIONS.some((a) => r[a.key].weeks > 0));
  return (
    <Card title="Lump sums: Resident DJs and Hosts & Promoters">
      <p className="muted small">
        A lump sum is set aside for a week's Resident DJs or Hosts &amp; Promoters on the weekly planner, and the rates booked are taken off it. Only weeks
        that have a lump sum are counted. Remaining below zero means the rates are over it.
      </p>
      {rows.length === 0 ? (
        <p className="muted">No lump sums are set in this period.</p>
      ) : (
        <div className="table-scroll">
          <table className="report">
            <caption className="sr-only">
              Lump sums and rates booked {groupBy === 'month' ? 'per month' : 'per week'} from {report.from} to {report.to}
            </caption>
            <AllocationHead first={groupBy === 'month' ? 'Month' : 'Week'} />
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row">{r.label}</th>
                  {pairCells(r)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                {pairCells(report.totals)}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {rows.length > 0 && orgs.length > 1 && (
        <>
          <h3>By organisation</h3>
          <AllocationByOrganisation report={report} orgs={orgs} />
        </>
      )}
    </Card>
  );
}

/** Loads and shows the lump sums for a Reports page. `load` decides whether it is one organisation or all of them. */
export function LumpSums({
  from,
  to,
  groupBy,
  load,
  orgs = [],
}: {
  from: string;
  to: string;
  groupBy: GroupBy;
  load: (from: string, to: string, groupBy: GroupBy) => Promise<AllocationReport>;
  orgs?: Organisation[];
}) {
  const { data, error } = useAsync(() => load(from, to, groupBy), [from, to, groupBy]);
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <Loading />;
  return <AllocationReportCard report={data} groupBy={groupBy} orgs={orgs} />;
}
