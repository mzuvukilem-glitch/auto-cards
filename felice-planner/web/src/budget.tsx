// Pieces of the budget model shared by its pages and the dashboards.
import { Link } from 'react-router-dom';
import { CATEGORIES } from '../../shared/categories.ts';
import type { BudgetModel, BudgetReport, BudgetSide } from '../../shared/types.ts';
import { Card, Kpi } from './components.tsx';
import { money, percent } from './lib.ts';

/** "+10%", "-5%" or "No adjustment". */
export const adjustmentLabel = (p: number) => (p === 0 ? 'No adjustment' : `${p > 0 ? '+' : '−'}${Math.abs(p)}%`);

/** An amount with its sign, so a rise or a fall does not depend on colour. */
export const signedMoney = (n: number) => (Math.abs(n) < 0.005 ? money(0) : `${n > 0 ? '+' : '−'}${money(Math.abs(n))}`);

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The overall cost for the week now and adjusted, and what the adjustment changes. */
export function BudgetKpis({ model, subject = 'week' }: { model: Pick<BudgetModel, 'weeks' | 'percent' | 'weekly'>; subject?: string }) {
  const now = model.weekly.baseline.total;
  const next = model.weekly.adjusted.total;
  const change = round2(next - now);
  return (
    <div className="kpis">
      <Kpi label={`Overall cost for the ${subject} now`} value={money(now)} hint={`Average of ${model.weeks} planned week${model.weeks === 1 ? '' : 's'}`} />
      <Kpi
        label={`Overall cost for the ${subject} adjusted`}
        value={money(next)}
        hint={adjustmentLabel(model.percent)}
        tone={change > 0 ? 'over' : change < 0 ? 'under' : undefined}
      />
      <Kpi label="Change per week" value={signedMoney(change)} tone={change > 0 ? 'over' : change < 0 ? 'under' : undefined} />
    </div>
  );
}

/** The adjusted overall cost split by category, next to what each category costs now. */
export function BudgetBreakdown({ side, unit }: { side: BudgetSide; unit: string }) {
  const total = side.adjusted.total;
  return (
    <div className="table-scroll">
      <table className="report">
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col" className="num">
              {unit} now
            </th>
            <th scope="col" className="num">
              {unit} adjusted
            </th>
            <th scope="col" className="num">
              Change
            </th>
            <th scope="col" className="num">
              Share of adjusted
            </th>
          </tr>
        </thead>
        <tbody>
          {CATEGORIES.map((c) => {
            const now = side.baseline.byCategory[c.key];
            const next = side.adjusted.byCategory[c.key];
            return (
              <tr key={c.key}>
                <th scope="row">{c.label}</th>
                <td className="num">{money(now)}</td>
                <td className="num">{money(next)}</td>
                <td className="num">{signedMoney(round2(next - now))}</td>
                <td className="num">{total === 0 ? '–' : percent(next / total)}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Overall</th>
            <td className="num">{money(side.baseline.total)}</td>
            <td className="num">{money(total)}</td>
            <td className="num">{signedMoney(round2(total - side.baseline.total))}</td>
            <td className="num">{total === 0 ? '–' : percent(1)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Each organisation's average week and adjustment, for the combined view. */
export function BudgetByOrganisation({ orgs }: { orgs: BudgetModel[] }) {
  return (
    <div className="table-scroll">
      <table className="report">
        <thead>
          <tr>
            <th scope="col">Organisation</th>
            <th scope="col" className="num">
              Budget adjustment
            </th>
            <th scope="col" className="num">
              Week now
            </th>
            <th scope="col" className="num">
              Week adjusted
            </th>
            <th scope="col" className="num">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          {orgs.map((o) => (
            <tr key={o.slug}>
              <th scope="row">{o.name}</th>
              <td className="num">{adjustmentLabel(o.percent)}</td>
              <td className="num">{money(o.weekly.baseline.total)}</td>
              <td className="num">{money(o.weekly.adjusted.total)}</td>
              <td className="num">{signedMoney(round2(o.weekly.adjusted.total - o.weekly.baseline.total))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The budget model on a dashboard: the overall cost for the week now and adjusted, and how the adjusted
 * figure splits by category. For several organisations it also shows each one's own figure.
 */
export function BudgetCard({ report, to, title = 'Budget model' }: { report: BudgetReport; to: string; title?: string }) {
  const model = report.combined;
  return (
    <Card
      title={title}
      actions={
        <Link className="button" to={to}>
          Open budget model
        </Link>
      }
    >
      {model.weeks === 0 ? (
        <p className="muted">Nothing is planned in this period, so there is no average week to adjust.</p>
      ) : (
        <>
          <BudgetKpis model={model} />
          <BudgetBreakdown side={model.weekly} unit="Week" />
          {report.orgs.length > 1 && <BudgetByOrganisation orgs={report.orgs} />}
        </>
      )}
    </Card>
  );
}
