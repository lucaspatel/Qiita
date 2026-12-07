<script lang="ts">
  // The pool on its library plate, each well by the sample's verdict in the Samples
  // table, so a row, a column or an edge that failed together shows as a shape. A
  // well opens its sample. On a phone the plate scrolls inside its card.
  import { ROWS_384 } from '$lib/plate';
  import { STATUS } from '$lib/chart';
  import { compact } from '$lib/runs';
  import Card from '$lib/ui/Card.svelte';
  import PlateMap, { type Well } from '$lib/ui/PlateMap.svelte';
  import { parseWell, plateFormat, streaks, verdictOf } from './plate';
  import { DEPTH, nameOf, type Row, type Sev } from './report';

  let { rows, href }: { rows: Row[]; href: (item: string) => string } = $props();

  // A pass is pale, so the warns and fails stand out.
  const PASS = '#86efac';
  const NO_DATA = '#9ca3af';
  const BLANK = '#4b5563';
  const SEV_LABEL: Record<Sev, string> = { pass: 'Pass', warn: 'Warn', fail: 'Fail' };
  const MARK: Record<Sev, string> = { pass: '', warn: '!', fail: '×' };
  const fill = (sev: Sev | null) => (sev === 'pass' ? PASS : sev ? STATUS[sev] : NO_DATA);

  const placed = $derived(
    rows.flatMap((r) => {
      const p = parseWell(r.prepped);
      return p ? [{ r, well: `${ROWS_384[p.row]}${p.col}`, sev: verdictOf(r) }] : [];
    })
  );
  const format = $derived(plateFormat(placed.map((p) => p.well)));
  const lines = $derived(streaks(placed.map((p) => ({ well: p.well, blank: p.r.blank, sev: p.sev }))));
  const wells = $derived(
    Object.fromEntries(
      placed.map(({ r, well, sev }): [string, Well] => {
        const why = r.depth ? DEPTH[r.depth].label : sev ? SEV_LABEL[sev] : 'No data';
        const name = nameOf(r);
        return [
          well,
          {
            fill: r.blank && (sev == null || sev === 'pass') ? BLANK : fill(sev),
            mark: r.blank ? (sev === 'warn' || sev === 'fail' ? 'B!' : 'B') : sev ? MARK[sev] : '–',
            square: r.blank,
            title: `${name}${r.blank ? ' (blank)' : ''}: ${why}${r.reads == null ? '' : `, ${compact(r.reads)}`}`,
            href: href(r.item)
          }
        ];
      })
    )
  );
  const off = $derived(rows.length - placed.length);
</script>

{#snippet key(bg: string, mark: string, label: string, square = false)}
  <span class="inline-flex items-center gap-1.5">
    <span
      class="flex size-4 items-center justify-center text-[8px] font-semibold text-white {square ? 'rounded-[3px]' : 'rounded-full'}"
      style="background:{bg}"
      aria-hidden="true">{mark}</span
    >{label}
  </span>
{/snippet}

{#if placed.length}
  <Card title="Plate">
    {#snippet actions()}
      <span class="text-xs text-gray-500">{format}-well, by prepped well{off ? ` · ${off} not on it` : ''}</span>
    {/snippet}
    {#if lines.length}
      <p class="mb-3 text-sm text-amber-800" data-testid="plate-streaks">
        {lines.map((l) => `${l.label}: ${l.flagged} of ${l.of} flagged`).join(' · ')}
      </p>
    {/if}
    <div class="overflow-x-auto pb-1">
      <!-- Wide enough that a well is a 24 px tap target. -->
      <div class={format === 384 ? 'max-w-3xl min-w-[43rem]' : 'max-w-xl min-w-[23rem]'}>
        <PlateMap fill {format} {wells} />
      </div>
    </div>
    <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-gray-600">
      {@render key(PASS, '', 'Pass')}
      {@render key(STATUS.warn, '!', 'Warn')}
      {@render key(STATUS.fail, '×', 'Fail')}
      {@render key(NO_DATA, '–', 'No data')}
      {@render key(BLANK, 'B', 'Blank', true)}
    </div>
  </Card>
{/if}
