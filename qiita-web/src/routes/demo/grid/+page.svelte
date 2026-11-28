<script lang="ts">
  // The Grid in each configuration the app uses, on fake data, to try by hand.
  import Card from '$lib/ui/Card.svelte';
  import Badge, { type BadgeTone } from '$lib/ui/Badge.svelte';
  import Checkbox from '$lib/ui/Checkbox.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import { CHECK } from '$lib/ui/styles';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import { issueIndex, toTsv, validate, type GridColumn, type Row } from '$lib/table/model';
  import { featureTable, runs, samples, type Run } from './mock';

  const TABS = [
    { id: 'runs', label: 'Plain' },
    { id: 'paged', label: 'Paged' },
    { id: 'large', label: 'Large' },
    { id: 'wide', label: 'Wide' },
    { id: 'edit', label: 'Editable' },
    { id: 'bigedit', label: 'Editable, large' },
    { id: 'edge', label: 'Edge cases' }
  ];
  let tab = $state('runs');

  // ---- Plain: the /sequencing runs table ----
  const runRows = runs(80);
  const pct = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
  const compact = (n: number) => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  const STATUS: Record<Run['status'], BadgeTone> = {
    'Reads ready': 'green',
    Processing: 'amber',
    Failed: 'red',
    'No data': 'gray'
  };
  const runCols: Col<Run>[] = [
    { name: 'date', label: 'Date' },
    { name: 'run', label: 'Run', cell: runCell },
    { name: 'status', label: 'Status', cell: statusCell, filter: 'select' },
    { name: 'passing', label: 'Passing QC', align: 'right', cell: passingCell },
    { name: 'samples', label: 'Samples', align: 'right', cell: samplesCell },
    { name: 'reads', label: 'Reads', align: 'right', cell: readsCell },
    { name: 'platform', label: 'Platform', filter: 'select' },
    { name: 'instrument', label: 'Instrument' },
    { name: 'studies', label: 'Studies', value: (r) => r.studies.join(', '), cell: studiesCell, sortable: false }
  ];

  // ---- Paged ----
  const paged = samples(500);
  const pagedCols: Col<Record<string, string>>[] = paged.columns.map((name) => ({ name }));
  let picked = $state<Record<string, boolean>>({});

  // ---- Large: read-only metadata ----
  const large = samples(20000, 30, 5);
  const largeCols: Col<Record<string, string>>[] = large.columns.map((name) => ({
    name,
    width: name === 'description' ? 220 : name === 'sample_name' ? 130 : 140,
    align: /latitude|longitude|elevation|field_/.test(name) ? 'right' : undefined
  }));
  const largeIssues = $derived(
    issueIndex(
      validate({
        columns: [{ name: 'collection_timestamp', pattern: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/ }, { name: 'sample_type', required: true }],
        rows: large.rows
      })
    )
  );

  // ---- Wide: feature table ----
  const ft = featureTable(300, 2000);
  const ftCols: Col<Record<string, string | number>>[] = [
    { name: 'sample', width: 120 },
    ...ft.features.map((f) => ({ name: f, label: f.slice(0, 8), hint: f, width: 84, align: 'right' as const, mono: true }))
  ];

  // ---- Editable ----
  const SPEC: GridColumn[] = [
    { name: 'sample_name', required: true, unique: true, pattern: /^[A-Za-z0-9.]+$/ },
    { name: 'sample_type', required: true, enum: ['stool', 'saliva', 'skin', 'soil', 'seawater', 'blank'] },
    { name: 'host_scientific_name' },
    { name: 'collection_timestamp', pattern: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/ },
    { name: 'country' },
    { name: 'latitude', pattern: /^-?\d+(\.\d+)?$/ },
    { name: 'longitude', pattern: /^-?\d+(\.\d+)?$/ },
    { name: 'elevation' },
    { name: 'description' }
  ];
  const seed = samples(60, 0, 23);
  let editCols = $state<Col<Row>[]>(SPEC.map((c) => ({ ...c, width: c.name === 'description' ? 220 : 150 })));
  let editRows = $state<Row[]>(seed.rows);
  let canRows = $state(true);
  let canColumns = $state(true);
  let lockFirst = $state(false);
  let edits = $state(0);
  const editIssues = $derived(issueIndex(validate({ columns: SPEC.filter((s) => editCols.some((c) => c.name === s.name)), rows: editRows })));
  const shownCols = $derived(editCols.map((c, i) => (i === 0 && lockFirst ? { ...c, locked: 'The sample name is set when the sample is registered.' } : { ...c, locked: undefined })));
  let tsvOpen = $state(false);

  // ---- Editable, large ----
  const bigSeed = samples(5000, 12, 31);
  let bigCols = $state<Col<Row>[]>(bigSeed.columns.map((name) => ({ name, width: 140 })));
  let bigRows = $state<Row[]>(bigSeed.rows);

  // ---- Edge cases ----
  type Edge = { id: string; value: unknown; note: string };
  const edgeRows: Edge[] = [
    { id: 'null', value: null, note: 'null shows as a dash' },
    { id: 'empty', value: '', note: 'empty sorts last' },
    { id: 'number', value: 1234567.891, note: 'numbers are grouped' },
    { id: 'numeric text', value: '10', note: 'numeric text sorts by value' },
    { id: 'numeric text 2', value: '9', note: '' },
    { id: 'unicode', value: 'Ünïcødé — 日本語 🧫', note: '' },
    { id: 'long', value: 'x'.repeat(300), note: 'no wrap; scrolls sideways' },
    { id: 'tab+newline', value: 'a\tb\nc', note: 'copies as one quoted cell' }
  ];
  const edgeCols: Col<Edge>[] = [{ name: 'id', label: 'Case' }, { name: 'value', label: 'Value' }, { name: 'note', label: 'Note' }];
</script>

{#snippet runCell(r: Run)}
  <a class="font-mono text-teal-700 hover:underline" href="#{r.run}">{r.run}</a>
{/snippet}
{#snippet statusCell(r: Run)}
  <Badge tone={STATUS[r.status]}>{r.status}</Badge>
{/snippet}
{#snippet passingCell(r: Run)}{pct(r.passing)}{/snippet}
{#snippet samplesCell(r: Run)}
  {r.samples}{#if r.zero}<div class="text-xs text-amber-700">{r.zero} without reads</div>{/if}
{/snippet}
{#snippet readsCell(r: Run)}{compact(r.reads)}{/snippet}
{#snippet studiesCell(r: Run)}
  {#each r.studies as s, i (s)}{i ? ', ' : ''}<a class="text-teal-700 hover:underline" href="#{s}">{s}</a>{/each}
{/snippet}
{#snippet pickCell(r: Record<string, string>)}
  <input type="checkbox" class={CHECK} aria-label="Pick {r.sample_name}" bind:checked={picked[r.sample_name]} />
{/snippet}

<PageHeading title="Grid demo" subtitle="One table component, every configuration, fake data." />

<div class="mb-4 border-b border-gray-200"><Tabs tabs={TABS} bind:active={tab} label="Configurations" /></div>

{#if tab === 'runs'}
  <p class="mb-3 text-sm text-gray-500">The /sequencing table: custom cells, dropdown filters, sort on any header.</p>
  <Card bodyClass=""><Grid columns={runCols} rows={runRows} searchPlaceholder="Filter runs…" /></Card>
{:else if tab === 'paged'}
  <p class="mb-3 text-sm text-gray-500">500 rows, 25 a page, pinned first column, a trailing action column, a column menu.</p>
  <Card bodyClass="">
    <Grid columns={pagedCols} rows={paged.rows} pageSize={25} pinFirst actions={pickCell} actionsLabel="Pick">
      {#snippet toolbar()}<span class="text-xs text-teal-700">{Object.values(picked).filter(Boolean).length} picked</span>{/snippet}
    </Grid>
  </Card>
{:else if tab === 'large'}
  <p class="mb-3 text-sm text-gray-500">20,000 × 39, read-only. Only rows in view render. Select and copy; drag header edges to resize; red cells fail validation.</p>
  <Card bodyClass="">
    <Grid columns={largeCols} rows={large.rows} height="60vh" pinFirst selectable resizable compact issues={largeIssues} />
  </Card>
{:else if tab === 'wide'}
  <p class="mb-3 text-sm text-gray-500">300 samples × 2,000 features. Only the rows and columns in view render.</p>
  <Card bodyClass="">
    <Grid columns={ftCols} rows={ft.rows} height="60vh" pinFirst selectable compact columnMenu={false} />
  </Card>
{:else if tab === 'edit'}
  <div class="mb-3 flex flex-wrap items-center gap-4 text-sm text-gray-600">
    <Checkbox bind:checked={canRows} label="Rows" />
    <Checkbox bind:checked={canColumns} label="Columns" />
    <Checkbox bind:checked={lockFirst} label="Lock first column" />
    <span class="text-gray-500">{edits} edits · {editIssues.size} problems</span>
    <TextLink class="ml-auto" onclick={() => (tsvOpen = !tsvOpen)}>{tsvOpen ? 'Hide' : 'Show'} TSV</TextLink>
  </div>
  <Card bodyClass="">
    <Grid
      bind:columns={() => shownCols, (v) => (editCols = v)}
      bind:rows={editRows}
      height="60vh"
      pinFirst
      editable

      canEditRows={canRows}
      canEditColumns={canColumns}
      issues={editIssues}
      onchange={() => edits++}
    />
  </Card>
  <p class="mt-2 text-xs text-gray-500">
    Type to replace · Enter/F2/double-click to edit · Shift+arrows to extend · ⌘C/⌘X/⌘V · Delete clears · drag the corner to fill · ⌘Z/⇧⌘Z · right-click for rows and columns · click a header to sort, Shift-click to add
  </p>
  {#if tsvOpen}
    <pre class="mt-3 max-h-64 overflow-auto rounded-md bg-gray-50 p-3 font-mono text-xs text-gray-700 ring-1 ring-gray-200">{toTsv({ columns: editCols, rows: editRows })}</pre>
  {/if}
{:else if tab === 'bigedit'}
  <p class="mb-3 text-sm text-gray-500">5,000 × 21, editable. Paste a block from Excel; fill down a few hundred rows.</p>
  <Card bodyClass="">
    <Grid bind:columns={bigCols} bind:rows={bigRows} height="60vh" pinFirst editable canEditColumns />
  </Card>
{:else}
  <p class="mb-3 text-sm text-gray-500">Odd values, and an empty table.</p>
  <div class="space-y-6">
    <Card bodyClass=""><Grid columns={edgeCols} rows={edgeRows} selectable /></Card>
    <Card bodyClass=""><Grid columns={edgeCols} rows={[]} empty="Nothing here yet." /></Card>
  </div>
{/if}
