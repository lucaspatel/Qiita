<script lang="ts">
  // One FastQC module of one mate, drawn from its stored QC report.
  import FqPlot, { type Frame } from './FqPlot.svelte';
  import { CAT, INK, path } from '$lib/chart';
  import { compact } from '$lib/runs';
  import { LIMITS, gcFit, gcVsPool, lengthSlots, type ClientMod, type GcRefs, type MateQc, type Point } from './report';

  let {
    id,
    rep,
    item,
    tube,
    point,
    refs
  }: { id: ClientMod; rep: MateQc; item: string; tube: string | null; point: Point; refs: GcRefs | null } = $props();

  const fmt = (n: number) => n.toLocaleString('en');
  const pct = (f: number | null, d = 1) => (f == null ? '—' : `${(f * 100).toFixed(d)}%`);
  const line = (f: Frame, v: number[]) => path(v.map((d, i) => [f.x(i), f.y(d)]));
  const roundUp = (v: number) => {
    const p = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
    return Math.ceil((v * 1.1) / p) * p;
  };

  // Mean quality from Q0 or the lowest seen, whichever is lower, to Q41 or the highest.
  const qual = $derived.by(() => {
    const q = new Map(rep.quality);
    const lo = Math.min(10, ...q.keys()), hi = Math.max(41, ...q.keys());
    return Array.from({ length: hi - lo + 1 }, (_, i) => ({ q: lo + i, c: q.get(lo + i) ?? 0 }));
  });
  // An amplicon pool's sample against the pool's GC; any other against FastQC's normal.
  const vsPool = $derived(id === 'gc' && refs?.[rep.mate] ? gcVsPool(rep.gcHist, refs[rep.mate]!) : null);
  const fit = $derived(id === 'gc' && !refs ? gcFit(rep.gcHist) : null);
  const lens = $derived(id === 'len' ? lengthSlots(rep.length) : []);
  const lenLabel = (s: { lo: number; hi: number }) => (s.lo === s.hi ? `${s.lo}` : `${s.lo}-${s.hi}`);

  const basic = $derived([
    ['Tube', tube ?? '—'],
    ['FASTQ name', item],
    ['Mate', `R${rep.mate}`],
    ['Reads', point === 'raw' ? 'Raw' : 'Filtered'],
    ['Total Sequences', fmt(rep.reads)],
    ['Total Bases', fmt(rep.totalBases)],
    ['Sequence length', rep.minLength === rep.maxLength ? `${rep.minLength}` : `${rep.minLength}-${rep.maxLength}`],
    ['Mean length', rep.meanLength.toFixed(1)],
    ['%GC', rep.gc == null ? '—' : (rep.gc * 100).toFixed(0)],
    ['Mean quality', rep.meanQuality?.toFixed(1) ?? '—'],
    ['N content', pct(rep.n, 2)],
    ['Encoding', 'n/a']
  ]);
</script>

{#snippet legend(items: { label: string; color: string; dash?: boolean }[])}
  <div class="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
    {#each items as it (it.label)}
      <span class="inline-flex items-center gap-1.5">
        <span class="h-0 w-4 border-t-2" style="border-color:{it.color};border-style:{it.dash ? 'dashed' : 'solid'}"></span>
        {it.label}
      </span>
    {/each}
  </div>
{/snippet}

{#if id === 'basic'}
  <table class="w-full max-w-md text-sm">
    <tbody class="divide-y divide-gray-100">
      {#each basic as [k, v] (k)}
        <tr><th class="py-1.5 pr-6 text-left font-medium text-gray-600">{k}</th><td class="py-1.5 break-all text-gray-900 tabular-nums">{v}</td></tr>
      {/each}
    </tbody>
  </table>
{:else if id === 'psq'}
  <FqPlot
    n={qual.length}
    xLabel={(i) => `${qual[i].q}`}
    xNum={(i) => qual[i].q}
    xTitle="Mean sequence quality (Phred)"
    y1={roundUp(Math.max(...qual.map((d) => d.c)))}
    yFmt={compact}
    label="Quality score distribution over all sequences"
  >
    {#snippet marks(f)}
      {#each [[LIMITS.quality.fail, '#dc2626'], [LIMITS.quality.warn, '#d97706']] as const as [q, c] (q)}
        {@const i = qual.findIndex((d) => d.q === q)}
        {#if i >= 0}<line x1={f.x(i)} x2={f.x(i)} y1={f.bottom} y2={f.top} stroke={c} stroke-dasharray="3 3" opacity="0.7" />{/if}
      {/each}
      <path d={line(f, qual.map((d) => d.c))} fill="none" stroke={CAT[0]} stroke-width="2" stroke-linejoin="round" />
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">Q{qual[i].q}</div>
      <div class="text-gray-500 tabular-nums">{fmt(qual[i].c)} reads</div>
    {/snippet}
  </FqPlot>
  <p class="mt-1 text-xs text-gray-500">Dashed: warn at Q{LIMITS.quality.warn}, fail at Q{LIMITS.quality.fail} (most common mean quality).</p>
{:else if id === 'gc' && vsPool}
  {@const g = vsPool}
  {@render legend([{ label: 'This sample', color: CAT[0] }, { label: 'Pool', color: INK.mark, dash: true }])}
  <FqPlot n={101} xLabel={(i) => `${i}`} xTitle="Mean GC content (%)" y1={roundUp(Math.max(...g.observed, ...g.reference))} yFmt={compact} label="GC distribution against the pool's">
    {#snippet marks(f)}
      <rect x={f.x(g.lo) - f.bw / 2} width={f.x(g.hi) - f.x(g.lo) + f.bw} y={f.top} height={f.bottom - f.top} fill={CAT[0]} fill-opacity="0.07" />
      <path d={line(f, g.reference)} fill="none" stroke={INK.mark} stroke-width="2" stroke-dasharray="5 3" />
      <path d={line(f, g.observed)} fill="none" stroke={CAT[0]} stroke-width="2" stroke-linejoin="round" />
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">{i}% GC</div>
      <div class="text-gray-500 tabular-nums">{fmt(g.observed[i])} reads · pool {fmt(Math.round(g.reference[i]))}</div>
    {/snippet}
  </FqPlot>
  <p class="mt-1 text-xs text-gray-500">
    <span class="font-medium text-gray-900 tabular-nums">{g.deviation.toFixed(1)}%</span> of reads outside the pool's {g.lo}–{g.hi}% (shaded). Warn over {LIMITS.gc.warn}%, fail over {LIMITS.gc.fail}%.
  </p>
{:else if id === 'gc' && fit}
  {@const g = fit}
  {@render legend([{ label: 'Observed', color: CAT[0] }, { label: 'Theoretical', color: INK.mark, dash: true }])}
  <FqPlot n={101} xLabel={(i) => `${i}`} xTitle="Mean GC content (%)" y1={roundUp(Math.max(...g.observed, ...g.theoretical))} yFmt={compact} label="GC distribution over all sequences">
    {#snippet marks(f)}
      <path d={line(f, g.theoretical)} fill="none" stroke={INK.mark} stroke-width="2" stroke-dasharray="5 3" />
      <path d={line(f, g.observed)} fill="none" stroke={CAT[0]} stroke-width="2" stroke-linejoin="round" />
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">{i}% GC</div>
      <div class="text-gray-500 tabular-nums">{fmt(g.observed[i])} reads · normal {fmt(Math.round(g.theoretical[i]))}</div>
    {/snippet}
  </FqPlot>
  <p class="mt-1 text-xs text-gray-500">
    Off the normal: <span class="font-medium text-gray-900 tabular-nums">{g.deviation.toFixed(1)}%</span> of reads. Warn over {LIMITS.gc.warn}%, fail over {LIMITS.gc.fail}%.
  </p>
{:else if id === 'len' && lens.length}
  <FqPlot n={lens.length} xLabel={(i) => `${lens[i].lo}`} xNum={(i) => lens[i].lo} xTitle="Sequence length (bp)" y1={roundUp(Math.max(...lens.map((d) => d.count)))} yFmt={compact} label="Distribution of sequence lengths over all sequences">
    {#snippet marks(f)}
      {#each lens as d, i (d.lo)}
        {@const w = Math.max(1, Math.min(48, f.bw * 0.6))}
        {#if d.count}<rect x={f.x(i) - w / 2} width={w} y={f.y(d.count)} height={f.y(0) - f.y(d.count)} fill={CAT[0]} rx={w > 4 ? 2 : 0} />{/if}
      {/each}
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">{lenLabel(lens[i])} bp</div>
      <div class="text-gray-500 tabular-nums">{fmt(lens[i].count)} reads</div>
    {/snippet}
  </FqPlot>
{:else}
  <p class="text-sm text-gray-500">No reads to plot.</p>
{/if}
