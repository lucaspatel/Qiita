import { describe, expect, it } from 'vitest';
import type { BiosampleRow, BulkImportPreview } from '$lib/api';
import { coveredBy, mergeReports, splitRows } from './bulkParts';

const row = (values: number): BiosampleRow =>
  ({
    owner_idx: 1,
    owner_biosample_id_field_name: 'sample_name',
    owner_biosample_id_value: 's',
    metadata: Object.fromEntries(Array.from({ length: values }, (_, i) => [`c${i}`, 'v'])),
    matrix_tube_id: null
  }) as BiosampleRow;

type Report = BulkImportPreview['report'];
const report = (r: Partial<Report>): Report => ({
  global_field_columns: [],
  study_field_columns: [],
  new_study_local_field_columns: [],
  blank_cells: [],
  blank_attribute_cells: [],
  empty_columns: [],
  new_owner_biosample_id_field: null,
  ...r
});
const field = (column: string) => ({ column, near_matches: [] });

describe('splitRows', () => {
  it('keeps each part within the value cap, and a small sheet whole', () => {
    expect(splitRows([row(3), row(3)])).toEqual([[0, 2]]);
    expect(splitRows([row(3), row(3), row(3)], { rows: 100, values: 6, bytes: 1e9 })).toEqual([
      [0, 2],
      [2, 3]
    ]);
  });

  it('splits on the row and byte caps too, and gives an oversized row a part of its own', () => {
    expect(splitRows([row(1), row(1), row(1)], { rows: 2, values: 1e9, bytes: 1e9 })).toEqual([
      [0, 2],
      [2, 3]
    ]);
    expect(splitRows([row(1), row(9), row(1)], { rows: 100, values: 5, bytes: 1e9 })).toEqual([
      [0, 1],
      [1, 2],
      [2, 3]
    ]);
  });

  it('sends 11135-sized metadata in parts under every cap', () => {
    const rows = Array.from({ length: 254 }, () => row(1381));
    const parts = splitRows(rows);
    expect(parts.length).toBe(8);
    for (const [a, b] of parts) expect(rows.slice(a, b).reduce((n, r) => n + Object.keys(r.metadata!).length, 0)).toBeLessThanOrEqual(50_000);
  });
});

describe('mergeReports', () => {
  it('reads as one report: new fields once, blanks summed, a column empty only where every part leaves it empty', () => {
    const m = mergeReports([
      report({ new_study_local_field_columns: [field('a'), field('b')], empty_columns: ['c', 'd'], blank_cells: [{ column: 'a', blank_count: 1, row_count: 3 }] }),
      report({ new_study_local_field_columns: [field('a'), field('c')], empty_columns: ['d'], blank_cells: [{ column: 'a', blank_count: 2, row_count: 3 }] })
    ]);
    expect(m.new_study_local_field_columns.map((c) => c.column)).toEqual(['a', 'b', 'c']);
    expect(m.empty_columns).toEqual(['d']);
    expect(m.blank_cells).toEqual([{ column: 'a', blank_count: 3, row_count: 6 }]);
  });
});

describe('coveredBy', () => {
  const approved = report({ new_study_local_field_columns: [field('a'), field('b')], new_owner_biosample_id_field: field('sample_name') });

  it('passes a later part whose fields the approval named, made since by an earlier part', () => {
    expect(coveredBy(report({ study_field_columns: [{ column: 'a', data_type: 'text', linked_global_internal_name: null }] }), approved)).toBe(true);
  });

  it('stops at a field the approval never named', () => {
    expect(coveredBy(report({ new_study_local_field_columns: [field('z')] }), approved)).toBe(false);
  });
});
