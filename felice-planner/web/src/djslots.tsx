import { useState } from 'react';
import type { DjSlotsReport, Organisation } from '../../shared/types.ts';
import { Card, Kpi } from './components.tsx';

/** How many DJs are listed before "Show all". */
const SHOWN = 10;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * How many slots (nights) each resident DJ played in the period, most first. With `orgs` (the combined view) the total is
 * across every organisation and each organisation has its own column. A slot is entered on the DJ's line in the weekly
 * planner, so a DJ who plays two nights in a week has two slots for that week.
 */
export function DjSlotsCard({ report, orgs, title = 'Resident DJ slots' }: { report: DjSlotsReport; orgs?: Organisation[]; title?: string }) {
  const [all, setAll] = useState(false);
  const { rows, totals } = report;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <Card title={title}>
      {rows.length === 0 ? (
        <p className="muted">No resident DJs are booked in this period.</p>
      ) : (
        <>
          <div className="kpis">
            <Kpi label="Slots played" value={String(totals.slots)} hint={`${plural(totals.djs, 'DJ')} · ${plural(totals.weeks, 'booking')}`} />
          </div>
          <div className="table-scroll">
            <table className="report">
              <caption className="sr-only">Slots played by each resident DJ</caption>
              <thead>
                <tr>
                  <th scope="col">DJ</th>
                  <th scope="col" className="num">
                    Slots
                  </th>
                  {orgs?.map((o) => (
                    <th key={o.slug} scope="col" className="num">
                      {o.name}
                    </th>
                  ))}
                  <th scope="col" className="num">
                    Weeks booked
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.name.toLowerCase()}>
                    <th scope="row">{r.name}</th>
                    <td className="num strong">{r.slots}</td>
                    {orgs?.map((o) => (
                      <td key={o.slug} className="num">
                        {r.byOrg[o.slug]?.slots ?? 0}
                      </td>
                    ))}
                    <td className="num">{r.weeks}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">All DJs</th>
                  <td className="num strong">{totals.slots}</td>
                  {orgs?.map((o) => (
                    <td key={o.slug} className="num">
                      {totals.byOrg[o.slug]?.slots ?? 0}
                    </td>
                  ))}
                  <td className="num">{totals.weeks}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {rows.length > SHOWN && (
            <button type="button" className="link-button" aria-expanded={all} onClick={() => setAll((a) => !a)}>
              {all ? `Show the top ${SHOWN}` : `Show all ${rows.length} DJs`}
            </button>
          )}
        </>
      )}
    </Card>
  );
}
