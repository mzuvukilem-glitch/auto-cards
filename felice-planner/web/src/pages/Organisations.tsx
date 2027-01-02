import { useId, useState, type CSSProperties, type FormEvent } from 'react';
import type { Organisation } from '../../../shared/types.ts';
import { api, type OrganisationInput } from '../api.ts';
import { Card, ErrorBanner, Loading } from '../components.tsx';
import { errorMessage, useAsync } from '../lib.ts';
import { OrgLogo } from '../logos.tsx';

const DEFAULT_COLOUR = '#1f3a5f';
const DEFAULT_LINK = '#1d4ed8';
/** Bigger than this, the server refuses it. Said here first so nothing is sent for nothing. */
const MAX_LOGO_BYTES = 1024 * 1024;

/** Add companies, choose their colours and logos. Each company gets its own planner, and people are given access to it under Users. */
export function OrganisationsPage() {
  const orgs = useAsync(() => api.admin.organisations(), []);
  const [editing, setEditing] = useState<Organisation | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Organisation | null>(null);
  const [deleted, setDeleted] = useState<{ name: string; safetyCopy: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const done = () => {
    setEditing(null);
    orgs.reload();
  };
  const only = (orgs.data ?? []).length <= 1;

  return (
    <>
      <header className="page-header">
        <h1>Organisations</h1>
        {editing === null && (
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            Add organisation
          </button>
        )}
      </header>
      <ErrorBanner message={orgs.error ?? error} />
      {deleted && (
        <div className="card" role="status">
          <p>
            <strong>{deleted.name} was deleted.</strong> A copy of everything from just before is saved as <code>{deleted.safetyCopy}</code> in the
            server's backups folder. To undo this, restore that file under Backup &amp; restore, then give people access to {deleted.name} again under
            Users.
          </p>
          <button type="button" onClick={() => setDeleted(null)}>
            Dismiss
          </button>
        </div>
      )}
      {deleting && (
        <DeleteOrganisation
          key={deleting.id}
          org={deleting}
          onCancel={() => setDeleting(null)}
          onDeleted={(safetyCopy) => {
            setDeleted({ name: deleting.name, safetyCopy });
            setDeleting(null);
            setEditing(null);
            orgs.reload();
          }}
        />
      )}
      {editing !== null && <OrganisationForm key={editing === 'new' ? 'new' : editing.id} org={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onSaved={done} />}
      <Card title="Organisations">
        {orgs.loading && !orgs.data ? (
          <Loading />
        ) : (
          <ul className="org-list">
            {(orgs.data ?? []).map((o) => (
              <li key={o.id} className="org-row">
                <OrgLogo slug={o.slug} name={o.name} height={40} hasLogo={o.hasLogo} logoVersion={o.logoVersion} />
                <div className="org-row-text">
                  <strong>{o.name}</strong>
                  <span className="muted small">
                    <span className="swatch" style={{ background: o.color }} aria-hidden="true" /> Colour {o.color}
                    {o.linkColor && (
                      <>
                        {' '}
                        · <span className="swatch" style={{ background: o.linkColor }} aria-hidden="true" /> Links {o.linkColor}
                      </>
                    )}
                  </span>
                </div>
                <LogoControls org={o} onChanged={orgs.reload} onError={setError} />
                <button type="button" aria-label={`Edit ${o.name}`} onClick={() => setEditing(o)}>
                  Edit
                </button>
                {!only && (
                  <button type="button" className="danger" aria-label={`Delete ${o.name}`} onClick={() => setDeleting(o)}>
                    Delete
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/** Deleting a company removes everything in it, so the name has to be typed first. */
function DeleteOrganisation({ org, onCancel, onDeleted }: { org: Organisation; onCancel: () => void; onDeleted: (safetyCopy: string) => void }) {
  const id = useId();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDeleted((await api.admin.deleteOrganisation(org.id, typed.trim())).safetyCopy);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card title={`Delete ${org.name}`}>
      <form className="org-form" onSubmit={submit}>
        <p className="error">
          This permanently deletes <strong>{org.name}</strong> with all its weeks, costs, riders, rider prices, recurring costs, imported actuals,
          budget setting and logo, and takes away everyone's access to it. Other organisations are not touched.
        </p>
        <p className="muted small">
          A copy of everything is saved first, so it can be undone from Backup &amp; restore. Accounts are not in that copy, so people would need to be given access again.
        </p>
        <label htmlFor={`${id}-confirm`}>Type {org.name} to confirm</label>
        <input id={`${id}-confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        <ErrorBanner message={error} />
        <div className="toolbar">
          <button type="submit" className="danger" disabled={busy || typed.trim() !== org.name}>
            Delete {org.name} for good
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Card>
  );
}

/** Upload or remove a company's logo. */
function LogoControls({ org, onChanged, onError }: { org: Organisation; onChanged: () => void; onError: (message: string | null) => void }) {
  const id = useId();
  const [fileKey, setFileKey] = useState(0);

  async function choose(file: File | null) {
    if (!file) return;
    onError(null);
    if (file.size > MAX_LOGO_BYTES) {
      onError('The logo must be 1 MB or smaller');
    } else {
      try {
        await api.admin.setLogo(org.id, file);
        onChanged();
      } catch (err) {
        onError(errorMessage(err));
      }
    }
    setFileKey((k) => k + 1); // so the same file can be chosen again
  }

  async function remove() {
    if (!window.confirm(`Remove the logo of ${org.name}?`)) return;
    onError(null);
    try {
      await api.admin.removeLogo(org.id);
      onChanged();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  return (
    <span className="logo-controls">
      <label className="button" htmlFor={id}>
        {org.hasLogo ? 'Change logo' : 'Upload logo'}
      </label>
      <input
        key={fileKey}
        id={id}
        className="sr-only"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label={`Logo file for ${org.name}`}
        onChange={(e) => void choose(e.target.files?.[0] ?? null)}
      />
      {org.hasLogo && (
        <button type="button" aria-label={`Remove the logo of ${org.name}`} onClick={() => void remove()}>
          Remove logo
        </button>
      )}
    </span>
  );
}

/** Adding a company, or changing its name and colours. The logo is set from the list. */
function OrganisationForm({ org, onCancel, onSaved }: { org: Organisation | null; onCancel: () => void; onSaved: () => void }) {
  const id = useId();
  const [name, setName] = useState(org?.name ?? '');
  const [color, setColor] = useState(org?.color ?? DEFAULT_COLOUR);
  const [useLink, setUseLink] = useState(Boolean(org?.linkColor));
  const [linkColor, setLinkColor] = useState(org?.linkColor ?? DEFAULT_LINK);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const input: OrganisationInput = { name: name.trim(), color, linkColor: useLink ? linkColor : '' };
    try {
      if (org) await api.admin.updateOrganisation(org.id, input);
      else await api.admin.addOrganisation(input);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  // The same mixing the app does inside a company's pages, so the sample looks like the real thing.
  const preview = { '--org': color, ...(useLink ? { '--link': linkColor } : {}) } as CSSProperties;

  return (
    <Card title={org ? `Change ${org.name}` : 'Add an organisation'}>
      <form className="org-form" onSubmit={submit}>
        <label htmlFor={`${id}-name`}>Company name</label>
        <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />

        <div className="row">
          <div>
            <label htmlFor={`${id}-colour`}>Brand colour</label>
            <input id={`${id}-colour`} type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            <p className="muted small">Buttons and headings in the company's pages use a shade of this, with white text on it, so it must be fairly dark.</p>
          </div>
          <div>
            <label className="check">
              <input type="checkbox" checked={useLink} onChange={(e) => setUseLink(e.target.checked)} />
              Use a different colour for links
            </label>
            {useLink && (
              <input aria-label="Link colour" type="color" value={linkColor} onChange={(e) => setLinkColor(e.target.value)} />
            )}
            <p className="muted small">Left off, links use the brand colour.</p>
          </div>
        </div>

        <div className="org-preview" style={preview} aria-label="Preview">
          <span className="sample-button">Button</span>
          <a href="#preview" onClick={(e) => e.preventDefault()}>
            A link
          </a>
          <span className="muted small">What the company's pages will look like</span>
        </div>

        <ErrorBanner message={error} />
        <div className="toolbar">
          <button type="submit" className="primary" disabled={busy}>
            {org ? 'Save changes' : 'Add organisation'}
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
        {!org && <p className="muted small">After adding it, upload a logo from the list, then give people access under Users.</p>}
      </form>
    </Card>
  );
}
