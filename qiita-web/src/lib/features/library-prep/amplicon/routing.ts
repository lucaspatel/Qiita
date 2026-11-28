// Edits made to a sheet, routed to the state each column's grain belongs to (the
// amplicon spec): a run fact to the run, a plate fact to its plate. The sheet is a view
// of the prep: an edit changes the prep, and the sheet is rebuilt from it, so the
// sheet, the steps and the checkpoint cannot disagree.

import type { CellEdit } from '$lib/table/model';
import { AMPLICON_GRID_COLUMNS, specOf } from './columns';
import type { AmpliconSheet } from './sheets';
import type { AmpliconPrep } from './state';

/** Columns the sheet shows locked (columns.ts): an edit to one is dropped here too,
 *  whichever way it arrives, so only what the sheet may change ever changes. */
const SHEET_LOCKED = new Set(AMPLICON_GRID_COLUMNS.filter((c) => c.locked).map((c) => c.name));
const editable = (column: string) => !SHEET_LOCKED.has(column) && AMPLICON_GRID_COLUMNS.some((c) => c.name === column);

/** The piece of state an edit writes, as a key two edits share exactly when they write
 *  the same place — every row of a plate shares its plate's facts, every row the run's.
 *  Null for an edit that writes nothing. */
export function slotOf(prep: AmpliconPrep, sheet: AmpliconSheet, edit: CellEdit): string | null {
  const b = sheet.built[edit.row];
  if (!b || !editable(edit.column)) return null;
  if (edit.column === 'primer_plate') return `primer:${b.well.position}`;
  return specOf(edit.column).grain === 'run' ? `run:${edit.column}` : `plate:${prep.racks[b.well.r]?.rackId}:${edit.column}`;
}

/** Apply a batch of edits to one sheet's rows. Rows are by index into `sheet.built`;
 *  an edit to a locked column, an unknown column or a row past the end is dropped. */
export function applyEdits(prep: AmpliconPrep, sheet: AmpliconSheet, edits: CellEdit[]): void {
  for (const { row, column, value } of edits) {
    const b = sheet.built[row];
    if (!b || !editable(column)) continue;
    if (column === 'primer_plate') prep.primerAt[Number(b.well.position) - 1] = value;
    else if (specOf(column).grain === 'run') prep.run[column] = value;
    else {
      const rackId = prep.racks[b.well.r]?.rackId;
      if (rackId && prep.plateFacts[rackId]) prep.plateFacts[rackId][column] = value;
    }
  }
}
