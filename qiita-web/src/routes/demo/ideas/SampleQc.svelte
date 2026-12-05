<script lang="ts">
  // Per-sample QC explorer: a sample's read-QC curves over the pool's, raw or
  // filtered, with flags for what stands out.
  import Badge from '$lib/ui/Badge.svelte';
  import Card from '$lib/ui/Card.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Caption from './Caption.svelte';
  import MiniLine from './MiniLine.svelte';
  import { CAT, INK, POOL, readQc, type ReadQc } from './data';

  const bio = POOL.samples.filter((s) => !s.blank);
  const PICKS = [
    { s: bio[3], opts: {}, flags: [] as string[] },
    { s: bio[58], opts: { gcShift: 9 }, flags: ['GC shift +9%'] },
    { s: bio[120], opts: { short: true }, flags: ['Short reads: 42% < 140 nt'] },
    { s: bio.find((s) => s.tag === 'failed' && s.raw > 0)!, opts: { highN: true, short: true, poor: true }, flags: ['High N 3.8%', 'Short reads: 58% < 140 nt', 'R2 quality < 25 past 120'] }
  ];
  let pick = $state(PICKS[1].s.id);
  let stage = $state<'raw' | 'filtered'>('raw');
  const cur = $derived(PICKS.find((p) => p.s.id === pick)!);

  const avg = (qs: ReadQc[], k: 'qual' | 'gc' | 'len') => qs[0][k].map((_, i) => qs.reduce((a, q) => a + q[k][i], 0) / qs.length);
  const poolQc = (mate: 1 | 2, filtered: boolean) => {
    const qs = Array.from({ length: 24 }, (_, i) => readQc(500 + i, mate, { filtered }));
    return { qual: avg(qs, 'qual'), gc: avg(qs, 'gc'), len: avg(qs, 'len') };
  };
  const POOLQC = { raw: [poolQc(1, false), poolQc(2, false)], filtered: [poolQc(1, true), poolQc(2, true)] };
  const r1 = $derived(readQc(cur.s.row * 24 + cur.s.col, 1, { ...cur.opts, filtered: stage === 'filtered' }));
  const r2 = $derived(readQc(cur.s.row * 24 + cur.s.col, 2, { ...cur.opts, filtered: stage === 'filtered' }));
  const P = $derived(POOLQC[stage]);
  const norm = (v: number[]) => {
    const m = Math.max(...v);
    return v.map((d) => (d / m) * 100);
  };
</script>

<Caption
  what="Per-sample QC: one sample's read QC laid over the pool's, to see why it stands out."
  feeds="GET /sequencing-run/{'{r}'}/sequenced-pool/{'{p}'}/qc-report → samples[].raw_qc_report / filtered_qc_report, merged"
/>

<Card title="Read QC">
  {#snippet actions()}
    <div class="flex flex-wrap items-center gap-2">
      <Select bind:value={pick} aria-label="Sample" class="w-44 py-1 font-mono text-xs">
        {#each PICKS as p (p.s.id)}<option value={p.s.id}>{p.s.id}</option>{/each}
      </Select>
      <SegmentedControl label="Reads" size="xs" bind:value={stage} options={[{ value: 'raw', label: 'Raw' }, { value: 'filtered', label: 'Filtered' }]} />
    </div>
  {/snippet}
  <div class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-gray-600">
    <span class="inline-flex items-center gap-1.5"><span class="h-0.5 w-4" style="background:{CAT[0]}"></span><span class="font-mono">{cur.s.id}</span></span>
    <span class="inline-flex items-center gap-1.5"><span class="h-0.5 w-4" style="background:{INK.mark}"></span>Pool ({POOL.samples.length})</span>
    <span class="flex flex-wrap gap-1.5 sm:ml-auto">
      {#if cur.flags.length}
        {#each cur.flags as f (f)}<Badge tone="amber">{f}</Badge>{/each}
      {:else}
        <Badge tone="green">Nothing unusual</Badge>
      {/if}
    </span>
  </div>
  <div class="grid gap-x-8 gap-y-6 sm:grid-cols-2">
    <MiniLine title="R1 quality by position" sample={r1.qual} pool={P[0].qual} x0={1} y0={20} y1={40} fmtY={(v) => v.toFixed(0)} />
    <MiniLine title="R2 quality by position" sample={r2.qual} pool={P[1].qual} x0={1} y0={20} y1={40} fmtY={(v) => v.toFixed(0)} />
    <MiniLine title="GC content (% of reads)" sample={norm(r1.gc)} pool={norm(P[0].gc)} x0={1} dx={2} y0={0} y1={100} xUnit="%" fmtY={(v) => v.toFixed(0)} area />
    <MiniLine title="Read length (% of reads)" sample={norm(r1.len)} pool={norm(P[0].len)} x0={100} y0={0} y1={100} fmtY={(v) => v.toFixed(0)} area />
  </div>
</Card>
