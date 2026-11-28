// metameq over a study's stored biosamples (not an upload): the samples shaped into the
// table metameq reads, and its findings placed back on the grid's cells. The caller runs
// metameq (the Pyodide worker) between the two; nothing here touches it, so both halves
// are tested in node.

import type { Biosample } from '$lib/api';
import { issueIndex, type Fix, type Problem } from '$lib/table/model';
import { AUTO_FIX_RULES, type IssueKind, type Review, type Suggestion } from './review';
import { cellText, metadataFields, sampleLabel, type Column } from './samples';

/** metameq keys every row by this column. */
export const SAMPLE_NAME = 'sample_name';

const LEVEL: Record<IssueKind, Problem['level']> = { error: 'error', type: 'warning', curation: 'warning' };

export type MetameqInput = { headers: string[]; rows: string[][]; tsv: string };

/** A value changed in the browser and not saved: what the sample holds, what the grid
 *  now shows, and why. */
export type Change = { from: string; to: string; why: string };
/** `row:column` → its change; rows are indices into the samples. */
export type Changes = Map<string, Change>;

/** A value as one TSV cell: a tab or line break inside it would split the cell and
 *  shift every cell after it onto the wrong field. */
const asCell = (v: string) => v.replace(/[\t\r\n]+/g, ' ');

/** A value as metameq reads it: a term with a bare-number id (an NCBI Taxonomy
 *  term) as that id, since metameq checks taxon fields as integers; anything else
 *  as the grid shows it. */
function metameqCell(s: Biosample, key: string): string {
  const v = metadataFields(s)[key]?.value as { kind?: string; term_id?: unknown } | null | undefined;
  if (v && typeof v === 'object' && v.kind === 'terminology_term' && /^\d+$/.test(String(v.term_id ?? ''))) return String(v.term_id);
  return cellText(s, key);
}

/** The samples as metameq's input: `sample_name` (each sample's public label), then
 *  one column per field, one row per sample in `samples` order, so row i is grid row i.
 *  A changed cell carries its new value. */
export function metameqInput(samples: Biosample[], columns: Column[], changes: Changes = new Map()): MetameqInput {
  const fields = columns.map((c) => c.key).filter((k) => k !== SAMPLE_NAME);
  const headers = [SAMPLE_NAME, ...fields];
  const rows = samples.map((s, r) =>
    [sampleLabel(s), ...fields.map((k) => changes.get(`${r}:${k}`)?.to ?? metameqCell(s, k))].map(asCell)
  );
  const tsv = [headers, ...rows].map((cells) => cells.join('\t')).join('\n');
  return { headers, rows, tsv };
}

export type Placed = {
  /** `row:column` → message, for Sheet's `issues`. */
  issues: Map<string, string>;
  /** Every finding for ProblemList: on its cell, or table-level when its sample or
   *  field is not on the grid. */
  problems: Problem[];
};

function fixOf(s: Suggestion | undefined): Fix | undefined {
  if (!s) return undefined;
  const source = AUTO_FIX_RULES.has(s.rule) ? 'auto' : s.rule === 'llm' ? 'llm' : 'suggested';
  return { value: s.value, label: s.label, source };
}

/** metameq's findings on the grid. `idColumn` is the grid column holding the sample
 *  label, where a finding on `sample_name` belongs. Several findings on one cell are
 *  all kept. A finding with a suggestion carries it as its fix, except on the id
 *  column, which names the sample. Unknown host/sample types are left out: the
 *  type picker owns those rows. */
export function placeReview(review: Review, input: MetameqInput, idColumn: string): Placed {
  const rowOf = new Map(input.rows.map((cells, r) => [cells[0], r]));
  const fields = new Set(input.headers);
  // A field metameq requires that the study doesn't have: one line, with a count.
  const absent = new Map<string, { level: Problem['level']; samples: Set<string> }>();
  const problems: Problem[] = review.issues.filter((issue) => issue.kind !== 'type').flatMap((issue): Problem[] => {
    const row = rowOf.get(issue.sample);
    const level = LEVEL[issue.kind];
    if (!fields.has(issue.field) && !issue.value) {
      const a = absent.get(issue.field) ?? { level, samples: new Set<string>() };
      a.samples.add(issue.sample);
      absent.set(issue.field, a);
      return [];
    }
    if (row === undefined || !fields.has(issue.field)) return [{ level, message: `${issue.field}: ${issue.message}` }];
    const column = issue.field === SAMPLE_NAME ? idColumn : issue.field;
    const p: Problem = { level, message: issue.message, at: { row, column, label: issue.sample, value: issue.value ?? undefined } };
    const fix = column === idColumn ? undefined : fixOf(issue.suggestions[0]);
    if (fix) p.fix = fix;
    return [p];
  });
  for (const [field, a] of absent) {
    const n = a.samples.size;
    problems.push({ level: a.level, message: `${field}: required, missing from ${n === rowOf.size ? 'every sample' : `${n} ${n === 1 ? 'sample' : 'samples'}`}` });
  }
  const issues = issueIndex(problems.flatMap((p) => (p.at ? [{ row: p.at.row, column: p.at.column, message: p.message }] : [])));
  return { issues, problems };
}

/** `changes` plus each fixable problem's fix. A cell changed twice keeps its first
 *  `from`; a fix back to the stored value drops the change. */
export function withFixes(changes: Changes, problems: Problem[]): Changes {
  const next = new Map(changes);
  for (const p of problems) {
    if (!p.at || !p.fix) continue;
    const key = `${p.at.row}:${p.at.column}`;
    const from = changes.get(key)?.from ?? p.at.value ?? '';
    if (p.fix.value === from) next.delete(key);
    else next.set(key, { from, to: p.fix.value, why: p.fix.label });
  }
  return next;
}
