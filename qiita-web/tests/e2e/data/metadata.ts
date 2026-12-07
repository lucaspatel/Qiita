// Sample metadata sheets as a wet lab sends them, for the metadata-fixing flows: a clean
// one, and the ways real ones go wrong. Rows are written in the stand-in metameq's
// vocabulary (tests/e2e/metameq.ts): human and mouse hosts, sterile water blanks.

/** A row of a sheet, by header. */
export type Row = Record<string, string>;

/** Every field the stand-in checks a human or mouse row for, valid. */
export const HUMAN_STOOL: Row = {
  host_common_name: 'human',
  sample_type: 'feces',
  host_taxid: '9606',
  collection_timestamp: '2026-01-05',
  latitude: '32.88',
  longitude: '-117.24',
  host_age: '34'
};

/** A sterile water blank: only its collection timestamp is checked. */
export const BLANK: Row = {
  host_common_name: 'sterile water blank',
  sample_type: 'control blank',
  collection_timestamp: '2026-01-05'
};

/** `n` human stool rows named `prefix.1` … `prefix.n`, each with `o` over the clean row. */
export const humans = (n: number, o: Row = {}, prefix = 'gut'): Row[] =>
  Array.from({ length: n }, (_, i) => ({ sample_name: `${prefix}.${i + 1}`, ...HUMAN_STOOL, ...o }));

/** The rows as a TSV, columns in first-seen order. */
export function tsv(rows: Row[], { eol = '\n', headers }: { eol?: string; headers?: string[] } = {}): string {
  const cols = headers ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [cols, ...rows.map((r) => cols.map((c) => r[c] ?? ''))].map((cells) => cells.join('\t')).join(eol) + eol;
}

/** A sheet `rows` long and `columns` wide (sample_name, the checked fields, then free
 *  `measure_N` columns of numbers), as a lab's full template is. */
export function wideSheet(rows: number, columns: number): string {
  const base = humans(rows);
  const extra = columns - 1 - Object.keys(HUMAN_STOOL).length;
  for (const [i, r] of base.entries()) for (let k = 1; k <= extra; k++) r[`measure_${k}`] = String((i * 7 + k) % 97);
  return tsv(base);
}
