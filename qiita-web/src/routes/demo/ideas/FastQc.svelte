<script lang="ts">
  // FastQC for a pool: a MultiQC-style overview (general stats and each module's call
  // per sample, the worst first), and each sample's report the way FastQC lays it out.
  import Card from '$lib/ui/Card.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import { cn } from '$lib/utils';
  import Caption from './Caption.svelte';
  import { createRawSnippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import FqIcon from './FqIcon.svelte';
  import FqModule from './FqModule.svelte';
  import { POOL, compactN, type Sample } from './data';
  import { MODULES, REPORTS, type Call, type MateReport, type Mod, type Report } from './fastqc';
  import { iconHtml, statusIcon } from './fqicon';

  type View = 'both' | 'r1' | 'r2';
  type Cell = Call & { mate: 1 | 2 };
  type Row = { s: Sample; rep: Report | null; cells: Record<Mod, Cell> | null; score: number; reads: number; gc: number; q: number; dups: number };

  /** What a call counts for when ranking samples: an expected flag counts nothing. */
  const weight = (c: Call) => (c.expected ? 0 : c.sev === 'fail' ? 3 : c.sev === 'warn' ? 1 : 0);
  const SEV = { pass: 0, warn: 1, fail: 2 };
  const worse = (a: Cell, b: Cell) => (weight(b) > weight(a) || (weight(b) === weight(a) && SEV[b.sev] > SEV[a.sev]) ? b : a);
  const mean2 = (mates: MateReport[], f: (m: MateReport) => number) => mates.reduce((a, m) => a + f(m), 0) / mates.length;

  function build(view: View): Row[] {
    return POOL.samples
      .map((s): Row => {
        const rep = REPORTS.get(s.id) ?? null;
        if (!rep) return { s, rep, cells: null, score: 100, reads: 0, gc: NaN, q: NaN, dups: NaN };
        const mates = view === 'r1' ? [rep.r1] : view === 'r2' ? [rep.r2] : [rep.r1, rep.r2];
        const cells = Object.fromEntries(
          MODULES.map((m) => [m.id, mates.map((r) => ({ ...r.calls[m.id], mate: r.mate })).reduce(worse)])
        ) as Record<Mod, Cell>;
        return {
          s,
          rep,
          cells,
          score: MODULES.reduce((a, m) => a + weight(cells[m.id]), 0),
          reads: rep.r1.reads,
          gc: mean2(mates, (m) => m.gc),
          q: mean2(mates, (m) => m.meanQ),
          dups: mean2(mates, (m) => 100 - m.remaining)
        };
      })
      .sort((a, b) => b.score - a.score || a.reads - b.reads);
  }
  const ROWS = { both: build('both'), r1: build('r1'), r2: build('r2') };

  let view = $state<View>('both');
  const rows = $derived(ROWS[view]);
  let open = $state<{ rep: Report; mate: 1 | 2; mod: Mod } | null>(null);
  const cur = $derived(open ? (open.mate === 1 ? open.rep.r1 : open.rep.r2) : null);
  const curMod = $derived(MODULES.find((m) => m.id === open?.mod)!);

  function show(r: Row) {
    if (!r.rep || !r.cells) return;
    const mate = view === 'r1' ? 1 : view === 'r2' ? 2 : (MODULES.map((m) => r.cells![m.id]).reduce(worse).mate ?? 1);
    const rep = mate === 1 ? r.rep.r1 : r.rep.r2;
    const first = MODULES.find((m) => weight(rep.calls[m.id]) > 0);
    open = { rep: r.rep, mate, mod: first?.id ?? 'basic' };
  }

  /** A module's call in its column, an expected flag drawn faint; redrawn when the row
   *  under it changes (the mates toggle). */
  const statusCell = (m: Mod) =>
    createRawSnippet((row: () => Row) => ({
      render: () => '<span class="flex justify-center"></span>',
      setup: (el: Element) => {
        $effect(() => {
          const c = row().cells?.[m];
          if (!c) {
            el.innerHTML = '<span class="text-gray-300">–</span>';
            return;
          }
          const label = `${c.sev === 'pass' ? 'Pass' : c.sev === 'warn' ? 'Warn' : 'Fail'}${c.expected ? ', expected for amplicons' : ''}${view === 'both' ? ` (R${c.mate})` : ''}`;
          el.setAttribute('title', label);
          el.innerHTML = iconHtml(c.sev, label, c.expected ? 'opacity-35' : '');
        });
      }
    }));
  const ALL: Col<Row>[] = [
    { name: 'sample', label: 'Sample', value: (r) => r.s.id, cell: sampleCell },
    { name: 'reads', label: 'Reads', align: 'right', value: (r) => r.reads, cell: readsCell, sortDescFirst: true, hint: 'Read pairs' },
    { name: 'gc', label: '% GC', align: 'right', value: (r) => r.gc, cell: gcCell },
    { name: 'q', label: 'Mean Q', align: 'right', value: (r) => r.q, cell: qCell },
    { name: 'dups', label: '% Dups', align: 'right', value: (r) => r.dups, cell: dupsCell, hint: 'Needs backend', headerExtra: nb },
    ...MODULES.map(
      (m): Col<Row> => ({
        name: `mod-${m.id}`,
        label: '',
        hint: `${m.name}${m.amplicon ? ' · flagged on every amplicon library' : ''}${m.today ? '' : ' · needs backend'}`,
        value: (r) => (r.cells ? weight(r.cells[m.id]) * 10 + SEV[r.cells[m.id].sev] : -1),
        sortDescFirst: true,
        cell: statusCell(m.id),
        headerExtra: modHeader
      })
    )
  ];
  // A phone shows the calls; the general stats are in each report's Basic Statistics.
  const phone = new MediaQuery('max-width: 639px');
  const columns = $derived(phone.current ? ALL.filter((c) => c.name === 'sample' || c.name.startsWith('mod-')) : ALL);
  const cellTint = (r: Row, col: string) => {
    const c = col.startsWith('mod-') ? r.cells?.[col.slice(4) as Mod] : undefined;
    if (!c || c.expected) return undefined;
    return c.sev === 'fail' ? 'bg-red-50' : c.sev === 'warn' ? 'bg-amber-50' : undefined;
  };
</script>

{#snippet nb()}<span class="inline-block size-2 shrink-0 rounded-full border border-dashed border-gray-400" title="Needs backend"></span>{/snippet}
{#snippet modHeader(name: string)}
  {@const m = MODULES.find((x) => `mod-${x.id}` === name)!}
  <span class="flex flex-col items-center gap-1 font-medium">
    <span class="rotate-180 [writing-mode:vertical-rl]">{m.short}</span>
    {#if !m.today}{@render nb()}{/if}
  </span>
{/snippet}
{#snippet sampleCell(r: Row)}
  <span class="flex items-center gap-1.5">
    {#if r.rep}
      <button type="button" class="font-mono text-xs text-teal-700 hover:underline" onclick={() => show(r)}>{r.s.id}</button>
    {:else}
      <span class="font-mono text-xs text-gray-500">{r.s.id}</span>
    {/if}
    {#if r.s.blank}<span class="rounded bg-gray-100 px-1 text-[10px] font-medium text-gray-600">blank</span>{/if}
  </span>
{/snippet}
{#snippet readsCell(r: Row)}
  {#if r.rep}<span class="tabular-nums">{compactN(r.reads)}</span>{:else}<span class="text-xs text-red-700">No reads</span>{/if}
{/snippet}
{#snippet gcCell(r: Row)}{#if r.rep}<span class="tabular-nums">{r.gc.toFixed(0)}</span>{/if}{/snippet}
{#snippet qCell(r: Row)}{#if r.rep}<span class="tabular-nums">{r.q.toFixed(1)}</span>{/if}{/snippet}
{#snippet dupsCell(r: Row)}{#if r.rep}<span class="text-gray-400 tabular-nums">{r.dups.toFixed(0)}</span>{/if}{/snippet}

<Caption
  what="FastQC per sample, with a MultiQC-style pool overview."
  feeds="GET /sequencing-run/{'{r}'}/sequenced-pool/{'{p}'}/qc-report → samples[].raw_qc_report.mates.r1 / r2"
/>
<p class="-mt-2 mb-4 flex items-start gap-1.5 text-xs text-gray-500">
  <span class="mt-1">{@render nb()}</span>
  <span>Needs backend: qc_report has no per-position quality, base content or N, duplication levels, overrepresented sequences or adapter content.</span>
</p>

{#if !open}
  <Card title="{POOL.name} · 16S V4 · {POOL.samples.length} wells" bodyClass="">
    {#snippet actions()}
      <SegmentedControl label="Mates" size="xs" bind:value={view} options={[{ value: 'both', label: 'R1+R2' }, { value: 'r1', label: 'R1' }, { value: 'r2', label: 'R2' }]} />
    {/snippet}
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-gray-200 px-4 py-2 text-xs text-gray-600 sm:px-6">
      <span class="inline-flex items-center gap-1.5">{@render statusIcon('pass')}Pass</span>
      <span class="inline-flex items-center gap-1.5">{@render statusIcon('warn')}Warn</span>
      <span class="inline-flex items-center gap-1.5">{@render statusIcon('fail')}Fail</span>
      <span class="inline-flex items-center gap-1.5"><span class="opacity-35">{@render statusIcon('fail')}</span>Expected for amplicons</span>
      <span class="inline-flex items-center gap-1.5">{@render nb()}Needs backend</span>
      <span class="text-gray-500 sm:ml-auto">Worst first{view === 'both' ? ' · worse mate shown' : ''}</span>
    </div>
    <Grid {columns} {rows} pinFirst getRowId={(r) => r.s.id} search={false} count={false} columnMenu={false} compact height="34rem" virtualAfter={1000} cellClass={cellTint} oncellclick={(r) => show(r)} />
  </Card>
{:else if cur}
  <button type="button" class="mb-3 text-sm font-medium text-teal-700 hover:underline" onclick={() => (open = null)}>← All samples</button>
  <Card title={open.rep.s.id}>
    {#snippet actions()}
      <SegmentedControl label="Mate" size="xs" bind:value={open!.mate} options={[{ value: 1, label: 'R1' }, { value: 2, label: 'R2' }]} />
    {/snippet}
    <div class="grid gap-5 md:grid-cols-[15rem_minmax(0,1fr)]">
      <Select bind:value={open.mod} aria-label="Module" class="md:hidden">
        {#each MODULES as m (m.id)}
          {@const c = cur.calls[m.id]}
          <option value={m.id}>{c.sev === 'pass' ? '✓' : c.sev === 'warn' ? '!' : '✗'} {m.name}{m.today ? '' : ' (needs backend)'}</option>
        {/each}
      </Select>
      <nav aria-label="Modules" class="hidden md:block">
        <p class="mb-2 text-xs font-semibold text-gray-500">Summary</p>
        <ul class="space-y-0.5">
          {#each MODULES as m (m.id)}
            {@const c = cur.calls[m.id]}
            <li>
              <button
                type="button"
                aria-current={open.mod === m.id ? 'true' : undefined}
                onclick={() => (open!.mod = m.id)}
                class={cn('flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm', open.mod === m.id ? 'bg-gray-100 text-gray-900' : 'text-gray-700 hover:bg-gray-50')}
              >
                <span class="mt-0.5"><FqIcon sev={c.sev} /></span>
                <span class="min-w-0">
                  <span class="block leading-snug">{m.name}</span>
                  {#if c.expected || !m.today}
                    <span class="mt-0.5 flex flex-wrap gap-1">
                      {#if c.expected}<span class="text-[10px] text-gray-500">expected</span>{/if}
                      {#if !m.today}<span class="rounded bg-gray-100 px-1 text-[10px] text-gray-500">needs backend</span>{/if}
                    </span>
                  {/if}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      </nav>
      <section class="min-w-0" aria-label={curMod.name}>
        <h4 class="mb-1 flex items-center gap-2 text-sm font-semibold text-gray-900"><FqIcon sev={cur.calls[curMod.id].sev} />{curMod.name}</h4>
        <div class="mb-3 space-y-0.5 text-xs">
          {#if cur.calls[curMod.id].expected}<p class="text-gray-600">Expected for amplicon libraries: {curMod.amplicon}</p>{/if}
          {#if !curMod.today}<p class="text-gray-500">Needs backend: drawn from fake data.</p>{/if}
        </div>
        <FqModule id={curMod.id} rep={cur} sample={open.rep.s.id} />
      </section>
    </div>
  </Card>
{/if}
