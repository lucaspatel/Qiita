// Typed builders for the write-flow tests (tests/e2e/workflows): the bodies the control
// plane answers a create, import, load or admin action with. Each returns a complete
// schema object; override what a test cares about.

import type { Page, Route } from '@playwright/test';
import initSqlJs from 'sql.js';
import type { components } from '../../../src/lib/api/schema';

type S = components['schemas'];
const at = '2026-11-20T12:00:00Z';

// --- ENA import ---

export const enaRun = (o: Partial<S['EnaRunImportOutcome']> = {}): S['EnaRunImportOutcome'] => ({
  run_accession: 'ERR1160846',
  status: 'registered',
  failure_reason: null,
  failure_type: null,
  metadata_warnings: [],
  ...o
});

export const enaItem = (o: Partial<S['BatchImportItem']> = {}): S['BatchImportItem'] => ({
  idx: 1,
  ena_study_accession: 'PRJEB11419',
  requested_run_accessions: null,
  state: 'pending',
  study_idx: null,
  failure_reason: null,
  download_work_ticket_idxs: [],
  ena_runs: [],
  ...o
});

export const enaBatch = (items: S['BatchImportItem'][], ena_import_batch_idx = 12): S['BatchImportResponse'] => ({
  ena_import_batch_idx,
  items
});

// --- metadata upload ---

export const biosampleField = (o: Partial<S['BiosampleStudyFieldResponse']> = {}): S['BiosampleStudyFieldResponse'] => ({
  biosample_study_field_idx: 1,
  study_idx: 7,
  biosample_global_field_idx: null,
  display_name: 'sample_name',
  description: null,
  data_type: 'text',
  required: false,
  terminology_idx: null,
  tier_override: null,
  unique_in_study: true,
  created_by_idx: 1,
  created_at: at,
  updated_at: at,
  ...o
});

export const globalField = (o: Partial<S['BiosampleGlobalFieldResponse']> = {}): S['BiosampleGlobalFieldResponse'] => ({
  biosample_global_field_idx: 4,
  internal_name: 'host_common_name',
  display_name: 'Host common name',
  description: null,
  data_type: 'text',
  default_tier: 'viewer',
  required: false,
  terminology_idx: null,
  created_by_idx: 1,
  created_at: at,
  ...o
});

export const bulkImported = (first: number, count: number): S['BiosampleBulkImportResponse'] => ({
  results: Array.from({ length: count }, (_, i) => ({
    biosample_idx: first + i,
    export_entity_id: `QB${first + i}`,
    owner_id_biosample_study_field_idx: 1,
    owner_id_biosample_study_field_created: false
  }))
});

// --- admin ---

export const revokedAll = (o: Partial<S['RevokeAllTokensResponse']> = {}): S['RevokeAllTokensResponse'] => ({
  revoked_token_idxs: [3, 4],
  already_revoked_count: 0,
  ...o
});

export const fanoutResult = (status: S['FanoutCohortStatus'], released: number[] = []): S['FanoutPumpResponse'] => ({
  released,
  status
});

// --- load a run ---

export const runFolder = (o: Partial<S['RunFolderInspectResponse']> = {}): S['RunFolderInspectResponse'] => ({
  path: '/ingest/illumina/250716_A01535_0099_BHMULTI',
  platform: 'illumina',
  illumina: { instrument_run_id: '250716_A01535_0099_BHMULTI', instrument_model: 'NovaSeq 6000' },
  pacbio: null,
  ...o
});

export const naturalKeys = (resolved: Record<string, number> = {}, missing: string[] = []): S['NaturalKeyLookupResponse'] => ({
  resolved,
  missing
});

export const rosterRow = (o: Partial<S['RosterResolvedRow']> = {}): S['RosterResolvedRow'] => ({
  item_id: '1',
  biosample_idx: 1,
  primary_study_idx: 7,
  secondary_study_idxs: [],
  ...o
});

export const poolSampleItem = (o: Partial<S['SequencedSampleListItem']> = {}): S['SequencedSampleListItem'] => ({
  raw_read_count_r1r2: null,
  biological_read_count_r1r2: null,
  quality_filtered_read_count_r1r2: null,
  spikein_read_count_r1r2: null,
  sequenced_sample_idx: 1,
  prep_sample_idx: 501,
  biosample_idx: 1,
  sequenced_pool_item_id: '1',
  ena_experiment_accession: null,
  ena_run_accession: null,
  biosample_accession: null,
  ena_sample_accession: null,
  fraction_passing_quality_filter: null,
  ...o
});

export const poolSamples = (samples: S['SequencedSampleListItem'][]): S['SequencedSampleListResponse'] => ({
  samples,
  count: samples.length,
  truncated: false,
  caller_system_role: 'system_admin'
});

export const ticketAccepted = (work_ticket_idx: number): S['WorkTicketResponse'] => ({ work_ticket_idx, state: 'pending' });

/** A small legacy Illumina sample sheet: two samples of one project (legacy Qiita
 *  study 99999) named only by sample name, as a lab's sheet names them. */
export const legacySheet = (): string =>
  [
    '[Header],,,,,,,,,,',
    'IEMFileVersion,4,,,,,,,,,',
    'SheetType,standard_metag,,,,,,,,,',
    'SheetVersion,100,,,,,,,,,',
    'Investigator Name,Knight,,,,,,,,,',
    'Experiment Name,RKL_load_test,,,,,,,,,',
    'Date,2025-07-16,,,,,,,,,',
    'Workflow,GenerateFASTQ,,,,,,,,,',
    'Application,FASTQ Only,,,,,,,,,',
    'Assay,Metagenomic,,,,,,,,,',
    'Description,,,,,,,,,,',
    'Chemistry,Default,,,,,,,,,',
    ',,,,,,,,,,',
    '[Reads],,,,,,,,,,',
    '151,,,,,,,,,,',
    '151,,,,,,,,,,',
    ',,,,,,,,,,',
    '[Settings],,,,,,,,,,',
    'ReverseComplement,0,,,,,,,,,',
    ',,,,,,,,,,',
    '[Data],,,,,,,,,,',
    'Sample_Project,Sample_Plate,Sample_ID,index,Well_description,index2,I5_Index_ID,well_id_384,I7_Index_ID,Sample_Name,Lane',
    'MyProject_99999,sample_plate_1,sample_1,CCGACTAT,sample_plate_1.sample.1.A1,TTGTCGGT,iTru5_01_A,A1,iTru7_107_07,sample.1,1',
    'MyProject_99999,sample_plate_1,sample_2,CCGACTAC,sample_plate_1.sample.2.A2,ATGTCGGT,iTru5_01_A,A2,iTru7_107_07,sample.2,1',
    ',,,,,,,,,,',
    '[Bioinformatics],,,,,,,,,,',
    'Sample_Project,QiitaID,BarcodesAreRC,ForwardAdapter,ReverseAdapter,HumanFiltering,library_construction_protocol,experiment_design_description,contains_replicates,,',
    'MyProject_99999,99999,True,AACC,GGTT,False,some protocol,some description,False,,',
    ',,,,,,,,,,',
    '[Contact],,,,,,,,,,',
    'Sample_Project,Email,,,,,,,,,',
    'MyProject_99999,foo@bar.org,,,,,,,,,',
    ',,,,,,,,,,'
  ].join('\n');

/** One sample of `ampliconSheet`: its name, Golay barcode and tube ('' for none). */
export type AmpliconRow = { name: string; barcode: string; tube: string; plate?: string; well?: string; control?: string };

/** A legacy EMP 16S prep template (tab-delimited, the lab's 41 columns), its
 *  project the legacy Qiita study 15663. `drop` leaves columns out. */
export function ampliconSheet(rows: AmpliconRow[], { drop = [] as string[] } = {}): string {
  const fixed: Record<string, string> = {
    primer: 'GTGYCAGCMGCCGCGGTAA',
    primer_plate: '1',
    plating: 'not_applicable',
    extractionkit_lot: 'not_applicable',
    extraction_robot: 'Lucy_KF1',
    tm1000_8_tool: 'not_applicable',
    primer_date: '2026-05-11',
    mastermix_lot: '3270375',
    water_lot: '3353111',
    processing_robot: 'Echo550_1',
    tm300_8_tool: 'not applicable',
    tm50_8_tool: 'not applicable',
    tm10_8_tool: 'not_applicable',
    project_name: 'IBD_15663',
    experiment_design_description: '16S sequencing of diet intervention study for IBD',
    library_construction_protocol: 'Illumina EMP protocol 515fbc, 806r amplification of 16S rRNA V4',
    linker: 'GT',
    platform: 'Illumina',
    run_center: 'UCSDMI',
    run_date: '2026-11-01',
    run_prefix: '',
    pcr_primers: 'FWD:GTGYCAGCMGCCGCGGTAA; REV:GGACTACNVGGGTWTCTAAT',
    sequencing_meth: 'Sequencing by synthesis',
    target_gene: '16S rRNA',
    target_subfragment: 'V4',
    center_name: 'UCSDMI',
    center_project_name: 'IBD',
    instrument_model: 'Illumina MiSeqi100',
    runid: '',
    platemap_generation_date: '20260918',
    project_abbreviation: 'IBD',
    vol_extracted_elution_ul: '110'
  };
  const header = [
    'sample_name', 'barcode', 'primer', 'primer_plate', 'well_id_384', 'plating', 'extractionkit_lot', 'extraction_robot',
    'tm1000_8_tool', 'primer_date', 'mastermix_lot', 'water_lot', 'processing_robot', 'tm300_8_tool', 'tm50_8_tool',
    'tm10_8_tool', 'sample_plate', 'project_name', 'orig_name', 'well_description', 'experiment_design_description',
    'library_construction_protocol', 'linker', 'platform', 'run_center', 'run_date', 'run_prefix', 'pcr_primers',
    'sequencing_meth', 'target_gene', 'target_subfragment', 'center_name', 'center_project_name', 'instrument_model',
    'runid', 'TubeCode', 'control_description', 'platemap_generation_date', 'project_abbreviation',
    'vol_extracted_elution_ul', 'well_id_96'
  ].filter((c) => !drop.includes(c));
  const lines = rows.map((r, i) => {
    const plate = r.plate ?? 'Plate_5';
    const well = r.well ?? `A${2 * i + 1}`;
    const v: Record<string, string> = {
      ...fixed,
      sample_name: r.name,
      barcode: r.barcode,
      well_id_384: well,
      sample_plate: plate,
      orig_name: r.name,
      well_description: `${plate}.${r.name}.${well}`,
      TubeCode: r.tube,
      control_description: r.control ?? (r.name.startsWith('BLANK') ? 'negative_control' : ''),
      well_id_96: well
    };
    return header.map((c) => v[c]).join('\t');
  });
  return [header.join('\t'), ...lines].join('\n');
}

// --- helpers ---

/** A response the test releases when it is ready: the call stays in flight until
 *  `release()`, so a test can look at the page mid-request. */
export function held() {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  return { gate, release };
}

/** Answer `method path` with `status` and a JSON body for routes FakeApi cannot
 *  type: it types only a 200 or 201 success, and these acknowledge with 202. Added
 *  after the fixture's handler, so it is matched first; anything else falls through. */
export async function accepted<T>(
  page: Page,
  method: string,
  path: RegExp,
  fn: (body: unknown) => T | Promise<T>,
  status = 202
) {
  await page.route('**/_env/**', async (route: Route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname.replace(/^\/_env\/[^/]+/, '');
    if (req.method() !== method || !path.test(p)) return route.fallback();
    const out = await fn(req.postDataJSON());
    const fail = out as { status?: number; detail?: unknown };
    if (fail && typeof fail === 'object' && typeof fail.status === 'number' && 'detail' in fail)
      return route.fulfill({ status: fail.status, json: { detail: fail.detail } });
    return route.fulfill({ status, json: out });
  });
}

// --- preflight ---

/** A tiny two-table pre-flight, built here so no real run's data is involved. */
export async function preflightDb(): Promise<Buffer> {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    PRAGMA user_version = 3;
    CREATE TABLE processing_run (run_id TEXT PRIMARY KEY, instrument TEXT);
    CREATE TABLE sample (sample_name TEXT PRIMARY KEY, run_id TEXT REFERENCES processing_run(run_id));
    INSERT INTO processing_run VALUES ('RUN-EDIT-1', 'MiSeq');
    INSERT INTO sample VALUES ('S1', 'RUN-EDIT-1'), ('S2', 'RUN-EDIT-1');
  `);
  const out = Buffer.from(db.export());
  db.close();
  return out;
}

/** Every row of `sql` over a pre-flight's bytes, as objects. */
export async function rowsOf(bytes: Buffer, sql: string): Promise<Record<string, unknown>[]> {
  const SQL = await initSqlJs();
  const db = new SQL.Database(bytes);
  try {
    const [res] = db.exec(sql);
    return res ? res.values.map((v) => Object.fromEntries(res.columns.map((c, i) => [c, v[i]]))) : [];
  } finally {
    db.close();
  }
}

// --- presubmit ---

/** How the server names the study a project resolved to, and a biosample by an identifier
 *  (`roster_resolution.py`'s `the <noun> with <key> '<value>'`). */
const STUDY_DESCRIPTION = "the study with export_entity_id 'QS'";
const idKind = (id: string) => `${/^QB/.test(id) ? 'export_entity_id' : /^SAM/.test(id) ? 'biosample_accession' : 'matrix_tube_id'} '${id}'`;

export type PresubmitOpts = {
  /** The legacy sample_name lookup's answers: sample name -> its biosample's QB. */
  byName?: Record<string, string>;
  /** Control names whose biosample is retired: each is warned of, not linked. */
  retired?: string[];
};

/** POST /biosample/presubmit-preflight, answered as the server answers it from the
 *  pre-flight sent: a do-not-use input sample is warned of and left out; a control named
 *  by nothing gets a new biosample, its QB written in; a standard one named by nothing is
 *  found by name (with `check_legacy_sample_name`) or is a problem. Any problem refuses
 *  the whole sheet (422) with nothing written. */
export async function presubmit(
  body: unknown,
  { byName = {}, retired = [] }: PresubmitOpts = {}
): Promise<S['PreflightPresubmitResponse'] | { status: 422; detail: { message: string; problems: { item_id: string; message: string }[] } }> {
  const { preflight, check_legacy_sample_name } = body as S['PreflightPresubmitRequest'];
  const SQL = await initSqlJs();
  const db = new SQL.Database(Buffer.from(preflight, 'base64'));
  try {
    const [run] = db.exec('SELECT experiment_name FROM processing_run')[0].values[0] as string[];
    const [res] = db.exec(
      `SELECT i.input_sample_idx, i.sample_name, t.name, i.do_not_use, p.plate_name,
              coalesce(i.biosample_accession, i.matrix_tube_id, i.biosample_export_entity_id)
       FROM input_sample i JOIN sample_type t USING (sample_type_idx) JOIN input_plate p USING (input_plate_idx)
       ORDER BY i.input_sample_idx`
    );
    const warnings: S['RequestItemWarning'][] = [];
    const problems: { item_id: string; message: string }[] = [];
    const writes: [string, number][] = [];
    let made = 0;
    for (const [idx, name, type, dnu, plate, id] of res.values as [number, string | null, string, number, string, string | null][]) {
      const item_id = `input_sample_idx=${idx};run=${run};plate=${plate}`;
      const named = name === null ? '' : `sample_name '${name}': `;
      if (dnu) warnings.push({ item_id, message: `${named}is flagged do-not-use, so presubmit leaves it out` });
      else if (type !== 'standard' && id && name && retired.includes(name))
        warnings.push({ item_id, message: `${named}the biosample with ${idKind(id)} is retired, so it is not linked to ${STUDY_DESCRIPTION}` });
      else if (type !== 'standard' && !id) writes.push([`QBnew${++made}`, idx]);
      else if (!id && check_legacy_sample_name && name && byName[name]) writes.push([byName[name], idx]);
      else if (!id)
        problems.push({
          item_id,
          message: `${named}${check_legacy_sample_name ? `no biosample in ${STUDY_DESCRIPTION} has sample_name '${name}'` : 'has no biosample identifier, and the legacy sample_name lookup is off'}`
        });
    }
    if (problems.length) return { status: 422, detail: { message: `${problems.length} items have problems`, problems } };
    for (const [qb, idx] of writes) db.run('UPDATE input_sample SET biosample_export_entity_id = ? WHERE input_sample_idx = ?', [qb, idx]);
    return { presubmitted_preflight: Buffer.from(db.export()).toString('base64'), warnings };
  } finally {
    db.close();
  }
}
