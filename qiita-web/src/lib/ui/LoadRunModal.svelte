<script module lang="ts">
  import type { Ok, Schemas as S } from '$lib/api';
  /** Presubmits answered in this tab, by the dropped file and the studies written in.
   *  Presubmit makes a new biosample for an unnamed blank each time it runs, so a sheet
   *  dropped again reuses its answer instead of making them twice. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache, never state
  const presubmits = new Map<string, Ok<S['PreflightPresubmitResponse']>>();
</script>

<script lang="ts">
  // Load a sequenced run from its pre-flight or legacy pre-prep sheet: what
  // `submit-bcl-convert`, `submit-golay-demux` and `submit-pacbio-ingest` do, with
  // the sheet's type choosing which. Prepare presubmits the sheet (links its controls,
  // makes its extraction blanks' biosamples) and registration uses the file it returns;
  // past that, everything before Load only reads, so the plan is checked live against
  // the server as the form fills in. A load's state lives on the server, so
  // `?load=run&run=&pool=` follows it across a reload.
  import { onDestroy } from 'svelte';
  import { page } from '$app/state';
  import { goto, beforeNavigate } from '$app/navigation';
  import { auth } from '$lib/auth.svelte';
  import {
    api,
    type PrepProtocol,
    type Reference,
    type AllOrNothingFailure,
    type PoolCompletion,
    type Schemas,
    type StudySummary,
    type WorkTicketSummary as WorkTicket
  } from '$lib/api';
  import { pyworker, type PreflightRead } from '$lib/pyodide/pyodide.svelte';
  import {
    ASVS,
    barcodeProblems,
    failureText,
    base64,
    protocolOf,
    legacyStudyId,
    LEGACY_RANGE_END,
    LOAD_WORDS,
    loadTickets,
    LOADER,
    pairBams,
    platformOf,
    poolLabel,
    poolOutcomes,
    poolVerdict,
    presubmitFailure,
    presubmitItems,
    presubmitted,
    runFolderErrorText,
    sampleLabels,
    sharedTubes,
    sheetErrorText,
    type BamPairing,
    type ExistingPool,
    type Outcome,
    type PoolVerdict,
    unbase64
  } from '$lib/registerRun';
  import { STATE_TONE } from '$lib/tickets';
  import { loadFeatureTable, richness } from '$lib/featureTable';
  import Modal from './Modal.svelte';
  import LoginPrompt from './LoginPrompt.svelte';
  import Alert from './Alert.svelte';
  import Badge from './Badge.svelte';
  import DropZone from './DropZone.svelte';
  import Spinner from './Spinner.svelte';
  import Select from './Select.svelte';
  import Button from './Button.svelte';
  import TextInput from './TextInput.svelte';
  import TextLink from './TextLink.svelte';
  import Grid from './grid/Grid.svelte';
  import type { Col } from './grid/types';

  // Mounted while open, so each opening starts fresh.
  let { open = $bindable(false) }: { open?: boolean } = $props();

  // --- who is loading ---
  type Me = { principal_idx: number; system_role: string; scopes: string[] };
  let me = $state.raw<Me | null | 'unreachable'>(null);
  $effect(() => {
    if (!auth.isSet) return;
    api.whoami().then((r) => (me = r.ok ? (r.data as Me) : 'unreachable'));
  });
  // The form shows while who is loading is read, so the dialog opens at its size; only
  // Load waits for it. Role, scopes and profile are the server's to refuse, in its words.
  const gate = $derived(me === 'unreachable' ? 'Qiita can’t be reached. Try again in a minute.' : '');

  // --- the sheet ---
  let fileName = $state('');
  /** The dropped file's SHA-256, which keys `presubmits`. */
  let fileSha = '';
  /** The sheet as read (converted, before any study was written into it). */
  let base = $state.raw<PreflightRead | null>(null);
  /** The sheet registration uses: as read, then as presubmit returned it. */
  let read = $state.raw<PreflightRead | null>(null);
  let busy = $state('');
  let sheetErr = $state('');
  /** The sheet the last Load loaded: loading it again would only converge. */
  let loadedFrom = $state.raw<Uint8Array | null>(null);
  let err = $state('');

  const READING = 'Reading the sheet…';
  async function onfile(f: File) {
    base = read = null;
    sheetErr = err = '';
    studyFor = {};
    prep = idle;
    roster = idle;
    rosterFor = null;
    fileName = f.name;
    busy = READING;
    const data = new Uint8Array(await f.arrayBuffer());
    fileSha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
    try {
      base = read = await pyworker.preflight({ op: 'read', data, name: f.name });
      if (!runId) runId = read.run.external_run_id ?? '';
      model = read.kind === 'pacbio' ? read.run.instrument_type.replace(/^pacbio_/i, '') : '';
      if (read.projects.some((p) => !p.export_entity_id)) await suggestStudies();
    } catch (e) {
      const head = new TextDecoder().decode(data.subarray(0, 4096)).split('\n')[0];
      sheetErr = sheetErrorText(e instanceof Error ? e.message : String(e), head.includes('\t'));
    } finally {
      busy = '';
    }
    // A sheet that names every study (itself, or by a legacy id) is prepared at once; a
    // study picked by hand waits for Prepare, since preparing writes to Qiita.
    if (base && !unpicked.length) await prepare();
  }
  // A converted pre-flight is named for the file it came from.
  const poolFileName = $derived(base?.converted ? `${fileName.replace(/\.[^.]+$/, '')}.preflight.db` : fileName);
  const loader = $derived(read ? LOADER[read.kind] : null);
  const nameOf = $derived(
    sampleLabels((read?.samples ?? []).map((s) => ({ key: s.item_id, name: s.sample_name ?? s.item_id, tube: s.matrix_tube_id })))
  );
  const tubesTwice = $derived(read ? sharedTubes(read.samples) : []);
  // Amplicon: barcodes demultiplexing can't tell apart.
  const barcodes = $derived(read?.kind === 'amplicon' ? barcodeProblems(read.samples) : null);
  const badBarcodes = $derived(!!barcodes && (barcodes.shared.length > 0 || barcodes.bad.length > 0));

  // --- each project's study (a legacy sheet names none) ---
  type Readable = StudySummary & { study_idx: number };
  let studies = $state.raw<Readable[]>([]);
  /** Each project's study, by project_idx. */
  let studyFor = $state<Record<number, number | undefined>>({});

  async function suggestStudies() {
    if (!studies.length) {
      const r = await api.studies({ limit: 200 });
      studies = r.ok ? r.data.studies.filter((x): x is Readable => 'study_idx' in x) : [];
    }
    // A project's Qiita id names a listed study (only a listed one can be picked): by
    // its handle, which library prep writes, or by a legacy id, held as the study's idx
    // in the reserved range or else as `old_qiita_study_id` on its record.
    const open = (base?.projects ?? []).filter((p) => !p.export_entity_id && p.external_project_id);
    const named = (id: string) =>
      studies.find((s) => s.export_entity_id === id || (s.study_idx < LEGACY_RANGE_END && String(s.study_idx) === id))?.study_idx;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, built before it is read; never state
    const byRecord = new Map<string, number>();
    if (open.some((p) => named(p.external_project_id!) == null)) {
      const later = studies.filter((s) => s.study_idx >= LEGACY_RANGE_END);
      const records = await Promise.all(later.map((s) => api.studyRecord(s.study_idx)));
      records.forEach((r, k) => {
        const id = r.ok ? legacyStudyId({ study_idx: later[k].study_idx, extra_metadata: (r.data as { extra_metadata?: unknown }).extra_metadata }) : null;
        if (id) byRecord.set(id, later[k].study_idx);
      });
    }
    for (const p of open) studyFor[p.project_idx] = named(p.external_project_id!) ?? byRecord.get(p.external_project_id!);
  }

  // --- presubmit: the sheet, with its studies written in, as Qiita readies it ---
  type Named = { name: string; message: string };
  type Prep =
    | { state: 'idle' | 'busy' }
    | { state: 'ok'; created: string[]; named: number; warnings: Named[] }
    | { state: 'refused'; problems: Named[] }
    | { state: 'error'; message: string; retry: boolean };
  let prep = $state.raw<Prep>({ state: 'idle' });

  /** Write each picked study into the sheet (the browser's `convert-legacy`), presubmit
   *  it, and read the file it returns, which registration then uses. */
  async function prepare() {
    const b = base;
    if (!b || unpicked.length) return;
    const picks = b.projects.flatMap((p): [number, string][] => {
      const s = p.export_entity_id ? null : studies.find((x) => x.study_idx === studyFor[p.project_idx]);
      return s ? [[p.project_idx, s.export_entity_id]] : [];
    });
    prep = { state: 'busy' };
    err = '';
    try {
      const sent = picks.length
        ? await pyworker.preflight({ op: 'studies', data: b.blob, projects: picks, reason: 'the Qiita study picked to load the run' })
        : b;
      const key = `${fileSha} ${JSON.stringify(picks)}`;
      const res = presubmits.get(key) ?? (await api.presubmitPreflight(base64(sent.blob), b.converted));
      if (!res.ok) {
        prep =
          'refused' in res
            ? { state: 'refused', problems: presubmitItems(res.refused.problems, sent.inputs, sent.projects) }
            : { state: 'error', ...presubmitFailure(res) };
        return;
      }
      presubmits.set(key, res);
      const back = await pyworker.preflight({ op: 'read', data: unbase64(res.data.presubmitted_preflight), name: poolFileName });
      read = back;
      prep = { state: 'ok', ...presubmitted(sent.inputs, back.inputs), warnings: presubmitItems(res.data.warnings, sent.inputs, sent.projects) };
    } catch (e) {
      // Before presubmit answered, nothing was written; after, its answer is kept above.
      prep = { state: 'error', message: `The sheet can’t be prepared: ${e instanceof Error ? e.message : String(e)}`, retry: true };
    }
  }

  function download() {
    if (!read) return;
    const url = URL.createObjectURL(new Blob([read.blob as BlobPart], { type: 'application/vnd.sqlite3' }));
    Object.assign(document.createElement('a'), { href: url, download: poolFileName }).click();
    URL.revokeObjectURL(url);
  }

  // --- the run, protocol and processing ---
  let runId = $state('');
  let model = $state('');
  /** The non-retired prep protocols, or why they can't be read. */
  let protocols = $state.raw<PrepProtocol[] | string | undefined>(undefined);
  $effect(() => {
    if (!auth.isSet) return;
    api.prepProtocols().then((r) => (protocols = r.ok ? (r.data as PrepProtocol[]).filter((p) => !p.retired) : r.detail));
  });
  const protocol = $derived(read ? protocolOf(read.kind, read.sheet_type) : '');
  const protocolIdx = $derived(Array.isArray(protocols) ? protocols.find((p) => p.name === protocol)?.prep_protocol_idx : undefined);
  /** The ASV step's 16S reference: the newest active one by that name; null when none is loaded,
   *  and the load then goes without ASVs rather than waiting on them. */
  let asvRef = $state<number | null | undefined>(undefined);
  $effect(() => {
    if (read?.kind !== 'amplicon' || asvRef !== undefined) return;
    api.references().then((r) => {
      const hits = r.ok ? (r.data as Reference[]).filter((x) => x.name === ASVS.reference && x.status === 'active') : [];
      asvRef = hits.sort((a, b) => b.reference_idx - a.reference_idx)[0]?.reference_idx ?? null;
    });
  });
  const asvs = $derived(read?.kind === 'amplicon');

  type Part<T> = { state: 'idle' | 'busy' } | { state: 'ok'; value: T } | { state: 'error'; message: string };
  const idle = { state: 'idle' } as const;

  // The samples: each one's biosample and studies.
  let roster = $state.raw<Part<Schemas['RosterResolvedRow'][]> | { state: 'refused'; failure: AllOrNothingFailure }>(idle);
  let rosterFor: Uint8Array | null = null;
  $effect(() => {
    const r = read;
    if (prep.state !== 'ok' || !r || r.problem || !r.samples.length || rosterFor === r.blob) return;
    rosterFor = r.blob;
    roster = { state: 'busy' };
    api.resolveRoster(r.samples.map((s) => ({ item_id: s.item_id, ...s.refs! }))).then((res) => {
      if (rosterFor !== r.blob) return;
      if (res.ok) roster = { state: 'ok', value: res.data.rows };
      else if ('refused' in res) roster = { state: 'refused', failure: res.refused };
      else roster = { state: 'error', message: `The samples can’t be checked (${res.detail}). Try again, or ask a Qiita admin.` };
    });
  });
  /** Each project's samples, named by the study the sheet (as presubmit returned it) names. */
  const byStudy = $derived.by(() => {
    if (roster.state !== 'ok' || !read) return [];
    const r = read;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived
    const n = new Map<string, number>();
    for (const s of r.samples) {
      const p = r.projects.find((x) => x.project_idx === s.project_idx);
      const label = p?.export_entity_id ?? p?.name ?? '';
      n.set(label, (n.get(label) ?? 0) + 1);
    }
    return [...n].map(([label, k]) => ({ label, n: k }));
  });

  // The run: its folder on the ingest roots, and whether the registry holds it.
  type RunFound = {
    folder: string;
    instrument_run_id: string;
    instrument_model: string | null;
    pacbio: Schemas['PacbioRunIndex'] | null;
    run: number | null;
  };
  let run = $state.raw<Part<RunFound>>(idle);
  let runTimer: ReturnType<typeof setTimeout> | undefined;
  let replacer = $state<HTMLInputElement>();
  let runSeq = 0;
  $effect(() => {
    const id = runId.trim();
    const kind = read?.kind;
    clearTimeout(runTimer);
    if (!kind || !id) {
      run = idle;
      return;
    }
    run = { state: 'busy' };
    const seq = ++runSeq;
    runTimer = setTimeout(async () => {
      const found = await api.inspectRunFolder({ run_id: id, platform: platformOf(kind) });
      if (seq !== runSeq) return;
      if (!found.ok) {
        run = { state: 'error', message: runFolderErrorText(id, found) };
        return;
      }
      // Illumina names itself in RunInfo.xml; a PacBio run is named as given.
      const instrument_run_id = found.data.illumina?.instrument_run_id ?? id;
      const known = await api.lookupRuns([instrument_run_id]);
      if (seq !== runSeq) return;
      if (!known.ok) {
        run = { state: 'error', message: `Qiita’s run list can’t be read (${known.detail}). Try again.` };
        return;
      }
      run = {
        state: 'ok',
        value: {
          folder: found.data.path,
          instrument_run_id,
          instrument_model: found.data.illumina?.instrument_model ?? null,
          pacbio: found.data.pacbio ?? null,
          run: (known.data.resolved as Record<string, number>)[instrument_run_id] ?? null
        }
      };
    }, 500);
  });

  // The pool: new, this sheet's again, or a second pool of the same samples; and
  // for this sheet's, how far its reads got (the server's ingest rollup).
  type PoolPlan = { verdict: PoolVerdict; ingest: PoolCompletion | null };
  let pool = $state.raw<Part<PoolPlan>>(idle);
  let poolSeq = 0;
  let poolRefresh = $state(0);
  $effect(() => {
    void poolRefresh;
    const rs = roster;
    const rn = run;
    if (rs.state !== 'ok' || rn.state !== 'ok') {
      pool = idle;
      return;
    }
    const seq = ++poolSeq;
    pool = { state: 'busy' };
    (async (): Promise<PoolPlan> => {
      const items = new Map(rs.value.map((x) => [x.item_id, x.biosample_idx]));
      const runIdx = rn.value.run;
      if (runIdx == null) return { verdict: { kind: 'new' }, ingest: null };
      const ps = await api.runPools(runIdx);
      if (!ps.ok) throw new Error(ps.detail);
      const pools = await Promise.all(
        ps.data.sequenced_pool.map(async (p): Promise<ExistingPool> => {
          const l = await api.poolSamples(runIdx, p.sequenced_pool_idx);
          if (!l.ok) throw new Error(l.detail);
          return {
            sequenced_pool_idx: p.sequenced_pool_idx,
            filename: p.run_preflight_filename,
            created_at: p.created_at,
            items: new Map(l.data.samples.map((s) => [s.sequenced_pool_item_id, s.biosample_idx]))
          };
        })
      );
      const verdict = poolVerdict(items, poolFileName, pools);
      if (verdict.kind !== 'same') return { verdict, ingest: null };
      const c = await api.poolCompletion(runIdx, verdict.pool.sequenced_pool_idx);
      if (!c.ok) throw new Error(c.detail);
      return { verdict, ingest: c.data };
    })().then(
      (value) => seq === poolSeq && (pool = { state: 'ok', value }),
      (e) =>
        seq === poolSeq &&
        (pool = { state: 'error', message: `The run’s samples can’t be read (${e instanceof Error ? e.message : e}). Try again.` })
    );
  });

  // PacBio: each sample's BAM, as submit-pacbio-ingest pairs them.
  const bams = $derived<BamPairing | null>(
    read?.kind === 'pacbio' && run.state === 'ok' && run.value.pacbio ? pairBams(read.samples, run.value.pacbio) : null
  );
  /** The samples whose reads are loaded or loading. */
  const settled = (c: PoolCompletion) => c.ingest_completed + c.ingest_no_data + c.ingest_in_flight;
  /** The samples Load would load. A pool-scoped load is all or nothing: the server
   *  refuses (409) one over a pool already loaded or loading. */
  const toLoad = $derived.by(() => {
    const p = pool;
    if (!read || p.state !== 'ok') return 0;
    const c = p.value.ingest;
    if (!c) return read.samples.length;
    if (LOADER[read.kind].perSample) return Math.max(0, read.samples.length - settled(c));
    return settled(c) ? 0 : read.samples.length;
  });
  /** Of the sheet's samples, those an earlier, interrupted load didn't register. */
  const toRegister = $derived.by(() => {
    const p = pool;
    if (!read || p.state !== 'ok') return 0;
    const v = p.value.verdict;
    return v.kind === 'same' ? read.samples.filter((s) => !v.pool.items.has(s.item_id)).length : read.samples.length;
  });
  /** How far an earlier load of this sheet's pool got. */
  const earlier = $derived.by(() => {
    const c = pool.state === 'ok' ? pool.value.ingest : null;
    if (!c) return null;
    const done = c.ingest_completed + c.ingest_no_data;
    return { done, of: c.sample_count, running: c.ingest_in_flight, failed: c.ingest_failed + c.ingest_cancelled, all: c.ingest_complete && done >= (read?.samples.length ?? 0) };
  });
  const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  /** The projects still without a study. */
  const unpicked = $derived((base?.projects ?? []).filter((p) => !p.export_entity_id && studyFor[p.project_idx] == null));
  const blockers = $derived.by(() => {
    const out: string[] = [];
    if (!read) return out;
    if (unpicked.length) out.push('pick the study');
    else if (prep.state === 'refused' || prep.state === 'error') out.push('fix the samples');
    else if (prep.state !== 'ok') out.push('prepare the samples');
    if (!read.samples.length) out.push('the sheet has no samples');
    if (prep.state === 'ok' && (read.problem || roster.state === 'refused' || roster.state === 'error')) out.push('fix the samples');
    if (badBarcodes) out.push('fix the barcodes');
    if (!runId.trim()) out.push('enter the run ID');
    else if (run.state === 'error') out.push('fix the run ID');
    if (read.kind === 'pacbio' && !model.trim()) out.push('enter the instrument model');
    if (bams && (bams.missing.length || bams.ambiguous.length)) out.push('samples without a BAM');
    return out;
  });
  const checking = $derived(prep.state === 'busy' || roster.state === 'busy' || run.state === 'busy' || pool.state === 'busy' || !!busy);
  const ready = $derived(
    !!me &&
      me !== 'unreachable' &&
      !!read &&
      roster.state === 'ok' &&
      run.state === 'ok' &&
      pool.state === 'ok' &&
      toLoad > 0 &&
      !blockers.length &&
      protocolIdx != null &&
      !(asvs && asvRef === undefined) &&
      !(pool.state === 'ok' && pool.value.verdict.kind === 'overlap') &&
      !busy &&
      loadedFrom !== read.blob
  );

  // --- loading ---
  let progress = $state('');
  async function load() {
    if (!ready || !read || roster.state !== 'ok' || run.state !== 'ok' || pool.state !== 'ok' || protocolIdx == null) return;
    if (!me || me === 'unreachable') return;
    const r0 = read;
    const found = run.value;
    const plan = pool.value;
    const rows = roster.value;
    err = '';
    busy = 'Loading…';
    try {
      progress = 'registering the run';
      const madeRun = await api.createRun({
        instrument_run_id: found.instrument_run_id,
        platform: platformOf(r0.kind),
        ...((found.instrument_model ?? model.trim()) ? { instrument_model: found.instrument_model ?? model.trim() } : {})
      });
      if (!madeRun.ok) throw new Error(`The run can’t be registered: ${madeRun.detail}`);
      const runIdx = madeRun.data.sequencing_run_idx;
      // This sheet's pool, if an earlier load registered it; else a new one.
      let poolIdx: number;
      if (plan.verdict.kind === 'same') poolIdx = plan.verdict.pool.sequenced_pool_idx;
      else {
        progress = 'registering the pool';
        const madePool = await api.createPool(runIdx, { run_preflight_blob: base64(r0.blob), run_preflight_filename: poolFileName });
        if (!madePool.ok) throw new Error(`The pool can’t be registered: ${madePool.detail}`);
        poolIdx = madePool.data.sequenced_pool_idx;
      }
      // From here a reload follows this load.
      if (gone) return;
      await goto(follow(runIdx, poolIdx, rows[0].primary_study_idx), { replaceState: true, keepFocus: true, noScroll: true });
      // Create-missing, as the CLI does: a re-run converges on the samples made.
      const have = await api.poolSamples(runIdx, poolIdx);
      if (!have.ok) throw new Error(`The pool’s samples can’t be read: ${have.detail}`);
      const existing = new Map(have.data.samples.map((s) => [s.sequenced_pool_item_id, s]));
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, built before it is read; never state
      const prepOf = new Map<string, number>();
      let n = 0;
      for (const row of rows) {
        if (gone) return;
        n++;
        const was = existing.get(row.item_id);
        if (was) {
          if (was.biosample_idx !== row.biosample_idx)
            throw new Error(`Sample ${nameOf.get(row.item_id)} is already registered as a different biosample. Ask a Qiita admin.`);
          prepOf.set(row.item_id, was.prep_sample_idx);
          continue;
        }
        progress = `registering sample ${n} of ${rows.length}`;
        const s = await api.createSequencedSample(runIdx, poolIdx, {
          biosample_idx: row.biosample_idx,
          owner_idx: me.principal_idx,
          prep_protocol_idx: protocolIdx,
          sequenced_pool_item_id: row.item_id,
          primary_study_idx: row.primary_study_idx,
          secondary_study_idxs: row.secondary_study_idxs
        });
        if (!s.ok) throw new Error(`Sample ${nameOf.get(row.item_id)} can’t be registered: ${s.detail}`);
        prepOf.set(row.item_id, s.data.prep_sample_idx);
      }
      const all = r0.samples.map((s) => ({
        item_id: s.item_id,
        prep_sample_idx: prepOf.get(s.item_id)!,
        barcode: s.barcode,
        barcodes_are_rc: s.barcodes_are_rc
      }));
      // A pool-scoped load carries the whole roster. A per-sample one skips the samples
      // already loaded, as the CLI does: the server doesn't refuse a second load of a
      // sample (only one in flight), and its job would then fail.
      let pending = all;
      const { action_id, perSample } = LOADER[r0.kind];
      if (perSample && plan.ingest && plan.ingest.ingest_completed + plan.ingest.ingest_no_data) {
        progress = 'checking which samples are loaded';
        const last = await Promise.all(
          all.map((s) => api.tickets({ all: true, prep_sample_idx: s.prep_sample_idx, action_id, limit: 1 }))
        );
        pending = all.filter((_, k) => {
          const t = last[k];
          if (!t.ok) throw new Error(`The samples’ loads can’t be read: ${t.detail}`);
          return !['completed', 'no_data'].includes(t.data.tickets[0]?.state ?? '');
        });
      }
      const at = { run: runIdx, pool: poolIdx, folder: found.folder, bams: bams?.paths };
      const bodies = pending.length ? loadTickets(r0.kind, at, pending) : [];
      if (asvs && asvRef)
        for (const b of bodies)
          b.on_success = {
            action_id: ASVS.action_id,
            action_version: ASVS.action_version,
            action_context: { sortmerna_reference_idx: asvRef, trim: ASVS.trim }
          };
      for (const [k, body] of bodies.entries()) {
        progress = bodies.length > 1 ? `submitting ${k + 1} of ${bodies.length}` : 'submitting';
        const t = await api.submitWorkTicket(body);
        // A 409 is a load already in flight or done: converged, not failed.
        if (!t.ok && t.status !== 409) throw new Error(`The load can’t be started: ${t.detail}`);
      }
      loadedFrom = r0.blob;
      poolRefresh++;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      err = `${/[.!?]$/.test(m) ? m : `${m}.`} Samples registered so far are kept; Load again to continue.`;
    } finally {
      busy = '';
      progress = '';
    }
  }

  // Leaving mid-registration loses nothing (Load again converges), but say so.
  const stay = () => busy === 'Loading…' && !confirm('The load is still registering samples. Leave anyway? Load the sheet again later to finish.');
  beforeNavigate((nav) => {
    if (nav.type !== 'goto' && stay()) nav.cancel();
  });
  /** Closed or navigated away: a load in flight stops registering. */
  let gone = false;
  onDestroy(() => (gone = true));
  $effect(() => {
    if (busy !== 'Loading…') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  });

  // --- following a load: `?load=run&run=&pool=&study=` ---
  const follow = (run: number | null | undefined, pool: number, study?: number) =>
    `?load=run&run=${run ?? ''}&pool=${pool}${study ? `&study=${study}` : ''}`;
  const tracked = $derived.by(() => {
    const r = Number(page.url.searchParams.get('run'));
    const p = Number(page.url.searchParams.get('pool'));
    const st = Number(page.url.searchParams.get('study'));
    return r > 0 && p > 0 ? { run: r, pool: p, study: st > 0 ? st : null } : null;
  });
  type Track = { mismatch: true } | { error: string } | { c: PoolCompletion; tickets: WorkTicket[] };
  let track = $state.raw<Track | null>(null);
  let trackRun = $state.raw<string | null>(null);
  $effect(() => {
    const t = tracked;
    if (t && auth.isSet) api.sequencingRun(t.run).then((r) => (trackRun = r.ok ? r.data.instrument_run_id : null));
  });
  const live = (x: WorkTicket) => ['pending', 'queued', 'processing'].includes(x.state);
  $effect(() => {
    const t = tracked;
    void poolRefresh;
    if (!t || !auth.isSet) {
      track = null;
      return;
    }
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const c = await api.poolCompletion(t.run, t.pool);
      if (stop) return;
      // A hand-edited or stale link: the pool isn't the run's (422), or isn't at all.
      if (!c.ok && (c.status === 404 || c.status === 422)) return void (track = { mismatch: true });
      if (!c.ok) {
        track = { error: c.detail };
        timer = setTimeout(poll, 5000);
        return;
      }
      // While reads load, the rollup says it all. After, the pool's tickets say why a
      // load failed and how the ASVs that follow it are doing.
      const loading = c.data.ingest_in_flight > 0 || c.data.demux_state === 'in_flight';
      let tickets: WorkTicket[] = [];
      if (!loading) {
        const tk = await api.tickets({ all: true, sequenced_pool_idx: t.pool, limit: 50 });
        if (stop) return;
        // One per action: its completed ticket if any, else its running one, else its latest.
        const rank = (x: WorkTicket) => (x.state === 'completed' ? 2 : live(x) ? 1 : 0);
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, built before it is read; never state
        const best = new Map<string, WorkTicket>();
        for (const x of tk.ok ? tk.data.tickets : [])
          if (
            x.scope_target.kind === 'sequenced_pool' &&
            x.scope_target.sequencing_run_idx === t.run &&
            (!best.has(x.action_id) || rank(x) > rank(best.get(x.action_id)!))
          )
            best.set(x.action_id, x);
        tickets = [...best.values()];
      }
      track = { c: c.data, tickets };
      const following = tickets.some((x) => (x.action_id === ASVS.action_id && live(x)) || (x.state === 'completed' && x.on_success && !x.follow_on_work_ticket_idx && !x.follow_on_error));
      if (loading || following) timer = setTimeout(poll, 5000);
      else if (c.data.ingest_complete) outcomes(t, tickets);
    };
    poll();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  });
  /** The pool's load and its follow-on, from the tracked tickets. */
  const ingestTicket = $derived(track && 'c' in track ? track.tickets.find((x) => Object.values(LOADER).some((l) => l.action_id === x.action_id)) : undefined);
  const asvTicket = $derived(track && 'c' in track ? track.tickets.find((x) => x.action_id === ASVS.action_id) : undefined);

  // What each sample came to, once the load (and its ASVs) finished: the wet lab's
  // per-sample QC, sample by sample, worst first.
  let outcome = $state.raw<ReturnType<typeof poolOutcomes> | { error: string } | null>(null);
  async function outcomes(t: { run: number; pool: number; study: number | null }, tickets: WorkTicket[]) {
    const asv = tickets.find((x) => x.action_id === ASVS.action_id && x.state === 'completed');
    if (!asv || t.study == null) return;
    const study = t.study;
    const ps = await api.poolSamples(t.run, t.pool);
    if (!ps.ok) return void (outcome = { error: ps.detail });
    const samples = ps.data.samples;
    const [qb, ref, rec] = await Promise.all([
      api.lookupStudyBiosamples(study, 'idx', samples.map((x) => String(x.biosample_idx)), 'export_entity_id'),
      api.reference(Number(asv.action_context?.sortmerna_reference_idx)),
      api.studyRecord(study)
    ]);
    if (!qb.ok || !ref.ok || !rec.ok)
      return void (outcome = { error: !qb.ok ? qb.detail : !ref.ok ? ref.detail : !rec.ok ? rec.detail : '' });
    // The study's table: a sample it leaves out had no reads to denoise. (Asked by
    // biosample, the server refuses a sample with no processed reads outright.)
    const table = await loadFeatureTable({
      method: ASVS.action_id,
      parameters: { sortmerna_reference: { name: ref.data.name, version: ref.data.version }, trim: Number(asv.action_context?.trim) },
      study: { value: rec.data.export_entity_id }
    });
    if (!table.ok) return void (outcome = { error: table.detail });
    const ft = table.data;
    const reads = new Float64Array(ft.samples.length);
    for (let i = 0; i < ft.s.length; i++) reads[ft.s[i]] += ft.c[i];
    const rich = richness(ft);
    // Each sample's own reads: what demultiplexing landed for its prep sample (none: 404).
    const landed: number[] = [];
    // Without the sheet (after a reload), each sample is named as its study names it.
    const names: { name: string; tube: string | null }[] = [];
    try {
      for (let k = 0; k < samples.length; k += 12)
        await Promise.all(
          samples.slice(k, k + 12).map(async (x, j) => {
            const [r, b] = await Promise.all([
              api.sequenceRange(x.prep_sample_idx),
              nameOf.size ? null : api.studyBiosample(study, x.biosample_idx)
            ]);
            if (!r.ok && r.status !== 404) throw new Error(r.detail);
            landed[k + j] = r.ok ? r.data.sequence_idx_stop - r.data.sequence_idx_start + 1 : 0;
            const name = b?.ok ? (b.data.local_metadata as Record<string, { value?: unknown }> | undefined)?.sample_name?.value : null;
            names[k + j] = {
              name: typeof name === 'string' ? name : (b?.ok && b.data.matrix_tube_id) || x.sequenced_pool_item_id,
              tube: b?.ok ? (b.data.matrix_tube_id ?? null) : null
            };
          })
        );
    } catch (e) {
      return void (outcome = { error: e instanceof Error ? e.message : String(e) });
    }
    const labels = nameOf.size
      ? nameOf
      : sampleLabels(samples.map((x, k) => ({ key: x.sequenced_pool_item_id, ...names[k] })));
    // The table names a column's biosample by its accession, else its QB.
    const resolved = qb.data.resolved as Record<string, string>;
    outcome = poolOutcomes(
      samples.map((x, k) => ({
        label: labels.get(x.sequenced_pool_item_id) ?? x.sequenced_pool_item_id,
        biosample: x.biosample_accession ?? resolved[String(x.biosample_idx)],
        reads: landed[k]
      })),
      ft.samples.map((col, k) => ({ biosample: ft.biosampleOf[col], reads: reads[k], asvs: rich.get(col) ?? 0 }))
    );
  }
  const OUTCOME_COLS: Col<Outcome>[] = [
    { name: 'sample', label: 'Sample', mono: true },
    { name: 'outcome', label: 'Outcome', filter: 'select' },
    { name: 'reads', label: 'Reads', align: 'right', sortable: true },
    { name: 'inAsvs', label: 'Reads in ASVs', align: 'right', sortable: true },
    { name: 'asvs', label: 'ASVs', align: 'right', sortable: true }
  ];

  const PROBLEM_COLS: Col<{ name: string; message: string }>[] = [
    { name: 'name', label: 'Sample', mono: true },
    { name: 'message', label: 'Problem' }
  ];

  const STATE_WORDS: Record<string, string> = {
    pending: 'waiting',
    queued: 'queued',
    processing: 'running',
    completed: 'done',
    failed: 'failed',
    cancelled: 'cancelled',
    no_data: 'no reads found'
  };
</script>


{#snippet stateBadge(t: WorkTicket)}
  <Badge tone={STATE_TONE[t.state]}>{STATE_WORDS[t.state] ?? t.state}</Badge>
{/snippet}

{#snippet heading(title: string)}
  <h4 class="mb-2 text-sm font-semibold text-gray-900">{title}</h4>
{/snippet}

<Modal bind:open title="Load a run" beforeclose={() => !stay()}>
  {#if !auth.isSet}
    <LoginPrompt what="load runs" />
  {:else if gate}
    <Alert tone="warn">{gate}</Alert>
  {:else}
    <div class="space-y-6 text-sm">
      {#if tracked && track && 'mismatch' in track}
        <Alert tone="warn">
          This link doesn’t match a load: pool {tracked.pool} isn’t on run {tracked.run}.
          {#snippet actions()}<Button onclick={() => (open = false)}>Close</Button>{/snippet}
        </Alert>
      {:else if tracked}
        <section>
          <div class="mb-2 flex items-center justify-between gap-2">
            <h4 class="text-sm font-semibold text-gray-900">{trackRun ? `Loading ${trackRun}` : 'Loading'}</h4>
            <TextLink href="/sequencing/pool/{tracked.run}/{tracked.pool}" class="text-sm">Pool</TextLink>
          </div>
          {#if !track}
            <Spinner label="Reading the load’s progress…" />
          {:else if 'error' in track}
            <Alert tone="warn">The load’s progress can’t be read ({track.error}). Trying again…</Alert>
          {:else if 'c' in track}
            {@const c = track.c}
            {@const t = ingestTicket}
            {@const failed = c.ingest_failed + c.ingest_cancelled}
            <ul class="space-y-2">
              {#if c.ingest_not_submitted === c.sample_count && !t}
                <li class="text-amber-800">
                  Stopped before the reads were loaded. Drop the pre-flight from “Download prepared pre-flight” below and Load to finish.
                </li>
              {:else}
                <li class="flex flex-wrap items-center gap-2">
                  <span class="w-40 text-gray-600 sm:w-48">Reads loaded</span>
                  <!-- A server older than the per-sample load counts: the job's state stands in. -->
                  {#if c.ingest_completed == null}{#if t}<Badge tone={STATE_TONE[t.state]}>{t.state}</Badge>{/if}{:else}{c.ingest_completed + c.ingest_no_data} of {c.sample_count}{/if}
                  {#if c.ingest_in_flight}<Badge tone={STATE_TONE.processing}>running</Badge>
                  {:else if failed}<Badge tone={STATE_TONE.failed}>{failed} failed</Badge>
                  {:else if c.ingest_complete}<Badge tone={STATE_TONE.completed}>done</Badge>{/if}
                  {#if t?.state === 'processing' && t.current_step_name}<span class="text-xs text-gray-500">{t.current_step_name}</span>{/if}
                  {#if t}<TextLink href="/tickets/{t.work_ticket_idx}" class="text-xs">Job details</TextLink>{/if}
                  {#if t?.state === 'failed'}
                    <span class="basis-full text-xs text-red-700">{failureText(t.failure_reason)} Ask a Qiita admin, with the job details link.</span>
                  {/if}
                </li>
              {/if}
              {#if asvTicket}
                <li class="flex flex-wrap items-center gap-2">
                  <span class="w-40 text-gray-600 sm:w-48">ASVs</span>
                  {@render stateBadge(asvTicket)}
                  <TextLink href="/tickets/{asvTicket.work_ticket_idx}" class="text-xs">Job details</TextLink>
                  {#if asvTicket.state === 'failed'}
                    <span class="basis-full text-xs text-red-700">{failureText(asvTicket.failure_reason)} Ask a Qiita admin, with the job details link.</span>
                  {/if}
                </li>
              {:else if t?.on_success}
                <li class="flex flex-wrap items-center gap-2">
                  <span class="w-40 text-gray-600 sm:w-48">ASVs</span>
                  {#if t.follow_on_error}<span class="text-xs text-red-700">didn’t start: {t.follow_on_error}. Ask a Qiita admin.</span>
                  {:else if ['failed', 'cancelled', 'no_data'].includes(t.state)}<Badge tone="gray">not run</Badge>
                  {:else}<Badge tone="gray">after the reads load</Badge>{/if}
                </li>
              {/if}
            </ul>
            {#if outcome && 'error' in outcome}
              <Alert tone="warn" class="mt-3">Done, but the per-sample results can’t be read ({outcome.error}). See the study’s page.</Alert>
            {:else if outcome}
              <p class="mt-3">
                Done: {outcome.withAsvs} samples with ASVs{outcome.noAsvs ? `, ${outcome.noAsvs} with reads but no ASVs` : ''}{outcome.noReads
                  ? `, ${outcome.noReads} with no reads after demultiplexing`
                  : ''}.
              </p>
            {/if}
          {/if}
          {#if outcome && 'rows' in outcome}
            <div class="mt-3 -mx-4 border-y border-gray-200">
              <Grid columns={OUTCOME_COLS} rows={outcome.rows} pageSize={25} searchPlaceholder="Filter samples…" />
            </div>
            {#if outcome.rows.some((r) => r.outcome === 'ASVs' && r.asvs == null)}
              <p class="mt-2 text-xs text-gray-500">—: sequenced in another run too, so its ASVs can’t be told apart here.</p>
            {/if}
          {/if}
        </section>
      {/if}

      <section class="space-y-3">
        {@render heading('Sheet')}
        <!-- Once a file is picked, its name and Replace… stand where the drop zone was. -->
        {#if fileName}
          <!-- One line: the file, what it holds, and what can be done with it. -->
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span class="font-medium text-gray-900">{fileName}</span>
            {#if !read}
              {#if busy === READING}<span class="text-gray-500">Reading…</span>{/if}
            {:else}
            <span class="text-gray-500"
              >{read.samples.length} samples{read.projects.length ? ` · ${read.projects.map((p) => p.name).join(', ')}` : ''}</span
            >
            <span
              class="text-xs text-gray-400"
              title={base?.renamed && Object.keys(base.renamed).length
                ? `Read as ${base.layout}: ${Object.entries(base.renamed)
                    .map(([from, to]) => `${from} as ${to}`)
                    .join(', ')}`
                : undefined}>{read.layout ?? read.sheet_type ?? read.kind}{base?.renamed && Object.keys(base.renamed).length ? '*' : ''}</span
            >
            {/if}
            <TextLink class="text-sm" onclick={() => replacer?.click()}>Replace…</TextLink>
            {#if read}<TextLink class="text-sm" onclick={download}>Download</TextLink>{/if}
            <input
              bind:this={replacer}
              type="file"
              accept=".txt,.tsv,.csv,.db,.sqlite"
              class="hidden"
              onchange={(e) => {
                const el = e.currentTarget as HTMLInputElement;
                const f = el.files?.[0];
                el.value = '';
                if (f) onfile(f);
              }}
            />
          </div>
        {:else}
          <DropZone accept=".txt,.tsv,.csv,.db,.sqlite" {fileName} hint="Drop a pre-prep sheet, or a preflight file" {onfile} />
        {/if}
        {#if busy && busy !== READING && !progress}<Spinner label={busy} />{/if}
        {#if sheetErr}<Alert tone="error">{sheetErr}</Alert>{/if}
        {#if read}
          {#if typeof protocols === 'string'}<Alert tone="error">The prep protocols can’t be read: {protocols}</Alert>
          {:else if protocols && protocolIdx == null}<Alert tone="error">The {protocol} prep protocol isn’t set up (ask a Qiita admin).</Alert>{/if}
          {#if tubesTwice.length}
            <Alert tone="warn">
              {tubesTwice.length === 1 ? 'A tube is' : `${tubesTwice.length} tubes are`} on the sheet under two sample names:
              {tubesTwice
                .slice(0, 4)
                .map(([tube, ...names]) => `${tube} (${names.join(', ')})`)
                .join('; ')}{tubesTwice.length > 4 ? '…' : ''}. Check the TubeCode column; if it’s a typo, fix the sheet and drop it again.
            </Alert>
          {/if}
          {#if barcodes && badBarcodes}
            <Alert tone="error">
              Demultiplexing can’t tell these samples apart. Fix the barcodes and drop the sheet again:
              <ul class="mt-1 list-disc pl-5 text-xs">
                {#each barcodes.shared as [b, names] (b)}<li>{names.join(', ')} share barcode {b}</li>{/each}
                {#each barcodes.bad as [name, b] (name)}<li>{name}: {b ? `barcode ${b} isn’t A/C/G/T` : 'no barcode'}</li>{/each}
              </ul>
            </Alert>
          {/if}
        {/if}
      </section>

      {#if read}
        {#if base?.projects.some((p) => !p.export_entity_id)}
          <section class="space-y-2">
            {@render heading('Study')}
            {#each base.projects.filter((p) => !p.export_entity_id) as p (p.project_idx)}
              <div class="flex flex-wrap items-center gap-2">
                <span class="w-40 truncate text-gray-700" title={p.name}>{p.name}</span>
                <Select class="w-96 max-w-full" bind:value={studyFor[p.project_idx]} onchange={() => (prep = { state: 'idle' })} disabled={!!busy || prep.state === 'busy' || prep.state === 'ok'} aria-label="Study for {p.name}">
                  <option value={undefined}>Pick the study…</option>
                  {#each studies as s (s.study_idx)}<option value={s.study_idx}>{s.export_entity_id} · {s.title}</option>{/each}
                </Select>
              </div>
            {/each}
            {#if unpicked.length && !busy}
              <p class="text-xs text-gray-500">The sheet doesn’t name its Qiita study. Pick it.</p>
            {/if}
          </section>
        {/if}

        <section class="space-y-3">
          {@render heading('Run')}
          <div class="flex flex-wrap items-center gap-2">
            <TextInput mono class="w-96 max-w-full text-xs" placeholder="Run ID, e.g. 20260925_SL00377_0008_ASC2267726-SC3" aria-label="Run ID" bind:value={runId} invalid={run.state === 'error'} />
            {#if read.kind === 'pacbio'}<TextInput class="w-40 max-w-full" placeholder="Instrument model" aria-label="Instrument model" bind:value={model} />{/if}
            <!-- The lookup's answer beside the ID it answers; nothing while it looks. -->
            {#if run.state === 'ok'}
              <span class="text-sm text-gray-700">
                ✓ Found{run.value.instrument_model ? `: ${run.value.instrument_model}` : ''}{run.value.run == null ? '' : ' · already registered in Qiita'}
              </span>
            {/if}
          </div>
          {#if run.state === 'error'}<Alert tone="error">{run.message}</Alert>{/if}
        </section>

        <section class="space-y-2">
          {@render heading('Samples')}
          {#if unpicked.length}
            <p class="text-gray-500">Pick the study first.</p>
          {:else if prep.state === 'idle'}
            <div class="flex flex-wrap items-center gap-2">
              <Button onclick={prepare} disabled={!!busy}>Prepare samples</Button>
              <span class="text-xs text-gray-500">Links the controls and makes the blanks’ biosamples.</span>
            </div>
          {:else if prep.state === 'busy' || (prep.state === 'ok' && roster.state === 'busy')}<Spinner label="Checking the samples…" />
          {:else if prep.state === 'error'}
            {#if prep.retry}
              <Alert tone="error">{prep.message}
                {#snippet actions()}<Button size="xs" onclick={prepare}>Try again</Button>{/snippet}
              </Alert>
            {:else}<Alert tone="error">{prep.message}</Alert>{/if}
          {:else if prep.state === 'refused'}
            <Alert tone="error">{plural(prep.problems.length, 'problem')}; nothing was changed. Fix the sheet and drop it again.</Alert>
            <div class="-mx-4 border-y border-gray-200">
              <Grid columns={PROBLEM_COLS} rows={prep.problems} pageSize={25} compact search={prep.problems.length > 10} count={false} columnMenu={false} />
            </div>
          {:else if prep.state === 'ok'}
            {#if read.problem}
              <Alert tone="error">The samples can’t be checked: {read.problem}</Alert>
            {:else if roster.state === 'ok'}
              <p>
                ✓ {plural(roster.value.length, 'sample')} in {byStudy.map((s) => (byStudy.length > 1 ? `${s.label} (${s.n})` : s.label)).join(', ')}{prep.created.length
                  ? ` · biosamples made for ${prep.created.slice(0, 4).join(', ')}${prep.created.length > 4 ? ` and ${prep.created.length - 4} more` : ''}`
                  : ''}{prep.named ? ` · ${prep.named} found by name` : ''}
              </p>
            {:else if roster.state === 'refused'}
              {@const ps = roster.failure.problems}
              <Alert tone="error">
                {ps.length} of {read.samples.length} samples aren’t in Qiita. Ask the study’s owner to add them, or remove those rows from the sheet:
                <ul class="mt-1 list-disc pl-5 text-xs">
                  {#each ps.slice(0, 8) as x (x.item_id)}<li>{nameOf.get(x.item_id)}: {x.message}</li>{/each}
                  {#if ps.length > 8}<li>and {ps.length - 8} more</li>{/if}
                </ul>
              </Alert>
            {:else if roster.state === 'error'}<Alert tone="error">{roster.message}</Alert>{/if}
            {#if prep.warnings.length}
              <Alert tone="warn">
                <ul class="list-disc pl-5 text-xs">
                  {#each prep.warnings.slice(0, 8) as w, i (i)}<li>{w.name}: {w.message}</li>{/each}
                  {#if prep.warnings.length > 8}<li>and {prep.warnings.length - 8} more</li>{/if}
                </ul>
              </Alert>
            {/if}
          {/if}

          {#if pool.state === 'busy'}<Spinner label="Checking what the run already holds…" />
          {:else if pool.state === 'error'}<Alert tone="error">{pool.message}</Alert>
          {:else if pool.state === 'ok'}
            {@const v = pool.value.verdict}
            {@const runIdx = run.state === 'ok' ? run.value.run : null}
            {#if v.kind === 'overlap'}
              <Alert tone="error">
                This run already holds {v.pools.reduce((a, p) => a + p.biosamples, 0)} of these samples, loaded from
                {#each v.pools as p, i (p.pool.sequenced_pool_idx)}{i ? ', ' : ''}<TextLink href="/sequencing/pool/{runIdx ?? ''}/{p.pool.sequenced_pool_idx}"
                    >{poolLabel(p.pool)}</TextLink
                  >{/each}. To load this sheet instead, ask a Qiita admin to remove {v.pools.length === 1 ? 'that load' : 'those loads'} first.
              </Alert>
            {:else if v.kind === 'same'}
              {@const href = follow(runIdx, v.pool.sequenced_pool_idx, roster.state === 'ok' ? roster.value[0].primary_study_idx : undefined)}
              {@const e = earlier}
              {#if e?.all}
                <Alert tone="success">Already loaded from {poolLabel(v.pool)}. <TextLink {href}>Results</TextLink></Alert>
              {:else if e?.running}
                <Alert tone="info">Loading now: {e.done} of {e.of} done. <TextLink {href}>Follow it</TextLink></Alert>
              {:else if e?.failed}
                <Alert tone="warn">The last load failed for {e.failed} of {e.of} samples. Load tries again. <TextLink {href}>Why</TextLink></Alert>
              {:else if e?.done}
                <p class="text-gray-700">{e.done} of {e.of} already loaded; Load loads the rest.</p>
              {:else if v.pool.items.size < read.samples.length}
                <Alert tone="info">An earlier load stopped after {plural(v.pool.items.size, 'sample')}. Load finishes it.</Alert>
              {/if}
            {/if}
            {#if toLoad && v.kind !== 'overlap' && loader}
              <p class="text-gray-700">
                Load will {toRegister ? `register ${plural(toRegister, 'sample')}, then ` : ''}{LOAD_WORDS[read.kind]}{asvs ? (asvRef ? ', then denoise them into ASVs' : ` (no ${ASVS.reference} reference loaded, so no ASVs)`) : ''}.
              </p>
            {/if}
            {#if bams && (bams.missing.length || bams.ambiguous.length)}
              <Alert tone="error">
                {bams.missing.length ? `No BAM in the run folder for ${bams.missing.slice(0, 4).join(', ')}${bams.missing.length > 4 ? '…' : ''}. ` : ''}{bams.ambiguous.length
                  ? `Barcode shared, so the reads can’t be told apart: ${bams.ambiguous.slice(0, 4).join(', ')}.`
                  : ''}
              </Alert>
            {/if}
          {/if}

          {#if busy && progress}<Spinner label={progress} />{/if}
          {#if err}<Alert tone="error">{err}</Alert>{/if}
          {#if !ready && !checking && blockers.length && !earlier?.all}
            <p class="text-xs text-gray-500">To load: {blockers.join(', ')}.</p>
          {/if}
        </section>
      {/if}
    </div>
  {/if}
  {#snippet footer()}
    <Button onclick={() => stay() || (open = false)}>Close</Button>
    {#if read}
      <Button variant="primary" disabled={!ready} onclick={load}>
        {loadedFrom === read.blob ? 'Loaded' : earlier?.all ? 'Already loaded' : toLoad && pool.state === 'ok' && pool.value.verdict.kind !== 'overlap' ? `Load ${plural(toRegister || toLoad, 'sample')}` : 'Load'}
      </Button>
    {/if}
  {/snippet}
</Modal>
