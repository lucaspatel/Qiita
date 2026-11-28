<script lang="ts">
  // One sequencing run: what it is, its read totals, and each pool's state.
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
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';

  const runIdx = $derived(Number(page.params.run));

  type PoolView = { pool: SequencedPool; completion: PoolCompletion | null; studies: StudyRef[] };
  const poolCols: Col<PoolView>[] = [
    { name: 'pool', label: 'Pool', value: (v) => v.pool.sequenced_pool_idx, cell: poolCell },
    { name: 'sheet', label: 'Sample sheet', value: (v) => v.pool.run_preflight_filename, mono: true, cell: sheetCell },
    { name: 'studies', label: 'Studies', value: (v) => v.studies.map((s) => s.label).join(', '), cell: studiesCell, wrap: true },
    { name: 'samples', label: 'Samples', align: 'right', value: (v) => v.pool.read_metrics.sample_count },
    { name: 'reads', label: 'Reads', align: 'right', value: (v) => v.pool.read_metrics.raw_read_count_r1r2, cell: readsCell },
    { name: 'passing', label: 'Passing QC', align: 'right', value: (v) => v.pool.read_metrics.fraction_passing_quality_filter, cell: passingCell },
    { name: 'status', label: 'Status', value: (v) => (v.completion ? readsState(v.completion)?.state : null), cell: statusCell },
    { name: 'ena', label: 'ENA', value: (v) => enaState(v.pool.read_metrics).done, cell: enaCell }
  ];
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
        const [d, c] = await Promise.all([api.pool(idx, s.sequenced_pool_idx), api.poolCompletion(idx, s.sequenced_pool_idx)]);
        return {
          pool: d.ok ? d.data : { ...s, read_metrics: r.data.read_metrics },
          completion: c.ok ? c.data : null,
          studies: []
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

{#snippet poolCell(v: PoolView)}
  <a class="font-medium text-teal-700 hover:underline" href="/sequencing/pool/{runIdx}/{v.pool.sequenced_pool_idx}">Pool #{v.pool.sequenced_pool_idx}</a>
{/snippet}
{#snippet sheetCell(v: PoolView)}
  <div class="max-w-xs truncate text-gray-600" title={v.pool.run_preflight_filename ?? ''}>{v.pool.run_preflight_filename ?? '—'}</div>
{/snippet}
{#snippet studiesCell(v: PoolView)}
  {#each v.studies as s, i (s.study_idx)}{i ? ', ' : ''}<a class="text-teal-700 hover:underline" href={studyHref(s)}>{s.label}</a>{:else}<span class="text-gray-500">—</span>{/each}
{/snippet}
{#snippet readsCell(v: PoolView)}{compact(v.pool.read_metrics.raw_read_count_r1r2)}{/snippet}
{#snippet passingCell(v: PoolView)}{pct(v.pool.read_metrics.fraction_passing_quality_filter)}{/snippet}
{#snippet statusCell(v: PoolView)}
  {@const st = v.completion ? readsState(v.completion) : null}
  <ReadsStateBadge state={st?.state ?? null} reason={st?.reason ?? 'Status unavailable.'} />
{/snippet}
{#snippet enaCell(v: PoolView)}
  {@const pe = enaState(v.pool.read_metrics)}
  <span class="tabular-nums {pe.state === 'all' ? 'text-green-700' : pe.state === 'partial' ? 'text-amber-700' : 'text-gray-500'}">{pe.done}/{pe.of}</span>
{/snippet}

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

    <Card title="Pools" bodyClass="">
      <Grid columns={poolCols} rows={pools} search={false} count={false} columnMenu={false} />
    </Card>
  </div>
{/if}
