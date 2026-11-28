<script lang="ts">
  // SynDNA spike-in calibration over some samples: each one's ladder (reads per
  // insert against its dose) and its biological reads per SynDNA read, which tracks
  // how much sample DNA went in.
  import { Plot, Dot, Line, Rect, HTMLTooltip } from 'svelteplot';
  import ChartTooltip from './ChartTooltip.svelte';
  import { FLAG_LABEL } from '$lib/spikein';
  import type { SpikeData } from '$lib/spikeinLoad';

  let {
    data,
    focus = null,
    compact = false
  }: {
    data: SpikeData;
    /** prep_sample_idxs drawn over the rest; one is drawn with its fit. */
    focus?: Set<number> | null;
    /** The ladder and the flagged samples only. */
    compact?: boolean;
  } = $props();

  const median = (v: number[]) => {
    const s = [...v].sort((a, b) => a - b);
    return s.length ? s[s.length >> 1] : NaN;
  };
  const rows = $derived(data.rows);
  const fitted = $derived(rows.filter((r) => r.fit));
  const flagged = $derived(rows.filter((r) => r.flags.length));
  const shares = $derived(
    rows.flatMap((r) => (r.biological != null && r.syndna + r.biological > 0 ? [r.syndna / (r.syndna + r.biological)] : []))
  );
  const summary = $derived(
    [
      `${rows.length.toLocaleString()} samples`,
      fitted.length && `median R² ${median(fitted.map((r) => r.fit!.r2)).toFixed(3)}`,
      shares.length && `${(100 * median(shares)).toFixed(1)}% SynDNA`,
      `${flagged.length} flagged`
    ]
      .filter(Boolean)
      .join(' · ')
  );

  // x = dose in multiples of the faintest insert's; a level's two inserts are spread
  // apart a little so both stay visible.
  const minLevel = $derived(Math.min(...data.levels.filter((l): l is number => l != null)));
  const dose = (level: number) => 10 ** (level - minLevel);
  const points = (reads: number[]) =>
    reads.flatMap((n, i) => {
      const l = data.levels[i];
      return l != null && n > 0 ? [{ x: dose(l) * (i % 2 ? 1.12 : 0.89), y: n }] : [];
    });
  const ladderDots = $derived(rows.flatMap((r) => points(r.reads)));
  const medianLine = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const by = new Map<number, number[]>();
    data.levels.forEach((l, i) => {
      if (l != null) by.set(l, [...(by.get(l) ?? []), ...rows.map((r) => r.reads[i]).filter((n) => n > 0)]);
    });
    return [...by.entries()].sort(([a], [b]) => a - b).map(([l, v]) => ({ x: dose(l), y: median(v) }));
  });
  const focused = $derived(focus && focus.size < rows.length ? rows.filter((r) => focus.has(r.prep_sample_idx)) : []);
  const focusDots = $derived(focused.flatMap((r) => points(r.reads)));
  const focusLine = $derived.by(() => {
    const fit = focused.length === 1 ? focused[0].fit : null;
    return fit ? medianLine.map((p) => ({ x: p.x, y: 10 ** (fit.intercept + fit.slope * (Math.log10(p.x) + minLevel)) })) : [];
  });

  // SynDNA % of reads, in 0.25% bins up to the 95th percentile; the few above it
  // share the last bin.
  const BIN = 0.25;
  const shareBins = $derived.by(() => {
    const pcts = shares.map((v) => 100 * v).sort((a, b) => a - b);
    if (!pcts.length) return [];
    const top = Math.ceil(pcts[Math.floor(0.95 * (pcts.length - 1))] / BIN);
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const m = new Map<number, number>();
    for (const v of pcts) {
      const b = Math.min(Math.floor(v / BIN), top);
      m.set(b, (m.get(b) ?? 0) + 1);
    }
    return [...m.entries()].map(([b, n]) => ({ x1: b * BIN, x2: (b + 1) * BIN, y: n, over: b === top }));
  });
  const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  const fmtDose = (d: unknown) => `10${[...String(Math.round(Math.log10(Number(d))))].map((c) => SUP[+c]).join('')}`;
</script>

<div class="space-y-3">
  <p class="text-xs text-gray-500">{summary}</p>
  <div class="grid gap-6 {compact ? '' : 'lg:grid-cols-2'}">
    <div>
      <p class="mb-1 text-xs font-medium text-gray-500">Reads per insert by dose</p>
      <Plot
        height={260}
        grid
        marginLeft={48}
        marginRight={20}
        marginBottom={36}
        x={{ type: 'log', label: false, ticks: medianLine.map((p) => p.x), tickFormat: fmtDose }}
        y={{ type: 'log', label: false }}
      >
        <Dot data={ladderDots} x="x" y="y" r={1.5} fill="#94a3b8" fillOpacity={focused.length ? 0.12 : 0.25} />
        <Line data={medianLine} x="x" y="y" stroke="#0f766e" strokeWidth={2} />
        {#if focused.length}
          <Line data={focusLine} x="x" y="y" stroke="#dc2626" strokeDasharray="4 3" />
          <Dot data={focusDots} x="x" y="y" r={focused.length === 1 ? 4 : 2} fill="#dc2626" />
        {/if}
      </Plot>
    </div>
    {#if !compact}
      <div>
        <p class="mb-1 text-xs font-medium text-gray-500">SynDNA % of reads</p>
        <Plot height={260} grid marginLeft={40} marginBottom={36} x={{ label: false, tickFormat: (d) => `${String(d)}%` }} y={{ label: false, zero: true, nice: true }}>
          <Rect data={shareBins} x1="x1" x2="x2" y1={() => 0} y2="y" fill="#0d9488" fillOpacity={0.8} insetLeft={0.5} insetRight={0.5} />
          {#snippet overlay()}
            <HTMLTooltip data={shareBins.map((b) => ({ ...b, mid: (b.x1 + b.x2) / 2 }))} x="mid" y="y">
              {#snippet children({ datum })}
                {#if datum}
                  <ChartTooltip>
                    {datum.y} samples at {datum.over ? `≥ ${datum.x1}%` : `${datum.x1}–${datum.x2}%`}
                  </ChartTooltip>
                {/if}
              {/snippet}
            </HTMLTooltip>
          {/snippet}
        </Plot>
      </div>
    {/if}
  </div>
  {#if compact && flagged.length}
    <p class="text-xs text-amber-700">
      {flagged.map((r) => `${r.biosample}: ${r.flags.map((f) => FLAG_LABEL[f]).join(', ')}`).join(' · ')}
    </p>
  {/if}
</div>
