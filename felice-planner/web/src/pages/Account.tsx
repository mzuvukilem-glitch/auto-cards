import { useId, useState, type FormEvent } from 'react';
import type { CurrentUser } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { Card, ErrorBanner } from '../components.tsx';
import { errorMessage } from '../lib.ts';
import { ROLE_LABELS, useCurrentUser } from '../session.tsx';

/** The same minimum the server enforces, so the person hears about it before sending. */
const MIN_LENGTH = 12;

/** Current password, a new one, and the new one again. Used on the account page and on the screen that asks for a first password. */
export function ChangePasswordForm({ onChanged }: { onChanged: (user: CurrentUser) => void }) {
  const id = useId();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setDone(false);
    if (next.length < MIN_LENGTH) return setError(`The new password must be at least ${MIN_LENGTH} characters long`);
    if (next !== again) return setError('The two new passwords are not the same');
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.changePassword(current, next);
      setCurrent('');
      setNext('');
      setAgain('');
      setDone(true);
      onChanged(user);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="password-form" onSubmit={submit}>
      <label htmlFor={`${id}-current`}>Current password</label>
      <input id={`${id}-current`} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      <label htmlFor={`${id}-new`}>New password</label>
      <input id={`${id}-new`} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
      <p className="muted small">At least {MIN_LENGTH} characters. It cannot contain your username.</p>
      <label htmlFor={`${id}-again`}>New password again</label>
      <input id={`${id}-again`} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />
      <ErrorBanner message={error} />
      {done && (
        <p role="status" className="muted">
          Your password has been changed.
        </p>
      )}
      <button type="submit" className="primary" disabled={busy}>
        Change password
      </button>
    </form>
  );
}

/** Who you are signed in as, and changing your own password. */
export function AccountPage({ onUserChanged }: { onUserChanged: (user: CurrentUser) => void }) {
  const user = useCurrentUser();
  return (
    <>
      <header className="page-header">
        <h1>Your account</h1>
      </header>
      <Card title="Signed in as">
        <dl className="facts">
          <div>
            <dt>Name</dt>
            <dd>{user.displayName}</dd>
          </div>
          <div>
            <dt>Username</dt>
            <dd>{user.username}</dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd>{ROLE_LABELS[user.role]}</dd>
          </div>
        </dl>
      </Card>
      <Card title="Change your password">
        <ChangePasswordForm onChanged={onUserChanged} />
      </Card>
    </>
  );
}

/** Shown instead of the app to someone using a temporary password: they must choose their own first. */
export function MustChangePasswordPage({ user, onChanged, onSignOut }: { user: CurrentUser; onChanged: (user: CurrentUser) => void; onSignOut: () => void }) {
  return (
    <main className="login">
      <div className="card login-card">
        <h1>
          Soiree<span>HQ</span>
        </h1>
        <h2 className="centered">Choose your own password</h2>
        <p className="muted">
          Hello {user.displayName}. You signed in with a temporary password. Type it below as the current password, then choose a password only you know.
        </p>
        <ChangePasswordForm onChanged={onChanged} />
        <button type="button" className="link-button dark" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </main>
  );
}
