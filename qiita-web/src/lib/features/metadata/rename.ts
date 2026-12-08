// Renaming an upload's columns to the field names the bulk import's report suggests.
// The server finds the names; this only applies the user's pick to the names sent.

import type { BulkImportPreview } from '$lib/api';

/** One rename: a column's sent name before and after it. */
export type Rename = { from: string; to: string };
type NearMatch = BulkImportPreview['report']['new_study_local_field_columns'][number]['near_matches'][number];

/** The name `column` is sent under after `renames`, applied in order. */
export function sentAs(renames: Rename[], column: string): string {
  return renames.reduce((name, r) => (name === r.from ? r.to : name), column);
}

/** Why `from` can't be sent as `to`, or null when it can. `names` is every name the
 *  upload sends now. The import keys columns by exact name, so names are compared
 *  exactly, and a case-only rename does not collide with itself. */
export function refusal(names: string[], from: string, to: string): string | null {
  if (!names.includes(from)) return `No column ${from}`;
  if (to === from) return `${from} is already named ${to}`;
  if (names.includes(to)) return `Another column is already named ${to}`;
  return null;
}

/** `renames` with `from` sent as `to`, or the reason it can't be. */
export function withRename(renames: Rename[], names: string[], from: string, to: string): Rename[] | { refused: string } {
  const why = refusal(names, from, to);
  return why ? { refused: why } : [...renames, { from, to }];
}

/** A field that the report says resembles a column, which a rename to it would fill.
 *  Similar names are often different fields, so this says what the field is. */
export type Offer = {
  name: string;
  source: NearMatch['source'];
  /** It is in the field lists read; when not, nothing below is known. */
  found: boolean;
  description: string | null;
  dataType: string | null;
  /** Its values are terms from a controlled vocabulary. */
  controlled: boolean;
};
type FieldInfo = { display_name: string; description: string | null; data_type: string; terminology_idx: number | null };
type StudyFieldInfo = FieldInfo & { biosample_global_field_idx: number | null };
type GlobalFieldInfo = FieldInfo & { biosample_global_field_idx: number };

/** The fields a new column could be renamed to so that it fills one, each described from
 *  the study's and the global fields' lists (the report names them only). The import
 *  matches a global field on its display name (it is not sent `global_internal_names`),
 *  so an internal name would still name no field. */
export function offers(nearMatches: NearMatch[], study: StudyFieldInfo[], global: GlobalFieldInfo[]): Offer[] {
  const seen = new Set<string>();
  return nearMatches.flatMap((m) => {
    if (m.name_kind !== 'display_name' || seen.has(m.name)) return [];
    seen.add(m.name);
    const own = m.source === 'study' ? study.find((f) => f.display_name === m.name) : undefined;
    // A study field linked to a global field is described by it.
    const linked = own?.biosample_global_field_idx != null ? global.find((g) => g.biosample_global_field_idx === own.biosample_global_field_idx) : undefined;
    const f = m.source === 'global' ? global.find((g) => g.display_name === m.name) : own;
    return [
      {
        name: m.name,
        source: m.source,
        found: !!f,
        description: f?.description ?? linked?.description ?? null,
        dataType: f?.data_type ?? null,
        controlled: (f?.terminology_idx ?? linked?.terminology_idx ?? null) != null
      }
    ];
  });
}
