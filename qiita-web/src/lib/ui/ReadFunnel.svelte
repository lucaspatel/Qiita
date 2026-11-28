<script lang="ts">
  // Summed read counts as bars against the raw total: raw, biological (spike-ins
  // and QC-flagged reads out), passing QC.
  import type { PoolReadMetrics } from '$lib/api';
  import { compact } from '$lib/runs';

  let { metrics: m }: { metrics: PoolReadMetrics } = $props();

  const steps = $derived(
    [
      ['Raw', m.raw_read_count_r1r2, 'bg-gray-400'],
      ['Biological', m.biological_read_count_r1r2, 'bg-teal-400'],
      ['Passing QC', m.quality_filtered_read_count_r1r2, 'bg-teal-600']
    ] as const
  );
  const share = (n: number | null) => (m.raw_read_count_r1r2 && n != null ? n / m.raw_read_count_r1r2 : 0);
</script>

{#if m.raw_read_count_r1r2 == null}
  <p class="text-sm text-gray-500">No sample has been processed yet.</p>
{:else}
  <div class="space-y-1.5">
    {#each steps as [label, n, colour] (label)}
      <div class="grid grid-cols-[6.5rem_1fr_4rem_3.5rem] items-center gap-2 text-sm">
        <span class="text-gray-500">{label}</span>
        <div class="h-2 overflow-hidden rounded-full bg-gray-100">
          <div class="h-full {colour}" style="width:{share(n) * 100}%"></div>
        </div>
        <span class="text-right text-gray-900 tabular-nums">{compact(n)}</span>
        <span class="text-right text-xs text-gray-500 tabular-nums">{(share(n) * 100).toFixed(1)}%</span>
      </div>
    {/each}
  </div>
{/if}
