<script lang="ts">
  // Every sequencing run the viewer can read, newest first: is each one's reads
  // ready, how much passed QC, how far it is into ENA. Above them, charts over
  // time: samples landed (in-house and from ENA), and % passing QC by instrument.
  import { auth } from '$lib/auth.svelte';
  import { loadRuns, refreshRuns, type LoadedRuns } from '$lib/sequencingRuns';
  import { compact, isEnaImportRun, isoDay, pct, READS_STATE_LABEL, type ReadsState } from '$lib/runs';
  import { studyHref } from '$lib/studyRef';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Button from '$lib/ui/Button.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage from '$lib/ui/PanelMessage.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import type { RunRow } from '$lib/sequencingRuns';
  import ReadsStateBadge from '$lib/ui/ReadsStateBadge.svelte';
  import RunQcTrend from '$lib/ui/RunQcTrend.svelte';
  import SamplesOverTime from '$lib/ui/SamplesOverTime.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';

  let data = $state<LoadedRuns | null>(null);
  let err = $state('');
  let progress = $state(0);
  let loading = $state(false);

  async function load(fresh = false) {
    loading = true;
    err = '';
    progress = 0;
    try {
      data = await (fresh ? refreshRuns : loadRuns)((p) => (progress = p));
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }
  let started = false;
  $effect(() => {
    if (!auth.isSet || started) return;
    started = true;
    load();
  });

  // The charts follow the table's filters.
  let shown = $state<RunRow[]>([]);
  const trend = $derived(
    shown
      .filter((r) => r.date && r.run.read_metrics.fraction_passing_quality_filter != null)
      .map((r) => ({
        date: r.date!,
        pct: r.run.read_metrics.fraction_passing_quality_filter! * 100,
        instrument: r.instrument ?? r.run.instrument_model ?? 'unknown',
        label: r.run.instrument_run_id,
        samples: r.run.read_metrics.sample_count
      }))
  );
  // An in-house run lands on the day it was sequenced; an ENA import, which has
  // no run date, on the day it was imported.
  const landings = $derived(
    shown.flatMap((r) => {
      const ena = isEnaImportRun(r.run);
      const date = ena ? new Date(r.run.created_at) : r.date;
      return date ? [{ date, samples: r.run.read_metrics.sample_count, source: ena ? ('ena' as const) : ('inhouse' as const) }] : [];
    })
  );
  const CHARTS = [
    { id: 'samples', label: 'Samples over time' },
    { id: 'qc', label: 'Passing QC' }
  ];
  let chart = $state('samples');

  const columns: Col<RunRow>[] = [
    { name: 'date', label: 'Date', value: (r) => (r.date ? isoDay(r.date) : null) },
    { name: 'run', label: 'Run', value: (r) => r.run.instrument_run_id, cell: runCell },
    { name: 'status', label: 'Status', value: (r) => r.state, cell: statusCell, filter: 'select', filterLabel: (v) => READS_STATE_LABEL[v as ReadsState] ?? v },
    { name: 'passing', label: 'Passing QC', align: 'right', value: (r) => r.run.read_metrics.fraction_passing_quality_filter, cell: passingCell },
    { name: 'samples', label: 'Samples', align: 'right', value: (r) => r.run.read_metrics.sample_count, cell: samplesCell },
    { name: 'reads', label: 'Reads', align: 'right', value: (r) => r.run.read_metrics.raw_read_count_r1r2, cell: readsCell, title: () => 'raw reads' },
    { name: 'ena', label: 'ENA', align: 'right', value: (r) => (r.ena.of ? r.ena.done / r.ena.of : null), cell: enaCell, title: () => 'samples with all four ENA accessions' },
    { name: 'instrument', label: 'Instrument', value: (r) => r.run.instrument_model ?? r.run.platform, cell: instrumentCell },
    { name: 'studies', label: 'Studies', value: (r) => r.studies.map((s) => s.label).join(', '), cell: studiesCell, title: (r) => r.studies.map((s) => s.label).join('\n') },
    { name: 'platform', label: 'Platform', value: (r) => r.run.platform, filter: 'select', hidden: true }
  ];
</script>

{#snippet runCell(r: RunRow)}
  <a class="font-mono text-teal-700 hover:underline" href="/sequencing/run/{r.run.sequencing_run_idx}">{r.run.instrument_run_id}</a>
  {#if isEnaImportRun(r.run)}<span class="ml-1 text-xs text-gray-500">ENA import</span>{/if}
  {#if r.run.retired}<span class="ml-1 text-xs text-amber-700">retired</span>{/if}
{/snippet}
{#snippet statusCell(r: RunRow)}
  <ReadsStateBadge state={r.state} reason={r.pools.map((p) => `Pool ${p.sequenced_pool_idx}: ${p.reason}`).join('\n')} />
{/snippet}
{#snippet passingCell(r: RunRow)}{pct(r.run.read_metrics.fraction_passing_quality_filter)}{/snippet}
{#snippet samplesCell(r: RunRow)}
  {@const m = r.run.read_metrics}
  {m.sample_count}{#if m.samples_zero_reads}<div class="text-xs text-amber-700" title="samples with no reads passing QC">{m.samples_zero_reads} without reads</div>{/if}
{/snippet}
{#snippet readsCell(r: RunRow)}{compact(r.run.read_metrics.raw_read_count_r1r2)}{/snippet}
{#snippet enaCell(r: RunRow)}
  <span class={r.ena.state === 'all' ? 'text-green-700' : r.ena.state === 'partial' ? 'text-amber-700' : 'text-gray-500'}>{r.ena.done}/{r.ena.of}</span>
{/snippet}
{#snippet instrumentCell(r: RunRow)}
  <div class="leading-tight">
    {r.run.instrument_model ?? r.run.platform}{#if r.instrument}<div class="text-xs text-gray-500">{r.instrument}</div>{/if}
  </div>
{/snippet}
{#snippet studiesCell(r: RunRow)}
  <div class="max-w-[14rem] truncate">
    {#each r.studies as s, i (s.study_idx)}{i ? ', ' : ''}<a class="text-teal-700 hover:underline" href={studyHref(s)}>{s.label}</a>{/each}
  </div>
{/snippet}

<PageHeading title="Sequencing" subtitle="Runs you can read, newest first.">
  {#snippet actions()}
    {#if data}
      <Button disabled={loading} onclick={() => load(true)}>Refresh</Button>
    {/if}
  {/snippet}
</PageHeading>

{#if !auth.isSet}
  <LoginPrompt what="view sequencing runs" />
{:else if loading}
  <Card><Spinner label="Loading runs…" {progress} /></Card>
{:else if err}
  <Card><PanelMessage tone="error">{err}</PanelMessage></Card>
{:else if data}
  <div class="space-y-6">
    {#if landings.length}
      <Card bodyClass="">
        <div class="border-b border-gray-200 px-4 sm:px-6"><Tabs tabs={CHARTS} bind:active={chart} label="Charts" /></div>
        <div class="px-4 py-4 sm:px-6">
          {#if chart === 'samples'}
            <SamplesOverTime {landings} />
          {:else if trend.length > 1}
            <RunQcTrend points={trend} />
          {:else}
            <p class="text-sm text-gray-500">Too few runs with read counts to plot.</p>
          {/if}
        </div>
      </Card>
    {/if}

    <Card bodyClass="">
      <Grid {columns} rows={data.runs} bind:visibleRows={shown} searchPlaceholder="Filter runs…" columnMenu={false} empty="No runs." />
    </Card>

    {#if data.unreadable || data.failed.length}
      <p class="text-xs text-gray-500">
        {#if data.unreadable}{data.unreadable} runs hidden: a run reads only for its creator and wet-lab admins.{/if}
        {#if data.failed.length}<span class="text-red-700">Not loaded: {data.failed.join('; ')}</span>{/if}
      </p>
    {/if}
  </div>
{/if}
