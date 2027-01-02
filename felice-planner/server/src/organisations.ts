// Adding and changing organisations: name, brand colours and logo.
import type { DatabaseSync } from 'node:sqlite';
import type { Organisation } from '../../shared/types.ts';
import { listOrganisations, transaction } from './db.ts';
import { HttpError } from './validate.ts';

type Row = Record<string, unknown>;

const bad = (message: string) => new HttpError(400, message);

/** The largest logo accepted. */
export const MAX_LOGO_BYTES = 1024 * 1024;

const relativeLuminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrastWithWhite = (hex: string) => 1.05 / (relativeLuminance(hex) + 0.05);

/** Mixes a colour with black, as the app does to get the shade it puts white text on. */
const darken = (hex: string, keep: number) =>
  '#' +
  [1, 3, 5]
    .map((i) =>
      Math.round(parseInt(hex.slice(i, i + 2), 16) * keep)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

function hexColour(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value.trim())) throw bad(`${what} must be a colour in the form #rrggbb`);
  return value.trim().toLowerCase();
}

/** The brand colour. Buttons and the menu strip use a shade of it with white text on top, so it must be dark enough for that to be readable. */
export function brandColour(value: unknown): string {
  const colour = hexColour(value, 'The colour');
  if (contrastWithWhite(darken(colour, 0.8)) < 4.5) throw bad('That colour is too light for white text on it. Choose a darker colour.');
  return colour;
}

/** The colour of links, shown on white, so it needs the same contrast as text. */
export function linkColour(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const colour = hexColour(value, 'The link colour');
  if (contrastWithWhite(colour) < 4.5) throw bad('The link colour is too light to read on a white page. Choose a darker colour.');
  return colour;
}

export function organisationName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length < 2 || name.length > 60) throw bad('The company name must be 2 to 60 characters');
  return name;
}

/** "Moonlight Events" -> "moonlight-events". */
export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/** Picks the image type from the first bytes of the file. The type the browser claims is not trusted. */
export function imageType(data: Buffer): string | null {
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length > 12 && data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export function createOrganisationStore(db: DatabaseSync) {
  const q = {
    bySlug: db.prepare('SELECT id FROM organisations WHERE slug = ?'),
    byId: db.prepare('SELECT id FROM organisations WHERE id = ?'),
    nextSort: db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM organisations'),
    insert: db.prepare('INSERT INTO organisations (slug, name, color, link_color, sort) VALUES (?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE organisations SET name = ?, color = ?, link_color = ? WHERE id = ?'),
    setLogo: db.prepare('UPDATE organisations SET logo = ?, logo_type = ?, logo_version = logo_version + 1 WHERE id = ?'),
    clearLogo: db.prepare('UPDATE organisations SET logo = NULL, logo_type = NULL, logo_version = logo_version + 1 WHERE id = ?'),
    logo: db.prepare('SELECT logo, logo_type FROM organisations WHERE slug = ?'),
    // Everyone assigned to the organisation loses that access, so their sessions end and they see the change at once.
    endSessions: db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id IN (SELECT user_id FROM user_orgs WHERE org_id = ?)'),
    dropAccess: db.prepare('DELETE FROM user_orgs WHERE org_id = ?'),
    // Weeks take their lines, riders and lump sums with them (ON DELETE CASCADE); imported actual weeks take their sections.
    dropWeeks: db.prepare('DELETE FROM weeks WHERE org_id = ?'),
    dropActuals: db.prepare('DELETE FROM actual_weeks WHERE org_id = ?'),
    dropRecurring: db.prepare('DELETE FROM recurring_items WHERE org_id = ?'),
    dropPrices: db.prepare('DELETE FROM rider_prices WHERE org_id = ?'),
    dropBudget: db.prepare('DELETE FROM budget_settings WHERE org_id = ?'),
    dropOrg: db.prepare('DELETE FROM organisations WHERE id = ?'),
  };

  const get = (id: number): Organisation => listOrganisations(db).find((o) => o.id === id)!;

  return {
    /** Adds a company. Its address is made from its name, with a number added if that is taken. */
    create(input: { name: string; color: string; linkColor: string | null }): Organisation {
      const base = slugOf(input.name);
      if (base.length < 2) throw bad('The company name needs at least two letters or numbers');
      let slug = base;
      for (let n = 2; q.bySlug.get(slug); n++) slug = `${base.slice(0, 36)}-${n}`;
      const { lastInsertRowid } = q.insert.run(slug, input.name, input.color, input.linkColor, Number((q.nextSort.get() as Row).s));
      return get(Number(lastInsertRowid));
    },

    update(id: number, input: { name: string; color: string; linkColor: string | null }): Organisation {
      if (!q.byId.get(id)) throw new HttpError(404, 'Organisation not found');
      q.update.run(input.name, input.color, input.linkColor, id);
      return get(id);
    },

    /** `data` is the request body, which is not a Buffer when the request had none. */
    setLogo(id: number, data: unknown): Organisation {
      if (!q.byId.get(id)) throw new HttpError(404, 'Organisation not found');
      if (!Buffer.isBuffer(data) || data.length === 0) throw bad('Choose an image file');
      if (data.length > MAX_LOGO_BYTES) throw bad('The logo must be 1 MB or smaller');
      const type = imageType(data);
      if (!type) throw bad('The logo must be a PNG, JPEG or WebP image');
      q.setLogo.run(data, type, id);
      return get(id);
    },

    removeLogo(id: number): Organisation {
      if (!q.byId.get(id)) throw new HttpError(404, 'Organisation not found');
      q.clearLogo.run(id);
      return get(id);
    },

    /** Deletes the organisation and everything that belongs to it, all or nothing. People assigned to it lose that access. The caller has checked it exists. */
    delete(id: number) {
      transaction(db, () => {
        q.endSessions.run(id);
        q.dropAccess.run(id);
        q.dropWeeks.run(id);
        q.dropActuals.run(id);
        q.dropRecurring.run(id);
        q.dropPrices.run(id);
        q.dropBudget.run(id);
        q.dropOrg.run(id);
      });
    },
    logo(slug: string): { data: Buffer; type: string } | undefined {
      const r = q.logo.get(slug) as Row | undefined;
      return r && r.logo ? { data: Buffer.from(r.logo as Uint8Array), type: String(r.logo_type) } : undefined;
    },
  };
}

export type OrganisationStore = ReturnType<typeof createOrganisationStore>;
