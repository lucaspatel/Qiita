<script lang="ts">
  // One biosample, by its public handle: its identifiers, the studies it is in, and
  // adding it to another. Which studies it may join is the server's call (admin on the
  // study and owner of the sample, or the wet lab); the picker offers the likely ones.
  import { page } from '$app/state';
  import { auth } from '$lib/auth.svelte';
  import { api, type ApiResult, type Schemas, type StudySummary } from '$lib/api';
  import { isAdminRole } from '$lib/roles';
  import { resolveSample, sampleInStudyHref, sampleStudies, type SampleStudy } from '$lib/sample';
  import { studyIndex } from '$lib/search';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import Modal from '$lib/ui/Modal.svelte';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';

  const handle = $derived(page.params.sample ?? '');
  let idx = $state(0);
  let sample = $state<ApiResult<Schemas['BiosampleResponse']> | null>(null);
  let studies = $state<ApiResult<SampleStudy[]> | null>(null);
  let loadedFor = '';

  $effect(() => {
    const h = handle;
    if (!auth.isSet || loadedFor === h) return;
    loadedFor = h;
    idx = 0;
    sample = studies = null;
    resolveSample(h).then(async (r) => {
      if (loadedFor !== h) return;
      if (!r.ok) return (sample = r);
      idx = r.data;
      const [b, s] = await Promise.all([api.biosample(r.data), sampleStudies(r.data)]);
      if (loadedFor !== h) return;
      sample = b;
      studies = s;
    });
  });

  const IDS: [keyof Schemas['BiosampleResponse'], string][] = [
    ['biosample_accession', 'BioSample'],
    ['ena_sample_accession', 'ENA sample'],
    ['matrix_tube_id', 'Matrix tube']
  ];

  // --- add to a study ---
  let addOpen = $state(false);
  let choices = $state<StudySummary[] | null>(null);
  let target = $state<number | null>(null);
  let adding = $state(false);
  let added = $state<{ ok: boolean; text: string } | null>(null);

  async function openAdd() {
    addOpen = true;
    added = null;
    if (choices) return;
    const [me, all] = await Promise.all([api.whoami(), studyIndex()]);
    // The wet lab may link into any study; anyone else, into one they administer.
    const wetLab = me.ok && isAdminRole(me.data.system_role);
    choices = all.filter((s) => 'study_idx' in s && (wetLab || s.caller_tier === 'admin'));
  }

  async function add() {
    const study = choices?.find((s) => 'study_idx' in s && s.study_idx === target);
    if (!study || !('study_idx' in study)) return;
    adding = true;
    const r = await api.linkBiosample(study.study_idx, idx);
    adding = false;
    if (!r.ok) return (added = { ok: false, text: errorText(r) });
    added = { ok: true, text: r.status === 201 ? `Added to ${study.export_entity_id}.` : `Already in ${study.export_entity_id}.` };
    if (r.status === 201) studies = await sampleStudies(idx);
  }
</script>

{#if !auth.isSet}
  <LoginPrompt what="view a sample" />
{:else if sample && !sample.ok}
  <PageHeading title={handle} />
  <Card><PanelMessage error={sample} /></Card>
{:else}
  <PageHeading title={handle}>
    {#snippet actions()}
      {#if sample?.ok}<Button variant="primary" onclick={openAdd}>Add to study</Button>{/if}
    {/snippet}
  </PageHeading>

  {#if !sample}
    <Spinner label="Loading…" />
  {:else}
    <div class="space-y-6">
      <Card title="Identifiers">
        {@const ids = IDS.filter(([k]) => sample?.ok && sample.data[k])}
        {#if ids.length}
          <DescList>
            {#each ids as [k, label] (k)}<DescItem {label} mono>{sample.ok ? sample.data[k] : ''}</DescItem>{/each}
          </DescList>
        {:else}
          <p class="text-sm text-gray-500">No accession or tube id.</p>
        {/if}
      </Card>

      <Card title="Studies" bodyClass="">
        {#if !studies}
          <Spinner label="Loading…" />
        {:else if !studies.ok}
          <PanelMessage error={studies} />
        {:else if !studies.data.length}
          <PanelMessage>In no study.</PanelMessage>
        {:else}
          <ul class="divide-y divide-gray-100 text-sm">
            {#each studies.data as s (s.handle)}
              <li class="flex flex-wrap items-baseline gap-x-3 px-4 py-2.5 sm:px-6">
                <TextLink href={sampleInStudyHref(s.handle, handle)} class="inline-flex min-h-6 items-center font-mono">{s.handle}</TextLink>
                <span class="min-w-0 text-gray-700 [overflow-wrap:anywhere]">{s.title}</span>
              </li>
            {/each}
          </ul>
        {/if}
      </Card>
    </div>
  {/if}
{/if}

<Modal bind:open={addOpen} size="sm" title="Add {handle} to a study">
  {#if !choices}
    <Spinner label="Loading studies…" />
  {:else if !choices.length}
    <p class="text-sm text-gray-500">No study you can add to.</p>
  {:else}
    <form
      class="flex flex-col gap-3 sm:flex-row sm:items-center"
      onsubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <Select bind:value={target} aria-label="Study" class="min-w-0 flex-1 [&_select]:w-full">
        <option value={null}>Choose a study…</option>
        {#each choices as s (s.export_entity_id)}
          {#if 'study_idx' in s}<option value={s.study_idx}>{s.export_entity_id} · {s.title}</option>{/if}
        {/each}
      </Select>
      <Button type="submit" variant="primary" disabled={target == null} loading={adding}>Add</Button>
    </form>
    {#if added}<Alert class="mt-3" tone={added.ok ? 'success' : 'error'}>{added.text}</Alert>{/if}
  {/if}
</Modal>
