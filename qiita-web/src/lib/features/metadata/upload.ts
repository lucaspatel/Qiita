// Add samples' read of a sheet before anything is sent: the file as columns.

import { DsvQuoteError, parseDsv, sniffDelimiter } from '$lib/table/dsv';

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
