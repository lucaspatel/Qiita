// Add samples' two reads of a sheet before anything is sent: the file as columns, and
// which of its rows the study already holds.

import type { Biosample } from '$lib/api';
import { DsvQuoteError, parseDsv, sniffDelimiter } from '$lib/table/dsv';
import { cellText, metadataFields, sheetCell } from './samples';

export type SheetFile = { headers: string[]; cells: string[][] } | { error: string };

/** A metadata sheet (CSV or TSV) as a header and rectangular rows, every cell trimmed.
 *  Blank lines are dropped, and so is a column with neither a name nor a value (a tab
 *  left at the end of each line). A column with values but no name, a name used twice,
 *  or a quote never closed is an error naming it: which value belongs where can't be told. */
export function readSheet(text: string): SheetFile {
  let parsed: string[][];
  try {
    parsed = parseDsv(text, sniffDelimiter(text));
  } catch (e) {
    if (e instanceof DsvQuoteError) return { error: `The sheet can't be read: ${e.message}.` };
    throw e;
  }
  const lines = parsed.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
  if (!lines.length) return { error: 'The file is empty.' };
  const [head, ...body] = lines;
  const width = Math.max(...lines.map((r) => r.length));
  const keep: number[] = [];
  for (let c = 0; c < width; c++) {
    if (head[c]) {
      keep.push(c);
      continue;
    }
    const row = body.findIndex((r) => r[c]);
    if (row >= 0)
      return {
        error:
          c < head.length
            ? `Column ${c + 1} has values (from line ${row + 2}) but no name in the header. Name it or delete it, and load the sheet again.`
            : `Line ${row + 2} has more values than the header names columns. Name the extra column or delete its values, and load the sheet again.`
      };
  }
  const headers = keep.map((c) => head[c]);
  const repeated = headers.filter((h, i) => headers.indexOf(h) !== i);
  if (repeated.length)
    return { error: `The sheet names ${[...new Set(repeated)].join(', ')} more than once, so which value belongs where can't be told.` };
  return { headers, cells: body.map((r) => keep.map((c) => r[c] ?? '')) };
}

/** A stored sample's value for a sheet column, read by the field's display name or key;
 *  null when it holds no such field. */
function storedValue(s: Biosample, column: string): string[] | null {
  const fields = metadataFields(s);
  const key = Object.keys(fields).find((k) => k === column || k === `local:${column}` || fields[k].display_name === column);
  return key === undefined ? null : [cellText(s, key).trim(), sheetCell(s, key).trim()];
}

export type Stored = {
  /** Rows the study already holds, every value as stored. */
  same: number[];
  /** Rows whose sample the study holds, with some value different. */
  differ: number[];
};

/** Which rows name a sample the study already holds, by its value in `idField`: those
 *  identical to it (nothing to add), and those that differ (an edit, which Add samples
 *  can't make). `rows` are the sheet's values by column, as they would be sent. */
export function alreadyStored(names: string[], rows: Record<string, string>[], stored: Biosample[], idField: string): Stored {
  const byName = new Map<string, Biosample>();
  for (const s of stored) {
    const id = storedValue(s, idField)?.[0];
    if (id) byName.set(id, s);
  }
  const out: Stored = { same: [], differ: [] };
  names.forEach((name, r) => {
    const s = byName.get(name.trim());
    if (!s) return;
    const same = Object.entries(rows[r]).every(([column, v]) => !v.trim() || (storedValue(s, column)?.includes(v.trim()) ?? false));
    (same ? out.same : out.differ).push(r);
  });
  return out;
}
