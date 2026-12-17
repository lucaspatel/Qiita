<script lang="ts">
  // Read a feature table with each feature's lineage under a reference, kept to the
  // features it classifies. Nothing is submitted or stored: it adds a dashed view
  // node, read on demand (`taxonomy` on `POST /feature-table`).
  import { api, type Reference } from '$lib/api';
  import { classifies } from '$lib/featureTable';
  import type { TableView } from '$lib/tableViews';
  import Select from './Select.svelte';
  import Button from './Button.svelte';

  let {
    onView,
    views
  }: {
    /** Adds a view of the node's table, or opens the one already there. */
    onView: (view: Omit<TableView, 'from'>) => void;
    /** The views of the node's table already in the graph. */
    views: TableView[];
  } = $props();

  // Nothing is preselected: a reference without a taxonomy leaves the view empty.
  let refs = $state<Reference[]>([]);
  let picked = $state('');
  let error = $state('');
  $effect(() => {
    api.references().then((r) => {
      if (!r.ok) {
        error = `references: ${r.detail}`;
        return;
      }
      refs = r.data.filter(classifies);
    });
  });
  const ref = $derived(refs.find((x) => String(x.reference_idx) === picked));
  // A reference this table is already classified by opens that view; nothing reruns.
  const added = (r: Reference) => views.some((v) => v.taxonomy.name === r.name && v.taxonomy.version === r.version);
</script>

<label class="flex flex-col gap-1 text-xs text-gray-600">
  Reference
  <Select class="w-64" bind:value={picked}>
    <option value="" disabled>Choose a reference…</option>
    {#each refs as r (r.reference_idx)}
      <option value={String(r.reference_idx)}>{r.name} {r.version}{added(r) ? ' (open)' : ''}</option>
    {/each}
  </Select>
</label>
<Button variant="primary" disabled={!ref} onclick={() => ref && onView({ taxonomy: { name: ref.name, version: ref.version } })}>
  {ref && added(ref) ? 'Open filtered feature table' : 'Add filtered feature table'}
</Button>
{#if error}<p class="w-full text-xs text-red-700">{error}</p>{/if}
