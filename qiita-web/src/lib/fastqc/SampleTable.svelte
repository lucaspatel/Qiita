<script lang="ts">
  // MultiQC-style: each sample's depth, general stats and each module's call, worst
  // first, opening on the ones that need a look. A sample links to its report.
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import { compact } from '$lib/runs';
  import { createRawSnippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { iconHtml, statusIcon } from './fqicon';
  import { CLIENT_MODS, DEPTH, MODULES, weight, type ClientMod, type Row, type View } from './report';

  let { rows, view, amplicon, href }: { rows: Row[]; view: View; amplicon: boolean; href: (item: string) => string } = $props();

  const SEV = { pass: 0, warn: 1, fail: 2 };
  const modOf = (id: ClientMod) => MODULES.find((m) => m.id === id)!;
  const flagged = $derived(rows.filter((r) => r.look));
  let show = $state<'look' | 'all'>('look');
  const shown = $derived(show === 'look' ? flagged : rows);

  /** A module's call in its column, an expected one drawn faint; redrawn when the row
   *  under it changes (the mates toggle). */
  const statusCell = (m: ClientMod) =>
    createRawSnippet((row: () => Row) => ({
      render: () => '<span class="flex justify-center"></span>',
      setup: (el: Element) => {
        $effect(() => {
          const c = row().cells?.[m];
          if (!c) {
            el.innerHTML = '<span class="text-gray-300">–</span>';
            el.removeAttribute('title');
            return;
          }
          const label = `${c.sev === 'pass' ? 'Pass' : c.sev === 'warn' ? 'Warn' : 'Fail'}${c.expected ? ', expected for a blank' : ''}${view === 'both' ? ` (R${c.mate})` : ''}`;
          el.setAttribute('title', label);
          el.innerHTML = iconHtml(c.sev, label, c.expected ? 'opacity-35' : '');
        });
      }
    }));
  const ALL: Col<Row>[] = [
    { name: 'sample', label: 'Sample', value: (r) => `${r.tube ?? ''} ${r.item}`, cell: sampleCell },
    { name: 'reads', label: 'Reads', align: 'right', value: (r) => r.reads, cell: readsCell, sortDescFirst: true, hint: 'Read pairs' },
    { name: 'depth', label: 'Depth', value: (r) => (r.depth ? DEPTH[r.depth].w : 0), cell: depthCell, sortDescFirst: true },
    { name: 'gc', label: '% GC', align: 'right', value: (r) => r.gc, cell: gcCell },
    { name: 'q', label: 'Mean Q', align: 'right', value: (r) => r.meanQuality, cell: qCell },
    ...CLIENT_MODS.filter((id) => id !== 'basic').map(
      (id): Col<Row> => ({
        name: `mod-${id}`,
        label: '',
        hint: id === 'gc' && amplicon ? `${modOf(id).name}, vs pool` : modOf(id).name,
        value: (r) => (r.cells?.[id] ? weight(r.cells[id]) * 10 + SEV[r.cells[id].sev] : -1),
        sortDescFirst: true,
        cell: statusCell(id),
        headerExtra: modHeader
      })
    )
  ];
  // A phone keeps the reads, depth and calls; the rest is in each report.
  const phone = new MediaQuery('max-width: 639px');
  const columns = $derived(phone.current ? ALL.filter((c) => c.name !== 'gc' && c.name !== 'q') : ALL);
  const cellTint = (r: Row, col: string) => {
    if (col === 'depth') return r.depth ? (r.depth === 'low' ? 'bg-amber-50' : 'bg-red-50') : undefined;
    const c = col.startsWith('mod-') ? r.cells?.[col.slice(4) as ClientMod] : undefined;
    if (!c || c.expected) return undefined;
    return c.sev === 'fail' ? 'bg-red-50' : c.sev === 'warn' ? 'bg-amber-50' : undefined;
  };
</script>

{#snippet modHeader(name: string)}
  {@const id = name.slice(4) as ClientMod}
  <span class="rotate-180 font-medium [writing-mode:vertical-rl]">{modOf(id).short}{id === 'gc' && amplicon ? ' vs pool' : ''}</span>
{/snippet}
{#snippet sampleCell(r: Row)}
  {@const name = r.tube ?? r.item}
  <span class="flex items-center gap-1.5">
    {#if r.report}
      <a href={href(r.item)} class="font-mono text-xs text-teal-700 hover:underline">{name}</a>
    {:else}
      <span class="font-mono text-xs text-gray-600" title={r.error ?? 'No QC report'}>{name}</span>
    {/if}
    {#if r.tube}<span class="font-mono text-[10px] text-gray-500" title="FASTQ name">{r.item}</span>{/if}
    {#if r.blank}<span class="rounded bg-gray-100 px-1 text-[10px] font-medium text-gray-600">blank</span>{/if}
  </span>
{/snippet}
{#snippet readsCell(r: Row)}
  {#if r.reads == null}<span class="text-xs text-gray-500">—</span>
  {:else}<span class="tabular-nums">{compact(r.reads)}</span>{/if}
{/snippet}
{#snippet depthCell(r: Row)}
  {#if r.depth}<span class="text-xs {r.depth === 'low' ? 'text-amber-800' : 'text-red-700'}" title={DEPTH[r.depth].hint}>{DEPTH[r.depth].label}</span>
  {:else if !r.report}<span class="text-xs text-gray-500">{r.error ? 'Unreadable' : 'No report'}</span>{/if}
{/snippet}
{#snippet gcCell(r: Row)}{#if r.gc != null}<span class="tabular-nums">{(r.gc * 100).toFixed(0)}</span>{/if}{/snippet}
{#snippet qCell(r: Row)}{#if r.meanQuality != null}<span class="tabular-nums">{r.meanQuality.toFixed(1)}</span>{/if}{/snippet}

<div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-gray-200 px-4 py-2 text-xs text-gray-600 sm:px-6">
  <SegmentedControl
    label="Show"
    size="xs"
    bind:value={show}
    options={[
      { value: 'look', label: `Needs a look (${flagged.length})` },
      { value: 'all', label: `All (${rows.length})` }
    ]}
  />
  <span class="hidden items-center gap-1.5 sm:inline-flex">{@render statusIcon('pass')}Pass</span>
  <span class="hidden items-center gap-1.5 sm:inline-flex">{@render statusIcon('warn')}Warn</span>
  <span class="hidden items-center gap-1.5 sm:inline-flex">{@render statusIcon('fail')}Fail</span>
</div>
<Grid
  {columns}
  rows={shown}
  pinFirst
  getRowId={(r) => r.item}
  searchPlaceholder="Filter samples…"
  count={false}
  columnMenu={false}
  compact
  height="34rem"
  virtualAfter={1000}
  cellClass={cellTint}
  empty="Nothing to look at."
/>
