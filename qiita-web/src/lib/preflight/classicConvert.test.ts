// The /preflight page's Convert tab (static/classic_convert.py's convert_to_zip), run
// in node's python3 against the same kl-run-preflight wheel the Pyodide worker
// installs, so the test checks what the browser does.

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const STATIC = join(resolve(import.meta.dirname, '../../..'), 'static');
const WHEEL = join(STATIC, 'wheels', readdirSync(join(STATIC, 'wheels')).find((f) => /^run_preflight-.*\.whl$/.test(f))!);

type Out = {
  kinds: Record<string, string>;
  studies: string[];
  counts: Record<string, number>;
  flags: [string, number | '', string, string][];
  completeness: [string, string, number, number][];
  parts: string[];
  fixed: Record<string, string>;
};

/** convert_to_zip on `files` (name -> text): its result, with the zip unpacked. */
function convert(files: Record<string, string>): Out {
  const script = `
import io, json, os, sys, tempfile, zipfile
wheel = sys.argv[1]
unpacked = os.path.join(tempfile.gettempdir(), "qiita-web-" + os.path.basename(wheel))
if not os.path.isdir(unpacked):
    zipfile.ZipFile(wheel).extractall(unpacked)
sys.path[:0] = [unpacked, sys.argv[2]]
from classic_convert import convert_to_zip
try:
    out = convert_to_zip({n: t.encode() for n, t in json.load(sys.stdin).items()})
except ValueError as e:
    print(json.dumps({"error": str(e)}))
    sys.exit()
z = zipfile.ZipFile(io.BytesIO(out.pop("zip")))
out["parts"] = sorted({n.split("/")[0] for n in z.namelist()})
out["fixed"] = {n[6:]: z.read(n).decode() for n in z.namelist() if n.startswith("fixed/")}
print(json.dumps(out))`;
  const res = JSON.parse(execFileSync('python3', ['-c', script, WHEEL, STATIC], { input: JSON.stringify(files), encoding: 'utf8' }));
  if (res.error) throw new Error(res.error);
  return res;
}

const tsv = (rows: string[][]) => rows.map((r) => r.join('\t')).join('\n') + '\n';
const META = tsv([
  ['sample_name', 'qiita_study_id', 'sample_type', 'tube_id'],
  ['12345.s1', '12345', 'stool', '12345'],
  ['12345.BLANK.1', '12345', 'control blank', ''],
  ['12345.blank2', '12345', 'control blank', '']
]);
const PREPREP = tsv([
  ['sample_name', 'barcode', 'project_name', 'TubeCode', 'control_description'],
  ['s1', 'AAAA', 'Study_12345', '0000012345', ''],
  ['BLANK.1', 'CCCC', 'Study_12345', '0000099999', ''],
  ['blank2', 'GGGG', 'Study_12345', '0000099998', 'negative_control']
]);

describe('convert_to_zip', () => {
  const out = convert({ 'meta.txt': META, 'prep.txt': PREPREP });

  it('tells metadata from pre-prep by header', () => {
    expect(out.kinds).toEqual({ 'meta.txt': 'metadata', 'prep.txt': 'preprep' });
    expect(out.studies).toEqual(['12345']);
  });

  it('moves the blank to the pre-prep and pads the real sample\'s tube', () => {
    expect(out.fixed['meta.txt']).toBe(tsv([
      ['sample_name', 'qiita_study_id', 'sample_type', 'tube_id'],
      ['12345.s1', '12345', 'stool', '0000012345'],
      ['12345.blank2', '12345', 'control blank', '0000099998']
    ]));
    expect(out.fixed['prep.txt']).toContain('BLANK.1\tCCCC\tStudy_12345\t0000099999\tnegative_control');
    expect(out.counts['leading zeros restored']).toBe(1);
  });

  it('never renames a sample: a blank without the BLANK. prefix stays in the metadata, flagged', () => {
    expect(out.fixed['prep.txt']).toContain('blank2\tGGGG\tStudy_12345\t0000099998\t\n');
    expect(out.flags.map((f) => f[2])).toEqual(['blank2']);
  });

  it('reports how complete each file is', () => {
    expect(out.completeness).toContainEqual(['prep.txt', 'rows in the metadata', 3, 3]);
    expect(out.completeness).toContainEqual(['meta.txt', 'tube code', 2, 2]);
  });

  it('flags a control the loader will not see: a BLANK name with no dot, or a control sample_type', () => {
    const k = convert({
      'meta.txt': tsv([
        ['sample_name', 'qiita_study_id', 'sample_type', 'tube_id'],
        ['12345.s1', '12345', 'stool', '12345'],
        ['12345.BLANK247.4A', '12345', 'stool', '0000011111'],
        ['12345.PBS.control', '12345', 'control pbs', '0000022222']
      ]),
      'prep.txt': tsv([
        ['sample_name', 'barcode', 'project_name', 'TubeCode', 'control_description'],
        ['s1', 'AAAA', 'Study_12345', '0000012345', ''],
        ['BLANK247.4A', 'CCCC', 'Study_12345', '0000011111', 'negative_control'],
        ['PBS.control', 'GGGG', 'Study_12345', '0000022222', '']
      ])
    });
    expect(k.flags.map((f) => [f[2], f[3].match(/\(([^)]*)\)/)![1]])).toEqual([
      ['BLANK247.4A', "the name, control_description 'negative_control'"],
      ['PBS.control', "metadata sample_type 'control pbs'"]
    ]);
    expect(k.fixed['prep.txt']).toContain('BLANK247.4A\tCCCC\tStudy_12345\t0000011111\t\n');
    expect(k.fixed['meta.txt']).toContain('12345.BLANK247.4A');
    expect(k.fixed['meta.txt']).toContain('12345.PBS.control');
  });

  it('zips the originals, the fixed files, the audit and a README', () => {
    expect(out.parts).toEqual(['README.md', 'audit', 'fixed', 'original']);
  });

  it('carries a katharoseq control\'s metadata onto the pre-prep: its cell count, and the rest as extra columns', () => {
    const k = convert({
      'meta.txt': tsv([
        ['sample_name', 'qiita_study_id', 'sample_type', 'tube_id', 'katharoseq_cell_count', 'katharoseq_strain', 'katharoseq_batch_information'],
        ['12345.s1', '12345', 'stool', '12345', '', '', ''],
        ['12345.KATHARO.1', '12345', 'control positive', '', '3000', 'Paracoccus denitrificans', 'batch 7']
      ]),
      'prep.txt': tsv([
        ['sample_name', 'barcode', 'project_name', 'TubeCode', 'control_description'],
        ['s1', 'AAAA', 'Study_12345', '0000012345', ''],
        ['KATHARO.1', 'CCCC', 'Study_12345', '0000077777', '']
      ])
    });
    const [head, ...rows] = k.fixed['prep.txt'].trim().split('\n').map((l) => l.split('\t'));
    const row = Object.fromEntries(head.map((h, c) => [h, rows[1][c]]));
    expect(row).toMatchObject({ number_of_cells: '3000', katharoseq_strain: 'Paracoccus denitrificans', katharoseq_batch_information: 'batch 7' });
    expect(head).not.toContain('katharoseq_cell_count');
    expect(k.fixed['meta.txt']).not.toContain('KATHARO.1');
  });

  it('names a file it cannot read', () => {
    expect(() => convert({ 'meta.txt': META, 'notes.txt': 'just some words\n' })).toThrow('notes.txt: not a tab-separated sheet');
    expect(() => convert({ 'meta.txt': META })).toThrow(/one pre-prep sheet/);
  });
});
