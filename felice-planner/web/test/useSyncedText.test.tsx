import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useSyncedText } from '../src/lib.ts';

function Field({ saved }: { saved: string }) {
  const [text, setText] = useSyncedText(saved);
  return <input aria-label="field" value={text} onChange={(e) => setText(e.target.value)} />;
}
const value = () => (screen.getByLabelText('field') as HTMLInputElement).value;

describe('useSyncedText', () => {
  it('starts as the saved text', () => {
    render(<Field saved="1000" />);
    expect(value()).toBe('1000');
  });

  it('keeps what is typed when the same saved text is shown again, so nothing puts the old text back', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Field saved="1000" />);
    await user.clear(screen.getByLabelText('field'));
    expect(value()).toBe('');
    rerender(<Field saved="1000" />);
    expect(value()).toBe('');
    await user.type(screen.getByLabelText('field'), '1200');
    expect(value()).toBe('1200');
  });

  it('follows the saved text when it changes from outside, even over what was typed', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Field saved="1000" />);
    await user.type(screen.getByLabelText('field'), '5');
    expect(value()).toBe('10005');
    act(() => rerender(<Field saved="1300" />));
    expect(value()).toBe('1300');
  });
});
