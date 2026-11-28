// The amplicon sample sheet (the notebook's "pre-prep file", one per study), written
// from a prep's plates. It is what kl-run-preflight turns into the SQLite pre-flight
// a golay-demux ticket carries. Its columns, their order, what each belongs to and the
// protocol's fixed values are kl-run-preflight's amplicon spec (virtual:amplicon-spec);
// only the labels the steps show are written here.

import SPEC from 'virtual:amplicon-spec';
import { tsvCell } from '$lib/table/model';
import { WELLS_96 } from './plate';

export type SpecColumn = (typeof SPEC)[number];
export { SPEC };

export const SHEET_COLUMNS: readonly string[] = SPEC.map((c) => c.name);
export type SheetRow = Record<string, string>;

/** Fixed by the protocol (16S V4, EMP 515fbc/806r): never typed. */
export const PROTOCOL_16S: Record<string, string> = Object.fromEntries(SPEC.filter((c) => c.source === 'fixed').map((c) => [c.name, c.value]));

/** What the steps call a typed column; a column without one shows its name. */
const LABELS: Record<string, string> = {
  sample_plate: 'Sample plate',
  primer_plate: 'Primer plate #',
  plating: 'Plating (initials)',
  extractionkit_lot: 'Extraction kit lot',
  extraction_robot: 'Extraction robot',
  vol_extracted_elution_ul: 'Elution volume (µl)',
  primer_date: 'Primer date',
  mastermix_lot: 'MasterMix lot',
  water_lot: 'Water lot',
  processing_robot: 'Processing robot',
  tm1000_8_tool: 'TM1000 8 tool',
  tm300_8_tool: 'TM300 8 tool',
  tm50_8_tool: 'TM50 8 tool',
  tm10_8_tool: 'TM10 8 tool',
  experiment_design_description: 'Experiment design',
  platemap_generation_date: 'Plate map date',
  project_name: 'Project name',
  project_abbreviation: 'Abbreviation',
  center_project_name: 'Center project name',
  run_date: 'Run date',
  instrument_model: 'Instrument',
  runid: 'Run ID',
  run_prefix: 'Run prefix'
};

/** The columns a tech types at one grain, as [column, label], in sheet order. */
const typedAt = (grain: SpecColumn['grain']) =>
  SPEC.filter((c) => c.grain === grain && c.source === 'entered').map((c) => [c.name, LABELS[c.name] ?? c.name] as const);

/** Per-plate facts, keyed by their sheet column, the sample plate first. */
export const PLATE_COLUMNS = typedAt('plate').sort(([a], [b]) => Number(b === 'sample_plate') - Number(a === 'sample_plate'));
export type PlateColumn = string;
export type Plate = Record<string, string>;

/** Per-study facts, keyed by their sheet column. */
export const STUDY_COLUMNS = typedAt('project');
export type StudyColumn = string;
export type StudyFacts = Record<string, string>;

/** Per-run facts, keyed by their sheet column. */
export const RUN_COLUMNS = typedAt('run');
export type RunFacts = Record<string, string>;
export const emptyRun = (): RunFacts => Object.fromEntries(RUN_COLUMNS.map(([c]) => [c, '']));

/** The notebook's naming: a sample is its tube code without leading zeroes, a blank
 *  BLANK.<abbreviation>.<plate number>.<96 well>. */
export function sampleName(tube: string, blank: boolean, abbreviation: string, samplePlate: string, well96: string, name?: string): string {
  if (blank) return `BLANK.${abbreviation}.${samplePlate.replace(/^\D*/, '')}.${well96}`;
  return name || tube.replace(/^0+/, '');
}

/** Every column blank — the base each row fills in, so a row is always complete
 *  even when the study, plate or run facts have not been entered yet (a checkpoint
 *  taken mid-prep leaves those cells empty rather than dropping the row). */
const BLANK_ROW = Object.fromEntries(SHEET_COLUMNS.map((c) => [c, ''])) as SheetRow;

/** The pre-prep header alone — a valid, empty checkpoint before anything is scanned. */
export function emptySheet(): string {
  return SHEET_COLUMNS.join('\t');
}

/** One well as a sheet row is built from. `r` is its rack, so an edit to the row can
 *  find the scan it came from. */
export type SheetWell = {
  r: number;
  position: string;
  tube: string;
  name: string;
  control: string;
  well96: string;
  well384: string;
  barcode: string;
  plate: Plate;
};

/** A sheet row and the well it was built from. */
export type BuiltRow = { well: SheetWell; row: SheetRow };

/** The rows for one study: its wells plate by plate (by position) in row order,
 *  every column filled from the protocol, the study, the plate, the well and the
 *  run. Study and run facts may be partial (a mid-prep checkpoint) — missing cells
 *  are left blank. Tube codes lose their leading zeroes, as the notebook writes them. */
export function buildSheetRows(wells: SheetWell[], study: Partial<StudyFacts>, run: Partial<RunFacts>): BuiltRow[] {
  const order = (w: { position: string; well96: string }) =>
    Number(w.position) * 1000 + WELLS_96.indexOf(w.well96);
  return [...wells]
    .sort((a, b) => order(a) - order(b))
    .map((w) => ({
      well: w,
      row: {
        ...BLANK_ROW,
        ...PROTOCOL_16S,
        ...w.plate,
        ...study,
        ...run,
        sample_name: w.name,
        orig_name: w.name,
        barcode: w.barcode,
        well_id_384: w.well384,
        well_id_96: w.well96,
        well_description: `${w.plate.sample_plate ?? ''}.${w.name}.${w.well384}`,
        TubeCode: w.tube.replace(/^0+/, ''),
        control_description: w.control
      }
    }));
}

/** The sheet text for rows `buildSheetRows` built. */
export function sheetText(rows: SheetRow[]): string {
  return [emptySheet(), ...rows.map((r) => SHEET_COLUMNS.map((c) => tsvCell(r[c])).join('\t'))].join('\n');
}

/** The sheet for one study, as text (see `buildSheetRows`). */
export function buildSheet(wells: SheetWell[], study: Partial<StudyFacts>, run: Partial<RunFacts>): string {
  return sheetText(buildSheetRows(wells, study, run).map((b) => b.row));
}
