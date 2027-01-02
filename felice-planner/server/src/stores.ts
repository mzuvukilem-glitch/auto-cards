import type { DatabaseSync } from 'node:sqlite';
import type { Organisation } from '../../shared/types.ts';
import { listOrganisations } from './db.ts';
import { createReports, type Reports } from './reports.ts';
import { createRepo, type Repo } from './repo.ts';

export interface Scope {
  /** The organisations this scope covers: one for a company, all of them for the master view. */
  orgs: Organisation[];
  repo: Repo;
  reports: Reports;
}

/**
 * Hands out the data access for one organisation, or for all of them combined (read-only).
 * `refresh()` picks up organisations added (or changed) since the last time, so an administrator can add one without a restart.
 */
export function createStores(db: DatabaseSync) {
  let organisations: Organisation[] = [];
  let bySlug = new Map<string, Scope>();
  let combined: Scope;

  const make = (orgs: Organisation[]): Scope => {
    const repo = createRepo(db, orgs.map((o) => o.id));
    return { orgs, repo, reports: createReports(db, repo, orgs) };
  };

  function refresh() {
    organisations = listOrganisations(db);
    bySlug = new Map(organisations.map((o) => [o.slug, make([o])]));
    combined = make(organisations);
  }
  refresh();

  return {
    get organisations() {
      return organisations;
    },
    refresh,
    /** Scope for one organisation, or undefined if the slug is unknown. */
    forOrg: (slug: string): Scope | undefined => bySlug.get(slug),
    /** Every organisation together. Reads only. */
    all: (): Scope => combined,
  };
}

export type Stores = ReturnType<typeof createStores>;
