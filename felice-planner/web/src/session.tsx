import { createContext, useContext } from 'react';
import type { CurrentUser, Role } from '../../shared/types.ts';

const CurrentUserContext = createContext<CurrentUser | null>(null);
export const CurrentUserProvider = CurrentUserContext.Provider;

/** The signed-in person. Only used inside the app, after sign-in. */
export function useCurrentUser(): CurrentUser {
  const user = useContext(CurrentUserContext);
  if (!user) throw new Error('useCurrentUser must be used after signing in');
  return user;
}

/** How each role is named to people. */
export const ROLE_LABELS: Record<Role, string> = {
  superuser: 'Super user',
  admin: 'Admin',
  user: 'Normal user',
};

/** Where each role lands after signing in, given the organisations they can open. */
export function homeFor(user: CurrentUser, firstOrgSlug: string | undefined): string {
  if (user.role === 'superuser') return '/master';
  if (user.role === 'admin') return '/admin/users';
  return firstOrgSlug ? `/o/${firstOrgSlug}` : '/no-organisations';
}
