<script lang="ts">
  // Run dashboard: every pool of a run in one grid, each with its depth spread, and the
  // run's controls (blanks) across pools on one axis.
  import Badge from '$lib/ui/Badge.svelte';
  import Card from '$lib/ui/Card.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import Caption from './Caption.svelte';
  import Tip from './Tip.svelte';
  import { logTicks, scale } from './chart';
  import { CAT, INK, RUN, RUN_POOLS, STATUS, compactN, fmt, median, outliers, quantile, type Sample } from './data';

  type Row = {
    pool: string;
    study: string;
    samples: number;
    blanks: number;
    median: number;
    q1: number;
    q3: number;
    min: number;
    max: number;
    outliers: number;
    hotBlanks: number;
    passing: number;
    status: string;
  };
  const rows: Row[] = RUN_POOLS.map((p) => {
    const bio = p.samples.filter((s) => !s.blank).map((s) => s.filtered);
    const med = median(bio);
    const hot = p.samples.filter((s) => s.blank && s.filtered > 0.1 * med).length;
    const out = outliers(p.samples).length;
    const raw = p.samples.reduce((a, s) => a + s.raw, 0);
    return {
      pool: p.name,
      study: p.study,
      samples: bio.length,
      blanks: p.samples.length - bio.length,
      median: med,
      q1: quantile(bio, 0.25),
      q3: quantile(bio, 0.75),
      min: Math.min(...bio),
      max: Math.max(...bio),
      outliers: out,
      hotBlanks: hot,
      passing: p.samples.reduce((a, s) => a + s.filtered, 0) / raw,
      status: hot ? 'Check blanks' : out > 10 ? 'Review' : 'OK'
    };
  });
  const total = RUN_POOLS.reduce((a, p) => a + p.samples.length, 0);

  // Shared log axis for the spark boxes, 1k → 200k.
  const SPW = 120;
  const spx = scale(3, 5.3, 4, SPW - 4);
  const lg = (v: number) => Math.log10(Math.max(v, 1000));

  const columns: Col<Row>[] = [
    { name: 'pool', label: 'Pool', mono: true },
    { name: 'study', label: 'Study' },
    { name: 'samples', label: 'Samples', align: 'right', value: (r) => `${r.samples} + ${r.blanks}`, hint: 'samples + blanks' },
    { name: 'median', label: 'Median', align: 'right', cell: medianCell },
    { name: 'spread', label: 'Depth (log)', value: (r) => r.median, cell: sparkCell, width: 136 },
    { name: 'passing', label: '% passing', align: 'right', cell: passCell },
    { name: 'outliers', label: 'Outliers', align: 'right' },
    { name: 'status', label: 'Status', cell: statusCell, filter: 'select' }
  ];

  // Cross-pool blanks.
  const W = 760, H = 40 + RUN_POOLS.length * 30, L = 70, R = 14, T = 8, B = 24;
  const x = scale(1, 5.3, L, W - R);
  const xv = (v: number) => x(Math.log10(Math.max(v, 10)));
  let hover = $state<{ s: Sample; pool: string; x: number; y: number } | null>(null);
</script>

{#snippet medianCell(r: Row)}<span class="tabular-nums">{compactN(r.median)}</span>{/snippet}
{#snippet passCell(r: Row)}<span class="tabular-nums">{(r.passing * 100).toFixed(1)}%</span>{/snippet}
{#snippet statusCell(r: Row)}<Badge tone={r.status === 'OK' ? 'green' : r.status === 'Review' ? 'amber' : 'red'}>{r.status}</Badge>{/snippet}
{#snippet sparkCell(r: Row)}
  <svg viewBox="0 0 {SPW} 14" class="h-3.5 w-30" aria-label="{r.pool} depth spread">
    <line x1={spx(lg(r.min))} x2={spx(lg(r.max))} y1="7" y2="7" stroke={INK.mark} />
    <rect x={spx(lg(r.q1))} y="2" width={spx(lg(r.q3)) - spx(lg(r.q1))} height="10" rx="2" fill={CAT[0]} fill-opacity="0.3" />
    <line x1={spx(lg(r.median))} x2={spx(lg(r.median))} y1="1" y2="13" stroke={CAT[0]} stroke-width="2" />
  </svg>
{/snippet}

<Caption what="Run dashboard: every pool of a run side by side, with controls compared across pools." feeds="GET /sequencing-run/{'{r}'}/sequenced-sample/list" />

<div class="space-y-6">
  <Card title="Run {RUN.id}">
    <DescList layout="grid" class="sm:grid-cols-[auto_1fr_auto_1fr]">
      <DescItem label="Instrument">{RUN.instrument}</DescItem>
      <DescItem label="Date">{RUN.date}</DescItem>
      <DescItem label="Pools">{RUN_POOLS.length}</DescItem>
      <DescItem label="Wells"><span class="tabular-nums">{fmt(total)}</span></DescItem>
    </DescList>
  </Card>

  <Card title="Pools" bodyClass="">
    <Grid {columns} {rows} search={false} count={false} columnMenu={false} />
  </Card>

  <Card title="Blanks across pools">
    {#snippet actions()}<span class="text-xs text-gray-500">red line: 10% of that pool's sample median</span>{/snippet}
    <div class="relative">
      <svg viewBox="0 0 {W} {H}" class="h-auto w-full" role="img" aria-label="Blank depth per pool, log scale">
        {#each logTicks(10, 2e5) as t (t)}
          <line x1={xv(t)} x2={xv(t)} y1={T} y2={H - B} stroke={INK.grid} />
          <text x={xv(t)} y={H - 8} text-anchor="middle" class="fill-gray-500 text-[10px]">{compactN(t)}</text>
        {/each}
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke={INK.axis} />
        {#each RUN_POOLS as p, i (p.id)}
          {@const y = T + 16 + i * 30}
          {@const med = rows[i].median}
          <text x={L - 8} y={y + 4} text-anchor="end" class="fill-gray-600 font-mono text-[10px]">{p.name}</text>
          <line x1={xv(med * 0.1)} x2={xv(med * 0.1)} y1={y - 9} y2={y + 9} stroke={STATUS.fail} />
          <line x1={xv(med)} x2={xv(med)} y1={y - 9} y2={y + 9} stroke="#374151" stroke-dasharray="2 2" />
          {#each p.samples.filter((s) => s.blank) as s, k (s.id)}
            {@const cx = xv(s.filtered)}
            {@const cy = y + ((k % 5) - 2) * 3}
            <circle {cx} {cy} r="3" fill="white" stroke={s.filtered > med * 0.1 ? STATUS.fail : CAT[1]} stroke-width="1.5" />
            <circle {cx} {cy} r="6" fill="transparent" role="presentation" onmouseenter={() => (hover = { s, pool: p.name, x: cx, y: cy })} onmouseleave={() => (hover = null)} />
          {/each}
        {/each}
      </svg>
      {#if hover}
        <Tip x={hover.x} y={hover.y} w={W} h={H}>
          <div class="font-mono text-gray-900">{hover.s.id}</div>
          <div class="text-gray-500">{hover.pool} · {fmt(hover.s.filtered)} reads</div>
        </Tip>
      {/if}
    </div>
    <p class="mt-2 text-xs text-gray-500">Dashed: sample median. A blank right of the red line is flagged.</p>
  </Card>
</div>
