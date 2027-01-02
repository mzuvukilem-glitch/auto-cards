import { useId, useState, type FormEvent } from 'react';
import type { Organisation, OrgAssignment, Permission, Role, UserSummary } from '../../../shared/types.ts';
import { api, type GivenPassword, type UserInput } from '../api.ts';
import { Card, ErrorBanner, Loading } from '../components.tsx';
import { errorMessage, useAsync } from '../lib.ts';
import { ROLE_LABELS, useCurrentUser } from '../session.tsx';

const ROLES: Role[] = ['user', 'admin', 'superuser'];
const ROLE_HINTS: Record<Role, string> = {
  user: 'Sees only the organisations they are given, and can change them only if they have full access.',
  admin: "Looks after the app: users, organisations, backups. Cannot see any organisation's figures.",
  superuser: 'Sees and can change everything in every organisation, including the combined pages. Does not manage users.',
};
const PERMISSION_LABELS: Record<Permission, string> = { view: 'View only', full: 'Full access' };

/** What a person can reach, in a few words. */
function accessOf(user: UserSummary, orgs: Organisation[]): string {
  if (user.role === 'superuser') return 'Everything, in every organisation';
  if (user.role === 'admin') return 'Administration only';
  if (user.organisations.length === 0) return 'No organisations yet';
  const name = (slug: string) => orgs.find((o) => o.slug === slug)?.name ?? slug;
  return user.organisations.map((a) => `${name(a.slug)} (${a.permission === 'view' ? 'view only' : 'full'})`).join(', ');
}

const when = (stamp: string | null) => (stamp ? stamp.slice(0, 16).replace('T', ' ') : 'Never');

/** A password to hand over, and why it was made. */
type Handover = GivenPassword & { why: 'account' | 'reset' };

/** Add, change, disable, enable, reset the password of and delete the people who use the app. */
export function UsersPage() {
  const me = useCurrentUser();
  const users = useAsync(() => api.admin.users(), []);
  const orgs = useAsync(() => api.admin.organisations(), []);
  const [editing, setEditing] = useState<UserSummary | 'new' | null>(null);
  const [given, setGiven] = useState<Handover | null>(null);
  const [error, setError] = useState<string | null>(null);
  const organisations = orgs.data ?? [];

  /** Runs a change, then loads the list again. A failure is shown above the list. */
  async function act(run: () => Promise<unknown>) {
    setError(null);
    try {
      await run();
      users.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const reset = (u: UserSummary) => {
    if (!window.confirm(`Make a new temporary password for ${u.displayName}? Their current password stops working and they are signed out.`)) return;
    void act(async () => setGiven({ ...(await api.admin.resetPassword(u.id)), why: 'reset' }));
  };
  const remove = (u: UserSummary) => {
    if (!window.confirm(`Delete ${u.displayName} (${u.username})? They lose access at once. This cannot be undone.`)) return;
    void act(() => api.admin.deleteUser(u.id));
  };
  const disable = (u: UserSummary) => {
    if (!window.confirm(`Disable ${u.displayName}? They are signed out now and cannot sign in until you enable them again.`)) return;
    void act(() => api.admin.disableUser(u.id));
  };

  return (
    <>
      <header className="page-header">
        <h1>Users</h1>
        {editing === null && (
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            Add user
          </button>
        )}
      </header>
      <ErrorBanner message={users.error ?? orgs.error ?? error} />

      {given && <TemporaryPassword given={given} onDone={() => setGiven(null)} />}

      {editing !== null && (
        <UserForm
          key={editing === 'new' ? 'new' : editing.id}
          user={editing === 'new' ? null : editing}
          isMe={editing !== 'new' && editing.id === me.id}
          organisations={organisations}
          onCancel={() => setEditing(null)}
          onSaved={(result) => {
            setEditing(null);
            if (result) setGiven({ ...result, why: 'account' });
            users.reload();
          }}
        />
      )}

      <Card title="People who can sign in">
        {users.loading && !users.data ? (
          <Loading />
        ) : (
          <div className="table-scroll">
            <table className="report users">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Role</th>
                  <th scope="col">Can open</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last signed in</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(users.data ?? []).map((u) => (
                  <tr key={u.id} className={u.active ? undefined : 'ignored'}>
                    <th scope="row">
                      {u.displayName}
                      <span className="muted small block">{u.username}</span>
                    </th>
                    <td>{ROLE_LABELS[u.role]}</td>
                    <td>{accessOf(u, organisations)}</td>
                    <td>
                      {u.active ? 'Active' : 'Disabled'}
                      {u.mustChangePassword && <span className="muted small block">Has not chosen a password yet</span>}
                    </td>
                    <td>{when(u.lastSignIn)}</td>
                    <td className="row-actions">
                      <button type="button" aria-label={`Edit ${u.username}`} onClick={() => setEditing(u)}>
                        Edit
                      </button>
                      {u.id !== me.id && (
                        <>
                          <button type="button" aria-label={`Reset password of ${u.username}`} onClick={() => reset(u)}>
                            Reset password
                          </button>
                          {u.active ? (
                            <button type="button" aria-label={`Disable ${u.username}`} onClick={() => disable(u)}>
                              Disable
                            </button>
                          ) : (
                            <button type="button" aria-label={`Enable ${u.username}`} onClick={() => void act(() => api.admin.enableUser(u.id))}>
                              Enable
                            </button>
                          )}
                          <button type="button" className="danger" aria-label={`Delete ${u.username}`} onClick={() => remove(u)}>
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

/** A password is shown once, when it is made. After that only the person who was given it knows it. */
function TemporaryPassword({ given, onDone }: { given: Handover; onDone: () => void }) {
  return (
    <div className="card temp-password" role="status">
      <h2>
        {given.why === 'account' ? 'Account created' : 'Password reset'} for {given.user.displayName}
      </h2>
      <p>
        Give them the username <code>{given.user.username}</code> and this temporary password. It is shown <strong>only now</strong>. They will be
        asked to choose their own password when they sign in.
      </p>
      <p className="password-box">
        <code aria-label="Temporary password">{given.temporaryPassword}</code>
      </p>
      <button type="button" className="primary" onClick={onDone}>
        I have passed it on
      </button>
    </div>
  );
}

/** Adding a person, or changing one: their name, role and which organisations they can open. */
function UserForm({
  user,
  isMe,
  organisations,
  onCancel,
  onSaved,
}: {
  user: UserSummary | null;
  /** Your own role cannot be changed here. */
  isMe: boolean;
  organisations: Organisation[];
  onCancel: () => void;
  /** Called with the new account's temporary password when one was made. */
  onSaved: (given: GivenPassword | null) => void;
}) {
  const id = useId();
  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'user');
  const [assigned, setAssigned] = useState<Record<string, Permission>>(Object.fromEntries((user?.organisations ?? []).map((a) => [a.slug, a.permission])));
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const chosen: OrgAssignment[] = role === 'user' ? organisations.filter((o) => assigned[o.slug]).map((o) => ({ slug: o.slug, permission: assigned[o.slug]! })) : [];
    const input: UserInput = { username: username.trim(), displayName: displayName.trim(), role, organisations: chosen };
    try {
      if (user) {
        await api.admin.updateUser(user.id, input);
        onSaved(null);
      } else {
        onSaved(await api.admin.addUser({ ...input, password: password === '' ? undefined : password }));
      }
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card title={user ? `Change ${user.username}` : 'Add a user'}>
      <form className="user-form" onSubmit={submit}>
        <div className="row">
          <div>
            <label htmlFor={`${id}-username`}>Username</label>
            <input
              id={`${id}-username`}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              maxLength={60}
              required
            />
            <p className="muted small">Letters, numbers and . _ @ - (3 to 60). The person types this to sign in.</p>
          </div>
          <div>
            <label htmlFor={`${id}-name`}>Name</label>
            <input id={`${id}-name`} value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={100} />
            <p className="muted small">Shown in the app. Left empty, the username is used.</p>
          </div>
        </div>

        <label htmlFor={`${id}-role`}>Role</label>
        <select id={`${id}-role`} value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={isMe}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        <p className="muted small">{isMe ? 'You cannot change your own role.' : ROLE_HINTS[role]}</p>

        {role === 'user' && (
          <fieldset className="assignments">
            <legend>Organisations this person can open</legend>
            {organisations.map((o) => (
              <div key={o.slug} className="assignment">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={o.slug in assigned}
                    onChange={(e) =>
                      setAssigned((current) => {
                        const next = { ...current };
                        if (e.target.checked) next[o.slug] = 'view';
                        else delete next[o.slug];
                        return next;
                      })
                    }
                  />
                  {o.name}
                </label>
                {o.slug in assigned && (
                  <select
                    aria-label={`Access to ${o.name}`}
                    value={assigned[o.slug]}
                    onChange={(e) => setAssigned((current) => ({ ...current, [o.slug]: e.target.value as Permission }))}
                  >
                    {(Object.keys(PERMISSION_LABELS) as Permission[]).map((p) => (
                      <option key={p} value={p}>
                        {PERMISSION_LABELS[p]}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </fieldset>
        )}

        {!user && (
          <>
            <label htmlFor={`${id}-password`}>Temporary password (optional)</label>
            <input id={`${id}-password`} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" spellCheck={false} />
            <p className="muted small">Leave empty and a strong one is made for you. The person must choose their own when they first sign in.</p>
          </>
        )}

        <ErrorBanner message={error} />
        <div className="toolbar">
          <button type="submit" className="primary" disabled={busy}>
            {user ? 'Save changes' : 'Add user'}
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
        {user && <p className="muted small">Changing the role or the organisations signs the person out, so the change applies straight away.</p>}
      </form>
    </Card>
  );
}
