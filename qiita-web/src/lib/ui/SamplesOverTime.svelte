<script lang="ts">
  // Samples landed over the last month (by day), 6 months (by week), year (by
  // month) or all time (by year), stacked by where they came from: runs sequenced
  // here, and ENA imports. An in-house run counts on the day it was sequenced; an
  // ENA import on the day it was imported (it has no run date).
  import { Plot, Rect, HTMLTooltip } from 'svelteplot';
  import ChartTooltip from './ChartTooltip.svelte';
  import SegmentedControl from './SegmentedControl.svelte';

  type Source = 'inhouse' | 'ena';
  type Landing = { date: Date; samples: number; source: Source };
  let { landings }: { landings: Landing[] } = $props();

  const LABEL: Record<Source, string> = { inhouse: 'Sequenced in-house', ena: 'Imported from ENA' };
  const COLOUR: Record<Source, string> = { inhouse: '#0d9488', ena: '#7c3aed' };

  type Unit = 'day' | 'week' | 'month' | 'year';
  // A window back from now (`span` bars of `unit`), each with the bar size that suits it.
  const WINDOWS: { label: string; unit: Unit; span: number | null }[] = [
    { label: '1 month', unit: 'day', span: 31 },
    { label: '6 months', unit: 'week', span: 26 },
    { label: '1 year', unit: 'month', span: 12 },
    { label: 'All time', unit: 'year', span: null }
  ];
  let windowIdx = $state(2);
  const unit = $derived(WINDOWS[windowIdx].unit);

  const DAY = 864e5;
  /** The start of the `u` that `d` falls in (weeks start on Monday, UTC). */
  function floor(d: Date, u: Unit): Date {
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    if (u === 'year') return new Date(Date.UTC(y, 0, 1));
    if (u === 'month') return new Date(Date.UTC(y, m, 1));
    const day = new Date(Date.UTC(y, m, d.getUTCDate()));
    return u === 'day' ? day : new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
  }
  /** `n` of `u` after `d`, which is the start of one. */
  function step(d: Date, u: Unit, n: number): Date {
    if (u === 'year') return new Date(Date.UTC(d.getUTCFullYear() + n, 0, 1));
    if (u === 'month') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
    return new Date(d.getTime() + n * (u === 'day' ? 1 : 7) * DAY);
  }

  // The window: `span` bars back (or from the first landing) to the end of the
  // current one, so the axis is the same whatever falls in it.
  const domain = $derived.by((): [Date, Date] => {
    const now = new Date();
    const end = step(floor(now, unit), unit, 1);
    const span = WINDOWS[windowIdx].span;
    if (span != null) return [step(end, unit, -span), end];
    const first = Math.min(...landings.map((l) => l.date.getTime()), now.getTime());
    return [floor(new Date(first), unit), end];
  });
  const inWindow = $derived(landings.filter((l) => l.date >= domain[0] && l.date < domain[1]));

  const bins = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const out = new Map<number, { start: Date; end: Date; inhouse: number; ena: number }>();
    for (const l of inWindow) {
      const start = floor(l.date, unit);
      const b = out.get(start.getTime()) ?? { start, end: step(start, unit, 1), inhouse: 0, ena: 0 };
      b[l.source] += l.samples;
      out.set(start.getTime(), b);
    }
    return [...out.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
  });
  // One rectangle per (bin, source), the ENA one stacked on the in-house one.
  const rects = $derived(
    bins
      .flatMap((b) => [
        { ...b, source: 'inhouse' as Source, y1: 0, y2: b.inhouse },
        { ...b, source: 'ena' as Source, y1: b.inhouse, y2: b.inhouse + b.ena }
      ])
      .filter((r) => r.y2 > r.y1)
  );
  const tips = $derived(
    bins.map((b) => ({ ...b, mid: new Date((b.start.getTime() + b.end.getTime()) / 2), total: b.inhouse + b.ena }))
  );
  const totals = $derived({
    inhouse: bins.reduce((n, b) => n + b.inhouse, 0),
    ena: bins.reduce((n, b) => n + b.ena, 0)
  });
  const period = (b: { start: Date }) => {
    const iso = b.start.toISOString();
    return unit === 'year'
      ? iso.slice(0, 4)
      : unit === 'month'
        ? iso.slice(0, 7)
        : unit === 'week'
          ? `Week of ${iso.slice(0, 10)}`
          : iso.slice(0, 10);
  };
</script>

{#if !landings.length}
  <p class="text-sm text-gray-500">No dated runs to plot.</p>
{:else}
  <div class="mb-2 flex justify-end">
    <SegmentedControl label="Window" size="xs" bind:value={windowIdx} options={WINDOWS.map((w, value) => ({ value, label: w.label }))} />
  </div>
  <Plot
    height={260}
    grid
    marginTop={16}
    marginRight={16}
    marginBottom={32}
    x={{ type: 'time', label: false, domain }}
    y={{ label: false, nice: true, zero: true }}
  >
    {#each ['inhouse', 'ena'] as const as s (s)}
      <Rect
        data={rects.filter((r) => r.source === s)}
        x1="start"
        x2="end"
        y1="y1"
        y2="y2"
        fill={COLOUR[s]}
        fillOpacity={0.85}
        insetLeft={1}
        insetRight={1}
      />
    {/each}
    {#snippet overlay()}
      <HTMLTooltip data={tips} x="mid" y="total">
        {#snippet children({ datum })}
          {#if datum}
            <ChartTooltip>
              <div class="font-medium text-gray-900">{period(datum)} · {datum.total.toLocaleString()} samples</div>
              <div class="text-gray-500">
                {datum.inhouse.toLocaleString()} in-house · {datum.ena.toLocaleString()} from ENA
              </div>
            </ChartTooltip>
          {/if}
        {/snippet}
      </HTMLTooltip>
    {/snippet}
  </Plot>
  <div class="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
    <span class="text-gray-500"
      >Samples per {unit}{bins.length ? '' : ' (none in this window)'}:</span
    >
    {#each ['inhouse', 'ena'] as const as s (s)}
      <span class="inline-flex items-center gap-1.5"
        ><span class="size-2.5 rounded-sm" style="background:{COLOUR[s]}"></span>{LABEL[s]} ({totals[s].toLocaleString()})</span
      >
    {/each}
  </div>
{/if}
