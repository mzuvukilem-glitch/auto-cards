import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Organisation } from '../../shared/types.ts';

// Amounts are stored as integer cents to avoid floating-point drift in totals.
// `amount_cents` is the rate for headline acts and hosts. `rider_cents` is that booking's rider cost.

/** The companies a new database starts with. Further organisations are added and deleted by an administrator in the app. */
const ORGANISATIONS: { slug: string; name: string; color: string; previousColor: string; linkColor: string | null }[] = [
  // Felice: turquoise with azul blue links. Alur: deep plum. `previousColor` is what databases made before the rebrand still hold.
  { slug: 'felice', name: 'Felice', color: '#0b8a8f', previousColor: '#4338ca', linkColor: '#1d4ed8' },
  { slug: 'alur', name: 'Alur', color: '#5b1f52', previousColor: '#0f766e', linkColor: null },
];

const ORGANISATIONS_DDL = `
CREATE TABLE IF NOT EXISTS organisations (
  id    INTEGER PRIMARY KEY,
  slug  TEXT    NOT NULL UNIQUE,
  name  TEXT    NOT NULL,
  color TEXT    NOT NULL,
  sort  INTEGER NOT NULL DEFAULT 0
);`;

const weeksDdl = (name: string) => `
CREATE TABLE ${name} (
  id         INTEGER PRIMARY KEY,
  org_id     INTEGER NOT NULL REFERENCES organisations(id),
  year       INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month      INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  week_no    INTEGER NOT NULL CHECK (week_no BETWEEN 1 AND 5),
  notes      TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, year, month, week_no)
);`;

const SCHEMA = `
${weeksDdl('IF NOT EXISTS weeks')}

CREATE TABLE IF NOT EXISTS items (
  id           INTEGER PRIMARY KEY,
  week_id      INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  category     TEXT    NOT NULL,
  name         TEXT    NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  rider_cents  INTEGER NOT NULL DEFAULT 0 CHECK (rider_cents >= 0),
  notes        TEXT    NOT NULL DEFAULT '',
  sort         INTEGER NOT NULL DEFAULT 0,
  dj           INTEGER NOT NULL DEFAULT 0 CHECK (dj IN (0, 1)),
  slots        INTEGER NOT NULL DEFAULT 1 CHECK (slots BETWEEN 1 AND 14),
  rate_cents   INTEGER NOT NULL DEFAULT 0 CHECK (rate_cents >= 0)
);

-- Standing costs added to every new week of an organisation. Edited on its Recurring costs page.
CREATE TABLE IF NOT EXISTS recurring_items (
  id           INTEGER PRIMARY KEY,
  org_id       INTEGER NOT NULL REFERENCES organisations(id),
  category     TEXT    NOT NULL,
  name         TEXT    NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  rider_cents  INTEGER NOT NULL DEFAULT 0 CHECK (rider_cents >= 0),
  notes        TEXT    NOT NULL DEFAULT '',
  sort         INTEGER NOT NULL DEFAULT 0,
  dj           INTEGER NOT NULL DEFAULT 0 CHECK (dj IN (0, 1)),
  slots        INTEGER NOT NULL DEFAULT 1 CHECK (slots BETWEEN 1 AND 14),
  rate_cents   INTEGER NOT NULL DEFAULT 0 CHECK (rate_cents >= 0)
);

-- A lump sum set aside for a week's Resident DJs or Hosts & Promoters. The rates booked in the week are taken off it.
-- No row means no lump sum is set for that category in that week.
CREATE TABLE IF NOT EXISTS week_allocations (
  week_id      INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  category     TEXT    NOT NULL CHECK (category IN ('resident', 'hosts')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  PRIMARY KEY (week_id, category)
);

-- The budget adjustment of an organisation, in percent: positive raises the budget model, negative lowers it.
-- No row means no adjustment.
CREATE TABLE IF NOT EXISTS budget_settings (
  org_id  INTEGER PRIMARY KEY REFERENCES organisations(id),
  percent REAL    NOT NULL DEFAULT 0 CHECK (percent BETWEEN -100 AND 1000)
);

-- The rider price list of an organisation: what each drink or item costs (including VAT).
CREATE TABLE IF NOT EXISTS rider_prices (
  id         INTEGER PRIMARY KEY,
  org_id     INTEGER NOT NULL REFERENCES organisations(id),
  name       TEXT    NOT NULL,
  cost_cents INTEGER NOT NULL CHECK (cost_cents >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS rider_prices_name ON rider_prices (org_id, lower(trim(name)));
-- The rider calculation for one headline act or host: the items asked for, with the price each had when it was
-- calculated, so a later price change never rewrites a past week. The line's rider cost is the total of these.
CREATE TABLE IF NOT EXISTS rider_lines (
  id         INTEGER PRIMARY KEY,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  unit_cents INTEGER NOT NULL CHECK (unit_cents >= 0),
  quantity   INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 9999),
  sort       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS rider_lines_item ON rider_lines (item_id);
-- Actual expenditure, imported one week at a time from the weekly expense workbook. It is kept apart from
-- the plan so nothing about planned totals can change. A week is identified the same way as a planned week.
CREATE TABLE IF NOT EXISTS actual_weeks (
  id         INTEGER PRIMARY KEY,
  org_id     INTEGER NOT NULL REFERENCES organisations(id),
  year       INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month      INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  week_no    INTEGER NOT NULL CHECK (week_no BETWEEN 1 AND 5),
  label      TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, year, month, week_no)
);

-- One row per section total of an imported week (Residents, Local DJ's, Hosts, Riders ...).
-- Only totals are stored, never the individual lines of the expense sheet.
CREATE TABLE IF NOT EXISTS actual_sections (
  id             INTEGER PRIMARY KEY,
  actual_week_id INTEGER NOT NULL REFERENCES actual_weeks(id) ON DELETE CASCADE,
  heading        TEXT    NOT NULL,
  grp            TEXT    NOT NULL,
  amount_cents   INTEGER NOT NULL CHECK (amount_cents >= 0),
  sheet_cents    INTEGER NOT NULL CHECK (sheet_cents >= 0),
  paid_cents     INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  sort           INTEGER NOT NULL DEFAULT 0
);

-- The people who use the app. A super user sees and edits everything, an admin only administers (users, organisations,
-- backups), and a user works in the organisations assigned to them in user_orgs. Passwords are stored hashed.
-- session_version goes up whenever a password, role, assignment or the active flag changes, which ends that user's sessions.
CREATE TABLE IF NOT EXISTS users (
  id                   INTEGER PRIMARY KEY,
  username             TEXT    NOT NULL,
  display_name         TEXT    NOT NULL DEFAULT '',
  role                 TEXT    NOT NULL CHECK (role IN ('superuser', 'admin', 'user')),
  password_hash        TEXT    NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0, 1)),
  active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  session_version      INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT    NOT NULL DEFAULT (datetime('now')),
  last_login_at        TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users (lower(username));
CREATE TABLE IF NOT EXISTS user_orgs (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id     INTEGER NOT NULL REFERENCES organisations(id),
  permission TEXT    NOT NULL CHECK (permission IN ('view', 'full')),
  PRIMARY KEY (user_id, org_id)
);
CREATE INDEX IF NOT EXISTS user_orgs_org ON user_orgs (org_id);

CREATE INDEX IF NOT EXISTS weeks_org ON weeks (org_id);
CREATE INDEX IF NOT EXISTS actual_weeks_org ON actual_weeks (org_id);
CREATE INDEX IF NOT EXISTS actual_sections_week ON actual_sections (actual_week_id);
CREATE INDEX IF NOT EXISTS items_week ON items (week_id);
CREATE INDEX IF NOT EXISTS items_category ON items (category);
CREATE INDEX IF NOT EXISTS recurring_org ON recurring_items (org_id);
`;

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

  db.exec(ORGANISATIONS_DDL);
  migrateOrganisationBranding(db);
  seedOrganisations(db);
  migrateToOrganisations(db, path); // must run before SCHEMA: it rebuilds an old weeks table
  db.exec(SCHEMA);
  migrateRiderCost(db);
  migrateResidentDjs(db);
  migrateDjSlots(db);
  migrateDjRate(db);
  return db;
}

/**
 * SQL condition (for an items row aliased `i`) that is true when the line counts towards the totals.
 * A lump-sum Resident DJs line stops counting in a week that has individual Resident DJs, so the
 * Resident DJs cost is derived from the DJs and is never counted twice. Nothing is deleted: remove the
 * DJs and the lump-sum line counts again.
 */
export const COUNTED_ITEM = `NOT (i.category = 'resident' AND i.dj = 0 AND EXISTS (SELECT 1 FROM items d WHERE d.week_id = i.week_id AND d.dj = 1))`;

/**
 * Puts Felice and Alur into a database that has never had them. It runs once per database (the database's user_version
 * records it), so an organisation an administrator deletes does not come back the next time the server starts.
 */
function seedOrganisations(db: DatabaseSync) {
  if (Number((db.prepare('PRAGMA user_version').get() as Record<string, unknown>).user_version) >= 1) return;
  const insert = db.prepare('INSERT OR IGNORE INTO organisations (slug, name, color, sort) VALUES (?, ?, ?, ?)');
  // An organisation still on its old default colour moves to the new one. A colour that was set by hand is left alone.
  const recolour = db.prepare('UPDATE organisations SET color = ? WHERE slug = ? AND color = ?');
  const setLink = db.prepare('UPDATE organisations SET link_color = ? WHERE slug = ? AND link_color IS NULL');
  ORGANISATIONS.forEach((o, i) => {
    insert.run(o.slug, o.name, o.color, i + 1);
    recolour.run(o.color, o.slug, o.previousColor);
    if (o.linkColor) setLink.run(o.linkColor, o.slug);
  });
  db.exec('PRAGMA user_version = 1');
}

export function listOrganisations(db: DatabaseSync): Organisation[] {
  return (
    db
      .prepare('SELECT id, slug, name, color, link_color, logo_version, (logo IS NOT NULL) AS has_logo FROM organisations ORDER BY sort, id')
      .all() as Record<string, unknown>[]
  ).map((r) => ({
    id: Number(r.id),
    slug: String(r.slug),
    name: String(r.name),
    color: String(r.color),
    linkColor: r.link_color === null ? null : String(r.link_color),
    hasLogo: Number(r.has_logo) === 1,
    logoVersion: Number(r.logo_version),
  }));
}

const columnsOf = (db: DatabaseSync, table: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

/** Databases from before organisations could have a logo and a second colour. An uploaded logo is kept in the database so a backup holds it. */
function migrateOrganisationBranding(db: DatabaseSync) {
  const have = columnsOf(db, 'organisations');
  if (!have.includes('link_color')) db.exec('ALTER TABLE organisations ADD COLUMN link_color TEXT');
  if (!have.includes('logo')) db.exec('ALTER TABLE organisations ADD COLUMN logo BLOB');
  if (!have.includes('logo_type')) db.exec('ALTER TABLE organisations ADD COLUMN logo_type TEXT');
  if (!have.includes('logo_version')) db.exec('ALTER TABLE organisations ADD COLUMN logo_version INTEGER NOT NULL DEFAULT 0');
}

/**
 * Databases from before organisations existed: every week and recurring cost belongs to Felice.
 * The weeks table has to be rebuilt because its uniqueness rule changes from (year, month, week)
 * to (organisation, year, month, week). The file is backed up first.
 */
function migrateToOrganisations(db: DatabaseSync, path: string) {
  const weekColumns = columnsOf(db, 'weeks');
  const recurringColumns = columnsOf(db, 'recurring_items');
  const needsWeeks = weekColumns.length > 0 && !weekColumns.includes('org_id');
  const needsRecurring = recurringColumns.length > 0 && !recurringColumns.includes('org_id');
  if (!needsWeeks && !needsRecurring) return;

  const felice = listOrganisations(db).find((o) => o.slug === 'felice')!.id;

  if (path !== ':memory:') {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    db.exec(`VACUUM INTO '${path.replace(/'/g, "''")}.before-organisations-${stamp}.bak'`);
  }

  if (needsWeeks) {
    // SQLite's documented way to change a table's constraints. Foreign keys must be off, otherwise
    // dropping the old weeks table would cascade-delete every line item.
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    try {
      db.exec(weeksDdl('weeks_new'));
      db.exec(
        `INSERT INTO weeks_new (id, org_id, year, month, week_no, notes, created_at)
         SELECT id, ${felice}, year, month, week_no, notes, created_at FROM weeks`,
      );
      db.exec('DROP TABLE weeks');
      db.exec('ALTER TABLE weeks_new RENAME TO weeks');
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length > 0) throw new Error(`Organisation upgrade left ${broken.length} broken references`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }

  if (needsRecurring) {
    db.exec('ALTER TABLE recurring_items ADD COLUMN org_id INTEGER REFERENCES organisations(id)');
    db.exec(`UPDATE recurring_items SET org_id = ${felice} WHERE org_id IS NULL`);
  }
}

/** Databases from before rider costs existed. */
function migrateRiderCost(db: DatabaseSync) {
  if (!columnsOf(db, 'items').includes('rider_cents')) {
    db.exec('ALTER TABLE items ADD COLUMN rider_cents INTEGER NOT NULL DEFAULT 0 CHECK (rider_cents >= 0)');
  }
}

/**
 * Databases from before individual Resident DJs existed. Existing lines keep dj = 0 (a lump sum), so all
 * existing totals stay exactly as they were. The unique indexes mean a DJ can only be in a week once
 * (and in an organisation's recurring list once), whatever the name's capitalisation.
 */
function migrateResidentDjs(db: DatabaseSync) {
  for (const table of ['items', 'recurring_items']) {
    if (!columnsOf(db, table).includes('dj')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN dj INTEGER NOT NULL DEFAULT 0 CHECK (dj IN (0, 1))`);
    }
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS items_dj_once ON items (week_id, lower(trim(name))) WHERE dj = 1;
    CREATE UNIQUE INDEX IF NOT EXISTS recurring_dj_once ON recurring_items (org_id, lower(trim(name))) WHERE dj = 1;
    CREATE INDEX IF NOT EXISTS items_dj ON items (dj) WHERE dj = 1;
  `);
}

/**
 * Databases from before DJ slots existed. A slot is one night a DJ plays. Every existing line counts as one slot, so
 * nothing changes until someone enters more. The column is only used on Resident DJ lines (dj = 1).
 */
function migrateDjSlots(db: DatabaseSync) {
  for (const table of ['items', 'recurring_items']) {
    if (!columnsOf(db, table).includes('slots')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN slots INTEGER NOT NULL DEFAULT 1 CHECK (slots BETWEEN 1 AND 14)`);
    }
  }
}

/**
 * Databases from before a DJ was paid per slot. For a resident DJ line, \`amount_cents\` is what the DJ is paid for the week
 * and \`rate_cents\` is the rate for one slot, so amount = rate x slots. Every existing line keeps its amount, so no total or
 * report changes on upgrade: its rate is the amount shared over its slots (the whole amount when it has one slot, which
 * is every line made before slots could be changed). For any other line the rate is the amount.
 */
function migrateDjRate(db: DatabaseSync) {
  for (const table of ['items', 'recurring_items']) {
    if (columnsOf(db, table).includes('rate_cents')) continue;
    db.exec(`ALTER TABLE ${table} ADD COLUMN rate_cents INTEGER NOT NULL DEFAULT 0 CHECK (rate_cents >= 0)`);
    db.exec(`UPDATE ${table} SET rate_cents = CASE WHEN dj = 1 THEN (amount_cents + slots / 2) / slots ELSE amount_cents END`);
  }
}

/** Runs `fn` inside a transaction, rolling back on error. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
