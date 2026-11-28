<script lang="ts">
  import { api, type EnaImportBatch } from '$lib/api';
  import {
    parseAccessionText,
    STUDY_PREFIXES,
    BATCH_STATE_TONE,
    RUN_STATUS_TONE,
    isTerminal,
    groupRuns,
    groupWarnings,
    statusCounts
  } from '$lib/ena';
  import Modal from './Modal.svelte';
  import Badge from './Badge.svelte';
  import Button from './Button.svelte';
  import TextLink from './TextLink.svelte';
  import Textarea from './Textarea.svelte';
  import Spinner from './Spinner.svelte';
  import { errorText } from './PanelMessage.svelte';
  import DropZone from './DropZone.svelte';
  import Grid, { type Col } from './grid/Grid.svelte';

  // `initial` seeds the compose box (e.g. a paper's accessions from the papers feed).
  let { open = $bindable(false), initial = '' }: { open?: boolean; initial?: string } = $props();

  let mode = $state<'compose' | 'status'>('compose');
  let text = $state('');
  let fileName = $state('');
  let submitting = $state(false);
  let loading = $state(false);
  let errMsg = $state('');
  let batch = $state<EnaImportBatch | null>(null);
  let lastRefreshed = $state('');

  const parsed = $derived(parseAccessionText(text));
  const canSubmit = $derived(
    parsed.accessions.length > 0 && parsed.errors.length === 0 && !submitting
  );
  const allTerminal = $derived(!!batch && batch.items.every((i) => isTerminal(i.state)));

  // A failure reason longer than this is clamped to two lines behind "show all".
  const LONG_REASON = 160;
  // Run accessions listed per group before "+N more".
  const ACCESSIONS_SHOWN = 6;
  // Keys of the reasons and accession lists the viewer has expanded.
  let expanded = $state<Record<string, boolean>>({});
  const toggle = (key: string) => (expanded[key] = !expanded[key]);
  const label = (status: string) => status.replace(/_/g, ' ');
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function reset() {
    mode = 'compose';
    text = '';
    fileName = '';
    batch = null;
    errMsg = '';
    expanded = {};
  }

  // Reset to a fresh compose each time the modal opens.
  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      reset();
      text = initial; // seed from the caller (papers feed), empty otherwise
    }
    wasOpen = open;
  });

  async function onFile(f: File) {
    fileName = f.name;
    text = await f.text();
  }

  function stamp() {
    lastRefreshed = new Date().toLocaleTimeString();
  }

  async function submit() {
    submitting = true;
    errMsg = '';
    const r = await api.submitEnaImport(parsed.accessions);
    submitting = false;
    if (!r.ok) {
      errMsg = errorText(r);
      return;
    }
    batch = r.data;
    mode = 'status';
    stamp();
  }

  async function loadStatus() {
    if (!batch) return;
    loading = true;
    errMsg = '';
    const r = await api.enaImportStatus(batch.ena_import_batch_idx);
    loading = false;
    if (!r.ok) {
      errMsg = errorText(r);
      batch = null;
      return;
    }
    batch = r.data;
    stamp();
  }


  type Item = EnaImportBatch['items'][number];
  const itemCols: Col<Item>[] = [
    { name: 'ena_study_accession', label: 'Accession', mono: true },
    { name: 'state', label: 'State', cell: stateCell, wrap: true },
    { name: 'study_idx', label: 'Study', cell: studyCell },
    { name: 'downloads', label: 'Downloads', value: (it) => (it.download_work_ticket_idxs ?? []).join(', '), cell: downloadsCell },
    { name: 'runs', label: 'Runs', value: (it) => (it.ena_runs ?? []).length, cell: runsCell, wrap: true, sortable: false }
  ];
</script>

{#snippet stateCell(it: Item)}
  <Badge tone={BATCH_STATE_TONE[it.state] ?? 'gray'} class="capitalize">{it.state}</Badge>
  {#if it.failure_reason}
    {@const key = `reason:${it.ena_study_accession}`}
    <p
      class="mt-1 max-w-xs text-xs break-words text-red-700 {expanded[key]
        ? 'max-h-60 overflow-y-auto'
        : 'line-clamp-2'}"
    >
      {it.failure_reason}
    </p>
    {#if it.failure_reason.length > LONG_REASON}
      <TextLink class="text-xs" onclick={() => toggle(key)}>{expanded[key] ? 'show less' : 'show all'}</TextLink>
    {/if}
  {:else if it.state === 'failed'}
    <p class="mt-1 max-w-xs text-xs text-red-700">No reason recorded.</p>
  {/if}
{/snippet}
{#snippet studyCell(it: Item)}
  {#if it.study_idx != null}
    <a href="/studies/{it.study_idx}" class="text-teal-700 hover:underline"
      >#{it.study_idx}</a
    >
  {:else}<span class="text-gray-400">—</span>{/if}
{/snippet}
{#snippet downloadsCell(it: Item)}
  {@const tickets = it.download_work_ticket_idxs ?? []}
  {#if tickets.length}
    {#each tickets as wt, i (wt)}{#if i}<span class="text-gray-400">,</span>{/if} <a
        href="/tickets/{wt}"
        class="text-teal-700 hover:underline">#{wt}</a
      >{/each}
  {:else}<span class="text-gray-400">—</span>{/if}
{/snippet}
{#snippet runsCell(it: Item)}
  {@const runs = it.ena_runs ?? []}
  {#if runs.length}
    {@const warnings = groupWarnings(runs)}
    {@const warned = runs.filter((r) => r.metadata_warnings?.length).length}
    <details>
      <summary class="cursor-pointer text-xs text-gray-600">
        {plural(runs.length, 'run')}
        {#each statusCounts(runs) as [status, n] (status)}
          <Badge tone={RUN_STATUS_TONE[status] ?? 'gray'} class="ml-1">{n} {label(status)}</Badge>
        {/each}
        {#if warned}
          <Badge tone="amber" class="ml-1">{warned} with warnings</Badge>
        {/if}
      </summary>
      <ul class="mt-2 space-y-2">
        {#each groupRuns(runs) as group (group.status + (group.reason ?? ''))}
          {@const key = `runs:${it.ena_study_accession}:${group.status}:${group.reason ?? ''}`}
          {@const shown = expanded[key]
            ? group.accessions
            : group.accessions.slice(0, ACCESSIONS_SHOWN)}
          <li class="text-xs">
            <Badge tone={RUN_STATUS_TONE[group.status] ?? 'gray'}>{label(group.status)}</Badge>
            <span class="ml-1 text-gray-600">{plural(group.accessions.length, 'run')}</span>
            {#if group.reason}
              <p class="mt-0.5 break-words text-gray-700">{group.reason}</p>
            {/if}
            <p
              class="mt-0.5 font-mono break-words text-gray-500 {expanded[key]
                ? 'max-h-40 overflow-y-auto'
                : ''}"
            >
              {shown.join(', ')}{#if group.accessions.length > ACCESSIONS_SHOWN}
                <TextLink class="ml-1 font-sans" onclick={() => toggle(key)}
                  >{expanded[key]
                    ? 'show fewer'
                    : `+${group.accessions.length - ACCESSIONS_SHOWN} more`}</TextLink
                >
              {/if}
            </p>
          </li>
        {/each}
      </ul>
      {#if warnings.length}
        <p class="mt-3 text-xs font-medium text-amber-800">Metadata warnings</p>
        <ul class="mt-1 space-y-1.5">
          {#each warnings as warning (warning.message)}
            <li class="text-xs">
              <p class="break-words text-gray-700">{warning.message}</p>
              {#if warning.samples.length}
                <p class="text-gray-500">
                  {plural(warning.samples.length, 'sample')}: <span class="font-mono"
                    >{warning.samples.slice(0, ACCESSIONS_SHOWN).join(', ')}{warning
                      .samples.length > ACCESSIONS_SHOWN
                      ? ', …'
                      : ''}</span
                  >
                </p>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </details>
  {:else}<span class="text-gray-400">—</span>{/if}
{/snippet}

<Modal bind:open title="Import from ENA (INSDC)">
  {#if mode === 'compose'}
    <div class="space-y-3">
      <p class="text-sm text-gray-600">
        Pull a public INSDC/ENA study into Qiita by accession — reads plus harmonized
        metadata. One <strong>study</strong> accession per line ({STUDY_PREFIXES.join(', ')}…);
        run and sample accessions are refused. Admin-only (wet-lab or system).
      </p>

      <label class="block text-sm">
        <span class="mb-1 block text-gray-500">Study accessions</span>
        <Textarea
          bind:value={text}
          rows={6}
          mono
          placeholder="PRJEB11419&#10;PRJNA000000&#10;# comments and blank lines are ignored"
        />
      </label>

      <div class="text-sm">
        <span class="mb-1 block text-gray-500">…or upload a list (.txt, one per line)</span>
        <DropZone accept=".txt" {fileName} onfile={onFile} />
      </div>

      {#if text.trim()}
        <div class="rounded-md bg-gray-50 p-3 text-sm">
          <p class="text-gray-700">
            <span class="font-semibold">{parsed.accessions.length}</span> valid accession{parsed
              .accessions.length === 1
              ? ''
              : 's'}
            {#if parsed.errors.length}
              · <span class="font-semibold text-red-700">{parsed.errors.length} rejected</span>
            {/if}
          </p>
          {#if parsed.errors.length}
            <ul class="mt-1 list-inside list-disc text-red-700">
              {#each parsed.errors as e (e)}<li>{e}</li>{/each}
            </ul>
            <p class="mt-1 text-xs text-gray-500">
              A single malformed accession rejects the whole batch at submit — fix these first.
            </p>
          {/if}
        </div>
      {/if}

      {#if errMsg}<p class="text-sm text-red-700">{errMsg}</p>{/if}
    </div>
  {:else}
    <!-- status: a table you Refresh, same shape as the Jobs view -->
    <div class="space-y-3">
      <div class="flex items-center justify-between">
        <div class="text-sm text-gray-700">
          {#if batch}
            <span class="font-semibold">Batch #{batch.ena_import_batch_idx}</span>
            {#if allTerminal}
              <span class="ml-2 text-green-700">· all items terminal</span>
            {:else}
              <span class="ml-2 text-blue-700">· working…</span>
            {/if}
          {/if}
          {#if lastRefreshed}<span class="ml-2 text-xs text-gray-400"
              >refreshed {lastRefreshed}</span
            >{/if}
        </div>
        <Button variant="outline" onclick={loadStatus} disabled={loading || !batch}
          >{loading ? 'Refreshing…' : 'Refresh'}</Button
        >
      </div>

      {#if errMsg}<p class="text-sm text-red-700">{errMsg}</p>{/if}

      {#if batch}
        <div class="-mx-4 border-y border-gray-200">
          <Grid columns={itemCols} rows={batch.items} search={false} count={false} columnMenu={false} rowClass={() => 'align-top'} />
        </div>
        {#if !allTerminal}
          <p class="text-xs text-gray-500">
            Items advance in the background. Press Refresh to see the latest — spawned download
            jobs also appear under <TextLink href="/tickets">Jobs</TextLink>.
          </p>
        {/if}
      {:else if loading}
        <Spinner label="Loading…" />
      {/if}
    </div>
  {/if}
  {#snippet footer()}
    {#if mode === 'compose'}
      <Button onclick={() => (open = false)}>Cancel</Button>
      <Button variant="primary" onclick={submit} disabled={!canSubmit}
        >{submitting
          ? 'Submitting…'
          : parsed.accessions.length
            ? `Import ${parsed.accessions.length}`
            : 'Import'}</Button
      >
    {:else}
      <Button onclick={reset}>New import</Button>
      <Button variant="primary" onclick={() => (open = false)}>Close</Button>
    {/if}
  {/snippet}
</Modal>
