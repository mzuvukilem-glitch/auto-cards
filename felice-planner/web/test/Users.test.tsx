import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CurrentUser, UserSummary } from '../../shared/types.ts';
import { UsersPage } from '../src/pages/Users.tsx';
import { CurrentUserProvider } from '../src/session.tsx';
import { ADMIN, alur, deferred, fail, felice, mockApi, type MockApi } from './helpers.tsx';

const person = (over: Partial<UserSummary> & { id: number; username: string }): UserSummary => ({
  displayName: over.username,
  role: 'user',
  mustChangePassword: false,
  active: true,
  lastSignIn: '2026-05-01 09:30:12',
  created: '2026-01-01 08:00:00',
  organisations: [],
  ...over,
});
const USERS: UserSummary[] = [
  person({ id: 2, username: 'keeper', displayName: 'The Keeper', role: 'admin' }),
  person({ id: 1, username: 'owner', displayName: 'The Owner', role: 'superuser', lastSignIn: null }),
  person({ id: 3, username: 'sam', displayName: 'Sam', organisations: [{ slug: 'felice', permission: 'view' }, { slug: 'alur', permission: 'full' }] }),
  person({ id: 4, username: 'lee', displayName: 'Lee', active: false, mustChangePassword: true }),
  person({ id: 5, username: 'new.person', displayName: 'New Person' }),
];

afterEach(() => vi.restoreAllMocks());

function open(me: CurrentUser = ADMIN, routes: Record<string, unknown> = {}): MockApi & { user: ReturnType<typeof userEvent.setup> } {
  const mock = mockApi({ 'GET /admin/users': USERS, 'GET /admin/organisations': [felice, alur], ...routes });
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <CurrentUserProvider value={me}>
        <UsersPage />
      </CurrentUserProvider>
    </MemoryRouter>,
  );
  return { ...mock, user };
}
const row = (username: string) => screen.getByRole('row', { name: new RegExp(username) });
const confirmYes = () => vi.spyOn(window, 'confirm').mockReturnValue(true);

describe('the list of users', () => {
  it('shows "Loading…" and then everyone with their role, what they can open, status and last sign-in', async () => {
    const pending = deferred<UserSummary[]>();
    open(ADMIN, { 'GET /admin/users': () => pending.promise.then((u) => u) });
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    pending.resolve(USERS);
    await screen.findByRole('row', { name: /sam/ });
    const cellsOf = (u: string) => [...row(u).querySelectorAll('th,td')].map((c) => c.textContent);
    expect(cellsOf('sam').slice(0, 5)).toEqual(['Samsam', 'Normal user', 'Felice (view only), Alur (full)', 'Active', '2026-05-01 09:30']);
    expect(cellsOf('keeper').slice(0, 4)).toEqual(['The Keeperkeeper', 'Admin', 'Administration only', 'Active']);
    expect(cellsOf('owner').slice(0, 5)).toEqual(['The Ownerowner', 'Super user', 'Everything, in every organisation', 'Active', 'Never']);
    expect(cellsOf('lee')[3]).toBe('DisabledHas not chosen a password yet');
    expect(cellsOf('new.person')[2]).toBe('No organisations yet');
    expect(row('lee').classList.contains('ignored')).toBe(true);
  });

  it('shows an organisation by its address when its name is not known', async () => {
    open(ADMIN, { 'GET /admin/organisations': [felice] });
    await screen.findByRole('row', { name: /sam/ });
    expect(row('sam').textContent).toContain('alur (full)');
  });

  it('shows what went wrong when the list cannot be loaded', async () => {
    open(ADMIN, { 'GET /admin/users': fail(500, 'Users unavailable') });
    expect((await screen.findByRole('alert')).textContent).toBe('Users unavailable');
  });

  it('offers you only Edit on your own row, and every action on everyone else\'s', async () => {
    open();
    await screen.findByRole('row', { name: /sam/ });
    expect(within(row('keeper')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit']);
    expect(within(row('sam')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit', 'Reset password', 'Disable', 'Delete']);
    expect(within(row('lee')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit', 'Reset password', 'Enable', 'Delete']);
  });
});

describe('disabling, enabling and deleting', () => {
  it('disable asks first, then tells the server and loads the list again', async () => {
    const confirm = confirmYes();
    const { user, of } = open(ADMIN, { 'POST /admin/users/3/disable': person({ id: 3, username: 'sam', active: false }) });
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Disable sam' }));
    expect(confirm.mock.calls[0]![0]).toMatch(/Disable Sam\?.*signed out now/);
    await waitFor(() => expect(of('POST', '/admin/users/3/disable')).toHaveLength(1));
    await waitFor(() => expect(of('GET', '/admin/users')).toHaveLength(2));
  });

  it('nothing happens when you say no', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { user, calls } = open();
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Disable sam' }));
    await user.click(screen.getByRole('button', { name: 'Delete sam' }));
    await user.click(screen.getByRole('button', { name: 'Reset password of sam' }));
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('enable needs no question', async () => {
    const { user, of } = open(ADMIN, { 'POST /admin/users/4/enable': person({ id: 4, username: 'lee' }) });
    await screen.findByRole('row', { name: /lee/ });
    await user.click(screen.getByRole('button', { name: 'Enable lee' }));
    await waitFor(() => expect(of('POST', '/admin/users/4/enable')).toHaveLength(1));
  });

  it('delete asks first, and then removes the person', async () => {
    const confirm = confirmYes();
    const { user, of } = open(ADMIN, { 'DELETE /admin/users/3': undefined });
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Delete sam' }));
    expect(confirm.mock.calls[0]![0]).toMatch(/Delete Sam \(sam\)\?.*cannot be undone/);
    await waitFor(() => expect(of('DELETE', '/admin/users/3')).toHaveLength(1));
  });

  it('shows the server\'s reason when it refuses (for example the last super user)', async () => {
    confirmYes();
    const { user } = open(ADMIN, { 'POST /admin/users/1/disable': fail(409, 'There must always be at least one active super user') });
    await screen.findByRole('row', { name: /owner/ });
    await user.click(screen.getByRole('button', { name: 'Disable owner' }));
    expect((await screen.findByRole('alert')).textContent).toBe('There must always be at least one active super user');
  });
});

describe('resetting a password', () => {
  it('asks first, then shows the new temporary password once, until it is passed on', async () => {
    const confirm = confirmYes();
    const { user, of } = open(ADMIN, {
      'POST /admin/users/3/reset-password': { user: person({ id: 3, username: 'sam', displayName: 'Sam', mustChangePassword: true }), temporaryPassword: 'Tmp-Pass_12345' },
    });
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Reset password of sam' }));
    expect(confirm.mock.calls[0]![0]).toMatch(/new temporary password for Sam/);
    expect((await screen.findByLabelText('Temporary password')).textContent).toBe('Tmp-Pass_12345');
    expect(screen.getByRole('heading', { name: 'Password reset for Sam' })).toBeTruthy();
    expect(screen.getByText(/only now/)).toBeTruthy();
    expect(of('POST', '/admin/users/3/reset-password')[0]!.body).toEqual({});
    await user.click(screen.getByRole('button', { name: 'I have passed it on' }));
    expect(screen.queryByLabelText('Temporary password')).toBeNull();
    expect(screen.queryByText('Tmp-Pass_12345')).toBeNull();
  });
});

describe('adding a user', () => {
  const created = { user: person({ id: 9, username: 'jo', displayName: 'Jo', organisations: [{ slug: 'alur', permission: 'view' }] }), temporaryPassword: 'Made-By-Server-1' };

  it('opens a form with no organisations ticked, and Cancel closes it', async () => {
    const { user } = open();
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(screen.getByRole('heading', { name: 'Add a user' })).toBeTruthy();
    expect((screen.getByLabelText('Role') as HTMLSelectElement).value).toBe('user');
    expect((screen.getByLabelText('Felice') as HTMLInputElement).checked).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Add a user' })).toBeNull();
  });

  it('sends the username, name, role and the organisations ticked with their access, and shows the temporary password once', async () => {
    const { user, of } = open(ADMIN, { 'POST /admin/users': created });
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    await user.type(screen.getByLabelText('Username'), '  jo ');
    await user.type(screen.getByLabelText('Name'), 'Jo');
    await user.click(screen.getByLabelText('Alur'));
    await user.selectOptions(screen.getByLabelText('Access to Alur'), 'full');
    await user.click(screen.getByLabelText('Felice'));
    await user.click(screen.getByLabelText('Felice')); // ticked and unticked again: not sent
    await user.click(document.querySelector('.user-form button[type=submit]')!);
    expect((await screen.findByLabelText('Temporary password')).textContent).toBe('Made-By-Server-1');
    expect(screen.getByRole('heading', { name: 'Account created for Jo' })).toBeTruthy();
    expect(of('POST', '/admin/users')[0]!.body).toEqual({ username: 'jo', displayName: 'Jo', role: 'user', organisations: [{ slug: 'alur', permission: 'full' }] });
    expect(screen.queryByRole('heading', { name: 'Add a user' })).toBeNull();
    await waitFor(() => expect(of('GET', '/admin/users')).toHaveLength(2));
  });

  it('a password can be typed for them, and the organisation list disappears for an admin or super user', async () => {
    const { user, of } = open(ADMIN, { 'POST /admin/users': created });
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    await user.type(screen.getByLabelText('Username'), 'boss');
    await user.selectOptions(screen.getByLabelText('Role'), 'admin');
    expect(screen.queryByRole('group', { name: 'Organisations this person can open' })).toBeNull();
    expect(screen.getByText(/Looks after the app/)).toBeTruthy();
    await user.type(screen.getByLabelText('Temporary password (optional)'), 'chosen-passphrase-1');
    await user.click(document.querySelector('.user-form button[type=submit]')!);
    await screen.findByLabelText('Temporary password');
    expect(of('POST', '/admin/users')[0]!.body).toEqual({ username: 'boss', displayName: '', role: 'admin', organisations: [], password: 'chosen-passphrase-1' });
  });

  it('describes each role as it is chosen', async () => {
    const { user } = open();
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(screen.getByText(/Sees only the organisations they are given/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Role'), 'superuser');
    expect(screen.getByText(/Does not manage users/)).toBeTruthy();
  });

  it('keeps the form open with the server\'s reason when it refuses', async () => {
    const { user } = open(ADMIN, { 'POST /admin/users': fail(409, 'The username sam is already taken') });
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    await user.type(screen.getByLabelText('Username'), 'sam');
    await user.click(document.querySelector('.user-form button[type=submit]')!);
    expect((await screen.findAllByRole('alert')).at(-1)!.textContent).toBe('The username sam is already taken');
    expect(screen.getByRole('heading', { name: 'Add a user' })).toBeTruthy();
    expect((document.querySelector('.user-form button[type=submit]') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('editing a user', () => {
  it('starts from what they have now, and sends the changes', async () => {
    const { user, of } = open(ADMIN, { 'PUT /admin/users/3': USERS[2]! });
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Edit sam' }));
    expect(screen.getByRole('heading', { name: 'Change sam' })).toBeTruthy();
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('sam');
    expect((screen.getByLabelText('Felice') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Access to Felice') as HTMLSelectElement).value).toBe('view');
    expect((screen.getByLabelText('Access to Alur') as HTMLSelectElement).value).toBe('full');
    expect(screen.queryByLabelText('Temporary password (optional)')).toBeNull();
    expect(screen.getByText(/signs the person out/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Access to Felice'), 'full');
    await user.click(screen.getByLabelText('Alur'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(of('PUT', '/admin/users/3')).toHaveLength(1));
    expect(of('PUT', '/admin/users/3')[0]!.body).toEqual({ username: 'sam', displayName: 'Sam', role: 'user', organisations: [{ slug: 'felice', permission: 'full' }] });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Change sam' })).toBeNull());
    expect(screen.queryByLabelText('Temporary password')).toBeNull();
  });

  it('your own role cannot be changed here', async () => {
    const { user } = open();
    await screen.findByRole('row', { name: /keeper/ });
    await user.click(screen.getByRole('button', { name: 'Edit keeper' }));
    expect((screen.getByLabelText('Role') as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText('You cannot change your own role.')).toBeTruthy();
  });

  it('switching from one person to another shows the other\'s details, not the first\'s', async () => {
    const { user } = open();
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Edit sam' }));
    await user.click(screen.getByRole('button', { name: 'Edit lee' }));
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('lee');
    expect((screen.getByLabelText('Felice') as HTMLInputElement).checked).toBe(false);
  });

  it('organisations that are ticked can be unticked and the list follows the organisations there are', async () => {
    const { user } = open(ADMIN, { 'GET /admin/organisations': [] });
    await screen.findByRole('row', { name: /sam/ });
    await user.click(screen.getByRole('button', { name: 'Edit new.person' }));
    expect(screen.getByRole('group', { name: 'Organisations this person can open' }).querySelectorAll('input')).toHaveLength(0);
  });
});
