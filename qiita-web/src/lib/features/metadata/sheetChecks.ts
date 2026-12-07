// Plain checks on a sheet that metameq doesn't make: sample names used twice, columns
// that repeat each other, and columns that may hold personal information. Deterministic,
// local, no LLM. Drawn from
// the coded checks of AmandaBirmingham/metadata-cleanup-skill (S3-01, S3-02, S3-05,
// S3-06); the LLM's PII check (src/lib/llm/checks.ts) covers what patterns can't.

import { piiName, piiPatterns } from '$lib/llm/profile';
import type { Problem } from '$lib/table/model';
import { isMissingTerm } from './fields';
import { SAMPLE_NAME, type MetameqInput } from './validate';

/** Rows two columns must both fill before they are compared. */
const MIN_ROWS = 3;

/** Pairs the standard itself requires to match: not a redundancy to report. */
const STANDARD_COPIES = new Set(['qiita_sample_type\u0000sample_type']);
const copies = (a: string, b: string) => STANDARD_COPIES.has([a, b].sort().join('\u0000'));

/** A value, not empty or a missing-value term: only these make two columns alike. */
const real = (v: string) => !!v && !isMissingTerm(v.toLowerCase());

export function sheetChecks(input: MetameqInput): Problem[] {
  const out: Problem[] = [];
  const cols = input.headers.map((h, c) => ({ h, values: input.rows.map((r) => (r[c] ?? '').trim()) })).filter((x) => x.h !== SAMPLE_NAME);

  // Identical columns, or identical but for case: one is probably redundant. Only real
  // values count: rows both leave missing are skipped, and each column needs two.
  const worth = cols.filter((x) => new Set(x.values.filter(real)).size >= 2);
  for (let i = 0; i < worth.length; i++)
    for (let j = i + 1; j < worth.length; j++) {
      const [a, b] = [worth[i], worth[j]];
      const pairs = a.values.map((v, r) => [v, b.values[r]]).filter(([x, y]) => real(x) || real(y));
      if (pairs.length < MIN_ROWS || copies(a.h, b.h)) continue;
      if (pairs.every(([x, y]) => x === y)) out.push({ level: 'warning', message: `${a.h}, ${b.h}: identical columns` });
      else if (pairs.every(([x, y]) => x.toLowerCase() === y.toLowerCase()))
        out.push({ level: 'warning', message: `${a.h}, ${b.h}: identical but for case` });
    }

  // Personal information: by column name, then by value pattern on its cells.
  for (const { h, values } of cols) {
    if (!values.some(Boolean)) continue;
    if (piiName(h)) {
      out.push({ level: 'warning', message: `${h}: may identify a person (by its name)` });
      continue;
    }
    values.forEach((v, row) => {
      for (const label of piiPatterns(v))
        out.push({ level: 'warning', message: `may identify a person (${label})`, at: { row, column: h, label: input.rows[row][0], value: v } });
    });
  }
  return out;
}

/** A sample name on more than one row, as an error on each of its rows' `column` cell:
 *  each sample needs its own name, or the rows can't be told apart (the server refuses
 *  the second). Runs on every sheet, whether or not metameq can. */
export function repeatedNames(names: string[], column: string): Problem[] {
  const rows = new Map<string, number[]>();
  names.forEach((n, r) => {
    const name = n.trim();
    if (name) (rows.get(name) ?? rows.set(name, []).get(name)!).push(r);
  });
  return [...rows].flatMap(([name, rs]) => {
    if (rs.length < 2) return [];
    const message = `'${name}' is used more than once (rows ${rs.map((r) => r + 1).join(', ')}): each sample needs its own name`;
    return rs.map((row): Problem => ({ level: 'error', message, at: { row, column, label: `row ${row + 1}`, value: name } }));
  });
}
