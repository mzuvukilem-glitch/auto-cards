import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.tsx';
import { EDGE_ZONE, NARROW_QUERY, SWIPE_DISTANCE, useEdgeSwipe, useMediaQuery } from '../src/responsive.ts';
import { ORGS, SUPER, mockApi, signedInAs } from './helpers.tsx';

/** A screen whose width the test controls. `set` is what turning the phone or resizing the window does. */
function screenWidth(narrow: boolean) {
  const listeners = new Set<() => void>();
  const state = { narrow };
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return query === NARROW_QUERY ? state.narrow : false;
    },
    media: query,
    addEventListener: (_type: string, l: () => void) => listeners.add(l),
    removeEventListener: (_type: string, l: () => void) => listeners.delete(l),
  }));
  return {
    set(value: boolean) {
      state.narrow = value;
      act(() => listeners.forEach((l) => l()));
    },
    listeners: () => listeners.size,
  };
}

const touch = (x: number, y = 300) => ({ clientX: x, clientY: y });
const swipe = (from: [number, number], to: [number, number]) => {
  fireEvent.touchStart(document, { touches: [touch(...from)] });
  fireEvent.touchEnd(document, { changedTouches: [touch(...to)] });
};

describe('useMediaQuery', () => {
  function Probe() {
    return <p>{useMediaQuery(NARROW_QUERY) ? 'narrow' : 'wide'}</p>;
  }
  it('says whether the screen matches, follows changes, and stops listening when it goes away', () => {
    const w = screenWidth(true);
    const { unmount } = render(<Probe />);
    expect(screen.getByText('narrow')).toBeTruthy();
    expect(w.listeners()).toBe(1);
    w.set(false);
    expect(screen.getByText('wide')).toBeTruthy();
    unmount();
    expect(w.listeners()).toBe(0);
  });
});

describe('useEdgeSwipe', () => {
  function Probe({ enabled = true, open = false, onOpen, onClose }: { enabled?: boolean; open?: boolean; onOpen: () => void; onClose: () => void }) {
    useEdgeSwipe({ enabled, open, onOpen, onClose });
    return null;
  }
  const setup = (props: { enabled?: boolean; open?: boolean } = {}) => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const view = render(<Probe {...props} onOpen={onOpen} onClose={onClose} />);
    return { onOpen, onClose, ...view };
  };

  it('a swipe to the right from the left edge opens the menu', () => {
    const { onOpen, onClose } = setup();
    swipe([EDGE_ZONE, 300], [EDGE_ZONE + SWIPE_DISTANCE, 310]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a swipe that starts anywhere else, is too short, or is mostly up or down does nothing', () => {
    const { onOpen, onClose } = setup();
    swipe([EDGE_ZONE + 1, 300], [300, 300]); // starts away from the edge
    swipe([5, 300], [5 + SWIPE_DISTANCE - 1, 300]); // too short
    swipe([5, 300], [5 + SWIPE_DISTANCE + 20, 300 + SWIPE_DISTANCE * 2]); // mostly down
    swipe([5, 300], [5 + SWIPE_DISTANCE, 300 - 41]); // sideways, but not by 1.5 times as much as up
    expect(onOpen).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a swipe to the left from the edge, or to the right when open, does nothing', () => {
    const closed = setup();
    swipe([EDGE_ZONE, 300], [EDGE_ZONE - SWIPE_DISTANCE - 5, 300]);
    expect(closed.onOpen).not.toHaveBeenCalled();
    expect(closed.onClose).not.toHaveBeenCalled();
    closed.unmount();
    const open = setup({ open: true });
    swipe([100, 300], [100 + SWIPE_DISTANCE + 5, 300]);
    expect(open.onOpen).not.toHaveBeenCalled();
    expect(open.onClose).not.toHaveBeenCalled();
  });

  it('when open, a swipe to the left from anywhere closes the menu', () => {
    const { onOpen, onClose } = setup({ open: true });
    swipe([250, 300], [250 - SWIPE_DISTANCE, 300]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('only one finger counts, and a cancelled touch is forgotten', () => {
    const { onOpen } = setup();
    fireEvent.touchStart(document, { touches: [touch(5), touch(200)] });
    fireEvent.touchEnd(document, { changedTouches: [touch(5 + SWIPE_DISTANCE + 10)] });
    fireEvent.touchStart(document, { touches: [touch(5)] });
    fireEvent.touchCancel(document);
    fireEvent.touchEnd(document, { changedTouches: [touch(5 + SWIPE_DISTANCE + 10)] });
    fireEvent.touchEnd(document, { changedTouches: [touch(400)] }); // no touch was started
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('does nothing while disabled, and stops listening when it goes away', () => {
    const off = setup({ enabled: false });
    swipe([5, 300], [5 + SWIPE_DISTANCE + 10, 300]);
    expect(off.onOpen).not.toHaveBeenCalled();
    off.unmount();
    const on = setup();
    on.unmount();
    swipe([5, 300], [5 + SWIPE_DISTANCE + 10, 300]);
    expect(on.onOpen).not.toHaveBeenCalled();
  });
});

describe('the menu on a phone and on a computer', () => {
  const quiet = {
    'GET /auth/me': signedInAs(SUPER),
    'GET /orgs': ORGS,
    'GET /master/summary': { from: '', to: '', groupBy: 'month', rows: [], totals: { byCategory: {}, total: 0, weeks: 0, byOrg: {} } },
    'GET /master/top': [],
    'GET /master/variance': { rows: [], totals: {} },
    'GET /master/allocations': { rows: [], totals: {} },
    'GET /master/budget': { orgs: [], combined: {} },
    'GET /master/dj-slots': { from: '', to: '', rows: [], totals: { slots: 0, weeks: 0, djs: 0, byOrg: {} } },
    'GET /backup': {},
    'GET /orgs/felice/reports/summary': { from: '', to: '', groupBy: 'month', rows: [], totals: { byCategory: {}, total: 0, weeks: 0, byOrg: {} } },
    'GET /orgs/felice/reports/top': [],
    'GET /orgs/felice/reports/variance': { rows: [], totals: {} },
    'GET /orgs/felice/reports/allocations': { rows: [], totals: {} },
    'GET /orgs/felice/budget': { orgs: [], combined: {} },
    'GET /orgs/felice/reports/dj-slots': { from: '', to: '', rows: [], totals: { slots: 0, weeks: 0, djs: 0, byOrg: {} } },
  };
  async function open(narrow: boolean, url = '/master') {
    const width = screenWidth(narrow);
    mockApi(quiet);
    const user = userEvent.setup();
    const view = render(
      <MemoryRouter initialEntries={[url]}>
        <App />
      </MemoryRouter>,
    );
    await screen.findByRole('navigation', { name: 'Organisation', hidden: true });
    return { width, user, ...view };
  }
  const sidebar = () => document.getElementById('sidebar')!;
  const menuButton = () => screen.queryByRole('button', { name: /^(Open|Close) menu$/ });

  it('on a computer the menu is always there: no top bar, no button, nothing hidden', async () => {
    await open(false);
    expect(document.querySelector('.shell')!.classList.contains('narrow')).toBe(false);
    expect(document.querySelector('.topbar')).toBeNull();
    expect(menuButton()).toBeNull();
    expect(sidebar().hasAttribute('inert')).toBe(false);
    expect(sidebar().classList.contains('open')).toBe(false);
    expect(screen.getByRole('navigation', { name: 'Organisation' })).toBeTruthy();
  });

  it('on a phone the menu starts out of sight and out of reach, with a button to open it', async () => {
    await open(true);
    expect(document.querySelector('.shell')!.classList.contains('narrow')).toBe(true);
    expect(document.querySelector('.topbar')!.textContent).toContain('SoireeHQ');
    const button = menuButton()!;
    expect(button.getAttribute('aria-label')).toBe('Open menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-controls')).toBe('sidebar');
    expect(sidebar().hasAttribute('inert')).toBe(true);
    expect(sidebar().classList.contains('open')).toBe(false);
    expect(document.querySelector('.scrim')).toBeNull();
  });

  it('the button opens the menu over the page, moves focus into it, and stops the page scrolling', async () => {
    const { user } = await open(true);
    await user.click(menuButton()!);
    expect(sidebar().classList.contains('open')).toBe(true);
    expect(sidebar().hasAttribute('inert')).toBe(false);
    expect(menuButton()!.getAttribute('aria-label')).toBe('Close menu');
    expect(menuButton()!.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.scrim')).toBeTruthy();
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(sidebar().querySelector('a'));
  });

  it('the button closes it again, and the page scrolls again', async () => {
    const { user } = await open(true);
    await user.click(menuButton()!);
    await user.click(menuButton()!);
    expect(sidebar().classList.contains('open')).toBe(false);
    expect(document.querySelector('.scrim')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('touching the page behind it closes it', async () => {
    const { user } = await open(true);
    await user.click(menuButton()!);
    await user.click(document.querySelector('.scrim')!);
    expect(sidebar().classList.contains('open')).toBe(false);
  });

  it('Escape closes it and puts focus back on the button; other keys do nothing', async () => {
    const { user } = await open(true);
    await user.click(menuButton()!);
    await user.keyboard('a');
    expect(sidebar().classList.contains('open')).toBe(true);
    await user.keyboard('{Escape}');
    expect(sidebar().classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(menuButton());
  });

  it('choosing a page closes the menu', async () => {
    const { user } = await open(true);
    await user.click(menuButton()!);
    await user.click(screen.getByRole('link', { name: 'Combined reports' }));
    await waitFor(() => expect(sidebar().classList.contains('open')).toBe(false));
    expect(await screen.findByRole('heading', { name: /Combined reports/ })).toBeTruthy();
  });

  it('swiping in from the left edge opens it, and swiping left closes it', async () => {
    await open(true);
    swipe([4, 300], [4 + SWIPE_DISTANCE + 40, 305]);
    await waitFor(() => expect(sidebar().classList.contains('open')).toBe(true));
    swipe([200, 300], [200 - SWIPE_DISTANCE - 40, 296]);
    await waitFor(() => expect(sidebar().classList.contains('open')).toBe(false));
  });

  it('swiping does nothing on a computer', async () => {
    await open(false);
    swipe([4, 300], [4 + SWIPE_DISTANCE + 40, 305]);
    expect(sidebar().classList.contains('open')).toBe(false);
  });

  it('turning the screen wide while the menu is open closes it and lets the page scroll', async () => {
    const { user, width } = await open(true);
    await user.click(menuButton()!);
    width.set(false);
    await waitFor(() => expect(menuButton()).toBeNull());
    expect(document.body.style.overflow).toBe('');
    expect(sidebar().hasAttribute('inert')).toBe(false);
    width.set(true);
    await waitFor(() => expect(menuButton()).toBeTruthy());
    expect(sidebar().classList.contains('open')).toBe(false);
  });

  it('inside a company the whole app wears its colour; the master pages stay neutral', async () => {
    const { user } = await open(false, '/o/felice');
    const shell = () => document.querySelector('.shell') as HTMLElement;
    expect(shell().classList.contains('themed')).toBe(true);
    expect(shell().dataset.org).toBe('felice');
    expect(shell().style.getPropertyValue('--org')).toBe('#b91c1c'); // the colour the organisation list gives Felice
    await user.click(screen.getByRole('link', { name: 'All organisations' }));
    await waitFor(() => expect(shell().classList.contains('themed')).toBe(false));
    expect(shell().dataset.org).toBeUndefined();
    expect(shell().style.getPropertyValue('--org')).toBe('');
    await user.click(within(screen.getByRole('navigation', { name: 'Organisation' })).getByRole('link', { name: 'Alur' }));
    await waitFor(() => expect(shell().dataset.org).toBe('alur'));
    expect(shell().style.getPropertyValue('--org')).toBe('#0e7490');
  });
});

