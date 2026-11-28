import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { columnsFromNames, parseTsv } from '$lib/table/model';
import {
  buildLongReadSheet,
  emptyLongReadSheet,
  KARST_5KB_METHOD,
  LONGREAD_SHEET_COLUMNS,
  longReadFileName,
  longReadRows,
  longReadText,
  type LongReadRow
} from './longReadSheet';

const columns = columnsFromNames(LONGREAD_SHEET_COLUMNS);
const lineSafe = fc.string({ unit: fc.constantFrom('a', 'Z', '0', ' ', '.', '"', '=', '+', '-', '@', 'é', '℃'), maxLength: 6 });
const anyCell = fc.string({ unit: fc.constantFrom('a', '0', ' ', '"', '=', '\t', '\n', '\r'), maxLength: 6 });
// The sample ID is never blank in a written file, so no row reads as an empty line.
const rowOf = (cell: fc.Arbitrary<string>) =>
  fc
    .record(Object.fromEntries(LONGREAD_SHEET_COLUMNS.map((c) => [c, cell])) as Record<string, fc.Arbitrary<string>>)
    .map((r) => ({ ...r, unique_sample_ID: `S${r.unique_sample_ID}` }) as LongReadRow);

describe('the long-read run-prep file, for any rows', () => {
  it('any rows whose cells hold no tab or line break survive the file and back', () => {
    fc.assert(
      fc.property(fc.array(rowOf(lineSafe), { maxLength: 5 }), (rows) => {
        expect(parseTsv(longReadText(rows), columns).rows).toEqual(rows);
      })
    );
  });

  it('a cell holding a tab or line break never adds a line or a cell to the file', () => {
    fc.assert(
      fc.property(fc.array(rowOf(anyCell), { maxLength: 5 }), (rows) => {
        const lines = longReadText(rows).split('\n');
        expect(lines).toHaveLength(rows.length + 1);
        for (const l of lines) expect(l.split('\t')).toHaveLength(LONGREAD_SHEET_COLUMNS.length);
      })
    );
  });
});

describe('buildLongReadSheet', () => {
  const samples = [
    { unique_sample_ID: 'GUT.01', LP_barcodes_ID: 'bc2001' },
    { unique_sample_ID: 'GUT.02', LP_barcodes_ID: 'bc2002', PCR2_Conc_ng_uL: '12.5' }
  ];
  const run = { sequencing_date: '2026-10-16', sequencing_instrument: 'Revio' };

  it('is the header alone with no samples', () => {
    expect(buildLongReadSheet([], KARST_5KB_METHOD, run)).toBe(emptyLongReadSheet());
  });

  it('carries the method and run on every row, one row per sample in pool order, unmeasured cells blank', () => {
    const rows = parseTsv(buildLongReadSheet(samples, KARST_5KB_METHOD, run), columns).rows;
    expect(rows.map((r) => r.unique_sample_ID)).toEqual(['GUT.01', 'GUT.02']);
    for (const r of rows) {
      expect(r.PCR1_primer_fwd).toBe(KARST_5KB_METHOD.PCR1_primer_fwd);
      expect(r.sequencing_date).toBe('2026-10-16');
    }
    expect(rows.map((r) => r.PCR2_Conc_ng_uL)).toEqual(['', '12.5']);
  });

  it('lets a sample value override the method', () => {
    const sample = { ...samples[0], amplicon_type: '2 Kbp' };
    const [row] = longReadRows([sample], KARST_5KB_METHOD, run);
    expect(row.amplicon_type).toBe('2 Kbp');
  });
});

describe('longReadFileName', () => {
  it('follows the lab convention: date, size, instrument', () => {
    expect(longReadFileName(KARST_5KB_METHOD, { sequencing_date: '2026-10-16', sequencing_instrument: 'Revio' })).toBe(
      '20261016_5Kb_Revio_run_prep.txt'
    );
  });

  it('fills placeholders for a date, size or instrument not yet known', () => {
    expect(longReadFileName({ ...KARST_5KB_METHOD, amplicon_type: '' }, {})).toBe('YYYYMMDD_longread_Revio_run_prep.txt');
  });
});
