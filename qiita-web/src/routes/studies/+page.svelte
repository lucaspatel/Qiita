<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { auth } from '$lib/auth.svelte';
  import { getRecents, addRecent, removeRecent, type RecentStudy } from '$lib/recents';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import { api, type StudyLookupKey } from '$lib/api';
  import { settings } from '$lib/settings.svelte';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import Modal from '$lib/ui/Modal.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import Select from '$lib/ui/Select.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import StudyList from '$lib/ui/StudyList.svelte';
  import StudyForm from '$lib/ui/StudyForm.svelte';
  import { draftProblem, draftToCreate, emptyDraft, type StudyDraft } from '$lib/studyDraft';
  import { isSystemAdmin } from '$lib/roles';

  let recents = $state<RecentStudy[]>([]);
  const recentCols: Col<RecentStudy>[] = [
    { name: 'idx', label: 'Study', cell: recentStudyCell },
    { name: 'accessible', label: 'Access', value: (r) => (r.accessible ? 'accessible' : 'restricted'), cell: recentAccessCell },
    { name: 'biosampleCount', label: 'Biosamples', align: 'right' },
    { name: 'lastOpened', label: 'Opened', cell: recentOpenedCell },
    { name: 'remove', label: '', sortable: false, cell: recentRemoveCell }
  ];
  // True when this server has no GET /study; the recents list stands in for it.
  let listUnsupported = $state(false);
  onMount(() => (recents = getRecents()));

  // --- open a study (by its public handle or an accession) ---
  let openMode = $state<StudyLookupKey>('export_entity_id');
  const OPEN_LABEL: Record<StudyLookupKey, string> = {
    export_entity_id: 'Qiita study ID',
    bioproject_accession: 'BioProject',
    ena_study_accession: 'ENA accession'
  };
  let openValue = $state('');
  let openBusy = $state(false);
  let openMsg = $state('');

  async function openStudy() {
    const v = openValue.trim();
    if (!v) return;
    openMsg = '';
    openBusy = true;
    const r = await api.lookupStudies(openMode, [v], 'export_entity_id');
    openBusy = false;
    if (!r.ok) {
      openMsg = errorText(r);
      return;
    }
    const qs = r.data.resolved[v];
    if (typeof qs === 'string') goto(`/studies/${qs}`);
    else openMsg = `No study with ${OPEN_LABEL[openMode]} “${v}”.`;
  }

  // --- create a study (modal) ---
  let createOpen = $state(false);
  let draft = $state<StudyDraft>(emptyDraft());
  let creating = $state(false);
  let createMsg = $state('');
  let systemAdmin = $state(false);
  $effect(() => {
    if (createOpen) api.whoami().then((r) => (systemAdmin = r.ok && isSystemAdmin(r.data.system_role)));
  });
  const problem = $derived(draftProblem(draft));

  async function createStudy() {
    if (problem) return;
    creating = true;
    createMsg = '';
    let pi: number | null = null;
    if (draft.pi_email.trim()) {
      const p = await api.lookupPrincipalByEmail(draft.pi_email.trim());
      if (!p.ok) {
        creating = false;
        createMsg = p.status === 404 ? 'No one with that email has signed in yet.' : `PI: ${errorText(p)}`;
        return;
      }
      pi = p.data.principal_idx;
    }
    const r = await api.createStudy(draftToCreate(draft, pi));
    creating = false;
    if (!r.ok) {
      createMsg = errorText(r);
      return;
    }
    if (settings.rememberRecents)
      addRecent({ idx: r.data.study_idx, accessible: true, biosampleCount: 0, lastOpened: Date.now() });
    createOpen = false;
    goto(`/studies/${r.data.export_entity_id}`);
  }

  function drop(idx: number) {
    removeRecent(idx);
    recents = getRecents();
  }
</script>

{#snippet recentStudyCell(r: RecentStudy)}<TextLink href="/studies/{r.idx}">Study {r.idx}</TextLink>{/snippet}
{#snippet recentAccessCell(r: RecentStudy)}
  {#if r.accessible}
    <Badge tone="green">accessible</Badge>
  {:else}
    <Badge tone="amber">restricted</Badge>
  {/if}
{/snippet}
{#snippet recentOpenedCell(r: RecentStudy)}<span class="text-gray-500">{new Date(r.lastOpened).toLocaleString()}</span>{/snippet}
{#snippet recentRemoveCell(r: RecentStudy)}<TextLink tone="muted" class="text-xs font-normal" onclick={() => drop(r.idx)}>remove</TextLink>{/snippet}

<PageHeading title="Studies" subtitle="Your studies, and ones shared with you. Open any other by id or accession.">
  {#snippet actions()}
    {#if auth.isSet}
      <Button
        variant="primary"
        onclick={() => {
          draft = emptyDraft();
          createMsg = '';
          createOpen = true;
        }}>Create study</Button>
    {/if}
  {/snippet}
</PageHeading>

{#if !auth.isSet}
  <LoginPrompt what="create or open a study" />
{:else}
  <div class="mb-6">
    <Card title="Open a study">
      <!-- One row at every width: what to open by, the value, and Open. -->
      <div class="flex items-center gap-2">
        <Select bind:value={openMode} aria-label="Open by" class="w-32 shrink-0 sm:w-48">
          {#each Object.entries(OPEN_LABEL) as [value, text] (value)}
            <option {value}>{text}</option>
          {/each}
        </Select>
        <TextInput
          bind:value={openValue}
          aria-label={OPEN_LABEL[openMode]}
          placeholder={openMode === 'export_entity_id' ? 'QS…' : openMode === 'bioproject_accession' ? 'PRJNA…' : 'PRJEB…'}
          onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && openStudy()}
          class="min-w-0 flex-1 sm:max-w-xs"
        />
        <Button variant="outline" onclick={openStudy} disabled={!openValue.trim() || openBusy}>{openBusy ? 'Opening…' : 'Open'}</Button>
      </div>
      {#if openMsg}<p class="mt-2 text-sm text-amber-700">{openMsg}</p>{/if}
    </Card>
  </div>

  <StudyList bind:unsupported={listUnsupported} />

  {#if listUnsupported}
  <Card title="Recent studies" bodyClass="">
    {#if recents.length}
      <Grid columns={recentCols} rows={recents} search={false} count={false} columnMenu={false} />
    {:else}
      <PanelMessage>No studies yet — create one or open one above.</PanelMessage>
    {/if}
  </Card>
  {/if}
{/if}

<Modal bind:open={createOpen} title="Create a study">
  <div class="space-y-3">
    <StudyForm bind:draft {systemAdmin} />
    {#if createMsg}<p class="text-sm text-amber-700">{createMsg}</p>{/if}
  </div>
  {#snippet footer()}
    {#if problem && draft.title}<span class="self-center text-xs text-gray-500">Needs {problem}</span>{/if}
    <Button onclick={() => (createOpen = false)}>Cancel</Button>
    <Button variant="primary" onclick={createStudy} disabled={!!problem || creating}>{creating ? 'Creating…' : 'Create & open'}</Button>
  {/snippet}
</Modal>
