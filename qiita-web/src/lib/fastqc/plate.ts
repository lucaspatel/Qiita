// Where a pool's samples sat: each one's verdict on the library plate, the rows and
// columns that failed together (a robot or pipetting fault), and the re-prep list the
// bench takes back to the freezer.

import { ROWS_384 } from "$lib/plate";
import { DEPTH, type Row, type Sev } from "./report";

/** A well name ("C14") as a zero-based row and a one-based column; null when it is
 *  not one. */
export function parseWell(w: string | null | undefined): { row: number; col: number } | null {
  const m = /^([A-P])0?(\d{1,2})$/i.exec(w?.trim() ?? "");
  if (!m) return null;
  const col = Number(m[2]);
  return col >= 1 && col <= 24 ? { row: ROWS_384.indexOf(m[1].toUpperCase()), col } : null;
}

/** Row-major (A1, A2, … B1): the order a sheet lists a plate in. */
export function byWell(a: string | null | undefined, b: string | null | undefined): number {
  const x = parseWell(a), y = parseWell(b);
  if (!x || !y) return x ? -1 : y ? 1 : 0;
  return x.row - y.row || x.col - y.col;
}

/** A 384-well plate when any well is past H or 12, else a 96-well one. */
export const plateFormat = (wells: string[]): 96 | 384 =>
  wells.some((w) => {
    const p = parseWell(w);
    return p != null && (p.row > 7 || p.col > 12);
  })
    ? 384
    : 96;

/** A row's worst status: its depth problem or its worst call that isn't expected for
 *  a blank; null with neither a count nor a report. */
export function verdictOf(r: Row): Sev | null {
  if (r.depth) return r.depth === "low" ? "warn" : "fail";
  const calls = Object.values(r.cells ?? {}).filter((c) => c && !c.expected);
  if (calls.some((c) => c!.sev === "fail")) return "fail";
  if (calls.some((c) => c!.sev === "warn")) return "warn";
  return r.reads == null && !r.report ? null : "pass";
}

/** A plate row or column whose samples mostly failed, when the rest of the plate didn't. */
export type Streak = { label: string; flagged: number; of: number };
export const STREAK_SHARE = 0.75;

export function streaks(wells: { well: string; blank: boolean; sev: Sev | null }[]): Streak[] {
  const judged = wells.flatMap((w) => {
    const p = parseWell(w.well);
    return p && !w.blank && w.sev ? [{ ...p, bad: w.sev !== "pass" }] : [];
  });
  const share = judged.filter((w) => w.bad).length / (judged.length || 1);
  const out: Streak[] = [];
  const line = (label: string, ws: typeof judged) => {
    const flagged = ws.filter((w) => w.bad).length;
    if (ws.length >= 4 && flagged / ws.length >= STREAK_SHARE && flagged / ws.length >= 2 * share)
      out.push({ label, flagged, of: ws.length });
  };
  for (let c = 1; c <= 24; c++) line(`Column ${c}`, judged.filter((w) => w.col === c));
  ROWS_384.forEach((r, i) => line(`Row ${r}`, judged.filter((w) => w.row === i)));
  return out;
}

/** The samples to prep again: no reads, none passing QC, or too few. A high blank
 *  is a contamination question, not a re-prep. */
export const needsReprep = (r: Row) => !r.blank && !!r.depth && r.depth !== "blank";

/** The re-prep rows by input plate, then well. */
export const reprepRows = (rows: Row[]) =>
  rows
    .filter(needsReprep)
    .sort(
      (a, b) =>
        (a.plate ?? "￿").localeCompare(b.plate ?? "￿", "en", { numeric: true }) ||
        byWell(a.well, b.well) ||
        a.item.localeCompare(b.item, "en", { numeric: true }),
    );

/** The re-prep list as the bench reads it: one sample a line, tab-separated. */
export const reprepTsv = (rows: Row[]) =>
  [
    "input_plate\tinput_well\ttube_barcode\treason",
    ...reprepRows(rows).map((r) => [r.plate ?? "", r.well ?? "", r.tube ?? "", DEPTH[r.depth!].label].join("\t")),
  ].join("\n") + "\n";
