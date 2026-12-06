<script lang="ts">
  // Missing metadata: one strip per study field, one cell per sample, so a hole that
  // runs across a whole plate reads as one block. Click a field for its bad values.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import { cn } from '$lib/utils';
  import IdeaHead from './IdeaHead.svelte';
  import { FIELDS, PROBLEM, SAMPLES, cellState, groupBy, type CellState } from './studyideas.data';

  // Accounted-for states stay neutral; only problems take a status color.
  const FILL: Record<CellState, string> = { ok: 'bg-gray-200', term: 'bg-gray-400', bad: 'bg-[#ec835a]', blank: 'bg-[#d03b3b]' };
  const LEGEND: { s: CellState; label: string }[] = [
    { s: 'ok', label: 'Filled' },
    { s: 'term', label: 'Not collected' },
    { s: 'bad', label: 'Invalid' },
    { s: 'blank', label: 'Empty' }
  ];

  const rows = FIELDS.map((f) => {
    const states = f.values.map((v) => cellState(f.name, v));
    return { ...f, states, problems: states.filter((s) => s === 'bad' || s === 'blank').length };
  }).sort((a, b) => Number(b.required) - Number(a.required) || b.problems - a.problems);

  const short = SAMPLES.filter((_, i) => rows.some((r) => r.required && (r.states[i] === 'bad' || r.states[i] === 'blank'))).length;

  let open = $state('collection_date');
  let hover = $state<{ f: string; i: number } | null>(null);
  const sel = $derived(rows.find((r) => r.name === open)!);

  // The selected field's problems, grouped by what was entered.
  const groups = $derived(
    groupBy(
      SAMPLES.map((id, i) => ({ id, v: sel.values[i], s: sel.states[i] })).filter((c) => c.s === 'bad' || c.s === 'blank'),
      (c) => c.v
    )
      .map((g) => ({ value: g.key, ids: g.items.map((c) => c.id) }))
      .sort((a, b) => b.ids.length - a.ids.length)
  );

  const hv = $derived(hover ? { row: rows.find((r) => r.name === hover!.f)!, i: hover.i } : null);
  // Runs of consecutive samples collapse to a range: IGRC.0049–0096.
  function idList(ids: string[]): string {
    const ix = ids.map((id) => SAMPLES.indexOf(id));
    const runs: string[] = [];
    for (let a = 0; a < ix.length; ) {
      let b = a;
      while (b + 1 < ix.length && ix[b + 1] === ix[b] + 1) b++;
      runs.push(b - a >= 2 ? `${ids[a]}–${ids[b].split('.')[1]}` : ids.slice(a, b + 1).join(', '));
      a = b + 1;
    }
    return runs.length > 4 ? `${runs.slice(0, 3).join(', ')} +${ids.length - 3}` : runs.join(', ');
  }
</script>

<IdeaHead title="What metadata is missing?" feeds="GET /study/{'{s}'}/biosample-field · /biosample-global-field · /study/{'{s}'}/biosample/{'{b}'}" />

<p class="mb-4 text-sm text-gray-700">
  <span class="text-2xl font-semibold text-gray-900 tabular-nums">{short}</span> of {SAMPLES.length} samples are missing a required field.
</p>

<Card bodyClass="px-4 py-4 sm:px-5">
  <div class="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
    {#each LEGEND as l (l.s)}<span class="inline-flex items-center gap-1.5"><span class={cn('size-2.5 rounded-sm', FILL[l.s])}></span>{l.label}</span>{/each}
    <span class="ml-auto hidden pr-2 text-gray-400 sm:inline">To fix</span>
  </div>

  <ul class="space-y-1" onmouseleave={() => (hover = null)}>
    {#each rows as r, k (r.name)}
      {#if k && !r.required && rows[k - 1].required}<li class="px-2 pt-3 pb-1 text-[11px] font-medium text-gray-400">Optional</li>{/if}
      <li>
        <button
          type="button"
          onclick={() => (open = r.name)}
          aria-pressed={open === r.name}
          class={cn(
            'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-left sm:grid-cols-[11rem_minmax(0,1fr)_2.5rem]',
            open === r.name ? 'bg-teal-50 ring-1 ring-teal-600/30' : 'hover:bg-gray-50'
          )}
        >
          <span class="truncate font-mono text-xs text-gray-800">
            {r.name}
          </span>
          <span class="text-right text-xs tabular-nums sm:order-3 {r.problems && r.required ? 'font-semibold text-gray-900' : 'text-gray-400'}">{r.problems || '—'}</span>
          <span class={cn('col-span-2 flex h-4 gap-px sm:order-2 sm:col-span-1', !r.required && 'opacity-50')}>
            {#each r.states as s, i (i)}
              <span
                role="presentation"
                onmouseenter={() => (hover = { f: r.name, i })}
                class={cn('min-w-0 flex-1 first:rounded-l-sm last:rounded-r-sm', FILL[s], hover?.f === r.name && hover.i === i && 'outline-2 outline-gray-900')}
              ></span>
            {/each}
          </span>
        </button>
      </li>
    {/each}
  </ul>

  <p class="mt-2 h-4 truncate px-2 text-xs text-gray-500">
    {#if hv}
      <span class="font-mono text-gray-800">{SAMPLES[hv.i]}</span> · {hv.row.name} ·
      {hv.row.values[hv.i] ? `"${hv.row.values[hv.i]}"` : 'empty'}{#if PROBLEM[hv.row.states[hv.i]]} — {PROBLEM[hv.row.states[hv.i]]}{/if}
    {:else}Point at a cell to see its value{/if}
  </p>
</Card>

<div class="mt-4">
  <Card title={sel.name} bodyClass="">
    {#snippet actions()}<Button size="xs" href="/studies">Fix in grid</Button>{/snippet}
    {#if groups.length}
      <table class="w-full text-sm">
        <thead class="text-left text-xs text-gray-500">
          <tr class="border-b border-gray-200"><th class="px-4 py-2 font-medium sm:px-6">As entered</th><th class="px-2 py-2 text-right font-medium">Samples</th><th class="hidden px-4 py-2 font-medium sm:table-cell sm:px-6">Which</th></tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          {#each groups as g (g.value)}
            <tr>
              <td class="px-4 py-2 sm:px-6">
                {#if g.value}<span class="rounded bg-gray-100 px-1 font-mono text-xs whitespace-pre text-gray-800">"{g.value}"</span>{:else}<span class="text-xs text-gray-800">Empty</span>{/if}
                <span class="mt-0.5 block truncate font-mono text-[11px] text-gray-500 sm:hidden">{idList(g.ids)}</span>
              </td>
              <td class="px-2 py-2 text-right align-top tabular-nums">{g.ids.length}</td>
              <td class="hidden truncate px-4 py-2 font-mono text-xs text-gray-500 sm:table-cell sm:px-6">{idList(g.ids)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {:else}
      <p class="px-4 py-4 text-sm text-gray-500 sm:px-6">Nothing missing.</p>
    {/if}
  </Card>
</div>
