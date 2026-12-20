import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DjImportResult, LineItem } from '../../shared/types.ts';
import type { ItemInput } from '../src/api.ts';
import { CategorySection, type LineActions } from '../src/ItemEditor.tsx';
import { ResidentDjSection } from '../src/ResidentDjs.tsx';
import { lineItem } from './fixtures.ts';
import { cells, xlsx, zar } from './helpers.tsx';

const dj = (id: number, name: string, amount: number, slots?: number) => lineItem({ id, category: 'resident', name, amount, isDj: true, slots });
const MESSAGE = 'Slots must be a whole number from 1 to 14';

function makeActions() {
  return {
    add: vi.fn(async (i: ItemInput) => dj(50, i.name, i.amount, i.slots)),
    update: vi.fn(async (id: number, i: ItemInput) => dj(id, i.name, i.amount, i.slots)),
    remove: vi.fn(async () => undefined),
  } satisfies LineActions;
}

function Section({ initial, actions = makeActions() }: { initial: LineItem[]; actions?: LineActions }) {
  const [items, setItems] = useState(initial);
  return <ResidentDjSection actions={actions} importList={vi.fn()} items={items} onItemsChange={setItems} onImported={vi.fn()} />;
}

const slotsInput = (name: string) => screen.getByLabelText(`Slots for ${name}`) as HTMLInputElement;

describe('slots in the Resident DJs list', () => {
  it('has a Slots column, showing each DJ\'s slots (one when the line has none)', () => {
    render(<Section initial={[dj(1, 'DJ Ann', 700, 3), dj(2, 'DJ Bob', 800)]} />);
    expect(screen.getByRole('columnheader', { name: 'Slots' })).toBeTruthy();
    expect(slotsInput('DJ Ann').value).toBe('3');
    expect(slotsInput('DJ Bob').value).toBe('1');
    expect(screen.getByText(/the nights they play in the week/)).toBeTruthy();
  });

  it('saves a changed slots number when the field is left, keeping the rest of the line', async () => {
    const actions = makeActions();
    render(<Section initial={[dj(1, 'DJ Ann', 700, 3)]} actions={actions} />);
    fireEvent.change(slotsInput('DJ Ann'), { target: { value: '5' } });
    fireEvent.blur(slotsInput('DJ Ann'));
    await waitFor(() => expect(actions.update).toHaveBeenCalledWith(1, { category: 'resident', name: 'DJ Ann', amount: 700, riderCost: undefined, notes: '', slots: 5 }));
    await waitFor(() => expect(slotsInput('DJ Ann').value).toBe('5'));
  });

  it('sends the slots along when something else on the line changes', async () => {
    const actions = makeActions();
    render(<Section initial={[dj(1, 'DJ Ann', 700, 3)]} actions={actions} />);
    fireEvent.change(screen.getByLabelText('Rate for DJ Ann'), { target: { value: '750' } });
    fireEvent.blur(screen.getByLabelText('Rate for DJ Ann'));
    await waitFor(() => expect(actions.update).toHaveBeenCalledWith(1, expect.objectContaining({ amount: 750, slots: 3 })));
  });

  it('does not save when nothing changed', () => {
    const actions = makeActions();
    render(<Section initial={[dj(1, 'DJ Ann', 700, 3), dj(2, 'DJ Bob', 800)]} actions={actions} />);
    fireEvent.blur(slotsInput('DJ Ann'));
    fireEvent.blur(slotsInput('DJ Bob'));
    expect(actions.update).not.toHaveBeenCalled();
  });

  it('refuses slots that are not a whole number from 1 to 14, and says so', async () => {
    const actions = makeActions();
    render(<Section initial={[dj(1, 'DJ Ann', 700, 3)]} actions={actions} />);
    for (const bad of ['0', '15', '2.5', '']) {
      fireEvent.change(slotsInput('DJ Ann'), { target: { value: bad } });
      fireEvent.blur(slotsInput('DJ Ann'));
      expect((await screen.findByRole('alert')).textContent).toBe(MESSAGE);
    }
    expect(actions.update).not.toHaveBeenCalled();
  });

  it('shows the server\'s reason when a change cannot be saved', async () => {
    const actions = makeActions();
    actions.update.mockRejectedValueOnce(new Error('Not today'));
    render(<Section initial={[dj(1, 'DJ Ann', 700, 3)]} actions={actions} />);
    fireEvent.change(slotsInput('DJ Ann'), { target: { value: '4' } });
    fireEvent.blur(slotsInput('DJ Ann'));
    expect((await screen.findByRole('alert')).textContent).toBe('Not today');
  });

  it('follows a change made somewhere else, such as a file import', () => {
    const view = render(<Section initial={[dj(1, 'DJ Ann', 700, 3)]} />);
    expect(slotsInput('DJ Ann').value).toBe('3');
    view.rerender(<ResidentDjSection actions={makeActions()} importList={vi.fn()} items={[dj(1, 'DJ Ann', 700, 6)]} onItemsChange={vi.fn()} onImported={vi.fn()} />);
    expect(slotsInput('DJ Ann').value).toBe('6');
  });

  it('adds a DJ with slots, starting from one, and starts again from one', async () => {
    const user = userEvent.setup();
    const actions = makeActions();
    render(<Section initial={[]} actions={actions} />);
    const add = screen.getByRole('form', { name: 'Add a line to Resident DJs' });
    expect((within(add).getByLabelText('New Resident DJs slots') as HTMLInputElement).value).toBe('1');
    await user.type(within(add).getByLabelText('New Resident DJs name'), 'DJ Neo');
    await user.type(within(add).getByLabelText('New Resident DJs rate'), '650');
    await user.clear(within(add).getByLabelText('New Resident DJs slots'));
    await user.type(within(add).getByLabelText('New Resident DJs slots'), '4');
    await user.click(within(add).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(actions.add).toHaveBeenCalledWith({ category: 'resident', name: 'DJ Neo', amount: 650, riderCost: undefined, notes: '', slots: 4 }));
    await waitFor(() => expect(slotsInput('DJ Neo').value).toBe('4'));
    expect((within(add).getByLabelText('New Resident DJs slots') as HTMLInputElement).value).toBe('1');
  });

  it('will not add a DJ with slots outside 1 to 14', async () => {
    const actions = makeActions();
    render(<Section initial={[]} actions={actions} />);
    const add = screen.getByRole('form', { name: 'Add a line to Resident DJs' });
    fireEvent.change(within(add).getByLabelText('New Resident DJs name'), { target: { value: 'DJ Neo' } });
    fireEvent.change(within(add).getByLabelText('New Resident DJs rate'), { target: { value: '650' } });
    fireEvent.change(within(add).getByLabelText('New Resident DJs slots'), { target: { value: '15' } });
    fireEvent.submit(add);
    expect((await within(add).findByRole('alert')).textContent).toBe(MESSAGE);
    expect(actions.add).not.toHaveBeenCalled();
  });

  it('other categories have no Slots column and no slots field', () => {
    render(<CategorySection actions={makeActions()} category="standard" label="Standard Costs" color="#000" items={[lineItem({ id: 3, category: 'standard', name: 'MC', amount: 100 })]} onItemsChange={vi.fn()} />);
    expect(screen.queryByRole('columnheader', { name: 'Slots' })).toBeNull();
    expect(screen.queryByLabelText(/slots/i)).toBeNull();
  });

  it('an other-category line saves without slots', async () => {
    const actions = makeActions();
    render(<CategorySection actions={actions} category="standard" label="Standard Costs" color="#000" items={[lineItem({ id: 3, category: 'standard', name: 'MC', amount: 100 })]} onItemsChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Amount for MC'), { target: { value: '120' } });
    fireEvent.blur(screen.getByLabelText('Amount for MC'));
    await waitFor(() => expect(actions.update).toHaveBeenCalledWith(3, { category: 'standard', name: 'MC', amount: 120, riderCost: undefined, notes: '', slots: undefined }));
  });
});

describe('slots in a DJ import', () => {
  const result = (): DjImportResult => ({
    applied: false,
    rows: [
      { name: 'DJ Ann', rate: 800, notes: '', slots: 3, status: 'update', currentRate: 700, currentSlots: 2 },
      { name: 'DJ Bob', rate: 500, notes: '', slots: 1, status: 'update', currentRate: 500, currentSlots: 1 },
      { name: 'DJ Cy', rate: 900, notes: '', slots: 4, status: 'new', currentRate: null, currentSlots: null },
    ],
    added: 1,
    updated: 2,
    unchanged: 0,
    total: 2200,
    lumpSum: { count: 0, total: 0 },
    reordered: false,
    warnings: [],
  });

  it('shows the slots of each DJ in the preview, and the slots they have now when they change', async () => {
    const user = userEvent.setup();
    const importList = vi.fn(async () => result());
    render(<ResidentDjSection actions={makeActions()} importList={importList} items={[]} onItemsChange={vi.fn()} onImported={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'Import resident DJs from a file' });
    expect(within(card).getByText(/Slots/, { selector: 'strong' })).toBeTruthy();
    await user.upload(within(card).getByLabelText('File'), xlsx('djs.xlsx'));
    await user.click(within(card).getByRole('button', { name: 'Preview' }));
    expect(await within(card).findByRole('columnheader', { name: 'Slots' })).toBeTruthy();
    expect(cells(within(card).getByRole('row', { name: /DJ Ann/ }))).toEqual(['DJ Ann', zar(800), '3', `Updated (now ${zar(700)}, 2 slots)`]);
    expect(cells(within(card).getByRole('row', { name: /DJ Bob/ }))).toEqual(['DJ Bob', zar(500), '1', `Updated (now ${zar(500)}, 1 slot)`]);
    expect(cells(within(card).getByRole('row', { name: /DJ Cy/ }))).toEqual(['DJ Cy', zar(900), '4', 'Added']);
  });
});
