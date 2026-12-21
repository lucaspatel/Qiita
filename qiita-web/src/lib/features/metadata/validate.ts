// metameq over a sheet of metadata — a study's stored samples or a sheet being added:
// the table metameq reads, its findings placed back on the sheet's cells, and the values
// its extension would fill in offered as fixes. The caller runs metameq (the Pyodide
// worker) between the two halves; nothing here touches it, so both are tested in node.

import type { Problem } from '$lib/table/model';
import { issueIndex, type Fix } from '$lib/table/model';
import { METAMEQ_ALIASES } from './metameqAliases';
import type { Issue, IssueKind, Review } from './review';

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

export type MetameqInput = {
  /** The sheet's own columns, `sample_name` first, and its rows under them. */
  headers: string[];
  rows: string[][];
  /** What metameq reads: the sheet, plus a copy of each column it names otherwise. */
  tsv: string;
  /** metameq's name for a field -> the sheet column its findings belong on. */
  columnOf: Map<string, string>;
};

/** A value as one TSV cell: a tab or line break inside it would split the cell and
 *  shift every cell after it onto the wrong field. */
const asCell = (v: string) => v.replace(/[\t\r\n]+/g, ' ');

/** The sheet as metameq's input: `sample_name`, then every column, one row per sheet row
 *  in order, so input row i is sheet row i. A changed cell carries its new value. A
 *  column metameq knows by another name (METAMEQ_ALIASES) goes in under that name too. */
export function metameqInput(sheet: Sheet, changes: Changes = new Map()): MetameqInput {
  const fields = columnsOf(sheet, changes).filter((k) => k !== SAMPLE_NAME);
  const headers = [SAMPLE_NAME, ...fields];
  const rows = sheet.names.map((name, r) => [name, ...fields.map((k) => cellOf(sheet, changes, r, k))].map(asCell));
  const at = new Map(headers.map((h, i) => [h, i]));
  const columnOf = new Map<string, string>();
  const copies: [string, number][] = [];
  for (const [field, names] of Object.entries(METAMEQ_ALIASES)) {
    if (at.has(field)) continue;
    const found = names.find((n) => at.has(n));
    if (found === undefined) continue;
    columnOf.set(field, found);
    copies.push([field, at.get(found)!]);
  }
  const tsv = [[...headers, ...copies.map(([f]) => f)], ...rows.map((cells) => [...cells, ...copies.map(([, i]) => cells[i])])]
    .map((cells) => cells.join('\t'))
    .join('\n');
  return { headers, rows, tsv, columnOf };
}

const LEVEL: Record<IssueKind, Problem['level']> = { error: 'error', type: 'warning' };

export type Placed = {
  /** `row:column` → message, for the grid's `issues`. */
  issues: Map<string, string>;
  /** Every finding for ProblemList: on its cell, or table-level when its sample or
   *  field is not on the sheet. */
  problems: Problem[];
};

/** A finding's fix: the metadata assistant's suggestion, else the one value the field
 *  allows when the value isn't it. */
function fixOf(issue: Issue): Fix | undefined {
  const s = issue.suggestions[0];
  if (s) return { value: s.value, label: s.label, source: s.rule === 'llm' ? 'llm' : 'suggested' };
  const only = issue.allowed?.length === 1 ? issue.allowed[0] : undefined;
  return only === undefined ? undefined : { value: only, label: `${only} (the only allowed value)`, source: 'suggested' };
}

/** Each sample name's rows, in sheet order. A name the sheet repeats has several; the
 *  sheet's own check flags it (`repeatedNames`), and findings still land by row. */
function rowsByName(input: MetameqInput): Map<string, number[]> {
  const out = new Map<string, number[]>();
  input.rows.forEach((cells, r) => (out.get(cells[0]) ?? out.set(cells[0], []).get(cells[0])!).push(r));
  return out;
}

/** metameq's findings on the sheet. `idColumn` is the grid column holding the sample
 *  name, where a finding on `sample_name` belongs. Several findings on one cell are all
 *  kept, once each (a column metameq reads under two names fails twice alike). A suggestion is carried as the finding's fix, except on the id column, which
 *  names the sample. Unknown host/sample types are left out: the type picker owns those
 *  rows. metameq names a row by its sample name alone, so a finding on a repeated name
 *  goes to the row of that name holding the value it found. */
export function placeReview(review: Review, input: MetameqInput, idColumn: string): Placed {
  const rowsOf = rowsByName(input);
  const colOf = new Map(input.headers.map((h, i) => [h, i]));
  const rowOf = (sample: string, field: string, value: string | null): number | undefined => {
    const rows = rowsOf.get(sample);
    const c = colOf.get(field);
    if (!rows || rows.length === 1 || c === undefined) return rows?.[0];
    return rows.find((r) => input.rows[r][c].trim() === (value ?? '').trim()) ?? rows[0];
  };
  const fields = new Set(input.headers);
  // A field metameq requires that the sheet doesn't have: one line, with a count.
  const absent = new Map<string, { level: Problem['level']; samples: Set<string> }>();
  const seen = new Set<string>();
  const problems: Problem[] = review.issues.filter((issue) => issue.kind !== 'type').flatMap((issue): Problem[] => {
    const field = input.columnOf.get(issue.field) ?? issue.field;
    const row = rowOf(issue.sample, field, issue.value);
    const level = LEVEL[issue.kind];
    if (!fields.has(field) && !issue.value) {
      const a = absent.get(field) ?? { level, samples: new Set<string>() };
      a.samples.add(issue.sample);
      absent.set(field, a);
      return [];
    }
    if (row === undefined || !fields.has(field)) return [{ level, message: `${field}: ${issue.message}` }];
    const key = `${row}:${field}:${issue.message}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const column = field === SAMPLE_NAME ? idColumn : field;
    const p: Problem = { level, message: issue.message, at: { row, column, label: issue.sample, value: issue.value ?? undefined } };
    const fix = column === idColumn ? undefined : fixOf(issue);
    if (fix) p.fix = fix;
    return [p];
  });
  for (const [field, a] of absent) {
    const n = a.samples.size;
    problems.push({ level: a.level, message: `${field}: required, missing from ${n === rowsOf.size ? 'every sample' : `${n} ${n === 1 ? 'sample' : 'samples'}`}` });
  }
  const issues = issueIndex(problems.flatMap((p) => (p.at ? [{ row: p.at.row, column: p.at.column, message: p.message }] : [])));
  return { issues, problems };
}

/** Each empty or absent cell metameq's extension fills, as a fix of metameq's own value,
 *  on the sheet's column for the field.
 *  `extended` is its extended metadata, one record per row, keyed by sample name: the
 *  k-th record of a name is the k-th row of that name. */
export function extensionFixes(
  input: MetameqInput,
  extended: Record<string, unknown>[] | null | undefined,
  transformed: string[] = []
): Problem[] {
  const rewrites = new Set(transformed);
  const unclaimed = rowsByName(input);
  const colOf = new Map(input.headers.map((h, i) => [h, i]));
  const out: Problem[] = [];
  for (const record of extended ?? []) {
    const name = String(record[SAMPLE_NAME] ?? '');
    const row = unclaimed.get(name)?.shift();
    if (row === undefined) continue;
    const fixed = new Set<string>();
    for (const [field, raw] of Object.entries(record)) {
      const value = raw == null ? '' : String(raw);
      const column = input.columnOf.get(field) ?? field;
      const c = colOf.get(column);
      const had = c === undefined ? '' : input.rows[row][c].trim();
      if (column === SAMPLE_NAME || !value.trim() || fixed.has(column)) continue;
      // A filled cell is offered only where metameq rewrote it, which it checked in the
      // rewritten form: a must-fix until the rewrite is applied. A rewrite that only
      // extends the value (a date given a time) leaves it as valid as it was.
      if (had) {
        if (!rewrites.has(field) || value.startsWith(had)) continue;
        fixed.add(column);
        out.push({
          level: 'error',
          message: `metameq writes '${value}'`,
          at: { row, column, label: name, value: had },
          fix: { value, label: value, source: 'auto' }
        });
        continue;
      }
      fixed.add(column);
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
