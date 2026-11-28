import { describe, expect, it } from 'vitest';
import { AMPLICON_GRID_COLUMNS } from './columns';
import { SHEET_COLUMNS, SPEC } from './sampleSheet';

const rule = (name: string) => {
  const c = AMPLICON_GRID_COLUMNS.find((x) => x.name === name)!;
  return c.locked ? 'locked' : c.bulk ? 'bulk' : 'one cell';
};

describe('the sheet columns, from the amplicon spec', () => {
  it('are the spec\'s, in its order', () => {
    expect(AMPLICON_GRID_COLUMNS.map((c) => c.name)).toEqual([...SHEET_COLUMNS]);
    expect(SHEET_COLUMNS).toEqual(SPEC.map((c) => c.name));
  });

  it('lock what the sheet must not change: constants, identity, the layout, formulas and study facts', () => {
    for (const name of ['primer', 'pcr_primers', 'sample_name', 'orig_name', 'TubeCode', 'barcode', 'well_id_384', 'well_id_96', 'well_description', 'control_description', 'project_name', 'project_abbreviation'])
      expect(rule(name), name).toBe('locked');
  });

  it('take a paste or fill across rows for a typed run or plate fact', () => {
    for (const name of ['run_date', 'instrument_model', 'runid', 'run_prefix', 'extractionkit_lot', 'sample_plate', 'primer_plate', 'experiment_design_description', 'platemap_generation_date'])
      expect(rule(name), name).toBe('bulk');
  });

  it('leave no column one cell at a time: every typed value is a run or plate fact', () => {
    expect(AMPLICON_GRID_COLUMNS.filter((c) => !c.locked && !c.bulk)).toEqual([]);
  });
});
