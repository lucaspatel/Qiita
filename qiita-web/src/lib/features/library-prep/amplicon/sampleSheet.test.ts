import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { columnsFromNames, parseTsv } from '$lib/table/model';
import { buildSheet, buildSheetRows, emptySheet, PROTOCOL_16S, sampleName, SHEET_COLUMNS, sheetText, type SheetWell } from './sampleSheet';

const columns = columnsFromNames(SHEET_COLUMNS);
const lineSafe = fc.string({ unit: fc.constantFrom('a', 'Z', '0', ' ', '.', '"', '=', '+', '-', '@', 'é', 'µ'), maxLength: 6 });
const anyCell = fc.string({ unit: fc.constantFrom('a', '0', ' ', '"', '=', '\t', '\n', '\r'), maxLength: 6 });
const rowOf = (cell: fc.Arbitrary<string>) =>
  fc.record(Object.fromEntries(SHEET_COLUMNS.map((c) => [c, cell])) as Record<string, fc.Arbitrary<string>>);
// The sample name is never blank in a written sheet, so no row reads as an empty line.
const named = (cell: fc.Arbitrary<string>) => rowOf(cell).map((r) => ({ ...r, sample_name: `s${r.sample_name}` }));

describe('the amplicon sample sheet, for any rows', () => {
  it('any rows whose cells hold no tab or line break survive the sheet and back', () => {
    fc.assert(
      fc.property(fc.array(named(lineSafe), { maxLength: 5 }), (rows) => {
        expect(parseTsv(sheetText(rows), columns).rows).toEqual(rows);
      })
    );
  });

  it('a cell holding a tab or line break never adds a line or a cell to the sheet', () => {
    fc.assert(
      fc.property(fc.array(named(anyCell), { maxLength: 5 }), (rows) => {
        const lines = sheetText(rows).split('\n');
        expect(lines).toHaveLength(rows.length + 1);
        for (const l of lines) expect(l.split('\t')).toHaveLength(SHEET_COLUMNS.length);
      })
    );
  });

  it('a value starting with = is written as typed', () => {
    const row = { ...Object.fromEntries(SHEET_COLUMNS.map((c) => [c, ''])), sample_name: '=HYPERLINK("x")' };
    expect(parseTsv(sheetText([row]), columns).rows[0].sample_name).toBe('=HYPERLINK("x")');
  });
});

describe('buildSheetRows', () => {
  const well = (over: Partial<SheetWell>): SheetWell => ({
    r: 0,
    position: '1',
    tube: '0000012345',
    name: '12345',
    control: '',
    well96: 'A1',
    well384: 'A1',
    barcode: 'ACGT',
    plate: { sample_plate: 'ABC_1' },
    ...over
  });

  it('is the header alone before anything is scanned', () => {
    expect(emptySheet()).toBe(SHEET_COLUMNS.join('\t'));
    expect(buildSheet([], {}, {})).toBe(emptySheet());
  });

  it('fills every column on every row, the protocol values included, even with no study or run facts', () => {
    const [{ row }] = buildSheetRows([well({})], {}, {});
    expect(Object.keys(row).sort()).toEqual([...SHEET_COLUMNS].sort());
    for (const [k, v] of Object.entries(PROTOCOL_16S)) expect(row[k]).toBe(v);
  });

  it('orders wells by plate position, then by well in row order', () => {
    const rows = buildSheetRows(
      [well({ position: '2', well96: 'A1', name: 'c' }), well({ position: '1', well96: 'B1', name: 'b' }), well({ position: '1', well96: 'A2', name: 'a' })],
      {},
      {}
    );
    expect(rows.map((b) => b.row.sample_name)).toEqual(['a', 'b', 'c']);
  });

  it('writes a tube code without its leading zeroes, and describes the well by plate, name and 384 well', () => {
    const [{ row }] = buildSheetRows([well({ well384: 'C5' })], {}, {});
    expect(row.TubeCode).toBe('12345');
    expect(row.well_description).toBe('ABC_1.12345.C5');
  });
});

describe('sampleName', () => {
  it('names a sample by its tube code without leading zeroes, unless it has a name', () => {
    expect(sampleName('0000012345', false, 'ABC', 'ABC_1', 'A1')).toBe('12345');
    expect(sampleName('0000012345', false, 'ABC', 'ABC_1', 'A1', 'gut.1')).toBe('gut.1');
  });

  it('names a blank by abbreviation, plate number and well', () => {
    expect(sampleName('', true, 'ABC', 'ABC_7', 'H12')).toBe('BLANK.ABC.7.H12');
  });
});
