// Importing hosts and promoters from a file, into a week or the recurring list.
import { useId, useState, type FormEvent } from 'react';
import type { HostImportResult } from '../../shared/types.ts';
import { Card, ErrorBanner, TemplateLink } from './components.tsx';
import { errorMessage, money } from './lib.ts';

/** What the import does with one host, in words. */
function whatHappens(r: HostImportResult['rows'][number]): string {
  if (r.status === 'new') return 'Added';
  if (r.status === 'unchanged') return 'No change';
  const rider = r.currentRider !== null && r.currentRider !== r.riderCost ? `, rider now ${money(r.currentRider)}` : '';
  return `Updated (rate now ${money(r.currentRate ?? 0)}${rider})`;
}

/** Choose a file, check it, then import it. Existing hosts are updated, new ones added, and the file's order is kept. */
export function HostImport({
  importList,
  onImported,
}: {
  importList: (file: File, dryRun: boolean) => Promise<HostImportResult>;
  onImported: () => void;
}) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [preview, setPreview] = useState<HostImportResult | null>(null);
  const [done, setDone] = useState<HostImportResult | null>(null);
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
  // Even with no new host and no new rate, an import can still put the hosts in the file's order.
  const tidies = preview !== null && preview.reordered;

  return (
    <Card title="Import hosts & promoters from a file">
      <p className="muted">
        Upload an Excel (.xlsx) or CSV file with a <strong>Name</strong> column and a <strong>Rate</strong> column. <strong>Rider cost</strong> and{' '}
        <strong>Notes</strong> are optional. Hosts already listed get the new rate and rider cost; new hosts are added; nobody is removed. A blank rider cost
        keeps the one a host has, and a rider worked out in the rider calculator is never replaced. The hosts are listed, and paid, in the order of the file.
      </p>
      <p className="muted">
        Template with examples: <TemplateLink id="hosts">Excel</TemplateLink> or <TemplateLink id="hosts-csv">CSV</TemplateLink>.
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
        </p>
      )}

      {preview && (
        <div className="import-preview" aria-live="polite">
          <p>
            Found <strong>{preview.rows.length} hosts</strong> with rates adding up to <strong>{money(preview.total)}</strong> and rider costs of{' '}
            <strong>{money(preview.riderTotal)}</strong>: {preview.added} new, {preview.updated} to update, {preview.unchanged} unchanged.
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Host / promoter</th>
                  <th scope="col" className="num">
                    Rate
                  </th>
                  <th scope="col" className="num">
                    Rider cost
                  </th>
                  <th scope="col">What happens</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td className="num">{money(r.rate)}</td>
                    <td className="num">{money(r.riderCost)}</td>
                    <td>
                      {whatHappens(r)}
                      {r.riderKept && <span className="muted small"> (rider is worked out in the calculator, so it is kept)</span>}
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
            {changes > 0 ? `Import ${changes} host${changes === 1 ? '' : 's'}` : tidies ? "Apply the file's order" : 'Nothing to import'}
          </button>
        </div>
      )}
    </Card>
  );
}
