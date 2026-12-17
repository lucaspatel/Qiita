<script lang="ts">
  // The study's sample metadata as a MetadataSheet: which handle names each row, whether
  // the study's own (local) fields show, and the samples' map. For a caller who may write
  // the study, cells are editable and Save writes every change back.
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
  import Button from '$lib/ui/Button.svelte';
  import Toggle from '$lib/ui/Toggle.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import { errorText } from '$lib/ui/PanelMessage.svelte';
  import { studyMetadata } from '$lib/studyMetadata.svelte';
  import MetadataSheet from './MetadataSheet.svelte';
  import { patchesOf, save } from './save';
  import type { Changes } from './validate';

  let {
    studyIdx,
    samples,
    columns,
    canEdit = false,
    loading = false,
    focus = null
  }: {
    studyIdx: number;
    samples: Biosample[];
    columns: Column[];
    /** The caller may write the study's metadata (member+, or wet_lab_admin+). */
    canEdit?: boolean;
    loading?: boolean;
    /** The handle of a sample to scroll to and highlight. */
    focus?: string | null;
  } = $props();

  // The pinned first column: which identity handle names each row, picked from its
  // header's right-click menu. Only handles the data carries are offered; reset if the
  // current choice stops resolving.
  const identities = $derived(availableIdentities(samples));
  let identity = $state<IdentitySource>('biosample_accession');
  $effect(() => {
    if (identities.length && !identities.includes(identity)) identity = identities[0];
  });

  let showLocal = $state(true);
  const sheet = $derived(biosampleSheet(samples, columns));
  let changes = $state<Changes>(new Map());

  // --- saving ---
  let saving = $state(false);
  // What the last save couldn't write, by sample; those changes stay.
  let notSaved = $state<string[]>([]);
  let saveErr = $state('');
  async function saveChanges() {
    const { patches, refused } = patchesOf(samples, changes);
    saving = true;
    saveErr = '';
    const r = await save(studyIdx, columns, changes, patches);
    if (!r.ok) {
      saving = false;
      saveErr = errorText(r);
      notSaved = [];
      return;
    }
    const written = new Set(r.data.saved.flatMap((p) => p.keys));
    notSaved = [...refused.map((x) => `${x.label} · ${x.reason}`), ...r.data.failed.map((f) => `${f.patch.label} · ${f.detail}`)];
    await studyMetadata.refresh(studyIdx, r.data.saved.map((p) => p.biosample_idx));
    changes = new Map([...changes].filter(([k]) => !written.has(k)));
    saving = false;
  }
  // Leaving the page with changes unsaved asks first.
  $effect(() => {
    if (!changes.size) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  let mapOpen = $state(false);
  const points = $derived<GeoPoint[]>(samples.flatMap((s) => geoPoint(s) ?? []));
</script>

<MetadataSheet
  {columns}
  names={sheet.names}
  rows={sheet.rows}
  idColumn={{
    label: IDENTITY_LABEL[identity],
    values: samples.map((s) => sampleIdentity(s, identity)),
    menu: {
      title: 'Name samples by',
      items: identities.map((src) => ({ label: IDENTITY_LABEL[src], checked: src === identity, onselect: () => (identity = src) }))
    }
  }}
  bind:changes
  autoValidate={false}
  editable={canEdit}
  shown={(c) => showLocal || c.scope === 'global'}
  onreveal={() => (showLocal = true)}
  {loading}
  focusRow={focus ? samples.findIndex((s) => s.export_entity_id === focus) : -1}
>
  {#snippet lead()}
    <Toggle bind:checked={showLocal} label="Show local metadata" class="select-none" />
    <Button variant="outline" onclick={() => (mapOpen = true)} disabled={!points.length}>Map</Button>
  {/snippet}
  {#snippet actions()}
    {#if canEdit}
      <Button variant="primary" onclick={saveChanges} disabled={!changes.size || saving}
        >{saving ? 'Saving…' : `Save${changes.size ? ` ${changes.size}` : ''}`}</Button
      >
    {/if}
  {/snippet}
  {#snippet notice()}
    {#if saveErr}
      <Alert tone="error" variant="banner">{saveErr} <span class="text-xs text-red-600/80">Nothing was saved.</span></Alert>
    {:else if notSaved.length}
      <Alert tone="error" variant="banner">
        {notSaved.length} not saved; still changed:
        <ul class="mt-1 list-disc pl-5 text-xs">
          {#each notSaved.slice(0, 5) as line, i (i)}<li>{line}</li>{/each}
        </ul>
        {#if notSaved.length > 5}<span class="text-xs">and {notSaved.length - 5} more</span>{/if}
      </Alert>
    {/if}
  {/snippet}
</MetadataSheet>

<Modal bind:open={mapOpen} title="Geographic distribution — {points.length} samples">
  <GeoMap {points} />
</Modal>
