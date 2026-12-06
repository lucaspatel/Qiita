// Rack-scanner exports: a rack scan in, a rack scan out. Read liberally (VisionMate,
// Ziath, BioMicroLab and plain `Position,TubeBarcode` files, tab, comma or semicolon
// separated, with or without a header), refused specifically.

import { ROWS_96, ROWS_384 } from './plate';

/** One tube as the rack reader reports it. */
export type RackTube = { well: string; tube: string; rackId: string };
/** `unread`: wells holding a tube whose barcode the reader could not read. */
export type Rack = { fileName: string; rackId: string; tubes: RackTube[]; problems: string[]; unread?: string[] };

/** A tube code's width: Qiita writes them as 10 digits, zero-padded. */
export const TUBE_DIGITS = 10;

/** The columns every VisionMate export carries. */
export const VISIONMATE_COLUMNS = ['TubeCode', 'LocationCell', 'LocationColumn', 'LocationRow', 'RackID', 'Time', 'Date'];

// Header names, compared lowercased with everything but letters and digits dropped.
const WELL_NAMES = ['locationcell', 'position', 'pos', 'well', 'wellposition', 'wellid', 'location', 'tubeposition', 'tubelocation', 'coordinate', 'cell'];
const TUBE_NAMES = ['tubecode', 'tubebarcode', 'barcode', 'tubeid', 'tube', 'code', '2dbarcode', 'matrixtubeid', 'matrixid', 'tubenumber'];
const RACK_NAMES = ['rackid', 'rackbarcode', 'rack', 'rackcode', 'racknumber'];
const ROW_NAMES = ['locationrow', 'row'];
const COL_NAMES = ['locationcolumn', 'column', 'col'];

const EMPTY = /^(no ?tube|empty|none|-+|n\/?a)$/i;
const UNREAD = /^(no ?read|no ?code|no ?barcode|unreadable|read ?error|error|failed|\?+|\*+)$/i;
const WELL = /^([A-Za-z])\s*[-:_]?\s*0*(\d{1,2})$/;
const RACK_LINE = /^rack\s*(?:id|barcode|code|number)?\s*[:=,;\t]\s*(\S.*)$/i;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const findCol = (header: string[], names: string[]) => {
  for (const n of names) {
    const i = header.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
};

/** One line's fields: double quotes group, `""` inside them is a quote. */
function fields(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted && ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (quoted && ch === '"') quoted = false;
    else if (!quoted && ch === '"' && !cur.trim()) quoted = true;
    else if (!quoted && ch === sep) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** The separator most lines split on. */
function separator(lines: string[]): string {
  const score = (sep: string) => lines.slice(0, 20).filter((l) => l.includes(sep)).length;
  return ['\t', ',', ';'].reduce((best, sep) => (score(sep) > score(best) ? sep : best), '\t');
}

/** A position as Qiita writes it (`A1`): `A01`, `a1`, `A-1` read the same. */
type Pos = { well: string } | { off: string } | { bad: true };
function position(raw: string): Pos {
  const m = WELL.exec(raw.trim());
  if (!m) return { bad: true };
  const row = m[1].toUpperCase();
  const col = Number(m[2]);
  if (ROWS_96.includes(row) && col >= 1 && col <= 12) return { well: `${row}${col}` };
  if (ROWS_384.includes(row) && col >= 1 && col <= 24) return { off: `${row}${col}` };
  return { bad: true };
}

type Code = { tube: string } | { empty: true } | { unread: true } | { problem: string };
/** What a scanner wrote for one position. Spreadsheets eat leading zeroes, so a short
 *  code is padded; a code a spreadsheet turned into a number in E notation has lost
 *  its digits and cannot be read back. */
function code(raw: string): Code {
  const v = /^="(.*)"$/.exec(raw)?.[1] ?? raw;
  if (!v || EMPTY.test(v)) return { empty: true };
  if (UNREAD.test(v)) return { unread: true };
  if (/^\d{1,10}$/.test(v)) return { tube: v.padStart(TUBE_DIGITS, '0') };
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(v)) return { problem: `"${v}" was rounded by a spreadsheet; export the scan again as text` };
  if (/^\d+$/.test(v)) return { problem: `"${v}" has more than ${TUBE_DIGITS} digits` };
  return { problem: `"${v}" is not a ${TUBE_DIGITS}-digit tube code` };
}

/** Parse a rack scan. A rack with any problem is refused whole: a scan that can't be
 *  trusted in one well can't be trusted in the others. An unreadable barcode is not a
 *  problem here but a well to settle (`unread`); a tube scanned twice is settled with
 *  the other duplicates. */
export function parseRackScan(fileName: string, text: string): Rack {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const sep = separator(lines);
  const rows = lines.map((l) => fields(l, sep));
  const refuse = (problem: string): Rack => ({ fileName, rackId: '?', tubes: [], problems: [problem] });

  // The header is the first line naming a position (or a row and a column) and a tube;
  // lines above it are the export's preamble, where a rack ID may be.
  let h = -1;
  let cols = { well: -1, tube: -1, rack: -1, row: -1, col: -1 };
  for (let i = 0; i < Math.min(rows.length, 30) && h < 0; i++) {
    const names = rows[i].map(norm);
    const c = { well: findCol(names, WELL_NAMES), tube: findCol(names, TUBE_NAMES), rack: findCol(names, RACK_NAMES), row: findCol(names, ROW_NAMES), col: findCol(names, COL_NAMES) };
    if (c.tube >= 0 && (c.well >= 0 || (c.row >= 0 && c.col >= 0))) [h, cols] = [i, c];
  }
  let start = h + 1;
  if (h < 0) {
    // No header: rows of a position and a code, in either order.
    const first = rows.findIndex((f) => f.length >= 2 && (WELL.test(f[0]) || WELL.test(f[1])));
    if (first < 0)
      return refuse('not a rack scan: no position and tube columns (e.g. "Position,TubeBarcode" or "A01,0363829110")');
    [h, start] = [first, first];
    cols = WELL.test(rows[first][0]) ? { ...cols, well: 0, tube: 1 } : { ...cols, well: 1, tube: 0 };
  }
  let preambleRack = '';
  for (const f of rows.slice(0, h)) {
    const m = RACK_LINE.exec(f.filter(Boolean).join(sep));
    if (m) preambleRack ||= fields(m[1], sep)[0];
  }

  const problems: string[] = [];
  const tubes: RackTube[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const rackIds = new Set<string>();
  const off: string[] = [];
  for (const f of rows.slice(start)) {
    const at = (i: number) => (i >= 0 ? (f[i] ?? '') : '');
    const rowCol = cols.row >= 0 && cols.col >= 0 ? `${at(cols.row)}${at(cols.col)}` : '';
    const rawWell = cols.well >= 0 ? at(cols.well) : rowCol;
    if (!rawWell) {
      // A footer or a blank row; a tube with no position is a problem.
      if ('tube' in code(at(cols.tube))) problems.push(`tube ${at(cols.tube)} has no position`);
      continue;
    }
    const pos = position(rawWell);
    if ('off' in pos) {
      off.push(pos.off);
      continue;
    }
    if ('bad' in pos) {
      problems.push(/^\d+$/.test(rawWell) ? `position "${rawWell}" is a number; export with well names (A1)` : `"${rawWell}" is not a rack position`);
      continue;
    }
    const well = pos.well;
    if (cols.well >= 0 && rowCol) {
      const rc = position(rowCol);
      if (!('well' in rc) || rc.well !== well) problems.push(`${well}: its row and column say ${rowCol}`);
    }
    if (seen.has(well)) {
      problems.push(`${well} is listed twice`);
      continue;
    }
    seen.add(well);
    const rack = at(cols.rack);
    if (rack) rackIds.add(rack);
    const c = code(at(cols.tube));
    if ('problem' in c) problems.push(`${well}: ${c.problem}`);
    else if ('unread' in c) unread.push(well);
    else if ('tube' in c) tubes.push({ well, tube: c.tube, rackId: rack });
  }
  if (off.length) problems.unshift(`384-well positions (${off.slice(0, 3).join(', ')}${off.length > 3 ? '…' : ''}); a plate takes one 96-tube rack`);
  if (rackIds.size > 1) problems.push(`rows name ${rackIds.size} racks: ${[...rackIds].join(', ')}`);
  if (!tubes.length && !unread.length && !problems.length) problems.push('no tubes');
  else if (!tubes.length && unread.length && !problems.length) problems.push('no readable tubes; rescan');
  const rackId = [...rackIds][0] || preambleRack || fileName.replace(/\.\w+$/, '');
  return { fileName, rackId, tubes: tubes.map((t) => ({ ...t, rackId })), problems, ...(unread.length ? { unread } : {}) };
}

export function toVisionMate(rack: Rack): string {
  const rows = rack.tubes.map(
    (t) => `${t.tube}\t${t.well}\t${t.well.slice(1)}\t${t.well[0]}\t${rack.rackId}\t105935\t20260918`
  );
  return ['TubeCode\tLocationCell\tLocationColumn\tLocationRow\tRackID\tTime\tDate', ...rows].join('\n');
}
