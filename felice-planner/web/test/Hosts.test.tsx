import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { HostImportResult, PaymentSchedule } from '../../shared/types.ts';
import { api } from '../src/api.ts';
import { HostImport } from '../src/Hosts.tsx';
import { HostPaymentSchedulePanel } from '../src/ResidentDjs.tsx';
import { fail, mockApi, txt, xlsx, zar } from './helpers.tsx';

type Row = HostImportResult['rows'][number];
const row = (name: string, rate: number, riderCost: number, status: Row['status'], over: Partial<Row> = {}): Row => ({
  name,
  rate,
  riderCost,
  notes: '',
  status,
  currentRate: status === 'new' ? null : rate,
  currentRider: status === 'new' ? null : riderCost,
  riderKept: false,
  ...over,
});
const result = (rows: Row[], extra: Partial<HostImportResult> = {}): HostImportResult => ({
  applied: false,
  rows,
  added: rows.filter((r) => r.status === 'new').length,
  updated: rows.filter((r) => r.status === 'update').length,
  unchanged: rows.filter((r) => r.status === 'unchanged').length,
  total: rows.reduce((s, r) => s + r.rate, 0),
  riderTotal: rows.reduce((s, r) => s + r.riderCost, 0),
  reordered: false,
  warnings: [],
  ...extra,
});

describe('HostImport', () => {
  const card = () => screen.getByRole('region', { name: 'Import hosts & promoters from a file' });
  const fileInput = () => within(card()).getByLabelText('File') as HTMLInputElement;
  const previewButton = () => within(card()).getByRole('button', { name: 'Preview' }) as HTMLButtonElement;
  function setup(importList: (f: File, dryRun: boolean) => Promise<HostImportResult>, onImported = vi.fn()) {
    render(<HostImport importList={importList} onImported={onImported} />);
    return { user: userEvent.setup(), onImported };
  }

  it('links to the templates and keeps Preview disabled until a file is chosen', () => {
    setup(vi.fn());
    expect(within(card()).getByRole('link', { name: 'Excel' }).getAttribute('href')).toBe('/api/templates/hosts');
    expect(within(card()).getByRole('link', { name: 'CSV' }).getAttribute('href')).toBe('/api/templates/hosts-csv');
    expect(previewButton().disabled).toBe(true);
    expect(txt(card())).toContain('listed, and paid, in the order of the file');
  });

  it('checks the file without saving and shows what would happen to each host, with the rider costs', async () => {
    const importList = vi.fn(async (_f: File, _d: boolean) =>
      result(
        [
          row('Host A', 1500, 600, 'update', { currentRate: 1000, currentRider: 400 }),
          row('Host B', 1200, 0, 'new'),
          row('Host C', 900, 100, 'unchanged'),
          row('Host D', 800, 120, 'update', { currentRate: 700, currentRider: 120, riderKept: true }),
          row('Host E', 500, 50, 'update', { currentRate: null, currentRider: null }),
        ],
        { warnings: ['Row 9 skipped: check the rate'] },
      ),
    );
    const { user } = setup(importList);
    const file = xlsx('hosts.xlsx');
    await user.upload(fileInput(), file);
    await user.click(previewButton());
    await waitFor(() => expect(importList).toHaveBeenCalledWith(file, true));
    expect(txt(card())).toContain(`Found 5 hosts with rates adding up to ${zar(4900)} and rider costs of ${zar(870)}: 1 new, 3 to update, 1 unchanged.`);
    expect(txt(within(card()).getByRole('row', { name: /Host A/ }))).toContain(`Updated (rate now ${zar(1000)}, rider now ${zar(400)})`);
    expect(txt(within(card()).getByRole('row', { name: /Host B/ }))).toContain('Added');
    expect(txt(within(card()).getByRole('row', { name: /Host C/ }))).toContain('No change');
    expect(txt(within(card()).getByRole('row', { name: /Host D/ }))).toContain(`Updated (rate now ${zar(700)})`);
    expect(txt(within(card()).getByRole('row', { name: /Host D/ }))).toContain('rider is worked out in the calculator, so it is kept');
    expect(txt(within(card()).getByRole('row', { name: /Host E/ }))).toContain(`Updated (rate now ${zar(0)})`);
    expect(within(card()).getByText('1 thing to check')).toBeTruthy();
    expect(within(card()).getByRole('button', { name: 'Import 4 hosts' })).toBeTruthy();
    expect(importList).toHaveBeenCalledTimes(1);
  });

  it('says "1 host" and a plural warning heading', async () => {
    const { user } = setup(vi.fn(async () => result([row('Host A', 1, 0, 'new')], { warnings: ['a', 'b'] })));
    await user.upload(fileInput(), xlsx());
    await user.click(previewButton());
    expect(await within(card()).findByText('2 things to check')).toBeTruthy();
    expect(within(card()).getByRole('button', { name: 'Import 1 host' })).toBeTruthy();
  });

  it('has nothing to import when every host is unchanged and the order is the same', async () => {
    const { user } = setup(vi.fn(async () => result([row('Host C', 900, 100, 'unchanged')])));
    await user.upload(fileInput(), xlsx());
    await user.click(previewButton());
    const button = (await within(card()).findByRole('button', { name: 'Nothing to import' })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(within(card()).queryByText(/to check/)).toBeNull();
  });

  it('can still be applied when only the order changes', async () => {
    const importList = vi.fn(async (_f: File, dryRun: boolean) => result([row('Host C', 900, 100, 'unchanged')], { applied: !dryRun, reordered: true }));
    const { user } = setup(importList);
    await user.upload(fileInput(), xlsx());
    await user.click(previewButton());
    const button = (await within(card()).findByRole('button', { name: "Apply the file's order" })) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    await user.click(button);
    await waitFor(() => expect(importList).toHaveBeenLastCalledWith(expect.anything(), false));
  });

  it('imports for real after the preview, reports the result and resets the file', async () => {
    const rows = [row('Host A', 1500, 600, 'new'), row('Host B', 800, 0, 'update', { currentRate: 700 })];
    const importList = vi.fn(async (_f: File, dryRun: boolean) => result(rows, { applied: !dryRun }));
    const { user, onImported } = setup(importList);
    const file = xlsx();
    await user.upload(fileInput(), file);
    await user.click(previewButton());
    await user.click(await within(card()).findByRole('button', { name: 'Import 2 hosts' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    expect(importList).toHaveBeenLastCalledWith(file, false);
    expect(within(card()).getByRole('status').textContent).toBe('Imported. 1 added, 1 updated, 0 unchanged.');
    expect(within(card()).queryByRole('button', { name: /Import \d/ })).toBeNull();
    expect(fileInput().files).toHaveLength(0);
    expect(previewButton().disabled).toBe(true);
  });

  it('forgets an earlier preview or result when another file is chosen', async () => {
    const { user } = setup(vi.fn(async () => result([row('Host A', 1, 0, 'new')])));
    await user.upload(fileInput(), xlsx('one.xlsx'));
    await user.click(previewButton());
    await within(card()).findByRole('button', { name: 'Import 1 host' });
    await user.upload(fileInput(), xlsx('two.xlsx'));
    expect(within(card()).queryByRole('button', { name: 'Import 1 host' })).toBeNull();
    await user.click(previewButton());
    await within(card()).findByRole('button', { name: 'Import 1 host' });
    fireEvent.change(fileInput(), { target: { files: [] } });
    await waitFor(() => expect(within(card()).queryByRole('button', { name: 'Import 1 host' })).toBeNull());
    expect(previewButton().disabled).toBe(true);
  });

  it('shows the error when the file cannot be read', async () => {
    const { user } = setup(vi.fn(async () => Promise.reject(new Error('Missing Rate column'))));
    await user.upload(fileInput(), xlsx());
    await user.click(previewButton());
    expect((await within(card()).findByRole('alert')).textContent).toBe('Missing Rate column');
    expect(previewButton().disabled).toBe(false);
  });

  it('does nothing when Preview is submitted without a file', () => {
    const importList = vi.fn();
    setup(importList);
    previewButton().form!.requestSubmit();
    expect(importList).not.toHaveBeenCalled();
  });
});

describe('HostPaymentSchedulePanel', () => {
  const orgApi = api.org('felice');
  const schedule = (count: number, batches: PaymentSchedule['batches']): PaymentSchedule => ({
    weekId: 4,
    label: 'May 2026 W1',
    batchSize: 5,
    batches,
    count,
    total: batches.reduce((s, b) => s + b.total, 0),
  });

  it('says there is nothing to pay when the week has no hosts, and offers no download', async () => {
    mockApi({ 'GET /orgs/felice/weeks/4/host-payment-schedule': schedule(0, []) });
    render(<HostPaymentSchedulePanel api={orgApi} weekId={4} month={{ year: 2026, month: 11, weekNo: 1 }} signature="" />);
    expect(await screen.findByText('Add hosts or promoters to this week to generate a schedule.')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Hosts & promoters payment schedule' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Download .xlsx' })).toBeNull();
    expect(screen.getByText(/each rider cost is separate/)).toBeTruthy();
  });

  it('downloads the hosts tab and opens Google Sheets, separate from the DJs', async () => {
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.getAttribute('href') ?? '');
    });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mockApi({ 'GET /orgs/felice/weeks/4/host-payment-schedule': schedule(0, []) });
    const user = userEvent.setup();
    render(<HostPaymentSchedulePanel api={orgApi} weekId={4} month={{ year: 2026, month: 11, weekNo: 3 }} signature="" />);
    await screen.findByText('Add hosts or promoters to this week to generate a schedule.');
    expect(screen.getByText(/Week 3 of November 2026's host and promoter payment schedule as a tab called "Week 3"/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Download Week 3 and open a new Google Sheet' }));
    await user.click(screen.getByRole('button', { name: 'Download Week 3 and open my Google Sheets' }));
    expect(downloads).toEqual(Array(2).fill('/api/orgs/felice/months/2026-11/host-payment-schedules.xlsx?week=3'));
    expect(open.mock.calls.map((c) => c[0])).toEqual(['https://sheets.new', 'https://docs.google.com/spreadsheets/']);
    expect(screen.getByRole('link', { name: 'Download all of November 2026' }).getAttribute('href')).toBe('/api/orgs/felice/months/2026-11/host-payment-schedules.xlsx');
  });

  it('shows each batch with its total, a download link, and the right words', async () => {
    mockApi({
      'GET /orgs/felice/weeks/4/host-payment-schedule': schedule(6, [
        { batchNo: 1, total: 5000, payments: [1, 2, 3, 4, 5].map((n) => ({ no: n, name: `Host ${n}`, amount: 1000, notes: '' })) },
        { batchNo: 2, total: 900, payments: [{ no: 6, name: 'Host 6', amount: 900, notes: '' }] },
      ]),
    });
    render(<HostPaymentSchedulePanel api={orgApi} weekId={4} month={{ year: 2026, month: 11, weekNo: 1 }} signature="a" />);
    expect(await screen.findByText('Batch 1 of 2')).toBeTruthy();
    expect(screen.getAllByRole('columnheader', { name: 'Host / promoter' })).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Download .xlsx' }).getAttribute('href')).toBe('/api/orgs/felice/weeks/4/host-payment-schedule.xlsx');
    expect(txt(screen.getByRole('row', { name: /Host 6/ }))).toContain(zar(900));
    expect(txt(document.querySelector('.week-total-line'))).toBe(`6 hosts in 2 batches. Total to pay: ${zar(5900)}`);
  });

  it('uses singular wording for one host, and shows an error', async () => {
    mockApi({ 'GET /orgs/felice/weeks/4/host-payment-schedule': schedule(1, [{ batchNo: 1, total: 900, payments: [{ no: 1, name: 'Host 1', amount: 900, notes: '' }] }]) });
    const { unmount } = render(<HostPaymentSchedulePanel api={orgApi} weekId={4} month={{ year: 2026, month: 11, weekNo: 1 }} signature="a" />);
    await screen.findByText('Batch 1 of 1');
    expect(txt(document.querySelector('.week-total-line'))).toBe(`1 host in 1 batch. Total to pay: ${zar(900)}`);
    unmount();
    mockApi({ 'GET /orgs/felice/weeks/4/host-payment-schedule': fail(500, 'Schedule failed') });
    render(<HostPaymentSchedulePanel api={orgApi} weekId={4} month={{ year: 2026, month: 11, weekNo: 1 }} signature="b" />);
    expect((await screen.findByRole('alert')).textContent).toBe('Schedule failed');
  });
});
