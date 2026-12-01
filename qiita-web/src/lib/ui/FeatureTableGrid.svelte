<script lang="ts">
  // A feature table shown dense: one row per sample, one column per feature, the
  // count in each cell. The table itself stays sparse (COO); each cell looks its
  // count up. Features run most abundant first, and Grid renders only the rows and
  // columns in view. A feature's header sorts samples by it (largest first); its
  // expand button widens the column to the whole sequence (one line, for reading and
  // copying), with its handle, lineage and a copy button.
  import { downloadBiom } from '$lib/miint/biom';
  import type { FeatureTable } from '$lib/featureTable';
  import CopyButton from './CopyButton.svelte';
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

  // Features whose column is widened to the whole sequence.
  let expanded = $state(new Set<number>());
  function toggleExpanded(f: number) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy that is assigned whole, never mutated once state
    const next = new Set(expanded);
    if (!next.delete(f)) next.add(f);
    expanded = next;
  }
  const sequence = (f: number) => table.sequenceOf.get(table.features[f]) ?? table.features[f];
  const short = (seq: string) => (seq.length > 10 ? `${seq.slice(0, 10)}…` : seq);
  const headerTitle = (f: number) => {
    const id = table.features[f];
    return [id, table.sequenceOf.get(id), table.md5Of.has(id) ? `md5 ${table.md5Of.get(id)}` : null, table.taxonomyOf.get(id)]
      .filter(Boolean)
      .join('\n');
  };
  // An 11px monospace glyph is ~6.7px; the padding and the controls add ~60px.
  const widthOf = (f: number) =>
    expanded.has(f) ? Math.max(COL_W, Math.ceil(Math.max(sequence(f).length, table.features[f].length) * 6.7) + 60) : COL_W;

  const columns = $derived<Col<SampleRow>[]>([
    { name: 'sample', label: idHeader, width: ID_W, mono: true, value: (r) => (r.name === r.biosample ? r.biosample : `${r.biosample} ${r.name}`), cell: sampleCell },
    ...view.order.map(
      (f): Col<SampleRow> => ({
        name: String(f),
        label: expanded.has(f) ? sequence(f) : short(sequence(f)),
        hint: headerTitle(f),
        width: widthOf(f),
        align: expanded.has(f) ? 'left' : 'right',
        mono: true,
        sortDescFirst: true,
        value: (r) => view.bySample[r.s].get(f),
        headerExtra: featureExtra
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

{#snippet featureExtra(name: string)}
  {@const f = Number(name)}
  {@const open = expanded.has(f)}
  <button
    type="button"
    class="absolute top-2.5 right-2 hidden text-gray-400 group-hover/th:block hover:text-gray-700 {open ? 'block!' : ''}"
    title={open ? 'Collapse' : 'Show the whole sequence'}
    aria-expanded={open}
    onclick={() => toggleExpanded(f)}>{open ? '⇤' : '⇥'}</button
  >
  {#if open}
    <div class="pt-1 text-[10px] font-normal tracking-normal whitespace-nowrap text-gray-400 normal-case">
      <div class="font-mono">{table.features[f]}</div>
      {#if table.taxonomyOf.has(table.features[f])}<div>{table.taxonomyOf.get(table.features[f])}</div>{/if}
      <div class="mt-1">
        <CopyButton text={() => sequence(f)} label={table.sequenceOf.has(table.features[f]) ? 'Copy sequence' : 'Copy handle'} />
      </div>
    </div>
  {/if}
{/snippet}

{#snippet summary()}
  <span class="text-xs text-gray-400">
    {shown.length} sample{shown.length === 1 ? '' : 's'} × {view.order.length.toLocaleString()} features ·
    {table.s.length.toLocaleString()} observations · counts as delivered (not rarefied)
  </span>
  <button
    type="button"
    class="ml-2 text-xs text-blue-600 hover:underline disabled:text-gray-400"
    disabled={saving}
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
    }}>{saving ? 'Writing BIOM…' : failed ? 'BIOM failed (hover)' : 'Download BIOM'}</button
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
  toolbar={summary}
/>
