<script lang="ts">
  // One sequencing run: what it is, its read totals, and each pool's state, with its
  // reads per sample and depth problems from the pool's sample list (the QC reports
  // are several times its size, too much to fetch for every pool).
  import { page } from '$app/state';
  import { auth } from '$lib/auth.svelte';
  import { api, type PoolCompletion, type SequencedPool, type SequencingRun } from '$lib/api';
  import { compact, enaState, instrumentOf, isEnaImportRun, isoDay, pct, readsState, runDate } from '$lib/runs';
  import { loadRuns, peekRuns, type StudyRef } from '$lib/sequencingRuns';
  import { studyHref } from '$lib/studyRef';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import PrincipalName from '$lib/ui/PrincipalName.svelte';
  import ReadsStateBadge from '$lib/ui/ReadsStateBadge.svelte';
  import ReadFunnel from '$lib/ui/ReadFunnel.svelte';
  import ReadsPerSample from '$lib/fastqc/ReadsPerSample.svelte';
  import { depthSummary, isBlank, sampleMedian, type Counted, type Dot } from '$lib/fastqc/report';

  const runIdx = $derived(Number(page.params.run));

  type PoolView = {
    pool: SequencedPool;
    completion: PoolCompletion | null;
    studies: StudyRef[];
    /** Raw reads per sample; null when the sample list is out of reach. */
    counted: (Counted & { item: string })[] | null;
  };
  let run = $state<SequencingRun | null>(null);
  let pools = $state<PoolView[]>([]);
  let err = $state('');
  let loading = $state(false);
  let loadedKey = -1;

  $effect(() => {
    if (!auth.isSet || runIdx === loadedKey) return;
    loadedKey = runIdx;
    load(runIdx);
  });

  async function load(idx: number) {
    loading = true;
    err = '';
    run = null;
    pools = [];
    const [r, p] = await Promise.all([api.sequencingRun(idx), api.runPools(idx)]);
    if (!r.ok || !p.ok) {
      const bad = !r.ok ? r : (p as Extract<typeof p, { ok: false }>);
      err = bad.status === 403 ? 'You need to have created this run, or be a wet-lab admin, to view it.' : errorText(bad);
      loading = false;
      return;
    }
    run = r.data;
    pools = await Promise.all(
      p.data.sequenced_pool.map(async (s): Promise<PoolView> => {
        const [d, c, l] = await Promise.all([
          api.pool(idx, s.sequenced_pool_idx),
          api.poolCompletion(idx, s.sequenced_pool_idx),
          api.poolSamples(idx, s.sequenced_pool_idx)
        ]);
        return {
          pool: d.ok ? d.data : { ...s, read_metrics: r.data.read_metrics },
          completion: c.ok ? c.data : null,
          studies: [],
          counted: l.ok
            ? l.data.samples.map((x) => ({
                item: x.sequenced_pool_item_id,
                blank: isBlank(x),
                reads: x.raw_read_count_r1r2,
                passingQc: x.quality_filtered_read_count_r1r2
              }))
            : null
        };
      })
    );
    loading = false;
    // Which studies each pool holds comes only from walking the studies (no route
    // goes from a pool to its studies); the runs list does that walk, once.
    const known = await (peekRuns() ?? loadRuns()).catch(() => null);
    if (idx !== runIdx || !known) return;
    const studiesOf = new Map(
      (known.runs.find((x) => x.run.sequencing_run_idx === idx)?.pools ?? []).map((x) => [x.sequenced_pool_idx, x.studies])
    );
    pools = pools.map((v) => ({ ...v, studies: studiesOf.get(v.pool.sequenced_pool_idx) ?? [] }));
  }

  const ena = $derived(run ? enaState(run.read_metrics) : null);
  const facts = $derived(
    run
      ? ([
          ['Run ID', run.instrument_run_id],
          ['Platform', run.platform],
          ['Instrument', [run.instrument_model, instrumentOf(run)].filter(Boolean).join(' · ') || '—'],
          ['Sequenced', isoDay(runDate(run)) + (run.run_performed_at ? '' : ' (from the run ID)')],
          ['Registered', isoDay(new Date(run.created_at))]
        ] as const)
      : []
  );
</script>

<PageHeading title={run ? run.instrument_run_id : `Run #${runIdx}`} subtitle="Sequencing run" />

{#if !auth.isSet}
  <LoginPrompt what="view this run" />
{:else if loading}
  <Card><Spinner label="Loading run…" /></Card>
{:else if err}
  <Card><PanelMessage tone="error">{err}</PanelMessage></Card>
{:else if run && ena}
  {@const m = run.read_metrics}
  <div class="space-y-6">
    {#if isEnaImportRun(run)}
      <Alert>An ENA import's stand-in run: its reads came from ENA, not off an instrument here.</Alert>
    {/if}
    {#if run.retired}
      <Alert tone="warn">
        Retired {isoDay(run.retired_at ? new Date(run.retired_at) : null)}{run.retire_reason ? `: ${run.retire_reason}` : ''}.
      </Alert>
    {/if}

    <div class="grid gap-6 lg:grid-cols-2">
      <Card title="Run">
        <DescList layout="grid">
          {#each facts as [k, v] (k)}
            <DescItem label={k} mono={k === 'Run ID'}>{v}</DescItem>
          {/each}
          <DescItem label="Created by"><PrincipalName idx={run.created_by_idx} /></DescItem>
        </DescList>
      </Card>
      <Card title="Reads">
        <ReadFunnel metrics={m} />
        <DescList layout="grid" class="mt-4">
          <DescItem label="Samples">
            <span class="tabular-nums">
              {m.samples_with_reads} with reads{#if m.samples_zero_reads}<span class="text-amber-700"
                  >, {m.samples_zero_reads} with none passing QC</span
                >{/if}{#if m.samples_unprocessed}<span class="text-gray-500">, {m.samples_unprocessed} not yet processed</span>{/if}
            </span>
          </DescItem>
          <DescItem label="ENA">
            <span class="tabular-nums {ena.state === 'all' ? 'text-green-700' : ena.state === 'partial' ? 'text-amber-700' : 'text-gray-500'}">
              {ena.done} of {ena.of} samples submitted
            </span>
          </DescItem>
        </DescList>
      </Card>
    </div>

    <Card title="Pools ({pools.length})" bodyClass="">
      <ul class="divide-y divide-gray-100">
        {#each pools as v (v.pool.sequenced_pool_idx)}
          {@const pm = v.pool.read_metrics}
          {@const st = v.completion ? readsState(v.completion) : null}
          {@const pe = enaState(pm)}
          {@const why = v.counted ? depthSummary(v.counted) : null}
          {@const dots = (v.counted ?? []).flatMap((c): Dot[] => (c.reads == null ? [] : [{ item: c.item, label: c.item, blank: c.blank, reads: c.reads }]))}
          <li class="px-4 py-3 sm:px-6">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <a class="font-medium text-teal-700 hover:underline" href="/sequencing/pool/{runIdx}/{v.pool.sequenced_pool_idx}">Pool #{v.pool.sequenced_pool_idx}</a>
              {#if why}<span class="text-sm {why === 'OK' ? 'text-green-700' : why === 'No counts yet' ? 'text-gray-500' : 'text-amber-800'}" data-testid="pool-qc">{why}</span>{/if}
              <span class="ml-auto"><ReadsStateBadge state={st?.state ?? null} reason={st?.reason ?? 'Status unavailable.'} /></span>
            </div>
            {#if dots.length}
              <div class="mt-1"><ReadsPerSample {dots} median={sampleMedian(v.counted ?? [])} label="Pool #{v.pool.sequenced_pool_idx}: reads per sample, log scale" compact /></div>
            {/if}
            <p class="mt-1 text-xs [overflow-wrap:anywhere] text-gray-500">
              <span class="font-mono">{v.pool.run_preflight_filename ?? 'No sample sheet'}</span>
              {#each v.studies as s (s.study_idx)} · <a class="text-teal-700 underline" href={studyHref(s)}>{s.label}</a>{/each}
              · <span class="tabular-nums"
                >{pm.sample_count} samples{#if pm.raw_read_count_r1r2 != null}
                  {" · "}{compact(pm.raw_read_count_r1r2)} reads{/if}{#if pm.fraction_passing_quality_filter != null}
                  {" · "}{pct(pm.fraction_passing_quality_filter)} pass QC{/if}</span
              >
              · ENA <span class="tabular-nums {pe.state === 'all' ? 'text-green-700' : pe.state === 'partial' ? 'text-amber-700' : ''}">{pe.done}/{pe.of}</span>
            </p>
          </li>
        {:else}
          <li class="px-4 py-3 text-sm text-gray-500 sm:px-6">No pools.</li>
        {/each}
      </ul>
    </Card>
  </div>
{/if}
