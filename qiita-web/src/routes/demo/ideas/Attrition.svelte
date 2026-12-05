<script lang="ts">
  // Per-sample attrition: how far each sample got (raw → passed QC → masked → ASVs),
  // where it stopped and why, over a funnel of the pool.
  import Card from '$lib/ui/Card.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import Caption from './Caption.svelte';
  import { CAT, POOL, STAGES, attrition, fmt, type Attr } from './data';

  const all = attrition(POOL.samples);
  const reached = STAGES.map((_, i) => all.filter((a) => a.reached >= i).length);
  const dropped = STAGES.map((st) => {
    const here = all.filter((a) => a.stoppedAt === st);
    const by: Record<string, number> = {};
    for (const a of here) by[a.reason!] = (by[a.reason!] ?? 0) + 1;
    return Object.entries(by).sort((a, b) => b[1] - a[1]);
  });

  type Row = { a: Attr; id: string; raw: number; qc: number; asvs: number; stopped: string; reason: string };
  // Samples that stopped first, then the rest in plate order.
  const rows: Row[] = [...all].sort((x, y) => x.reached - y.reached).map((a) => ({
    a,
    id: a.s.id,
    raw: a.s.raw,
    qc: a.s.filtered,
    asvs: a.asvs,
    stopped: a.stoppedAt ?? 'Complete',
    reason: a.reason ?? ''
  }));
  const columns: Col<Row>[] = [
    { name: 'id', label: 'Sample', mono: true },
    { name: 'path', label: 'Got to', value: (r) => r.a.reached, cell: pathCell, width: 120 },
    { name: 'raw', label: 'Raw', align: 'right', cell: rawCell },
    { name: 'qc', label: 'Passed QC', align: 'right', cell: qcCell },
    { name: 'asvs', label: 'ASVs', align: 'right' },
    { name: 'stopped', label: 'Stopped at', filter: 'select' },
    { name: 'reason', label: 'Why', wrap: true }
  ];
</script>

{#snippet rawCell(r: Row)}<span class="tabular-nums">{fmt(r.raw)}</span>{/snippet}
{#snippet qcCell(r: Row)}<span class="tabular-nums">{fmt(r.qc)}</span>{/snippet}
{#snippet pathCell(r: Row)}
  <span class="flex items-center gap-1" aria-label="Reached {STAGES[r.a.reached]}">
    {#each STAGES as st, i (st)}
      {#if i}<span class="h-px w-2.5 {i <= r.a.reached ? 'bg-teal-600' : 'bg-gray-200'}"></span>{/if}
      <span
        class="size-2 rounded-full {r.a.stoppedAt && i === r.a.reached ? 'bg-red-600' : i <= r.a.reached ? 'bg-teal-600' : 'bg-gray-200'}"
        title={st}
      ></span>
    {/each}
  </span>
{/snippet}

<Caption
  what="Attrition: where each sample dropped out between raw reads and ASVs, and why."
  feeds="pool sequenced-sample list counts, completion, mask-definition prep-sample states, cohort left_out"
/>

<div class="space-y-6">
  <Card title="Funnel">
    <div class="space-y-3">
      {#each STAGES as st, i (st)}
        <div class="grid grid-cols-[6rem_1fr_3rem] items-center gap-3 text-sm sm:grid-cols-[7rem_1fr_3rem_minmax(0,18rem)]">
          <span class="text-gray-600">{st}</span>
          <div class="h-5 overflow-hidden rounded bg-gray-100">
            <div class="h-full rounded" style="width:{(reached[i] / all.length) * 100}%;background:{CAT[0]};opacity:{1 - i * 0.15}"></div>
          </div>
          <span class="text-right font-medium text-gray-900 tabular-nums">{reached[i]}</span>
          <span class="col-span-3 text-xs text-gray-500 sm:col-span-1">
            {#each dropped[i] as [why, n] (why)}<span class="mr-3 inline-block"><span class="font-medium text-red-700 tabular-nums">−{n}</span> {why}</span>{/each}
          </span>
        </div>
      {/each}
    </div>
  </Card>

  <Card title="Samples ({all.length})" bodyClass="">
    <Grid {columns} {rows} pageSize={12} count={false} columnMenu={false} searchPlaceholder="Filter samples…" />
  </Card>
</div>
