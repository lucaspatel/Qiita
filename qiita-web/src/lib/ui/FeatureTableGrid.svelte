<script lang="ts">
  // A feature table shown dense: one row per sample, one column per feature, the
  // count in each cell. The table itself stays sparse (COO); each cell looks its
  // count up. Features run most abundant first, and Grid renders only the rows and
  // columns in view. A feature's header shows the start of its sequence, its lineage
  // on hover, and sorts samples by it (largest first).
  import { downloadBiom } from '$lib/miint/biom';
  import type { FeatureTable } from '$lib/featureTable';
  import Button from './Button.svelte';
  import Grid, { type Col } from './grid/Grid.svelte';

  let {
    table,
    idHeader,
    name,
    visibleLabels = $bindable([])
  }: {
    table: FeatureTable;
    idHeader: string;
    /** The downloaded BIOM's id and file name. */
    name: string;
    /** Out: the samples passing the filter, for a companion plot. */
    visibleLabels?: string[];
  } = $props();

  const COL_W = 96;
  const ID_W = 200;

  // Each sample's observations as a feature-code -> count lookup, and the feature
  // codes in display order (most abundant first).
  const view = $derived.by(() => {
    const bySample = table.samples.map(() => new Map<number, number>());
    const totals = new Float64Array(table.features.length);
    for (let i = 0; i < table.s.length; i++) {
      bySample[table.s[i]].set(table.f[i], table.c[i]);
      totals[table.f[i]] += table.c[i];
    }
    const order = Array.from(table.features.keys()).sort((a, b) => totals[b] - totals[a]);
    return { bySample, order };
  });

  type SampleRow = { name: string; s: number; biosample: string };
  const rows = $derived<SampleRow[]>(table.samples.map((name, s) => ({ name, s, biosample: table.biosampleOf[name] ?? name })));

  const short = (f: number) => {
    const seq = table.sequenceOf.get(table.features[f]) ?? table.features[f];
    return seq.length > 10 ? `${seq.slice(0, 10)}…` : seq;
  };

  const columns = $derived<Col<SampleRow>[]>([
    { name: 'sample', label: idHeader, width: ID_W, mono: true, value: (r) => (r.name === r.biosample ? r.biosample : `${r.biosample} ${r.name}`), cell: sampleCell },
    ...view.order.map(
      (f): Col<SampleRow> => ({
        name: String(f),
        label: short(f),
        hint: table.taxonomyOf.get(table.features[f]) ?? table.features[f],
        width: COL_W,
        align: 'right',
        mono: true,
        sortDescFirst: true,
        value: (r) => view.bySample[r.s].get(f)
      })
    )
  ]);

  let saving = $state(false);
  let failed = $state<string | null>(null);
  let shown = $state<SampleRow[]>([]);
  $effect(() => {
    visibleLabels = shown.map((r) => r.name);
  });
</script>

{#snippet sampleCell(r: SampleRow)}
  {r.biosample}{#if r.name !== r.biosample}<span class="ml-1.5 text-gray-400">{r.name}</span>{/if}
{/snippet}

{#snippet summary()}
  <span class="text-xs text-gray-500">
    {shown.length} sample{shown.length === 1 ? '' : 's'} · {view.order.length.toLocaleString()} features · raw counts
  </span>
  <Button
    size="xs"
    loading={saving}
    title={failed ?? undefined}
    onclick={async () => {
      saving = true;
      failed = null;
      try {
        await downloadBiom(table, name);
      } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
      } finally {
        saving = false;
      }
    }}>{failed ? 'BIOM failed' : 'Download BIOM'}</Button
  >
{/snippet}

<Grid
  {columns}
  {rows}
  getRowId={(r) => r.name}
  bind:visibleRows={shown}
  pageSize={25}
  pinFirst
  compact
  selectable
  count={false}
  columnMenu={false}
  searchColumns={['sample']}
  searchPlaceholder="Filter samples…"
  {summary}
/>
