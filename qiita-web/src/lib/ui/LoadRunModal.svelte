<script lang="ts">
  // Load a sequenced run from its pre-flight: what `submit-bcl-convert`,
  // `submit-golay-demux` and `submit-pacbio-ingest` do, with the pre-flight's sheet
  // type choosing which. The run is named by its id and found on the ingest roots;
  // the run, pool and samples are registered and the reads loaded. Everything
  // before Load only reads, so the plan below is worked out live as the form fills
  // in, and refusals show before anything is written. A legacy sheet is converted
  // in the browser and its samples (named only by sample name) matched to a Qiita
  // study's biosamples first (see `registerRun.ts`).
  import { api, type PrepProtocol, type RosterFailure, type Schemas, type StudySummary } from '$lib/api';
  import { pyworker, type PreflightRead } from '$lib/pyodide/pyodide.svelte';
  import {
    base64,
    guessProtocol,
    legacyStudyId,
    loadTickets,
    LOADER,
    matchBiosamples,
    pairBams,
    platformOf,
    poolVerdict,
    type BamPairing,
    type BiosampleMatch,
    type ExistingPool,
    type KnownBiosample,
    type PoolVerdict
  } from '$lib/registerRun';
  import Modal from './Modal.svelte';
  import DropZone from './DropZone.svelte';
  import Spinner from './Spinner.svelte';
  import Select from './Select.svelte';
  import Button from './Button.svelte';
  import TextInput from './TextInput.svelte';
  import TextLink from './TextLink.svelte';
  import { errorText } from './PanelMessage.svelte';

  let { open = $bindable(false) }: { open?: boolean } = $props();

  let fileName = $state('');
  let result = $state.raw<{ run: number; pool: number; created: number; reused: number; tickets: number[]; skipped: number } | null>(
    null
  );
  let read = $state.raw<PreflightRead | null>(null);
  let busy = $state('');
  let err = $state('');

  async function onfile(f: File) {
    read = null;
    err = '';
    match = {};
    studyFor = {};
    result = null;
    fileName = f.name;
    busy = 'Reading…';
    try {
      read = await pyworker.preflight({ op: 'read', data: new Uint8Array(await f.arrayBuffer()), name: f.name });
      runId = read.run.external_run_id ?? '';
      model = read.kind === 'pacbio' ? read.run.instrument_type.replace(/^pacbio_/i, '') : '';
      if (read.problem) suggestStudies();
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    } finally {
      busy = '';
    }
  }
  // A converted or edited pre-flight is named for the file it came from.
  const poolFileName = $derived(read?.converted ? `${fileName.replace(/\.[^.]+$/, '')}.preflight.db` : fileName);
  const unnamed = $derived(read?.samples.filter((s) => !s.refs).length ?? 0);
  const loader = $derived(read ? LOADER[read.kind] : null);

  // --- naming a legacy sheet's samples by a Qiita study's biosamples ---
  type Readable = StudySummary & { study_idx: number };
  let studies = $state.raw<Readable[]>([]);
  let studyFor = $state<Record<string, number | undefined>>({});
  let match = $state<Record<string, BiosampleMatch & { study: string | null }>>({});

  async function suggestStudies() {
    if (!studies.length) {
      const r = await api.studies({ limit: 200 });
      studies = r.ok ? r.data.studies.filter((x): x is Readable => 'study_idx' in x) : [];
    }
    // A project's legacy Qiita id names its study: by idx in the reserved range,
    // else by the id the study's record carries.
    const records = await Promise.all(studies.map((s) => api.studyRecord(s.study_idx)));
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, built before it is returned or read; never mutated as state
    const byLegacy = new Map<string, number>();
    for (const r of records)
      if (r.ok && 'study_idx' in r.data) {
        const d = r.data as { study_idx: number; extra_metadata?: unknown };
        const id = legacyStudyId(d);
        if (id) byLegacy.set(id, d.study_idx);
      }
    for (const p of read?.projects ?? [])
      studyFor[p.name] = (p.external_project_id && byLegacy.get(p.external_project_id)) || undefined;
  }

  async function matchProject(project: string) {
    const s = studyFor[project];
    if (!read || s == null) return;
    busy = 'Reading the study’s samples…';
    try {
      const rec = await api.studyRecord(s);
      const idxs = await api.biosampleIdxs(s);
      if (!idxs.ok) throw new Error(`samples: ${errorText(idxs)}`);
      const known: KnownBiosample[] = [];
      for (let k = 0; k < idxs.data.idxs.length; k += 12) {
        const got = await Promise.all(idxs.data.idxs.slice(k, k + 12).map((b) => api.studyBiosample(s, b)));
        for (const g of got)
          if (g.ok) {
            const name = (g.data.local_metadata as Record<string, { value?: unknown }> | undefined)?.sample_name?.value;
            known.push({ export_entity_id: g.data.export_entity_id, sample_name: typeof name === 'string' ? name : null });
          }
      }
      const legacy = rec.ok ? legacyStudyId(rec.data as { study_idx: number; extra_metadata?: unknown }) : null;
      match[project] = {
        ...matchBiosamples(
          read.samples.filter((x) => x.project === project),
          known,
          legacy
        ),
        study: rec.ok ? rec.data.export_entity_id : null
      };
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    } finally {
      busy = '';
    }
  }

  async function applyMatches() {
    if (!read) return;
    // Each sample by its biosample's QB, each project by its study's QS: handles
    // every Qiita biosample and study has, which the roster resolves.
    const biosamples = Object.values(match).flatMap((m) =>
      m.fills.map(([name, qb]) => [name, 'biosample_export_entity_id', qb] as [string, 'biosample_export_entity_id', string])
    );
    const projects = Object.entries(match).flatMap(([p, m]) =>
      m.study && !read!.projects.find((x) => x.name === p)?.export_entity_id
        ? [[p, 'study_export_entity_id', m.study] as [string, 'study_export_entity_id', string]]
        : []
    );
    busy = 'Naming the samples…';
    try {
      read = await pyworker.preflight({
        op: 'fill',
        data: read.blob,
        biosamples,
        projects,
        reason: 'matched to the Qiita study by sample name'
      });
      match = {};
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    } finally {
      busy = '';
    }
  }

  function download() {
    if (!read) return;
    const url = URL.createObjectURL(new Blob([read.blob as BlobPart], { type: 'application/vnd.sqlite3' }));
    Object.assign(document.createElement('a'), { href: url, download: poolFileName }).click();
    URL.revokeObjectURL(url);
  }

  // --- the plan, worked out live; each part only reads ---
  let runId = $state('');
  let model = $state('');
  let protocols = $state.raw<PrepProtocol[]>([]);
  let protocolIdx = $state<number | undefined>(undefined);
  $effect(() => {
    if (open && !protocols.length)
      api.prepProtocols().then((r) => (protocols = r.ok ? (r.data as PrepProtocol[]).filter((p) => !p.retired) : []));
  });
  $effect(() => {
    if (!read || protocolIdx != null || !protocols.length) return;
    const name = guessProtocol(
      read.kind,
      read.sheet_type,
      protocols.map((p) => p.name)
    );
    protocolIdx = protocols.find((p) => p.name === name)?.prep_protocol_idx;
  });

  type Part<T> = { state: 'idle' | 'busy' } | { state: 'ok'; value: T } | { state: 'error'; message: string };
  const idle = { state: 'idle' } as const;

  // The samples: each one's biosample and studies.
  let roster = $state.raw<
    Part<{ rows: Schemas['RosterResolvedRow'][]; studies: Map<number, string> }> | { state: 'refused'; failure: RosterFailure }
  >(idle);
  let rosterFor: Uint8Array | null = null;
  $effect(() => {
    const r = read;
    if (!r || r.problem || !r.samples.length || rosterFor === r.blob) return;
    rosterFor = r.blob;
    roster = { state: 'busy' };
    api.resolveRoster(r.samples.map((s) => ({ item_id: s.item_id, ...s.refs! }))).then(async (res) => {
      if (rosterFor !== r.blob) return;
      if (res.ok) {
        const ids = [...new Set(res.data.rows.flatMap((x) => [x.primary_study_idx, ...x.secondary_study_idxs]))];
        const recs = await Promise.all(ids.map((i) => api.studyRecord(i)));
        const studies = new Map(ids.map((i, k) => [i, recs[k].ok ? (recs[k].data as { export_entity_id: string }).export_entity_id : `study ${i}`]));
        roster = { state: 'ok', value: { rows: res.data.rows, studies } };
      } else if ('roster' in res) roster = { state: 'refused', failure: res.roster };
      else roster = { state: 'error', message: errorText(res) };
    });
  });

  // The run: its folder on the ingest roots (and Illumina's identity), and whether
  // the registry already holds it.
  type RunFound = {
    folder: string;
    instrument_run_id: string;
    instrument_model: string | null;
    pacbio: Schemas['PacbioRunIndex'] | null;
    run: number | null;
  };
  let run = $state.raw<Part<RunFound>>(idle);
  let runTimer: ReturnType<typeof setTimeout> | undefined;
  let runSeq = 0;
  $effect(() => {
    const id = runId.trim();
    const r = read;
    clearTimeout(runTimer);
    if (!r || !id) {
      run = idle;
      return;
    }
    run = { state: 'busy' };
    const seq = ++runSeq;
    runTimer = setTimeout(async () => {
      const found = await api.inspectRunFolder({ run_id: id, platform: platformOf(r.kind) });
      if (seq !== runSeq) return;
      if (!found.ok) {
        run = { state: 'error', message: found.detail };
        return;
      }
      // Illumina names itself in RunInfo.xml; a PacBio run is named as given.
      const instrument_run_id = found.data.illumina?.instrument_run_id ?? id;
      const known = await api.lookupRuns([instrument_run_id]);
      if (seq !== runSeq) return;
      if (!known.ok) {
        run = { state: 'error', message: `run lookup: ${known.detail}` };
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

  // The pool: new, the same one again, or a second pool of the same samples; and,
  // for a pool registered before, whether its reads are loaded or loading.
  type PoolPlan = { verdict: PoolVerdict; loaded: Set<string>; note: string };
  let pool = $state.raw<Part<PoolPlan>>(idle);
  let poolSeq = 0;
  $effect(() => {
    const rs = roster;
    const rn = run;
    const r = read;
    if (!r || rs.state !== 'ok' || rn.state !== 'ok') {
      pool = idle;
      return;
    }
    const seq = ++poolSeq;
    pool = { state: 'busy' };
    (async (): Promise<PoolPlan> => {
      const items = new Map(rs.value.rows.map((x) => [x.item_id, x.biosample_idx]));
      const pools: ExistingPool[] = [];
      // pool -> its samples' prep_samples, by pool item id
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, built before it is returned or read; never mutated as state
      const preps = new Map<number, Map<string, number>>();
      const runIdx = rn.value.run;
      if (runIdx != null) {
        const ps = await api.runPools(runIdx);
        if (!ps.ok) throw new Error(`run pools: ${ps.detail}`);
        for (const p of ps.data.sequenced_pool) {
          const l = await api.poolSamples(runIdx, p.sequenced_pool_idx);
          if (!l.ok) throw new Error(`pool ${p.sequenced_pool_idx}: ${l.detail}`);
          pools.push({
            sequenced_pool_idx: p.sequenced_pool_idx,
            filename: p.run_preflight_filename,
            items: new Map(l.data.samples.map((s) => [s.sequenced_pool_item_id, s.biosample_idx]))
          });
          preps.set(p.sequenced_pool_idx, new Map(l.data.samples.map((s) => [s.sequenced_pool_item_id, s.prep_sample_idx])));
        }
      }
      const verdict = poolVerdict(items, poolFileName, pools);
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, built before it is returned or read; never mutated as state
      const loaded = new Set<string>();
      let note = '';
      if (verdict.kind === 'same' && runIdx != null) {
        if (LOADER[r.kind].perSample) {
          // A sample whose reads a completed ingest loaded is skipped, as the CLI
          // skips it; one whose ingest is still running would be refused (409).
          let done = 0;
          let running = 0;
          for (const [item, prep] of preps.get(verdict.sequenced_pool_idx) ?? []) {
            const t = await api.tickets({ all: true, prep_sample_idx: prep, action_id: LOADER[r.kind].action_id, limit: 1 });
            const state = t.ok ? t.data.tickets[0]?.state : undefined;
            if (state === 'completed') done++;
            else if (state === 'pending' || state === 'queued' || state === 'processing') running++;
            else continue;
            loaded.add(item);
          }
          note = [done && `${done} already loaded`, running && `${running} loading now`].filter(Boolean).join(', ');
        } else {
          const c = await api.poolCompletion(runIdx, verdict.sequenced_pool_idx);
          const demux = c.ok ? c.data.demux_state : null;
          if (demux === 'completed' || demux === 'in_flight') {
            for (const item of items.keys()) loaded.add(item);
            note = demux === 'completed' ? 'reads already loaded' : 'reads loading now';
          }
        }
      }
      return { verdict, loaded, note };
    })().then(
      (value) => seq === poolSeq && (pool = { state: 'ok', value }),
      (e) => seq === poolSeq && (pool = { state: 'error', message: e instanceof Error ? e.message : String(e) })
    );
  });

  // PacBio: each sample's BAM, as submit-pacbio-ingest pairs them.
  const bams = $derived<BamPairing | null>(
    read?.kind === 'pacbio' && run.state === 'ok' && run.value.pacbio ? pairBams(read.samples, run.value.pacbio) : null
  );
  const byStudy = $derived.by(() => {
    if (roster.state !== 'ok') return [];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const n = new Map<number, number>();
    for (const x of roster.value.rows) n.set(x.primary_study_idx, (n.get(x.primary_study_idx) ?? 0) + 1);
    const names = roster.value.studies;
    return [...n].map(([s, k]) => ({ label: names.get(s) ?? String(s), n: k }));
  });
  const toLoad = $derived.by(() => {
    const p = pool;
    return read && p.state === 'ok' ? read.samples.filter((s) => !p.value.loaded.has(s.item_id)).length : 0;
  });
  const blockers = $derived.by(() => {
    const out: string[] = [];
    if (!read) return out;
    if (read.problem) out.push('name the samples first');
    if (!read.samples.length) out.push('no samples');
    if (roster.state === 'refused') out.push('samples that do not resolve');
    if (run.state === 'error') out.push('run not found');
    if (read.kind === 'pacbio' && !model.trim()) out.push('instrument model');
    if (protocolIdx == null) out.push('prep protocol');
    if (pool.state === 'ok' && pool.value.verdict.kind === 'overlap') out.push('a second pool of the same samples');
    if (bams && (bams.missing.length || bams.ambiguous.length)) out.push('samples without a BAM');
    return out;
  });
  const ready = $derived(
    !!read &&
      roster.state === 'ok' &&
      run.state === 'ok' &&
      pool.state === 'ok' &&
      toLoad > 0 &&
      !blockers.length &&
      !busy &&
      !result
  );

  // --- loading ---
  let progress = $state('');
  async function load() {
    if (!ready || !read || roster.state !== 'ok' || run.state !== 'ok' || pool.state !== 'ok' || protocolIdx == null) return;
    const r0 = read;
    const found = run.value;
    const loaded = pool.value.loaded;
    err = '';
    busy = 'Loading…';
    try {
      const me = await api.whoami();
      if (!me.ok) throw new Error(`whoami: ${me.detail}`);
      const madeRun = await api.createRun({
        instrument_run_id: found.instrument_run_id,
        platform: platformOf(r0.kind),
        ...((found.instrument_model ?? model.trim()) ? { instrument_model: found.instrument_model ?? model.trim() } : {})
      });
      if (!madeRun.ok) throw new Error(`run: ${errorText(madeRun)}`);
      const runIdx = madeRun.data.sequencing_run_idx;
      const madePool = await api.createPool(runIdx, { run_preflight_blob: base64(r0.blob), run_preflight_filename: poolFileName });
      if (!madePool.ok) throw new Error(`pool: ${errorText(madePool)}`);
      const poolIdx = madePool.data.sequenced_pool_idx;
      // Create-missing, as the CLI does: a re-run converges on the samples made.
      const have = await api.poolSamples(runIdx, poolIdx);
      if (!have.ok) throw new Error(`pool roster: ${have.detail}`);
      const existing = new Map(have.data.samples.map((s) => [s.sequenced_pool_item_id, s]));
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, built before it is returned or read; never mutated as state
      const prepOf = new Map<string, number>();
      let created = 0;
      let reused = 0;
      for (const row of roster.value.rows) {
        const was = existing.get(row.item_id);
        if (was) {
          if (was.biosample_idx !== row.biosample_idx)
            throw new Error(`pool item ${row.item_id} already holds another biosample; nothing was loaded.`);
          prepOf.set(row.item_id, was.prep_sample_idx);
          reused++;
          continue;
        }
        progress = `registering ${created + reused + 1} of ${roster.value.rows.length}`;
        const s = await api.createSequencedSample(runIdx, poolIdx, {
          biosample_idx: row.biosample_idx,
          owner_idx: me.data.principal_idx,
          prep_protocol_idx: protocolIdx,
          sequenced_pool_item_id: row.item_id,
          primary_study_idx: row.primary_study_idx,
          secondary_study_idxs: row.secondary_study_idxs
        });
        if (!s.ok) throw new Error(`sample ${row.item_id}: ${errorText(s)}`);
        prepOf.set(row.item_id, s.data.prep_sample_idx);
        created++;
      }
      const all = r0.samples.map((s) => ({
        item_id: s.item_id,
        prep_sample_idx: prepOf.get(s.item_id)!,
        barcode: s.barcode,
        barcodes_are_rc: s.barcodes_are_rc
      }));
      const pending = all.filter((s) => !loaded.has(s.item_id));
      const tickets: number[] = [];
      let skipped = all.length - pending.length;
      // A pool-scoped load carries the whole roster; a per-sample one, the samples still to load.
      const at = { run: runIdx, pool: poolIdx, folder: found.folder, bams: bams?.paths };
      const bodies = pending.length ? loadTickets(r0.kind, at, LOADER[r0.kind].perSample ? pending : all) : [];
      for (const [k, body] of bodies.entries()) {
        progress = `submitting ${k + 1} of ${bodies.length}`;
        const t = await api.submitWorkTicket(body);
        // A 409 is a load already in flight: converged, not failed.
        if (t.ok) tickets.push(t.data.work_ticket_idx);
        else if (t.status === 409) skipped++;
        else throw new Error(`${body.action_id}: ${errorText(t)}`);
      }
      result = { run: runIdx, pool: poolIdx, created, reused, tickets, skipped };
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    } finally {
      busy = '';
      progress = '';
    }
  }
</script>

{#snippet line(label: string, part: { state: string }, body: import('svelte').Snippet)}
  <div class="flex gap-3">
    <dt class="w-20 shrink-0 text-gray-500">{label}</dt>
    <dd class="min-w-0 flex-1">
      {#if part.state === 'idle'}<span class="text-gray-400">—</span>
      {:else if part.state === 'busy'}<span class="text-gray-400">checking…</span>
      {:else}{@render body()}{/if}
    </dd>
  </div>
{/snippet}

{#snippet actions()}
  <div class="flex items-center justify-end gap-3 text-sm">
    {#if result}
      <p class="text-teal-800">
        <TextLink href="/sequencing/pool/{result.run}/{result.pool}">Pool {result.pool}</TextLink>:
        {result.created} registered{result.reused ? `, ${result.reused} already there` : ''} ·
        {result.tickets.length ? `${result.tickets.length} load ticket${result.tickets.length === 1 ? '' : 's'} submitted` : 'nothing to load'}{result.skipped
          ? ` · ${result.skipped} skipped`
          : ''}
        {#if result.tickets.length}· <TextLink href="/tickets">Jobs</TextLink>{/if}
      </p>
    {:else if blockers.length && roster.state !== 'busy' && run.state !== 'busy'}
      <p class="text-xs text-gray-500">Needs: {blockers.join(', ')}</p>
    {/if}
    <Button variant="primary" disabled={!ready} onclick={load}
      >{toLoad ? `Load ${toLoad} sample${toLoad === 1 ? '' : 's'}` : 'Load'}</Button
    >
  </div>
{/snippet}

<Modal bind:open title="Load a run" footer={read ? actions : undefined}>
  <div class="space-y-4 text-sm">
    <DropZone
      accept=".db,.sqlite,.csv,.tsv,.txt"
      {fileName}
      hint="A pre-flight .db, or a legacy sample sheet or amplicon prep template"
      {onfile}
    />
    {#if busy}<Spinner label={progress ? `${busy} ${progress}` : busy} />{/if}

    {#if read}
      <p class="text-gray-700">
        <span class="font-medium">{read.run.platform}</span> · {read.sheet_type ?? read.kind} · {read.samples.length} samples{read.converted
          ? ' · converted from a legacy sheet'
          : ''} · loads with <code class="rounded bg-gray-100 px-1 text-xs">{loader?.command}</code>
        <TextLink class="ml-2 text-xs" onclick={download}>Download .db</TextLink>
      </p>

      {#if read.problem}
        <section class="space-y-2 rounded-md bg-amber-50/60 p-3">
          <p class="text-amber-800">
            {unnamed ? `${unnamed} samples are named only by sample name.` : 'A project is named by no identifier.'} Match them to a study:
          </p>
          {#each read.projects as p (p.name)}
            {@const m = match[p.name]}
            <div class="flex flex-wrap items-center gap-2">
              <span class="w-48 truncate text-gray-700" title={p.name}>{p.name}</span>
              <Select class="w-80" bind:value={studyFor[p.name]}>
                <option value={undefined}>Pick a study…</option>
                {#each studies as s (s.study_idx)}<option value={s.study_idx}>{s.export_entity_id} · {s.title}</option>{/each}
              </Select>
              <Button variant="outline" disabled={studyFor[p.name] == null || !!busy} onclick={() => matchProject(p.name)}>Match</Button>
              {#if m}
                <span class="text-xs text-gray-600">
                  {m.fills.length} matched{m.unmatched.length ? ` · ${m.unmatched.length} not found` : ''}{m.ambiguous.length
                    ? ` · ${m.ambiguous.length} ambiguous`
                    : ''}
                </span>
              {/if}
            </div>
          {/each}
          {#if Object.keys(match).length}
            {@const left = Object.values(match).flatMap((m) => [...m.unmatched, ...m.ambiguous])}
            {#if left.length}<p class="text-xs text-gray-500" title={left.join(', ')}>Unmatched: {left.slice(0, 6).join(', ')}{left.length > 6 ? '…' : ''}</p>{/if}
            <Button variant="outline" disabled={!!busy} onclick={applyMatches}>Write matches</Button>
          {/if}
        </section>
      {/if}

      <div class="flex flex-wrap items-center gap-2">
        <TextInput mono class="w-80 text-xs" placeholder="Run id (its folder's name)" bind:value={runId} />
        {#if read.kind === 'pacbio'}<TextInput class="w-36" placeholder="Instrument model" bind:value={model} />{/if}
        <Select class="w-60" bind:value={protocolIdx}>
          <option value={undefined}>Prep protocol…</option>
          {#each protocols as p (p.prep_protocol_idx)}<option value={p.prep_protocol_idx}>{p.name}</option>{/each}
        </Select>
      </div>

      <dl class="space-y-1.5 rounded-md bg-gray-50 p-3">
        {#snippet runBody()}
          {#if run.state === 'ok'}
            <span class="font-mono text-xs">{run.value.instrument_run_id}</span>{run.value.instrument_model ? ` · ${run.value.instrument_model}` : ''} ·
            {run.value.run == null ? 'new' : `run ${run.value.run}`}
            <span class="block truncate font-mono text-xs text-gray-500" title={run.value.folder}>{run.value.folder}</span>
          {:else if run.state === 'error'}<span class="text-red-700">{run.message}</span>{/if}
        {/snippet}
        {@render line('Run', run, runBody)}
        {#snippet samplesBody()}
          {#if roster.state === 'ok'}
            ✓ {roster.value.rows.length} resolve: {#each byStudy as s, i (s.label)}{i ? ', ' : ''}{s.label} ×{s.n}{/each}
          {:else if roster.state === 'refused'}
            <span class="text-red-700">{roster.failure.message}</span>
            <span class="block text-xs text-red-700">
              {roster.failure.problems.slice(0, 5).map((x) => `${x.item_id}: ${x.message}`).join(' · ')}{roster.failure.problems.length > 5 ? ' …' : ''}
            </span>
          {:else if roster.state === 'error'}<span class="text-red-700">{roster.message}</span>{/if}
        {/snippet}
        {@render line('Samples', read.problem ? idle : roster, samplesBody)}
        {#snippet poolBody()}
          {#if pool.state === 'ok'}
            {@const v = pool.value.verdict}
            {#if v.kind === 'new'}new, from <span class="font-mono text-xs">{poolFileName}</span>
            {:else if v.kind === 'same'}pool {v.sequenced_pool_idx} again: adds only what is missing
            {:else}<span class="text-red-700">
                the run already holds these samples ({v.pools.map((p) => `pool ${p.sequenced_pool_idx}: ${p.biosamples}`).join(', ')}); replace that pool instead
              </span>{/if}
          {:else if pool.state === 'error'}<span class="text-red-700">{pool.message}</span>{/if}
        {/snippet}
        {@render line('Pool', pool, poolBody)}
        {#snippet loadsBody()}
          {#if pool.state === 'ok' && loader}
            {#if toLoad === 0}{pool.value.note || 'nothing to load'}
            {:else if loader.perSample}
              <code class="text-xs">{loader.action_id} {loader.action_version}</code> × {toLoad}{pool.value.note ? ` (${pool.value.note})` : ''}
              {#if bams}
                · BAMs {bams.paths.size}/{read!.samples.length}
                {#if bams.missing.length || bams.ambiguous.length}
                  <span class="block text-xs text-red-700">
                    {bams.missing.length ? `no BAM: ${bams.missing.slice(0, 4).join(', ')}` : ''}{bams.ambiguous.length
                      ? ` barcode ambiguous: ${bams.ambiguous.slice(0, 4).join(', ')}`
                      : ''}
                  </span>
                {/if}
              {/if}
            {:else}
              <code class="text-xs">{loader.action_id} {loader.action_version}</code> · one ticket over the pool, {read!.samples.length} samples
            {/if}
          {/if}
        {/snippet}
        {@render line('Loads', pool, loadsBody)}
      </dl>

      {#if err}<p class="text-red-700">{err}</p>{/if}
    {/if}
  </div>
</Modal>
