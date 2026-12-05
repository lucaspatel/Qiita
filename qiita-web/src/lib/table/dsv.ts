// Delimited text (CSV or TSV) as rows of cells, quoted the way spreadsheets write it
// (RFC 4180): a field that starts with a double quote runs to the matching close quote,
// may hold the delimiter or a line break, and writes a quote inside as two. A quote
// anywhere else in a field is a literal character.

/** A quoted field with no closing quote: everything after it would be read as one cell. */
export class DsvQuoteError extends Error {
  constructor(public readonly line: number) {
    super(`a quoted value on line ${line} is never closed`);
    this.name = 'DsvQuoteError';
  }
}

/** The delimiter a sheet uses: a tab if its first line has one (lab prep templates are
 *  TSV), else a comma. */
export function sniffDelimiter(text: string): '\t' | ',' {
  const nl = text.search(/[\r\n]/);
  return (nl < 0 ? text : text.slice(0, nl)).includes('\t') ? '\t' : ',';
}

/** The rows of `text`, each a list of cells as written (untrimmed). A byte-order mark is
 *  dropped, CRLF and CR read as line ends, and a final line end adds no row. */
export function parseDsv(text: string, delim: string): string[][] {
  const s = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let line = 1;
  let i = 0;
  let fieldStart = true;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = '';
  };
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"' && fieldStart) {
      const start = line;
      fieldStart = false;
      i++;
      for (;;) {
        if (i >= s.length) throw new DsvQuoteError(start);
        const c = s[i];
        if (c === '"') {
          if (s[i + 1] === '"') {
            cell += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        if (c === '\n') line++;
        cell += c;
        i++;
      }
      // Anything between the close quote and the delimiter belongs to the cell.
      continue;
    }
    if (ch === delim) {
      row.push(cell);
      cell = '';
      fieldStart = true;
      i++;
    } else if (ch === '\r' || ch === '\n') {
      endRow();
      fieldStart = true;
      i += ch === '\r' && s[i + 1] === '\n' ? 2 : 1;
      line++;
    } else {
      cell += ch;
      fieldStart = false;
      i++;
    }
  }
  if (!fieldStart || row.length) endRow();
  return rows;
}
