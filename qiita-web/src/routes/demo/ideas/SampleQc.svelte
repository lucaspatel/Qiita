<script lang="ts">
  // Per-sample QC: every sample's read QC against the pool's, the oddest first; one
  // sample's curves drawn over the pool's spread.
  import Card from '$lib/ui/Card.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import Caption from './Caption.svelte';
  import MiniLine from './MiniLine.svelte';
  import { CAT, INK, POOL, compactN, fmt, median, quantile, readQc, type Band, type QcOdd, type ReadQc, type Sample } from './data';

  const bio = POOL.samples.filter((s) => !s.blank && s.filtered > 0);
  const ODD = new Map<string, QcOdd>([
    [bio[58].id, { gcShift: 9 }],
    [bio[140].id, { tailDrop: true }],
    [bio[200].id, { short: true }]
  ]);

  // GC bins 31–79% (2% bins); outside that every sample is near zero.
  const GC0 = 15, GC1 = 40;
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  type Row = { s: Sample; reads: number; r1: ReadQc; r2: ReadQc; q: number; gc: number; score: number; why: string; mate: 1 | 2 };

  function build(filtered: boolean): Row[] {
    const base = bio.map((s) => {
      const reads = filtered ? s.filtered : s.raw;
      const o = { ...ODD.get(s.id), filtered };
      const r1 = readQc(s.row * 24 + s.col, 1, reads, o);
      const r2 = readQc(s.row * 24 + s.col, 2, reads, o);
      const m = {
        reads: Math.log10(reads),
        q: (mean(r1.qual) + mean(r2.qual)) / 2,
        tail: mean(r2.qual.slice(120)),
        gc: r1.gc.reduce((a, p, b) => a + (p * (b * 2 + 1)) / 100, 0),
        short: r1.len.slice(0, 40).reduce((a, b) => a + b, 0)
      };
      return { s, reads, r1, r2, m };
    });
    // How far each measure sits from the pool's, in robust SDs; only the bad side counts.
    const z = (k: keyof (typeof base)[0]['m'], floor: number) => {
      const v = base.map((b) => b.m[k]);
      const med = median(v);
      const sd = Math.max(floor, (quantile(v, 0.75) - quantile(v, 0.25)) / 1.35);
      return (x: number) => (x - med) / sd;
    };
    const zr = z('reads', 0.05), zq = z('q', 0.2), zt = z('tail', 0.2), zg = z('gc', 0.3), zs = z('short', 1);
    return base
      .map(({ s, reads, r1, r2, m }) => {
        const gcOff = zg(m.gc);
        const why: [number, string, 1 | 2][] = [
          [-zr(m.reads), 'Low reads', 1],
          [-zq(m.q), 'Low quality', 1],
          [-zt(m.tail), 'R2 3′ drop', 2],
          [Math.abs(gcOff), gcOff > 0 ? 'High GC' : 'Low GC', 1],
          [zs(m.short), 'Short reads', 1]
        ];
        const [score, text, mate] = why.reduce((a, b) => (b[0] > a[0] ? b : a));
        return { s, reads, r1, r2, q: m.q, gc: m.gc, score, why: score >= 3.5 ? text : '', mate };
      })
      .sort((a, b) => b.score - a.score);
  }
  const ROWS = { raw: build(false), filtered: build(true) };

  /** % of reads at least each length: flat at 100 when every read is full length. */
  const atLeast = (hist: number[]) => hist.map((_, i) => hist.slice(i).reduce((a, b) => a + b, 0));
  const quartiles = (curves: number[][]): Band => {
    const at = (i: number) => curves.map((c) => c[i]);
    const n = curves[0].length;
    return {
      lo: Array.from({ length: n }, (_, i) => quantile(at(i), 0.25)),
      mid: Array.from({ length: n }, (_, i) => median(at(i))),
      hi: Array.from({ length: n }, (_, i) => quantile(at(i), 0.75))
    };
  };
  const bands = (rows: Row[]) => ({
    q1: quartiles(rows.map((r) => r.r1.qual)),
    q2: quartiles(rows.map((r) => r.r2.qual)),
    gc: quartiles(rows.map((r) => r.r1.gc.slice(GC0, GC1))),
    len: quartiles(rows.map((r) => atLeast(r.r1.len)))
  });
  const BANDS = { raw: bands(ROWS.raw), filtered: bands(ROWS.filtered) };

  let stage = $state<'raw' | 'filtered'>('raw');
  let sel = $state(ROWS.raw[0].s.id);
  let mate = $state<1 | 2>(ROWS.raw[0].mate);
  const rows = $derived(ROWS[stage]);
  const P = $derived(BANDS[stage]);
  const cur = $derived(rows.find((r) => r.s.id === sel)!);
  const uniform = $derived(cur.r1.len[51] > 99.9);
  const pick = (r: Row) => {
    sel = r.s.id;
    mate = r.mate;
  };

  const columns: Col<Row>[] = [
    { name: 'sample', label: 'Sample', value: (r) => r.s.id, cell: sampleCell },
    { name: 'reads', label: 'Reads', align: 'right', value: (r) => r.reads, cell: readsCell, sortDescFirst: true },
    { name: 'q', label: 'Q', hint: 'Mean quality', align: 'right', value: (r) => r.q, cell: qCell },
    { name: 'gc', label: 'GC %', align: 'right', value: (r) => r.gc, cell: gcCell },
    { name: 'score', label: 'Off', value: (r) => r.score, cell: offCell, sortDescFirst: true, hint: 'How far from the pool' }
  ];
</script>

{#snippet sampleCell(r: Row)}
  <button type="button" class="block text-left" aria-pressed={r.s.id === sel} onclick={() => pick(r)}>
    <span class="block font-mono text-xs text-teal-700 hover:underline">{r.s.id}</span>
    {#if r.why}<span class="block text-xs text-gray-500">{r.why}</span>{/if}
  </button>
{/snippet}
{#snippet readsCell(r: Row)}<span class="tabular-nums">{compactN(r.reads)}</span>{/snippet}
{#snippet qCell(r: Row)}<span class="tabular-nums">{r.q.toFixed(1)}</span>{/snippet}
{#snippet gcCell(r: Row)}<span class="tabular-nums">{r.gc.toFixed(0)}</span>{/snippet}
{#snippet offCell(r: Row)}
  <span class="block h-1.5 w-10 rounded-full bg-gray-100"><span class="block h-full rounded-full bg-gray-400" style="width:{Math.min(100, r.score * 10)}%"></span></span>
{/snippet}

<Caption
  what="Per-sample QC: each sample's reads against the pool's, the oddest first."
  feeds="GET /sequencing-run/{'{r}'}/sequenced-pool/{'{p}'}/qc-report → samples[].raw_qc_report / filtered_qc_report, merged"
/>

<div class="grid items-start gap-6 xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
  <Card title="Samples" bodyClass="">
    {#snippet actions()}
      <SegmentedControl label="Reads" size="xs" bind:value={stage} options={[{ value: 'raw', label: 'Raw' }, { value: 'filtered', label: 'Filtered' }]} />
    {/snippet}
    <Grid {columns} {rows} getRowId={(r) => r.s.id} search={false} count={false} columnMenu={false} compact height="28rem" virtualAfter={1000} rowClass={(r) => (r.s.id === sel ? 'bg-teal-50' : '')} oncellclick={(r) => pick(r)} />
  </Card>

  <Card title={cur.s.id}>
    {#snippet actions()}
      <SegmentedControl label="Mate" size="xs" bind:value={mate} options={[{ value: 1, label: 'R1' }, { value: 2, label: 'R2' }]} />
    {/snippet}
    <div class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
      <span class="inline-flex items-center gap-1.5"><span class="h-0.5 w-4" style="background:{CAT[0]}"></span>This sample</span>
      <span class="inline-flex items-center gap-1.5">
        <span class="relative h-2.5 w-4 bg-gray-200"><span class="absolute inset-x-0 top-1/2 h-px" style="background:{INK.mark}"></span></span>Pool: median, middle half
      </span>
      <span class="sm:ml-auto">{fmt(cur.reads)} reads{cur.why ? ` · ${cur.why}` : ''}</span>
    </div>
    <div class="space-y-6">
      <MiniLine title="Quality by position, R{mate}" sample={mate === 1 ? cur.r1.qual : cur.r2.qual} pool={mate === 1 ? P.q1 : P.q2} x0={1} y0={20} y1={40} />
      <MiniLine title="GC content, % of reads" sample={cur.r1.gc.slice(GC0, GC1)} pool={P.gc} x0={GC0 * 2 + 1} dx={2} y0={0} y1={30} xUnit="%" />
      {#if uniform}
        <p class="text-xs text-gray-500">All reads 151 bp.</p>
      {:else}
        <MiniLine title="Reads at least this long (bp), %" sample={atLeast(cur.r1.len)} pool={P.len} x0={100} y0={0} y1={100} />
      {/if}
    </div>
  </Card>
</div>
