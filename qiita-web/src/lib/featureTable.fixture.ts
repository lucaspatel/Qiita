// A `POST /feature-table` answer as the control plane writes it, for tests: one Arrow
// IPC stream, names dictionary-coded, the columns and row count in the schema metadata
// (`qiita_common.feature_table_stream`).
import { Dictionary, Float64, Int32, Schema, Table, Utf8, tableToIPC, vectorFromArray, type Vector } from 'apache-arrow';

export type AnswerColumns = {
  method?: string;
  parameters?: Record<string, string | number | boolean | null>;
  taxonomy?: { name: string; version: string } | null;
  samples: { export_id: string; biosample: string }[];
};

export type AnswerRow = {
  sample: string;
  feature: string;
  value: number;
  sequence: string | null;
  md5: string | null;
  ranks?: Partial<Record<string, string | null>>;
};

const RANKS = ['domain', 'phylum', 'class', 'order', 'family', 'genus', 'species', 'strain'];
const coded = (values: (string | null)[]) => vectorFromArray(values, new Dictionary(new Utf8(), new Int32()));

/** The answer's bytes; `stated` overrides the row count the metadata states. */
export function featureTableAnswer(columns: AnswerColumns, rows: AnswerRow[], stated = rows.length): Uint8Array {
  const vectors: Record<string, Vector> = {
    sample: coded(rows.map((r) => r.sample)),
    feature: coded(rows.map((r) => r.feature)),
    value: vectorFromArray(rows.map((r) => r.value), new Float64()),
    sequence: coded(rows.map((r) => r.sequence)),
    length: vectorFromArray(rows.map((r) => r.sequence?.length ?? null), new Int32()),
    md5: coded(rows.map((r) => r.md5))
  };
  if (columns.taxonomy) for (const rank of RANKS) vectors[rank] = coded(rows.map((r) => r.ranks?.[rank] ?? null));
  const table = new Table(vectors);
  const metadata = new Map([
    [
      'qiita:feature-table',
      JSON.stringify({
        method: columns.method ?? 'amplicon',
        value_kind: 'count',
        parameters: columns.parameters ?? {},
        taxonomy: columns.taxonomy ?? null,
        samples: columns.samples
      })
    ],
    ['qiita:rows', String(stated)]
  ]);
  return tableToIPC(new Table(new Schema(table.schema.fields, metadata), table.batches), 'stream');
}
