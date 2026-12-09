import type { WorkTicketCreateRequest } from './api';

// Registering a run from its pre-flight: the pure parts. Naming a legacy sheet's
// samples (which carry only names) by a Qiita study's biosamples, and refusing a pool that
// would register a sample the run already holds in another pool (the server keys
// a pool on its pre-flight's bytes, so a changed pre-flight under a new name would
// otherwise become a second pool of the same samples).

/** A sheet sample, as registration reads it (`PreflightRead['samples']`). */
export type SheetSample = {
  item_id: string;
  input_sample_idx: number;
  sample_name: string | null;
  biosample_accession: string | null;
  matrix_tube_id: string | null;
  export_entity_id: string | null;
};

/** A Qiita biosample, reduced to what a sheet can be matched on. */
export type KnownBiosample = {
  /** Its QB: every biosample has one. */
  export_entity_id: string;
  sample_name: string | null;
  matrix_tube_id?: string | null;
};

export type BiosampleMatch = {
  /** [input_sample_idx, the biosample's QB], for `fill_identifiers`. */
  fills: [number, string][];
  /** Sheet samples with no biosample matching, by name. */
  unmatched: string[];
  /** Sheet samples more than one biosample matches, by name. */
  ambiguous: string[];
  /** [sheet sample name, its tube] for each tube no biosample of the study holds. */
  tubes: [string, string][];
};

/** The legacy Qiita id a study holds: its idx when created in the reserved legacy
 *  range, else the `old_qiita_study_id` its record carries. */
export function legacyStudyId(study: { study_idx: number; extra_metadata?: unknown }): string | null {
  if (study.study_idx < LEGACY_RANGE_END) return String(study.study_idx);
  const extra = study.extra_metadata as Record<string, unknown> | null | undefined;
  const id = extra?.old_qiita_study_id;
  return id == null || id === '' ? null : String(id);
}
/** Studies created below this idx hold their legacy Qiita id there. */
export const LEGACY_RANGE_END = 25000;

/** A legacy sample name without its `<qiita id>.` prefix. */
export const unprefixed = (name: string, legacyId: string | null) =>
  legacyId && name.startsWith(`${legacyId}.`) ? name.slice(legacyId.length + 1) : name;

/** Match the sheet samples the pre-flight names by no identifier (an accession, a
 *  tube or a QB, which the server resolves itself) to `known` biosamples by sample
 *  name, the sheet's with its legacy `<id>.` prefix dropped. Replicates share an
 *  input sample, so each input sample is filled once. A tube is checked against
 *  `known` too: until every name matches the server cannot check it, so it would
 *  otherwise go unnamed. */
export function matchBiosamples(
  samples: SheetSample[],
  known: KnownBiosample[],
  legacyId: string | null
): BiosampleMatch {
  const byName = new Map<string, KnownBiosample[]>();
  for (const b of known) if (b.sample_name) byName.set(b.sample_name, [...(byName.get(b.sample_name) ?? []), b]);
  const out: BiosampleMatch = { fills: [], unmatched: [], ambiguous: [], tubes: [] };
  const seen = new Set<number>();
  const said = new Set<string>();
  const tube = (t: string) => t.replace(/^0+/, '');
  const tubes = new Set(known.flatMap((b) => (b.matrix_tube_id ? [tube(b.matrix_tube_id)] : [])));
  for (const s of samples) {
    if (s.matrix_tube_id && !s.biosample_accession && !s.export_entity_id && !tubes.has(tube(s.matrix_tube_id)))
      out.tubes.push([s.sample_name ?? s.item_id, s.matrix_tube_id]);
    if (s.biosample_accession || s.export_entity_id || s.matrix_tube_id || !s.sample_name || seen.has(s.input_sample_idx))
      continue;
    seen.add(s.input_sample_idx);
    const hits = byName.get(unprefixed(s.sample_name, legacyId)) ?? byName.get(s.sample_name) ?? [];
    if (hits.length === 1) out.fills.push([s.input_sample_idx, hits[0].export_entity_id]);
    else if (!said.has(s.sample_name)) {
      said.add(s.sample_name);
      (hits.length ? out.ambiguous : out.unmatched).push(s.sample_name);
    }
  }
  return out;
}

/** One existing pool of the run, with its samples' biosamples by pool item id. */
export type ExistingPool = {
  sequenced_pool_idx: number;
  filename: string | null;
  created_at?: string;
  items: Map<string, number>;
};

export type PoolVerdict =
  /** No other pool of the run holds any of these biosamples. */
  | { kind: 'new' }
  /** This sheet's pool is already registered (all of it, or the part an interrupted
   *  load got to): loading converges on it. */
  | { kind: 'same'; pool: ExistingPool }
  /** Another pool holds some of these biosamples: registering would duplicate them. */
  | { kind: 'overlap'; pools: { pool: ExistingPool; biosamples: number }[] };

/** Whether registering `items` (pool item id -> biosample idx) under `filename`
 *  adds a pool, converges on one, or would put a biosample in the run twice.
 *
 *  A pool is this sheet's when it holds exactly these items, each the same
 *  biosample, whatever file it was registered from (a sheet converted again, or
 *  loaded once from the CLI); or, under the same file name, a part of them (a load
 *  stopped part-way). The server keys a pool on its pre-flight's bytes, and a
 *  converted sheet's bytes change each time its study is written, so the bytes
 *  cannot say this. */
export function poolVerdict(items: Map<string, number>, filename: string, pools: ExistingPool[]): PoolVerdict {
  const agrees = (p: ExistingPool) => [...p.items].every(([item, b]) => items.get(item) === b);
  const same =
    pools.find((p) => p.items.size === items.size && p.items.size > 0 && agrees(p)) ??
    pools.find((p) => p.filename === filename && agrees(p));
  if (same) return { kind: 'same', pool: same };
  const ours = new Set(items.values());
  const hits = pools
    .map((pool) => ({ pool, biosamples: new Set([...pool.items.values()].filter((b) => ours.has(b))).size }))
    .filter((p) => p.biosamples > 0);
  return hits.length ? { kind: 'overlap', pools: hits } : { kind: 'new' };
}

/** A pool as a tech knows it: the sheet it was loaded from, and when. */
export function poolLabel(p: Pick<ExistingPool, 'filename' | 'created_at'>): string {
  const when = p.created_at ? ` on ${p.created_at.slice(0, 10)}` : '';
  return `${p.filename ?? 'an earlier sheet'}${when}`;
}

/** The scopes the load-run flow calls with: reading studies, biosamples and runs,
 *  registering runs, pools and samples, and picking a reference for processing.
 *  Its routes also need the wet_lab_admin role (naming a run folder, listing a
 *  pool's samples, submitting the load). */
export const LOAD_RUN_SCOPES = [
  'study:read',
  'biosample:read',
  'prep_sample:read',
  'prep_sample:write',
  'reference:read'
] as const;

/** `LOAD_RUN_SCOPES` the caller's token lacks. */
export const missingScopes = (have: readonly string[]) => LOAD_RUN_SCOPES.filter((s) => !have.includes(s));

/** The last line of a Pyodide error (a Python traceback), its exception's message. */
function pythonMessage(raw: string): string {
  const lines = raw.trim().split('\n').filter(Boolean);
  const last = lines[lines.length - 1] ?? raw;
  return last.replace(/^[A-Za-z_.]*(Error|Exception): /, '');
}

/** A sheet the converter refuses, said so a tech can fix it. `tabbed`: the file is
 *  already tab-delimited, so re-exporting it as such is no fix. */
export function sheetErrorText(raw: string, tabbed = false): string {
  const checks = /Validation errors:\n([\s\S]*)$/.exec(raw.trim());
  if (checks) return validationText(checks[1]);
  const m = pythonMessage(raw);
  const missing = /missing required column\(s\): (.+)/.exec(m);
  if (missing) {
    const cols = missing[1].split(', ');
    return `The sheet has no ${cols.join(', ')} column${cols.length > 1 ? 's' : ''}. Add ${cols.length > 1 ? 'them' : 'it'} and drop the sheet again.`;
  }
  if (/No registered .* format matches/.test(m) || /could not determine|unrecognized/i.test(m))
    return tabbed
      ? 'This isn’t a pre-prep sheet Qiita recognizes: its header row doesn’t match one.'
      : 'This isn’t a pre-prep sheet Qiita recognizes: its header row doesn’t match. Export it from Excel as “Text (Tab delimited)” and drop it again.';
  const cols = /line (\d+) has (\d+) columns, expected (\d+)/.exec(m);
  if (cols)
    return `Row ${cols[1]} has ${cols[2]} columns but the header has ${cols[3]}. The file may be cut short or have stray tabs; export it again from Excel.`;
  if (/file is not a database|malformed/i.test(m)) return 'This .db file is damaged or not a pre-flight. Drop the original sheet instead.';
  return `This sheet can’t be read: ${m}`;
}

/** The converter's validation errors (one per line, `[Section] …`) as sentences. */
function validationText(lines: string): string {
  const said = lines
    .split('\n')
    .map((l) => l.trim().replace(/^\[\w+\]\s*/, ''))
    .filter(Boolean)
    .map((l) => {
      const ctl = [...l.matchAll(/'([^']*)' says '([^']*)' but its name implies '([^']*)'/g)];
      if (/control_description disagrees/.test(l) && ctl.length)
        return ctl
          .map(([, name, says, implies]) => `${name} is named as a ${implies.replace(/_/g, ' ')} but its control_description is ${says ? `“${says}”` : 'blank'}.`)
          .join(' ');
      return /[.!?]$/.test(l) ? l : `${l}.`;
    });
  return `${said.join(' ')} Fix the sheet and drop it again.`;
}

/** Why a run ID could not be checked, and what to do (POST /run-folder/inspect's refusal). */
export function runFolderErrorText(runId: string, res: { status: number; detail: string }): string {
  const d = res.detail;
  if (d.includes('no run folder matches'))
    return `No run folder named “${runId}”. Check the ID (the run folder’s name, e.g. 20260925_SL00377_0008_ASC2267726-SC3). If the run just finished, it may not be copied over yet.`;
  if (d.includes('bare folder name')) return 'Enter just the run folder’s name, not a path.';
  if (d.includes('more than one root')) return 'Two run folders have this name. Ask a Qiita admin which to use.';
  if (res.status === 403 && !/RunInfo|Grant/.test(d)) return 'Your account can’t check run folders. Ask a Qiita admin for the wet-lab role.';
  if (/RunInfo|Grant|could not be opened|not a directory/.test(d))
    return 'The run folder is there but can’t be read yet. If it’s still copying, try again later; otherwise ask a Qiita admin.';
  return `This run can’t be checked (${d}). Ask a Qiita admin.`;
}

/** Rows naming one biosample under different sample names: a tube typed twice. */
export function sharedTubes(samples: { sample_name: string | null; matrix_tube_id: string | null }[]): string[][] {
  const by = new Map<string, Set<string>>();
  for (const s of samples)
    if (s.matrix_tube_id && s.sample_name) by.set(s.matrix_tube_id, (by.get(s.matrix_tube_id) ?? new Set()).add(s.sample_name));
  return [...by].filter(([, n]) => n.size > 1).map(([tube, n]) => [tube, ...n]);
}

/** What an amplicon load is followed by: Deblur ASVs, with the settings the
 *  lab's 16S runs use (the CLI's `--then-action-id amplicon --then-action-version
 *  1.1.0 --then-context-json`), so loading an amplicon run makes its ASVs. */
export const ASVS = {
  action_id: 'amplicon',
  action_version: '1.1.0',
  reference: { name: 'silva-88-otus', version: '1' },
  trim: 150
} as const;

/** The first sentence of a server message: what happened, without the operator's
 *  recovery notes that follow it. */
export const firstSentence = (s: string) => /^.*?[.;](\s|$)/.exec(s)?.[0].replace(/[;.]\s*$/, '.') ?? s;

/** A failed job's reason, cut to the line that says what went wrong. A tool's
 *  failure carries its stderr tail after a first line that only says it exited
 *  (`container exited 1; stderr tail:`); its error line, else its last line, is the
 *  cause. Any other reason is said by its first sentence. */
export function failureText(reason?: string | null): string {
  if (!reason) return 'The job failed.';
  const [head, ...tail] = reason.trim().split('\n');
  const lines = tail.map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return firstSentence(head);
  const error = lines.findLast((l) => /^(ERROR|FATAL|Error|Fatal|[\w.]*(Error|Exception))\b:?/.test(l));
  const line = (error ?? lines.findLast((l) => !/^WARN/i.test(l)) ?? lines[lines.length - 1]).replace(/^(ERROR|FATAL|Error|Fatal)\b:?\s*/, '');
  return /[.!?]$/.test(line) ? line : `${line}.`;
}

/** Sheet samples whose Golay barcodes can't demultiplex: a barcode two samples share
 *  (after `barcodes_are_rc`), and one that is blank or not plain A/C/G/T. */
export function barcodeProblems(
  samples: { item_id: string; sample_name: string | null; barcode: string | null; barcodes_are_rc: boolean | null }[]
): { shared: [string, string[]][]; bad: [string, string | null][] } {
  const COMPLEMENT: Record<string, string> = { A: 'T', C: 'G', G: 'C', T: 'A' };
  const rc = (b: string) => [...b].reverse().map((c) => COMPLEMENT[c]).join('');
  const by = new Map<string, { barcode: string; names: string[] }>();
  const bad: [string, string | null][] = [];
  for (const s of samples) {
    const name = s.sample_name ?? s.item_id;
    const b = s.barcode?.trim().toUpperCase() ?? '';
    if (!/^[ACGT]+$/.test(b)) {
      bad.push([name, s.barcode?.trim() || null]);
      continue;
    }
    const key = s.barcodes_are_rc ? rc(b) : b;
    const hit = by.get(key) ?? { barcode: b, names: [] };
    hit.names.push(name);
    by.set(key, hit);
  }
  return { shared: [...by.values()].filter((x) => x.names.length > 1).map((x) => [x.barcode, x.names]), bad };
}

/** Each sample's label: its name, with its tube (else its row on the sheet) after a
 *  name two samples share, so same-named blanks from two plates are told apart. */
export function sampleLabels(samples: { key: string; name: string; tube: string | null }[]): Map<string, string> {
  const n = new Map<string, number>();
  for (const s of samples) n.set(s.name, (n.get(s.name) ?? 0) + 1);
  return new Map(
    samples.map((s) => [s.key, (n.get(s.name) ?? 0) > 1 ? `${s.name} (${s.tube ? `tube ${s.tube}` : `row ${s.key}`})` : s.name])
  );
}

/** What one of the pool's samples came to. */
export type Outcome = {
  sample: string;
  /** Reads demultiplexing landed for it in this run. */
  reads: number;
  /** Its reads in ASVs and its ASVs; null when the table can't say which column is its. */
  inAsvs: number | null;
  asvs: number | null;
  outcome: 'ASVs' | 'no ASVs' | 'no reads';
};

/** Each of the pool's samples' outcome, worst first. The study's table has a column
 *  per processed prep sample but names it only by its biosample, which a sample
 *  sequenced in several runs shares. So a sample's reads are its own prep sample's,
 *  and a column is taken as its only when its biosample has exactly one that its
 *  reads could have filled. */
export function poolOutcomes(
  samples: { label: string; biosample: string; reads: number }[],
  columns: { biosample: string; reads: number; asvs: number }[]
): { rows: Outcome[]; withAsvs: number; noReads: number; noAsvs: number } {
  const by = new Map<string, { reads: number; asvs: number }[]>();
  for (const c of columns) by.set(c.biosample, [...(by.get(c.biosample) ?? []), c]);
  const rows = samples.map((s): Outcome => {
    if (s.reads === 0) return { sample: s.label, reads: 0, inAsvs: null, asvs: null, outcome: 'no reads' };
    const fits = (by.get(s.biosample) ?? []).filter((c) => c.reads > 0 && c.reads <= s.reads);
    if (!fits.length) return { sample: s.label, reads: s.reads, inAsvs: null, asvs: null, outcome: 'no ASVs' };
    const one = fits.length === 1 ? fits[0] : null;
    return { sample: s.label, reads: s.reads, inAsvs: one?.reads ?? null, asvs: one?.asvs ?? null, outcome: 'ASVs' };
  });
  // Worst first: no reads, no ASVs, then fewest reads in ASVs; a count it can't tell last.
  const rank = (r: Outcome) => (r.outcome === 'ASVs' ? (r.inAsvs ?? Infinity) : -1);
  rows.sort((a, b) => rank(a) - rank(b) || a.reads - b.reads);
  const count = (o: Outcome['outcome']) => rows.filter((r) => r.outcome === o).length;
  return { rows, withAsvs: count('ASVs'), noReads: count('no reads'), noAsvs: count('no ASVs') };
}

/** Each load's work in a tech's words. */
export const LOAD_WORDS: Record<LoadKind, string> = {
  illumina: 'convert and demultiplex the reads',
  amplicon: 'demultiplex the reads by Golay barcode',
  pacbio: 'load each sample’s HiFi reads'
};

/** The API's platform for a pre-flight's kind. */
export const platformOf = (kind: 'illumina' | 'pacbio' | 'amplicon') =>
  kind === 'pacbio' ? 'pacbio_smrt' : 'illumina';

/** Bytes as base64, for the pool's `run_preflight_blob`. */
export function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// --- loading the reads: what the CLI ingest gestures submit after registering ---

export type LoadKind = 'illumina' | 'pacbio' | 'amplicon';

/** The CLI gesture each kind of pre-flight is loaded by, and the workflow it
 *  submits (versions pinned as each gesture pins them). */
export const LOADER: Record<
  LoadKind,
  { command: string; action_id: string; action_version: string; perSample: boolean }
> = {
  illumina: { command: 'submit-bcl-convert', action_id: 'bcl-convert', action_version: '1.0.0', perSample: false },
  amplicon: { command: 'submit-golay-demux', action_id: 'golay-demux', action_version: '1.0.0', perSample: false },
  pacbio: { command: 'submit-pacbio-ingest', action_id: 'bam-to-parquet', action_version: '1.0.0', perSample: true }
};

/** The prep protocol a sheet is, by name. */
export function protocolOf(kind: LoadKind, sheetType: string | null): string {
  return kind === 'pacbio'
      ? 'long_read_metagenomics'
      : kind === 'amplicon'
        ? 'short_read_amplicon'
        : sheetType?.includes('metat')
          ? 'short_read_transcriptomics'
          : 'short_read_metagenomics';
}

export type BamPairing = {
  /** pool item id -> its BAM. */
  paths: Map<string, string>;
  /** Samples whose barcode has no BAM. */
  missing: string[];
  /** Samples whose barcode two samples share, or that has BAMs in more than one
   *  SMRT cell: the barcode alone cannot say which reads are whose. */
  ambiguous: string[];
};

/** Pair each PacBio sample with its BAM in the run folder's index, refusing as
 *  `submit-pacbio-ingest` does (`_resolve_sample_bams`). */
export function pairBams(
  samples: { item_id: string; barcode: string | null }[],
  index: { hifi_bam_by_barcode?: Record<string, string>; duplicated_barcodes?: string[] }
): BamPairing {
  const bams = index.hifi_bam_by_barcode ?? {};
  const duplicated = new Set(index.duplicated_barcodes ?? []);
  const claims = new Map<string, number>();
  for (const s of samples) if (s.barcode) claims.set(s.barcode, (claims.get(s.barcode) ?? 0) + 1);
  const out: BamPairing = { paths: new Map(), missing: [], ambiguous: [] };
  for (const s of samples) {
    const label = `${s.item_id} (${s.barcode ?? 'no barcode'})`;
    if (!s.barcode || !(s.barcode in bams)) {
      if (s.barcode && duplicated.has(s.barcode)) out.ambiguous.push(label);
      else out.missing.push(label);
    } else if (duplicated.has(s.barcode) || (claims.get(s.barcode) ?? 0) > 1) out.ambiguous.push(label);
    else out.paths.set(s.item_id, bams[s.barcode]);
  }
  return out;
}

/** One registered sample, as the loading tickets need it. */
export type LoadSample = {
  item_id: string;
  prep_sample_idx: number;
  barcode: string | null;
  barcodes_are_rc: boolean | null;
};

/** The work tickets that load the pool's reads: one pool-scoped bcl-convert or
 *  golay-demux ticket, or one bam-to-parquet ticket per PacBio sample. */
export function loadTickets(
  kind: LoadKind,
  at: { run: number; pool: number; folder: string; bams?: Map<string, string> },
  samples: LoadSample[]
): WorkTicketCreateRequest[] {
  const { action_id, action_version } = LOADER[kind];
  const pool = { kind: 'sequenced_pool' as const, sequenced_pool_idx: at.pool, sequencing_run_idx: at.run };
  if (kind === 'illumina')
    return [
      {
        action_id,
        action_version,
        scope_target: pool,
        action_context: {
          bcl_input_dir: at.folder,
          sample_map: samples.map((s) => ({ prep_sample_idx: s.prep_sample_idx, pool_item_id: s.item_id }))
        }
      }
    ];
  if (kind === 'amplicon')
    return [
      {
        action_id,
        action_version,
        scope_target: pool,
        action_context: {
          bcl_input_dir: at.folder,
          amplicon: true,
          barcode_map: samples.map((s) => ({
            prep_sample_idx: s.prep_sample_idx,
            barcode: s.barcode,
            barcodes_are_rc: s.barcodes_are_rc
          }))
        }
      }
    ];
  return samples.map((s) => ({
    action_id,
    action_version,
    scope_target: { kind: 'prep_sample' as const, prep_sample_idx: s.prep_sample_idx },
    action_context: { bam_path: at.bams?.get(s.item_id), expect_unaligned: true }
  }));
}
