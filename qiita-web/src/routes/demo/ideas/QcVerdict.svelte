<script lang="ts">
  // QC verdict: a worst-severity chip per sample in the pool's grid; a click opens
  // that sample's checks with value against threshold.
  import Badge, { type BadgeTone } from '$lib/ui/Badge.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import Caption from './Caption.svelte';
  import { POOL, checks, fmt, worst, type Check, type Sample, type Severity } from './data';

  type Row = { s: Sample; id: string; well: string; reads: number; checks: Check[]; verdict: Severity; issues: number };
  const rows: Row[] = POOL.samples
    .filter((s) => !s.blank)
    .map((s) => {
      const cs = checks(s);
      return { s, id: s.id, well: s.well, reads: s.filtered, checks: cs, verdict: worst(cs), issues: cs.filter((c) => c.severity !== 'pass').length };
    });
  const TONE: Record<Severity, BadgeTone> = { pass: 'green', warn: 'amber', fail: 'red' };
  const LABEL: Record<Severity, string> = { pass: 'Pass', warn: 'Warn', fail: 'Fail' };
  const counts = { pass: 0, warn: 0, fail: 0 };
  for (const r of rows) counts[r.verdict]++;

  let picked = $state.raw<Row>(rows.find((r) => r.verdict === 'fail') ?? rows[0]);

  const columns: Col<Row>[] = [
    { name: 'id', label: 'Sample', mono: true },
    { name: 'well', label: 'Well' },
    { name: 'reads', label: 'Passing QC', align: 'right', cell: readsCell, sortDescFirst: true },
    { name: 'verdict', label: 'Verdict', cell: verdictCell, filter: 'select', filterLabel: (v) => LABEL[v as Severity] },
    { name: 'issues', label: 'Issues', align: 'right' }
  ];
</script>

{#snippet readsCell(r: Row)}<span class="tabular-nums">{fmt(r.reads)}</span>{/snippet}
{#snippet verdictCell(r: Row)}
  <button type="button" class="cursor-pointer" onclick={() => (picked = r)} aria-label="QC checks for {r.id}">
    <Badge tone={TONE[r.verdict]} shape="full">{LABEL[r.verdict]}</Badge>
  </button>
{/snippet}

<Caption what="QC verdict: one chip per sample for its worst check; click it for the checks." feeds="GET /qc-check/{'{prep_sample}'} → check, measured value, threshold, severity, reason" />

<div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
  <Card title="Samples ({rows.length})" bodyClass="">
    {#snippet actions()}
      <div class="flex gap-1.5">
        {#each ['fail', 'warn', 'pass'] as const as k (k)}<Badge tone={TONE[k]}>{counts[k]} {LABEL[k].toLowerCase()}</Badge>{/each}
      </div>
    {/snippet}
    <Grid
      {columns}
      {rows}
      pageSize={12}
      count={false}
      columnMenu={false}
      searchPlaceholder="Filter samples…"
      rowClass={(r) => (r.id === picked.id ? 'bg-teal-50/60' : '')}
      oncellclick={(r) => (picked = r)}
    />
  </Card>

  <Card title={picked.id}>
    {#snippet actions()}<Badge tone={TONE[picked.verdict]} shape="full">{LABEL[picked.verdict]}</Badge>{/snippet}
    <p class="mb-3 text-xs text-gray-500">Well {picked.well} · {fmt(picked.reads)} reads passing QC</p>
    <ul class="divide-y divide-gray-100">
      {#each picked.checks as c (c.name)}
        <li class="py-2">
          <div class="flex items-center gap-2">
            <span class="size-2 shrink-0 rounded-full {c.severity === 'fail' ? 'bg-red-600' : c.severity === 'warn' ? 'bg-amber-500' : 'bg-green-600'}" aria-hidden="true"></span>
            <span class="font-mono text-xs text-gray-900">{c.name}</span>
            <span class="ml-auto text-sm text-gray-900 tabular-nums">{c.value}</span>
          </div>
          <div class="mt-0.5 flex gap-2 pl-4 text-xs">
            <span class="text-gray-500">{c.reason}</span>
            <span class="ml-auto shrink-0 text-gray-400">{c.threshold}</span>
          </div>
        </li>
      {/each}
    </ul>
  </Card>
</div>
