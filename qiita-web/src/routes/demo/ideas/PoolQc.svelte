<script lang="ts">
  // Pool QC: reads per sample, samples against blanks, and the few worth a look.
  import Card from '$lib/ui/Card.svelte';
  import Caption from './Caption.svelte';
  import Stat from './Stat.svelte';
  import Tip from './Tip.svelte';
  import { logTicks, scale } from './chart';
  import { CAT, INK, POOL, compactN, fmt, median, rng, type Sample } from './data';

  const samples = POOL.samples;
  const bio = samples.filter((s) => !s.blank);
  const blanks = samples.filter((s) => s.blank);
  const med = median(bio.map((s) => s.filtered));
  const blankMed = median(blanks.map((s) => s.filtered));

  // A sample under a tenth of the median is low; a blank over a tenth is high.
  const CUT = 0.1 * med;
  const look = [
    ...blanks.filter((s) => s.filtered > CUT).sort((a, b) => b.filtered - a.filtered).map((s) => ({ s, why: 'High blank' })),
    ...bio.filter((s) => s.filtered < CUT).sort((a, b) => a.filtered - b.filtered).map((s) => ({ s, why: 'Low reads' }))
  ];
  const SHOW = 6;

  // Two rows on one log axis; zero reads get their own slot left of it.
  const H = 210, L = 8, R = 16, ROWS = [{ label: 'Samples', y: 18, h: 110 }, { label: 'Blanks', y: 152, h: 36 }], B = 20;
  let W = $state(760);
  const ZERO = L + 6;
  const x = $derived(scale(1.4, 5.5, L + 34, W - R));
  const xv = (v: number) => (v <= 0 ? ZERO : x(Math.log10(Math.max(v, 10))));
  const jit = rng(3);
  const offs = samples.map(() => jit());
  const pts = $derived(
    samples.map((s, i) => {
      const row = ROWS[s.blank ? 1 : 0];
      return { s, x: xv(s.filtered), y: row.y + 4 + offs[i] * (row.h - 8) };
    })
  );
  let hover = $state<{ s: Sample; x: number; y: number } | null>(null);
  function move(e: PointerEvent) {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let best = null, d = 144;
    for (const p of pts) {
      const dd = (p.x - px) ** 2 + (p.y - py) ** 2;
      if (dd < d) [best, d] = [p, dd];
    }
    hover = best;
  }
</script>

<Caption
  what="Pool QC: reads per sample, and whether the blanks stayed clean."
  feeds="GET /sequencing-run/{'{r}'}/sequenced-pool/{'{p}'}/sequenced-sample/list → quality_filtered_read_count_r1r2, host_filter.outcome=='control'"
/>

<div class="space-y-6">
  <div class="grid grid-cols-3 gap-3">
    <Stat label="Samples" value={fmt(bio.length)} note="+ {blanks.length} blanks" />
    <Stat label="Median reads" value={compactN(med)} note="per sample" />
    <Stat label="Blank reads" value="{((blankMed / med) * 100).toFixed(1)}%" note="of samples'" />
  </div>

  <Card title="Reads per sample">
    <div class="relative" bind:clientWidth={W}>
      <svg width={W} height={H} class="block touch-none" role="img" aria-label="Reads passing QC per sample and per blank, log scale" onpointermove={move} onpointerleave={() => (hover = null)}>
        {#each logTicks(100, 3e5) as t (t)}
          <line x1={xv(t)} x2={xv(t)} y1={ROWS[0].y} y2={H - B} stroke={INK.grid} />
          <text x={xv(t)} y={H - 5} text-anchor="middle" class="fill-gray-500 text-[10px]">{compactN(t)}</text>
        {/each}
        <text x={ZERO} y={H - 5} text-anchor="middle" class="fill-gray-500 text-[10px]">0</text>
        <line x1={L} x2={ZERO + 12} y1={H - B} y2={H - B} stroke={INK.axis} />
        <line x1={L + 28} x2={W - R} y1={H - B} y2={H - B} stroke={INK.axis} />
        {#each ROWS as row (row.label)}
          <text x={L} y={row.y - 6} class="fill-gray-600 text-[11px] font-medium">{row.label}</text>
        {/each}
        {#each pts as p (p.s.id)}
          <circle cx={p.x} cy={p.y} r="3" fill={p.s.blank ? CAT[1] : CAT[0]} fill-opacity={p.s.blank ? 0.8 : 0.5} />
        {/each}
        <line x1={xv(med)} x2={xv(med)} y1={ROWS[0].y} y2={ROWS[0].y + ROWS[0].h} stroke="white" stroke-width="3" />
        <line x1={xv(med)} x2={xv(med)} y1={ROWS[0].y} y2={ROWS[0].y + ROWS[0].h} stroke="#374151" stroke-width="1.5" stroke-dasharray="3 3" />
        <text x={xv(med)} y={ROWS[0].y - 6} text-anchor="middle" class="fill-gray-600 text-[10px]">median {compactN(med)}</text>
        {#if hover}<circle cx={hover.x} cy={hover.y} r="4.5" fill="none" stroke="#111827" stroke-width="1.5" />{/if}
      </svg>
      {#if hover}
        <Tip x={hover.x} y={hover.y - 4} w={W} h={H}>
          <div class="font-mono text-gray-900">{hover.s.id}</div>
          <div class="text-gray-500">{hover.s.well} · {fmt(hover.s.filtered)} reads</div>
        </Tip>
      {/if}
    </div>
  </Card>

  <Card title="Worth a look" bodyClass="">
    <ul class="divide-y divide-gray-100 text-sm">
      {#each look.slice(0, SHOW) as { s, why } (s.id)}
        <li class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 sm:grid-cols-[14rem_1fr] sm:px-6">
          <div class="min-w-0">
            <p class="truncate font-mono text-xs text-gray-900">{s.id}</p>
            <p class="text-xs text-gray-500">{s.well} · <span class="tabular-nums">{fmt(s.filtered)}</span> reads</p>
          </div>
          <span class="shrink-0 text-xs text-gray-600">{why}</span>
        </li>
      {/each}
    </ul>
    {#if look.length > SHOW}<p class="border-t border-gray-100 px-4 py-2 text-xs text-gray-500 sm:px-6">and {look.length - SHOW} more</p>{/if}
  </Card>
</div>
