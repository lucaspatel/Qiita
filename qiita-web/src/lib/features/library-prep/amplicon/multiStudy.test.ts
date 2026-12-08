// A run mixing studies the way a real box does: tubes of three Qiita studies
// interleaved on one rack, a fourth study's rack beside it, a tube whose biosample is in
// two studies, blanks on the mixed rack. Studies are named as the tube lookup names
// them (tubeLookup.ts), never by their idx.

import { describe, expect, it } from 'vitest';
import { demoBox, type Demo } from '../mock/mock';
import { autoPlace, seedFacts } from './layout';
import { deriveAmplicon } from './model';
import { WELLS_96 } from './plate';
import { blankStudies, resolve, type Registry, type Resolution } from './resolve';
import { EACH, emptyAmplicon, wellKey, type AmpliconPrep } from './state';
import { barcodeOfDemo } from './testing/demo';
import { buildPreflight } from './testing/preflight';
import { studyFacts, type StudyInfo } from './tubeLookup';

const INFO: Record<string, StudyInfo> = {
  '25101': { title: 'Infant gut', handle: 'QS25101x', id: 'QS25101x', alias: 'infant' },
  '25102': { title: 'Soil warming', handle: 'QS9b2', id: 'QS9b2', alias: 'soil_warm' },
  '11500': { title: 'Coral reef (legacy)', handle: 'QS3c1', id: '11500', alias: '' },
  '25104': { title: 'Ocean', handle: 'QS4d4', id: 'QS4d4', alias: 'OCN' }
};
const BLANK_WELLS = ['G12', 'H12'];
const tube = (rack: number, w: number) => String(363800000 + rack * 1000 + w).padStart(10, '0');

/** `racks` racks of 96; rack 0 interleaves studies 11500/25101/25102 by column, each
 *  other rack holds one study; A1 of rack 0 is in two studies. */
function run(racks: number): { prep: AmpliconPrep; registry: Registry; demo: Demo } {
  const demo = demoBox();
  const facts = demo.plates.SC0005.facts;
  const registry = new Map<string, Resolution>();
  const prep = emptyAmplicon();
  const keys = Object.keys(INFO);
  for (let r = 0; r < racks; r++) {
    const rackId = `RK-${r}`;
    prep.racks.push({
      fileName: `${rackId}.csv`,
      rackId,
      problems: [],
      tubes: WELLS_96.map((well, w) => {
        const t = tube(r, w);
        const col = Number(well.slice(1));
        if (BLANK_WELLS.includes(well)) registry.set(t, { kind: 'blank' });
        else if (r === 0 && well === 'A1') registry.set(t, { kind: 'multi', qb: `QB${r}-${w}`, studies: [25101, 25102] });
        else registry.set(t, { kind: 'ok', qb: `QB${r}-${w}`, study_idx: Number(r === 0 ? keys[col % 3] : keys[r % keys.length]) });
        return { well, tube: t, rackId };
      })
    });
    prep.plateFacts[rackId] = { ...facts, sample_plate: `Plate_${r + 1}` };
  }
  autoPlace(prep);
  seedFacts(prep, { studyFacts: Object.fromEntries(Object.entries(INFO).map(([k, i]) => [k, studyFacts(i)])), run: { ...demo.run } }, null);
  return { prep, registry, demo };
}
const model = (x: ReturnType<typeof run>) => deriveAmplicon(x.prep, x.registry, barcodeOfDemo(x.demo), (k) => INFO[k]?.title ?? k);

describe('a run mixing studies', () => {
  it('waits for the shared tube\'s pick and the mixed rack\'s blanks, then puts every sample in its own study\'s sheet once', () => {
    const x = run(2);
    let m = model(x);
    expect(m.resolved.multi.map((w) => w.well)).toEqual(['A1']);
    expect(m.mixed).toEqual([0]);
    expect(m.layoutProblems).toEqual(["Say which study RK-0's blanks belong to"]);

    x.prep.decisions[wellKey(0, 'A1')] = { primary: 25102 };
    x.prep.blanksTo['RK-0'] = EACH;
    m = model(x);
    expect(m.resolved.needFix).toBe(0);
    expect(m.layoutProblems).toEqual([]);
    // a study with no alias has no abbreviation to name its blanks by: the tech types one
    expect(m.detailErrors).toEqual(['Coral reef (legacy): Abbreviation is empty']);
    x.prep.studyFacts['11500'].project_abbreviation = 'CORAL';
    m = model(x);
    expect(m.detailErrors).toEqual([]);

    const samples = m.wells.filter((w) => !w.control);
    // every scanned sample once, in the study its tube resolves to
    expect(samples).toHaveLength(2 * 94);
    expect(new Set(samples.map((w) => `${w.r}:${w.well96}`)).size).toBe(samples.length);
    for (const w of samples) {
      const res = x.registry.get(w.tube)!;
      expect(w.study).toBe(res.kind === 'multi' ? '25102' : String((res as { study_idx: number }).study_idx));
    }
    // rack 0's blanks in each of its three studies' sheets, rack 1's in its own only
    expect(m.sheets.map((s) => [s.key, s.wells.filter((w) => w.control).length])).toEqual([
      ['11500', 2],
      ['25101', 2 + 2],
      ['25102', 2]
    ]);
    // wells of plate 2 sit in the 384-well plate's second quadrant
    expect(m.wells.find((w) => w.r === 1 && w.well96 === 'A1')!.well384).toBe('A2');
  });

  it('names its files and studies by public ids, never an idx', () => {
    const x = run(2);
    x.prep.decisions[wellKey(0, 'A1')] = { primary: 25101 };
    x.prep.blanksTo['RK-0'] = '25101';
    const m = model(x);
    expect(m.files.map((f) => f.name)).toEqual([
      '20260925_IL515fBC_806_Coral_reef_legacy_11500_Plates_1.txt',
      '20260925_IL515fBC_806_Infant_gut_QS25101x_Plates_1-2.txt',
      '20260925_IL515fBC_806_Soil_warming_QS9b2_Plates_1.txt'
    ]);
    for (const idx of ['25101', '25102']) for (const s of m.sheets) expect(s.text).not.toMatch(new RegExp(`\\b${idx}\\b`));
    expect(m.sheets.find((s) => s.key === '25101')!.built.filter((b) => b.row.control_description).map((b) => b.row.sample_name)).toEqual([
      'BLANK.infant.1.G12',
      'BLANK.infant.1.H12',
      'BLANK.infant.2.G12',
      'BLANK.infant.2.H12'
    ]);
  });

  it('kl-run-preflight builds one pre-flight from the studies\' sheets, every row once', () => {
    const x = run(2);
    x.prep.decisions[wellKey(0, 'A1')] = { primary: 25102 };
    x.prep.blanksTo['RK-0'] = '25102';
    const m = model(x);
    const built = buildPreflight(m.sheets.map((s) => s.text));
    expect(built.samples).toBe(2 * 96);
    expect(built.projects.sort()).toEqual(['Coral_reef_legacy_11500', 'Infant_gut_QS25101x', 'Soil_warming_QS9b2']);
    expect(built.grain_problems).toEqual([]);
  });

  it('asks for an abbreviation of its own per study, as blanks are named by it', () => {
    const x = run(1);
    x.prep.decisions[wellKey(0, 'A1')] = { primary: 25101 };
    x.prep.blanksTo['RK-0'] = EACH;
    x.prep.studyFacts['11500'].project_abbreviation = 'infant';
    expect(model(x).detailErrors).toEqual(['Coral reef (legacy) and Infant gut share the abbreviation "infant"; give each its own']);
  });

  it('a blanks choice of a study no longer on the rack is no choice', () => {
    const x = run(1);
    x.prep.blanksTo['RK-0'] = '25104';
    expect(blankStudies(x.prep, resolve(x.prep, x.registry), 0)).toEqual([]);
    expect(model(x).layoutProblems).toContain("Say which study RK-0's blanks belong to");
  });

  it('a full 384-well plate of four studies derives quickly', () => {
    const x = run(4);
    x.prep.decisions[wellKey(0, 'A1')] = { primary: 25101 };
    x.prep.blanksTo['RK-0'] = EACH;
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) model(x);
    const m = model(x);
    expect((performance.now() - t0) / 11).toBeLessThan(100);
    expect(m.sheets).toHaveLength(4);
    expect(new Set(m.wells.map((w) => w.well384)).size).toBe(384);
  });
});
