<script lang="ts">
  // One FastQC module of one mate: its plot or table, drawn the FastQC way.
  import FqPlot, { type Frame } from './FqPlot.svelte';
  import { path } from './chart';
  import { CAT, INK, compactN, fmt } from './data';
  import { ADAPTERS, BINS, DUP_LEVELS, binLabel, type MateReport, type Mod } from './fastqc';

  let { id, rep, sample }: { id: Mod; rep: MateReport; sample: string } = $props();

  const BASES = [
    { b: 'A', c: CAT[0] },
    { b: 'C', c: CAT[3] },
    { b: 'G', c: CAT[1] },
    { b: 'T', c: CAT[2] }
  ] as const;
  const binX = (i: number) => BINS[i][0];
  const pct = (v: number, d = 1) => `${v.toFixed(d)}%`;
  const line = (f: Frame, v: number[]) => path(v.map((d, i) => [f.x(i), f.y(d)]));
  const roundUp = (v: number) => {
    const p = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
    return Math.ceil((v * 1.1) / p) * p;
  };

  const Q0 = 10;
  const psq = $derived(rep.psq.slice(Q0, 41));
  const lenRange = $derived.by(() => {
    const lo = Math.min(...rep.len.map(([l]) => l)) - 1, hi = Math.max(...rep.len.map(([l]) => l)) + 1;
    const counts = new Map(rep.len);
    return Array.from({ length: hi - lo + 1 }, (_, i) => ({ l: lo + i, c: counts.get(lo + i) ?? 0 }));
  });
  const shown = $derived(rep.adapt.filter((a) => Math.max(...a.v) >= 0.1));
  const flat = $derived(ADAPTERS.filter((a) => !shown.some((s) => s.name === a)));
  const adaptTop = $derived(Math.max(6, Math.ceil((Math.max(...rep.adapt.flatMap((a) => a.v)) * 1.2) / 5) * 5));
</script>

{#snippet legend(items: { label: string; color: string; dash?: boolean; box?: boolean }[])}
  <div class="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
    {#each items as it (it.label)}
      <span class="inline-flex items-center gap-1.5">
        {#if it.box}
          <span class="h-2.5 w-3 rounded-[2px] border" style="border-color:{it.color};background:{it.color}40"></span>
        {:else}
          <span class="h-0 w-4 border-t-2" style="border-color:{it.color};border-style:{it.dash ? 'dashed' : 'solid'}"></span>
        {/if}
        {it.label}
      </span>
    {/each}
  </div>
{/snippet}

{#if id === 'basic'}
  <table class="w-full max-w-md text-sm">
    <tbody class="divide-y divide-gray-100">
      {#each [['Sample', sample], ['Mate', `R${rep.mate}`], ['Total Sequences', fmt(rep.reads)], ['Total Bases', `${(rep.bases / 1e6).toFixed(1)} Mbp`], ['Sequence length', '151'], ['%GC', rep.gc.toFixed(0)], ['Mean quality', rep.meanQ.toFixed(1)]] as [k, v] (k)}
        <tr><th class="py-1.5 pr-6 text-left font-medium text-gray-600">{k}</th><td class="py-1.5 tabular-nums text-gray-900">{v}</td></tr>
      {/each}
    </tbody>
  </table>
{:else if id === 'pbq'}
  {@render legend([{ label: 'Middle half', color: CAT[0], box: true }, { label: 'Median', color: '#134e4a' }, { label: '10–90%', color: '#4b5563' }, { label: 'Mean', color: CAT[1] }])}
  <FqPlot
    n={BINS.length}
    xLabel={(i) => `${binX(i)}`}
    xNum={binX}
    xTitle="Position in read (bp)"
    y1={40}
    bands={[
      { from: 0, to: 20, fill: '#fee2e2' },
      { from: 20, to: 28, fill: '#fef3c7' },
      { from: 28, to: 40, fill: '#dcfce7' }
    ]}
    label="Quality scores across all bases"
  >
    {#snippet marks(f)}
      {#each rep.pbq as b, i (i)}
        {@const w = Math.min(14, f.bw * 0.6)}
        <line x1={f.x(i)} x2={f.x(i)} y1={f.y(b.lo)} y2={f.y(b.hi)} stroke="#4b5563" stroke-width="1" />
        <rect x={f.x(i) - w / 2} width={w} y={f.y(b.q3)} height={Math.max(1, f.y(b.q1) - f.y(b.q3))} fill="{CAT[0]}55" stroke={CAT[0]} rx="1" />
        <line x1={f.x(i) - w / 2} x2={f.x(i) + w / 2} y1={f.y(b.med)} y2={f.y(b.med)} stroke="#134e4a" stroke-width="2" />
      {/each}
      <path d={line(f, rep.pbq.map((b) => b.mean))} fill="none" stroke={CAT[1]} stroke-width="2" stroke-linejoin="round" />
    {/snippet}
    {#snippet tip(i)}
      {@const b = rep.pbq[i]}
      <div class="text-gray-900">Position {binLabel(BINS[i])}</div>
      <div class="text-gray-500 tabular-nums">median {b.med.toFixed(1)} · mean {b.mean.toFixed(1)}</div>
      <div class="text-gray-500 tabular-nums">middle half {b.q1.toFixed(0)}–{b.q3.toFixed(0)} · 10–90% {b.lo.toFixed(0)}–{b.hi.toFixed(0)}</div>
    {/snippet}
  </FqPlot>
{:else if id === 'psq'}
  <FqPlot n={psq.length} xLabel={(i) => `${i + Q0}`} xNum={(i) => i + Q0} xTitle="Mean sequence quality (Phred)" y1={roundUp(Math.max(...psq))} yFmt={compactN} label="Quality score distribution over all sequences">
    {#snippet marks(f)}
      <path d={line(f, psq)} fill="none" stroke={CAT[0]} stroke-width="2" stroke-linejoin="round" />
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">Q{i + Q0}</div>
      <div class="text-gray-500 tabular-nums">{fmt(psq[i])} reads</div>
    {/snippet}
  </FqPlot>
{:else if id === 'pbc'}
  {@render legend(BASES.map((b) => ({ label: b.b, color: b.c })))}
  <FqPlot n={BINS.length} xLabel={(i) => `${binX(i)}`} xNum={binX} xTitle="Position in read (bp)" y1={100} yFmt={(v) => `${v}%`} label="Sequence content across all bases">
    {#snippet marks(f)}
      {#each BASES as b (b.b)}
        <path d={line(f, rep.pbc.map((p) => p[b.b]))} fill="none" stroke={b.c} stroke-width="2" stroke-linejoin="round" />
      {/each}
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">Position {binLabel(BINS[i])}</div>
      <div class="text-gray-500 tabular-nums">{BASES.map((b) => `${b.b} ${rep.pbc[i][b.b].toFixed(0)}%`).join(' · ')}</div>
    {/snippet}
  </FqPlot>
{:else if id === 'gc'}
  {@render legend([{ label: 'Observed', color: CAT[0] }, { label: 'Theoretical', color: INK.mark, dash: true }])}
  <FqPlot n={101} xLabel={(i) => `${i}`} xTitle="Mean GC content (%)" y1={roundUp(Math.max(...rep.gcObs, ...rep.gcTheo))} yFmt={compactN} label="GC distribution over all sequences">
    {#snippet marks(f)}
      <path d={line(f, rep.gcTheo)} fill="none" stroke={INK.mark} stroke-width="2" stroke-dasharray="5 3" />
      <path d={line(f, rep.gcObs)} fill="none" stroke={CAT[0]} stroke-width="2" stroke-linejoin="round" />
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">{i}% GC</div>
      <div class="text-gray-500 tabular-nums">{fmt(rep.gcObs[i])} reads · normal {fmt(Math.round(rep.gcTheo[i]))}</div>
    {/snippet}
  </FqPlot>
{:else if id === 'n'}
  <FqPlot n={BINS.length} xLabel={(i) => `${binX(i)}`} xNum={binX} xTitle="Position in read (bp)" y1={100} yFmt={(v) => `${v}%`} label="N content across all bases">
    {#snippet marks(f)}
      <path d={line(f, rep.n)} fill="none" stroke={CAT[0]} stroke-width="2" stroke-linejoin="round" />
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">Position {binLabel(BINS[i])}</div>
      <div class="text-gray-500 tabular-nums">N {pct(rep.n[i], 2)}</div>
    {/snippet}
  </FqPlot>
{:else if id === 'len'}
  <FqPlot n={lenRange.length} xLabel={(i) => `${lenRange[i].l}`} xTitle="Sequence length (bp)" y1={roundUp(Math.max(...lenRange.map((d) => d.c)))} yFmt={compactN} label="Distribution of sequence lengths over all sequences">
    {#snippet marks(f)}
      {#each lenRange as d, i (d.l)}
        {@const w = Math.min(48, f.bw * 0.6)}
        {#if d.c}<rect x={f.x(i) - w / 2} width={w} y={f.y(d.c)} height={f.y(0) - f.y(d.c)} fill={CAT[0]} rx="2" />{/if}
      {/each}
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">{lenRange[i].l} bp</div>
      <div class="text-gray-500 tabular-nums">{fmt(lenRange[i].c)} reads</div>
    {/snippet}
  </FqPlot>
{:else if id === 'dup'}
  <p class="mb-2 text-xs text-gray-600">Remaining if deduplicated: <span class="font-medium text-gray-900 tabular-nums">{pct(rep.remaining)}</span></p>
  {@render legend([{ label: '% of deduplicated', color: CAT[0] }, { label: '% of total', color: CAT[2] }])}
  <FqPlot n={DUP_LEVELS.length} xLabel={(i) => DUP_LEVELS[i]} xTitle="Sequence duplication level" y1={100} yFmt={(v) => `${v}%`} label="Sequence duplication levels">
    {#snippet marks(f)}
      <path d={line(f, rep.dup.dedup)} fill="none" stroke={CAT[0]} stroke-width="2" stroke-linejoin="round" />
      <path d={line(f, rep.dup.total)} fill="none" stroke={CAT[2]} stroke-width="2" stroke-linejoin="round" />
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">Seen {DUP_LEVELS[i]}×</div>
      <div class="text-gray-500 tabular-nums">{pct(rep.dup.dedup[i])} of distinct · {pct(rep.dup.total[i])} of reads</div>
    {/snippet}
  </FqPlot>
{:else if id === 'over'}
  {#if rep.over.length}
    <div class="-mx-4 overflow-x-auto sm:mx-0">
      <table class="min-w-full text-sm">
        <thead>
          <tr class="border-b border-gray-200 text-left text-xs text-gray-500">
            <th class="px-4 py-2 font-medium sm:pl-0">Sequence</th>
            <th class="px-2 py-2 text-right font-medium">Count</th>
            <th class="px-2 py-2 text-right font-medium">%</th>
            <th class="px-4 py-2 font-medium sm:pr-0">Possible source</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          {#each rep.over as o (o.seq)}
            <tr class="align-top">
              <td class="px-4 py-2 font-mono text-[11px] break-all text-gray-700 sm:pl-0">{o.seq}</td>
              <td class="px-2 py-2 text-right tabular-nums">{fmt(o.count)}</td>
              <td class="px-2 py-2 text-right tabular-nums">{o.pct.toFixed(2)}</td>
              <td class="px-4 py-2 sm:pr-0 {o.source === 'No Hit' ? 'text-gray-500' : 'font-medium text-gray-900'}">{o.source}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <p class="text-sm text-gray-500">No overrepresented sequences.</p>
  {/if}
{:else if id === 'adapt'}
  {@render legend([...shown.map((a, k) => ({ label: a.name, color: CAT[k] })), ...(flat.length ? [{ label: `${flat.length} others, 0%`, color: INK.axis }] : [])])}
  <FqPlot n={BINS.length} xLabel={(i) => `${binX(i)}`} xNum={binX} xTitle="Position in read (bp)" y1={adaptTop} yFmt={(v) => `${v}%`} label="Cumulative % of reads with an adapter, by position">
    {#snippet marks(f)}
      {#each [5, 10].filter((t) => t <= adaptTop) as t (t)}
        <line x1={f.x(0) - f.bw / 2} x2={f.x(BINS.length - 1) + f.bw / 2} y1={f.y(t)} y2={f.y(t)} stroke={t === 5 ? '#d97706' : '#dc2626'} stroke-dasharray="3 3" />
      {/each}
      <path d={line(f, rep.n.map(() => 0))} fill="none" stroke={INK.axis} stroke-width="2" />
      {#each shown as a, k (a.name)}
        <path d={line(f, a.v)} fill="none" stroke={CAT[k]} stroke-width="2" stroke-linejoin="round" />
      {/each}
    {/snippet}
    {#snippet tip(i)}
      <div class="text-gray-900">Position {binLabel(BINS[i])}</div>
      {#each shown as a (a.name)}<div class="text-gray-500 tabular-nums">{a.name} {pct(a.v[i], 2)}</div>{/each}
    {/snippet}
  </FqPlot>
  <p class="mt-1 text-xs text-gray-500">Dashed: warn at 5%, fail at 10%.</p>
{/if}
