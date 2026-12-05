// metameq over a sheet of metadata — a study's stored samples or a sheet being added:
// the table metameq reads, its findings placed back on the sheet's cells, and the values
// its extension would fill in offered as fixes. The caller runs metameq (the Pyodide
// worker) between the two halves; nothing here touches it, so both are tested in node.

import type { Problem } from '$lib/table/model';
import { issueIndex, type Fix } from '$lib/table/model';
import type { IssueKind, Review, Suggestion } from './review';

/** metameq keys every row by this column. */
export const SAMPLE_NAME = 'sample_name';

/** What metameq checks: each row's sample name (unique, metameq's key) and its values by
 *  column. A column a row lacks reads as empty. */
export type Sheet = { names: string[]; columns: string[]; rows: Record<string, string>[] };

/** A value changed in the browser and not saved: what the sheet holds, what it now
 *  shows, and why. */
export type Change = { from: string; to: string; why: string };
/** `row:column` → its change; rows are indices into the sheet. */
export type Changes = Map<string, Change>;

/** The sheet's columns, then any that only a change writes (a column the standard adds),
 *  in the order first written. */
export function columnsOf(sheet: Sheet, changes: Changes): string[] {
  const out = [...sheet.columns];
  const seen = new Set(out);
  for (const key of changes.keys()) {
    const column = key.slice(key.indexOf(':') + 1);
    if (!seen.has(column)) {
      seen.add(column);
      out.push(column);
    }
  }
  return out;
}

/** A cell as the sheet now shows it: its change, else its stored value. */
export const cellOf = (sheet: Sheet, changes: Changes, row: number, column: string): string =>
  changes.get(`${row}:${column}`)?.to ?? sheet.rows[row]?.[column] ?? '';

export type MetameqInput = { headers: string[]; rows: string[][]; tsv: string };

/** A value as one TSV cell: a tab or line break inside it would split the cell and
 *  shift every cell after it onto the wrong field. */
const asCell = (v: string) => v.replace(/[\t\r\n]+/g, ' ');

/** The sheet as metameq's input: `sample_name`, then every column, one row per sheet row
 *  in order, so input row i is sheet row i. A changed cell carries its new value. */
export function metameqInput(sheet: Sheet, changes: Changes = new Map()): MetameqInput {
  const fields = columnsOf(sheet, changes).filter((k) => k !== SAMPLE_NAME);
  const headers = [SAMPLE_NAME, ...fields];
  const rows = sheet.names.map((name, r) => [name, ...fields.map((k) => cellOf(sheet, changes, r, k))].map(asCell));
  const tsv = [headers, ...rows].map((cells) => cells.join('\t')).join('\n');
  return { headers, rows, tsv };
}

const LEVEL: Record<IssueKind, Problem['level']> = { error: 'error', type: 'warning' };

export type Placed = {
  /** `row:column` → message, for the grid's `issues`. */
  issues: Map<string, string>;
  /** Every finding for ProblemList: on its cell, or table-level when its sample or
   *  field is not on the sheet. */
  problems: Problem[];
};

/** Only the metadata assistant proposes a value for a finding; metameq names the rule. */
function fixOf(s: Suggestion | undefined): Fix | undefined {
  return s ? { value: s.value, label: s.label, source: s.rule === 'llm' ? 'llm' : 'suggested' } : undefined;
}

/** metameq's findings on the sheet. `idColumn` is the grid column holding the sample
 *  name, where a finding on `sample_name` belongs. Several findings on one cell are all
 *  kept. A suggestion is carried as the finding's fix, except on the id column, which
 *  names the sample. Unknown host/sample types are left out: the type picker owns those
 *  rows. */
export function placeReview(review: Review, input: MetameqInput, idColumn: string): Placed {
  const rowOf = new Map(input.rows.map((cells, r) => [cells[0], r]));
  const fields = new Set(input.headers);
  // A field metameq requires that the sheet doesn't have: one line, with a count.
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

/** Each empty or absent cell metameq's extension fills, as a fix of metameq's own value.
 *  `extended` is its extended metadata, one record per sample, keyed by sample name. */
export function extensionFixes(input: MetameqInput, extended: Record<string, unknown>[] | null | undefined): Problem[] {
  const rowOf = new Map(input.rows.map((cells, r) => [cells[0], r]));
  const colOf = new Map(input.headers.map((h, i) => [h, i]));
  const out: Problem[] = [];
  for (const record of extended ?? []) {
    const name = String(record[SAMPLE_NAME] ?? '');
    const row = rowOf.get(name);
    if (row === undefined) continue;
    for (const [column, raw] of Object.entries(record)) {
      const value = raw == null ? '' : String(raw);
      const c = colOf.get(column);
      if (column === SAMPLE_NAME || !value.trim() || (c !== undefined && input.rows[row][c].trim())) continue;
      out.push({
        level: 'warning',
        message: c === undefined ? `missing; metameq adds '${value}'` : `empty; metameq fills '${value}'`,
        at: { row, column, label: name, value: '' },
        fix: { value, label: `${value} (metameq's default)`, source: 'auto' }
      });
    }
  }
  return out;
}

/** `changes` plus each fixable problem's fix. A cell changed twice keeps its first
 *  `from`; a fix back to the stored value (but for surrounding spaces) drops the change. */
export function withFixes(changes: Changes, problems: Problem[]): Changes {
  return withValues(
    changes,
    problems.flatMap((p) => (p.at && p.fix ? [{ row: p.at.row, column: p.at.column, value: p.fix.value, from: p.at.value ?? '', why: p.fix.label }] : []))
  );
}

/** `changes` plus each edit typed into the sheet. */
export function withEdits(sheet: Sheet, changes: Changes, edits: { row: number; column: string; value: string }[]): Changes {
  return withValues(
    changes,
    edits.map((e) => ({ ...e, from: sheet.rows[e.row]?.[e.column] ?? '', why: 'Edited' }))
  );
}

function withValues(changes: Changes, writes: { row: number; column: string; value: string; from: string; why: string }[]): Changes {
  const next = new Map(changes);
  for (const w of writes) {
    const key = `${w.row}:${w.column}`;
    const from = changes.get(key)?.from ?? w.from;
    if (w.value.trim() === from.trim()) next.delete(key);
    else next.set(key, { from, to: w.value, why: w.why });
  }
  return next;
}
