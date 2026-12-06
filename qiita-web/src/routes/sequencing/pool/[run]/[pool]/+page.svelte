<script lang="ts">
  // One sequenced pool's QC: reads per sample against the blanks, the samples worth a
  // look, and FastQC per sample from the stored QC reports (`?sample=<item id>` opens
  // one). The per-sample detail is wet_lab_admin+; without it the page keeps the pool.
  import { page } from '$app/state';
  import { auth } from '$lib/auth.svelte';
  import { api, type PoolQcReport, type SequencedPool } from '$lib/api';
  import { pct } from '$lib/runs';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import PrincipalName from '$lib/ui/PrincipalName.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import SpikeIn from '$lib/ui/SpikeIn.svelte';
  import PoolGlance from '$lib/fastqc/PoolGlance.svelte';
  import SampleTable from '$lib/fastqc/SampleTable.svelte';
  import SampleReport from '$lib/fastqc/SampleReport.svelte';
  import { MODULES, buildRows, isBlank, parseReport, type Dot, type Point, type PoolSample, type QcReport, type View } from '$lib/fastqc/report';
  import { loadSpikeIn, syndnaMasks, type SpikeData } from '$lib/spikeinLoad';

  const run = $derived(Number(page.params.run));
  const pool = $derived(Number(page.params.pool));
  const selected = $derived(page.url.searchParams.get('sample'));

  type Member = {
    item: string;
    biosample: string | null;
    blank: boolean;
    passingQc: number | null;
    reports: Record<Point, QcReport | null>;
    error?: string;
  };

  let info = $state<SequencedPool | null>(null);
  let qc = $state<PoolQcReport | null>(null);
  let members = $state<Member[] | null>(null);
  let amplicon = $state(false);
  /** Why the per-sample detail is missing, when it is. */
  let perSampleNote = $state('');
  /** Under the pool's newest SynDNA mask; null when none counted SynDNA, a string when
   *  the counts failed to load. */
  let spike = $state<SpikeData | string | null | undefined>(undefined);
  let err = $state('');
  let loading = $state(false);
  let loadedKey = '';
  let point = $state<Point>('raw');
  let view = $state<View>('both');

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

  /** Whether the pool's library is an amplicon, by its first sample's prep protocol. */
  async function loadAmplicon(sequencedSampleIdx: number) {
    const [s, protocols] = await Promise.all([api.sequencedSample(sequencedSampleIdx), api.prepProtocols()]);
    amplicon = s.ok && protocols.ok ? /amplicon/.test(protocols.data.find((p) => p.prep_protocol_idx === s.data.prep_protocol_idx)?.name ?? '') : false;
  }

  async function load(r: number, p: number) {
    loading = true;
    err = '';
    perSampleNote = '';
    amplicon = false;
    point = 'raw';
    const [i, q, s] = await Promise.all([api.pool(r, p), api.poolQcReport(r, p), api.poolSamples(r, p)]);
    loading = false;
    if (!i.ok) {
      err = i.status === 403 ? 'You need to have created this run, or be a wet-lab admin, to view it.' : errorText(i);
      return;
    }
    info = i.data;
    qc = q.ok ? q.data : null;
    if (!s.ok) {
      members = null;
      perSampleNote = s.status === 403 ? 'Per-sample QC is for wet-lab admins.' : `Samples: HTTP ${s.status}`;
      return;
    }
    const byItem = new Map((qc?.samples ?? []).map((x) => [x.sequenced_pool_item_id, x]));
    members = s.data.samples.map((x): Member => {
      const stored = byItem.get(x.sequenced_pool_item_id);
      const m: Member = {
        item: x.sequenced_pool_item_id,
        biosample: x.biosample_accession,
        blank: isBlank(x),
        passingQc: x.quality_filtered_read_count_r1r2,
        reports: { raw: null, filtered: null }
      };
      try {
        m.reports.raw = stored?.raw_qc_report ? parseReport(stored.raw_qc_report) : null;
        m.reports.filtered = stored?.filtered_qc_report ? parseReport(stored.filtered_qc_report) : null;
      } catch (e) {
        m.error = `QC report unreadable: ${e instanceof Error ? e.message : String(e)}`;
      }
      return m;
    });
    if (s.data.samples.length) loadAmplicon(s.data.samples[0].sequenced_sample_idx);
  }

  const hasFiltered = $derived(!!members?.some((m) => m.reports.filtered));
  const samples = $derived<PoolSample[]>(
    (members ?? []).map((m) => ({ item: m.item, biosample: m.biosample, blank: m.blank, report: m.reports[point], error: m.error }))
  );
  const rows = $derived(buildRows(samples, view, amplicon));
  // Read pairs from the reports at this point; the roster's passing-QC counts when no
  // sample has one.
  const fromReports = $derived(samples.some((s) => s.report));
  const dots = $derived<Dot[]>(
    (members ?? []).flatMap((m) => {
      const reads = fromReports ? (m.reports[point]?.readPairs ?? null) : m.passingQc;
      return reads == null ? [] : [{ item: m.item, blank: m.blank, reads, passingQc: m.passingQc }];
    })
  );
  const href = (item: string) => `?sample=${encodeURIComponent(item)}`;
  const open = $derived(selected == null ? null : (rows.find((r) => r.item === selected) ?? null));
  const NO_DATA = MODULES.filter((m) => !m.client).map((m) => m.name);
</script>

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
    {#if selected != null}
      <TextLink href="?" class="text-sm">← All samples</TextLink>
      {#if open?.report}
        {#key `${open.item}:${point}:${view}`}
          <SampleReport item={open.item} biosample={open.biosample} blank={open.blank} report={open.report} {point} {view} {amplicon} />
        {/key}
      {:else}
        <Card><p class="text-sm text-gray-500">{open ? (open.error ?? `No ${point} QC report for ${open.item}.`) : `No sample ${selected} in this pool.`}</p></Card>
      {/if}
    {:else}
      <Card>
        <DescList layout="grid">
          <DescItem label="Sample sheet" mono>{info.run_preflight_filename ?? '—'}</DescItem>
          <DescItem label="Created by"><PrincipalName idx={info.created_by_idx} /></DescItem>
          <DescItem label="Passing QC"><span class="tabular-nums">{pct(info.read_metrics.fraction_passing_quality_filter)}</span></DescItem>
          {#if qc}
            <DescItem label="QC reports"><span class="tabular-nums">{qc.samples_with_qc_report} of {qc.sample_count} samples</span></DescItem>
          {/if}
        </DescList>
      </Card>

      {#if members}
        {#if hasFiltered}
          <div class="flex items-center gap-2 text-sm text-gray-600">
            Reads
            <SegmentedControl
              label="Reads"
              size="xs"
              bind:value={point}
              options={[
                { value: 'raw', label: 'Raw' },
                { value: 'filtered', label: 'Filtered' }
              ]}
            />
          </div>
        {/if}
        <PoolGlance
          {dots}
          what={fromReports ? `Read pairs per sample${hasFiltered ? ` (${point})` : ''}` : 'Reads passing QC per sample'}
          unit={fromReports ? 'pairs' : 'reads'}
          missing={members.length - dots.length}
          {href}
        />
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

      {#if members}
        <Card title="FastQC ({members.length})" bodyClass="">
          {#snippet actions()}
            <SegmentedControl
              label="Mates"
              size="xs"
              bind:value={view}
              options={[
                { value: 'both', label: 'R1+R2' },
                { value: 'r1', label: 'R1' },
                { value: 'r2', label: 'R2' }
              ]}
            />
          {/snippet}
          <SampleTable {rows} {view} {amplicon} {href} />
        </Card>
        <div class="rounded-lg border border-dashed border-gray-300 px-4 py-3 text-xs text-gray-500 sm:px-6">
          <p class="font-medium text-gray-600">No data yet</p>
          <p class="mt-0.5">{NO_DATA.join(' · ')}. Needs the QC report job extended.</p>
        </div>
      {:else if perSampleNote}
        <p class="text-xs text-gray-500">{perSampleNote}</p>
      {/if}
    {/if}
  </div>
{/if}
