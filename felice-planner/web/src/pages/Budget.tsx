import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MAX_BUDGET_PERCENT, MIN_BUDGET_PERCENT, combine, parsePercent, withPercent } from '../../../shared/budget.ts';
import { BudgetBreakdown, BudgetKpis, adjustmentLabel } from '../budget.tsx';
import { Card, ErrorBanner, Loading, PeriodPicker } from '../components.tsx';
import { errorMessage, lastMonths, money, useAsync } from '../lib.ts';
import { OrgBadge, useCanEdit, useOrg } from '../org.tsx';

const STEPS = [-10, -5, 5, 10];
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The budget model of one organisation: its average week, and that week moved up or down by a percentage. */
export function BudgetPage() {
  const { api, path } = useOrg();
  const canEdit = useCanEdit();
  const [period, setPeriod] = useState(lastMonths(12));
  // What has been typed in the percentage box. Null means the box shows the saved percentage.
  const [typed, setTyped] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, error, loading, setData } = useAsync(() => api.budget(period.from, period.to), [period.from, period.to]);

  const saved = data?.orgs[0];
  const text = typed ?? String(saved?.percent ?? 0);
  const percent = typed === null ? (saved?.percent ?? 0) : parsePercent(typed);
  // The figures for the percentage in the box, worked out here so they follow every keystroke.
  const model = saved && percent !== null ? withPercent(saved, percent) : saved;
  // What pressing Save would save: only when the typed percentage is valid and differs from the saved one.
  const toSave = data && saved && percent !== null && percent !== saved.percent ? { data, saved, percent } : null;

  const step = (delta: number) => {
    const next = Math.min(MAX_BUDGET_PERCENT, Math.max(MIN_BUDGET_PERCENT, round2((percent ?? 0) + delta)));
    setTyped(String(next));
    setStatus(null);
  };

  async function save({ data, saved, percent }: NonNullable<typeof toSave>) {
    setBusy(true);
    setProblem(null);
    try {
      const done = await api.saveBudget(percent);
      setData({ ...data, ...combine(data.from, data.to, [withPercent(saved, done.percent)]) });
      setTyped(null);
      setStatus(`Saved. The dashboard and the combined view now use ${adjustmentLabel(done.percent).toLowerCase()}.`);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-header">
        <h1>
          Budget model <OrgBadge />
        </h1>
        <PeriodPicker value={period} onChange={setPeriod} />
      </header>
      <ErrorBanner message={error} />
      {loading && !data && <Loading />}
      {saved && model && (
        <>
          <Card title="Adjust the budget">
            <p className="muted">
              The model starts from what is <strong>planned</strong> in the months above: the average week is the planned spend divided by the number of
              planned weeks. Enter a percentage to raise (positive) or lower (negative) every category by that much.
            </p>
            <div className="budget-adjust">
              <div>
                <label htmlFor="budget-percent">Adjust the budget by (%)</label>
                <input
                  id="budget-percent"
                  type="number"
                  inputMode="decimal"
                  step="0.5"
                  min={MIN_BUDGET_PERCENT}
                  max={MAX_BUDGET_PERCENT}
                  value={text}
                  onChange={(e) => {
                    setTyped(e.target.value);
                    setStatus(null);
                  }}
                />
              </div>
              <div className="budget-steps" role="group" aria-label="Quick adjustments">
                {STEPS.map((s) => (
                  <button key={s} type="button" onClick={() => step(s)}>
                    {s > 0 ? `+${s}%` : `−${-s}%`}
                  </button>
                ))}
              </div>
              {canEdit && (
                <button type="button" className="primary" disabled={busy || toSave === null} onClick={toSave ? () => void save(toSave) : undefined}>
                  Save as the budget
                </button>
              )}
              <button type="button" disabled={typed === null} onClick={() => setTyped(null)}>
                Reset to saved
              </button>
            </div>
            {percent === null && (
              <p className="error" role="alert">
                Enter a percentage between {MIN_BUDGET_PERCENT} and {MAX_BUDGET_PERCENT}.
              </p>
            )}
            <p className="muted small">
              Saved budget: <strong>{adjustmentLabel(saved.percent)}</strong>. The saved percentage is what the{' '}
              <Link to={path('')}>dashboard</Link> and the combined view use.
            </p>
            <ErrorBanner message={problem} />
            {status && (
              <p role="status" className="muted">
                {status}
              </p>
            )}
          </Card>

          {model.weeks === 0 ? (
            <Card title="No planned weeks">
              <p>Nothing is planned in this period, so there is no average week to adjust. Choose other months, or add weeks in the planner.</p>
            </Card>
          ) : (
            <>
              <BudgetKpis model={model} />
              <Card title="Breakdown of the adjusted week">
                <BudgetBreakdown side={model.weekly} unit="Week" />
              </Card>
              <Card title="The whole period">
                <p className="muted small">
                  The same adjustment on everything planned in the period: {money(model.period.baseline.total)} now, {money(model.period.adjusted.total)}{' '}
                  adjusted.
                </p>
                <BudgetBreakdown side={model.period} unit="Period" />
              </Card>
            </>
          )}
          <div className="toolbar">
            <a className="button" href={api.budgetExportUrl(period.from, period.to, percent ?? undefined)} download>
              Download budget report (Excel)
            </a>
          </div>
        </>
      )}
    </>
  );
}
