<script lang="ts">
  // Jobs submitted per day, stacked by what became of them. Status colors, the same
  // as the jobs list's badges; the legend names every series, so color is never alone.
  import { Plot, Rect, HTMLTooltip } from 'svelteplot';
  import ChartTooltip from './ChartTooltip.svelte';
  import { OUTCOMES, type DayActivity, type Outcome } from '$lib/features/dashboard/summary';

  let { days }: { days: DayActivity[] } = $props();

  const LABEL: Record<Outcome, string> = { completed: 'Completed', failed: 'Failed', active: 'Running', other: 'No data / cancelled' };
  const COLOR: Record<Outcome, string> = { completed: '#0d9488', failed: '#dc2626', active: '#2563eb', other: '#6b7280' };
  const DAY = 864e5;

  const rects = $derived(
    days.flatMap((d) => {
      let y = 0;
      return OUTCOMES.flatMap((o) => {
        // Each bar is centered on its day's tick. The gap between days is a share of the
        // day, so a narrow chart never inverts a bar.
        const r = { start: new Date(d.day.getTime() - DAY * 0.38), end: new Date(d.day.getTime() + DAY * 0.38), outcome: o, y1: y, y2: y + d[o] };
        y = r.y2;
        return r.y2 > r.y1 ? [r] : [];
      });
    })
  );
  const tips = $derived(
    days.map((d) => ({ ...d, mid: d.day, total: OUTCOMES.reduce((n, o) => n + d[o], 0) }))
  );
  const totals = $derived(Object.fromEntries(OUTCOMES.map((o) => [o, days.reduce((n, d) => n + d[o], 0)])) as Record<Outcome, number>);
  const domain = $derived<[Date, Date]>(
    days.length ? [new Date(days[0].day.getTime() - DAY / 2), new Date(days[days.length - 1].day.getTime() + DAY / 2)] : [new Date(), new Date()]
  );
</script>

<Plot
  height={240}
  grid
  marginTop={12}
  marginRight={8}
  marginBottom={28}
  x={{ type: 'utc', label: false, domain, tickFormat: { month: 'short', day: 'numeric', timeZone: 'UTC' }, wordWrap: false }}
  y={{ label: false, nice: true, zero: true }}
>
  {#each OUTCOMES as o (o)}
    <Rect data={rects.filter((r) => r.outcome === o)} x1="start" x2="end" y1="y1" y2="y2" fill={COLOR[o]} fillOpacity={0.9} />
  {/each}
  {#snippet overlay()}
    <HTMLTooltip data={tips} x="mid" y="total">
      {#snippet children({ datum })}
        {#if datum}
          <ChartTooltip>
            <div class="font-medium text-gray-900">{datum.day.toISOString().slice(0, 10)} · {datum.total} jobs</div>
            {#each OUTCOMES.filter((o) => datum[o]) as o (o)}
              <div class="flex items-center gap-1.5 text-gray-600"><span class="size-2 rounded-sm" style="background:{COLOR[o]}"></span>{datum[o]} {LABEL[o].toLowerCase()}</div>
            {/each}
          </ChartTooltip>
        {/if}
      {/snippet}
    </HTMLTooltip>
  {/snippet}
</Plot>
<div class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
  {#each OUTCOMES as o (o)}
    <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-sm" style="background:{COLOR[o]}"></span>{LABEL[o]} ({totals[o]})</span>
  {/each}
</div>
