// What each role is shown: the menu, the pages that open, where they land, the forced password change and the account page.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { CurrentUser, Organisation } from '../../shared/types.ts';
import { App } from '../src/App.tsx';
import { budgetReport, summaryReport, varianceReport } from './fixtures.ts';
import { ADMIN, NORMAL, SUPER, alur, fail, felice, mockApi, signedInAs } from './helpers.tsx';

const viewFelice: Organisation = { ...felice, permission: 'view' };
const fullAlur: Organisation = { ...alur, permission: 'full' };
const empty = { from: '', to: '', rows: [], totals: { slots: 0, weeks: 0, djs: 0, byOrg: {} } };

function mount(url: string, who: CurrentUser, orgs: Organisation[], routes: Record<string, unknown> = {}) {
  const mock = mockApi({
    'GET /auth/me': signedInAs(who),
    'GET /orgs': orgs,
    'POST /auth/logout': { ok: true },
    'GET /admin/users': [],
    'GET /admin/organisations': [felice, alur],
    'GET /backup': {},
    'GET /orgs/felice/reports/summary': summaryReport(),
    'GET /orgs/felice/reports/top': [],
    'GET /orgs/felice/reports/variance': varianceReport(),
    'GET /orgs/felice/reports/allocations': { rows: [], totals: {} },
    'GET /orgs/felice/reports/dj-slots': empty,
    'GET /orgs/felice/reports/resident-bookings': { from: '', to: '', months: [], rows: [], totals: { bookings: 0, paid: 0, byMonth: {} } },
    'GET /orgs/felice/budget': budgetReport(),
    'GET /orgs/alur/reports/summary': summaryReport(),
    'GET /orgs/alur/reports/top': [],
    'GET /orgs/alur/reports/variance': varianceReport(),
    'GET /orgs/alur/reports/allocations': { rows: [], totals: {} },
    'GET /orgs/alur/reports/dj-slots': empty,
    'GET /orgs/alur/reports/resident-bookings': { from: '', to: '', months: [], rows: [], totals: { bookings: 0, paid: 0, byMonth: {} } },
    'GET /orgs/alur/budget': budgetReport(),
    ...routes,
  });
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>,
  );
  return { ...mock, user };
}
const links = (nav: HTMLElement) => within(nav).getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')]);
const here = (pattern: RegExp) => screen.findByRole('heading', { level: 1, name: pattern });

describe('an administrator', () => {
  it('lands on Users, with a menu of administration only: no organisations, no figures', async () => {
    mount('/', ADMIN, []);
    expect(await here(/^Users$/)).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Administration' });
    expect(links(nav)).toEqual([
      ['Users', '/admin/users'],
      ['Organisations', '/admin/organisations'],
      ['Backup & restore', '/backup'],
    ]);
    expect(screen.queryByRole('navigation', { name: 'Organisation' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'All organisations' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Master pages' })).toBeNull();
  });

  it('can open Organisations and Backup & restore', async () => {
    const { user } = mount('/admin/users', ADMIN, []);
    await here(/^Users$/);
    await user.click(screen.getByRole('link', { name: 'Organisations' }));
    expect(await here(/^Organisations$/)).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'Backup & restore' }));
    expect(await here(/^Backup & restore$/)).toBeTruthy();
  });

  it('is sent home from the master pages and from any organisation, whatever the address', async () => {
    for (const url of ['/master', '/master/reports', '/o/felice', '/o/felice/planner', '/somewhere/else']) {
      const view = mount(url, ADMIN, []);
      expect(await here(/^Users$/)).toBeTruthy();
      expect(screen.queryByRole('heading', { name: /Master dashboard/ })).toBeNull();
      document.body.innerHTML = '';
      view.fetch.mockReset();
    }
  });

  it('is shown their name and role, and can sign out', async () => {
    const { user, of } = mount('/', ADMIN, []);
    await here(/^Users$/);
    const box = document.querySelector('.account-box') as HTMLElement;
    expect(box.textContent).toContain('The Keeper');
    expect(box.textContent).toContain('Admin');
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByLabelText('Username')).toBeTruthy();
    expect(of('POST', '/auth/logout')).toHaveLength(1);
  });
});

describe('a normal user', () => {
  it('lands on their only organisation, and the switcher lists only theirs, with no "All organisations"', async () => {
    mount('/', NORMAL, [viewFelice]);
    expect(await here(/Dashboard/)).toBeTruthy();
    const switcher = screen.getByRole('navigation', { name: 'Organisation' });
    expect(links(switcher)).toEqual([['Felice', '/o/felice']]);
    expect(screen.getByRole('navigation', { name: 'Felice pages' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Administration' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Backup & restore' })).toBeNull();
    expect(screen.getByText(/view-only access to Felice/)).toBeTruthy();
  });

  it('with two organisations lands on the first and can switch to the other', async () => {
    const { user } = mount('/', NORMAL, [viewFelice, fullAlur]);
    await here(/Dashboard/);
    expect(links(screen.getByRole('navigation', { name: 'Organisation' }))).toEqual([['Felice', '/o/felice'], ['Alur', '/o/alur']]);
    await user.click(within(screen.getByRole('navigation', { name: 'Organisation' })).getByRole('link', { name: 'Alur' }));
    expect(await screen.findByRole('navigation', { name: 'Alur pages' })).toBeTruthy();
    expect(screen.queryByText(/view-only access/)).toBeNull();
  });

  it('is sent to their own organisation from the master pages, the administration pages and organisations they do not have', async () => {
    for (const url of ['/master', '/master/budget', '/admin/users', '/backup', '/o/alur', '/nowhere']) {
      mount(url, NORMAL, [viewFelice]);
      expect(await screen.findByRole('navigation', { name: 'Felice pages' })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: /Master dashboard/ })).toBeNull();
      expect(screen.queryByRole('heading', { level: 1, name: /^Users$/ })).toBeNull();
      document.body.innerHTML = '';
    }
  });

  it('with no organisations yet is told to ask an administrator, and has nothing else to open', async () => {
    mount('/', NORMAL, []);
    expect(await here(/Nothing to show yet/)).toBeTruthy();
    expect(screen.getByText(/Ask an administrator/)).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Master pages' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Compare' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Your account' })).toBeTruthy();
  });
});

describe('a super user', () => {
  it('lands on the master dashboard and sees every organisation, but nothing of administration', async () => {
    mount('/', SUPER, [felice, alur]);
    expect(await here(/Master dashboard/)).toBeTruthy();
    expect(links(screen.getByRole('navigation', { name: 'Organisation' }))).toEqual([['All organisations', '/master'], ['Felice', '/o/felice'], ['Alur', '/o/alur']]);
    expect(screen.queryByRole('navigation', { name: 'Administration' })).toBeNull();
  });

  it('is sent home from the administration pages, and Backup & restore is not theirs either', async () => {
    for (const url of ['/admin/users', '/admin/organisations', '/backup']) {
      mount(url, SUPER, [felice, alur]);
      expect(await here(/Master dashboard/)).toBeTruthy();
      document.body.innerHTML = '';
    }
  });
});

describe('a company\'s own link colour', () => {
  it('is set on the page inside the company, and only there', async () => {
    const blue: Organisation = { ...felice, linkColor: '#1d4ed8' };
    const { user } = mount('/o/felice', SUPER, [blue, alur]);
    await here(/Dashboard/);
    const shell = document.querySelector('.shell') as HTMLElement;
    expect(shell.style.getPropertyValue('--link')).toBe('#1d4ed8');
    expect(shell.style.getPropertyValue('--org')).toBe(felice.color);
    await user.click(within(screen.getByRole('navigation', { name: 'Organisation' })).getByRole('link', { name: 'Alur' }));
    await screen.findByRole('navigation', { name: 'Alur pages' });
    expect(document.querySelector('.shell')!.getAttribute('style')).not.toContain('--link');
  });
});

describe('a temporary password', () => {
  const temporary = { ...NORMAL, mustChangePassword: true };

  it('is replaced before anything else: no menu, no pages, only the choice of a new password', async () => {
    mount('/o/felice', temporary, [felice]);
    expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeTruthy();
    expect(screen.getByText(/Hello Sam/)).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(document.getElementById('sidebar')).toBeNull();
  });

  it('changing it opens the app, on the right home page', async () => {
    const { user, of } = mount('/', temporary, [felice], { 'POST /auth/password': { ok: true, user: NORMAL } });
    await user.type(await screen.findByLabelText('Current password'), 'the-temporary-one');
    await user.type(screen.getByLabelText('New password'), 'my-own-long-passphrase');
    await user.type(screen.getByLabelText('New password again'), 'my-own-long-passphrase');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('navigation', { name: 'Felice pages' })).toBeTruthy();
    expect(of('POST', '/auth/password')[0]!.body).toEqual({ currentPassword: 'the-temporary-one', newPassword: 'my-own-long-passphrase' });
  });

  it('can sign out instead', async () => {
    const { user, of } = mount('/', temporary, [felice]);
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByLabelText('Username')).toBeTruthy();
    expect(of('POST', '/auth/logout')).toHaveLength(1);
  });
});

describe('your account', () => {
  async function open() {
    const mock = mount('/account', NORMAL, [felice]);
    await here(/Your account/);
    return mock;
  }
  const fill = async (user: ReturnType<typeof userEvent.setup>, current: string, next: string, again: string) => {
    await user.type(screen.getByLabelText('Current password'), current);
    await user.type(screen.getByLabelText('New password'), next);
    await user.type(screen.getByLabelText('New password again'), again);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
  };

  it('shows who you are', async () => {
    await open();
    const facts = screen.getByRole('region', { name: 'Signed in as' });
    expect(facts.textContent).toContain('Sam');
    expect(facts.textContent).toContain('sam');
    expect(facts.textContent).toContain('Normal user');
  });

  it('is reached from the menu of every role', async () => {
    for (const [who, orgs] of [[SUPER, [felice]], [ADMIN, []], [NORMAL, [felice]]] as const) {
      const { user } = mount('/', who, [...orgs]);
      await screen.findByRole('link', { name: 'Your account' });
      await user.click(screen.getByRole('link', { name: 'Your account' }));
      expect(await here(/Your account/)).toBeTruthy();
      document.body.innerHTML = '';
    }
  });

  it('will not send a password that is too short or that does not match', async () => {
    const { user, of } = await open();
    await fill(user, 'old-password-1', 'short', 'short');
    expect((await screen.findByRole('alert')).textContent).toMatch(/at least 12 characters/);
    await user.clear(screen.getByLabelText('New password'));
    await user.clear(screen.getByLabelText('New password again'));
    await user.type(screen.getByLabelText('New password'), 'a-long-enough-one');
    await user.type(screen.getByLabelText('New password again'), 'a-long-enough-two');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/not the same/);
    expect(of('POST', '/auth/password')).toHaveLength(0);
  });

  it('changes the password, says so, and empties the boxes', async () => {
    const { user, of, set } = await open();
    set({ 'POST /auth/password': { ok: true, user: NORMAL } });
    await fill(user, 'old-password-1', 'a-brand-new-passphrase', 'a-brand-new-passphrase');
    expect((await screen.findByText('Your password has been changed.')).textContent).toBeTruthy();
    expect(of('POST', '/auth/password')[0]!.body).toEqual({ currentPassword: 'old-password-1', newPassword: 'a-brand-new-passphrase' });
    expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('New password') as HTMLInputElement).value).toBe('');
  });

  it('shows what the server says when the current password is wrong', async () => {
    const { user, set } = await open();
    set({ 'POST /auth/password': fail(400, 'The current password is not right') });
    await fill(user, 'wrong-password-1', 'a-brand-new-passphrase', 'a-brand-new-passphrase');
    expect((await screen.findByRole('alert')).textContent).toBe('The current password is not right');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Change password' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText('Your password has been changed.')).toBeNull();
  });
});
