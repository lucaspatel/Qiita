// Tab-separated text as spreadsheets put it on the clipboard. Excel, Google Sheets and
// Numbers all write a block as rows of tab-separated cells, quoting a cell that holds a
// tab, a newline or a quote ("" for a quote inside it). Reading has to undo exactly
// that, or a pasted cell with a line break becomes two rows.

/** One cell as a spreadsheet writes it: quoted only when it has to be. */
const quote = (v: string) => (/[\t\n\r"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** A block of cells as clipboard text, every row ending in a line break as Excel's do
 *  (without it, a block whose last row is all empty would lose that row). */
export function toClipboard(block: string[][]): string {
  return block.map((row) => row.map(quote).join('\t') + '\n').join('');
}

/** Clipboard text as a block of cells. A trailing line break (Excel always adds one) is
 *  not an extra empty row. Rows keep their own lengths; the caller pads. */
export function parseClipboard(text: string): string[][] {
  const s = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;
  // A quote only opens a quoted cell at the cell's start; elsewhere it is literal.
  let atStart = true;
  while (i < s.length) {
    const ch = s[i];
    if (atStart && ch === '"') {
      const close = closingQuote(s, i + 1);
      if (close >= 0) {
        cell = s.slice(i + 1, close).replace(/""/g, '"');
        i = close + 1;
        atStart = false;
        continue;
      }
    }
    atStart = false;
    if (ch === '\t') {
      row.push(cell);
      cell = '';
      atStart = true;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atStart = true;
    } else cell += ch;
    i++;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/** Where a quoted cell opened at `from` closes: a quote not doubled, followed by a cell
 *  or row boundary. -1 when there is none, and the opening quote is then literal. */
function closingQuote(s: string, from: number): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] !== '"') continue;
    if (s[j + 1] === '"') {
      j++;
      continue;
    }
    const next = s[j + 1];
    return next === undefined || next === '\t' || next === '\n' ? j : -1;
  }
  return -1;
}
