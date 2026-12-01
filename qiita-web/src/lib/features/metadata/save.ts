// Writing the Samples tab's changes back: one metadata upsert per changed biosample,
// keyed by field display name. A write names a term by its id, and there is no route to
// look one up, so a term typed as its label is written as the id another sample of the
// study holds it under.

import { api, type ApiResult, type Biosample } from '$lib/api';
import { createFields, isMissingTerm, planFields } from './fields';
import { metadataFields, sampleLabel, type Column } from './samples';
import type { Changes } from './validate';

export type Patch = { biosample_idx: number; label: string; metadata: Record<string, string>; keys: string[] };
/** A change that can't be written as it stands, and why. */
export type Refusal = { key: string; label: string; reason: string };

/** Each column's display name and type, and each term's id by its label, from what the
 *  samples hold. */
function fieldInfo(samples: Biosample[]) {
  const name = new Map<string, string>();
  const type = new Map<string, string>();
  const termId = new Map<string, Map<string, string>>();
  for (const s of samples)
    for (const [key, f] of Object.entries(metadataFields(s))) {
      if (!name.has(key)) name.set(key, (key in (s.global_metadata ?? {}) && f.display_name) || key.replace(/^local:/, ''));
      if (!type.has(key)) type.set(key, f.data_type);
      const v = f.value as { kind?: string; term_id?: string; label?: string } | null;
      if (v && typeof v === 'object' && v.kind === 'terminology_term' && v.label && v.term_id) {
        const ids = termId.get(key) ?? termId.set(key, new Map()).get(key)!;
        ids.set(v.label, v.term_id);
      }
    }
  return { name, type, termId };
}

/** The writes `changes` make, one per changed biosample, and the changes that can't be
 *  written: a cleared value (a write upserts, it never removes; a missing-value term
 *  says why there is none). A column no sample holds is one a fix added, written under
 *  its own name. */
export function patchesOf(samples: Biosample[], changes: Changes): { patches: Patch[]; refused: Refusal[] } {
  const info = fieldInfo(samples);
  const byRow = new Map<number, Patch>();
  const refused: Refusal[] = [];
  for (const [key, change] of changes) {
    const at = key.indexOf(':');
    const row = Number(key.slice(0, at));
    const column = key.slice(at + 1);
    const s = samples[row];
    if (!s) continue;
    const to = change.to.trim();
    if (!to) {
      refused.push({ key, label: sampleLabel(s), reason: `${column}: a value can't be cleared; enter a missing-value term such as "not provided"` });
      continue;
    }
    const value = info.type.get(column) === 'terminology' && !isMissingTerm(to) ? (info.termId.get(column)?.get(to) ?? to) : to;
    const patch = byRow.get(row) ?? byRow.set(row, { biosample_idx: s.biosample_idx, label: sampleLabel(s), metadata: {}, keys: [] }).get(row)!;
    patch.metadata[info.name.get(column) ?? column] = value;
    patch.keys.push(key);
  }
  return { patches: [...byRow.values()], refused };
}

/** The columns a set of changes writes that the study has no field for yet. */
export function addedColumns(columns: Column[], changes: Changes): { name: string; values: string[] }[] {
  const known = new Set(columns.map((c) => c.key));
  const values = new Map<string, string[]>();
  for (const [key, c] of changes) {
    const column = key.slice(key.indexOf(':') + 1);
    if (!known.has(column)) (values.get(column) ?? values.set(column, []).get(column)!).push(c.to);
  }
  return [...values].map(([name, v]) => ({ name, values: v }));
}

export type SaveResult = { saved: Patch[]; failed: { patch: Patch; detail: string }[] };

const CONC = 6;

/** Create the fields the changes need, then write every patch, CONC at a time. A refused
 *  field stops everything before any write; a refused write fails only its sample. */
export async function save(studyIdx: number, columns: Column[], changes: Changes, patches: Patch[]): Promise<ApiResult<SaveResult>> {
  const added = addedColumns(columns, changes);
  if (added.length) {
    const planned = await planFields(studyIdx, added);
    if (!planned.ok) return planned;
    const created = await createFields(studyIdx, planned.data);
    if (!created.ok) return created;
  }
  const out: SaveResult = { saved: [], failed: [] };
  for (let k = 0; k < patches.length; k += CONC) {
    const batch = patches.slice(k, k + CONC);
    const rs = await Promise.all(batch.map((p) => api.patchBiosampleMetadata(studyIdx, p.biosample_idx, p.metadata)));
    rs.forEach((r, i) => (r.ok ? out.saved.push(batch[i]) : out.failed.push({ patch: batch[i], detail: r.detail })));
  }
  return { ok: true, status: 200, data: out };
}
