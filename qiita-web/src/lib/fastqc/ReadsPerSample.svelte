<script lang="ts">
  // Reads per sample as dots on a log axis, samples and blanks on their own rows, with
  // the samples' median; zero reads get a slot left of the axis.
  import Tip from '$lib/ui/ChartTip.svelte';
  import { CAT, INK, logTicks, scale } from '$lib/chart';
  import { compact } from '$lib/runs';
  import type { Dot } from './report';

  let { dots, median, label }: { dots: Dot[]; median: number | null; label: string } = $props();

  const hasBlanks = $derived(dots.some((d) => d.blank));
  const L = 8, R = 16, B = 20;
  const rows = $derived(
    hasBlanks
      ? [
          { label: 'Samples', y: 18, h: 110 },
          { label: 'Blanks', y: 152, h: 36 }
        ]
      : [{ label: 'Samples', y: 18, h: 110 }]
  );
  const H = $derived(hasBlanks ? 210 : 150);
  let W = $state(760);
  const ZERO = L + 6;
  const pos = $derived(dots.filter((d) => d.reads > 0).map((d) => d.reads));
  const lo = $derived(10 ** Math.floor(Math.log10(Math.min(...pos, 100))));
  const hi = $derived(10 ** Math.ceil(Math.log10(Math.max(...pos, 1000))));
  const x = $derived(scale(Math.log10(lo), Math.log10(hi), L + 34, W - R));
  const xv = (v: number) => (v <= 0 ? ZERO : x(Math.log10(v)));
  /** A fixed jitter per item, so the dots stay put across redraws. */
  const jitter = (s: string) => {
    let h = 2166136261;
    for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return ((h >>> 0) % 1000) / 1000;
  };
  const pts = $derived(
    dots.map((d) => {
      const row = rows[d.blank ? 1 : 0];
      return { d, x: xv(d.reads), y: row.y + 4 + jitter(d.item) * (row.h - 8) };
    })
  );
  let hover = $state<(typeof pts)[number] | null>(null);
  function nearest(e: PointerEvent) {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let best = null, d = 144;
    for (const p of pts) {
      const dd = (p.x - px) ** 2 + (p.y - py) ** 2;
      if (dd < d) [best, d] = [p, dd];
    }
    return best;
  }
</script>

<div class="relative" bind:clientWidth={W}>
  <svg
    width={W}
    height={H}
    class="block touch-pan-y"
    role="img"
    aria-label={label}
    onpointermove={(e) => (hover = nearest(e))}
    onpointerleave={() => (hover = null)}
  >
    {#each logTicks(lo, hi) as t (t)}
      <line x1={xv(t)} x2={xv(t)} y1={rows[0].y} y2={H - B} stroke={INK.grid} />
      <text x={xv(t)} y={H - 5} text-anchor="middle" class="fill-gray-500 text-[10px]">{compact(t)}</text>
    {/each}
    <text x={ZERO} y={H - 5} text-anchor="middle" class="fill-gray-500 text-[10px]">0</text>
    <line x1={L} x2={ZERO + 12} y1={H - B} y2={H - B} stroke={INK.axis} />
    <line x1={L + 28} x2={W - R} y1={H - B} y2={H - B} stroke={INK.axis} />
    {#each rows as row (row.label)}
      <text x={L} y={row.y - 6} class="fill-gray-600 text-[11px] font-medium">{row.label}</text>
    {/each}
    {#each pts as p (p.d.item)}
      <circle cx={p.x} cy={p.y} r="3" fill={p.d.blank ? CAT[1] : CAT[0]} fill-opacity={p.d.blank ? 0.8 : 0.5} />
    {/each}
    {#if median}
      {@const mx = xv(median)}
      <line x1={mx} x2={mx} y1={rows[0].y} y2={rows[0].y + rows[0].h} stroke="white" stroke-width="3" />
      <line x1={mx} x2={mx} y1={rows[0].y} y2={rows[0].y + rows[0].h} stroke="#374151" stroke-width="1.5" stroke-dasharray="3 3" />
      <text x={mx} y={rows[0].y - 6} text-anchor={mx > W - 60 ? 'end' : 'middle'} class="fill-gray-600 text-[10px]">median {compact(median)}</text>
    {/if}
    {#if hover}<circle cx={hover.x} cy={hover.y} r="4.5" fill="none" stroke="#111827" stroke-width="1.5" />{/if}
  </svg>
  {#if hover}
    <Tip x={hover.x} y={hover.y - 4} w={W} h={H}>
      <div class="font-mono text-gray-900">{hover.d.item}</div>
      <div class="text-gray-500 tabular-nums">{hover.d.reads.toLocaleString('en')} reads</div>
    </Tip>
  {/if}
</div>
