import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LoginPage } from '../src/pages/Login.tsx';
import { SUPER, deferred, fail, mockApi } from './helpers.tsx';

const signIn = async (user: ReturnType<typeof userEvent.setup>, name = 'owner', password = 's3cret') => {
  await user.type(screen.getByLabelText('Username'), name);
  await user.type(screen.getByLabelText('Password'), password);
};

describe('LoginPage', () => {
  it('shows only the name and the tag line above a username and a password, both required', () => {
    render(<LoginPage onSignedIn={() => undefined} />);
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('SoireeHQ');
    expect(screen.getByText('Your Central Hub For Flawless Events.')).toBeTruthy();
    expect(screen.queryByText(/budget planner/)).toBeNull();
    const username = screen.getByLabelText('Username') as HTMLInputElement;
    expect(username.required).toBe(true);
    expect(username.autocomplete).toBe('username');
    expect(document.activeElement).toBe(username);
    const password = screen.getByLabelText('Password') as HTMLInputElement;
    expect(password.type).toBe('password');
    expect(password.required).toBe(true);
    expect(password.autocomplete).toBe('current-password');
  });

  it('keeps Sign in disabled until both a username and a password are typed', async () => {
    const user = userEvent.setup();
    render(<LoginPage onSignedIn={() => undefined} />);
    const button = screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await user.type(screen.getByLabelText('Username'), 'owner');
    expect(button.disabled).toBe(true);
    await user.type(screen.getByLabelText('Password'), 'x');
    expect(button.disabled).toBe(false);
    await user.clear(screen.getByLabelText('Username'));
    await user.type(screen.getByLabelText('Username'), '   ');
    expect(button.disabled).toBe(true);
  });

  it('signs in with the username and password and tells the app who signed in', async () => {
    const user = userEvent.setup();
    const mock = mockApi({ 'POST /auth/login': { ok: true, user: SUPER } });
    const onSignedIn = vi.fn();
    render(<LoginPage onSignedIn={onSignedIn} />);
    await signIn(user, '  owner ');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(onSignedIn).toHaveBeenCalledWith(SUPER);
    expect(mock.calls[0]).toMatchObject({ method: 'POST', path: '/auth/login', body: { username: 'owner', password: 's3cret' } });
  });

  it('submits with Enter', async () => {
    const user = userEvent.setup();
    mockApi({ 'POST /auth/login': { ok: true, user: SUPER } });
    const onSignedIn = vi.fn();
    render(<LoginPage onSignedIn={onSignedIn} />);
    await user.type(screen.getByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 's3cret{Enter}');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
  });

  it('shows "Signing in…" and disables the button while waiting', async () => {
    const user = userEvent.setup();
    const pending = deferred<{ ok: true; user: typeof SUPER }>();
    mockApi({ 'POST /auth/login': () => pending.promise.then((r) => r) });
    render(<LoginPage onSignedIn={() => undefined} />);
    await signIn(user, 'owner', 'pw');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const busy = screen.getByRole('button', { name: 'Signing in…' }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    await act(async () => pending.resolve({ ok: true, user: SUPER }));
  });

  it('shows the server message for a wrong password and lets you try again', async () => {
    const user = userEvent.setup();
    mockApi({ 'POST /auth/login': fail(401, 'Incorrect username or password') });
    const onSignedIn = vi.fn();
    render(<LoginPage onSignedIn={onSignedIn} />);
    await signIn(user, 'owner', 'nope');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Incorrect username or password');
    expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(false);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('says so when the account is disabled, or when there have been too many tries', async () => {
    const user = userEvent.setup();
    const mock = mockApi({ 'POST /auth/login': fail(403, 'This account is disabled. Ask an administrator.') });
    render(<LoginPage onSignedIn={() => undefined} />);
    await signIn(user);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/account is disabled/);
    mock.set({ 'POST /auth/login': fail(429, 'Too many sign-in attempts. Try again in 15 minutes.') });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Too many sign-in attempts/));
  });

  it('clears the previous error when trying again', async () => {
    const user = userEvent.setup();
    const mock = mockApi({ 'POST /auth/login': fail(401, 'Incorrect username or password') });
    const onSignedIn = vi.fn();
    render(<LoginPage onSignedIn={onSignedIn} />);
    await signIn(user, 'owner', 'nope');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('alert');
    mock.set({ 'POST /auth/login': { ok: true, user: SUPER } });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
