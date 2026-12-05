<script lang="ts">
  // A sample's curve over the pool's: the pool's median as a light line inside its
  // middle-half band, the sample on top, with a crosshair readout.
  import Tip from './Tip.svelte';
  import { path, scale, ticks } from './chart';
  import { CAT, INK, type Band } from './data';

  let {
    title,
    sample,
    pool,
    x0,
    dx = 1,
    y0,
    y1,
    xUnit = '',
    fmtY = (v: number) => v.toFixed(0)
  }: {
    title: string;
    sample: number[];
    pool: Band;
    x0: number;
    dx?: number;
    y0: number;
    y1: number;
    xUnit?: string;
    fmtY?: (v: number) => string;
  } = $props();

  const H = 160, L = 30, R = 8, T = 8, B = 22;
  let W = $state(340);
  const n = $derived(sample.length);
  const x = $derived(scale(0, n - 1, L, W - R));
  const y = $derived(scale(y0, y1, H - B, T));
  const clamp = (d: number) => Math.max(y0, Math.min(y1, d));
  const line = (v: number[]) => path(v.map((d, i) => [x(i), y(clamp(d))]));
  const band = $derived(`${line(pool.hi)}${pool.lo.map((d, i) => `L${x(i).toFixed(1)},${y(clamp(d)).toFixed(1)}`).reverse().join('')}Z`);
  let at = $state<number | null>(null);
  function move(e: PointerEvent) {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    at = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - L) / (W - R - L)) * (n - 1))));
  }
</script>

<div>
  <p class="mb-1 text-xs font-medium text-gray-600">{title}</p>
  <div class="relative" bind:clientWidth={W}>
    <svg width={W} height={H} class="block touch-none" role="img" aria-label={title} onpointermove={move} onpointerleave={() => (at = null)}>
      {#each ticks(y0, y1, 3) as t (t)}
        <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={INK.grid} />
        <text x={L - 5} y={y(t) + 3} text-anchor="end" class="fill-gray-500 text-[10px]">{fmtY(t)}</text>
      {/each}
      {#each ticks(x0, x0 + (n - 1) * dx, 4) as t (t)}
        <text x={x((t - x0) / dx)} y={H - 6} text-anchor="middle" class="fill-gray-500 text-[10px]">{t}{xUnit}</text>
      {/each}
      <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke={INK.axis} />
      <path d={band} fill="#e5e7eb" />
      <path d={line(pool.mid)} fill="none" stroke={INK.mark} stroke-width="1.5" />
      <path d={line(sample)} fill="none" stroke={CAT[0]} stroke-width="2" stroke-linejoin="round" />
      {#if at != null}
        <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="#374151" stroke-width="0.75" />
        <circle cx={x(at)} cy={y(clamp(sample[at]))} r="3.5" fill={CAT[0]} stroke="white" stroke-width="2" />
      {/if}
    </svg>
    {#if at != null}
      <Tip x={x(at)} y={T + 10} w={W} h={H}>
        <div class="text-gray-900">{x0 + at * dx}{xUnit}</div>
        <div class="text-gray-500">sample {fmtY(sample[at])} · pool {fmtY(pool.mid[at])}</div>
      </Tip>
    {/if}
  </div>
</div>
