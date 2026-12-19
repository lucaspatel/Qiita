// A sheet too big for one bulk import request, sent in parts. The server caps each
// request (qiita-common's BIOSAMPLE_BULK_IMPORT_MAX_ROWS and
// BIOSAMPLE_BULK_IMPORT_MAX_METADATA_VALUES) and nginx caps its body; each part's
// report covers only the columns its own rows fill, so each part has its own code.

import type { BiosampleRow, BulkImportPreview } from '$lib/api';

export const MAX_PART_ROWS = 2_000;
export const MAX_PART_VALUES = 50_000;
/** Under nginx's 4 MB body limit, with room for the request's other fields. */
export const MAX_PART_BYTES = 3_000_000;

/** The rows' [start, end) ranges, each within every cap. A row over a cap alone is a
 *  part of its own, for the server to refuse by name. */
export function splitRows(rows: BiosampleRow[], caps = { rows: MAX_PART_ROWS, values: MAX_PART_VALUES, bytes: MAX_PART_BYTES }): [number, number][] {
  const parts: [number, number][] = [];
  let start = 0;
  let values = 0;
  let bytes = 0;
  rows.forEach((r, i) => {
    const v = Object.keys(r.metadata ?? {}).length;
    const b = JSON.stringify(r).length;
    if (i > start && (i - start >= caps.rows || values + v > caps.values || bytes + b > caps.bytes)) {
      parts.push([start, i]);
      start = i;
      values = 0;
      bytes = 0;
    }
    values += v;
    bytes += b;
  });
  if (rows.length) parts.push([start, rows.length]);
  return parts;
}

type Report = BulkImportPreview['report'];
const byColumn = <T extends { column: string }>(lists: T[][]): T[] => [...new Map(lists.flat().map((x) => [x.column, x])).values()];

/** One report for the whole sheet, from its parts' reports: what a single request's
 *  report would have said, had the sheet fit in one. */
export function mergeReports(reports: Report[]): Report {
  const blanks = (key: 'blank_cells' | 'blank_attribute_cells') => {
    const sum = new Map<string, { column: string; blank_count: number; row_count: number }>();
    for (const r of reports)
      for (const c of r[key]) {
        const s = sum.get(c.column) ?? { column: c.column, blank_count: 0, row_count: 0 };
        sum.set(c.column, { ...s, blank_count: s.blank_count + c.blank_count, row_count: s.row_count + c.row_count });
      }
    return [...sum.values()] as Report[typeof key];
  };
  // A column one part leaves empty and another fills is a field of the whole sheet.
  const filled = new Set(reports.flatMap((r) => [...r.global_field_columns, ...r.study_field_columns, ...r.new_study_local_field_columns].map((c) => c.column)));
  const empty = [...new Set(reports.flatMap((r) => r.empty_columns))].filter((c) => !filled.has(c));
  const news = byColumn(reports.map((r) => r.new_study_local_field_columns));
  const fresh = new Set(news.map((c) => c.column));
  return {
    global_field_columns: byColumn(reports.map((r) => r.global_field_columns)),
    // A field a part's import made is new to the sheet, not a study field it already had.
    study_field_columns: byColumn(reports.map((r) => r.study_field_columns)).filter((c) => !fresh.has(c.column)),
    new_study_local_field_columns: news,
    blank_cells: blanks('blank_cells'),
    blank_attribute_cells: blanks('blank_attribute_cells'),
    empty_columns: empty,
    new_owner_biosample_id_field: reports.find((r) => r.new_owner_biosample_id_field)?.new_owner_biosample_id_field ?? null
  };
}

/** Whether `report` asks nothing `approved` didn't: every field it would create or
 *  match, the approved report named. A later part's report changes once an earlier part
 *  has made its fields; this tells that change from a new question. */
export function coveredBy(report: Report, approved: Report): boolean {
  const named = new Set(
    [...approved.global_field_columns, ...approved.study_field_columns, ...approved.new_study_local_field_columns].map((c) => c.column)
  );
  if (approved.new_owner_biosample_id_field) named.add(approved.new_owner_biosample_id_field.column);
  const asks = [...report.global_field_columns, ...report.study_field_columns, ...report.new_study_local_field_columns].map((c) => c.column);
  if (report.new_owner_biosample_id_field) asks.push(report.new_owner_biosample_id_field.column);
  return asks.every((c) => named.has(c));
}
