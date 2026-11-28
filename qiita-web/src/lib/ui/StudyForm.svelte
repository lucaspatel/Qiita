<script lang="ts">
  // The fields a study is created with. `systemAdmin` unlocks the two the server
  // reserves for system_admin: creating at an explicit legacy id, and naming the
  // PI (an email resolves to a person only through an admin lookup).
  import type { StudyDraft } from '$lib/studyDraft';
  import { LEGACY_RANGE_END } from '$lib/registerRun';
  import Select from './Select.svelte';
  import TextInput from './TextInput.svelte';
  import Textarea from './Textarea.svelte';
  import Checkbox from './Checkbox.svelte';

  let { draft = $bindable(), systemAdmin = false }: { draft: StudyDraft; systemAdmin?: boolean } = $props();

  const label = 'mb-1 block text-gray-500';
  const adminOnly = 'System admins only';
</script>

<div class="grid gap-3 text-sm sm:grid-cols-2">
  <label class="block sm:col-span-2">
    <span class={label}>Title</span>
    <TextInput bind:value={draft.title} placeholder="Study title" />
  </label>
  <label class="block">
    <span class={label}>Alias</span>
    <TextInput bind:value={draft.alias} placeholder="Short name" />
  </label>
  <label class="block">
    <span class={label}>Visibility</span>
    <Select class="w-full" bind:value={draft.default_tier}>
      <option value="member">Private: you and those it is shared with</option>
      <option value="public">Public</option>
    </Select>
  </label>
  <label class="block sm:col-span-2">
    <span class={label}>Description</span>
    <Textarea rows={2} bind:value={draft.description} />
  </label>
  <label class="block sm:col-span-2">
    <span class={label}>Abstract</span>
    <Textarea rows={3} bind:value={draft.abstract} />
  </label>
  <label class="block">
    <span class={label}>BioProject accession</span>
    <TextInput bind:value={draft.bioproject_accession} placeholder="PRJNA… / PRJEB…" />
  </label>
  <label class="block">
    <span class={label}>ENA study accession</span>
    <TextInput bind:value={draft.ena_study_accession} placeholder="ERP…" />
  </label>
  <label class="block" title={systemAdmin ? '' : adminOnly}>
    <span class={label}>Principal investigator</span>
    <TextInput type="email" bind:value={draft.pi_email} placeholder="Their email" disabled={!systemAdmin} />
  </label>
  <div class="block">
    <label class="block">
      <span class={label}>Qiita ID</span>
      <TextInput inputmode="numeric" bind:value={draft.legacy_id} placeholder="e.g. 16541" />
    </label>
    <div class="mt-1" title={systemAdmin ? `Only an id below ${LEGACY_RANGE_END}` : adminOnly}>
      <Checkbox
        size="xs"
        class={systemAdmin ? '' : 'cursor-not-allowed opacity-50'}
        label="Also use it as the study’s internal id"
        bind:checked={draft.at_legacy_id}
        disabled={!systemAdmin}
      />
    </div>
  </div>
</div>
