<script lang="ts">
  // Small extras: a finished-load toast, retiring a sample from a grid row, CSV export
  // on a grid, and deep links into a pool's sample.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import CopyButton from '$lib/ui/CopyButton.svelte';
  import Grid from '$lib/ui/grid/Grid.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import type { Col } from '$lib/ui/grid/types';
  import Caption from './Caption.svelte';
  import { POOL, RUN, fmt } from './data';

  type Row = { id: string; well: string; reads: number };
  const rows: Row[] = POOL.samples.filter((s) => !s.blank).slice(0, 5).map((s) => ({ id: s.id, well: s.well, reads: s.filtered }));
  const columns: Col<Row>[] = [
    { name: 'id', label: 'Sample', mono: true },
    { name: 'well', label: 'Well' },
    { name: 'reads', label: 'Passing QC', align: 'right', value: (r) => fmt(r.reads) }
  ];
  let retiring = $state<Row | null>(null);
  let confirm = $state(false);
  let toast = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function showToast() {
    toast = true;
    clearTimeout(timer);
    timer = setTimeout(() => (toast = false), 4000);
  }
  const link = `/sequencing/pool/${RUN.idx}/${POOL.id}?sample=${rows[0].id}&tab=qc`;
</script>

{#snippet toastBox()}
  <div class="flex w-80 max-w-full items-start gap-3 rounded-lg bg-white p-4 shadow-lg ring-1 ring-gray-900/10">
    <Icon name="check" class="mt-0.5 size-5 shrink-0 text-green-600" />
    <div class="min-w-0 flex-1">
      <p class="text-sm font-medium text-gray-900">Run {RUN.id} loaded</p>
      <p class="mt-0.5 text-sm text-gray-500">4 pools, 768 samples. <a href="/demo" class="font-medium text-teal-700 hover:text-teal-600">Open</a></p>
    </div>
    <button type="button" class="shrink-0 rounded text-gray-400 hover:text-gray-600" aria-label="Dismiss" onclick={() => (toast = false)}>
      <Icon name="x-mark" class="size-5" />
    </button>
  </div>
{/snippet}

{#snippet retireCell(r: Row)}
  <Button
    size="xs"
    variant="ghost"
    onclick={() => {
      retiring = r;
      confirm = true;
    }}>Retire…</Button
  >
{/snippet}

<Caption what="Small extras: a finished-load toast, retiring a sample from its row, CSV export, deep links." feeds="ticket completion events, PATCH /prep-sample/{'{i}'}/retired, the grid's visible rows, URL search params" />

<div class="grid gap-6 lg:grid-cols-2">
  <Card title="Finished-load toast">
    <div class="flex flex-col items-start gap-3">
      {@render toastBox()}
      <Button size="xs" onclick={showToast}>Show it</Button>
      <p class="text-xs text-gray-500">Bottom right, any page, when a load you started finishes.</p>
    </div>
  </Card>

  <Card title="Retire a sample" bodyClass="">
    <Grid {columns} {rows} search={false} count={false} columnMenu={false} actions={retireCell} />
  </Card>

  <Card title="CSV export" bodyClass="">
    <Grid {columns} {rows} count={false} columnMenu={false} searchPlaceholder="Filter samples…">
      {#snippet toolbar()}<Button size="xs">Export CSV</Button>{/snippet}
    </Grid>
    <p class="border-t border-gray-100 px-4 py-2 text-xs text-gray-500 sm:px-6">Exports the rows the filter leaves, with every column.</p>
  </Card>

  <Card title="Deep link">
    <div class="flex items-center gap-2 rounded-md bg-gray-50 px-3 py-2 ring-1 ring-gray-200 ring-inset">
      <code class="min-w-0 flex-1 truncate text-xs text-gray-700">{link}</code>
      <CopyButton text={link} />
    </div>
    <p class="mt-2 text-xs text-gray-500">Opens the pool with that sample's QC panel open. Filters and the open tab live in the URL, so a link shows what you saw.</p>
  </Card>
</div>

<ConfirmDialog bind:open={confirm} title="Retire {retiring?.id}?" confirmLabel="Retire" onconfirm={() => (confirm = false)}>
  It stays in the pool's history but leaves every cohort and future feature table. Its reads are kept.
</ConfirmDialog>

{#if toast}
  <div class="fixed right-4 bottom-4 left-4 z-50 flex justify-end sm:left-auto">{@render toastBox()}</div>
{/if}
