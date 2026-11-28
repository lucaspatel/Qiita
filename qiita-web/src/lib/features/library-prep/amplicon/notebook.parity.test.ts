// The amplicon sheet this app builds, against the one kl-metapool's amplicon notebook
// writes from the same scans: the notebook's own worked example (its inputs and the
// output its test pins, notebooks/tests/test_amplicon_pre_prep_file_generator.py),
// read from kl-metapool itself (see kl-metapool.ts). Skipped when no checkout is found.

import { describe, expect, it } from 'vitest';
import { klFile, klFiles, klMetapoolUnavailable, tsvRows } from '../../../../../kl-metapool';
import { deriveAmplicon } from './model';
import { buildPreflight } from './testing/preflight';
import { to384 } from './plate';
import type { Resolution } from './resolve';
import { PLATE_COLUMNS, RUN_COLUMNS, STUDY_COLUMNS, type Plate } from './sampleSheet';
import { emptyAmplicon, POSITIONS } from './state';
import { parseVisionMate, TUBE_DIGITS } from './visionmate';

const EXAMPLE = {
  plateMaps: [16, 17, 18, 21].map((n) => `notebooks/test_data/Plate_Maps/2022_summer_Celeste_Adaptation_${n}_plate_map.tsv`),
  accessions: 'notebooks/test_data/Plate_Maps/2022_summer_Celeste_Adaptation_16_17_18_21_sa_file.tsv',
  blanks: 'notebooks/test_data/BLANKS',
  output: 'notebooks/test_output/amplicon/20230302_IL515fBC_806_Celeste_Adaptation_12986_Plate_16_17_18_21.txt',
  barcodes: 'metapool/data/emp-16S-V4-515F-806R-parada-april.tsv'
};
const STUDY = 12986;
const unavailable = klMetapoolUnavailable();
const tubeKey = (code: string) => code.padStart(TUBE_DIGITS, '0');

describe.skipIf(unavailable)(`the amplicon notebook's example${unavailable ? ` (skipped: ${unavailable})` : ''}`, () => {
  it('builds the sheet the notebook writes, cell for cell', () => {
    const notebook = tsvRows(klFile(EXAMPLE.output));

    // Qiita-miint's answer for each tube: the accession file's sample, or a blank.
    const registry = new Map<string, Resolution>();
    for (const r of tsvRows(klFile(EXAMPLE.accessions)))
      registry.set(tubeKey(r.TubeCode), { kind: 'ok', qb: '', study_idx: STUDY, name: r.sample_name });
    for (const f of klFiles(EXAMPLE.blanks).filter((f) => f.endsWith('.tsv')))
      for (const r of tsvRows(klFile(f))) registry.set(tubeKey(r.TubeCode), { kind: 'blank' });

    const emp = new Map(tsvRows(klFile(EXAMPLE.barcodes)).map((r) => [`${r.Plate}:${r.Well}`, r['Golay Barcode']]));

    // What the tech enters: each rack's quadrant and primer plate, and the plate, study
    // and run facts. Both sides copy those through, so they come from the notebook's
    // rows; what is tested is everything built from them.
    const prep = emptyAmplicon();
    prep.racks = EXAMPLE.plateMaps.map((p) => parseVisionMate(p.split('/').pop()!, klFile(p)));
    const byTube = new Map(notebook.map((row) => [tubeKey(row.TubeCode), row]));
    prep.racks.forEach((rack, r) => {
      expect(rack.problems, rack.fileName).toEqual([]);
      const tube = rack.tubes[0];
      const row = byTube.get(tube.tube)!;
      const position = Array.from({ length: POSITIONS }, (_, i) => String(i + 1)).find((p) => to384(p, tube.well) === row.well_id_384)!;
      prep.rackAt[Number(position) - 1] = r;
      prep.primerAt[Number(position) - 1] = row.primer_plate;
      prep.plateFacts[rack.rackId] = Object.fromEntries(PLATE_COLUMNS.map(([c]) => [c, row[c]])) as Plate;
    });
    const first = notebook[0];
    prep.studyFacts[String(STUDY)] = Object.fromEntries(STUDY_COLUMNS.map(([c]) => [c, first[c]])) as never;
    prep.run = Object.fromEntries(RUN_COLUMNS.map(([c]) => [c, first[c]]));

    const model = deriveAmplicon(prep, registry, (plate, well) => emp.get(`${plate}:${well}`) ?? '', String);
    expect(model.sheets.map((s) => s.key)).toEqual([String(STUDY)]);
    const ours = tsvRows(model.sheets[0].text);

    expect(Object.keys(ours[0])).toEqual(Object.keys(first));
    expect(ours.map((r) => r.sample_name)).toEqual(notebook.map((r) => r.sample_name));
    // One line per column that differs, with its first case, so a failure reads at a glance.
    const differing = Object.keys(first).flatMap((c) => {
      const bad = notebook.filter((row, i) => ours[i][c] !== row[c]);
      return bad.length ? [`${c}: ${bad.length} differ, e.g. ${bad[0].sample_name}: ours ${JSON.stringify(ours[notebook.indexOf(bad[0])][c])}, notebook ${JSON.stringify(bad[0][c])}`] : [];
    });
    expect(differing).toEqual([]);

    // And kl-run-preflight takes it, as the Pre-flight step builds it.
    const built = buildPreflight([model.sheets[0].text]);
    expect(built.sheet_type).toBe('amplicon');
    expect(built.samples).toBe(notebook.length);
    expect(built.grain_problems).toEqual([]);
  });
});
