// Renaming an upload's columns to the field names the bulk import's report suggests.
// The server finds the names; this only applies the user's pick to the names sent.

import type { BulkImportPreview } from '$lib/api';

/** One rename, from the name a column is sent under to the name it is sent under next. */
export type Rename = { from: string; to: string };
type NearMatch = BulkImportPreview['report']['new_study_local_field_columns'][number]['near_matches'][number];

/** The name `column` is sent under after `renames`, applied in order. */
export function sentAs(renames: Rename[], column: string): string {
  return renames.reduce((name, r) => (name === r.from ? r.to : name), column);
}

/** Why `from` can't be sent as `to`, or null when it can. `names` is every name the
 *  upload sends now; the server reads two of one name as one column, so names are
 *  compared exactly, and a case-only rename does not collide with itself. */
export function refusal(names: string[], from: string, to: string): string | null {
  if (!names.includes(from)) return `No column ${from}`;
  if (to === from) return `${from} already has that name`;
  if (names.includes(to)) return `Another column is already ${to}`;
  return null;
}

/** `renames` with `from` sent as `to`, or the reason it can't be. */
export function withRename(renames: Rename[], names: string[], from: string, to: string): Rename[] | { refused: string } {
  const why = refusal(names, from, to);
  return why ? { refused: why } : [...renames, { from, to }];
}

/** The names a new column could be renamed to so that it fills an existing field. The
 *  import matches a global field on its display name (it is not sent
 *  `global_internal_names`), so an internal name would still name no field. */
export function offers(nearMatches: NearMatch[]): string[] {
  return [...new Set(nearMatches.filter((m) => m.name_kind === 'display_name').map((m) => m.name))];
}
