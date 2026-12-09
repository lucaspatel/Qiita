<script lang="ts">
  // MOCKUP of the Library prep flow: from "a box of tubes was dropped off" to "the
  // amplicon workflow is running", replacing kl-metapool's
  // amplicon_pre_prep_file_generator notebook. The tube codes drive it: scanning the
  // racks is enough to know which samples and studies are in the box, and anything
  // Qiita-miint can't place is settled before the plates are laid out. It ends in
  // the per-study sample sheets kl-run-preflight builds the run's pre-flight from.
  // One task per screen. A scanned rack's tubes are looked up in Qiita-miint; the demo
  // racks resolve against the mock (features/library-prep/mock). Nothing is written.
  import { tick, untrack } from 'svelte';
  import { api, type PrepProtocol } from '$lib/api';
  import { scopedKey } from '$lib/environment';
  import PlateMap, { type Well } from '$lib/ui/PlateMap.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import { metameq, type PreflightRead } from '$lib/pyodide/pyodide.svelte';
  import { errorText } from '$lib/ui/PanelMessage.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Checkbox from '$lib/ui/Checkbox.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Pager from '$lib/ui/Pager.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Select from '$lib/ui/Select.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import Toggle from '$lib/ui/Toggle.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import { MIN_BLANKS } from '$lib/features/library-prep/amplicon/validate';
  import { parseRackScan, TUBE_DIGITS } from '$lib/features/library-prep/amplicon/rackScan';
  import { RUN_FOLDERS, STUDIES, demoBox, empGolay, type Demo } from '$lib/features/library-prep/mock/mock';
  import { PLATE_COLUMNS, STUDY_COLUMNS } from '$lib/features/library-prep/amplicon/sampleSheet';
  import { EACH, OTHER, emptyAmplicon, removeRack, wellKey, type AmpliconPrep, type Decision } from '$lib/features/library-prep/amplicon/state';
  import { blankStudies, problemOf, rememberStudies, studiesOfRack as studiesOf, type Resolution } from '$lib/features/library-prep/amplicon/resolve';
  import { lookupTubes, studyFacts, TubeLookupError, type StudyInfo, type TubeApi } from '$lib/features/library-prep/amplicon/tubeLookup';
  import { autoPlace, seedFacts, type LastPrep } from '$lib/features/library-prep/amplicon/layout';
  import { deriveAmplicon } from '$lib/features/library-prep/amplicon/model';
  import { AMPLICON_GRID_COLUMNS } from '$lib/features/library-prep/amplicon/columns';
  import { applyEdits, slotOf } from '$lib/features/library-prep/amplicon/routing';
  import { conflictNote, partitionConflicts, planLoad } from '$lib/features/library-prep/edits';
  import { describeLoad, diffLoaded } from '$lib/features/library-prep/load';
  import { DraftShapeError, restoreAmplicon } from '$lib/features/library-prep/amplicon/persist';
  import {
    deleteDraft,
    listDrafts,
    loadDraft,
    newDraftId,
    saveDraft,
    type DraftMeta
  } from '$lib/features/library-prep/drafts';
  import * as lr from '$lib/features/library-prep/long-read/longRead';
  import {
    LONGREAD_GRID_COLUMNS,
    applyEdits as applyLongReadEdits,
    deriveLongRead,
    emptyLongRead,
    pickMethod,
    restoreLongRead,
    slotOf as longReadSlotOf,
    type LongReadPrep
  } from '$lib/features/library-prep/long-read/prep';
  import { isLongReadMethod, LONGREAD_METHODS } from '$lib/features/library-prep/long-read/methods';
  import { AMPLICON_SPEC, LONGREAD_SPEC } from '$lib/features/library-prep/specs';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import ProblemList from '$lib/ui/ProblemList.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';
  import { issueIndex, toTsv, type CellEdit, type ColumnSpec, type Problem, type Row } from '$lib/table/model';

  // Flow bars by protocol. The short-read flow lays out plates and Golay-demuxes;
  // the long-read flow is a multiplexed PacBio pool, demuxed upstream, authored
  // straight into a pre-flight. Selecting the protocol reshapes the bar in place.
  // Short-read folds scanning, fixing and plate layout into one quadrant screen.
  const SHORT_STEPS = ['Protocol', 'Plates', 'Details', 'Pre-flight', 'Sequence'];
  const LONG_STEPS = ['Protocol', 'Pool', 'Barcodes', 'Details', 'Pre-flight', 'Sequence'];
  let step = $state(0);
  let reached = $state(0);
  const go = (i: number) => {
    step = i;
    reached = Math.max(reached, i);
    view = 'steps';
  };

  // --- 1. protocol ---
  const SUPPORTED_PROTOCOL = 'short_read_amplicon';
  const LONGREAD_PROTOCOL = 'long_read_amplicon';
  // Long-read is paused while short-read amplicon's protocol spec is worked out.
  const isEnabledProtocol = (p: string) => p === SUPPORTED_PROTOCOL;
  let protocols = $state<string[]>([SUPPORTED_PROTOCOL, LONGREAD_PROTOCOL]);
  let protocolsErr = $state('');
  // The long-read flow exists, so always offer it as an entry point even if the
  // catalog has no protocol row for it yet; the catalog's own protocols fill in
  // the rest (short-read enabled, others shown but not in this flow).
  const withFlows = (names: string[]) =>
    [...new Set([SUPPORTED_PROTOCOL, LONGREAD_PROTOCOL, ...names])].sort(
      (a, b) => Number(isEnabledProtocol(b)) - Number(isEnabledProtocol(a))
    );
  $effect(() => {
    api.prepProtocols().then((r) => {
      if (!r.ok) protocolsErr = errorText(r);
      else if (r.data.length)
        protocols = withFlows(r.data.filter((p: PrepProtocol) => !p.retired).map((p) => p.name));
    });
  });
  let protocol = $state<string | null>(null);
  // Picking a protocol reshapes the flow bar and restarts at step 0 (Protocol).
  const pickProtocol = () => {
    target = null;
    step = 0;
    reached = 0;
  };
  const TARGETS = [
    { id: '16S', label: '16S V4 · 515fbc / 806r (EMP Golay)', enabled: true },
    { id: '18S', label: '18S · 1391f / EukBr', enabled: false },
    { id: 'ITS', label: 'ITS · ITS1f / ITS2', enabled: false }
  ];
  const LONGREAD_TARGETS = Object.entries(LONGREAD_METHODS).map(([id, m]) => ({ id, label: m.label, enabled: true }));
  /** On the long-read flow the primers are the method, and set the Details step. */
  const pickTarget = () => {
    if (protocol === LONGREAD_PROTOCOL && isLongReadMethod(target)) pickMethod(lrPrep, target);
  };
  let target = $state<string | null>(null);

  // --- long-read flow state (steps 1–5 when the long-read protocol is picked) ---
  /** The long-read prep (features/library-prep/long-read/prep.ts). Drafts save it whole. */
  let lrPrep = $state<LongReadPrep>(emptyLongRead());
  const lrModel = $derived(deriveLongRead(lrPrep));
  const lrScanned = $derived(lrPrep.pool.length > 0);
  const lrProblems = $derived(lr.poolProblems(lrPrep.pool));
  let lrBuilt = $state(false);
  let lrStarted = $state(false);
  const lrPreflightName = $derived(
    lrPrep.run.movie_context ? `${lrPrep.run.movie_context}.preflight.db` : 'run.preflight.db'
  );
  const lrPreview = $derived(lr.builderPreview(lrPrep.pool, lrPrep.details, lrPrep.run));
  const lrTitleOf = (k: string) => (k === lr.OTHER ? 'Not in Qiita-miint' : (lr.STUDIES[k]?.title ?? k));
  const lrColorOf = (k: string) => (k === lr.OTHER ? '#9ca3af' : (lr.STUDIES[k]?.color ?? '#9ca3af'));
  const pretty = (s: string) => s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

  // The long-read run-prep file as it stands: the checkpoint, built from the prep.
  const lrCheckpointFiles = $derived([lrModel.file]);

  // --- 2. scan ---
  /** The amplicon prep: everything scanned, decided and typed (features/library-prep/
   *  amplicon/state.ts). Drafts save it whole. */
  let prep = $state<AmpliconPrep>(emptyAmplicon());
  let demo = $state.raw<Demo | null>(null);

  // --- what Qiita-miint knows about the scanned tubes ---
  // Demo racks resolve against the mock; every other rack's tubes are looked up once.
  let looked = $state.raw<Map<string, Resolution>>(new Map());
  let studyInfo = $state.raw<Map<string, StudyInfo>>(new Map());
  let asked = $state.raw<Set<string>>(new Set());
  let inFlight = $state.raw<Set<string>>(new Set());
  let lookupError = $state('');
  const checking = $derived(inFlight.size > 0);
  const tubeApi: TubeApi = {
    lookup: (tubes, key) => api.lookupBiosamples('matrix_tube_id', tubes, key),
    studiesOf: (b) => api.biosampleStudies(b),
    study: (s) => api.studyRecord(s)
  };
  const demoRackIds = $derived(new Set(demo?.racks.map((r) => r.rackId)));
  const toLookUp = $derived([
    ...new Set(prep.racks.flatMap((r) => (demoRackIds.has(r.rackId) ? [] : r.tubes.map((t) => t.tube))).filter((t) => !asked.has(t)))
  ]);
  $effect(() => {
    const tubes = toLookUp;
    if (tubes.length && !lookupError) untrack(() => lookUp(tubes));
  });
  async function lookUp(tubes: string[]) {
    asked = new Set([...asked, ...tubes]);
    inFlight = new Set([...inFlight, ...tubes]);
    try {
      const r = await lookupTubes(tubeApi, tubes, new Set(studyInfo.keys()));
      looked = new Map([...looked, ...r.registry]);
      studyInfo = new Map([...studyInfo, ...r.studies]);
    } catch (e) {
      // Looking up a tube's studies is wet-lab work (the server's own gate).
      lookupError = e instanceof TubeLookupError && e.status === 403 ? 'Looking up tubes needs the wet-lab role. Ask a Qiita admin to grant it.' : e instanceof Error ? e.message : String(e);
      asked = new Set([...asked].filter((t) => !tubes.includes(t)));
    } finally {
      inFlight = new Set([...inFlight].filter((t) => !tubes.includes(t)));
    }
  }
  const registry = $derived(demo ? new Map([...looked, ...demo.registry]) : looked);
  function download(name: string, text: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = name;
    a.click();
  }
  /** A rack whose scan has a problem is refused until it is removed or rescanned. */
  const refused = $derived(prep.racks.filter((r) => r.problems.length));

  // --- resolution: what Qiita-miint answers for every tube, and the tech's decisions ---
  // Resolution, layout and the sheets are derived in features/library-prep/amplicon;
  // the page reads one model of the prep and names the parts it shows.
  const keyOf = wellKey;
  const decide = (r: number, well: string, d: Decision) =>
    (prep.decisions = { ...prep.decisions, [keyOf(r, well)]: { ...(prep.decisions[keyOf(r, well)] ?? {}), ...d } });
  /** "Edit blanks" on the Plates step: a view setting, not part of the prep. */
  let editBlanks = $state(false);
  const barcodeOf = (primerPlate: string, well96: string) =>
    demo?.barcodes.get(`${primerPlate}:${well96}`) ?? empGolay(primerPlate, well96);
  const model = $derived(deriveAmplicon(prep, registry, barcodeOf, (k) => titleOf(k)));
  const cells = $derived(model.resolved.cells);
  const all = $derived(model.resolved.all);
  const unknown = $derived(model.resolved.unknown);
  const multi = $derived(model.resolved.multi);
  const dupes = $derived(model.resolved.dupes);
  const blanks = $derived(model.resolved.blanks);
  const needFix = $derived(model.resolved.needFix);
  const studyKeys = $derived(model.resolved.studyKeys);
  // Remember each well's study, so a well whose tube stops resolving stays in its sheet.
  $effect(() => {
    const resolved = model.resolved;
    untrack(() => rememberStudies(prep, resolved));
  });
  const studiesOfRack = (r: number) => studiesOf(model.resolved, r);
  const mixedRacks = $derived(model.mixed.map((r) => ({ rack: prep.racks[r], r })));
  const unknownRacks = $derived(
    prep.racks.map((rack, r) => ({ rack, r, n: unknown.filter((x) => x.r === r).length })).filter((x) => x.n >= 24)
  );
  const looseUnknown = $derived(unknown.filter((x) => !unknownRacks.some((u) => u.r === x.r)));

  const PALETTE = ['#0d9488', '#b45309', '#7c3aed', '#2563eb', '#db2777', '#65a30d'];
  const colorOf = (key: string) => PALETTE[Math.max(0, studyKeys.indexOf(key)) % PALETTE.length];
  const titleOf = (key: string) => (key === OTHER ? `${nameOf(key)} (not in Qiita-miint)` : nameOf(key));
  /** A study's name without the sheet-only qualifier, for places that show it apart. */
  const nameOf = (key: string) =>
    key === OTHER
      ? prep.studyFacts[OTHER]?.project_name || 'Sheet-only study'
      : (studyInfo.get(key)?.title ?? STUDIES.find((s) => String(s.study_idx) === key)?.title ?? `#${key}`);

  // --- 4. plates: four quadrants ---
  let dragQuad = $state<number | null>(null); // the quadrant a scan is being dragged over
  // A removed rack frees its position; a new rack takes its demo position, else the first free one.
  $effect(() => {
    void prep.racks.length;
    untrack(() => autoPlace(prep, demo?.plates));
  });
  // Per-quadrant scan: a rack is dropped onto one position, placed there directly. A
  // scan with a problem is refused, its problems shown on the quadrant.
  let dropErrors = $state<Record<number, { fileName: string; problems: string[] }>>({});
  async function dropToQuadrant(i: number, files: FileList | null) {
    if (!files?.length) return;
    const parsed = parseRackScan(files[0].name, await files[0].text());
    const { [i]: _was, ...rest } = dropErrors;
    dropErrors = parsed.problems.length ? { ...rest, [i]: { fileName: parsed.fileName, problems: parsed.problems } } : rest;
    if (parsed.problems.length) return;
    prep.racks = [...prep.racks, parsed];
    prep.rackAt[i] = prep.racks.length - 1;
  }
  /** The code printed on an unread tube, typed in: the well holds that tube now. */
  function typeTube(r: number, well: string, raw: string) {
    const v = raw.trim();
    const rack = prep.racks[r];
    if (!/^\d{1,10}$/.test(v) || !rack.unread?.includes(well)) return;
    prep.racks[r] = {
      ...rack,
      tubes: [...rack.tubes, { well, tube: v.padStart(TUBE_DIGITS, '0'), rackId: rack.rackId }],
      unread: (rack.unread ?? []).filter((w) => w !== well)
    };
  }
  // Load a demo rack into one quadrant (the next demo rack not already placed).
  function demoToQuadrant(i: number) {
    demo ??= demoBox();
    const placedIds = new Set(prep.rackAt.flatMap((r) => (r === null ? [] : [prep.racks[r]?.rackId])));
    const next = demo.racks.find((dr) => !placedIds.has(dr.rackId) && !prep.racks.some((x) => x.rackId === dr.rackId));
    const rack = next ?? demo.racks[i] ?? demoBox().racks[i];
    prep.racks = [...prep.racks, rack];
    prep.rackAt[i] = prep.racks.length - 1;
  }
  // Clear a quadrant: drop its rack entirely and renumber everything keyed by rack
  // index (rackAt, and the r:well decision records) so nothing dangles.
  function clearQuadrant(i: number) {
    const r0 = prep.rackAt[i];
    if (r0 !== null) removeRack(prep, r0);
  }

  // Everything that needs settling, across all four quadrants, as one flat list:
  // a whole rack whose study is unknown, a stray unknown tube, a tube in several
  // studies, a tube scanned twice, and a mixed-study plate whose blanks are
  // unassigned. Rendered as a paginated list below the plates.
  type Attn =
    | { kind: 'unknown-rack'; r: number; rackId: string; n: number }
    | { kind: 'unknown'; r: number; well: string; tube: string; why: string }
    | { kind: 'unread'; r: number; well: string }
    | { kind: 'multi'; r: number; well: string; studies: number[] }
    | { kind: 'duplicate'; r: number; well: string; other: string }
    | { kind: 'mixed-blank'; r: number; rackId: string; studies: string[] };
  const attention = $derived.by<Attn[]>(() => {
    const out: Attn[] = [];
    for (const u of unknownRacks) out.push({ kind: 'unknown-rack', r: u.r, rackId: u.rack.rackId, n: u.n });
    for (const x of model.resolved.unread) out.push({ kind: 'unread', ...x });
    for (const x of looseUnknown) out.push({ kind: 'unknown', r: x.r, well: x.well, tube: x.tube, why: problemOf(x.cell) });
    for (const x of multi) out.push({ kind: 'multi', r: x.r, well: x.well, studies: (x.cell as { studies: number[] }).studies });
    for (const x of dupes) out.push({ kind: 'duplicate', r: x.r, well: x.well, other: (x.cell as { other: string }).other });
    for (const { rack, r } of mixedRacks) if (!blankStudies(prep, model.resolved, r).length) out.push({ kind: 'mixed-blank', r, rackId: rack.rackId, studies: studiesOfRack(r) });
    return out;
  });
  /** Study choices already made, kept on hand so a pick can be changed. */
  const chosen = $derived.by<Attn[]>(() => {
    const out: Attn[] = [];
    for (const x of all) {
      const res = registry.get(x.tube);
      if (x.cell.state === 'sample' && res?.kind === 'multi' && prep.decisions[keyOf(x.r, x.well)]?.primary)
        out.push({ kind: 'multi', r: x.r, well: x.well, studies: res.studies });
    }
    for (const { rack, r } of mixedRacks) if (blankStudies(prep, model.resolved, r).length) out.push({ kind: 'mixed-blank', r, rackId: rack.rackId, studies: studiesOfRack(r) });
    return out;
  });
  const ERR_PER_PAGE = 10;
  let errPage = $state(0);
  const errPages = $derived(Math.max(1, Math.ceil(attention.length / ERR_PER_PAGE)));
  const errView = $derived(attention.slice(errPage * ERR_PER_PAGE, errPage * ERR_PER_PAGE + ERR_PER_PAGE));
  $effect(() => {
    if (errPage >= errPages) errPage = errPages - 1; // clamp when the list shrinks as items settle
  });

  function wellsOf(r: number | null): Record<string, Well> {
    if (r === null) return {};
    const out: Record<string, Well> = {};
    for (const [well, { tube, cell }] of Object.entries(cells[r] ?? {})) {
      if (cell.state === 'sample') out[well] = { fill: colorOf(cell.study), title: `${tube}${cell.qb ? ` · ${cell.qb}` : ''}` };
      else if (cell.state === 'blank') out[well] = { fill: '#9ca3af', title: `blank · ${tube}`, mark: 'B' };
      else if (cell.state === 'excluded') out[well] = { fill: '#e5e7eb', title: `left out · ${tube}`, mark: '×' };
      else if (cell.state === 'unknown' && inFlight.has(tube)) out[well] = { fill: '#e5e7eb', title: `${tube} · looking up` };
      else out[well] = { fill: '#fecaca', ring: 'ring-red-500', title: `${tube} · ${problemOf(cell)}`, mark: '!' };
    }
    for (const well of prep.racks[r]?.unread ?? [])
      out[well] = prep.decisions[keyOf(r, well)]?.exclude
        ? { fill: '#e5e7eb', title: 'no read · left out', mark: '×' }
        : { fill: '#fecaca', ring: 'ring-red-500', title: 'no read', mark: '?' };
    return out;
  }
  /** In "Edit blanks", a click makes a sample a blank or undoes that; a tube the
   *  scan or Fix made a blank stays one. */
  const toggleBlank = (r: number, well: string) => {
    if (!editBlanks) return;
    const k = keyOf(r, well);
    if (prep.blankEdits[k]) {
      const { [k]: _gone, ...rest } = prep.blankEdits;
      prep.blankEdits = rest;
    } else if (cells[r]?.[well]?.cell.state === 'sample') prep.blankEdits = { ...prep.blankEdits, [k]: true };
  };
  const blanksChanged = $derived(Object.keys(prep.blankEdits).length);
  const placed = $derived(model.placed);
  const layoutProblems = $derived(model.layoutProblems);

  // --- 5. details: per plate, per study, per run ---
  // The last prep's plate facts and instrument, so the lots and tools that repeat
  // run to run arrive filled. A convenience: storage may be absent, and anything
  // malformed is ignored.
  const LAST_KEY = scopedKey('qiita-web:library-prep:last');
  type Last = LastPrep & { when: string };
  function loadLast(): Last | null {
    try {
      const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null');
      return v && typeof v === 'object' && typeof v.plate === 'object' ? (v as Last) : null;
    } catch {
      return null;
    }
  }
  function saveLast() {
    const first = placed[0];
    if (!first) return;
    const { sample_plate: _s, primer_plate: _p, ...plate } = prep.plateFacts[prep.racks[first.r].rackId];
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify({ plate, instrument_model: prep.run.instrument_model, when: new Date().toISOString().slice(0, 10) }));
    } catch {
      // Storage unavailable: the next prep starts empty.
    }
  }
  const last = loadLast();
  let prefilled = $state(false);
  // Seed what the tech would type: the demo's values for its racks, the last prep's
  // for any other; keep what they've typed.
  $effect(() => {
    const d = demo;
    const known = { ...Object.fromEntries([...studyInfo].map(([k, info]) => [k, studyFacts(info)])), ...d?.studyFacts };
    void prep.racks.length;
    untrack(() => {
      if (seedFacts(prep, { plates: d?.plates, studyFacts: known, run: d?.run }, last)) prefilled = true;
    });
  });
  const errors = $derived(model.plateErrors);
  const warnings = $derived(model.plateWarnings);
  const studyErrors = $derived(model.detailErrors);
  type PlateCol = (typeof PLATE_COLUMNS)[number][0];
  const placedFacts = () => placed.flatMap(({ r }) => (prep.plateFacts[prep.racks[r].rackId] ? [prep.plateFacts[prep.racks[r].rackId]] : []));
  const differs = (col: PlateCol) => new Set(placedFacts().map((f) => f[col])).size > 1;
  /** Rows the tech opened per plate although every plate has the same value. */
  let splitRows = $state<Partial<Record<PlateCol, boolean>>>({});
  const isSplit = (col: PlateCol) => !!splitRows[col] || differs(col);
  const setAll = (col: PlateCol, v: string) => {
    for (const f of placedFacts()) f[col] = v;
  };
  /** Back to one value: the first plate's, on every plate. */
  const sameForAll = (col: PlateCol) => {
    setAll(col, placedFacts()[0]?.[col] ?? '');
    splitRows = { ...splitRows, [col]: false };
  };
  const INSTRUMENTS = ['Illumina MiSeqi100', 'Illumina MiSeq', 'Illumina iSeq 100', 'Illumina NextSeq 2000', 'Illumina NovaSeq X'];
  const instruments = $derived(
    prep.run.instrument_model && !INSTRUMENTS.includes(prep.run.instrument_model) ? [prep.run.instrument_model, ...INSTRUMENTS] : INSTRUMENTS
  );

  // --- 6. pre-flight: one sample sheet per study, which kl-run-preflight builds the blob from ---
  const sheetWells = $derived(model.wells);
  const barcodeIssues = $derived(model.barcodeIssues);
  /** The 384-well plate as it will be loaded: each well in its study's color. */
  const plate384 = $derived(
    Object.fromEntries(
      sheetWells.map((w) => [
        w.well384,
        w.control
          ? { fill: '#9ca3af', title: `${w.name} · blank · tube ${w.tube} · ${w.barcode}`, mark: 'B' }
          : { fill: colorOf(w.study), title: `${w.name} · ${titleOf(w.study)} · tube ${w.tube} · ${w.barcode}` }
      ])
    ) as Record<string, Well>
  );
  const sheets = $derived(model.sheets);
  let built = $state(false);
  // The pre-flight kl-run-preflight built from the sheets, in the browser.
  let pf = $state<PreflightRead | null>(null);
  let building = $state(false);
  let buildError = $state('');
  // A pre-flight is of the sheets it was built from: any later change unbuilds it.
  $effect(() => {
    sheets.map((x) => x.text);
    untrack(() => {
      built = false;
      pf = null;
      buildError = '';
    });
  });
  async function buildPreflight() {
    building = true;
    buildError = '';
    try {
      const read = await metameq.preflight({ op: 'build', texts: sheets.map((s) => s.text) });
      // Each Qiita study's handle, written in, so loading the run needs no study pick.
      const projects = studyKeys.flatMap((k): [number, 'study_export_entity_id', string][] => {
        const handle = studyInfo.get(k)?.handle;
        const name = prep.studyFacts[k]?.project_name;
        if (!handle || !name) return [];
        const p = read.projects.find((x) => x.name === name);
        if (!p) throw new Error(`The pre-flight has no project ${name}.`);
        return [[p.project_idx, 'study_export_entity_id', handle]];
      });
      pf = projects.length ? await metameq.preflight({ op: 'fill', data: read.blob, biosamples: [], projects, reason: 'the library prep\'s study' }) : read;
      built = true;
      saveLast();
    } catch (e) {
      // kl-run-preflight's reason, without the Python traceback around it.
      const msg = e instanceof Error ? e.message : String(e);
      buildError = msg.match(/\n\w*(?:Error|Exception): ([\s\S]*)$/)?.[1] ?? msg;
    } finally {
      building = false;
    }
  }
  function downloadBytes(name: string, bytes: Uint8Array) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.sqlite3' }));
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  const preflightName = $derived(
    `${prep.run.run_date.replaceAll('-', '') || 'YYYYMMDD'}_IL515fBC_806_${studyKeys.map((k, i) => prep.studyFacts[k]?.project_abbreviation || `study${i + 1}`).join('_')}.preflight.db`
  );
  const checkpointFiles = $derived(model.files);

  // --- 7. sequence ---
  let runFolder = $state<string | null>(null);
  let started = $state(false);

  // Short-read: Protocol, Plates (scan + fix + lay out, merged), Details, Pre-flight, Sequence.
  const shortCanLeave = $derived([
    !!protocol && !!target,
    prep.racks.length > 0 && !checking && refused.length === 0 && needFix === 0 && layoutProblems.length === 0,
    errors.length === 0 && studyErrors.length === 0,
    built,
    true
  ]);
  // Long-read: Protocol, Pool, Barcodes, Details, Pre-flight, Sequence.
  const longCanLeave = $derived([
    !!protocol && !!target,
    lrScanned,
    lrProblems.length === 0,
    !!(lrPrep.details.fwd_primer && lrPrep.details.rev_primer && lrPrep.details.umi_pattern),
    lrBuilt,
    true
  ]);

  // Flow registry: a protocol maps to its flow — the step bar, its primer options,
  // the per-step "can advance" gates, and where/how the pre-flight is built. A new
  // modality is one entry here plus its body branch below; the control logic
  // (stepper, nav, build button) is flow-agnostic and never tests a protocol name.
  type PrimerOption = { id: string; label: string; enabled: boolean };
  type Flow = {
    steps: string[];
    targets: PrimerOption[];
    canLeave: boolean[];
    next: (s: number) => number;
    build: { at: number; done: boolean; disabled: boolean; run: () => void };
    // A backup of the work so far as the pre-prep file(s) the amplicon notebook
    // (kl-metapool's generate_qiita_prep_file) would write — one per study, as
    // much as the current state can fill. Empty when there is nothing to write.
    checkpoint: { name: string; text: string }[];
    // The columnar spec for this flow's pre-prep file — what the TSV editor validates
    // and shapes a loaded file against.
    spec: ColumnSpec[];
  };
  const FLOWS: Record<string, Flow> = $derived({
    [SUPPORTED_PROTOCOL]: {
      steps: SHORT_STEPS,
      targets: TARGETS,
      canLeave: shortCanLeave,
      next: (s) => s + 1,
      build: {
        at: 3,
        done: built,
        // A sheet edit can unsettle a tube after the Plates step, so the build re-checks.
        disabled: building || barcodeIssues.length > 0 || needFix > 0 || layoutProblems.length > 0,
        run: buildPreflight
      },
      checkpoint: checkpointFiles,
      spec: AMPLICON_SPEC
    },
    [LONGREAD_PROTOCOL]: {
      steps: LONG_STEPS,
      targets: LONGREAD_TARGETS,
      canLeave: longCanLeave,
      next: (s) => s + 1,
      build: {
        at: 4,
        done: lrBuilt,
        disabled: lrProblems.length > 0,
        run: () => (lrBuilt = true)
      },
      // The long-read run-prep file, in the standard columnar format — a backup at
      // any step through to the end, the analog of the short-read checkpoint.
      checkpoint: lrCheckpointFiles,
      spec: LONGREAD_SPEC
    }
  });
  const flow = $derived(FLOWS[protocol ?? SUPPORTED_PROTOCOL]);
  // The pre-flight builds itself on its step, and again after an edit unbuilds it.
  // A refusal is not retried until the sheets change (the edit clears the error).
  $effect(() => {
    const b = flow.build;
    if (step === b.at && !b.done && !b.disabled && !buildError) untrack(b.run);
  });
  // Save the pre-prep file(s) as they stand right now — a backup at any step.
  const downloadCheckpoint = () => flow.checkpoint.forEach((f) => download(f.name, f.text));

  // The sheet editor: each flow's prep file(s) as a live grid over the prep's own state.
  // Every row is built from the prep and every edit is routed back to the state that
  // owns its column (amplicon/columns.ts, long-read/prep.ts), so the grids, the steps
  // and the checkpoint never disagree, and anything an edit breaks is flagged in all of
  // them at once. The grids stay mounted (hidden when not shown), so each keeps its
  // undo history across study tabs, the steps/sheet toggle and the lock.
  /** Which view of the prep the card shows: the steps, or the sheet they build. */
  let view = $state<'steps' | 'sheet'>('steps');
  /** The study whose sheet is showing, by key; falls back to the first sheet. */
  let editorKey = $state('');
  const editorTab = $derived(Math.max(0, sheets.findIndex((sh) => sh.key === editorKey)));
  /** The sheet is read-only until the tech unlocks it: the steps are the usual way in. */
  let sheetEditable = $state(false);
  let editorNote = $state('');

  const ampliconGridColumns = AMPLICON_GRID_COLUMNS;
  const isAmplicon = $derived(protocol !== LONGREAD_PROTOCOL);
  const editorSheet = $derived(isAmplicon ? sheets[Math.min(editorTab, sheets.length - 1)] : undefined);
  const lrRows = $derived(lrModel.rows.map((r) => r.row as unknown as Row));
  const editorRows = $derived<Row[]>(isAmplicon ? (editorSheet?.built.map((b) => b.row) ?? []) : lrRows);
  const editorColumns = $derived(isAmplicon ? ampliconGridColumns : LONGREAD_GRID_COLUMNS);
  const editorName = $derived(isAmplicon ? (editorSheet?.fileName ?? 'prep.txt') : lrModel.file.name);

  /** Cell problems per grid, in tab order (the long-read flow has one grid). */
  const problemsBySheet = $derived<Problem[][]>(isAmplicon ? model.problemsBySheet : [lrModel.problems.filter((p) => p.at)]);
  /** What the steps flag that isn't about one cell. */
  const generalProblems = $derived<Problem[]>(isAmplicon ? model.general : lrModel.problems.filter((p) => !p.at));
  const allProblems = $derived([...problemsBySheet.flat(), ...generalProblems]);
  const issuesOf = (i: number) =>
    issueIndex((problemsBySheet[i] ?? []).flatMap((p) => (p.at ? [{ row: p.at.row, column: p.at.column, message: p.message }] : [])));

  /** The grids, by study key (the long-read grid is LONGREAD_GRID). */
  const LONGREAD_GRID = 'long-read';
  type SheetGrid = {
    focusCell: (row: number, column: string) => boolean;
    filter: (query: string) => void;
    undo: () => void;
    redo: () => void;
    undoState: () => { canUndo: boolean; canRedo: boolean };
  };
  let sheetRefs = $state<Record<string, SheetGrid>>({});
  /** The grid the tech is looking at. */
  const editorGrid = (): SheetGrid | undefined => sheetRefs[isAmplicon ? (sheets[editorTab]?.key ?? '') : LONGREAD_GRID];
  let sheetQuery = $state('');
  let tsvInput = $state<HTMLInputElement>();
  /** Filter every grid, so switching study tabs keeps the filter. */
  /** Show a study's sheet in the sheet view. */
  function openSheet(key: string) {
    view = 'sheet';
    if (isAmplicon && key) editorKey = key;
  }
  type SheetRow = (typeof sheets)[number];
  const sheetSummaryColumns: Col<SheetRow>[] = [
    { name: 'study', label: 'Study', value: (s) => titleOf(s.key), cell: sheetStudyCell },
    { name: 'wells', label: 'Wells', align: 'right', value: (s) => s.wells.length },
    { name: 'blanks', label: 'Blanks', align: 'right', value: (s) => s.wells.filter((w) => w.control).length },
    { name: 'file', label: 'File', mono: true, value: (s) => s.fileName },
    { name: 'open', label: '', sortable: false, cell: sheetOpenCell }
  ];
  const searchSheets = (q: string) => {
    sheetQuery = q;
    for (const ref of Object.values(sheetRefs)) ref?.filter(q);
  };
  /** Jump to a problem's cell, switching to its study's sheet first. A grid that has
   *  just become visible may not be ready on the same tick, so the focus is retried. */
  async function pickProblem(p: Problem) {
    if (!p.at) return;
    const key = isAmplicon ? (p.at.sheet ?? '') : LONGREAD_GRID;
    if (isAmplicon) editorKey = key;
    for (let attempt = 0; attempt < 40; attempt++) {
      await tick();
      if (sheetRefs[key]?.focusCell(p.at.row, p.at.column)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /** A study's grid edits, routed against that study's sheet as it is now. */
  // A paste or fill giving one shared fact (a plate's, the run's) two values is held
  // back and said, as a loaded file's is, rather than keeping whichever came last.
  const onAmpliconEdit = (key: string) => (edits: CellEdit[]) => {
    const sheet = sheets.find((sh) => sh.key === key);
    if (!sheet) return;
    const { ok, conflicts } = partitionConflicts(edits, (e) => slotOf(prep, sheet, e));
    applyEdits(prep, sheet, ok);
    editorNote = conflicts.map((c) => conflictNote(c, 'the paste')).join(' ');
  };
  const onLongReadEdit = (edits: CellEdit[]) => applyLongReadEdits(lrPrep, lrModel, edits);

  // Entering the sheet view locks it again: the steps are the usual way in.
  $effect(() => {
    if (view !== 'sheet') return;
    untrack(() => {
      editorNote = '';
      sheetEditable = false;
    });
  });
  const downloadEditor = () => download(editorName, toTsv({ columns: editorColumns, rows: editorRows }));

  /** Load a TSV into the open sheet: rows are matched by their key (a well, a sample ID)
   *  and only the cells that differ are applied, as edits, through the same routing as
   *  typing — so a loaded file updates the steps too. Values the file gives a shared
   *  column inconsistently are held back and named. */
  const loadTsv = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const text = await file.text();
    if (!isAmplicon) {
      const model = lrModel;
      const result = diffLoaded(lrRows, text, LONGREAD_GRID_COLUMNS, 'unique_sample_ID');
      const { edits, conflicts } = planLoad(result, (x) => longReadSlotOf(model, x));
      applyLongReadEdits(lrPrep, model, edits);
      editorNote = describeLoad(file.name, result, edits.length, conflicts, 'unique_sample_ID');
      return;
    }
    const sheet = editorSheet;
    if (!sheet) return;
    const result = diffLoaded(sheet.built.map((b) => b.row), text, ampliconGridColumns, 'well_id_384');
    const { edits, conflicts } = planLoad(result, (x) => slotOf(prep, sheet, x));
    applyEdits(prep, sheet, edits);
    editorNote = describeLoad(file.name, result, edits.length, conflicts, 'well');
  };
  const steps = $derived(flow.steps);
  const targets = $derived(flow.targets);
  const canLeave = $derived(flow.canLeave);
  const nextStep = $derived(flow.next(step));

  /** The sheet writes the plate map date as the scanner does (YYYYMMDD); a date
   *  input reads and writes YYYY-MM-DD. */

  // --- draft cache: many in-progress preps, resumable from the main page --------
  // Each prep is its own localStorage entry; the main page (step 0) lists them all.
  // A prep is scratch until submitted — then its draft is deleted (the server's
  // run/pool become the truth, content-addressed so a resumed draft converges).
  // `demo` holds Maps and is reconstructed via demoBox(), not stored.
  const hasProgress = $derived(step > 0 || prep.racks.length > 0 || lrPrep.pool.length > 0);
  const submitted = $derived(started || lrStarted);
  let currentId = $state<string | null>(null);
  let drafts = $state<DraftMeta[]>([]);
  const refreshDrafts = () => (drafts = listDrafts());
  const relTime = (ms: number) => {
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  };

  function snapshot() {
    return {
      protocol, target, step, reached, demoLoaded: demo !== null,
      amplicon: $state.snapshot(prep), editBlanks, built, runFolder, started,
      longRead: $state.snapshot(lrPrep), lrBuilt, lrStarted
    };
  }

  // A short, human summary for the list: the protocol plus where it's at.
  const draftLabel = $derived.by(() => {
    const p = protocol ? pretty(protocol) : 'Prep';
    if (protocol === LONGREAD_PROTOCOL) return `${p} · ${lrPrep.pool.length} samples`;
    const plates = prep.rackAt.filter((r) => r !== null).length;
    return `${p} · ${plates} ${plates === 1 ? 'plate' : 'plates'}`;
  });

  function applySnapshot(d: Record<string, unknown>) {
    protocol = d.protocol as string | null;
    target = d.target as string | null;
    step = d.step as number;
    reached = d.reached as number;
    // Throws DraftShapeError on a damaged draft, before anything above is half-applied
    // to the amplicon state.
    prep = restoreAmplicon(d);
    editBlanks = d.editBlanks === true;
    runFolder = typeof d.runFolder === 'string' ? d.runFolder : null;
    built = false; // a pre-flight is rebuilt, not saved with the draft
    started = d.started as boolean;
    lrPrep = restoreLongRead(d);
    lrBuilt = d.lrBuilt as boolean;
    lrStarted = d.lrStarted as boolean;
    if (d.demoLoaded) demo = demoBox(); // reconstruct the mock Qiita-miint (Maps don't serialize)
  }

  /** Why the last draft picked couldn't be resumed, shown beside the list. */
  let draftError = $state('');
  function resumeDraft(id: string) {
    const d = loadDraft(id);
    if (!d) {
      refreshDrafts();
      return;
    }
    try {
      restoreAmplicon(d); // validate both flows before touching any state
      restoreLongRead(d);
      applySnapshot(d as Record<string, unknown>);
      currentId = id;
      draftError = '';
    } catch (e) {
      if (!(e instanceof DraftShapeError)) throw e;
      draftError = `This prep can't be resumed: ${e.message}.`;
    }
  }

  // Deleting a draft goes through a confirmation modal.
  let pendingDiscard = $state<DraftMeta | null>(null);
  let discardOpen = $state(false);
  const askDiscard = (meta: DraftMeta) => ((pendingDiscard = meta), (discardOpen = true));
  function confirmDiscard() {
    if (!pendingDiscard) return;
    const id = pendingDiscard.id;
    deleteDraft(id);
    if (id === currentId) currentId = null;
    discardOpen = false;
    pendingDiscard = null;
    refreshDrafts();
  }

  // Autosave the current prep under its id (minting one on first progress), and
  // delete it once submitted. Only runs in the browser.
  $effect(() => {
    const snap = snapshot(); // reads every field → runs on any change
    if (submitted) {
      if (currentId) {
        deleteDraft(currentId);
        refreshDrafts();
      }
      return;
    }
    if (!hasProgress) return;
    currentId ??= newDraftId();
    saveDraft({ id: currentId, protocol: protocol ?? '', label: draftLabel, step, updatedAt: Date.now() }, snap);
    refreshDrafts();
  });

  /** Saved preps other than the one being edited. */
  const otherDrafts = $derived(drafts.filter((d) => d.id !== currentId));

  // Populate the list on load (nothing is auto-resumed; the user picks).
  $effect(() => {
    refreshDrafts();
  });
</script>

{#snippet attnRow(a: Attn)}
  <li class="flex flex-wrap items-center gap-2 px-3 py-2">
    {#if a.kind === 'unknown-rack'}
      <span class="font-mono text-xs text-gray-700">{a.rackId}</span>
      <span class="text-red-700">whole rack's study not in Qiita-miint · {a.n} tubes</span>
      <span class="ml-auto"><Button size="xs" onclick={() => { prep.sheetOnly = { ...prep.sheetOnly, [a.rackId]: true }; prep.studyFacts[OTHER] ??= { ...(demo?.otherStudy ?? { project_name: '', project_abbreviation: '', center_project_name: '', experiment_design_description: '' }) }; }}>Sample sheet only</Button></span>
    {:else if a.kind === 'unread'}
      <span class="font-mono text-xs text-gray-700">{prep.racks[a.r].rackId} {a.well}</span>
      <span class="text-red-700">no read</span>
      <span class="ml-auto flex flex-wrap items-center gap-1">
        <TextInput
          size="xs"
          mono
          class="w-32"
          inputmode="numeric"
          placeholder="code on tube"
          aria-label="Tube code at {prep.racks[a.r].rackId} {a.well}"
          onkeydown={(e) => e.key === 'Enter' && typeTube(a.r, a.well, e.currentTarget.value)}
          onchange={(e) => typeTube(a.r, a.well, e.currentTarget.value)}
        />
        <Button size="xs" onclick={() => decide(a.r, a.well, { exclude: true })}>Leave out</Button>
      </span>
    {:else if a.kind === 'unknown'}
      <span class="font-mono text-xs text-gray-700">{prep.racks[a.r].rackId} {a.well}</span>
      <span class="font-mono text-xs text-gray-500">{a.tube}</span>
      <span class="text-red-700">{a.why}</span>
      <span class="ml-auto flex gap-1"><Button size="xs" onclick={() => decide(a.r, a.well, { blank: true })}>Blank</Button><Button size="xs" onclick={() => decide(a.r, a.well, { exclude: true })}>Leave out</Button></span>
    {:else if a.kind === 'multi'}
      <span class="font-mono text-xs text-gray-700">{prep.racks[a.r].rackId} {a.well}</span>
      {@const pick = prep.decisions[keyOf(a.r, a.well)]?.primary}
      <span class={pick ? 'text-gray-600' : 'text-red-700'}>in {a.studies.length} studies</span>
      <span class="ml-auto flex gap-1">{#each a.studies as sid (sid)}<Button size="xs" variant={pick === sid ? 'primary' : 'secondary'} aria-pressed={pick === sid} onclick={() => decide(a.r, a.well, { primary: sid })}><span class="size-2 rounded-full" style="background:{colorOf(String(sid))}"></span>{titleOf(String(sid))}</Button>{/each}</span>
    {:else if a.kind === 'duplicate'}
      <span class="font-mono text-xs text-gray-700">{prep.racks[a.r].rackId} {a.well}</span>
      <span class="text-red-700">also at {a.other}</span>
      <span class="ml-auto"><Button size="xs" onclick={() => decide(a.r, a.well, { exclude: true })}>Leave this one out</Button></span>
    {:else if a.kind === 'mixed-blank'}
      <span class="font-mono text-xs text-gray-700">{a.rackId}</span>
      {@const set = blankStudies(prep, model.resolved, a.r).length > 0}
      <span class={set ? 'text-gray-600' : 'text-red-700'}>mixes studies · blanks go to</span>
      <Select class="ml-auto min-w-44" invalid={!set} aria-label="Blanks of {a.rackId} go to" bind:value={prep.blanksTo[a.rackId]}>
        <option value={undefined} disabled>choose…</option>
        {#each a.studies as k (k)}<option value={k}>{titleOf(k)}</option>{/each}
        <option value={EACH}>each study's sheet</option>
      </Select>
    {/if}
  </li>
{/snippet}

{#snippet legend(blanks = true)}
  <ul class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
    {#each studyKeys as k (k)}<li><span class="mr-1.5 inline-block size-2.5 rounded-full align-middle" style="background:{colorOf(k)}"></span>{titleOf(k)}</li>{/each}
    {#if blanks}<li><span class="mr-1.5 inline-block size-2.5 rounded-full bg-gray-400 align-middle"></span>blank</li>{/if}
  </ul>
{/snippet}

{#snippet sheetStudyCell(s: SheetRow)}
  <span class="inline-flex items-center gap-2"><span class="size-2.5 shrink-0 rounded-full" style="background:{colorOf(s.key)}"></span>{titleOf(s.key)}</span>
{/snippet}
{#snippet sheetOpenCell(s: SheetRow)}<TextLink onclick={() => openSheet(s.key)}>View sheet</TextLink>{/snippet}

{#snippet lrField(label: string, value: string, set: (v: string) => void, mono = false)}
  <label class="block">
    <span class="block text-sm/6 font-medium text-gray-900">{label}</span>
    <TextInput {mono} {value} oninput={(e) => set(e.currentTarget.value)} />
  </label>
{/snippet}

{#snippet sheetPanel()}
  <!-- Laid out like every table in a card: tabs, a toolbar, the grid edge to edge,
       then its problems. -->
  {#if isAmplicon && sheets.length > 1}
    <div class="border-b border-gray-200 px-4 sm:px-6">
      <Tabs
        label="Study sheets"
        tabs={sheets.map((sh, i) => ({ id: sh.key, label: nameOf(sh.key), count: problemsBySheet[i]?.length, badge: sh.key === OTHER ? 'not in Qiita-miint' : undefined }))}
        bind:active={() => sheets[editorTab]?.key ?? '', (k) => (editorKey = k)}
      />
    </div>
  {/if}
  <div class="flex flex-col gap-1 border-b border-gray-200 px-4 py-3 sm:px-6 {sheetEditable ? 'bg-amber-50/60' : ''}">
    <div class="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
      <span class="min-w-0 truncate font-mono text-xs font-medium text-gray-900" title={editorName}>{editorName}</span>
      <span class="shrink-0 text-sm text-gray-500 tabular-nums">{editorRows.length} × {editorColumns.length}</span>
      <Toggle bind:checked={sheetEditable} label="Edit sheet" class="select-none" />
      <span class="ml-auto flex flex-wrap items-center gap-2">
        {#if sheetEditable}
          {@const g = editorGrid()}
          <Button variant="outline" onclick={() => g?.undo()} disabled={!g?.undoState().canUndo} title="Undo (⌘Z)">Undo</Button>
          <Button variant="outline" onclick={() => g?.redo()} disabled={!g?.undoState().canRedo} title="Redo (⇧⌘Z)">Redo</Button>
        {/if}
        <Button
          variant="outline"
          disabled={!sheetEditable}
          title={sheetEditable ? 'Replace the sheet with a TSV file; every change is checked' : 'Turn on Edit sheet to load a file'}
          onclick={() => tsvInput?.click()}>Load TSV…</Button
        >
        <input bind:this={tsvInput} type="file" accept=".tsv,.txt,.csv" class="hidden" disabled={!sheetEditable} onchange={loadTsv} />
        <Button variant="outline" onclick={downloadEditor}>Download</Button>
        <TextInput type="search" placeholder="Search…" aria-label="Search the sheet" value={sheetQuery} oninput={(e) => searchSheets(e.currentTarget.value)} class="w-32 shrink-0" />
      </span>
    </div>
    <p class="flex items-center gap-1.5 text-xs {sheetEditable ? 'text-amber-800' : 'text-gray-500'}">
      {#if sheetEditable}
        Edits change the prep.{#if isAmplicon}&nbsp;Gray columns come from the steps.{/if}
      {:else}
        <Icon name="lock" class="size-3.5" /> Read-only.
      {/if}
      {#if editorNote}<span class="text-gray-500">{editorNote}</span>{/if}
    </p>
  </div>
  {#if isAmplicon && !sheets.length}
    <div class="px-4 py-5 sm:p-6">
      <div class="rounded-lg border-2 border-dashed border-gray-300 px-6 py-10 text-center">
        <p class="text-sm font-medium text-gray-900">No sample sheet yet</p>
        <p class="mt-1 text-sm text-gray-500">Place a rack on the Plates step.</p>
      </div>
    </div>
  {:else}
    {#if isAmplicon}
      {#each sheets as sh, i (sh.key)}
        <div class:hidden={i !== editorTab}>
          <Grid bind:this={sheetRefs[sh.key]} columns={ampliconGridColumns} rows={sh.built.map((b) => b.row)} issues={issuesOf(i)} onedit={onAmpliconEdit(sh.key)} editable={sheetEditable} confirmAbove={10} selectable height="55vh" pinFirst search={false} count={false} columnMenu={false} editButtons={false} />
        </div>
      {/each}
    {:else}
      <Grid bind:this={sheetRefs[LONGREAD_GRID]} columns={LONGREAD_GRID_COLUMNS} rows={lrRows} issues={issuesOf(0)} onedit={onLongReadEdit} editable={sheetEditable} confirmAbove={10} selectable height="55vh" pinFirst search={false} count={false} columnMenu={false} editButtons={false} />
    {/if}
    {#if allProblems.length}
      <div class="border-t border-gray-200 px-4 py-3 sm:px-6">
        <ProblemList problems={allProblems} sheetTitle={titleOf} onpick={pickProblem} />
      </div>
    {/if}
  {/if}
{/snippet}

<!-- Library prep is bench work at a desktop: plate maps and a wide sample sheet don't fit a
     phone, so a small screen gets a pointer elsewhere instead of a broken layout. -->
<div class="md:hidden">
  <Card>
    <div class="flex flex-col items-center gap-3 py-6 text-center">
      <h1 class="text-lg font-semibold text-gray-900">Library prep needs a bigger screen</h1>
      <p class="max-w-xs text-sm text-gray-500">Plate maps and the sample sheet don't fit on a phone. Open this page on a computer.</p>
      <Button href="/" variant="outline">Go to Home</Button>
    </div>
  </Card>
</div>

<div class="hidden md:block">
<PageHeading title="Library prep" subtitle="Process, track, and ingest new samples into Qiita-MIINT from the browser." badge="Mockup">
  {#if currentId && !submitted}
    <p class="mt-2 text-xs text-gray-500">Editing a saved prep · <TextLink onclick={() => askDiscard(drafts.find((d) => d.id === currentId) ?? { id: currentId!, protocol: protocol ?? '', label: draftLabel, step, updatedAt: Date.now() })}>discard</TextLink></p>
  {/if}
</PageHeading>

<!-- Steps (Tailwind UI: navigation / progress bars / panels) -->
<nav aria-label="Progress" class="mb-6 transition-opacity {view === 'sheet' ? 'opacity-60 hover:opacity-100' : ''}">
  <ol role="list" class="divide-y divide-gray-300 rounded-md border border-gray-300 bg-white md:flex md:divide-y-0">
    {#each steps as label, i (label)}
      <li class="relative md:flex md:flex-1">
        <button
          type="button"
          disabled={i > reached}
          aria-current={i === step ? 'step' : undefined}
          class="group flex w-full items-center px-4 py-3 text-sm font-medium disabled:cursor-not-allowed"
          onclick={() => go(i)}
        >
          {#if i < step}
            <span class="flex size-8 shrink-0 items-center justify-center rounded-full bg-teal-600 group-hover:bg-teal-800">
              <Icon name="check" class="size-5 text-white" />
            </span>
            <span class="ml-3 whitespace-nowrap text-gray-900">{label}</span>
          {:else if i === step}
            <span class="flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-teal-600 text-teal-600">{i + 1}</span>
            <span class="ml-3 whitespace-nowrap text-teal-700">{label}</span>
          {:else}
            <span class="flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-gray-300 text-gray-500">{i + 1}</span>
            <span class="ml-3 whitespace-nowrap text-gray-500">{label}</span>
          {/if}
        </button>
        {#if i < steps.length - 1}
          <div aria-hidden="true" class="absolute top-0 right-0 hidden h-full w-4 md:block">
            <svg viewBox="0 0 22 80" fill="none" preserveAspectRatio="none" class="size-full text-gray-300"><path d="M0 -2L20 40L0 82" stroke="currentcolor" vector-effect="non-scaling-stroke" stroke-linejoin="round" /></svg>
          </div>
        {/if}
      </li>
    {/each}
  </ol>
</nav>

<Card bodyClass="">
  <!-- The card's header: where you are, and a switch between the steps and the sheet
       they build. The sheet is a second view of the same prep, not a step. -->
  <div class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3 sm:px-6">
    <p class="text-sm text-gray-500">
      {#if view === 'sheet'}
        Sample sheet <span class="text-gray-400">·</span> <span class="font-medium text-gray-900">{steps[step]}</span>
      {:else}
        Step {step + 1} of {steps.length} <span class="text-gray-400">·</span> <span class="font-medium text-gray-900">{steps[step]}</span>
      {/if}
    </p>
    <SegmentedControl
      label="View"
      bind:value={view}
      options={[
        { value: 'steps', label: 'Steps' },
        { value: 'sheet', label: 'Sample sheet', count: editorRows.length ? allProblems.length : 0, title: editorRows.length && allProblems.length ? 'Things to fix' : undefined }
      ]}
    />
  </div>
  <div class:hidden={view !== 'sheet'}>{@render sheetPanel()}</div>
  <div class={view === 'sheet' ? '' : 'px-4 py-5 sm:p-6'}>
  {#if view === 'sheet'}
    <!-- the sheet panel above -->
  {:else if step === 0}
    <!-- Tailwind UI: forms / select menus / simple native, side by side -->
    {#if protocolsErr}<Alert tone="warn" class="mb-4">Could not load the prep protocol catalog ({protocolsErr}); showing only the flows built into this page.</Alert>{/if}
    <div class="grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <label for="protocol" class="block text-sm/6 font-semibold text-gray-900">Prep protocol</label>
        <Select id="protocol" class="mt-2 w-full" bind:value={protocol} onchange={pickProtocol}>
            <option value={null} disabled>Choose a prep protocol…</option>
            {#each protocols as p (p)}
              <option value={p} disabled={!isEnabledProtocol(p)}>
                {pretty(p)}{isEnabledProtocol(p) ? '' : ' — not in this flow yet'}
              </option>
            {/each}
          </Select>
      </div>
      {#if protocol}
        <div>
          <label for="primers" class="block text-sm/6 font-semibold text-gray-900">Primers</label>
          <Select id="primers" class="mt-2 w-full" bind:value={target} onchange={pickTarget}>
              <option value={null} disabled>Choose primers…</option>
              {#each targets as t (t.id)}
                <option value={t.id} disabled={!t.enabled}>{t.label}{t.enabled ? '' : ' — not yet'}</option>
              {/each}
            </Select>
        </div>
      {/if}
    </div>

  {:else if protocol === LONGREAD_PROTOCOL}
    <!-- Long-read (PacBio) flow body. Each flow owns its step bodies; a third
         modality adds its own branch here and its entry in FLOWS above. -->
    {#if step === 1}
      <h2 class="text-sm/6 font-semibold text-gray-900">The pool</h2>
      <p class="mt-1 text-sm text-gray-500">One PacBio barcode per sample.</p>
      {#if !lrScanned}
        <div class="mt-4 rounded-lg border-2 border-dashed border-gray-300 p-8 text-center">
          <p class="text-sm font-semibold text-gray-900">Drop the barcode map, or</p>
          <p class="mt-1 text-xs text-gray-500">
            <TextLink onclick={() => (lrPrep.pool = lr.DEMO_POOL.map((s) => ({ ...s })))}>use the demo pool</TextLink>
          </p>
        </div>
      {:else}
        <ul role="list" class="mt-4 divide-y divide-gray-100 rounded-md border border-gray-200 text-sm">
          {#each lrPrep.pool as s, i (i)}
            <li class="flex flex-wrap items-center gap-3 px-4 py-2">
              <span class="size-2.5 rounded-full" style="background:{lrColorOf(s.study ?? lr.OTHER)}"></span>
              <span class="font-medium text-gray-900">{s.sample_name}</span>
              <span class="font-mono text-xs text-gray-500">{s.barcode_id}</span>
              <span class="font-mono text-xs text-gray-400">tube {s.tube}</span>
              {#if s.sample_type === 'control'}<span class="rounded bg-gray-100 px-1.5 text-xs text-gray-600">blank</span>{/if}
              <span class="ml-auto text-xs text-gray-500">{lrTitleOf(s.study ?? lr.OTHER)}</span>
            </li>
          {/each}
        </ul>
        <p class="mt-3 text-sm text-gray-600">{lrPrep.pool.length} samples · {new Set(lrPrep.pool.map((s) => s.study)).size} studies.</p>
      {/if}
    {:else if step === 2}
      <h2 class="text-sm/6 font-semibold text-gray-900">Barcodes</h2>
      <p class="mt-1 text-sm text-gray-500">Each barcode must match exactly one sample.</p>
      <ul role="list" class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {#each lrPrep.pool as s, i (i)}
          <li class="flex items-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-sm">
            <span class="font-mono text-xs text-gray-900">{s.barcode_id}</span>
            <span class="ml-auto truncate text-xs text-gray-500">{s.sample_name}</span>
          </li>
        {/each}
      </ul>
      {#if lrProblems.length}
        <ul class="mt-4 space-y-1 text-sm text-red-700">{#each lrProblems as t, i (i)}<li>{t}</li>{/each}</ul>
      {:else}
        <p class="mt-4 text-sm text-gray-600">{lrPrep.pool.length} barcodes, each demultiplexing one sample.</p>
      {/if}
    {:else if step === 3}
      <h2 class="text-sm/6 font-semibold text-gray-900">Protocol & run details</h2>
      <p class="mt-1 text-sm text-gray-500">Primers, UMI pattern and target region.</p>
      <div class="mt-4 grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
        {@render lrField('Forward primer', lrPrep.details.fwd_primer, (v) => (lrPrep.details.fwd_primer = v), true)}
        {@render lrField('Reverse primer', lrPrep.details.rev_primer, (v) => (lrPrep.details.rev_primer = v), true)}
        {@render lrField("5' construct primer", lrPrep.details.five_prime_primer, (v) => (lrPrep.details.five_prime_primer = v), true)}
        {@render lrField("3' construct primer", lrPrep.details.three_prime_primer, (v) => (lrPrep.details.three_prime_primer = v), true)}
        {@render lrField('UMI pattern', lrPrep.details.umi_pattern, (v) => (lrPrep.details.umi_pattern = v), true)}
        {@render lrField('Target subfragment', lrPrep.details.target_subfragment, (v) => (lrPrep.details.target_subfragment = v))}
      </div>
      <h3 class="mt-8 text-sm font-semibold text-gray-900">PacBio run</h3>
      <div class="mt-2 grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
        {@render lrField('Instrument', lrPrep.run.instrument_model, (v) => (lrPrep.run.instrument_model = v))}
        {@render lrField('SMRT cell well', lrPrep.run.smrt_cell_well, (v) => (lrPrep.run.smrt_cell_well = v), true)}
        {@render lrField('Movie context', lrPrep.run.movie_context, (v) => (lrPrep.run.movie_context = v), true)}
        <label class="block">
          <span class="block text-sm/6 font-medium text-gray-900">Run date</span>
          <TextInput type="date" bind:value={lrPrep.run.run_date} />
        </label>
      </div>
    {:else if step === 4}
      <h2 class="text-sm/6 font-semibold text-gray-900">Pre-flight</h2>
      <details class="mt-4" open>
        <summary class="cursor-pointer text-xs text-teal-700">The builder calls the server would make</summary>
        <pre class="mt-2 max-h-80 overflow-auto rounded bg-gray-50 p-3 text-[11px] leading-4">{lrPreview}</pre>
      </details>
      {#if lrBuilt}
        <Alert tone="success" title="Pre-flight ready" class="mt-4">
          <p><span class="font-mono text-xs">{lrPreflightName}</span> · {lrPrep.pool.length} samples</p>
        </Alert>
      {/if}
    {:else if step === 5}
      <h2 class="text-sm/6 font-semibold text-gray-900">Sequence</h2>
      <div class="mt-4">
        {#if !lrStarted}
          <Button variant="primary" size="md" onclick={() => (lrStarted = true)}>Start PacBio ingest</Button>
        {:else}
          <ol class="space-y-2 text-sm">
            <li class="flex items-center gap-2"><span class="size-2 rounded-full bg-blue-500"></span>pacbio-ingest — queued with {lrPreflightName}: {lrPrep.pool.length} per-barcode BAMs fan out to bam-to-parquet</li>
            <li class="flex items-center gap-2"><span class="size-2 rounded-full bg-gray-300"></span>rrna-operon — UMI detection, dechimera, clustering (processing, not yet wired into Qiita)</li>
          </ol>
        {/if}
      </div>
    {/if}
  {:else if step === 1}
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-sm/6 font-semibold text-gray-900">Lay out the plates</h2>
        <p class="mt-1 text-sm text-gray-500">Drop each rack's scan on its quadrant. Fix anything flagged below.</p>
      </div>
      <Checkbox label="Edit blanks" bind:checked={editBlanks} />
    </div>
    {#if editBlanks}<p class="mt-2 text-xs text-teal-700">Click a sample to make it a blank.</p>{/if}
    {#if blanksChanged}<p class="mt-2 text-xs text-amber-700">{blanksChanged} {blanksChanged === 1 ? 'blank' : 'blanks'} changed from the scan · <button type="button" class="font-medium underline hover:text-amber-900" onclick={() => (prep.blankEdits = {})}>reset</button></p>{/if}

    <!-- The four 96-well racks laid out as the 384-well plate itself: 1-2 top, 3-4
         bottom. Two plates fill the width; each PlateMap scales to its column. -->
    <div class="mt-4 grid grid-cols-2 gap-x-6 gap-y-5">
      {#each [0, 1, 2, 3] as i (i)}
        {#if prep.rackAt[i] === null}
          <div
            role="region"
            aria-label="Drop rack for plate {i + 1}"
            class="flex min-h-60 w-full flex-col items-center justify-center rounded-md border-2 border-dashed p-3 text-center transition {dragQuad === i ? 'border-teal-500 bg-teal-50' : 'border-gray-300'}"
            ondragover={(e) => (e.preventDefault(), (dragQuad = i))}
            ondragleave={() => (dragQuad = null)}
            ondrop={(e) => (e.preventDefault(), (dragQuad = null), dropToQuadrant(i, e.dataTransfer?.files ?? null))}
          >
            <span class="text-sm font-semibold text-gray-900">Plate {i + 1}</span>
            <p class="mt-1 text-xs text-gray-500">drop its rack scan</p>
            <p class="mt-2 text-xs text-gray-500">
              <label class="cursor-pointer font-medium text-teal-700 hover:text-teal-600">choose<input type="file" accept=".csv,.tsv,.txt" aria-label="Rack scan for plate {i + 1}" class="hidden" onchange={(e) => dropToQuadrant(i, e.currentTarget.files)} /></label>
              · <TextLink onclick={() => demoToQuadrant(i)}>demo</TextLink>
            </p>
            {#if dropErrors[i]}
              {@const err = dropErrors[i]}
              <div role="alert" class="mt-3 w-full max-w-xs text-left text-xs text-red-700">
                <p class="truncate font-medium">{err.fileName} refused</p>
                <ul class="mt-1 list-disc pl-4">
                  {#each err.problems.slice(0, 4) as p (p)}<li class="break-words">{p}</li>{/each}
                  {#if err.problems.length > 4}<li>{err.problems.length - 4} more</li>{/if}
                </ul>
              </div>
            {/if}
          </div>
        {:else}
          {@const r = prep.rackAt[i]!}
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center gap-2 text-xs">
              <span class="font-semibold whitespace-nowrap text-gray-900">Plate {i + 1}</span>
              <span class="min-w-0 flex-1 truncate font-mono text-gray-500">{prep.racks[r].rackId}</span>
              <span class="flex items-center gap-1 whitespace-nowrap text-gray-600">primer
                <Select size="xs" class="w-20" aria-label="Primer plate for plate {i + 1}" bind:value={prep.primerAt[i]}>{#each Array.from({ length: 10 }, (_, k) => String(k + 1)) as n (n)}<option>{n}</option>{/each}</Select>
              </span>
              <button type="button" aria-label="Clear plate {i + 1}" class="px-1 text-gray-400 hover:text-red-700" onclick={() => clearQuadrant(i)}>✕</button>
            </div>
            <div class="rounded-lg {editBlanks ? 'ring-2 ring-teal-500 ring-offset-2' : ''}">
              <PlateMap fill wells={wellsOf(r)} onpick={editBlanks ? (w) => toggleBlank(r, w) : undefined} />
            </div>
          </div>
        {/if}
      {/each}
    </div>

    {#if studyKeys.length}
      <ul class="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700" aria-label="Studies on the plates">
        {#each studyKeys as k (k)}
          <li class="flex items-center gap-1.5"><span class="size-2.5 rounded-full" style="background:{colorOf(k)}"></span>{nameOf(k)} <span class="font-semibold tabular-nums">{all.filter((x) => x.cell.state === 'sample' && x.cell.study === k).length}</span></li>
        {/each}
      </ul>
    {/if}

    {#if lookupError}
      <Alert tone="error" class="mt-4" title="Couldn't look up tubes" onretry={() => (lookupError = '')}>{lookupError}</Alert>
    {:else if checking}
      <p class="mt-4"><Spinner inline label="Looking up {inFlight.size} tubes" /> <span class="text-xs text-gray-500">Looking up {inFlight.size} tubes…</span></p>
    {/if}

    <!-- One list for everything flagged; entries drop off as they are settled, up to 10 a page. -->
    {#if attention.length && !checking && !lookupError}
      <div class="mt-5 rounded-md border border-red-200">
        <div class="flex items-center gap-2 border-b border-red-100 bg-red-50 px-3 py-2 text-sm">
          <span class="font-medium text-red-800">{attention.length} to settle</span>
        </div>
        <ul role="list" class="divide-y divide-gray-100 text-sm">
          {#each errView as a (a.kind + a.r + ('well' in a ? a.well : a.rackId))}{@render attnRow(a)}{/each}
        </ul>
        {#if errPages > 1}
          <Pager page={errPage} pages={errPages} summary="{errPage * ERR_PER_PAGE + 1}–{Math.min(attention.length, (errPage + 1) * ERR_PER_PAGE)} of {attention.length}" onpage={(p) => (errPage = p)} />
        {/if}
      </div>
    {/if}
    {#if chosen.length && !checking && !lookupError}
      <details class="mt-3 rounded-md border border-gray-200" aria-label="Study choices">
        <summary class="cursor-pointer bg-gray-50 px-3 py-2 text-sm text-gray-700">{chosen.length} study {chosen.length === 1 ? 'choice' : 'choices'} made · change</summary>
        <ul role="list" class="divide-y divide-gray-100 border-t border-gray-200 text-sm">
          {#each chosen as a (a.kind + a.r + ('well' in a ? a.well : a.rackId))}{@render attnRow(a)}{/each}
        </ul>
      </details>
    {/if}

    {@const structural = layoutProblems.filter((p) => !p.startsWith('Say which study'))}
    {#if refused.length}<p class="mt-3 text-sm text-red-700">{refused.length} rack scan{refused.length === 1 ? '' : 's'} refused — remove and rescan.</p>{/if}
    {#if structural.length}<p class="mt-3 text-sm text-red-700">{structural.join(' · ')}</p>{/if}
    {#if blanks.length < MIN_BLANKS}<p class="mt-3 text-sm text-amber-700">Only {blanks.length} blanks on this run; at least {MIN_BLANKS} recommended.</p>{/if}
    {#if prep.racks.length && !attention.length && layoutProblems.length === 0}<p class="mt-3 text-sm text-green-700">All {all.length} tubes placed across {placed.length} quadrant{placed.length === 1 ? '' : 's'}.</p>{/if}
  {:else if step === 2}
    <h2 class="text-sm/6 font-semibold text-gray-900">Processing details</h2>
    <p class="mt-1 text-sm text-gray-500">Use not_applicable where a field doesn't apply.</p>
    {#if prefilled && last}
      <p class="mt-2 text-xs text-teal-700">Filled from your last prep ({last.when}). Check them.</p>
    {/if}
    <div class="mt-4 overflow-x-auto">
      <table class="min-w-full text-sm">
        <thead>
          <tr class="text-left text-xs text-gray-500">
            <th class="w-40 py-2 pr-3 font-medium"></th>
            {#each placed as { r, position } (position)}<th class="px-2 py-2 font-medium whitespace-nowrap">Position {position} · {prep.racks[r].rackId}</th>{/each}
            <th class="w-28"></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          {#each PLATE_COLUMNS.filter(([k]) => k !== 'primer_plate') as [col, label] (col)}
            {@const firstFacts = placedFacts()[0]}
            <tr>
              <th scope="row" class="py-1.5 pr-3 text-left text-xs font-medium whitespace-nowrap text-gray-700">{label}</th>
              {#if isSplit(col)}
                {#each placed as { r, position } (position)}
                  {@const id = prep.racks[r].rackId}
                  <td class="px-2 py-1.5">
                    {#if prep.plateFacts[id]}
                      <TextInput size="xs" aria-label="{label} for {id}" invalid={!prep.plateFacts[id][col].trim()} bind:value={prep.plateFacts[id][col]} />
                    {/if}
                  </td>
                {/each}
                <td class="pl-1 text-right"><TextLink class="text-xs whitespace-nowrap" title="Use the first plate's value on every plate" onclick={() => sameForAll(col)}>same for all</TextLink></td>
              {:else}
                <td class="px-2 py-1.5" colspan={placed.length}>
                  {#if firstFacts}
                    <TextInput size="xs" aria-label="{label} for every plate" invalid={!firstFacts[col].trim()} value={firstFacts[col]} oninput={(e) => setAll(col, e.currentTarget.value)} />
                  {/if}
                </td>
                <td class="pl-1 text-right">
                  {#if placed.length > 1}<TextLink tone="muted" class="text-xs whitespace-nowrap" onclick={() => (splitRows = { ...splitRows, [col]: true })}>differs by plate</TextLink>{/if}
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <h3 class="mt-8 text-sm font-semibold text-gray-900">Studies</h3>
    <div class="mt-2 grid grid-cols-1 gap-4 lg:grid-cols-2">
      {#each studyKeys as k (k)}
        <div class="rounded-lg border border-gray-200 p-3">
          <p class="mb-2 text-sm font-medium text-gray-900"><span class="mr-2 inline-block size-3 rounded-full align-middle" style="background:{colorOf(k)}"></span>{titleOf(k)}{#if studyInfo.get(k)}<span class="ml-2 font-mono text-xs font-normal text-gray-500">{studyInfo.get(k)?.handle}</span>{/if}</p>
          {#if prep.studyFacts[k]}
            <div class="grid grid-cols-2 gap-2">
              {#each STUDY_COLUMNS as [col, label] (col)}
                <label class="text-xs text-gray-600">{label}
                  <TextInput size="xs" class="mt-0.5" invalid={!prep.studyFacts[k][col].trim()} bind:value={prep.studyFacts[k][col]} />
                </label>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </div>

    <h3 class="mt-8 text-sm font-semibold text-gray-900">Run</h3>
    <div class="mt-2 grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-4">
      <div>
        <label for="run-date" class="block text-sm/6 font-medium text-gray-900">Run date</label>
        <TextInput id="run-date" type="date" class="mt-2" bind:value={prep.run.run_date} />
      </div>
      <div>
        <label for="instrument" class="block text-sm/6 font-medium text-gray-900">Instrument</label>
        <Select id="instrument" class="mt-2 w-full" bind:value={prep.run.instrument_model}>
            <option value="" disabled>Choose…</option>
            {#each instruments as m (m)}<option value={m}>{m}</option>{/each}
          </Select>
      </div>
      <div>
        <label for="runid" class="block text-sm/6 font-medium text-gray-900">Run ID</label>
        <TextInput id="runid" class="mt-2" bind:value={prep.run.runid} />
      </div>
      <div>
        <label for="run-prefix" class="block text-sm/6 font-medium text-gray-900">Run prefix</label>
        <TextInput id="run-prefix" class="mt-2" bind:value={prep.run.run_prefix} />
      </div>
    </div>

    {#if errors.length || studyErrors.length || warnings.length}
      <ul class="mt-4 space-y-1 text-sm">
        {#each [...errors, ...studyErrors] as t, i (i)}<li class="text-red-700">{t}</li>{/each}
        {#each warnings as t, i (i)}<li class="text-amber-700">{t}</li>{/each}
      </ul>
    {/if}
  {:else if step === 3}
    <!-- The pre-flight is built from the sheets as soon as the step opens (and again
         after any edit), so the step is a review: the result, what went in, the plate. -->
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-sm/6 font-semibold text-gray-900">Pre-flight</h2>
        <p class="text-sm text-gray-500">Built in this browser from the sample sheets, with kl-run-preflight.</p>
      </div>
      {#if built && pf}
        <Button variant="primary" onclick={() => pf && downloadBytes(preflightName, pf.blob)}>Download pre-flight</Button>
      {/if}
    </div>

    <div class="mt-4">
      {#if barcodeIssues.length}
        <Alert tone="error" title="Fix the barcodes before the pre-flight can be built">
          <ul class="list-disc pl-4">{#each barcodeIssues as t, i (i)}<li>{t}</li>{/each}</ul>
        </Alert>
      {:else if buildError}
        <Alert tone="error" title="kl-run-preflight refused the sheets">
          <p class="font-mono text-xs">{buildError}</p>
          {#snippet actions()}<Button size="xs" onclick={() => openSheet(sheets[0]?.key ?? '')}>Open the sheet</Button>{/snippet}
        </Alert>
      {:else if built && pf}
        <DescList layout="grid">
          <DescItem label="File" mono>{preflightName}</DescItem>
          <DescItem label="Sheet type">{pf.sheet_type}</DescItem>
          <DescItem label="Samples">{pf.samples.length}</DescItem>
          <DescItem label="Wells">{Object.keys(plate384).length}, each with its own Golay barcode</DescItem>
          <DescItem label="Projects">{pf.projects.map((p) => (p.export_entity_id ? `${p.name} (${p.export_entity_id})` : p.name)).join(', ')}</DescItem>
        </DescList>
        {#if pf.grain_problems?.length}
          <Alert tone="warn" title="Values that differ where they should agree" class="mt-3">
            {#each pf.grain_problems as [column, group, values] (column + group)}
              <p class="text-xs"><span class="font-mono">{column}</span>: {values.length} values in {group} ({values.join(', ')})</p>
            {/each}
          </Alert>
        {/if}
      {:else}
        <Spinner inline label={metameq.isReady ? 'Building the pre-flight…' : `Loading kl-run-preflight… ${metameq.loadProgress}%`} />
      {/if}
    </div>

    <h3 class="mt-8 text-sm font-semibold text-gray-900">Sheets</h3>
    <div class="mt-2 overflow-hidden rounded-md ring-1 ring-gray-200">
      <Grid columns={sheetSummaryColumns} rows={sheets} compact search={false} count={false} columnMenu={false} />
    </div>

    <h3 class="mt-8 text-sm font-semibold text-gray-900">Plate</h3>
    <div class="mt-2 flex flex-wrap items-start gap-6">
      <PlateMap format={384} wells={plate384} />
      <div class="max-w-48">{@render legend()}<p class="mt-3 text-xs text-gray-500">Hover a well for its sample, tube code and barcode.</p></div>
    </div>
  {:else if step === 4}
    <h2 class="text-sm/6 font-semibold text-gray-900">Sequence</h2>
    <p class="mt-1 text-sm text-gray-500">When the run has finished, pick its folder.</p>
    <fieldset class="mt-4 space-y-2">
      {#each RUN_FOLDERS as f (f.id)}
        <label class="flex items-center gap-3 rounded-md border border-gray-200 px-4 py-2 text-sm has-checked:border-teal-600 has-checked:bg-teal-50">
          <input type="radio" name="run" value={f.id} bind:group={runFolder} class="size-4 accent-teal-600" />
          <span class="font-mono text-xs text-gray-900">{f.id}</span>
          <span class="ml-auto text-xs text-gray-500">{f.instrument} · {f.cycles} · {f.when}</span>
        </label>
      {/each}
    </fieldset>
    {#if runFolder}
      <div class="mt-6">
        {#if !started}
          <Button variant="primary" size="md" onclick={() => (started = true)}>Start demux → amplicon</Button>
        {:else}
          <ol class="space-y-2 text-sm">
            <li class="flex items-center gap-2"><span class="size-2 rounded-full bg-blue-500"></span>golay-demux — queued with {preflightName}: {new Set(sheetWells.filter((w) => w.study !== OTHER).map((w) => w.well384)).size} Qiita-miint wells</li>
            <li class="flex items-center gap-2"><span class="size-2 rounded-full bg-gray-300"></span>amplicon — starts when demux completes (trim 150, deblur → ASVs → feature table)</li>
          </ol>
        {/if}
      </div>
    {/if}
  {/if}

  <div class="mt-8 flex items-center justify-between border-t border-gray-100 pt-4">
    <Button size="md" class="disabled:invisible" disabled={step === 0} onclick={() => go(step - 1)}>Back</Button>
    <div class="flex items-center gap-2">
      {#if flow.checkpoint.length > 0}
        <Button size="md" onclick={downloadCheckpoint} title="Download the pre-prep file(s) as they stand now — a backup, one per study">Download checkpoint</Button>
      {/if}
      {#if step < steps.length - 1}
        <Button variant="primary" size="md" disabled={!canLeave[step]} onclick={() => go(nextStep)}>Next: {steps[nextStep]}</Button>
      {/if}
    </div>
  </div>
  </div>
</Card>

<!-- Saved preps: a card of their own under the wizard, apart from the prep being built. -->
{#if step === 0 && (draftError || otherDrafts.length)}
  <section aria-labelledby="drafts-heading" class="mt-6">
    <Card bodyClass="">
    <div class="border-b border-gray-200 px-4 py-4 sm:px-6">
      <h2 id="drafts-heading" class="text-sm/6 font-semibold text-gray-900">In-progress preps</h2>
      <p class="mt-1 text-xs text-gray-500">Saved in this browser only and may be lost at any time.</p>
    </div>
    {#if draftError}<Alert tone="error" class="mx-4 mt-4 sm:mx-6">{draftError}</Alert>{/if}
    <ul role="list" class="divide-y divide-gray-100 text-sm">
      {#each otherDrafts as d (d.id)}
        <li class="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <span class="font-medium text-gray-900">{d.label}</span>
          <span class="text-xs text-gray-500">step {d.step + 1} · {relTime(d.updatedAt)}</span>
          <span class="ml-auto flex gap-2">
            <Button variant="primary" size="xs" onclick={() => resumeDraft(d.id)}>Resume</Button>
            <Button size="xs" onclick={() => askDiscard(d)}>Discard</Button>
          </span>
        </li>
      {/each}
    </ul>
    </Card>
  </section>
{/if}

<ConfirmDialog bind:open={discardOpen} title="Discard this prep?" confirmLabel="Discard" onconfirm={confirmDiscard}>
  {#if pendingDiscard}
    <p>Discard <span class="font-medium">{pendingDiscard.label}</span>? This removes the saved prep from this browser and can't be undone.</p>
  {/if}
</ConfirmDialog>
</div>
