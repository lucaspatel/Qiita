<script lang="ts">
  // Read a feature table with each feature's lineage under a reference, kept to the
  // features it classifies. Nothing is submitted or stored: it adds a dashed view
  // node, read on demand (`taxonomy` on `POST /feature-table`).
  import { api, type Reference } from '$lib/api';
  import type { WorkflowFormProps } from '$lib/nodeWorkflows';
  import Select from './Select.svelte';
  import Button from './Button.svelte';

  let { onView, views }: WorkflowFormProps = $props();

  // The references a table can be classified by: the ones the server serves. A
  // reference does not say whether it carries a taxonomy, so nothing is preselected;
  // one without leaves the view empty, which it says.
  const SERVABLE = new Set(['active', 'indexing']);
  let refs = $state<Reference[]>([]);
  let picked = $state('');
  let error = $state('');
  $effect(() => {
    api.references().then((r) => {
      if (!r.ok) {
        error = `references: ${r.detail}`;
        return;
      }
      refs = r.data.filter((x) => SERVABLE.has(x.status) && !x.is_host);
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
