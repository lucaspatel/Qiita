// The study fields a set of metadata columns needs before it can be written. A metadata
// write names each field by display name and never creates one, so a column the study
// lacks is a 422 for the whole write. Used by Add samples and by saving the Samples tab.

import { api, type ApiResult, type BiosampleStudyField, type Schemas } from '$lib/api';

export type GlobalField = Schemas['BiosampleGlobalFieldResponse'];
export type FieldCreate = Schemas['BiosampleStudyFieldCreateRequest'];

/** The values the server reads as a missing-value marker in a field of any type. */
const MISSING_TERMS = new Set(['not applicable', 'not collected', 'not provided', 'restricted access']);
export const isMissingTerm = (v: string) => MISSING_TERMS.has(v.trim()) || v.trim().startsWith('missing: ');

/** What labs write for "no value" that the server does not read as one, and INSDC's bare
 *  "missing". Not missing-value markers to write, but no evidence of a column's type. */
const LAB_MISSING = new Set(['na', 'n/a', 'n.a.', 'nan', 'null', 'none', 'missing', 'unknown', '-', '--', '.', '?', '#n/a']);
const isBlankish = (v: string) => !v || isMissingTerm(v) || LAB_MISSING.has(v.toLowerCase());
/** A plain decimal: an optional sign, digits with an optional fraction, an optional
 *  exponent. Not `Number()`, which also reads hex, binary and "Infinity". */
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** `numeric` when every value that isn't blank or a missing-value spelling is a decimal
 *  number, and there is one; else `text`, which takes anything. */
export function sniffType(values: string[]): 'numeric' | 'text' {
  const real = values.map((v) => v.trim()).filter((v) => !isBlankish(v));
  return real.length && real.every((v) => DECIMAL.test(v)) ? 'numeric' : 'text';
}

/** The fields to create so that every column resolves on the study: none for a name the
 *  study or a global field already answers to by display name; a link for a name that is
 *  a global field's internal name (a lab sheet's spelling of it); a study-local field,
 *  typed from its values, for anything else. */
export function fieldsToCreate(
  columns: { name: string; values: string[] }[],
  studyFields: BiosampleStudyField[],
  globalFields: GlobalField[]
): FieldCreate[] {
  const known = new Set([...studyFields, ...globalFields].map((f) => f.display_name));
  const byInternal = new Map(globalFields.map((f) => [f.internal_name, f]));
  return columns
    .filter((c) => !known.has(c.name))
    .map((c) => {
      const global = byInternal.get(c.name);
      return global
        ? { display_name: c.name, biosample_global_field_idx: global.biosample_global_field_idx }
        : { display_name: c.name, data_type: sniffType(c.values) };
    });
}

/** What `columns` need, read from the study and the global fields. */
export async function planFields(
  studyIdx: number,
  columns: { name: string; values: string[] }[]
): Promise<ApiResult<FieldCreate[]>> {
  const [study, global] = await Promise.all([api.biosampleFields(studyIdx), api.biosampleGlobalFields()]);
  if (!study.ok) return study;
  if (!global.ok) return global;
  return { ok: true, status: 200, data: fieldsToCreate(columns, study.data, global.data) };
}

/** Create `fields` on the study, in order, stopping at the first refusal. A field created
 *  before a later refusal stays: the next attempt finds it and creates only the rest. */
export async function createFields(studyIdx: number, fields: FieldCreate[]): Promise<ApiResult<number>> {
  for (const f of fields) {
    const r = await api.createBiosampleField(studyIdx, f);
    if (!r.ok) return { ...r, detail: `creating field ${f.display_name}: ${r.detail}` };
  }
  return { ok: true, status: 201, data: fields.length };
}
