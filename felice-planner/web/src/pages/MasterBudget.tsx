import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MAX_BUDGET_PERCENT, MIN_BUDGET_PERCENT, combine, parsePercent, withPercent } from '../../../shared/budget.ts';
import { BudgetBreakdown, BudgetByOrganisation, BudgetKpis, adjustmentLabel } from '../budget.tsx';
import { Card, ErrorBanner, Loading, PeriodPicker } from '../components.tsx';
import { lastMonths, money, useAsync } from '../lib.ts';
import { api } from '../api.ts';
import { useOrganisations } from '../org.tsx';
import { HeadingLogos } from './MasterDashboard.tsx';

/**
 * The budget models of every organisation added together. Each organisation keeps its own saved percentage, which is
 * changed on its own Budget model page. A percentage can also be tried here for all of them at once, without saving.
 */
export function MasterBudgetPage() {
  const orgs = useOrganisations();
  const [period, setPeriod] = useState(lastMonths(12));
  const [typed, setTyped] = useState('');
  const { data, error, loading } = useAsync(() => api.master.budget(period.from, period.to), [period.from, period.to]);

  const trying = typed.trim() !== '';
  const percent = trying ? parsePercent(typed) : null;
  // Trying a percentage is worked out here: every organisation's own average week, moved by the same percentage.
  const report = data && trying && percent !== null ? combine(data.from, data.to, data.orgs.map((o) => withPercent(o, percent))) : data;

  return (
    <>
      <header className="page-header">
        <h1>
          Budget model <HeadingLogos orgs={orgs} />
        </h1>
        <PeriodPicker value={period} onChange={setPeriod} />
      </header>
      <ErrorBanner message={error} />
      {loading && !data && <Loading />}
      {data && report && (
        <>
          <Card title="Adjust every company">
            <p className="muted">
              Each company's average week is added together here, each with the percentage saved on its own <em>Budget model</em> page:{' '}
              {data.orgs.map((o, i) => (
                <span key={o.slug}>
                  {i > 0 && ', '}
                  <Link to={`/o/${o.slug}/budget`}>{o.name}</Link> ({adjustmentLabel(o.percent).toLowerCase()})
                </span>
              ))}
              . To see what one percentage would do to all of them, enter it below. That is not saved.
            </p>
            <div className="budget-adjust">
              <div>
                <label htmlFor="budget-try">Try one percentage for every company (%)</label>
                <input
                  id="budget-try"
                  type="number"
                  inputMode="decimal"
                  step="0.5"
                  min={MIN_BUDGET_PERCENT}
                  max={MAX_BUDGET_PERCENT}
                  placeholder="Use each company's own"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                />
              </div>
              <button type="button" disabled={!trying} onClick={() => setTyped('')}>
                Use each company's own
              </button>
            </div>
            {trying && percent === null && (
              <p className="error" role="alert">
                Enter a percentage between {MIN_BUDGET_PERCENT} and {MAX_BUDGET_PERCENT}.
              </p>
            )}
          </Card>

          {report.combined.weeks === 0 ? (
            <Card title="No planned weeks">
              <p>Nothing is planned in any company in this period, so there is no average week to adjust.</p>
            </Card>
          ) : (
            <>
              <BudgetKpis model={report.combined} subject="combined week" />
              <Card title="Breakdown of the adjusted combined week">
                <BudgetBreakdown side={report.combined.weekly} unit="Week" />
              </Card>
              <Card title="By company">
                <BudgetByOrganisation orgs={report.orgs} />
              </Card>
              <Card title="The whole period">
                <p className="muted small">
                  Everything planned in the period, all companies: {money(report.combined.period.baseline.total)} now,{' '}
                  {money(report.combined.period.adjusted.total)} adjusted.
                </p>
                <BudgetBreakdown side={report.combined.period} unit="Period" />
              </Card>
            </>
          )}
          <div className="toolbar">
            <a className="button" href={api.master.budgetExportUrl(period.from, period.to, trying && percent !== null ? percent : undefined)} download>
              Download budget report (Excel)
            </a>
          </div>
        </>
      )}
    </>
  );
}
