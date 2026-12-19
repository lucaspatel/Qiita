<script module lang="ts">
  import type { Ok, Schemas as S } from '$lib/api';
  /** Presubmits answered in this tab, by the dropped file and the studies written in.
   *  Presubmit makes a new biosample for an unnamed blank each time it runs, so a sheet
   *  dropped again reuses its answer instead of making them twice. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache, never state
  const presubmits = new Map<string, Ok<S['PreflightPresubmitResponse']>>();
</script>

<script lang="ts">
  // Load a sequenced run from its pre-flight or legacy pre-prep sheet, shown as one
  // checklist with the next step named: what `submit-bcl-convert`, `submit-golay-demux` and `submit-pacbio-ingest` do, with
  // the sheet's type choosing which. Prepare presubmits the sheet (links its controls,
  // makes its extraction blanks' biosamples) and registration uses the file it returns;
  // past that, everything before Load only reads, so the plan is checked live against
  // the server as the form fills in. A load's state lives on the server, so
  // `?load=run&run=&pool=` follows it across a reload.
  import { onDestroy, type Snippet } from 'svelte';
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
    firstSentence,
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
  import { loadFeatureTable, richness } from '$lib/featureTable';
  import Modal from './Modal.svelte';
  import LoginPrompt from './LoginPrompt.svelte';
  import Alert from './Alert.svelte';
  import DropZone from './DropZone.svelte';
  import Spinner from './Spinner.svelte';
  import Icon from './Icon.svelte';
  import Select from './Select.svelte';
  import Button from './Button.svelte';
  import TextInput from './TextInput.svelte';
  import TextLink from './TextLink.svelte';
  import Grid from './grid/Grid.svelte';
  import type { Col } from './grid/types';
  import { studyIndex } from '$lib/search';

  // Mounted while open, so each opening starts fresh.
  let { open = $bindable(false) }: { open?: boolean } = $props();

  // --- who is loading ---
  type Me = { principal_idx: number; system_role: string; scopes: string[] };
  let me = $state.raw<Me | null | 'unreachable'>(null);
  // Only Load waits for it. Role, scopes and profile are the server's to refuse, in its words.
  function retry() {
    retries++;
    checkMe();
  }
  function checkMe() {
    me = null;
    api.whoami().then((r) => (me = r.ok ? (r.data as Me) : 'unreachable'));
  }
  $effect(() => {
    if (auth.isSet) checkMe();
  });

  // --- the sheet ---
  let fileName = $state('');
  /** The dropped file's SHA-256, which keys `presubmits`. */
  let fileSha = '';
  /** The sheet as read (converted, before any study was written into it). */
  let base = $state.raw<PreflightRead | null>(null);
  /** The sheet registration uses: as read, then as presubmit returned it. */
  let read = $state.raw<PreflightRead | null>(null);
  let reading = $state(false);
  /** This tab's Load is registering and starting the load. */
  let loading = $state(false);
  let sheetErr = $state('');
  /** The sheet the last Load loaded: loading it again would only converge. */
  let loadedFrom = $state.raw<Uint8Array | null>(null);
  /** Why the last Load stopped; `lost`: its answer never came, so it may have started. */
  let err = $state.raw<{ message: string; lost: boolean } | null>(null);

  async function onfile(f: File) {
    base = read = null;
    sheetErr = '';
    err = null;
    studyFor = {};
    found = {};
    prep = idle;
    roster = idle;
    rosterFor = null;
    fileName = f.name;
    reading = true;
    const data = new Uint8Array(await f.arrayBuffer());
    fileSha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
    try {
      base = read = await pyworker.preflight({ op: 'read', data, name: f.name });
      if (!runId) runId = read.run.external_run_id ?? '';
      model = read.kind === 'pacbio' ? read.run.instrument_type.replace(/^pacbio_/i, '') : '';
      if (read.projects.some((p) => !p.export_entity_id)) await suggestStudies();
    } catch (e) {
      const head = new TextDecoder().decode(data.subarray(0, 4096)).split('\n')[0];
      const m = e instanceof Error ? e.message : String(e);
      // A prep sheet's project and its Qiita id are one cell, project_name.
      sheetErr =
        /QiitaID cell is empty/.test(m) && head.split('\t').includes('project_name')
          ? 'A row has no project_name. Fill it in and drop the sheet again.'
          : sheetErrorText(m, head.includes('\t'));
    } finally {
      reading = false;
    }
    // A sheet that names every study (itself, or by a legacy id) is prepared at once; a
    // study picked by hand waits for Prepare, since preparing writes to Qiita.
    if (base && !unpicked.length) await prepare();
  }
  // A converted pre-flight is named for the file it came from.
  const poolFileName = $derived(base?.converted ? `${fileName.replace(/\.[^.]+$/, '')}.preflight.db` : fileName);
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
  /** The projects whose study the sheet's id found, shown as found until changed. */
  let found = $state<Record<number, boolean>>({});

  async function suggestStudies(fresh = false) {
    if (!studies.length || fresh) studies = (await studyIndex(fresh)).filter((x): x is Readable => 'study_idx' in x);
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
    for (const p of open) {
      studyFor[p.project_idx] = named(p.external_project_id!) ?? byRecord.get(p.external_project_id!);
      found[p.project_idx] = studyFor[p.project_idx] != null;
    }
  }
  /** Read the studies again (one was just made, or shared), keeping the picks made. */
  async function lookAgain() {
    const kept = { ...studyFor };
    await suggestStudies(true);
    for (const [k, v] of Object.entries(kept)) studyFor[Number(k)] ??= v;
  }
  /** Each project's samples on the sheet, blanks aside (they go with the plate). */
  const projectCount = $derived.by(() => {
    const b = base;
    if (!b) return {};
    const ctl = new Set(b.inputs.filter((i) => i.is_control).map((i) => i.input_sample_idx));
    const n: Record<number, number> = {};
    for (const s of b.samples) if (!ctl.has(s.input_sample_idx)) n[s.project_idx] = (n[s.project_idx] ?? 0) + 1;
    return n;
  });

  // --- presubmit: the sheet, with its studies written in, as Qiita readies it ---
  type Named = { name: string; message: string };
  type Prep =
    | { state: 'idle' | 'busy' }
    | { state: 'ok'; created: string[]; named: number; warnings: Named[] }
    | { state: 'refused'; problems: Named[] }
    | { state: 'error'; message: string; retry: boolean; refile?: boolean };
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
    err = null;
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
      const m = e instanceof Error ? e.message : String(e);
      // A pre-flight holds each study on one project: two project names for one study.
      const twice = /UNIQUE constraint failed: project\.study_export_entity_id/.test(m)
        ? picks.map(([, qs]) => qs).find((qs, i, all) => all.indexOf(qs) !== i)
        : undefined;
      // Before presubmit answered, nothing was written; after, its answer is kept above.
      prep = twice
        ? {
            state: 'error',
            message: `${picks
              .filter(([, qs]) => qs === twice)
              .map(([k]) => b.projects.find((p) => p.project_idx === k)?.name)
              .join(' and ')} are both ${twice}. Give them one project_name and drop the sheet again.`,
            retry: false,
            refile: true
          }
        : { state: 'error', message: `The sheet can’t be prepared: ${m}`, retry: true };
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
  /** Bumped by Retry when Qiita couldn't be reached: the reads that failed run again. */
  let retries = $state(0);
  $effect(() => {
    void retries;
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
  /** The samples by the study presubmit linked them to: each study's own samples, how
   *  many of them the run already holds, and the blanks with the studies they're in. */
  const perStudy = $derived.by(() => {
    if (roster.state !== 'ok' || !read) return null;
    const r = read;
    const ctl = new Set(r.inputs.filter((i) => i.is_control).map((i) => i.input_sample_idx));
    const bio = new Map(roster.value.map((x) => [x.item_id, x.biosample_idx]));
    const onRun = new Set(verdict?.kind === 'overlap' ? verdict.pools.flatMap((p) => [...p.pool.items.values()]) : []);
    const label = (s: (typeof r.samples)[number]) =>
      s.refs?.primary_project.export_entity_id ?? r.projects.find((x) => x.project_idx === s.project_idx)?.export_entity_id ?? '?';
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived
    const studies = new Map<string, { n: number; onRun: number }>();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived
    const blanks = new Map<string, { n: number; also: string[] }>();
    for (const s of r.samples) {
      const at = label(s);
      if (ctl.has(s.input_sample_idx)) {
        const also = (s.refs?.secondary_projects ?? []).map((p) => p.export_entity_id ?? '?');
        const b = blanks.get(at) ?? { n: 0, also };
        b.n++;
        blanks.set(at, b);
        continue;
      }
      const g = studies.get(at) ?? { n: 0, onRun: 0 };
      g.n++;
      if (onRun.has(bio.get(s.item_id) ?? -1)) g.onRun++;
      studies.set(at, g);
    }
    return { studies: [...studies].map(([qs, g]) => ({ qs, ...g })), blanks: [...blanks].map(([qs, b]) => ({ qs, ...b })) };
  });
  const severalStudies = $derived(!!perStudy && (perStudy.studies.length > 1 || perStudy.blanks.some((b) => b.also.length)));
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
    void retries;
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
    if (unpicked.length) out.push((base?.projects.length ?? 0) > 1 ? `pick the study for ${unpicked[0].name}` : 'pick the study');
    else if (prep.state === 'refused' || prep.state === 'error') out.push('fix the samples');
    else if (prep.state !== 'ok') out.push('check the samples');
    if (!read.samples.length) out.push('the sheet has no samples');
    if (prep.state === 'ok' && (read.problem || roster.state === 'refused' || roster.state === 'error')) out.push('fix the samples');
    if (badBarcodes) out.push('fix the barcodes');
    if (!runId.trim()) out.push('enter the run ID');
    else if (run.state === 'error') out.push('fix the run ID');
    if (read.kind === 'pacbio' && !model.trim()) out.push('enter the instrument model');
    if (bams && (bams.missing.length || bams.ambiguous.length)) out.push('samples without a BAM');
    return out;
  });
  const checking = $derived(prep.state === 'busy' || roster.state === 'busy' || run.state === 'busy' || pool.state === 'busy' || reading);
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
      !reading &&
      !loading &&
      loadedFrom !== read.blob
  );

  // --- loading ---
  /** How far this tab's Load got: registering the run and pool (0), the samples (1),
   *  starting the load (2). */
  let progress = $state.raw<{ step: 0 | 1 | 2; n?: number; of?: number }>({ step: 0 });
  async function load() {
    if (!ready || !read || roster.state !== 'ok' || run.state !== 'ok' || pool.state !== 'ok' || protocolIdx == null) return;
    if (!me || me === 'unreachable') return;
    const r0 = read;
    const found = run.value;
    const plan = pool.value;
    const rows = roster.value;
    err = null;
    loading = true;
    progress = { step: 0 };
    let madeRunIdx: number | null = null;
    try {
      const madeRun = await api.createRun({
        instrument_run_id: found.instrument_run_id,
        platform: platformOf(r0.kind),
        ...((found.instrument_model ?? model.trim()) ? { instrument_model: found.instrument_model ?? model.trim() } : {})
      });
      if (!madeRun.ok) throw new Error(`The run can’t be registered: ${madeRun.detail}`);
      const runIdx = (madeRunIdx = madeRun.data.sequencing_run_idx);
      // This sheet's pool, if an earlier load registered it; else a new one.
      let poolIdx: number;
      if (plan.verdict.kind === 'same') poolIdx = plan.verdict.pool.sequenced_pool_idx;
      else {
        const madePool = await api.createPool(runIdx, { run_preflight_blob: base64(r0.blob), run_preflight_filename: poolFileName });
        if (!madePool.ok) throw new Error(`The pool can’t be registered: ${madePool.detail}`);
        poolIdx = madePool.data.sequenced_pool_idx;
      }
      // From here a reload follows this load.
      if (gone) return;
      await goto(follow(runIdx, poolIdx, rows.map((x) => x.primary_study_idx)), { replaceState: true, keepFocus: true, noScroll: true });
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
        progress = { step: 1, n, of: rows.length };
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
        progress = { step: 2, n: k + 1, of: bodies.length };
        const t = await api.submitWorkTicket(body);
        // A 409 is a load already in flight or done: converged, not failed. No answer at
        // all (status 0) may be one that started.
        if (!t.ok && t.status === 0) throw Object.assign(new Error(t.detail), { lost: true });
        if (!t.ok && t.status !== 409) throw new Error(`The load can’t be started: ${t.detail}`);
      }
      loadedFrom = r0.blob;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      err = { message: /[.!?]$/.test(m) ? m : `${m}.`, lost: !!(e as { lost?: boolean }).lost };
    } finally {
      loading = false;
      // What the run holds now, so the plan and Load's count pick up where it got to.
      if (madeRunIdx != null && run.state === 'ok' && run.value.run == null) run = { state: 'ok', value: { ...run.value, run: madeRunIdx } };
      poolRefresh++;
    }
  }

  // Leaving mid-registration loses nothing (Load again converges), but say so.
  const stay = () => loading && !confirm('The load is still registering samples. Leave anyway? Load the sheet again later to finish.');
  beforeNavigate((nav) => {
    if (nav.type !== 'goto' && stay()) nav.cancel();
  });
  /** Closed or navigated away: a load in flight stops registering. */
  let gone = false;
  onDestroy(() => (gone = true));
  $effect(() => {
    if (!loading) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  });

  // --- following a load: `?load=run&run=&pool=&study=` ---
  // Every study the sheet's samples belong to: a merged sheet has several.
  const follow = (run: number | null | undefined, pool: number, studies: number[]) => {
    const st = [...new Set(studies)];
    return `?load=run&run=${run ?? ''}&pool=${pool}${st.length ? `&study=${st.join(',')}` : ''}`;
  };
  const tracked = $derived.by(() => {
    const r = Number(page.url.searchParams.get('run'));
    const p = Number(page.url.searchParams.get('pool'));
    const studies = (page.url.searchParams.get('study') ?? '').split(',').map(Number).filter((x) => x > 0);
    return r > 0 && p > 0 ? { run: r, pool: p, studies } : null;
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
    // Read again once this tab's Load ends: what was read while it registered is stale.
    void poolRefresh;
    if (loading) return;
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
      // The rollup counts the reads; the pool's tickets say whether the load is queued or
      // running, why it failed, and how the ASVs that follow it are doing.
      const running = c.data.ingest_in_flight > 0 || c.data.demux_state === 'in_flight';
      let tickets: WorkTicket[] = [];
      {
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
      if (running || following || tickets.some(live)) timer = setTimeout(poll, 5000);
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
  async function outcomes(t: { run: number; pool: number; studies: number[] }, tickets: WorkTicket[]) {
    const asv = tickets.find((x) => x.action_id === ASVS.action_id && x.state === 'completed');
    if (!asv || !t.studies.length) return;
    const ps = await api.poolSamples(t.run, t.pool);
    if (!ps.ok) return void (outcome = { error: ps.detail });
    const samples = ps.data.samples;
    const ref = await api.reference(Number(asv.action_context?.sortmerna_reference_idx));
    if (!ref.ok) return void (outcome = { error: ref.detail });
    // Each study's own samples and table: a merged sheet's samples are in several studies.
    // A sample a study's table leaves out had no reads to denoise. (Asked by biosample,
    // the server refuses a sample with no processed reads outright.)
    const resolved: Record<string, string> = {};
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, built before it is read; never state
    const studyOf = new Map<number, number>();
    const columns: { biosample: string; reads: number; asvs: number }[] = [];
    for (const study of t.studies) {
      const [qb, rec] = await Promise.all([
        api.lookupStudyBiosamples(study, 'idx', samples.map((x) => String(x.biosample_idx)), 'export_entity_id'),
        api.studyRecord(study)
      ]);
      if (!qb.ok || !rec.ok) return void (outcome = { error: !qb.ok ? qb.detail : !rec.ok ? rec.detail : '' });
      for (const [idx, handle] of Object.entries(qb.data.resolved as Record<string, string>)) {
        resolved[idx] ??= handle;
        if (!studyOf.has(Number(idx))) studyOf.set(Number(idx), study);
      }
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
      ft.samples.forEach((col, k) => columns.push({ biosample: ft.biosampleOf[col], reads: reads[k], asvs: rich.get(col) ?? 0 }));
    }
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
              nameOf.size ? null : api.studyBiosample(studyOf.get(x.biosample_idx) ?? t.studies[0], x.biosample_idx)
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
    outcome = poolOutcomes(
      samples.map((x, k) => ({
        label: labels.get(x.sequenced_pool_item_id) ?? x.sequenced_pool_item_id,
        biosample: x.biosample_accession ?? resolved[String(x.biosample_idx)],
        reads: landed[k]
      })),
      columns
    );
  }
  const v_overlap = (v: Extract<PoolVerdict, { kind: 'overlap' }>) => v.pools.reduce((a, p) => a + p.biosamples, 0);
  const OUTCOME_COLS: Col<Outcome>[] = [
    { name: 'sample', label: 'Sample', mono: true },
    { name: 'outcome', label: 'Outcome', filter: 'select' },
    { name: 'reads', label: 'Reads', align: 'right', sortable: true },
    { name: 'inAsvs', label: 'Reads in ASVs', align: 'right', sortable: true },
    { name: 'asvs', label: 'ASVs', align: 'right', sortable: true }
  ];

  // --- what the dialog shows: one view, and in it the one step that needs the tech ---
  const view = $derived(loading ? 'loading' : tracked && !err ? 'follow' : fileName ? 'form' : 'drop');
  /** From a followed load back to the sheet (or the drop zone, after a reload). */
  const unfollow = () => goto('?load=run', { replaceState: true, keepFocus: true, noScroll: true });

  type Tone = 'ok' | 'busy' | 'todo' | 'warn' | 'error' | 'off';
  const protocolErr = $derived(
    me === 'unreachable'
      ? ''
      : typeof protocols === 'string'
      ? `The prep protocols can’t be read (${protocols}).`
      : read && protocols && protocolIdx == null
        ? `The ${protocol} prep protocol isn’t set up. Ask a Qiita admin.`
        : ''
  );
  const sheetTone = $derived<Tone>(reading ? 'busy' : sheetErr || badBarcodes || protocolErr ? 'error' : tubesTwice.length ? 'warn' : 'ok');
  const samplesTone = $derived<Tone>(
    unpicked.length || prep.state === 'idle'
      ? 'todo'
      : prep.state === 'busy' || (prep.state === 'ok' && roster.state === 'busy')
        ? 'busy'
        : prep.state !== 'ok' || read?.problem || roster.state === 'refused' || roster.state === 'error'
          ? 'error'
          : prep.warnings.length
            ? 'warn'
            : 'ok'
  );
  const verdict = $derived(pool.state === 'ok' ? pool.value.verdict : null);
  const runTone = $derived<Tone>(
    !runId.trim()
      ? 'todo'
      : run.state === 'busy' || pool.state === 'busy'
        ? 'busy'
        : run.state === 'error' || pool.state === 'error' || verdict?.kind === 'overlap'
          ? 'error'
          : run.state === 'ok'
            ? 'ok'
            : 'todo'
  );
  const followHref = $derived(
    verdict?.kind === 'same'
      ? follow(run.state === 'ok' ? run.value.run : null, verdict.pool.sequenced_pool_idx, roster.state === 'ok' ? roster.value.map((x) => x.primary_study_idx) : [])
      : ''
  );
  /** This sheet's pool is loaded or loading: the action is to see it, not to load. */
  const seeInstead = $derived(earlier?.all ? 'See results' : earlier?.running ? 'See progress' : earlier?.failed && !toLoad ? 'See what happened' : '');
  let showProblems = $state(false);
  let showDetails = $state(false);
  let showResults = $state(false);

  // A Load whose answer was lost, and the run now shows it loading: it started.
  $effect(() => {
    if (err?.lost && (earlier?.running || earlier?.all)) err = null;
  });

  // --- following: each step's state, from the rollup and the pool's tickets ---
  /** `empty`: some samples' loads found no reads. */
  type StepView = { tone: Tone; text: string; why?: string; ticket?: WorkTicket; empty?: boolean };
  const readsStep = $derived.by((): StepView | null => {
    if (!track || !('c' in track)) return null;
    const c = track.c;
    const t = ingestTicket;
    // A server older than the per-sample load counts: the job's state stands in.
    if (c.ingest_completed == null)
      return t ? { tone: TICKET_TONE[t.state] ?? 'todo', text: TICKET_WORDS[t.state] ?? t.state, ticket: t, why: t.state === 'failed' ? failureText(t.failure_reason) : undefined } : null;
    if (c.ingest_not_submitted === c.sample_count && !t) return { tone: 'warn', text: 'Not started' };
    if (t?.state === 'pending' || t?.state === 'queued') return { tone: 'busy', text: 'Waiting for a slot', ticket: t };
    const n = c.sample_count;
    if (c.ingest_in_flight) return { tone: 'busy', text: `${c.ingest_completed + c.ingest_no_data} of ${n}`, ticket: t };
    const parts = [`${c.ingest_completed} loaded`];
    if (c.ingest_no_data) parts.push(`${c.ingest_no_data} empty`);
    if (c.ingest_failed) parts.push(`${c.ingest_failed} failed`);
    if (c.ingest_cancelled) parts.push(`${c.ingest_cancelled} cancelled`);
    // Cancelled is someone's choice, not a failure.
    const tone: Tone = c.ingest_failed ? (c.ingest_completed ? 'warn' : 'error') : c.ingest_cancelled === n ? 'off' : 'ok';
    const text = c.ingest_cancelled === n ? 'Cancelled' : c.ingest_failed === n ? 'Failed' : parts.join(' · ');
    return { tone, text, ticket: t, empty: c.ingest_no_data > 0, why: c.ingest_failed && t?.state === 'failed' ? failureText(t.failure_reason) : undefined };
  });
  const asvStep = $derived.by((): StepView | null => {
    const t = ingestTicket;
    const a = asvTicket;
    if (a) return { tone: TICKET_TONE[a.state] ?? 'todo', text: a.state === 'processing' && a.current_step_name ? `Running (${a.current_step_name})` : (TICKET_WORDS[a.state] ?? a.state), ticket: a, why: a.state === 'failed' ? failureText(a.failure_reason) : undefined };
    if (!t || t.action_id !== LOADER.amplicon.action_id) return null;
    if (!t.on_success) return { tone: 'off', text: `Not set up: no ${ASVS.reference} reference was loaded` };
    if (t.follow_on_error) return { tone: 'error', text: 'Didn’t start', why: `${firstSentence(t.follow_on_error).replace(/([^.!?])$/, '$1.')} Ask a Qiita admin.` };
    // The reads' row already says why nothing follows.
    if (['failed', 'cancelled', 'no_data'].includes(t.state)) return null;
    return { tone: 'todo', text: 'After the reads load' };
  });
  /** The pool's load stopped before it started, and this tab isn't the one loading it. */
  const notStarted = $derived(readsStep?.text === 'Not started');

  const TICKET_TONE: Record<string, Tone> = { pending: 'busy', queued: 'busy', processing: 'busy', completed: 'ok', failed: 'error', cancelled: 'off', no_data: 'off' };
  const TICKET_WORDS: Record<string, string> = {
    pending: 'Waiting for a slot',
    queued: 'Waiting for a slot',
    processing: 'Running',
    completed: 'Done',
    failed: 'Failed',
    cancelled: 'Cancelled',
    no_data: 'No reads found'
  };
</script>

<!-- One step of a checklist: its state, its name, and what it says. -->
{#snippet step(tone: Tone, title: string, body: Snippet)}
  <li class="flex gap-3 py-3">
    <span class="mt-0.5 flex size-5 shrink-0 items-center justify-center">
      {#if tone === 'ok'}<span class="flex size-5 items-center justify-center rounded-full bg-green-600 text-white"><Icon name="check" class="size-3.5" /></span>
      {:else if tone === 'busy'}<Spinner inline label="" />
      {:else if tone === 'error'}<span class="flex size-5 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">!</span>
      {:else if tone === 'warn'}<span class="flex size-5 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white">!</span>
      {:else if tone === 'off'}<span class="size-3 rounded-full bg-gray-300"></span>
      {:else}<span class="size-4 rounded-full border-2 border-gray-300"></span>{/if}
    </span>
    <div class="min-w-0 flex-1">
      <p class="font-medium text-gray-900">{title}</p>
      <div class="mt-0.5 space-y-1.5 text-gray-600">{@render body()}</div>
    </div>
  </li>
{/snippet}

{#snippet fix(text: string, action?: Snippet)}
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
    <p class="text-red-700">{text}</p>
    {#if action}{@render action()}{/if}
  </div>
{/snippet}

{#snippet replaceButton()}<Button size="xs" onclick={() => replacer?.click()}>Choose another file</Button>{/snippet}

<Modal bind:open title="Load a run" size={showResults ? 'md' : 'sm'} beforeclose={() => !stay()}>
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
  <!-- Qiita unreachable: one notice for every check that failed with it. -->
  {#if auth.isSet && me === 'unreachable'}
    <Alert tone="error" class="mb-2">Can’t reach Qiita.{#snippet actions()}<Button size="xs" onclick={retry}>Retry</Button>{/snippet}</Alert>
  {/if}
  {#if !auth.isSet}
    <LoginPrompt what="load runs" />
  {:else if view === 'drop'}
    <DropZone accept=".txt,.tsv,.csv,.db,.sqlite" hint="Drop the pre-prep sheet or preflight file" {onfile} />
  {:else if view === 'loading'}
    <!-- This tab is registering: say how far, and that closing stops it. -->
    <p class="mb-1 truncate text-xs text-gray-500">{fileName}</p>
    <ol class="divide-y divide-gray-100 text-sm">
      {#snippet regRun()}{progress.step > 0 ? 'Done' : 'Working…'}{/snippet}
      {#snippet regSamples()}
        {#if progress.step === 1 && progress.of}
          <span>{progress.n} of {progress.of}</span>
          <span class="block h-1.5 w-full max-w-xs overflow-hidden rounded bg-gray-200"
            ><span class="block h-full bg-teal-600 transition-[width]" style:width="{(100 * (progress.n ?? 0)) / progress.of}%"></span></span
          >
        {:else}{progress.step > 1 ? 'Done' : ''}{/if}
      {/snippet}
      {#snippet submit()}{progress.step === 2 ? 'Working…' : ''}{/snippet}
      {@render step(progress.step > 0 ? 'ok' : 'busy', 'Register the run', regRun)}
      {@render step(progress.step > 1 ? 'ok' : progress.step === 1 ? 'busy' : 'todo', 'Register the samples', regSamples)}
      {@render step(progress.step === 2 ? 'busy' : 'todo', 'Start the load', submit)}
    </ol>
    <p class="mt-2 text-xs text-gray-500">Keep this open until the load starts.</p>
  {:else if view === 'follow' && tracked}
    {#if track && 'mismatch' in track}
      {#snippet again()}<Button size="xs" onclick={unfollow}>Load a run</Button>{/snippet}
      {@render fix(`This link doesn’t match a load: pool ${tracked.pool} isn’t on run ${tracked.run}.`, again)}
    {:else}
      <div class="mb-1 flex items-baseline justify-between gap-3 text-xs">
        <span class="truncate font-mono text-gray-500">{trackRun ?? ''}</span>
        <TextLink href="/sequencing/pool/{tracked.run}/{tracked.pool}">Pool page</TextLink>
      </div>
      {#if !track}
        <Spinner label="Reading the load…" />
      {:else if 'error' in track}
        <Alert tone="warn">Can’t read the load’s progress ({track.error}). Trying again…</Alert>
      {:else}
        <ol class="divide-y divide-gray-100 text-sm">
          {#if readsStep}
            {@const r = readsStep}
            {#snippet readsBody()}
              {#if notStarted}
                {#snippet finish()}<Button size="xs" onclick={unfollow}>{read ? 'Back to the sheet' : 'Drop the sheet again'}</Button>{/snippet}
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p>The last load stopped before it started.</p>
                  {@render finish()}
                </div>
              {:else}
                <p class="flex flex-wrap items-center gap-x-3">
                  <span class={r.tone === 'error' ? 'text-red-700' : ''}>{r.text}</span>
                  {#if r.ticket}<TextLink href="/tickets/{r.ticket.work_ticket_idx}" class="text-xs">Job</TextLink>{/if}
                </p>
                {#if r.why}<p class="text-red-700">{r.why} Ask a Qiita admin, with the job link.</p>{/if}
                {#if r.empty}
                  <p class="text-xs text-gray-500">Empty: no reads found, which is normal for a clean blank.</p>
                {/if}
                {#if r.tone === 'off' && r.text === 'Cancelled'}
                  <p class="text-xs text-gray-500">Someone stopped this load. {read ? '' : 'Drop the sheet again to load it.'}</p>
                  {#if read}<Button size="xs" onclick={unfollow}>Back to the sheet</Button>{/if}
                {/if}
              {/if}
            {/snippet}
            {@render step(r.tone, 'Reads', readsBody)}
          {/if}
          {#if asvStep}
            {@const a = asvStep}
            {#snippet asvBody()}
              <p class="flex flex-wrap items-center gap-x-3">
                <span class={a.tone === 'error' ? 'text-red-700' : ''}>{a.text}</span>
                {#if a.ticket}<TextLink href="/tickets/{a.ticket.work_ticket_idx}" class="text-xs">Job</TextLink>{/if}
              </p>
              {#if a.why}<p class="text-red-700">{a.why}{a.ticket ? ' Ask a Qiita admin, with the job link.' : ''}</p>{/if}
            {/snippet}
            {@render step(a.tone, 'ASVs', asvBody)}
          {/if}
          {#if outcome}
            {#snippet resultsBody()}
              {#if 'error' in outcome!}
                <p>Can’t read the per-sample results ({outcome.error}). See the study’s page.</p>
              {:else if outcome}
                <p>
                  {plural(outcome.withAsvs, 'sample')} with ASVs<span class="text-gray-500"
                    >{outcome.noAsvs ? ` · ${outcome.noAsvs} too few reads` : ''}{outcome.noReads ? ` · ${outcome.noReads} no reads` : ''}</span
                  >
                </p>
                <TextLink class="text-xs" onclick={() => (showResults = !showResults)}>{showResults ? 'Hide' : 'Show'} each sample</TextLink>
              {/if}
            {/snippet}
            {@render step('error' in outcome ? 'warn' : 'ok', 'Results', resultsBody)}
          {/if}
        </ol>
        {#if outcome && 'rows' in outcome && showResults}
          <div class="mt-1 -mx-4 border-y border-gray-200">
            <Grid columns={OUTCOME_COLS} rows={outcome.rows} pageSize={25} searchPlaceholder="Filter samples…" />
          </div>
          {#if outcome.rows.some((r) => r.outcome === 'ASVs' && r.asvs == null)}
            <p class="mt-2 text-xs text-gray-500">—: sequenced in another run too, so its ASVs can’t be told apart here.</p>
          {/if}
        {/if}
        {#if (readsStep?.tone === 'busy' || asvStep?.tone === 'busy')}
          <p class="mt-2 text-xs text-gray-500">You can close this; the load keeps going. <TextLink href="/tickets">Jobs</TextLink> lists it.</p>
        {/if}
      {/if}
    {/if}
  {:else if read || fileName}
    <ol class="divide-y divide-gray-100 text-sm">
      <!-- Sheet: what was dropped, and anything in it to fix before going on. -->
      {#snippet sheetBody()}
        <p class="flex flex-wrap items-baseline gap-x-3">
          <span class="min-w-0 truncate text-gray-900">{fileName}</span>
          <TextLink class="text-xs" onclick={() => replacer?.click()}>Replace</TextLink>
          {#if read}<TextLink class="text-xs" tone="muted" onclick={download}>Download</TextLink>{/if}
        </p>
        {#if reading}<p class="text-xs text-gray-500">Reading…</p>
        {:else if read}
          <p class="text-xs text-gray-500">
            {plural(read.samples.length, 'sample')} · {base?.converted ? (read.layout ?? read.sheet_type) : 'preflight file'}{base?.renamed && Object.keys(base.renamed).length
              ? ` · read ${Object.entries(base.renamed)
                  .map(([from, to]) => `${from} as ${to}`)
                  .join(', ')}`
              : ''}
          </p>
        {/if}
        {#if sheetErr}{@render fix(sheetErr, replaceButton)}{/if}
        {#if protocolErr}{@render fix(protocolErr)}{/if}
        {#if barcodes && badBarcodes}
          <div class="text-red-700">
            <p>Demultiplexing can’t tell these apart:</p>
            <ul class="list-disc pl-5 text-xs">
              {#each barcodes.shared as [b, names] (b)}<li>{names.join(', ')} share barcode {b}</li>{/each}
              {#each barcodes.bad as [name, b] (name)}<li>{name}: {b ? `barcode ${b} isn’t A/C/G/T` : 'no barcode'}</li>{/each}
            </ul>
          </div>
          {@render replaceButton()}
        {/if}
        {#if tubesTwice.length}
          <div class="text-amber-800">
            <p>Same tube under two names. If it’s a typo, fix the sheet and drop it again.</p>
            <ul class="list-disc pl-5 text-xs">
              {#each tubesTwice.slice(0, 4) as [tube, ...names] (tube)}<li>{names.join(' and ')}: tube {tube}</li>{/each}
              {#if tubesTwice.length > 4}<li>and {tubesTwice.length - 4} more</li>{/if}
            </ul>
          </div>
        {/if}
      {/snippet}
      {@render step(sheetTone, 'Sheet', sheetBody)}

      {#if read}
        <!-- Study: only when the sheet doesn't name it. Checking the samples writes to
             Qiita (it makes the blanks' biosamples), so it waits for a click. -->
        {#if !reading && base?.projects.some((p) => !p.export_entity_id) && (unpicked.length || prep.state === 'idle')}
          {#snippet studyBody()}
            {@const several = base!.projects.length > 1}
            <div class="grid items-center gap-x-3 gap-y-1.5 {several ? 'grid-cols-[auto_1fr]' : 'grid-cols-1'}">
            {#each base!.projects.filter((p) => !p.export_entity_id) as p (p.project_idx)}
              {@const picked = studies.find((s) => s.study_idx === studyFor[p.project_idx])}
              <!-- One line a project: what the sheet calls it, then its study, found or to pick. -->
              {#if several}<span class="text-gray-900">{p.name} <span class="text-xs text-gray-500">· {plural(projectCount[p.project_idx] ?? 0, 'sample')}</span></span>{/if}
              <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                {#if found[p.project_idx] && picked}
                  <span class="text-gray-900">{picked.export_entity_id}</span><span class="min-w-0 truncate text-xs text-gray-500">{picked.title}</span>
                  {#if prep.state !== 'busy' && prep.state !== 'ok'}<TextLink class="text-xs" tone="muted" onclick={() => (found[p.project_idx] = false)}>Change</TextLink>{/if}
                {:else}
                  <Select
                    class="{several ? 'w-64' : 'w-80'} max-w-full"
                    bind:value={studyFor[p.project_idx]}
                    onchange={() => (prep = { state: 'idle' })}
                    disabled={reading || prep.state === 'busy' || prep.state === 'ok'}
                    aria-label="Study for {p.name}"
                  >
                    <option value={undefined}>{several ? 'Pick its study…' : `Pick the study for ${p.name}…`}</option>
                    {#each studies as s (s.study_idx)}<option value={s.study_idx}>{s.export_entity_id} · {s.title}</option>{/each}
                  </Select>
                {/if}
              </div>
              {#if studyFor[p.project_idx] == null && p.external_project_id}
                <p class="col-span-full text-xs text-gray-500">
                  No study you can see has id {p.external_project_id}.
                  <TextLink class="text-xs" href="/studies" external>Create it</TextLink> or ask its owner to share it, then
                  <TextLink class="text-xs" onclick={lookAgain}>look again</TextLink>.
                </p>
              {/if}
            {/each}
            </div>
            {#if !unpicked.length && prep.state === 'idle'}
              <Button size="xs" variant="primary" onclick={prepare}>Check the samples</Button>
            {/if}
          {/snippet}
          {@render step('todo', 'Study', studyBody)}
        {/if}

        <!-- Samples: presubmit's answer, then each sample's biosample. -->
        {#snippet samplesBody()}
          {#if unpicked.length || prep.state === 'idle'}
            <p class="text-gray-400">After the study is picked</p>
          {:else if samplesTone === 'busy'}
            <p>Checking {plural(read!.samples.length, 'sample')}…</p>
          {:else if prep.state === 'error'}
            {#snippet retry()}{#if prep.state === 'error' && prep.retry}<Button size="xs" onclick={prepare}>Try again</Button>{:else if prep.state === 'error' && prep.refile}{@render replaceButton()}{/if}{/snippet}
            {@render fix(prep.message, retry)}
          {:else if prep.state === 'refused'}
            {@const ps = prep.problems}
            {@render fix(`${plural(ps.length, 'problem')} on the sheet. Nothing was changed; fix them and drop it again.`, replaceButton)}
            <ul class="space-y-0.5 text-xs">
              {#each showProblems ? ps : ps.slice(0, 4) as x, i (i)}<li><span class="font-mono text-gray-900">{x.name}</span>: {x.message}</li>{/each}
            </ul>
            {#if ps.length > 4}<TextLink class="text-xs" onclick={() => (showProblems = !showProblems)}>{showProblems ? 'Fewer' : `All ${ps.length}`}</TextLink>{/if}
          {:else if prep.state === 'ok'}
            {#if read!.problem}
              {@render fix(`The samples can’t be checked: ${read!.problem}`)}
            {:else if roster.state === 'refused'}
              {@const ps = roster.failure.problems}
              {@render fix(`${ps.length} of ${read!.samples.length} samples aren’t in Qiita. Ask the study’s owner to add them, or remove those rows.`, replaceButton)}
              <ul class="space-y-0.5 text-xs">
                {#each showProblems ? ps : ps.slice(0, 4) as x (x.item_id)}<li><span class="font-mono text-gray-900">{nameOf.get(x.item_id)}</span>: {x.message}</li>{/each}
              </ul>
              {#if ps.length > 4}<TextLink class="text-xs" onclick={() => (showProblems = !showProblems)}>{showProblems ? 'Fewer' : `All ${ps.length}`}</TextLink>{/if}
            {:else if roster.state === 'error'}
              {@render fix(roster.message)}
            {:else if roster.state === 'ok' && severalStudies && perStudy}
              <!-- One line a study, then the plate's blanks and where they went. -->
              <ul class="space-y-0.5">
                {#each perStudy.studies as g (g.qs)}
                  <li>
                    <span class="text-gray-900">{g.qs}</span> · {plural(g.n, 'sample')}
                    {#if g.onRun}<span class="text-amber-800"> — {g.onRun === g.n ? 'already on this run' : `${g.onRun} already on this run`}</span>
                    {:else}<Icon name="check" class="inline size-3.5 text-green-600" label="ok" />{/if}
                  </li>
                {/each}
                {#each perStudy.blanks as b (b.qs)}
                  <li class="text-gray-500">{plural(b.n, 'blank')} · in {b.qs}{b.also.length ? `, linked to ${b.also.join(', ')}` : ''}</li>
                {/each}
              </ul>
              {#if prep.created.length || prep.named || prep.warnings.length}
                <TextLink class="text-xs" onclick={() => (showDetails = !showDetails)}>{prep.warnings.length ? plural(prep.warnings.length, 'note') : 'Details'}</TextLink>
              {/if}
              {#if showDetails}
                <ul class="space-y-0.5 text-xs">
                  {#if prep.created.length}<li>New biosamples for {plural(prep.created.length, 'blank')}: {prep.created.slice(0, 3).join(', ')}{prep.created.length > 3 ? '…' : ''}</li>{/if}
                  {#if prep.named}<li>{prep.named} found by sample name</li>{/if}
                  {#if perStudy.blanks.some((b) => b.also.length)}<li>Blanks go to the study of the plate’s first row and are linked to the plate’s other studies.</li>{/if}
                  {#each prep.warnings as w, i (i)}<li class="text-amber-800"><span class="font-mono">{w.name}</span>: {w.message}</li>{/each}
                </ul>
              {/if}
            {:else if roster.state === 'ok'}
              <p class="flex flex-wrap items-baseline gap-x-3">
                <span class="text-gray-900">{plural(roster.value.length, 'sample')} in {byStudy.map((s) => (byStudy.length > 1 ? `${s.label} (${s.n})` : s.label)).join(', ')}</span>
                {#if prep.created.length || prep.named || prep.warnings.length}
                  <TextLink class="text-xs" onclick={() => (showDetails = !showDetails)}
                    >{prep.warnings.length ? plural(prep.warnings.length, 'note') : 'Details'}</TextLink
                  >
                {/if}
              </p>
              {#if showDetails}
                <ul class="space-y-0.5 text-xs">
                  {#if prep.created.length}<li>New biosamples for {plural(prep.created.length, 'blank')}: {prep.created.slice(0, 3).join(', ')}{prep.created.length > 3 ? '…' : ''}</li>{/if}
                  {#if prep.named}<li>{prep.named} found by sample name</li>{/if}
                  {#each prep.warnings as w, i (i)}<li class="text-amber-800"><span class="font-mono">{w.name}</span>: {w.message}</li>{/each}
                </ul>
              {/if}
            {/if}
          {/if}
        {/snippet}
        {@render step(samplesTone, 'Samples', samplesBody)}

        <!-- Run: its folder, and what Qiita already holds of it. -->
        {#snippet runBody()}
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <TextInput mono class="w-80 max-w-full text-xs" placeholder="Run folder name" aria-label="Run ID" bind:value={runId} invalid={run.state === 'error'} />
            {#if read!.kind === 'pacbio'}<TextInput class="w-40 max-w-full" placeholder="Instrument model" aria-label="Instrument model" bind:value={model} />{/if}
            {#if run.state === 'busy'}<span class="text-xs text-gray-500">Looking for it…</span>
            {:else if run.state === 'ok'}<span class="text-xs text-gray-500">{run.value.instrument_model ?? 'Found'}{run.value.run == null ? '' : ' · in Qiita'}</span>{/if}
          </div>
          {#if !runId.trim()}<p class="text-xs text-gray-500">The sheet doesn’t name it. Enter the run folder’s name.</p>{/if}
          {#if run.state === 'error' && me !== 'unreachable'}{@render fix(run.message)}{/if}
          {#if pool.state === 'error'}{@render fix(pool.message)}{/if}
          {#if verdict?.kind === 'overlap'}
            {@const whole = severalStudies ? (perStudy?.studies.filter((g) => g.onRun) ?? []) : []}
            <p class="text-red-700">
              {whole.length ? whole.map((g) => (g.onRun === g.n ? `All ${g.n} ${g.qs} samples` : `${g.onRun} of ${g.n} ${g.qs} samples`)).join(' and ') : `${v_overlap(verdict)} of these samples`}
              {v_overlap(verdict) === 1 ? 'is' : 'are'} already on this run, from
              {#each verdict.pools as p, i (p.pool.sequenced_pool_idx)}{i ? ', ' : ''}<TextLink href="/sequencing/pool/{run.state === 'ok' ? run.value.run : ''}/{p.pool.sequenced_pool_idx}"
                  >{poolLabel(p.pool)}</TextLink
                >{/each}.
              {#if whole.length && whole.length < (perStudy?.studies.length ?? 0)}Take {whole.length === 1 ? 'those rows' : 'their rows'} off the sheet and drop it again to load the rest, or ask a Qiita admin to remove that load.
              {:else}Ask a Qiita admin to remove that load first.{/if}
            </p>
            {#if whole.length && whole.length < (perStudy?.studies.length ?? 0)}{@render replaceButton()}{/if}
          {:else if verdict?.kind === 'same' && verdict.pool.items.size < read!.samples.length && !earlier?.done && !earlier?.running && !earlier?.failed}
            <p>An earlier load stopped after {plural(verdict.pool.items.size, 'sample')}. Load finishes it.</p>
          {:else if verdict?.kind === 'same' && earlier}
            {@const e = earlier}
            {#if e.all}<p class="text-gray-900">Already loaded.</p>
            {:else if e.running}<p class="text-gray-900">Loading now: {e.done} of {e.of}.</p>
            {:else if e.failed && toLoad}<p class="text-amber-800">The last load didn’t finish. Load runs it again. <TextLink href={followHref}>What happened</TextLink></p>
            {:else if e.failed}<p class="text-amber-800">{e.failed} of {e.of} didn’t load last time. Ask a Qiita admin.</p>
            {:else if e.done}<p>{e.done} of {e.of} already loaded; Load does the rest.</p>{/if}
          {/if}
          {#if bams && (bams.missing.length || bams.ambiguous.length)}
            {@render fix(
              `${bams.missing.length ? `No BAM for ${bams.missing.slice(0, 4).join(', ')}${bams.missing.length > 4 ? '…' : ''}. ` : ''}${bams.ambiguous.length ? `Shared barcode: ${bams.ambiguous.slice(0, 4).join(', ')}.` : ''}`
            )}
          {/if}
        {/snippet}
        {@render step(runTone, 'Run', runBody)}

        <!-- Load: what it will do once everything above checks out, or why the last one stopped. -->
        {#if ready || err}
          {#snippet loadBody()}
            {#if err?.lost}
              {#snippet check()}<Button size="xs" onclick={() => (err = null)}>See if it started</Button>{/snippet}
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p class="text-amber-800">The connection dropped while starting the load, so it may have started.</p>
                {@render check()}
              </div>
            {:else if err}
              {@render fix(err.message)}
            {/if}
            {#if ready && read}
              <p>
                Will {toRegister ? `register ${plural(toRegister, 'sample')}, ` : ''}{LOAD_WORDS[read.kind]}{asvs && asvRef ? ', then make ASVs' : ''}.
              </p>
              {#if asvs && !asvRef}<p class="text-xs text-amber-800">No {ASVS.reference} reference is loaded, so no ASVs.</p>{/if}
            {/if}
          {/snippet}
          {@render step(err ? (err.lost ? 'warn' : 'error') : 'todo', 'Load', loadBody)}
        {/if}
      {/if}
    </ol>
  {/if}

  {#snippet footer()}
    {#if view === 'form' && read}
      <!-- The one thing standing between the tech and Load. -->
      <p class="mr-auto self-center text-xs text-gray-500">
        {#if me === 'unreachable'}<!-- the notice above says why -->
        {:else if checking}Checking…
        {:else if !ready && !seeInstead && blockers.length}Next: {blockers[0]}{/if}
      </p>
    {/if}
    <Button onclick={() => stay() || (open = false)}>Close</Button>
    {#if view === 'form' && read}
      {#if seeInstead}
        <Button variant="primary" href={followHref}>{seeInstead}</Button>
      {:else}
        <Button variant="primary" disabled={!ready} onclick={load}>
          {loadedFrom === read.blob ? 'Loaded' : ready ? `Load ${plural(toRegister || toLoad, 'sample')}` : 'Load'}
        </Button>
      {/if}
    {/if}
  {/snippet}
</Modal>
