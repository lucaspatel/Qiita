<script lang="ts">
  // Pool QC dashboard: depth per sample with the median and outlier bands, blanks
  // against samples, and spike-in against biological reads.
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Caption from './Caption.svelte';
  import Stat from './Stat.svelte';
  import Tip from './Tip.svelte';
  import { logTicks, scale } from './chart';
  import { CAT, INK, POOL, STATUS, compactN, cv, fmt, median, outliers, quantile, rng, type Sample } from './data';

  const samples = POOL.samples;
  const bio = samples.filter((s) => !s.blank);
  const blanks = samples.filter((s) => s.blank);
  const med = median(bio.map((s) => s.filtered));
  const top = quantile(bio.map((s) => s.filtered), 0.99);
  const flagged = outliers(samples);
  const cvBio = cv(bio.map((s) => s.filtered));
  // A blank is flagged past 10% of the samples' median.
  const BLANK_LIMIT = 0.1 * med;
  const hotBlanks = blanks.filter((b) => b.filtered > BLANK_LIMIT);

  // Strip: log depth, samples above, blanks below; zero reads sit left of the axis.
  const W = 760, H = 184, L = 64, R = 14, T = 22, B = 26;
  const x = scale(2, 5.35, L + 18, W - R);
  const xv = (v: number) => (v <= 0 ? L + 4 : x(Math.log10(Math.max(v, 100))));
  const jit = rng(3);
  const pts = samples.map((s) => ({ s, x: xv(s.filtered), y: s.blank ? T + 96 + jit() * 18 : T + 8 + jit() * 72 }));
  const flaggedIds = new Set(flagged.map((f) => f.s.id));
  let hover = $state<{ s: Sample; x: number; y: number } | null>(null);

  // Spike-in scatter, log-log.
  const SW = 360, SH = 240, SL = 44, SB = 28, ST = 8, SR = 10;
  const sx = scale(2, 5.2, SL, SW - SR);
  const sy = scale(1.7, 4.3, SH - SB, ST + 10);
  const lg = (v: number) => Math.log10(Math.max(v, 100));
  let hoverS = $state<{ s: Sample; x: number; y: number } | null>(null);
</script>

<Caption
  what="Pool QC: depth spread, outliers, blanks and spike-in at a glance."
  feeds="GET /sequencing-run/{'{r}'}/sequenced-pool/{'{p}'}/sequenced-sample/list → quality_filtered_read_count_r1r2, host_filter.outcome=='control', spikein_read_count_r1r2"
/>

<div class="space-y-6">
  <div class="grid grid-cols-2 gap-3 sm:grid-cols-5">
    <Stat label="Samples" value={fmt(bio.length)} note="{blanks.length} blanks" />
    <Stat label="Median depth" value={compactN(med)} note="passing QC" />
    <Stat label="CV" value={cvBio.toFixed(2)} note="samples only" />
    <Stat label="Outliers" value={String(flagged.length)} tone={flagged.length ? 'warn' : undefined} />
    <Stat label="Blanks over limit" value={String(hotBlanks.length)} tone={hotBlanks.length ? 'fail' : undefined} />
  </div>

  <Card title="Reads per sample">
    {#snippet actions()}
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
        <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full" style="background:{CAT[0]}"></span>Sample</span>
        <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full border-2" style="border-color:{CAT[1]}"></span>Blank</span>
        <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full ring-2 ring-red-600"></span>Outlier</span>
      </div>
    {/snippet}
    <div class="overflow-x-auto"><div class="relative min-w-[36rem]">
      <svg viewBox="0 0 {W} {H}" class="h-auto w-full" role="img" aria-label="Reads passing QC per sample, log scale">
        <rect x={L} y={T} width={xv(med * 0.1) - L} height={H - T - B} fill="#fef2f2" fill-opacity="0.7" />
        <rect x={xv(top)} y={T} width={W - R - xv(top)} height={H - T - B} fill="#fffbeb" />
        {#each logTicks(100, 2e5) as t (t)}
          <line x1={xv(t)} x2={xv(t)} y1={T} y2={H - B} stroke={INK.grid} />
          <text x={xv(t)} y={H - 8} text-anchor="middle" class="fill-gray-500 text-[10px]">{compactN(t)}</text>
        {/each}
        <text x={L + 4} y={H - 8} text-anchor="middle" class="fill-gray-500 text-[10px]">0</text>
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke={INK.axis} />
        <text x={L - 8} y={T + 47} text-anchor="end" class="fill-gray-500 text-[11px]">Samples</text>
        <text x={L - 8} y={T + 108} text-anchor="end" class="fill-gray-500 text-[11px]">Blanks</text>
        <line x1={xv(med)} x2={xv(med)} y1={T} y2={H - B} stroke="#374151" stroke-dasharray="3 3" />
        <text x={xv(med)} y={T - 8} text-anchor="middle" class="fill-gray-700 text-[10px]">median {compactN(med)}</text>
        <text x={xv(med * 0.1)} y={T - 8} text-anchor="end" class="fill-red-700 text-[10px]">&lt; 10% of median</text>
        <text x={W - R} y={T - 8} text-anchor="end" class="fill-amber-700 text-[10px]">top 1%</text>
        <line x1={xv(BLANK_LIMIT)} x2={xv(BLANK_LIMIT)} y1={T + 90} y2={H - B} stroke={STATUS.fail} stroke-width="1" />
        {#each pts as p (p.s.id)}
          <circle
            cx={p.x}
            cy={p.y}
            r={flaggedIds.has(p.s.id) || p.s.tag === 'contaminated' ? 3.5 : 2.6}
            fill={p.s.blank ? 'white' : CAT[0]}
            fill-opacity={p.s.blank ? 1 : 0.55}
            stroke={flaggedIds.has(p.s.id) || p.s.filtered > BLANK_LIMIT && p.s.blank ? STATUS.fail : p.s.blank ? CAT[1] : 'none'}
            stroke-width={p.s.blank ? 1.5 : 2}
          />
        {/each}
        {#each pts as p (p.s.id)}
          <circle cx={p.x} cy={p.y} r="6" fill="transparent" role="presentation" onmouseenter={() => (hover = p)} onmouseleave={() => (hover = null)} />
        {/each}
      </svg>
      {#if hover}
        <Tip x={hover.x} y={hover.y} w={W} h={H}>
          <div class="font-mono text-gray-900">{hover.s.id}</div>
          <div class="text-gray-500">{hover.s.well} · {fmt(hover.s.filtered)} reads</div>
        </Tip>
      {/if}
    </div></div>
  </Card>

  <div class="grid gap-6 lg:grid-cols-2">
    <Card title="Outliers ({flagged.length})" bodyClass="">
      <div class="overflow-x-auto"><table class="w-full text-sm">
        <thead class="text-left text-xs text-gray-500">
          <tr class="border-b border-gray-200">
            <th class="px-4 py-2 font-medium sm:px-6">Sample</th>
            <th class="px-2 py-2 font-medium">Well</th>
            <th class="px-2 py-2 text-right font-medium">Reads</th>
            <th class="px-4 py-2 font-medium sm:px-6">Why</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          {#each flagged.slice(0, 10) as f (f.s.id)}
            <tr>
              <td class="px-4 py-1.5 font-mono text-xs sm:px-6">{f.s.id}</td>
              <td class="px-2 py-1.5 text-gray-500">{f.s.well}</td>
              <td class="px-2 py-1.5 text-right tabular-nums">{fmt(f.s.filtered)}</td>
              <td class="px-4 py-1.5 sm:px-6"><Badge tone={f.why === 'Top 1%' ? 'amber' : 'red'}>{f.why}</Badge></td>
            </tr>
          {/each}
        </tbody>
      </table></div>
      {#if flagged.length > 10}<p class="border-t border-gray-100 px-4 py-2 text-xs text-gray-500 sm:px-6">and {flagged.length - 10} more</p>{/if}
    </Card>

    <Card title="Blanks vs samples">
      {#each hotBlanks as b (b.id)}
        <Alert tone="error" class="mb-4" title="Possible contamination">
          <span class="font-mono">{b.id}</span> has {fmt(b.filtered)} reads, {((b.filtered / med) * 100).toFixed(0)}% of the sample median
          (limit 10%). Check neighbours in row {b.well[0]} for well-to-well or index hopping.
        </Alert>
      {/each}
      <dl class="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
        <div><dt class="text-xs text-gray-500">Blank median</dt><dd class="font-medium tabular-nums">{fmt(median(blanks.map((b) => b.filtered)))}</dd></div>
        <div><dt class="text-xs text-gray-500">Sample median</dt><dd class="font-medium tabular-nums">{fmt(med)}</dd></div>
        <div><dt class="text-xs text-gray-500">Ratio</dt><dd class="font-medium tabular-nums">{((median(blanks.map((b) => b.filtered)) / med) * 100).toFixed(1)}%</dd></div>
        <div><dt class="text-xs text-gray-500">Limit</dt><dd class="font-medium tabular-nums">{fmt(Math.round(BLANK_LIMIT))}</dd></div>
      </dl>
      <div class="mt-4 space-y-1">
        {#each [...blanks].sort((a, b) => b.filtered - a.filtered).slice(0, 6) as b (b.id)}
          <div class="grid grid-cols-[9rem_1fr_3.5rem] items-center gap-2 text-xs">
            <span class="truncate font-mono text-gray-700">{b.id}</span>
            <div class="h-1.5 overflow-hidden rounded-full bg-gray-100">
              <div class="h-full rounded-full" style="width:{Math.min(100, (b.filtered / med) * 100)}%;background:{b.filtered > BLANK_LIMIT ? STATUS.fail : INK.mark}"></div>
            </div>
            <span class="text-right text-gray-600 tabular-nums">{compactN(b.filtered)}</span>
          </div>
        {/each}
        <p class="pt-1 text-xs text-gray-500">Top 6 of {blanks.length} blanks; bar = share of the sample median.</p>
      </div>
    </Card>
  </div>

  <Card title="Spike-in vs biological reads">
    <div class="grid gap-6 lg:grid-cols-[minmax(0,26rem)_1fr]">
      <div class="relative">
        <svg viewBox="0 0 {SW} {SH}" class="h-auto w-full" role="img" aria-label="Spike-in reads against biological reads, log-log">
          {#each logTicks(100, 1e5) as t (t)}
            <line x1={sx(Math.log10(t))} x2={sx(Math.log10(t))} y1={ST} y2={SH - SB} stroke={INK.grid} />
            <text x={sx(Math.log10(t))} y={SH - 10} text-anchor="middle" class="fill-gray-500 text-[10px]">{compactN(t)}</text>
          {/each}
          {#each logTicks(100, 1e4) as t (t)}
            <line x1={SL} x2={SW - SR} y1={sy(Math.log10(t))} y2={sy(Math.log10(t))} stroke={INK.grid} />
            <text x={SL - 6} y={sy(Math.log10(t)) + 3} text-anchor="end" class="fill-gray-500 text-[10px]">{compactN(t)}</text>
          {/each}
          <line x1={SL} x2={SW - SR} y1={SH - SB} y2={SH - SB} stroke={INK.axis} />
          <text x={SL - 6} y={ST + 2} text-anchor="end" class="fill-gray-500 text-[10px]">spike-in</text>
          {#each samples.filter((s) => s.filtered > 0) as s (s.id)}
            {@const px = sx(lg(s.filtered - s.spikein))}
            {@const py = sy(lg(s.spikein))}
            <circle cx={px} cy={py} r="2.6" fill={s.blank ? 'white' : CAT[0]} fill-opacity={s.blank ? 1 : 0.5} stroke={s.blank ? CAT[1] : 'none'} stroke-width="1.5" />
            <circle cx={px} cy={py} r="6" fill="transparent" role="presentation" onmouseenter={() => (hoverS = { s, x: px, y: py })} onmouseleave={() => (hoverS = null)} />
          {/each}
        </svg>
        {#if hoverS}
          <Tip x={hoverS.x} y={hoverS.y} w={SW} h={SH}>
            <div class="font-mono text-gray-900">{hoverS.s.id}</div>
            <div class="text-gray-500">{fmt(hoverS.s.filtered - hoverS.s.spikein)} biological · {fmt(hoverS.s.spikein)} spike-in</div>
          </Tip>
        {/if}
        <p class="mt-1 text-center text-xs text-gray-500">Biological reads →</p>
      </div>
      <div class="space-y-2 text-sm text-gray-600">
        <p>Spike-in reads track the DNA that went in: low-input samples sit up and left, blanks highest.</p>
        <p>Median spike-in share {(median(bio.map((s) => s.spikein / Math.max(1, s.filtered))) * 100).toFixed(1)}%; {bio.filter((s) => s.spikein / Math.max(1, s.filtered) > 0.08).length} samples over 8%.</p>
      </div>
    </div>
  </Card>
</div>
