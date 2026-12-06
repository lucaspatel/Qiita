<script lang="ts">
  // Rack lookup: a rack scanner's CSV, resolved tube by tube, drawn as the rack on the
  // bench, colored by study. Tubes Qiita can't place are ringed in red and listed.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { cn } from '$lib/utils';
  import Caption from './Caption.svelte';
  import { COLS, RACK, RACK_STUDIES, ROWS, TUBES, groupBy, type Tube } from './rack.data';

  // Categorical slots 1-3 (validated all-pairs); a fourth study would fold into "Other".
  const HUE = ['#2a78d6', '#eb6834', '#1baf7a'];
  const at = new Map(TUBES.map((t) => [t.pos, t]));
  // One row per problem; a tube ID read in two wells is one problem.
  const problems = groupBy(
    TUBES.filter((t): t is Extract<Tube, { kind: 'problem' }> => t.kind === 'problem'),
    (t) => `${t.problem}|${t.tube}`
  )
    .map(({ items: [t, ...more] }) => ({ pos: [t.pos, ...more.map((m) => m.pos)], tube: t.tube, problem: t.problem }))
    .sort((a, b) => a.pos[0].localeCompare(b.pos[0]));
  const counts = RACK_STUDIES.map((_, i) => TUBES.filter((t) => t.kind === 'study' && t.study === i).length);
  const filled = TUBES.filter((t) => t.kind !== 'empty').length;

  let focus = $state<number | null>(null);
  let picked = $state<string | null>('A07');
  const cur = $derived(picked ? at.get(picked) : undefined);
  const dim = (t: Tube) => focus !== null && !(t.kind === 'study' && t.study === focus);
</script>

<Caption what="Rack lookup: whose tubes are these?" feeds="POST /biosample/lookup-by-matrix-tube-id · GET /biosample/{'{b}'} · /biosample/{'{b}'}/study/list" />

<div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
  <p class="mr-auto text-sm text-gray-700"><span class="font-semibold text-gray-900">Rack {RACK.id}</span> · {filled} tubes · scanned {RACK.scanned}</p>
  <Button size="xs"><Icon name="upload" class="size-3.5" />Load scan</Button>
</div>

<div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
  <Card bodyClass="px-3 py-4 sm:px-5">
    <div class="mx-auto grid max-w-[30rem] grid-cols-[1rem_repeat(12,minmax(0,1fr))] gap-1 sm:gap-1.5" role="grid" aria-label="Rack {RACK.id}">
      <span></span>
      {#each COLS as c (c)}<span class="text-center text-[10px] text-gray-400 tabular-nums">{c}</span>{/each}
      {#each ROWS as r (r)}
        <span class="self-center text-[10px] text-gray-400">{r}</span>
        {#each COLS as c (c)}
          {@const pos = `${r}${String(c).padStart(2, '0')}`}
          {@const t = at.get(pos)!}
          <button
            type="button"
            aria-label={pos}
            disabled={t.kind === 'empty'}
            onclick={() => (picked = pos)}
            class={cn(
              'grid aspect-square w-full place-items-center rounded-full text-[10px] font-bold transition-opacity',
              t.kind === 'empty' && 'border border-dashed border-gray-300',
              t.kind === 'problem' && 'bg-white text-[#d03b3b] ring-2 ring-[#d03b3b] ring-inset',
              dim(t) && 'opacity-20',
              picked === pos && 'outline-2 outline-offset-2 outline-gray-900'
            )}
            style={t.kind === 'study' ? `background:${HUE[t.study]}` : ''}
          >
            {#if t.kind === 'problem'}!{/if}
          </button>
        {/each}
      {/each}
    </div>
    <p class="mx-auto mt-3 min-h-4 max-w-[30rem] truncate text-xs text-gray-500">
      {#if cur && cur.kind !== 'empty'}
        <span class="font-semibold text-gray-800">{cur.pos}</span> · <span class="font-mono">{cur.tube}</span> ·
        {#if cur.kind === 'study'}<span class="font-mono text-gray-800">{cur.sample}</span> · {RACK_STUDIES[cur.study]}{:else}<span class="text-[#b42f2f]">{cur.problem}</span>{/if}
      {:else}Tap a tube{/if}
    </p>
  </Card>

  <div class="space-y-4">
    <Card bodyClass="py-2">
      <ul>
        {#each RACK_STUDIES as s, i (s)}
          <li>
            <button
              type="button"
              aria-pressed={focus === i}
              onclick={() => (focus = focus === i ? null : i)}
              class={cn('flex w-full items-center gap-2 px-4 py-1.5 text-left text-sm', focus === i ? 'bg-gray-100' : 'hover:bg-gray-50')}
            >
              <span class="size-3 shrink-0 rounded-full" style="background:{HUE[i]}"></span>
              <span class="min-w-0 flex-1 truncate text-gray-800">{s}</span>
              <span class="font-semibold text-gray-900 tabular-nums">{counts[i]}</span>
            </button>
          </li>
        {/each}
      </ul>
    </Card>

    <Card title="{problems.length} need a look" bodyClass="">
      <ul class="divide-y divide-gray-100 text-sm">
        {#each problems as p (p.pos[0])}
          <li>
            <button type="button" onclick={() => (picked = p.pos[0])} class={cn('flex w-full items-baseline gap-3 px-4 py-2 text-left sm:px-6', picked && p.pos.includes(picked) ? 'bg-gray-50' : 'hover:bg-gray-50')}>
              <span class="w-8 shrink-0 font-semibold text-gray-900">{#each p.pos as pos (pos)}<span class="block">{pos}</span>{/each}</span>
              <span class="min-w-0 flex-1">
                <span class="block text-gray-800">{p.problem}</span>
                <span class="block truncate font-mono text-[11px] text-gray-500">{p.tube}</span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
    </Card>
  </div>
</div>
