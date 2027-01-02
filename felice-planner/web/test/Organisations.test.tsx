import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Organisation } from '../../shared/types.ts';
import { OrganisationsPage } from '../src/pages/Organisations.tsx';
import { alur, deferred, fail, felice, mockApi } from './helpers.tsx';

const moon: Organisation = { id: 3, slug: 'moonlight', name: 'Moonlight', color: '#1f3a5f', linkColor: '#0b5cad', hasLogo: true, logoVersion: 4 };
const ORGS: Organisation[] = [{ ...felice, linkColor: '#1d4ed8' }, alur, moon];

afterEach(() => vi.restoreAllMocks());

function open(routes: Record<string, unknown> = {}) {
  const mock = mockApi({ 'GET /admin/organisations': ORGS, ...routes });
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <OrganisationsPage />
    </MemoryRouter>,
  );
  return { ...mock, user };
}
const item = (name: string) => screen.getByText(name).closest('li')!;
const png = (size = 100, name = 'logo.png') => new File([new Uint8Array(size)], name, { type: 'image/png' });

describe('the list of organisations', () => {
  it('shows "Loading…", then each company with its logo, colours and what can be done to it', async () => {
    const pending = deferred<Organisation[]>();
    open({ 'GET /admin/organisations': () => pending.promise.then((o) => o) });
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    pending.resolve(ORGS);
    await screen.findByText('Moonlight');
    expect(item('Felice').textContent).toContain('Colour #b91c1c');
    expect(item('Felice').textContent).toContain('Links #1d4ed8');
    expect(item('Alur').textContent).not.toContain('Links');
    // the bundled logos show for Felice and Alur; an uploaded one is fetched from the server and versioned
    expect(within(item('Felice')).getByRole('img', { name: 'Felice logo' })).toBeTruthy();
    expect(within(item('Moonlight')).getByRole('img', { name: 'Moonlight logo' }).querySelector('img')!.getAttribute('src')).toBe('/api/orgs/moonlight/logo?v=4');
    expect(within(item('Moonlight')).getByRole('img', { name: 'Moonlight logo' }).className).toContain('light');
    expect(within(item('Moonlight')).getByRole('button', { name: 'Remove the logo of Moonlight' })).toBeTruthy();
    expect(within(item('Moonlight')).getByText('Change logo')).toBeTruthy();
    expect(within(item('Felice')).queryByRole('button', { name: /Remove the logo/ })).toBeNull();
    expect(within(item('Felice')).getByText('Upload logo')).toBeTruthy();
  });

  it('shows why the list could not be loaded', async () => {
    open({ 'GET /admin/organisations': fail(500, 'Organisations unavailable') });
    expect((await screen.findByRole('alert')).textContent).toBe('Organisations unavailable');
  });
});

describe('adding an organisation', () => {
  it('opens a form with a starting colour and no link colour; Cancel closes it', async () => {
    const { user } = open();
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Add organisation' }));
    expect(screen.getByRole('heading', { name: 'Add an organisation' })).toBeTruthy();
    expect((screen.getByLabelText('Brand colour') as HTMLInputElement).value).toBe('#1f3a5f');
    expect(screen.queryByLabelText('Link colour')).toBeNull();
    expect(screen.getByText(/upload a logo from the list/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Add an organisation' })).toBeNull();
  });

  it('sends the name and colour (no link colour unless asked for), then loads the list again', async () => {
    const { user, of } = open({ 'POST /admin/organisations': { ...moon, id: 4, slug: 'new-co', name: 'New Co', hasLogo: false } });
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Add organisation' }));
    await user.type(screen.getByLabelText('Company name'), '  New Co ');
    fireEvent.change(screen.getByLabelText('Brand colour'), { target: { value: '#7a1f3d' } });
    await user.click(document.querySelector('.org-form button[type=submit]')!);
    await waitFor(() => expect(of('POST', '/admin/organisations')).toHaveLength(1));
    expect(of('POST', '/admin/organisations')[0]!.body).toEqual({ name: 'New Co', color: '#7a1f3d', linkColor: '' });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Add an organisation' })).toBeNull());
    expect(of('GET', '/admin/organisations')).toHaveLength(2);
  });

  it('a link colour is sent only while its box is ticked', async () => {
    const { user, of } = open({ 'POST /admin/organisations': moon });
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Add organisation' }));
    await user.type(screen.getByLabelText('Company name'), 'Linked');
    await user.click(screen.getByLabelText('Use a different colour for links'));
    fireEvent.change(screen.getByLabelText('Link colour'), { target: { value: '#0a4d8c' } });
    const preview = screen.getByLabelText('Preview');
    expect(preview.style.getPropertyValue('--link')).toBe('#0a4d8c');
    await user.click(document.querySelector('.org-form button[type=submit]')!);
    await waitFor(() => expect(of('POST', '/admin/organisations')).toHaveLength(1));
    expect(of('POST', '/admin/organisations')[0]!.body).toMatchObject({ name: 'Linked', linkColor: '#0a4d8c' });
  });

  it('the preview follows the colour chosen, and has no link colour when none is wanted', async () => {
    const { user } = open();
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Add organisation' }));
    const preview = screen.getByLabelText('Preview');
    expect(preview.style.getPropertyValue('--org')).toBe('#1f3a5f');
    expect(preview.style.getPropertyValue('--link')).toBe('');
    fireEvent.change(screen.getByLabelText('Brand colour'), { target: { value: '#004400' } });
    expect(preview.style.getPropertyValue('--org')).toBe('#004400');
    await user.click(within(preview).getByRole('link', { name: 'A link' }));
    expect(screen.getByRole('heading', { name: 'Add an organisation' })).toBeTruthy();
  });

  it('keeps the form open with the server\'s reason (for example a colour that is too light)', async () => {
    const { user } = open({ 'POST /admin/organisations': fail(400, 'That colour is too light for white text on it. Choose a darker colour.') });
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Add organisation' }));
    await user.type(screen.getByLabelText('Company name'), 'Pale');
    await user.click(document.querySelector('.org-form button[type=submit]')!);
    expect((await screen.findAllByRole('alert')).at(-1)!.textContent).toMatch(/too light/);
    expect(screen.getByRole('heading', { name: 'Add an organisation' })).toBeTruthy();
    expect((document.querySelector('.org-form button[type=submit]') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('changing an organisation', () => {
  it('starts from its name and colours, and saves the changes (a cleared link colour is sent as empty)', async () => {
    const { user, of } = open({ 'PUT /admin/organisations/3': moon });
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Edit Moonlight' }));
    expect(screen.getByRole('heading', { name: 'Change Moonlight' })).toBeTruthy();
    expect((screen.getByLabelText('Company name') as HTMLInputElement).value).toBe('Moonlight');
    expect((screen.getByLabelText('Brand colour') as HTMLInputElement).value).toBe('#1f3a5f');
    expect((screen.getByLabelText('Use a different colour for links') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Link colour') as HTMLInputElement).value).toBe('#0b5cad');
    expect(screen.queryByText(/upload a logo from the list/)).toBeNull();
    await user.clear(screen.getByLabelText('Company name'));
    await user.type(screen.getByLabelText('Company name'), 'Moonlight Events');
    await user.click(screen.getByLabelText('Use a different colour for links'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(of('PUT', '/admin/organisations/3')).toHaveLength(1));
    expect(of('PUT', '/admin/organisations/3')[0]!.body).toEqual({ name: 'Moonlight Events', color: '#1f3a5f', linkColor: '' });
  });

  it('a company without a link colour starts with the box unticked', async () => {
    const { user } = open();
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Edit Alur' }));
    expect((screen.getByLabelText('Use a different colour for links') as HTMLInputElement).checked).toBe(false);
  });
});

describe('deleting an organisation', () => {
  it('needs the name typed before the button works, then sends it and says where the saved copy is', async () => {
    const { user, of } = open({ 'DELETE /admin/organisations/3': { safetyCopy: 'before-delete-moonlight-2026.db' } });
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Delete Moonlight' }));
    expect(screen.getByRole('heading', { name: 'Delete Moonlight' })).toBeTruthy();
    expect(screen.getByText(/permanently deletes/).textContent).toMatch(/weeks, costs, riders/);
    const button = screen.getByRole('button', { name: 'Delete Moonlight for good' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await user.type(screen.getByLabelText('Type Moonlight to confirm'), 'moonlight');
    expect(button.disabled).toBe(true);
    await user.clear(screen.getByLabelText('Type Moonlight to confirm'));
    await user.type(screen.getByLabelText('Type Moonlight to confirm'), ' Moonlight ');
    expect(button.disabled).toBe(false);
    await user.click(button);
    const note = await screen.findByText(/was deleted/);
    expect(note.closest('div')!.textContent).toMatch(/before-delete-moonlight-2026\.db/);
    expect(of('DELETE', '/admin/organisations/3')[0]!.body).toEqual({ confirmName: 'Moonlight' });
    expect(screen.queryByRole('heading', { name: 'Delete Moonlight' })).toBeNull();
    await waitFor(() => expect(of('GET', '/admin/organisations')).toHaveLength(2));
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/was deleted/)).toBeNull();
  });

  it('Cancel closes it without sending anything', async () => {
    const { user, calls } = open();
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Delete Alur' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Delete Alur' })).toBeNull();
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('shows the server\'s reason and lets you try again', async () => {
    const { user } = open({ 'DELETE /admin/organisations/2': fail(400, 'Type the name of the organisation (Alur) to confirm') });
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Delete Alur' }));
    await user.type(screen.getByLabelText('Type Alur to confirm'), 'Alur');
    await user.click(screen.getByRole('button', { name: 'Delete Alur for good' }));
    expect((await screen.findAllByRole('alert')).at(-1)!.textContent).toMatch(/Type the name/);
    expect((screen.getByRole('button', { name: 'Delete Alur for good' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('is not offered for the only organisation there is', async () => {
    open({ 'GET /admin/organisations': [moon] });
    await screen.findByText('Moonlight');
    expect(screen.queryByRole('button', { name: /^Delete / })).toBeNull();
  });
});

describe('logos', () => {
  it('uploading sends the file, and the list is loaded again', async () => {
    const { user, of } = open({ 'PUT /admin/organisations/2/logo': alur });
    await screen.findByText('Moonlight');
    const file = png(500);
    await user.upload(screen.getByLabelText('Logo file for Alur'), file);
    await waitFor(() => expect(of('PUT', '/admin/organisations/2/logo')).toHaveLength(1));
    expect(of('PUT', '/admin/organisations/2/logo')[0]!.body).toBe(file);
    await waitFor(() => expect(of('GET', '/admin/organisations')).toHaveLength(2));
  });

  it('a file over 1 MB is not sent, and the message says why', async () => {
    const { user, of } = open();
    await screen.findByText('Moonlight');
    await user.upload(screen.getByLabelText('Logo file for Alur'), png(1024 * 1024 + 1));
    expect((await screen.findByRole('alert')).textContent).toBe('The logo must be 1 MB or smaller');
    expect(of('PUT', '/admin/organisations/2/logo')).toHaveLength(0);
  });

  it('shows what the server says about a file it does not accept, and a good upload afterwards clears it', async () => {
    const { user, set } = open({ 'PUT /admin/organisations/2/logo': fail(400, 'The logo must be a PNG, JPEG or WebP image') });
    await screen.findByText('Moonlight');
    await user.upload(screen.getByLabelText('Logo file for Alur'), png(10, 'not-really.png'));
    expect((await screen.findByRole('alert')).textContent).toBe('The logo must be a PNG, JPEG or WebP image');
    set({ 'PUT /admin/organisations/2/logo': alur });
    await user.upload(screen.getByLabelText('Logo file for Alur'), png(10));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('removing asks first', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    const { user, of } = open({ 'DELETE /admin/organisations/3/logo': { ...moon, hasLogo: false } });
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Remove the logo of Moonlight' }));
    expect(confirm.mock.calls[0]![0]).toBe('Remove the logo of Moonlight?');
    expect(of('DELETE', '/admin/organisations/3/logo')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Remove the logo of Moonlight' }));
    await waitFor(() => expect(of('DELETE', '/admin/organisations/3/logo')).toHaveLength(1));
    await waitFor(() => expect(of('GET', '/admin/organisations')).toHaveLength(2));
  });

  it('shows the server\'s reason when removing fails', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { user } = open({ 'DELETE /admin/organisations/3/logo': fail(404, 'Organisation not found') });
    await screen.findByText('Moonlight');
    await user.click(screen.getByRole('button', { name: 'Remove the logo of Moonlight' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Organisation not found');
  });

  it('choosing nothing does nothing', async () => {
    const { user, calls } = open();
    await screen.findByText('Moonlight');
    fireEvent.change(screen.getByLabelText('Logo file for Alur'), { target: { files: [] } });
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });
});
