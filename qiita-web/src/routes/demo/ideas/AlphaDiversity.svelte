<script lang="ts">
  // Alpha diversity by a metadata group, rarefaction curves, and a PERMANOVA line
  // under the study's PCoA.
  import Card from '$lib/ui/Card.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Caption from './Caption.svelte';
  import Tip from '$lib/ui/ChartTip.svelte';
  import { path, scale, ticks } from '$lib/chart';
  import { CAT, GROUPS, INK, alpha, fmt, median, quantile, rarefaction, rng } from './data';

  let metric = $state<'shannon' | 'observed'>('shannon');
  const color = Object.fromEntries(GROUPS.map((g, i) => [g, CAT[i]]));
  const vals = $derived(alpha.map((a) => (metric === 'shannon' ? a.shannon : a.observed)));
  const lo = $derived(Math.min(...vals) * 0.9);
  const hi = $derived(Math.max(...vals) * 1.05);

  // Box plot.
  const W = 380, H = 260, L = 40, R = 10, T = 10, B = 28;
  const band = (W - L - R) / GROUPS.length;
  const y = $derived(scale(lo, hi, H - B, T));
  const jit = rng(4);
  const jx = alpha.map(() => (jit() - 0.5) * band * 0.45);
  const boxes = $derived(
    GROUPS.map((g, i) => {
      const v = alpha.flatMap((a, k) => (a.group === g ? [vals[k]] : []));
      return { g, i, n: v.length, q1: quantile(v, 0.25), med: median(v), q3: quantile(v, 0.75), min: quantile(v, 0.02), max: quantile(v, 0.98) };
    })
  );
  let hover = $state<{ x: number; y: number; label: string; v: number } | null>(null);

  // Rarefaction: 12 samples per group.
  const RW = 380, RH = 260, RL = 40;
  const DEPTH = 40000, RAREFY = 5000;
  const curves = GROUPS.flatMap((g) => alpha.filter((a) => a.group === g).slice(0, 12).map((a) => ({ g, pts: rarefaction(a.observed, Math.min(DEPTH, a.s.filtered)) })));
  const rx = scale(0, DEPTH, RL, RW - R);
  const ry = scale(0, 320, RH - B, T);

  // PCoA mock: three loose clusters.
  const pr = rng(12);
  const centre: Record<string, [number, number]> = { stool: [-0.22, 0.04], saliva: [0.18, 0.16], skin: [0.12, -0.2] };
  const pcoa = alpha.slice(0, 180).map((a) => ({ g: a.group, x: centre[a.group][0] + (pr() - 0.5) * 0.24, y: centre[a.group][1] + (pr() - 0.5) * 0.22 }));
  const px = scale(-0.45, 0.4, 20, 360);
  const py = scale(-0.4, 0.35, 230, 10);
</script>

<Caption
  what="Diversity: alpha by group, rarefaction curves, and PERMANOVA beside the existing PCoA."
  feeds="feature table Arrow → miint rarefy / alpha / permanova in the browser"
/>

{#snippet legend()}
  <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
    {#each GROUPS as g (g)}<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-full" style="background:{color[g]}"></span>{g}</span>{/each}
  </div>
{/snippet}

<div class="space-y-6">
  <div class="grid gap-6 lg:grid-cols-2">
    <Card title="Alpha diversity by sample_type">
      {#snippet actions()}
        <SegmentedControl label="Metric" size="xs" bind:value={metric} options={[{ value: 'shannon', label: 'Shannon' }, { value: 'observed', label: 'Observed' }]} />
      {/snippet}
      <div class="relative">
        <svg viewBox="0 0 {W} {H}" class="h-auto w-full" role="img" aria-label="Alpha diversity box plots">
          {#each ticks(lo, hi, 4) as t (t)}
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={INK.grid} />
            <text x={L - 6} y={y(t) + 3} text-anchor="end" class="fill-gray-500 text-[10px]">{metric === 'shannon' ? t.toFixed(1) : t}</text>
          {/each}
          <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke={INK.axis} />
          {#each alpha as a, k (a.s.id)}
            {@const cx = L + band * (GROUPS.indexOf(a.group) + 0.5) + jx[k]}
            <circle {cx} cy={y(vals[k])} r="2" fill={color[a.group]} fill-opacity="0.35" />
          {/each}
          {#each boxes as b (b.g)}
            {@const cx = L + band * (b.i + 0.5)}
            {@const bw = band * 0.32}
            <line x1={cx} x2={cx} y1={y(b.min)} y2={y(b.max)} stroke="#374151" />
            <rect x={cx - bw / 2} y={y(b.q3)} width={bw} height={y(b.q1) - y(b.q3)} rx="3" fill="white" fill-opacity="0.6" stroke="#374151" />
            <line x1={cx - bw / 2} x2={cx + bw / 2} y1={y(b.med)} y2={y(b.med)} stroke="#111827" stroke-width="2" />
            <text x={cx} y={H - 10} text-anchor="middle" class="fill-gray-600 text-[11px]">{b.g} ({b.n})</text>
            <rect
              x={cx - band / 2}
              y={T}
              width={band}
              height={H - T - B}
              fill="transparent"
              role="presentation"
              onmouseenter={() => (hover = { x: cx, y: y(b.q3), label: b.g, v: b.med })}
              onmouseleave={() => (hover = null)}
            />
          {/each}
        </svg>
        {#if hover}
          <Tip x={hover.x} y={hover.y} w={W} h={H}>{hover.label} · median {metric === 'shannon' ? hover.v.toFixed(2) : hover.v}</Tip>
        {/if}
      </div>
      <p class="mt-2 text-xs text-gray-500">Kruskal–Wallis H = 212.4, p &lt; 0.001 · rarefied to {fmt(RAREFY)}</p>
    </Card>

    <Card title="Rarefaction">
      {#snippet actions()}{@render legend()}{/snippet}
      <svg viewBox="0 0 {RW} {RH}" class="h-auto w-full" role="img" aria-label="Rarefaction curves">
        {#each ticks(0, 300, 3) as t (t)}
          <line x1={RL} x2={RW - R} y1={ry(t)} y2={ry(t)} stroke={INK.grid} />
          <text x={RL - 6} y={ry(t) + 3} text-anchor="end" class="fill-gray-500 text-[10px]">{t}</text>
        {/each}
        {#each ticks(0, DEPTH, 4) as t (t)}
          <text x={rx(t)} y={RH - 10} text-anchor="middle" class="fill-gray-500 text-[10px]">{t / 1000}k</text>
        {/each}
        <line x1={RL} x2={RW - R} y1={RH - B} y2={RH - B} stroke={INK.axis} />
        {#each curves as c, i (i)}
          <path d={path(c.pts.map((p) => [rx(p.d), ry(p.y)]))} fill="none" stroke={color[c.g]} stroke-width="1.5" stroke-opacity="0.6" />
        {/each}
        <line x1={rx(RAREFY)} x2={rx(RAREFY)} y1={T} y2={RH - B} stroke="#374151" stroke-dasharray="3 3" />
        <text x={rx(RAREFY) + 4} y={T + 10} class="fill-gray-700 text-[10px]">depth {fmt(RAREFY)}</text>
      </svg>
      <p class="mt-2 text-xs text-gray-500">Observed features by reads sampled, 12 samples per group.</p>
    </Card>
  </div>

  <Card title="Beta diversity">
    {#snippet actions()}{@render legend()}{/snippet}
    <div class="grid items-center gap-6 lg:grid-cols-[minmax(0,26rem)_1fr]">
      <svg viewBox="0 0 380 250" class="h-auto w-full" role="img" aria-label="PCoA, unweighted UniFrac">
        <line x1="20" x2="360" y1={py(0)} y2={py(0)} stroke={INK.grid} />
        <line x1={px(0)} x2={px(0)} y1="10" y2="230" stroke={INK.grid} />
        {#each pcoa as p, i (i)}<circle cx={px(p.x)} cy={py(p.y)} r="3" fill={color[p.g]} fill-opacity="0.7" stroke="white" stroke-width="1" />{/each}
        <text x="360" y="244" text-anchor="end" class="fill-gray-500 text-[10px]">PC1 (31.2%)</text>
        <text x="24" y="20" class="fill-gray-500 text-[10px]">PC2 (12.7%)</text>
      </svg>
      <div class="space-y-3">
        <p class="text-xs font-medium text-gray-500">PERMANOVA · sample_type</p>
        <p class="text-sm text-gray-900">
          pseudo-F <span class="font-semibold tabular-nums">48.6</span> · R² <span class="font-semibold tabular-nums">0.214</span> · p
          <span class="font-semibold tabular-nums">0.001</span>
        </p>
        <p class="text-xs text-gray-500">999 permutations, {alpha.length} samples, unweighted UniFrac at {fmt(RAREFY)} reads.</p>
      </div>
    </div>
  </Card>
</div>
