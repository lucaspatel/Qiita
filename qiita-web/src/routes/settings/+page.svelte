<script lang="ts">
  import { onMount } from 'svelte';
  import { settings, saveSettings } from '$lib/settings.svelte';
  import { listModels } from '$lib/llm/client';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Checkbox from '$lib/ui/Checkbox.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import { people } from '$lib/people.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';

  // People this browser has a name for, by idx; plus a row to name a new one.
  const known = $derived(
    Object.entries(people.all)
      .map(([idx, p]) => ({ idx: Number(idx), ...p }))
      .sort((a, b) => a.idx - b.idx)
  );
  type Known = (typeof known)[number];
  const knownCols: Col<Known>[] = [
    { name: 'idx', label: 'User ID', align: 'right' },
    { name: 'known', label: 'Known as', value: (p) => [p.display_name, p.email].filter(Boolean).join(' · ') || null },
    { name: 'alias', label: 'Your label', cell: aliasCell },
    { name: 'forget', label: '', sortable: false, cell: forgetCell }
  ];
  let newIdx = $state('');
  let newAlias = $state('');
  function addPerson() {
    const idx = Number(newIdx);
    if (!Number.isInteger(idx) || idx <= 0 || !newAlias.trim()) return;
    people.setAlias(idx, newAlias);
    newIdx = '';
    newAlias = '';
  }

  // Models offered by the configured endpoint (OpenAI-compatible `GET /models`). The
  // model field is free-text with these as a datalist, so it works whether or not the
  // endpoint answers.
  let models = $state<string[]>([]);
  let modelsLoading = $state(false);
  let modelsError = $state('');

  async function loadModels() {
    modelsLoading = true;
    modelsError = '';
    try {
      models = await listModels(settings.llm);
    } catch (e) {
      models = [];
      modelsError = e instanceof Error ? e.message : String(e);
    } finally {
      modelsLoading = false;
    }
  }

  // Persist on edit, and re-fetch the model list when the endpoint changes.
  function onEndpointChange() {
    saveSettings();
    models = [];
    modelsError = '';
    if (settings.llm.baseUrl) loadModels();
  }

  onMount(() => {
    if (settings.llm.enabled && settings.llm.baseUrl) loadModels();
  });
</script>

{#snippet aliasCell(p: Known)}
  <TextInput size="xs" class="w-48" value={p.alias ?? ''} placeholder="Add a label" onchange={(e) => people.setAlias(p.idx, e.currentTarget.value)} />
{/snippet}
{#snippet forgetCell(p: Known)}
  <div class="text-right">
    <TextLink tone="muted" onclick={() => people.forget(p.idx)}>Forget</TextLink>
  </div>
{/snippet}

<PageHeading title="Settings" subtitle="Client-side preferences — stored in this browser only." />

<div class="space-y-6">
  <Card title="Display">
    <div class="divide-y divide-gray-100">
      <Checkbox bind:checked={settings.rememberRecents} onchange={saveSettings} label="Remember recent studies" description='List studies you visit or create under "Recent studies".' class="py-3" />
    </div>
  </Card>

  <Card title="People">
    <div class="flex flex-col gap-3">
      <Checkbox bind:checked={settings.namePrincipals} onchange={saveSettings} label="Show user names" description="Show a user ID (an owner, who created or granted something) as the name listed here." />

      {#if settings.namePrincipals}
    {#if known.length}
      <div class="-mx-4 border-y border-gray-200 sm:-mx-6">
        <Grid columns={knownCols} rows={known} search={false} count={false} columnMenu={false} />
      </div>
    {/if}
    <div class="flex items-center gap-2">
      <TextInput class="w-24" inputmode="numeric" placeholder="User ID" bind:value={newIdx} />
      <TextInput class="w-48" placeholder="Label" bind:value={newAlias} onkeydown={(e) => e.key === 'Enter' && addPerson()} />
      <Button variant="primary" disabled={!newIdx || !newAlias.trim()} onclick={addPerson}>Add</Button>
    </div>
      {/if}
    </div>
  </Card>

  <Card title="LLM">
    <div class="flex flex-col gap-3">
      <Checkbox bind:checked={settings.llm.enabled} onchange={saveSettings} label="Enable LLM assisted metadata curation" description="Adds AI checks to the metadata page. Sends column names and sampled values to your endpoint; never sample names or rows." />

      {#if settings.llm.enabled}
        <label class="flex flex-col gap-1">
          <span class="text-sm font-medium text-gray-900">Base URL</span>
          <TextInput
            type="url"
            placeholder="https://api.openai.com/v1"
            bind:value={settings.llm.baseUrl}
            onchange={onEndpointChange}
          />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-sm font-medium text-gray-900">API key</span>
          <TextInput
            type="password"
            autocomplete="off"
            placeholder="sk-…"
            bind:value={settings.llm.apiKey}
            onchange={onEndpointChange}
          />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-sm font-medium text-gray-900">Model</span>
          <div class="flex gap-2">
            <TextInput list="llm-models" placeholder="gpt-4o-mini" bind:value={settings.llm.model} onchange={saveSettings} class="flex-1" />
            <Button variant="outline" onclick={loadModels} disabled={modelsLoading || !settings.llm.baseUrl}>
              {modelsLoading ? 'Loading…' : 'Fetch models'}
            </Button>
          </div>
          <datalist id="llm-models">
            {#each models as m (m)}<option value={m}></option>{/each}
          </datalist>
          {#if modelsError}
            <span class="text-xs text-red-600">{modelsError}</span>
          {:else if models.length}
            <span class="text-xs text-gray-500">{models.length} models available — type or pick one.</span>
          {/if}
        </label>
      {/if}
    </div>
  </Card>
</div>
