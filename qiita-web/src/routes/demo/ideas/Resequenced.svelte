<script lang="ts">
  // Re-prep / top-up list: the output of post-run QC. Each sample under the read target
  // gets an action: top-up (the library is fine, re-pool more of it), re-prep (the
  // library failed, make it again on a new plate) or drop. Exports the list the lab
  // builds the next plate and pool from.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import Caption from './Caption.svelte';
  import RunNeedsBackend from './RunNeedsBackend.svelte';
  import { COLS, CONTROL_WELLS, EARLIER, POOL, ROWS, SAMPLES, TARGET, compactN, fmt } from './study.data';

  type Action = 'reprep' | 'topup' | 'drop';
  const ACTION_LABEL: Record<Action, string> = { reprep: 'Re-prep', topup: 'Top-up', drop: 'Drop' };
  /** Past this many times the volume, a top-up won't get there: re-prep instead. */
  const MAX_TOPUP = 6;

  type Attempt = { run: string; qc: number };
  type Row = { id: string; from: string; why: string; attempts: Attempt[]; qc: number; factor: number };
  const rows: Row[] = SAMPLES.filter((s) => s.verdict !== 'pass').map((s) => {
    const prior = EARLIER[s.id];
    const qc = s.verdict === 'fail' ? 0 : s.qc;
    return {
      id: s.id,
      from: `P${s.plate} ${s.well}`,
      why: s.issue ?? (prior ? 'Shallow again' : 'Shallow'),
      attempts: [...(prior ? [{ run: prior.run, qc: prior.qc }] : []), { run: POOL.run, qc }],
      qc,
      // Aim for 1.5× the target, so a top-up clears it with room.
      factor: qc ? Math.ceil(((TARGET * 1.5) / qc) * 10) / 10 : Infinity
    };
  });
  // A failed library, a top-up already tried, or one too far off needs a re-prep.
  const suggest = (r: Row): Action => (r.qc === 0 || r.attempts.length > 1 || r.factor > MAX_TOPUP ? 'reprep' : 'topup');
  let action = $state<Record<string, Action>>(Object.fromEntries(rows.map((r) => [r.id, suggest(r)])));

  // Re-preps fill a new plate down the columns (A1, B1, … H1, A2), around the controls.
  const FREE = COLS.flatMap((c) => ROWS.map((r) => `${r}${c}`)).filter((w) => !(w in CONTROL_WELLS));
  const dest = $derived.by(() => {
    const out: Record<string, string> = {};
    rows.filter((r) => action[r.id] === 'reprep').forEach((r, i) => (out[r.id] = FREE[i]));
    return out;
  });
  const destBy = $derived(Object.fromEntries(Object.entries(dest).map(([id, w]) => [w, id])));
  const count = (a: Action) => rows.filter((r) => action[r.id] === a).length;
  const next = (r: Row) => (action[r.id] === 'reprep' ? dest[r.id] : action[r.id] === 'topup' ? `×${r.factor} vol` : '—');

  const columns: Col<Row>[] = [
    { name: 'from', label: 'Well', mono: true },
    { name: 'why', label: 'Why', filter: 'select' },
    { name: 'action', label: 'Action', value: (r) => ACTION_LABEL[action[r.id]], cell: actionCell },
    { name: 'next', label: 'Next', value: next, cell: nextCell },
    { name: 'attempts', label: 'Reads by run', value: (r) => r.attempts.map((a) => a.qc).join(' '), cell: attemptsCell },
    { name: 'id', label: 'Sample', mono: true }
  ];

  function exportCsv() {
    const head = 'action,sample,from_plate_well,reads_passing_qc,runs,to_well,volume_factor';
    const lines = rows
      .filter((r) => action[r.id] !== 'drop')
      .map((r) => [action[r.id], r.id, r.from, r.qc, r.attempts.map((a) => a.run).join(';'), dest[r.id] ?? '', action[r.id] === 'topup' ? r.factor : ''].join(','));
    const url = URL.createObjectURL(new Blob([[head, ...lines].join('\n')], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${POOL.name}-reprep.csv` });
    a.click();
    URL.revokeObjectURL(url);
  }
  let hover = $state<string | null>(null);
</script>

{#snippet actionCell(r: Row)}
  <select
    bind:value={action[r.id]}
    aria-label="Action for {r.id}"
    class="rounded border-0 py-0.5 pr-7 pl-2 text-xs font-medium ring-1 ring-inset {action[r.id] === 'reprep'
      ? 'bg-red-50 text-red-800 ring-red-600/20'
      : action[r.id] === 'topup'
        ? 'bg-amber-50 text-amber-800 ring-amber-600/20'
        : 'bg-gray-50 text-gray-600 ring-gray-500/20'}"
  >
    {#each Object.entries(ACTION_LABEL) as [v, l] (v)}<option value={v}>{l}</option>{/each}
  </select>
{/snippet}
{#snippet nextCell(r: Row)}<span class="font-mono text-xs text-gray-700">{next(r)}</span>{/snippet}
{#snippet attemptsCell(r: Row)}
  <span class="flex gap-1">
    {#each r.attempts as a (a.run)}
      <span class="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] whitespace-nowrap text-gray-600"
        ><span class="font-mono">{a.run}</span> <b class="font-semibold text-gray-900 tabular-nums">{compactN(a.qc)}</b></span
      >
    {/each}
  </span>
{/snippet}

<Caption what="Re-prep / top-up list: what goes on the next plate and pool." feeds="pool QC (or wells picked on the plate view) + study sequenced-sample list grouped by biosample for earlier runs" />

<div class="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_20rem]">
  <Card title="Under {fmt(TARGET)} reads ({rows.length})" bodyClass="">
    {#snippet actions()}<Button size="xs" variant="primary" onclick={exportCsv}>Export CSV</Button>{/snippet}
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-gray-100 px-4 py-2.5 text-sm sm:px-6">
      <span><b class="font-semibold tabular-nums">{count('reprep')}</b> <span class="text-gray-600">re-prep</span></span>
      <span><b class="font-semibold tabular-nums">{count('topup')}</b> <span class="text-gray-600">top-up</span></span>
      <span><b class="font-semibold tabular-nums">{count('drop')}</b> <span class="text-gray-600">drop</span></span>
      <span class="inline-flex items-center gap-1.5 text-xs text-gray-500">
        Earlier runs by biosample <RunNeedsBackend what="Which run's reads back each feature-table column (prep_sample per column), so a re-prep's reads are known to replace or add to the old ones" />
      </span>
    </div>
    <Grid {columns} {rows} pageSize={25} count={false} columnMenu={false} search={false} />
  </Card>

  <Card title="New plate · {count('reprep')} re-preps">
    <div class="flex flex-col gap-x-8 gap-y-3 sm:flex-row 2xl:flex-col">
    <div class="grid w-full max-w-sm gap-[3px]" style="grid-template-columns: 0.8rem repeat(12, minmax(0, 1fr))">
      <span></span>
      {#each COLS as c (c)}<span class="text-center text-[9px] text-gray-500 tabular-nums">{c}</span>{/each}
      {#each ROWS as r (r)}
        <span class="self-center text-[9px] text-gray-500">{r}</span>
        {#each COLS as c (c)}
          {@const w = `${r}${c}`}
          {@const ctl = CONTROL_WELLS[w]}
          {@const id = destBy[w]}
          <span
            role="presentation"
            class="flex aspect-square w-full items-center justify-center rounded-full text-[9px] font-bold
              {ctl ? 'bg-gray-200 text-gray-700' : id ? 'bg-teal-600 text-white' : 'border border-dashed border-gray-300 bg-white'}"
            onmouseenter={() => (hover = w)}
            onmouseleave={() => (hover = null)}>{ctl === 'blank' ? 'B' : ctl === 'mock' ? '+' : ''}</span
          >
        {/each}
      {/each}
    </div>
    <div class="space-y-2 text-xs text-gray-600 sm:pt-4 2xl:pt-0">
      <p class="min-h-5">
        {#if hover && destBy[hover]}
          <span class="font-mono">{hover}</span> ← <span class="font-mono">{rows.find((x) => x.id === destBy[hover!])?.from}</span> · {destBy[hover]}
        {:else}
          Filled down the columns · <b class="font-semibold">B</b> blank · <b class="font-semibold">+</b> mock
        {/if}
      </p>
      <p>Top-ups re-pool the existing library; they need no new well.</p>
    </div>
    </div>
  </Card>
</div>
