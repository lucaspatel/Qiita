<script lang="ts">
  // % of reads passing QC per run, over time: one dot per run, coloured by the
  // instrument it came off, so a drift reads as the instrument's or the lab's.
  import { Plot, Dot, HTMLTooltip } from 'svelteplot';
  import ChartTooltip from './ChartTooltip.svelte';
  import SegmentedControl from './SegmentedControl.svelte';

  type Point = { date: Date; pct: number; instrument: string; label: string; samples: number };
  let { points }: { points: Point[] } = $props();

  // How far back from the newest run: a few old runs years earlier would squeeze the rest.
  const RANGES = [
    ['6 months', 183],
    ['1 year', 365],
    ['All', null]
  ] as const;
  let days = $state<number | null>(365);
  const newest = $derived(Math.max(...points.map((p) => p.date.getTime())));
  const inRange = $derived(days == null ? points : points.filter((p) => newest - p.date.getTime() <= days! * 864e5));

  const PALETTE = ['#0d9488', '#7c3aed', '#ea580c', '#2563eb', '#db2777', '#65a30d', '#ca8a04', '#475569'];
  // Colours from every instrument, so one keeps its colour across ranges.
  const colour = $derived(
    Object.fromEntries([...new Set(points.map((p) => p.instrument))].sort().map((k, i) => [k, PALETTE[i % PALETTE.length]]))
  );
  const instruments = $derived([...new Set(inRange.map((p) => p.instrument))].sort());
  const groups = $derived(instruments.map((k) => ({ k, pts: inRange.filter((p) => p.instrument === k) })));
</script>

<div class="relative">
  <div class="mb-2 flex justify-end">
    <SegmentedControl label="Range" size="xs" bind:value={days} options={RANGES.map(([label, value]) => ({ value, label }))} />
  </div>
  <Plot
    height={260}
    grid
    marginTop={16}
    marginRight={16}
    marginBottom={32}
    x={{ type: 'time', label: false }}
    y={{ type: 'linear', label: false, nice: true }}
  >
    {#each groups as g (g.k)}
      <Dot data={g.pts} x="date" y="pct" r={4} fill={colour[g.k]} fillOpacity={0.85} />
    {/each}
    {#snippet overlay()}
      <HTMLTooltip data={inRange} x="date" y="pct">
        {#snippet children({ datum })}
          {#if datum}
            <ChartTooltip>
              <div class="font-mono text-gray-900">{datum.label}</div>
              <div class="text-gray-500">
                {datum.pct.toFixed(1)}% passing · {datum.samples} samples · {datum.instrument}
              </div>
            </ChartTooltip>
          {/if}
        {/snippet}
      </HTMLTooltip>
    {/snippet}
  </Plot>
  <div class="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
    <span class="text-gray-500">% of reads passing QC, by instrument{days == null ? '' : ` (${inRange.length} of ${points.length} runs)`}:</span>
    {#each instruments as k (k)}
      <span class="inline-flex items-center gap-1.5"
        ><span class="size-2.5 rounded-full" style="background:{colour[k]}"></span>{k}</span
      >
    {/each}
  </div>
</div>
