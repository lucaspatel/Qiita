// Names for principal idxs, kept in this browser only. No route turns an idx into a
// person; this remembers the pairs the API has already shown this viewer (their own
// whoami and profile, a study's access list, an admin lookup) and the labels they type
// themselves, so an `owner_idx` reads as a name wherever it appears. Per environment:
// an idx means nothing across deployments.
import { isProduction, scopedKey } from './environment';
import { KNOWN_PEOPLE } from './knownPeople';

const KEY = 'qiita-web:people:v2';

export type Person = {
  /** As the API gave it, or as production's known list has it. */
  email?: string;
  display_name?: string;
  /** The viewer's own label; wins over everything the API gave. */
  alias?: string;
};

function load(): Record<number, Person> {
  let stored: Record<number, Person> = {};
  try {
    if (typeof localStorage !== 'undefined') stored = JSON.parse(localStorage.getItem(scopedKey(KEY)) ?? '{}');
  } catch {
    // Unreadable storage starts from the defaults alone.
  }
  const out: Record<number, Person> = {};
  if (isProduction())
    for (const [idx, p] of Object.entries(KNOWN_PEOPLE)) out[Number(idx)] = { ...p };
  for (const [idx, p] of Object.entries(stored)) out[Number(idx)] = { ...out[Number(idx)], ...p };
  return out;
}

function save(all: Record<number, Person>): void {
  try {
    localStorage.setItem(scopedKey(KEY), JSON.stringify(all));
  } catch {
    // A private window or blocked storage keeps the names for this page only.
  }
}

class People {
  all = $state<Record<number, Person>>(load());

  /** Record what the API said about `idx`; the viewer's alias is kept. */
  learn(idx: number | null | undefined, seen: { email?: string | null; display_name?: string | null }): void {
    if (idx == null) return;
    const was = this.all[idx] ?? {};
    const next: Person = {
      ...was,
      ...(seen.email ? { email: seen.email } : {}),
      ...(seen.display_name?.trim() ? { display_name: seen.display_name.trim() } : {})
    };
    if (next.email === was.email && next.display_name === was.display_name) return;
    this.all = { ...this.all, [idx]: next };
    save(this.all);
  }

  /** Set (or, with an empty label, clear) the viewer's own label for `idx`. */
  setAlias(idx: number, alias: string): void {
    const { alias: _, ...rest } = this.all[idx] ?? {};
    const next: Person = alias.trim() ? { ...rest, alias: alias.trim() } : rest;
    this.all = { ...this.all, [idx]: next };
    if (!next.email && !next.display_name && !next.alias) delete this.all[idx];
    save(this.all);
  }

  forget(idx: number): void {
    const { [idx]: _, ...rest } = this.all;
    this.all = rest;
    save(this.all);
  }

  /** The best name known for `idx`, or null. */
  name(idx: number): string | null {
    const p = this.all[idx];
    return p?.alias ?? p?.display_name ?? p?.email ?? null;
  }
}

export const people = new People();

/** Whether a field holds a principal idx (`owner_idx`, `created_by_idx`, ...). */
export const isPrincipalField = (key: string) =>
  key.endsWith('principal_idx') ||
  key.endsWith('_by_idx') ||
  key === 'owner_idx' ||
  key === 'principal_investigator_idx';

/** A principal field's label without its idx suffix: `created_by_idx` → `created_by`. */
export const principalFieldLabel = (key: string) => key.replace(/_idx$/, '');
