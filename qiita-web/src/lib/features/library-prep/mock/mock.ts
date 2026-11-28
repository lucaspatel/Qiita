// MOCKUP data for the Library prep flow. The demo box is half real and half made up:
// IBD's plates 5-6 come from a sample sheet the amplicon notebook produced
// (fixture.ts), and the run's other two plates are a made-up second study that is
// not in Qiita-miint, as a multi-study run has. Nothing here talks to Qiita.

import EMP from 'virtual:emp-barcodes';
import { IBD_PLATES_5_6 } from './fixture';
import { WELLS_96, positionOf } from '../amplicon/plate';
import type { Resolution } from '../amplicon/resolve';
import { emptyRun, type Plate, type RunFacts, type StudyFacts } from '../amplicon/sampleSheet';
import type { Rack, RackTube } from '../amplicon/visionmate';

/** A primer-plate well's Golay barcode from the EMP primer plates (kl-metapool's
 *  table, which belongs on the server in the real flow); '' when unknown. */
export const empGolay = (primerPlate: string, well96: string): string => EMP?.[`${primerPlate}:${well96}`] ?? '';

// --- what Qiita-miint knows (the mock's stand-in for POST /biosample/resolve-roster) ---

export type Study = { study_idx: number; classicId: number; title: string };
/** The studies in Qiita-miint: IBD, and a made-up infant-gut study that has six
 *  tubes on the diet study's first rack (so that plate mixes studies). */
export const STUDIES: Study[] = [
  { study_idx: 25060, classicId: 15663, title: 'IBD' },
  { study_idx: 25071, classicId: 14812, title: 'Infant gut' }
];
const INFANT: StudyFacts = {
  project_name: 'INFANT_14812',
  project_abbreviation: 'INF',
  center_project_name: 'Infant gut'
};

/** A made-up second study on the same run, not in Qiita-miint. */
const OTHER: StudyFacts = {
  project_name: 'DIET_14567',
  project_abbreviation: 'DIET',
  center_project_name: 'Diet pilot'
};

export type Demo = {
  racks: Rack[];
  registry: Map<string, Resolution>;
  /** Defaults the tech would otherwise type: each rack's position and facts. */
  plates: Record<string, { position: string; facts: Plate }>;
  /** Barcodes by `primer_plate:well_96` (the fixture's real ones). */
  barcodes: Map<string, string>;
  studyFacts: Record<string, StudyFacts>;
  /** The made-up study's facts, offered when its plates go in as sheet-only. */
  otherStudy: StudyFacts;
  run: RunFacts;
};

export function demoBox(): Demo {
  const racks: Rack[] = [];
  const registry = new Map<string, Resolution>();
  const plates: Demo['plates'] = {};
  const barcodes = new Map<string, string>();
  const fix = IBD_PLATES_5_6;
  // The fixture records the plate map date with the run and the experiment design with
  // the study, as the lab's sheet does; in the spec both are plate facts.
  const { platemap_generation_date, ...runFacts } = fix.run;
  const { experiment_design_description, ...ibd } = fix.study;
  const onPlate = { platemap_generation_date, experiment_design_description };

  fix.plates.forEach((p, i) => {
    const rackId = `SC${String(5 + i).padStart(4, '0')}`;
    const tubes: RackTube[] = [];
    for (const [well96, tube, , control, barcode, well384] of p.wells) {
      const t = tube.padStart(10, '0');
      tubes.push({ well: well96, tube: t, rackId });
      registry.set(t, control ? { kind: 'blank' } : { kind: 'ok', qb: `QB${12695 + registry.size}`, study_idx: 25060 });
      barcodes.set(`${p.facts.primer_plate}:${well96}`, barcode);
      plates[rackId] ??= { position: positionOf(well96, well384), facts: { ...p.facts, ...onPlate } };
    }
    racks.push({ fileName: `${rackId}.tsv`, rackId, tubes, problems: [] });
  });

  // The other study's two plates: positions 2 and 4, 94 samples + 2 blanks each.
  [7, 8].forEach((n, i) => {
    const rackId = `SC${String(n).padStart(4, '0')}`;
    const tubes = WELLS_96.map((well, w) => {
      const tube = String(365100000 + n * 1000 + w).padStart(10, '0');
      if (well === 'G12' || well === 'H12') registry.set(tube, { kind: 'blank' });
      else if (n === 7 && w < 6) registry.set(tube, { kind: 'ok', qb: `QB${13100 + w}`, study_idx: 25071 });
      return { well, tube, rackId };
    });
    racks.push({ fileName: `${rackId}.tsv`, rackId, tubes, problems: [] });
    plates[rackId] = {
      position: String(2 + 2 * i),
      facts: {
        ...fix.plates[0].facts,
        ...onPlate,
        sample_plate: `Plate_${n - 6}`,
        primer_plate: String(2 + 2 * i),
        experiment_design_description: '16S sequencing of a diet pilot (made up for the demo)'
      }
    };
  });

  return {
    racks,
    registry,
    plates,
    barcodes,
    studyFacts: { '25060': { ...ibd }, '25071': { ...INFANT } },
    otherStudy: OTHER,
    run: { ...emptyRun(), ...runFacts }
  };
}

/** A run folder on the ingest roots (server: POST /run-folder/inspect). */
export const RUN_FOLDERS = [
  { id: '20260925_SL00377_0008_ASC2267726-SC3', instrument: 'MiSeq i100', cycles: '151x12x151', when: '2026-09-25' },
  { id: '20261020_SL00377_0012_ASC2299011-SC3', instrument: 'MiSeq i100', cycles: '151x12x151', when: '2026-10-20' }
];
