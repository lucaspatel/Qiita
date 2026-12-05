<script lang="ts">
  // Plate heatmap: the 384-well plate colored by depth or QC verdict, blanks ringed,
  // so a bad column or a contaminated neighbourhood shows as a shape.
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Card from '$lib/ui/Card.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import PlateMap, { type Well } from '$lib/ui/PlateMap.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Caption from './Caption.svelte';
  import { POOL, STATUS, checks, compactN, fmt, worst, type Severity } from './data';

  // Teal, light → dark, by log depth.
  const RAMP = ['#ccfbf1', '#99f6e4', '#5eead4', '#2dd4bf', '#14b8a6', '#0d9488', '#0f766e', '#134e4a'];
  const EDGES = [500, 2000, 5000, 10000, 20000, 35000, 60000];
  const binOf = (v: number) => EDGES.filter((e) => v >= e).length;
  const SEV: Record<Severity, string> = { pass: STATUS.ok, warn: STATUS.warn, fail: STATUS.fail };

  let mode = $state<'depth' | 'qc'>('depth');
  let picked = $state<string | null>('H12');
  const byWell = Object.fromEntries(POOL.samples.map((s) => [s.well, { s, verdict: worst(checks(s)) }]));
  const wells = $derived(
    Object.fromEntries(
      POOL.samples.map((s): [string, Well] => {
        const v = byWell[s.well].verdict;
        return [
          s.well,
          {
            fill: s.filtered === 0 ? '#ffffff' : mode === 'depth' ? RAMP[binOf(s.filtered)] : s.blank ? '#e5e7eb' : SEV[v],
            ring: s.tag === 'contaminated' ? 'ring-red-600' : s.blank ? 'ring-violet-600' : undefined,
            mark: s.filtered === 0 ? '×' : s.blank ? 'B' : '',
            title: `${s.id} · ${fmt(s.filtered)} reads${mode === 'qc' && !s.blank ? ` · ${v}` : ''}`
          }
        ];
      })
    )
  );
  const cur = $derived(picked ? byWell[picked] : null);
</script>

<Caption what="Plate heatmap: the plate colored by depth or QC, so a bad column or a leaky blank shows as a shape." feeds="pool sequenced-sample list + well positions from the run's preflight file" />

<div class="space-y-4">
  <Alert tone="info">Wells come from the local preflight file today; the API doesn't store a sample's well yet.</Alert>
  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_15rem]">
    <Card title="Plate 1 · {POOL.name}">
      {#snippet actions()}
        <SegmentedControl label="Color by" size="xs" bind:value={mode} options={[{ value: 'depth', label: 'Depth' }, { value: 'qc', label: 'QC verdict' }]} />
      {/snippet}
      <div class="overflow-x-auto">
        <div class="min-w-[28rem]"><PlateMap format={384} {wells} fill selected={picked} onpick={(w) => (picked = w)} /></div>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-gray-600">
        {#if mode === 'depth'}
          <span class="inline-flex items-center gap-2">
            <span>{compactN(EDGES[0])}</span>
            <span class="flex">{#each RAMP as c (c)}<span class="h-2.5 w-5" style="background:{c}"></span>{/each}</span>
            <span>{compactN(EDGES[EDGES.length - 1])}+ reads</span>
          </span>
        {:else}
          {#each [['Pass', STATUS.ok], ['Warn', STATUS.warn], ['Fail', STATUS.fail]] as [l, c] (l)}
            <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-full" style="background:{c}"></span>{l}</span>
          {/each}
        {/if}
        <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-full ring-2 ring-violet-600"></span>Blank (B)</span>
        <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-full ring-2 ring-red-600"></span>Over blank limit</span>
        <span>× no reads</span>
      </div>
    </Card>
    <Card title={cur ? cur.s.well : 'Well'}>
      {#if cur}
        <DescList layout="grid">
          <DescItem label="Sample" mono>{cur.s.id}</DescItem>
          <DescItem label="Reads"><span class="tabular-nums">{fmt(cur.s.filtered)}</span></DescItem>
          <DescItem label="QC">
            {#if cur.s.blank}<Badge>control</Badge>{:else}<Badge tone={cur.verdict === 'pass' ? 'green' : cur.verdict === 'warn' ? 'amber' : 'red'}>{cur.verdict}</Badge>{/if}
          </DescItem>
          <DescItem label="Type">{cur.s.blank ? 'Blank' : cur.s.sampleType}</DescItem>
        </DescList>
        {#if cur.s.tag === 'contaminated'}
          <p class="mt-3 text-xs text-red-700">Blank near the sample median. Neighbours G12 and I12 are the likely source.</p>
        {:else if cur.s.tag === 'low-column'}
          <p class="mt-3 text-xs text-amber-700">Column 7 is low across the plate: a pipetting or normalisation miss.</p>
        {/if}
      {:else}
        <p class="text-sm text-gray-500">Pick a well.</p>
      {/if}
    </Card>
  </div>
</div>
