<script lang="ts">
  // A feature table shown dense: one row per sample, one column per feature, the
  // count in each cell. The table itself stays sparse (COO); each cell looks its
  // count up. Features run most abundant first, and Grid renders only the rows and
  // columns in view. A feature's header shows its deepest named taxon (else the start
  // of its sequence), its lineage on hover, and sorts samples by it (largest first).
  // The sample filter narrows rows; the feature filter narrows columns by lineage,
  // sequence or ID.
  import { downloadBiom } from '$lib/miint/biom';
  import type { FeatureTable } from '$lib/featureTable';
  import Button from './Button.svelte';
  import Grid, { type Col } from './grid/Grid.svelte';
  import TextInput from './TextInput.svelte';

  let {
    table,
    idHeader,
    name,
    nameOf = () => '',
    visibleLabels = $bindable([])
  }: {
    table: FeatureTable;
    idHeader: string;
    /** The downloaded BIOM's id and file name. */
    name: string;
    /** A biosample's lab sample name, shown beside it and matched by the filter. */
    nameOf?: (biosample: string) => string;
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

  type SampleRow = { name: string; s: number; biosample: string; label: string };
  const rows = $derived<SampleRow[]>(
    table.samples.map((name, s) => {
      const biosample = table.biosampleOf[name] ?? name;
      return { name, s, biosample, label: nameOf(biosample) };
    })
  );

  const short = (f: number) => {
    // `s__Bacteroides vulgatus` -> `B. vulgatus`; `g__Bacteroides` -> `Bacteroides`.
    const taxon = table.taxonomyOf.get(table.features[f])?.split(';').at(-1)?.replace(/^[a-z]__/, '');
    if (taxon) return taxon.replace(/^(\w)\w*\s+(?=\S)/, '$1. ');
    const seq = table.sequenceOf.get(table.features[f]) ?? table.features[f];
    return seq.length > 10 ? `${seq.slice(0, 10)}…` : seq;
  };

  let featureQuery = $state('');
  const shownFeatures = $derived.by(() => {
    const q = featureQuery.trim().toLowerCase();
    if (!q) return view.order;
    return view.order.filter((f) => {
      const id = table.features[f];
      return [id, table.taxonomyOf.get(id), table.sequenceOf.get(id)].some((x) => x?.toLowerCase().includes(q));
    });
  });

  const columns = $derived<Col<SampleRow>[]>([
    { name: 'sample', label: idHeader, width: ID_W, mono: true, value: (r) => [r.biosample, r.name === r.biosample ? '' : r.name, r.label].filter(Boolean).join(' '), cell: sampleCell },
    ...shownFeatures.map(
      (f): Col<SampleRow> => ({
        name: String(f),
        label: short(f),
        hint: [table.taxonomyOf.get(table.features[f]), table.features[f]].filter(Boolean).join(' · '),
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
  <span title={r.label || undefined}
    >{r.biosample}{#if r.name !== r.biosample}<span class="ml-1.5 text-gray-400">{r.name}</span>{/if}{#if r.label}<span
        class="ml-1.5 font-sans text-gray-500">{r.label}</span
      >{/if}</span
  >
{/snippet}

{#snippet featureFilter()}
  <TextInput
    size="xs"
    class="w-56"
    aria-label="Filter features"
    placeholder={table.taxonomy ? 'Filter features: taxon, sequence…' : 'Filter features: sequence, ID…'}
    bind:value={featureQuery}
  />
{/snippet}

{#snippet summary()}
  <span class="text-xs text-gray-500">
    {shown.length} sample{shown.length === 1 ? '' : 's'} ·
    {shownFeatures.length === view.order.length ? '' : `${shownFeatures.length.toLocaleString()} of `}{view.order.length.toLocaleString()}
    features · raw counts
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
  toolbar={featureFilter}
  {summary}
/>
