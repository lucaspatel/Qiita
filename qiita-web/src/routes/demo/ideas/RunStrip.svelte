<script lang="ts" module>
  // Every pool's strip shares one log axis (zero gets its own slot at the left), so
  // pools compare by eye.
  export const LO = 10, HI = 3e5, ZERO_W = 18;
  export const xOf = (w: number) => (v: number) =>
    v <= 0 ? 5 : ZERO_W + ((Math.log10(Math.max(v, LO)) - Math.log10(LO)) / (Math.log10(HI) - Math.log10(LO))) * (w - ZERO_W - 6);
</script>

<script lang="ts">
  // One pool's reads per sample as a dot strip: samples and blanks on two rows,
  // the sample median as a tick.
  import Tip from '$lib/ui/ChartTip.svelte';
  import { CAT, INK, STATUS, fmt, median, type Samp } from './run.data';

  let { samples, axis = false }: { samples: Samp[]; axis?: boolean } = $props();
  const H = 34, ROWS = { s: [3, 19], b: [24, 31] } as const;
  let W = $state(300);
  const x = $derived(xOf(W));
  const med = $derived(median(samples.filter((s) => !s.blank).map((s) => s.passing)));
  // Stable low-discrepancy jitter, so dots spread evenly and a redraw doesn't shuffle them.
  const pts = $derived(
    samples.map((s, i) => {
      const [a, b] = s.blank ? ROWS.b : ROWS.s;
      return { s, x: x(s.passing), y: a + ((i * 0.618034) % 1) * (b - a) };
    })
  );
  let hover = $state<{ s: Samp; x: number; y: number } | null>(null);
  function move(e: PointerEvent) {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let best = null, d = 100;
    for (const p of pts) {
      const dd = (p.x - px) ** 2 + (p.y - py) ** 2 * 0.5;
      if (dd < d) [best, d] = [p, dd];
    }
    hover = best;
  }
  const TICKS = [100, 1e3, 1e4, 1e5];
</script>

<div class="relative" bind:clientWidth={W}>
  {#if axis}
    <svg width={W} height="14" class="block" aria-hidden="true">
      <text x={x(0)} y="10" text-anchor="middle" class="fill-gray-400 text-[10px]">0</text>
      {#each TICKS as t (t)}<text x={x(t)} y="10" text-anchor="middle" class="fill-gray-400 text-[10px]">{t >= 1e3 ? `${t / 1e3}k` : t}</text>{/each}
    </svg>
  {:else}
    <svg width={W} height={H} class="block touch-none" role="img" aria-label="Reads per sample, log scale" onpointermove={move} onpointerleave={() => (hover = null)}>
      {#each TICKS as t (t)}<line x1={x(t)} x2={x(t)} y1="0" y2={H} stroke={INK.grid} />{/each}
      <line x1={ZERO_W - 4} x2={ZERO_W - 4} y1="0" y2={H} stroke={INK.axis} stroke-dasharray="2 2" />
      {#each pts as p (p.s.id)}
        <circle cx={p.x} cy={p.y} r="2.25" fill={p.s.blank ? CAT[1] : CAT[0]} fill-opacity={p.s.blank ? 0.9 : 0.45} />
      {/each}
      <!-- A dirty blank is the one dot worth finding: ring it. -->
      {#each pts.filter((p) => p.s.why === 'Dirty blank') as p (p.s.id)}
        <circle cx={p.x} cy={p.y} r="5" fill="none" stroke={STATUS.fail} stroke-width="1.5" />
      {/each}
      <line x1={x(med)} x2={x(med)} y1="0" y2="22" stroke="white" stroke-width="3" />
      <line x1={x(med)} x2={x(med)} y1="0" y2="22" stroke={INK.ref} stroke-width="1.5" />
      {#if hover}<circle cx={hover.x} cy={hover.y} r="4" fill="none" stroke="#111827" stroke-width="1.5" />{/if}
    </svg>
    {#if hover}
      <Tip x={hover.x} y={hover.y - 4} w={W} h={H}>
        <div class="font-mono text-gray-900">{hover.s.id}</div>
        <div class="text-gray-500">{hover.s.well} · {fmt(hover.s.passing)} reads{hover.s.why ? ` · ${hover.s.why}` : ''}</div>
      </Tip>
    {/if}
  {/if}
</div>
