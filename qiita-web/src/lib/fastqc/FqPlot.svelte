<script lang="ts" module>
  /** Slot centre, value to px, slot width, and the plot's top and bottom in px. */
  export type Frame = { x: (i: number) => number; y: (v: number) => number; bw: number; top: number; bottom: number };
</script>

<script lang="ts">
  // The frame every FastQC plot draws in: `n` slots along x, a linear y, and a hover
  // column with a tooltip. The marks come in as a snippet.
  import type { Snippet } from 'svelte';
  import Tip from '$lib/ui/ChartTip.svelte';
  import { INK, scale, ticks } from '$lib/chart';

  let {
    n,
    xLabel,
    xNum = (i: number) => i,
    xTitle,
    y1,
    yFmt = (v: number) => `${v}`,
    label,
    marks,
    tip
  }: {
    n: number;
    xLabel: (i: number) => string;
    /** Each slot's value on x, to put ticks on round numbers. */
    xNum?: (i: number) => number;
    xTitle: string;
    y1: number;
    yFmt?: (v: number) => string;
    label: string;
    marks: Snippet<[Frame]>;
    tip: Snippet<[number]>;
  } = $props();

  const L = 40, R = 8, T = 8, B = 36;
  let W = $state(640);
  const H = $derived(W < 500 ? 200 : 260);
  const bw = $derived((W - L - R) / n);
  const frame = $derived.by((): Frame => {
    const b = bw;
    return { x: (i) => L + (i + 0.5) * b, y: scale(0, y1, H - B, T), bw: b, top: T, bottom: H - B };
  });
  // Ticks on round values of x, ~56px apart, and on the first slot.
  const step = $derived.by(() => {
    const perUnit = (W - L - R) / Math.max(1, xNum(n - 1) - xNum(0));
    return [1, 2, 5, 10, 20, 25, 50, 100].find((s) => s * perUnit >= 56) ?? 100;
  });
  const tick = (i: number) => xNum(i) % step === 0 || (i === 0 && xNum(1) - xNum(0) >= step / 3);
  let at = $state<number | null>(null);
  function move(e: PointerEvent) {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - L) / bw);
    at = i >= 0 && i < n ? i : null;
  }
</script>

<div class="relative" bind:clientWidth={W}>
  <svg width={W} height={H} class="block touch-pan-y" role="img" aria-label={label} onpointermove={move} onpointerleave={() => (at = null)}>
    {#each ticks(0, y1, 4) as t (t)}
      <line x1={L} x2={W - R} y1={frame.y(t)} y2={frame.y(t)} stroke={INK.grid} />
      <text x={L - 6} y={frame.y(t) + 3} text-anchor="end" class="fill-gray-500 text-[10px] tabular-nums">{yFmt(t)}</text>
    {/each}
    {#each { length: n } as _, i (i)}
      {#if tick(i)}
        <text x={frame.x(i)} y={H - B + 14} text-anchor="middle" class="fill-gray-500 text-[10px] tabular-nums">{xLabel(i)}</text>
      {/if}
    {/each}
    <text x={L + (W - L - R) / 2} y={H - 4} text-anchor="middle" class="fill-gray-500 text-[10px]">{xTitle}</text>
    <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke={INK.axis} />
    {#if at != null}<rect x={frame.x(at) - bw / 2} width={bw} y={T} height={H - B - T} fill="#111827" opacity="0.06" />{/if}
    {@render marks(frame)}
  </svg>
  {#if at != null}
    <Tip x={frame.x(at)} y={T + 6} w={W} h={H}>{@render tip(at)}</Tip>
  {/if}
</div>
