// Plain checks on a sheet that metameq doesn't make: columns that repeat each other, and
// columns that may hold personal information. Deterministic, local, no LLM. Drawn from
// the coded checks of AmandaBirmingham/metadata-cleanup-skill (S3-01, S3-02, S3-05,
// S3-06); the LLM's PII check (src/lib/llm/checks.ts) covers what patterns can't.

import { piiName, piiPatterns } from '$lib/llm/profile';
import type { Problem } from '$lib/table/model';
import { SAMPLE_NAME, type MetameqInput } from './validate';

/** Rows two columns must both fill before they are compared. */
const MIN_ROWS = 3;

export function sheetChecks(input: MetameqInput): Problem[] {
  const out: Problem[] = [];
  const cols = input.headers.map((h, c) => ({ h, values: input.rows.map((r) => (r[c] ?? '').trim()) })).filter((x) => x.h !== SAMPLE_NAME);

  // Identical columns, or identical but for case: one is probably redundant.
  const worth = cols.filter((x) => x.values.filter(Boolean).length >= MIN_ROWS && new Set(x.values).size >= 2);
  for (let i = 0; i < worth.length; i++)
    for (let j = i + 1; j < worth.length; j++) {
      const [a, b] = [worth[i], worth[j]];
      if (a.values.every((v, r) => v === b.values[r])) out.push({ level: 'warning', message: `${a.h}, ${b.h}: identical columns` });
      else if (a.values.every((v, r) => v.toLowerCase() === b.values[r].toLowerCase()))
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
