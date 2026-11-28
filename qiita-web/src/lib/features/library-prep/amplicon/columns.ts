// What the sheet lets a tech change, from kl-run-preflight's amplicon spec: a column's
// source and grain decide it, and an edit lands on the state that grain belongs to
// (routing.ts). Typed columns at a run or plate grain take a paste or fill across
// rows; a project's facts are set on the Details step; everything else (the
// protocol's constants, what names a sample, what the layout assigns or a formula
// derives) is locked.

import type { GridColumn } from '$lib/table/model';
import { AMPLICON_SPEC } from '../specs';
import { SPEC, type SpecColumn } from './sampleSheet';

const BY_NAME = new Map(SPEC.map((c) => [c.name, c]));

/** Why a column is locked, or undefined when the sheet may change it. */
export function lockReason(c: SpecColumn): string | undefined {
  if (c.source === 'entered') return c.grain === 'project' ? 'Set per study on the Details step' : undefined;
  switch (c.name) {
    case 'barcode':
      return 'Set by the primer plate and well';
    case 'control_description':
      return 'Set by marking a blank on the Plates step';
  }
  switch (c.source) {
    case 'fixed':
      return 'Set by the 16S V4 protocol';
    case 'identity':
      return 'Scanned on the Plates step: rescan the rack to change it';
    case 'assigned':
      return 'Set by the plate layout: move a rack on the Plates step';
    case 'derived':
      return 'Computed from the other columns';
  }
}

/** What a header hover says about where an edit goes. */
const HINTS: Partial<Record<SpecColumn['grain'], string>> = {
  plate: 'Per plate: sets this value for every well on this plate',
  project: 'Per study: sets this value for every row of this study',
  run: 'Per run: sets this value for every row'
};

/** The amplicon sheet's columns as the grid shows them: the spec's rules (specs.ts),
 *  locked unless the sheet may change the column, and bulk-editable for a typed run or
 *  plate fact. */
export const AMPLICON_GRID_COLUMNS: GridColumn[] = AMPLICON_SPEC.map((c) => {
  const spec = BY_NAME.get(c.name)!;
  const locked = lockReason(spec);
  return { ...c, locked, bulk: !locked && (spec.grain === 'run' || spec.grain === 'plate'), hint: c.hint ?? HINTS[spec.grain] };
});

/** A column's spec entry; throws on a name the spec doesn't have. */
export function specOf(column: string): SpecColumn {
  const c = BY_NAME.get(column);
  if (!c) throw new Error(`not an amplicon sheet column: ${column}`);
  return c;
}
