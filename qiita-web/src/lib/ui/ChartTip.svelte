<script lang="ts">
  // A chart tooltip over an SVG point given in the SVG's viewBox units; the SVG's
  // wrapper is `relative`.
  import type { Snippet } from 'svelte';
  import ChartTooltip from '$lib/ui/ChartTooltip.svelte';
  let { x, y, w, h, children }: { x: number; y: number; w: number; h: number; children: Snippet } = $props();
  const left = $derived((x / w) * 100);
  const shift = $derived(left > 60 ? '-100%' : left < 20 ? '0' : '-50%');
</script>

<div class="pointer-events-none absolute z-10 pb-2" style="left:{left}%;top:{(y / h) * 100}%;transform:translate({shift},-100%)">
  <ChartTooltip>{@render children()}</ChartTooltip>
</div>
