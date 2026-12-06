<script lang="ts">
  // Sample QC as MultiQC's General Statistics table: one row per sample, a bar in
  // each number's cell, and the cell tinted when it's out of range. Opens on the
  // samples that need a look.
  import Card from '$lib/ui/Card.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Caption from './Caption.svelte';
  import RunSevIcon from './RunSevIcon.svelte';
  import { POOLS, compactN, median, sampleChecks, type Samp } from './run.data';

  type Key = 'reads' | 'passing' | 'bio' | 'meanQ' | 'gc';
  type Row = { s: Samp; id: string; well: string; sev: Record<Key, 'pass' | 'warn' | 'fail'>; worst: 'pass' | 'warn' | 'fail'; issues: string };
  const LABEL: Record<Key, string> = { reads: 'reads', passing: '% passing', bio: '% non-host', meanQ: 'mean Q', gc: '% GC' };

  let poolName = $state(POOLS[0].name);
  let show = $state<'look' | 'all'>('look');
  const pool = $derived(POOLS.find((p) => p.name === poolName)!);
  const all = $derived.by((): Row[] => {
    const bio = pool.samples.filter((s) => !s.blank);
    const med = median(bio.map((s) => s.passing));
    return bio.map((s) => {
      const sev = sampleChecks(s, med);
      const keys = (Object.keys(sev) as Key[]).filter((k) => sev[k] !== 'pass');
      const worst = keys.some((k) => sev[k] === 'fail') ? 'fail' : keys.length ? 'warn' : 'pass';
      return { s, id: s.id, well: s.well, sev, worst, issues: keys.map((k) => LABEL[k]).join(', ') };
    });
  });
  const look = $derived(all.filter((r) => r.worst !== 'pass'));
  const rows = $derived(show === 'look' ? look : all);
  const maxReads = $derived(Math.max(...all.map((r) => r.s.passing)));

  const TINT = { pass: '', warn: 'bg-amber-50 text-amber-900', fail: 'bg-red-50 text-red-800' };
  const columns: Col<Row>[] = [
    { name: 'worst', label: '', cell: sevCell, width: 36, sortable: false },
    { name: 'id', label: 'Sample', mono: true },
    { name: 'well', label: 'Well' },
    { name: 'reads', label: 'Reads', align: 'right', value: (r) => r.s.passing, cell: readsCell, sortDescFirst: true, width: 120 },
    { name: 'passing', label: '% pass', align: 'right', value: (r) => r.s.passing / (r.s.raw || 1), cell: passCell, width: 96 },
    { name: 'bio', label: '% non-host', align: 'right', value: (r) => r.s.bio, cell: bioCell, width: 96 },
    { name: 'meanQ', label: 'Mean Q', align: 'right', value: (r) => r.s.meanQ, cell: qCell },
    { name: 'gc', label: '% GC', align: 'right', value: (r) => r.s.gc, cell: gcCell }
  ];
</script>

{#snippet bar(r: Row, k: Key, frac: number, text: string)}
  <span class="relative -mx-2 -my-1 block px-2 py-1 tabular-nums {TINT[r.sev[k]]}">
    <span class="absolute inset-y-1 left-1 rounded-sm bg-gray-200/70" style="width:calc({Math.max(frac, 0) * 100}% - 8px)"></span>
    <span class="relative">{text}</span>
  </span>
{/snippet}
{#snippet plain(r: Row, k: Key, text: string)}<span class="-mx-2 -my-1 block px-2 py-1 tabular-nums {TINT[r.sev[k]]}">{text}</span>{/snippet}
{#snippet sevCell(r: Row)}<span title={r.issues || 'All checks pass'}><RunSevIcon sev={r.worst} size={14} /></span>{/snippet}
{#snippet readsCell(r: Row)}{@render bar(r, 'reads', r.s.passing / maxReads, compactN(r.s.passing))}{/snippet}
{#snippet passCell(r: Row)}{@render bar(r, 'passing', r.s.passing / (r.s.raw || 1), r.s.raw ? `${((r.s.passing / r.s.raw) * 100).toFixed(0)}` : '—')}{/snippet}
{#snippet bioCell(r: Row)}{@render bar(r, 'bio', r.s.bio, (r.s.bio * 100).toFixed(0))}{/snippet}
{#snippet qCell(r: Row)}{@render plain(r, 'meanQ', r.s.meanQ.toFixed(1))}{/snippet}
{#snippet gcCell(r: Row)}{@render plain(r, 'gc', r.s.gc.toFixed(1))}{/snippet}

<Caption
  what="Sample QC, MultiQC style: which samples are off, and on what."
  feeds="…/sequenced-sample/list (read counts) + …/qc-report (mean Q, GC per sample)"
/>

<Card title="General statistics" bodyClass="">
  {#snippet actions()}
    <div class="flex flex-wrap items-center gap-2">
      <SegmentedControl label="Pool" size="xs" bind:value={poolName} options={POOLS.map((p) => ({ value: p.name, label: p.name }))} />
      <SegmentedControl
        label="Show"
        size="xs"
        bind:value={show}
        options={[
          { value: 'look', label: `Needs a look (${look.length})` },
          { value: 'all', label: `All (${all.length})` }
        ]}
      />
    </div>
  {/snippet}
  <Grid {columns} {rows} pageSize={10} search={false} count={false} columnMenu={false} compact empty="Every sample passes." />
  <p class="flex flex-wrap gap-x-4 gap-y-1 border-t border-gray-100 px-4 py-2 text-xs text-gray-500 sm:px-6">
    <span><span class="mr-1 inline-block size-2.5 rounded-sm bg-amber-100 align-middle ring-1 ring-amber-300"></span>warn</span>
    <span><span class="mr-1 inline-block size-2.5 rounded-sm bg-red-100 align-middle ring-1 ring-red-300"></span>fail</span>
    <span>Reads: under 25% / 10% of median · Q: under 30 / 25 · non-host: under 60% / 30%</span>
  </p>
</Card>
