<script lang="ts">
  // One sequenced pool's QC: reads per sample against the blanks, the library plate by
  // each sample's verdict (from the sample sheet's wells), then every sample's
  // depth and FastQC calls, worst first, from the stored QC reports (`?sample=<item id>`
  // opens one). The per-sample detail is wet_lab_admin+; without it the page keeps the
  // pool.
  import { page } from '$app/state';
  import { auth } from '$lib/auth.svelte';
  import { api, type SequencedPool } from '$lib/api';
  import { compact, pct } from '$lib/runs';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import PrincipalName from '$lib/ui/PrincipalName.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import SpikeIn from '$lib/ui/SpikeIn.svelte';
  import ReadsPerSample from '$lib/fastqc/ReadsPerSample.svelte';
  import SampleTable from '$lib/fastqc/SampleTable.svelte';
  import PoolPlate from '$lib/fastqc/PoolPlate.svelte';
  import SampleReport from '$lib/fastqc/SampleReport.svelte';
  import {
    DEPTH,
    LOOK_SHARE,
    MODULES,
    buildRows,
    glance,
    isBlank,
    nameOf,
    placeOf,
    parseReport,
    poolGcRefs,
    type Dot,
    type Point,
    type PoolSample,
    type QcReport,
    type View
  } from '$lib/fastqc/report';
  import { loadSpikeIn, syndnaMasks, type SpikeData } from '$lib/spikeinLoad';

  const run = $derived(Number(page.params.run));
  const pool = $derived(Number(page.params.pool));
  const selected = $derived(page.url.searchParams.get('sample'));

  type Member = {
    item: string;
    biosampleIdx: number;
    blank: boolean;
    passingQc: number | null;
    plate: string | null;
    well: string | null;
    prepped: string | null;
    reports: Record<Point, QcReport | null>;
    error?: string;
  };

  let info = $state<SequencedPool | null>(null);
  let members = $state<Member[] | null>(null);
  /** Each member's matrix tube barcode, by item id, as the biosamples load. */
  let tubes = $state<Record<string, string | null>>({});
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
  async function isAmplicon(sequencedSampleIdx: number) {
    const [s, protocols] = await Promise.all([api.sequencedSample(sequencedSampleIdx), api.prepProtocols()]);
    return s.ok && protocols.ok ? /amplicon/.test(protocols.data.find((p) => p.prep_protocol_idx === s.data.prep_protocol_idx)?.name ?? '') : false;
  }

  /** The tube barcodes the bench reads, eight biosamples at a time. */
  async function loadTubes(key: string, list: Member[]) {
    for (let k = 0; k < list.length; k += 8) {
      const got = await Promise.all(list.slice(k, k + 8).map(async (m) => [m.item, await api.biosample(m.biosampleIdx)] as const));
      if (key !== loadedKey) return;
      tubes = { ...tubes, ...Object.fromEntries(got.map(([item, b]) => [item, b.ok ? b.data.matrix_tube_id : null])) };
    }
  }

  async function load(r: number, p: number) {
    loading = true;
    err = '';
    perSampleNote = '';
    amplicon = false;
    tubes = {};
    point = 'raw';
    const [i, q, s] = await Promise.all([api.pool(r, p), api.poolQcReport(r, p), api.poolSamples(r, p)]);
    if (!i.ok) {
      loading = false;
      err = i.status === 403 ? 'You need to have created this run, or be a wet-lab admin, to view it.' : errorText(i);
      return;
    }
    info = i.data;
    if (!s.ok) {
      loading = false;
      members = null;
      perSampleNote = s.status === 403 ? 'Per-sample QC is for wet-lab admins.' : `Samples: HTTP ${s.status}`;
      return;
    }
    const byItem = new Map((q.ok ? q.data.samples : []).map((x) => [x.sequenced_pool_item_id, x]));
    members = s.data.samples.map((x): Member => {
      const stored = byItem.get(x.sequenced_pool_item_id);
      const m: Member = {
        item: x.sequenced_pool_item_id,
        biosampleIdx: x.biosample_idx,
        blank: isBlank(x),
        passingQc: x.quality_filtered_read_count_r1r2,
        plate: x.input_plate ?? null,
        well: x.input_well ?? null,
        prepped: x.prepped_well ?? null,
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
    if (s.data.samples.length) amplicon = await isAmplicon(s.data.samples[0].sequenced_sample_idx);
    loading = false;
    loadTubes(`${r}:${p}`, members);
  }

  const hasFiltered = $derived(!!members?.some((m) => m.reports.filtered));
  // Read pairs from the reports at this point; the roster's passing-QC counts when no
  // sample has one.
  const fromReports = $derived(!!members?.some((m) => m.reports[point]));
  const samples = $derived<PoolSample[]>(
    (members ?? []).map((m) => ({
      item: m.item,
      tube: tubes[m.item],
      plate: m.plate,
      well: m.well,
      prepped: m.prepped,
      blank: m.blank,
      reads: fromReports ? (m.reports[point]?.readPairs ?? null) : m.passingQc,
      passingQc: m.passingQc,
      report: m.reports[point],
      error: m.error
    }))
  );
  const refs = $derived(amplicon ? poolGcRefs(samples) : null);
  const rows = $derived(buildRows(samples, view, refs));
  const g = $derived(glance(samples));
  const dots = $derived<Dot[]>(
    rows.flatMap((r) => (r.reads == null ? [] : [{ item: r.item, label: nameOf(r), blank: r.blank, reads: r.reads, look: r.look }]))
  );
  const highBlank = $derived(g.blankShare != null && g.blankShare > LOOK_SHARE);
  const href = (item: string) => `?sample=${encodeURIComponent(item)}`;
  const open = $derived(selected == null ? null : (rows.find((r) => r.item === selected) ?? null));
  const depthNote = $derived(
    open?.depth ? `${DEPTH[open.depth].label}: ${open.reads?.toLocaleString('en')} ${fromReports ? 'pairs' : 'reads'}${g.median == null ? '' : `, pool median ${compact(g.median)}`}.` : null
  );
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
          <SampleReport item={open.item} tube={open.tube ?? null} place={placeOf(open)} blank={open.blank} report={open.report} {point} {view} {refs} note={depthNote} />
        {/key}
      {:else}
        <Card>
          {#if depthNote}<p class="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{depthNote}</p>{/if}
          <p class="text-sm text-gray-500">{open ? (open.error ?? `No ${point} QC report for ${nameOf(open)}.`) : `No sample ${selected} in this pool.`}</p>
        </Card>
      {/if}
    {:else}
      <p class="-mt-3 text-sm [overflow-wrap:anywhere] text-gray-600">
        <span class="font-mono">{info.run_preflight_filename ?? 'No sample sheet'}</span>
        · by <PrincipalName idx={info.created_by_idx} />
        · <span class="tabular-nums">{pct(info.read_metrics.fraction_passing_quality_filter)}</span> pass QC
      </p>

      {#if members}
        <Card>
          <div class="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p class="text-sm text-gray-700 tabular-nums" data-testid="pool-summary">
              <b class="font-semibold text-gray-900">{g.samples}</b> samples
              · <b class="font-semibold text-gray-900">{g.blanks}</b> blanks
              · median <b class="font-semibold text-gray-900">{g.median == null ? '—' : compact(g.median)}</b>
              {fromReports ? 'pairs' : 'reads'}
              {#if g.blankShare != null}
                · <span class={highBlank ? 'font-medium text-amber-800' : ''} title="Blanks’ median as a share of the samples’"
                  >blanks {(g.blankShare * 100).toFixed(1)}%{highBlank ? ', high' : ''}</span
                >
              {/if}
              {#if g.uncounted}<span class="text-gray-500"> · {g.uncounted} no count</span>{/if}
            </p>
            {#if hasFiltered}
              <SegmentedControl
                label="Reads"
                size="xs"
                bind:value={point}
                options={[
                  { value: 'raw', label: 'Raw' },
                  { value: 'filtered', label: 'Filtered' }
                ]}
              />
            {/if}
          </div>
          {#if dots.length}
            <ReadsPerSample {dots} median={g.median} label="{fromReports ? 'Read pairs' : 'Reads passing QC'} per sample, log scale" {href} />
          {:else}
            <p class="text-sm text-gray-500">No read counts yet.</p>
          {/if}
        </Card>
      {/if}

      <PoolPlate {rows} {href} />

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
        <Card title="Samples" bodyClass="">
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
          <SampleTable {rows} {view} {amplicon} {href} name="pool-{pool}" />
        </Card>
        <p class="text-xs text-gray-500">No data yet: {NO_DATA.join(' · ')}.</p>
      {:else if perSampleNote}
        <p class="text-xs text-gray-500">{perSampleNote}</p>
      {/if}
    {/if}
  </div>
{/if}
