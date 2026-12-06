<script lang="ts">
  // Plate view: the pool page's Samples card, with a Table / Plate toggle. The plate lays
  // the same rows out by well, colored by reads passing QC, so an edge row, a bad
  // column or a dirty blank beside deep wells shows as a shape; picked wells go to the
  // re-prep list.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Caption from './Caption.svelte';
  import RunNeedsBackend from './RunNeedsBackend.svelte';
  import { COLS, POOL, ROWS, STATUS, TARGET, WELLS, compactN, fmt, median, type Well } from './study.data';

  // Teal, light → dark, by reads passing QC (log bins).
  const RAMP = ['#ccfbf1', '#99f6e4', '#5eead4', '#2dd4bf', '#14b8a6', '#0d9488', '#0f766e', '#115e59'];
  const EDGES = [100, 1000, 5000, 10000, 20000, 40000, 80000];
  const bin = (v: number) => EDGES.filter((e) => v >= e).length;
  const DARK_FROM = 4; // bins from here take white text

  let layout = $state<'table' | 'plate'>('plate');
  let plate = $state(1);
  let hovered = $state<string | null>(null);
  let picked = $state<string[]>([]);

  const onPlate = $derived(WELLS.filter((w) => w.plate === plate));
  const byWell = $derived(Object.fromEntries(onPlate.map((w) => [w.well, w])));
  const key = (w: Well) => `${w.plate}:${w.well}`;
  const toggle = (w: Well) => (picked = picked.includes(key(w)) ? picked.filter((k) => k !== key(w)) : [...picked, key(w)]);

  // Patterns on a plate: a low row or column reads as one problem; a deep blank names
  // its deepest neighbours, the likely source.
  function flagsOf(p: number) {
    const all = WELLS.filter((w) => w.plate === p);
    const samples = all.filter((w) => w.kind === 'sample');
    const med = median(samples.map((w) => w.qc));
    const out: { label: string; well: string }[] = [];
    const covered: string[] = [];
    const line = (label: string, ws: Well[]) => {
      const m = median(ws.map((w) => w.qc));
      if (ws.length >= 4 && m < med * 0.4) {
        out.push({ label: `${label} low · median ${compactN(m)}`, well: ws[0].well });
        covered.push(...ws.map((w) => w.well));
      }
    };
    for (const c of COLS) line(`Column ${c}`, samples.filter((w) => w.col === c));
    for (const r of ROWS) line(`Row ${r}`, samples.filter((w) => w.well[0] === r));
    for (const w of all) {
      if (!w.issue || covered.includes(w.well)) continue;
      if (w.kind === 'blank') {
        const nb = all.filter((n) => n.kind === 'sample' && Math.abs(n.row - w.row) + Math.abs(n.col - w.col) === 1).sort((a, b) => b.qc - a.qc);
        out.push({ label: `${w.well} blank ${compactN(w.qc)}, beside ${nb.slice(0, 2).map((n) => `${n.well} ${compactN(n.qc)}`).join(', ')}`, well: w.well });
      } else out.push({ label: `${w.well} · ${w.issue}`, well: w.well });
    }
    return out;
  }
  const flagCount = [1, 2, 3, 4].map((p) => flagsOf(p).length);
  const flags = $derived(flagsOf(plate));
  const failing = $derived(onPlate.filter((w) => w.kind === 'sample' && w.verdict !== 'pass'));

  /** Whole thousands fit a well: 46k, 0.8k. */
  const kReads = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${(n / 1000).toFixed(1)}k`);
  function look(w: Well) {
    if (w.qc === 0) return { bg: '#ffffff', fg: STATUS.fail };
    const b = bin(w.qc);
    return { bg: RAMP[b], fg: b >= DARK_FROM ? '#ffffff' : '#134e4a' };
  }
  const mark = (w: Well) => (w.kind === 'blank' ? 'B' : w.kind === 'mock' ? '+' : w.qc === 0 ? '×' : '');
  const cur = $derived(hovered ? byWell[hovered] : null);

  // The table layout: the pool page's columns, plus the well.
  type Row = { well: string; item: string; raw: number; qc: number; pct: string };
  const rows: Row[] = WELLS.map((w) => ({ well: `P${w.plate} ${w.well}`, item: w.id, raw: w.raw, qc: w.qc, pct: w.raw ? `${((w.qc / w.raw) * 100).toFixed(1)}%` : '—' }));
  const columns: Col<Row>[] = [
    { name: 'well', label: 'Well', mono: true },
    { name: 'item', label: 'Item', mono: true },
    { name: 'raw', label: 'Raw', align: 'right', value: (r) => fmt(r.raw) },
    { name: 'qc', label: 'Passing QC', align: 'right', value: (r) => fmt(r.qc) },
    { name: 'pct', label: '% passing', align: 'right' }
  ];
</script>

<Caption what="Plate view: the pool page's Samples card, laid out by well." feeds="pool sequenced-sample list + well positions (preflight file today)" />

<Card title="Samples ({WELLS.length})" bodyClass={layout === 'table' ? '' : 'px-3 py-4 sm:px-6'}>
  {#snippet actions()}
    <div class="flex flex-wrap items-center gap-2">
      {#if layout === 'plate'}
        <SegmentedControl label="Plate" size="xs" bind:value={plate} options={[1, 2, 3, 4].map((p) => ({ value: p, label: `P${p}`, count: flagCount[p - 1] }))} />
      {/if}
      <SegmentedControl label="Layout" size="xs" bind:value={layout} options={[{ value: 'table', label: 'Table' }, { value: 'plate', label: 'Plate' }]} />
    </div>
  {/snippet}

  {#if layout === 'table'}
    <Grid {columns} {rows} searchPlaceholder="Filter samples…" pageSize={12} count={false} columnMenu={false} />
  {:else}
    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div class="min-w-0">
        <div class="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
          <span class="font-medium text-gray-700">{POOL.name} · plate {plate}</span>
          <RunNeedsBackend what="The sequenced-sample list has no well or source plate; today they're only in the uploaded preflight file" />
        </div>
        <div class="rounded-xl border border-gray-300 bg-gray-50 p-1.5 shadow-inner sm:p-3">
          <div class="grid gap-[3px] sm:gap-1.5" style="grid-template-columns: 0.9rem repeat(12, minmax(0, 1fr))">
            <span></span>
            {#each COLS as c (c)}<span class="text-center text-[10px] text-gray-500 tabular-nums">{c}</span>{/each}
            {#each ROWS as r (r)}
              <span class="self-center text-[10px] text-gray-500">{r}</span>
              {#each COLS as c (c)}
                {@const id = `${r}${c}`}
                {@const w = byWell[id]}
                {#if w}
                  {@const l = look(w)}
                  {@const on = picked.includes(key(w))}
                  <button
                    type="button"
                    aria-pressed={on}
                    class="relative flex aspect-square w-full items-center justify-center rounded-full text-[9px] leading-none font-semibold sm:text-[11px]
                      {on ? 'ring-[3px] ring-gray-900 ring-offset-1' : w.issue ? 'ring-2 ring-red-600 ring-offset-1' : ''}
                      {w.qc === 0 ? 'border border-gray-300' : ''}"
                    style="background:{l.bg};color:{l.fg}"
                    aria-label="{id} {w.id}, {fmt(w.qc)} reads{w.issue ? `, ${w.issue}` : ''}"
                    onmouseenter={() => (hovered = id)}
                    onmouseleave={() => (hovered = null)}
                    onfocus={() => (hovered = id)}
                    onblur={() => (hovered = null)}
                    onclick={() => {
                      hovered = id;
                      if (w.kind === 'sample') toggle(w);
                    }}
                  >
                    {#if mark(w)}{mark(w)}{:else}<span class="hidden sm:inline">{kReads(w.qc)}</span>{/if}
                  </button>
                {:else}
                  <span class="aspect-square w-full rounded-full border border-dashed border-gray-300 bg-white"></span>
                {/if}
              {/each}
            {/each}
          </div>
        </div>
        <p class="mt-2 min-h-5 truncate text-sm text-gray-700">
          {#if cur}
            <span class="font-mono text-xs">{cur.well}</span> · <span class="font-mono text-xs">{cur.id}</span> ·
            <b class="font-semibold tabular-nums">{fmt(cur.qc)}</b> reads{#if cur.issue}<span class="text-red-700"> · {cur.issue}</span>{/if}
          {:else}
            <span class="text-gray-400">Hover a well · click a sample to pick it</span>
          {/if}
        </p>
        <div class="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-gray-600">
          <span class="inline-flex items-center gap-1.5">
            <span class="tabular-nums">0</span>
            <span class="flex gap-px">{#each RAMP as c (c)}<span class="h-2.5 w-4 first:rounded-l-sm last:rounded-r-sm sm:w-5" style="background:{c}"></span>{/each}</span>
            <span class="tabular-nums">{compactN(EDGES[EDGES.length - 1])}+ passing QC</span>
          </span>
          <span class="inline-flex items-center gap-1.5"><span class="size-3 rounded-full ring-2 ring-red-600"></span>Flagged</span>
          <span><b class="font-semibold text-gray-800">B</b> blank</span>
          <span><b class="font-semibold text-gray-800">+</b> mock</span>
        </div>
      </div>

      <div class="space-y-5">
        <div>
          <p class="text-xs font-medium text-gray-500">Flags</p>
          {#if flags.length}
            <ul class="mt-1.5 space-y-1 text-sm">
              {#each flags as f (f.label)}
                <li class="flex gap-2">
                  <span class="mt-1.5 size-1.5 shrink-0 rounded-full bg-red-600"></span>
                  <button type="button" class="text-left text-gray-700 hover:text-gray-900" onmouseenter={() => (hovered = f.well)} onmouseleave={() => (hovered = null)}>{f.label}</button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="mt-1.5 text-sm text-green-700">✓ Nothing flagged</p>
          {/if}
        </div>
        <div class="border-t border-gray-100 pt-4">
          <p class="text-xs font-medium text-gray-500">Picked ({picked.length})</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <Button size="xs" disabled={!failing.length} onclick={() => (picked = [...picked, ...failing.map(key).filter((k) => !picked.includes(k))])}>Pick {failing.length} under {compactN(TARGET)}</Button>
            {#if picked.length}<Button size="xs" variant="ghost" onclick={() => (picked = [])}>Clear</Button>{/if}
          </div>
          <Button class="mt-3 w-full justify-center" variant="primary" disabled={!picked.length}>Add {picked.length || ''} to re-prep list</Button>
        </div>
      </div>
    </div>
  {/if}
</Card>
