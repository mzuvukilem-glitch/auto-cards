import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { PAYMENT_BATCH_SIZE, monthLabel } from '../../shared/categories.ts';
import type { DjImportResult, LineItem, PaymentSchedule } from '../../shared/types.ts';
import type { ItemInput, OrgApi } from './api.ts';
import { Card, ErrorBanner, Loading, TemplateLink } from './components.tsx';
import { CategorySection, type LineActions } from './ItemEditor.tsx';
import { errorMessage, money, useAsync } from './lib.ts';
import { useCanEdit } from './org.tsx';

const RESIDENT_COLOR = '#b7791f';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const DJ_HINT =
  'Add each DJ with their rate for one slot and their slots (the nights they play in the week). A DJ is paid the rate times the slots, and the Resident DJs cost is the total of what the DJs are paid. Each DJ can be in a week once.';

/**
 * The Resident DJs part of a week, or of the recurring list: individual DJs with a rate (added by hand or
 * imported from a file), plus the older lump-sum lines if any. `items` is every line in the Resident DJs category.
 */
export function ResidentDjSection<T extends LineItem>({
  actions,
  importList,
  items,
  onItemsChange,
  onImported,
  extra,
  allocation,
}: {
  /** Saves a single DJ: add, change the rate or name, remove. */
  actions: LineActions;
  /** Reads a file of DJs. With dryRun the file is only checked, nothing is saved. */
  importList: (file: File, dryRun: boolean) => Promise<DjImportResult>;
  items: T[];
  onItemsChange: (items: T[]) => void;
  /** Called after a bulk import, so the page can load the saved lines again. */
  onImported: () => void;
  /** Extra cards shown under the DJ list, such as the payment schedule. */
  extra?: ReactNode;
  /** The week's lump sum for Resident DJs, shown under the heading. */
  allocation?: ReactNode;
}) {
  // In the order they were added or imported, so a list imported from a file reads the way the file does.
  const canEdit = useCanEdit();
  const djs = useMemo(() => items.filter((i) => i.isDj), [items]);
  const lumps = items.filter((i) => !i.isDj);

  return (
    <>
      <CategorySection
        actions={actions}
        category="resident"
        label="Resident DJs"
        color={RESIDENT_COLOR}
        amountLabel="Rate"
        withSlots
        hint={DJ_HINT}
        allocation={allocation}
        items={djs}
        onItemsChange={(changed) => onItemsChange([...lumps, ...changed])}
      />
      {canEdit && <DjImport importList={importList} onImported={onImported} />}
      {lumps.length > 0 && (
        <LumpSumLines
          lumps={lumps}
          derived={djs.length > 0}
          onRemove={async (id) => {
            await actions.remove(id);
            onItemsChange(items.filter((i) => i.id !== id));
          }}
        />
      )}
      {extra}
    </>
  );
}

/** The older way of capturing resident DJs: one lump-sum line. Shown so it can be seen and removed. */
function LumpSumLines<T extends LineItem>({ lumps, derived, onRemove }: { lumps: T[]; derived: boolean; onRemove: (id: number) => Promise<void> }) {
  const canEdit = useCanEdit();
  const [error, setError] = useState<string | null>(null);

  async function remove(item: T) {
    if (!window.confirm(`Remove "${item.name}"?`)) return;
    try {
      await onRemove(item.id);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Lump-sum Resident DJs line">
      <p className="muted small" role="status">
        {derived
          ? `These lines are no longer counted, because the Resident DJs cost now comes from the individual DJs above.${canEdit ? ' Remove them when you no longer need them.' : ''}`
          : 'These lines are counted as they are. As soon as you add individual DJs above, they stop counting and the cost comes from the DJs instead.'}
      </p>
      <table className="items lump">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col" className="num">
              Amount
            </th>
            <th scope="col">Status</th>
            {canEdit && (
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {lumps.map((l) => (
            <tr key={l.id} className={derived ? 'ignored' : undefined}>
              <td>{l.name}</td>
              <td className="num">{money(l.amount)}</td>
              <td>{derived ? 'Not counted' : 'Counted'}</td>
              {canEdit && (
                <td>
                  <button type="button" className="icon-button" aria-label={`Remove ${l.name}`} onClick={() => void remove(l)}>
                    ✕
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorBanner message={error} />
    </Card>
  );
}

/** Choose a file, check it, then import it. Existing DJs are updated, new ones added. */
function DjImport({ importList, onImported }: { importList: (file: File, dryRun: boolean) => Promise<DjImportResult>; onImported: () => void }) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [preview, setPreview] = useState<DjImportResult | null>(null);
  const [done, setDone] = useState<DjImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(dryRun: boolean) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const result = await importList(file, dryRun);
      if (dryRun) {
        setPreview(result);
        setDone(null);
      } else {
        setDone(result);
        setPreview(null);
        setFile(null);
        setFileKey((k) => k + 1);
        onImported();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const onPreview = (e: FormEvent) => {
    e.preventDefault();
    void run(true);
  };

  const changes = preview ? preview.added + preview.updated : 0;
  // Even with no new DJ and no new rate, an import can still put the DJs in the file's order or take out the lump-sum line.
  const tidies = preview !== null && (preview.reordered || preview.lumpSum.count > 0);

  return (
    <Card title="Import resident DJs from a file">
      <p className="muted">
        Upload an Excel (.xlsx) or CSV file with a <strong>Name</strong> column and a <strong>Rate</strong> column (the rate for one slot). <strong>Notes</strong> and <strong>Slots</strong> (the
        nights the DJ plays, 1 to 14) columns are optional. A DJ listed on more than one row has that many slots. DJs already listed get the new rate, and new slots when the file has them; new DJs are added; nobody is removed. The DJs are listed in the order of the file. When you
        import into a week, its lump-sum Resident DJs line (such as the recurring Resident DJs cost) is taken out of that week, so only the DJs make up
        the cost.
      </p>
      <p className="muted">
        Template with examples: <TemplateLink id="resident-djs">Excel</TemplateLink> or <TemplateLink id="resident-djs-csv">CSV</TemplateLink>.
      </p>
      <form className="import-form" onSubmit={onPreview}>
        <div>
          <label htmlFor={`${id}-file`}>File</label>
          <input
            key={fileKey}
            id={`${id}-file`}
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
              setDone(null);
            }}
          />
        </div>
        <button type="submit" disabled={!file || busy}>
          Preview
        </button>
      </form>
      <ErrorBanner message={error} />

      {done && (
        <p role="status">
          <strong>Imported.</strong> {done.added} added, {done.updated} updated, {done.unchanged} unchanged.
          {done.lumpSum.count > 0 && <> The lump-sum Resident DJs line of {money(done.lumpSum.total)} was removed from this week.</>}
        </p>
      )}

      {preview && (
        <div className="import-preview" aria-live="polite">
          <p>
            Found <strong>{preview.rows.length} DJs</strong>, paid <strong>{money(preview.total)}</strong> in total (rate times slots): {preview.added} new,{' '}
            {preview.updated} to update, {preview.unchanged} unchanged.
          </p>
          {preview.lumpSum.count > 0 && (
            <p className="error">
              This week's lump-sum Resident DJs line of <strong>{money(preview.lumpSum.total)}</strong> will be removed, so it no longer counts towards the
              Resident DJs cost.
            </p>
          )}
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">DJ</th>
                  <th scope="col" className="num">
                    Rate per slot
                  </th>
                  <th scope="col" className="num">
                    Slots
                  </th>
                  <th scope="col" className="num">
                    Paid
                  </th>
                  <th scope="col">What happens</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td className="num">{money(r.rate)}</td>
                    <td className="num">{r.slots}</td>
                    <td className="num">{money(r.total)}</td>
                    <td>
                      {r.status === 'new' && 'Added'}
                      {r.status === 'update' && `Updated (now ${money(r.currentRate ?? 0)}, ${plural(r.currentSlots ?? 1, 'slot')})`}
                      {r.status === 'unchanged' && 'No change'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.warnings.length > 0 && (
            <details open>
              <summary>
                {preview.warnings.length} thing{preview.warnings.length === 1 ? '' : 's'} to check
              </summary>
              <ul className="warnings">
                {preview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </details>
          )}
          <button type="button" className="primary" disabled={busy || (changes === 0 && !tidies)} onClick={() => void run(false)}>
            {changes > 0 ? `Import ${changes} DJ${changes === 1 ? '' : 's'}` : tidies ? "Apply the file's order" : 'Nothing to import'}
          </button>
        </div>
      )}
    </Card>
  );
}

/** The week's resident DJs in batches of 5 for a bulk payment, with an Excel download. */
export function PaymentSchedulePanel({
  api,
  weekId,
  month,
  signature,
}: {
  api: OrgApi;
  weekId: number;
  /** Which week this is, for the Google Sheets export of its schedule. */
  month: WeekRef;
  /** Changes whenever the week's DJs change, so the schedule is read again. */
  signature: string;
}) {
  return (
    <SchedulePanel
      weekId={weekId}
      signature={signature}
      load={() => api.paymentSchedule(weekId)}
      url={api.paymentScheduleUrl(weekId)}
      sheets={{ week: month.weekNo, month: monthLabel(month.year, month.month), who: 'resident DJ', weekUrl: api.monthPaymentSchedulesUrl(monthKey(month), month.weekNo), monthUrl: api.monthPaymentSchedulesUrl(monthKey(month)) }}
      description={`The week's resident DJs in the order they were added or imported, in batches of ${PAYMENT_BATCH_SIZE}, for a bulk payment. Each DJ is paid their rate for one slot times their slots. Only the DJ pay is included: rider costs are separate.`}
      empty="Add resident DJs to this week to generate a schedule."
      column="DJ"
      noun="DJ"
      withSlots
    />
  );
}

/** The week's hosts and promoters in batches of 5 for a bulk payment, with an Excel download. */
export function HostPaymentSchedulePanel({ api, weekId, month, signature }: { api: OrgApi; weekId: number; month: WeekRef; signature: string }) {
  return (
    <SchedulePanel
      weekId={weekId}
      signature={signature}
      load={() => api.hostPaymentSchedule(weekId)}
      url={api.hostPaymentScheduleUrl(weekId)}
      sheets={{ week: month.weekNo, month: monthLabel(month.year, month.month), who: 'host and promoter', weekUrl: api.monthHostPaymentSchedulesUrl(monthKey(month), month.weekNo), monthUrl: api.monthHostPaymentSchedulesUrl(monthKey(month)) }}
      title="Hosts & promoters payment schedule"
      description={`The week's hosts and promoters in the order they were added or imported, in batches of ${PAYMENT_BATCH_SIZE}, for a bulk payment. Only the rates are included: each rider cost is separate.`}
      empty="Add hosts or promoters to this week to generate a schedule."
      column="Host / promoter"
      noun="host"
    />
  );
}

/** A week of a calendar month, as the planner holds it. */
interface WeekRef {
  year: number;
  month: number;
  weekNo: number;
}
const monthKey = (m: WeekRef) => `${m.year}-${String(m.month).padStart(2, '0')}`;

interface SheetsExportProps {
  week: number;
  month: string;
  /** What is being paid, singular: "resident DJ" or "host and promoter". */
  who: string;
  /** A workbook with only this week's tab. */
  weekUrl: string;
  /** A workbook with a tab for every week of the month. */
  monthUrl: string;
}

/** Where a new spreadsheet is started, and where the person's existing spreadsheets are listed. */
const NEW_SHEET_URL = 'https://sheets.new';
const MY_SHEETS_URL = 'https://docs.google.com/spreadsheets/';

/**
 * Downloads a file (by clicking a temporary link, so the browser saves it), then opens a Google Sheets page in a new tab.
 * The app never talks to Google: the last step, File > Import > Upload, is done by hand in Google Sheets.
 */
function downloadAndOpen(fileUrl: string, page: string) {
  const link = document.createElement('a');
  link.href = fileUrl;
  link.download = '';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.open(page, '_blank', 'noopener,noreferrer');
}

/**
 * Schedules are made week by week: each week's schedule is downloaded as its own tab and added to that month's
 * Google Sheet. Resident DJs and hosts & promoters each have their own, so they never share a spreadsheet.
 */
function SheetsExport({ week, month, who, weekUrl, monthUrl }: SheetsExportProps) {
  return (
    <div className="sheets-export">
      <h3>Google Sheets</h3>
      <p className="muted small">
        Week {week} of {month}'s {who} payment schedule as a tab called "Week {week}". Keep one Google spreadsheet per month and add each week's tab to it.
      </p>
      <p className="sheets-actions">
        <button type="button" className="primary" onClick={() => downloadAndOpen(weekUrl, NEW_SHEET_URL)}>
          Download Week {week} and open a new Google Sheet
        </button>
        <button type="button" onClick={() => downloadAndOpen(weekUrl, MY_SHEETS_URL)}>
          Download Week {week} and open my Google Sheets
        </button>
      </p>
      <p className="muted small">
        In Google Sheets choose <strong>File → Import → Upload</strong> and pick the file. Use the first button for the month's first week; for later weeks open
        that month's spreadsheet and choose <strong>Insert new sheet(s)</strong>.
      </p>
      <p className="muted small">
        Need the whole month at once?{' '}
        <a href={monthUrl} download>
          Download all of {month}
        </a>
        , with a tab for each week.
      </p>
    </div>
  );
}

function SchedulePanel({
  weekId,
  signature,
  load,
  url,
  sheets,
  title = 'Payment schedule',
  description,
  empty,
  column,
  noun,
  withSlots = false,
}: {
  weekId: number;
  signature: string;
  load: () => Promise<PaymentSchedule>;
  url: string;
  sheets: SheetsExportProps;
  title?: string;
  description: string;
  empty: string;
  column: string;
  /** What is being paid, singular: "DJ" or "host". */
  noun: string;
  /** Resident DJs: show the slots and the rate for one slot that make up each amount. */
  withSlots?: boolean;
}) {
  const { data, error, loading } = useAsync(load, [weekId, signature]);

  return (
    <Card
      title={title}
      actions={
        data && data.count > 0 ? (
          <a className="button primary" href={url} download>
            Download .xlsx
          </a>
        ) : undefined
      }
    >
      <p className="muted">{description}</p>
      <SheetsExport {...sheets} />
      <ErrorBanner message={error} />
      {loading && !data && <Loading />}
      {data && data.count === 0 && <p className="muted">{empty}</p>}
      {data && data.count > 0 && (
        <div className="schedule">
          {data.batches.map((b) => (
            <div key={b.batchNo} className="schedule-batch">
              <table>
                <caption>
                  Batch {b.batchNo} of {data.batches.length}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">No.</th>
                    <th scope="col">{column}</th>
                    {withSlots && (
                      <>
                        <th scope="col" className="num">
                          Slots
                        </th>
                        <th scope="col" className="num">
                          Rate per slot
                        </th>
                      </>
                    )}
                    <th scope="col" className="num">
                      Amount
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {b.payments.map((p) => (
                    <tr key={p.no}>
                      <td>{p.no}</td>
                      <td>{p.name}</td>
                      {withSlots && (
                        <>
                          <td className="num">{p.slots}</td>
                          <td className="num">{money(p.rate!)}</td>
                        </>
                      )}
                      <td className="num">{money(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={withSlots ? 4 : 2}>
                      Batch {b.batchNo} total
                    </th>
                    <td className="num">{money(b.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ))}
          <p className="week-total-line">
            {data.count} {noun}
            {data.count === 1 ? '' : 's'} in {data.batches.length} batch{data.batches.length === 1 ? '' : 'es'}. Total to pay: <strong>{money(data.total)}</strong>
          </p>
        </div>
      )}
    </Card>
  );
}

/** Wraps `add` so a DJ is saved through the resident DJ endpoint, whichever list it goes into. */
export function djActions(base: LineActions, addDj: (input: { name: string; rate: number; notes: string; slots?: number }) => Promise<LineItem>): LineActions {
  return {
    ...base,
    add: (item: ItemInput) => addDj({ name: item.name, rate: item.amount, notes: item.notes, slots: item.slots }),
  };
}
