import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CurrentUserProvider, ROLE_LABELS, homeFor, useCurrentUser } from '../src/session.tsx';
import { ADMIN, NORMAL, SUPER } from './helpers.tsx';

function Name() {
  return <p>{useCurrentUser().displayName}</p>;
}

describe('the signed-in person', () => {
  it('is available to everything inside the app', () => {
    render(
      <CurrentUserProvider value={NORMAL}>
        <Name />
      </CurrentUserProvider>,
    );
    expect(screen.getByText('Sam')).toBeTruthy();
  });

  it('is an error to ask for it before anyone has signed in', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Name />)).toThrow('useCurrentUser must be used after signing in');
    vi.restoreAllMocks();
  });

  it('each role has a name and a home page', () => {
    expect(Object.values(ROLE_LABELS)).toEqual(['Super user', 'Admin', 'Normal user']);
    expect(homeFor(SUPER, 'felice')).toBe('/master');
    expect(homeFor(ADMIN, 'felice')).toBe('/admin/users');
    expect(homeFor(NORMAL, 'alur')).toBe('/o/alur');
    expect(homeFor(NORMAL, undefined)).toBe('/no-organisations');
  });
});
