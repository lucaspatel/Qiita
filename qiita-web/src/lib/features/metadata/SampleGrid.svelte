<script lang="ts">
  // The study's sample metadata as a MetadataSheet: which handle names each row, whether
  // the study's own (local) fields show, and the samples' map. Fixes apply in the browser
  // only; nothing is written back yet.
  import type { Biosample } from '$lib/api';
  import {
    biosampleSheet,
    geoPoint,
    sampleIdentity,
    availableIdentities,
    IDENTITY_LABEL,
    type Column,
    type GeoPoint,
    type IdentitySource
  } from '$lib/features/metadata/samples';
  import GeoMap from '$lib/ui/GeoMap.svelte';
  import Modal from '$lib/ui/Modal.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Toggle from '$lib/ui/Toggle.svelte';
  import MetadataSheet from './MetadataSheet.svelte';
  import type { Changes } from './validate';

  let {
    samples,
    columns,
    loading = false
  }: {
    samples: Biosample[];
    columns: Column[];
    loading?: boolean;
  } = $props();

  // The pinned first column: which identity handle names each row. Only handles the
  // data carries are offered; reset if the current choice stops resolving.
  const identities = $derived(availableIdentities(samples));
  let identity = $state<IdentitySource>('biosample_accession');
  $effect(() => {
    if (identities.length && !identities.includes(identity)) identity = identities[0];
  });

  let showLocal = $state(true);
  const sheet = $derived(biosampleSheet(samples, columns));
  let changes = $state<Changes>(new Map());

  let mapOpen = $state(false);
  const points = $derived<GeoPoint[]>(samples.flatMap((s) => geoPoint(s) ?? []));
</script>

<MetadataSheet
  {columns}
  names={sheet.names}
  rows={sheet.rows}
  idColumn={{ label: IDENTITY_LABEL[identity], values: samples.map((s) => sampleIdentity(s, identity)) }}
  bind:changes
  shown={(c) => showLocal || c.scope === 'global'}
  onreveal={() => (showLocal = true)}
  {loading}
>
  {#snippet lead()}
    <label class="inline-flex items-center gap-1.5 text-sm text-gray-700">
      <span class="text-gray-500">ID</span>
      <Select bind:value={identity} class="w-40">
        {#each identities as src (src)}<option value={src}>{IDENTITY_LABEL[src]}</option>{/each}
      </Select>
    </label>
    <Toggle bind:checked={showLocal} label="Show local metadata" class="select-none" />
    <Button variant="outline" onclick={() => (mapOpen = true)} disabled={!points.length}>Map</Button>
  {/snippet}
</MetadataSheet>

<Modal bind:open={mapOpen} title="Geographic distribution — {points.length} samples">
  <GeoMap {points} />
</Modal>
