<script lang="ts">
  // Read a feature table with each feature's lineage under a reference, kept to the
  // features it classifies. Nothing is submitted or stored: it adds a dashed view
  // node, read on demand (`taxonomy` on `POST /feature-table`).
  import { api, type Reference } from '$lib/api';
  import type { WorkflowFormProps } from '$lib/nodeWorkflows';
  import Select from './Select.svelte';
  import Button from './Button.svelte';

  let { onView }: WorkflowFormProps = $props();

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
</script>

<label class="flex flex-col gap-1 text-xs text-gray-600">
  Reference
  <Select class="w-64" bind:value={picked}>
    <option value="" disabled>Choose a reference…</option>
    {#each refs as r (r.reference_idx)}
      <option value={String(r.reference_idx)}>{r.name} {r.version}</option>
    {/each}
  </Select>
</label>
<Button variant="primary" disabled={!ref} onclick={() => ref && onView({ taxonomy: { name: ref.name, version: ref.version } })}>
  Add classified table
</Button>
<p class="w-full text-xs {error ? 'text-red-700' : 'text-gray-500'}">
  {error ||
    "Keeps the features the reference's taxonomy classifies, each with its lineage; read each time it's opened, nothing is stored."}
</p>
