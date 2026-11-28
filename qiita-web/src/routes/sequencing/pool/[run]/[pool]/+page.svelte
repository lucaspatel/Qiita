<script lang="ts">
  // One sequenced pool: whether its reads are ready, its read totals, the samples
  // that need a look, and every sample's counts. The per-sample reads are
  // wet_lab_admin+; without them the page keeps the pool's totals.
  import { page } from '$app/state';
  import { auth } from '$lib/auth.svelte';
  import {
    api,
    type PoolCompletion,
    type PoolExceptionFlag,
    type PoolExceptions,
    type PoolQcReport,
    type PoolWorkTicketSummary,
    type SequencedPool
  } from '$lib/api';
  import { compact, enaState, pct, readsState } from '$lib/runs';
  import { humanize } from '$lib/utils';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import PrincipalName from '$lib/ui/PrincipalName.svelte';
  import ReadsStateBadge from '$lib/ui/ReadsStateBadge.svelte';
  import ReadFunnel from '$lib/ui/ReadFunnel.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import SpikeIn from '$lib/ui/SpikeIn.svelte';
  import { loadSpikeIn, syndnaMasks, type SpikeData } from '$lib/spikeinLoad';

  const run = $derived(Number(page.params.run));
  const pool = $derived(Number(page.params.pool));

  let info = $state<SequencedPool | null>(null);
  let completion = $state<PoolCompletion | null>(null);
  let tickets = $state<PoolWorkTicketSummary | null>(null);
  let exceptions = $state<PoolExceptions | null>(null);
  let qc = $state<PoolQcReport | null>(null);
  let samples = $state<Record<string, unknown>[] | null>(null);
  /** Why the per-sample reads are missing, when they are. */
  let perSampleNote = $state('');
  /** Under the pool's newest SynDNA mask; null when none counted SynDNA, a string when
   *  the counts failed to load. */
  let spike = $state<SpikeData | string | null | undefined>(undefined);
  let err = $state('');
  let loading = $state(false);
  let loadedKey = '';

  $effect(() => {
    const key = `${run}:${pool}`;
    if (!auth.isSet || key === loadedKey) return;
    loadedKey = key;
    load(run, pool);
    loadSpike(run, pool);
  });

  async function loadSpike(r: number, p: number) {
    spike = undefined;
    const [m] = await syndnaMasks([{ run: r, pool: p }]);
    spike = m ? await loadSpikeIn(m.mask_idx, { pools: [{ run: r, pool: p }] }).catch((e) => String(e)) : null;
  }

  async function load(r: number, p: number) {
    loading = true;
    err = '';
    perSampleNote = '';
    const [i, c, t, e, q, s] = await Promise.all([
      api.pool(r, p),
      api.poolCompletion(r, p),
      api.poolTicketSummary(r, p),
      api.poolExceptions(r, p),
      api.poolQcReport(r, p),
      api.poolSamples(r, p)
    ]);
    loading = false;
    if (!i.ok) {
      err = i.status === 403 ? 'You need to have created this run, or be a wet-lab admin, to view it.' : errorText(i);
      return;
    }
    info = i.data;
    completion = c.ok ? c.data : null;
    tickets = t.ok ? t.data : null;
    exceptions = e.ok ? e.data : null;
    qc = q.ok ? q.data : null;
    samples = s.ok
      ? [...s.data.samples]
          .sort((a, b) => Number(a.sequenced_pool_item_id) - Number(b.sequenced_pool_item_id) || a.sequenced_pool_item_id.localeCompare(b.sequenced_pool_item_id))
          .map((x) => ({
          item: x.sequenced_pool_item_id,
          biosample: x.biosample_accession ?? '',
          raw: x.raw_read_count_r1r2,
          biological: x.biological_read_count_r1r2,
          passing_qc: x.quality_filtered_read_count_r1r2,
          '%_passing': x.fraction_passing_quality_filter == null ? null : +(x.fraction_passing_quality_filter * 100).toFixed(1),
          ena_run: x.ena_run_accession ?? ''
        }))
      : null;
    if (!s.ok) perSampleNote = s.status === 403 ? 'Per-sample detail is for wet-lab admins.' : `Samples: HTTP ${s.status}`;
  }

  const st = $derived(completion ? readsState(completion) : null);
  const ena = $derived(info ? enaState(info.read_metrics) : null);

  // The per-sample buckets, in the order worth reading.
  const buckets = $derived(
    completion
      ? ([
          ['masked', completion.samples_completed, 'bg-green-500'],
          ['masking', completion.samples_in_flight, 'bg-yellow-400'],
          ['failed', completion.samples_failed, 'bg-red-500'],
          ['empty well', completion.samples_no_data, 'bg-gray-300'],
          ['withdrawn', completion.samples_invalidated, 'bg-orange-400'],
          ['cancelled', completion.samples_cancelled, 'bg-gray-400'],
          ['not submitted', completion.samples_not_submitted, 'bg-gray-200']
        ] as const)
      : []
  );
  const share = (n: number) => (completion?.sample_count ? (n / completion.sample_count) * 100 : 0);

  const FLAG_LABEL: Record<PoolExceptionFlag, string> = {
    unprocessed: 'not processed',
    no_reads: 'no reads passing QC',
    failed_ticket: 'masking failed',
    missing_biosample_accession: 'no BioSample',
    missing_ena_sample_accession: 'no ENA sample',
    missing_ena_experiment_accession: 'no ENA experiment',
    missing_ena_run_accession: 'no ENA run'
  };
  const SEVERE = new Set<PoolExceptionFlag>(['no_reads', 'failed_ticket', 'unprocessed']);
  // Read problems are listed; samples missing only accessions are counted, and
  // listed on request (on an unsubmitted pool that is every sample).
  const readProblems = $derived((exceptions?.samples ?? []).filter((x) => x.flags.some((f) => SEVERE.has(f))));
  const accessionOnly = $derived((exceptions?.samples ?? []).filter((x) => !x.flags.some((f) => SEVERE.has(f))));
  type Problem = (typeof readProblems)[number];
  const problemCols: Col<Problem>[] = [
    { name: 'biosample_accession', label: 'BioSample', mono: true },
    { name: 'quality_filtered_read_count_r1r2', label: 'Passing QC', align: 'right', cell: passingQcCell },
    { name: 'flags', label: 'Issues', value: (x) => x.flags.map((f) => FLAG_LABEL[f] ?? humanize(f)).join(', '), cell: flagsCell }
  ];
  const missingCounts = $derived(
    Object.entries(
      (exceptions?.samples ?? [])
        .flatMap((x) => x.flags.filter((f) => !SEVERE.has(f)))
        .reduce<Record<string, number>>((m, f) => ((m[f] = (m[f] ?? 0) + 1), m), {})
    )
  );
  let showAccessionOnly = $state(false);

  const columns: Col<Record<string, unknown>>[] = [
    { name: 'item', label: 'Item' },
    { name: 'biosample', label: 'BioSample' },
    { name: 'raw', label: 'Raw', align: 'right' },
    { name: 'biological', label: 'Biological', align: 'right' },
    { name: 'passing_qc', label: 'Passing QC', align: 'right' },
    { name: '%_passing', label: '% passing', align: 'right' },
    { name: 'ena_run', label: 'ENA run' }
  ];
</script>

{#snippet passingQcCell(x: Problem)}{compact(x.quality_filtered_read_count_r1r2)}{/snippet}
{#snippet flagsCell(x: Problem)}
  <div class="flex flex-wrap gap-1">
    {#each x.flags as f (f)}
      <Badge tone={SEVERE.has(f) ? 'red' : 'gray'}>{FLAG_LABEL[f] ?? humanize(f)}</Badge>
    {/each}
  </div>
{/snippet}

<PageHeading title="Pool #{pool}" subtitle="Sequencing run">
  {#snippet actions()}
    <TextLink href="/sequencing/run/{run}" class="min-h-6 text-sm">← Run #{run}</TextLink>
  {/snippet}
</PageHeading>

{#if !auth.isSet}
  <LoginPrompt what="view this pool" />
{:else if loading}
  <Card><Spinner label="Loading pool…" /></Card>
{:else if err}
  <Card><PanelMessage tone="error">{err}</PanelMessage></Card>
{:else if info}
  <div class="space-y-6">
    <div class="grid gap-6 lg:grid-cols-2">
      <Card title="Reads">
        {#snippet actions()}
          <ReadsStateBadge state={st?.state ?? null} reason={st?.reason ?? ''} />
        {/snippet}
        {#if st}<p class="mb-3 text-sm text-gray-600">{st.reason}</p>{/if}
        {#if completion}
          <div class="flex h-2 w-full overflow-hidden rounded-full bg-gray-100">
            {#each buckets as [label, n, colour] (label)}
              {#if n > 0}<div class={colour} style="width:{share(n)}%" title="{n} {label}"></div>{/if}
            {/each}
          </div>
          <dl class="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3">
            {#each buckets as [label, n, colour] (label)}
              {#if n}
                <div class="flex items-center gap-2 text-sm">
                  <dt class="flex items-center gap-2 text-gray-500"><span class="size-2.5 shrink-0 rounded-full {colour}"></span>{label}</dt>
                  <dd class="ml-auto font-medium text-gray-900 tabular-nums">{n}</dd>
                </div>
              {/if}
            {/each}
          </dl>
          {#if completion.demux_state !== 'not_submitted'}
            <p class="mt-2 text-xs text-gray-500">Demultiplexing: {completion.demux_state.replace('_', ' ')}</p>
          {/if}
        {/if}
        <div class="mt-5"><ReadFunnel metrics={info.read_metrics} /></div>
      </Card>

      <Card title="Pool">
        <DescList layout="grid">
          <DescItem label="Sample sheet" mono>{info.run_preflight_filename ?? '—'}</DescItem>
          <DescItem label="Samples">
            <span class="tabular-nums">
              {info.read_metrics.sample_count}{#if info.read_metrics.samples_zero_reads}<span class="text-amber-700"
                  >, {info.read_metrics.samples_zero_reads} with no reads passing QC</span
                >{/if}
            </span>
          </DescItem>
          <DescItem label="Passing QC"><span class="tabular-nums">{pct(info.read_metrics.fraction_passing_quality_filter)}</span></DescItem>
          {#if ena}
            <DescItem label="ENA">
              <span class="tabular-nums {ena.state === 'all' ? 'text-green-700' : ena.state === 'partial' ? 'text-amber-700' : 'text-gray-500'}">
                {ena.done} of {ena.of} samples submitted
              </span>
            </DescItem>
          {/if}
          {#if tickets}
            {@const live = Object.entries(tickets.ticket_state_counts).filter(([, n]) => n)}
            <DescItem label="Masking jobs">
              <span class="tabular-nums">{live.map(([s, n]) => `${n} ${s.replace('_', ' ')}`).join(', ') || 'none'}</span>
            </DescItem>
          {/if}
          <DescItem label="Created by"><PrincipalName idx={info.created_by_idx} /></DescItem>
        </DescList>
      </Card>
    </div>

    {#if exceptions}
      <Card title="Samples to look at" bodyClass="">
        {#if !exceptions.count}
          <p class="px-4 py-4 text-sm text-gray-500 sm:px-6">None: every sample has reads and all its accessions.</p>
        {:else}
          <div class="space-y-1 px-4 py-3 text-sm sm:px-6">
            <p class={readProblems.length ? 'text-red-700' : 'text-gray-500'}>
              {readProblems.length ? `${readProblems.length} with a read problem.` : 'No read problems.'}
            </p>
            {#if missingCounts.length}
              <p class="text-gray-600">
                Missing accessions: {missingCounts.map(([f, n]) => `${FLAG_LABEL[f as PoolExceptionFlag] ?? humanize(f)} (${n})`).join(', ')}.
                {#if accessionOnly.length}
                  <TextLink class="ml-1" onclick={() => (showAccessionOnly = !showAccessionOnly)}
                    >{showAccessionOnly ? 'Hide' : 'List'} the {accessionOnly.length} samples with only these</TextLink
                  >
                {/if}
              </p>
            {/if}
          </div>
          {#if readProblems.length || showAccessionOnly}
            <div class="border-t border-gray-100">
              <Grid
                columns={problemCols}
                rows={showAccessionOnly ? [...readProblems, ...accessionOnly] : readProblems}
                height="24rem"
                compact
                search={false}
                count={false}
                columnMenu={false}
              />
            </div>
          {/if}
        {/if}
      </Card>
    {/if}

    {#if spike}
      <Card title="Spike-in">
        {#if typeof spike === 'string'}
          <Alert tone="warn">{spike}</Alert>
        {:else}
          <SpikeIn data={spike} compact />
        {/if}
      </Card>
    {/if}

    {#if qc}
      <Card title="QC report">
        {#if qc.samples_with_qc_report === 0}
          <p class="text-sm text-gray-500">No sample in this pool has a stored QC report yet.</p>
        {:else}
          {@const raw = qc.merged.raw}
          <p class="text-sm text-gray-600">
            {qc.samples_with_qc_report} of {qc.sample_count} samples reported.
            {#if raw?.mates.r1}
              Mean quality {raw.mates.r1.mean_quality?.toFixed(1) ?? '—'}, GC {raw.mates.r1.gc_content != null
                ? (raw.mates.r1.gc_content * 100).toFixed(1) + '%'
                : '—'}, mean length {raw.mates.r1.mean_length?.toFixed(0) ?? '—'}.
            {/if}
          </p>
        {/if}
      </Card>
    {/if}

    {#if samples}
      <Card title="Samples ({samples.length})" bodyClass="">
        <Grid {columns} rows={samples} searchPlaceholder="Filter samples…" pageSize={25} pinFirst />
      </Card>
    {:else if perSampleNote}
      <p class="text-xs text-gray-500">{perSampleNote}</p>
    {/if}
  </div>
{/if}
