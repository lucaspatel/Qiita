<script lang="ts">
  import { page } from '$app/state';
  import { auth } from '$lib/auth.svelte';
  import { api, type ApiResult, type StudyAccessRow, type StudySequencedPool } from '$lib/api';
  import { addRecent } from '$lib/recents';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge, { type BadgeTone } from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import Modal from '$lib/ui/Modal.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import SampleUploader from '$lib/features/metadata/SampleUploader.svelte';
  import SampleGrid from '$lib/features/metadata/SampleGrid.svelte';
  import LinkSamples from '$lib/features/metadata/LinkSamples.svelte';
  import StudyLineage from '$lib/ui/StudyLineage.svelte';
  import StudyExport from '$lib/features/study-export/StudyExport.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import FieldRow from '$lib/ui/FieldRow.svelte';
  import PrincipalName from '$lib/ui/PrincipalName.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import { metadataColumns } from '$lib/features/metadata/samples';
  import { studyMetadata } from '$lib/studyMetadata.svelte';
  import { settings } from '$lib/settings.svelte';
  import { fmtDate } from '$lib/utils';
  import { insdcAccessionUrl } from '$lib/ena';
  import { resolveStudy } from '$lib/studyRef';


  // --- study record, split across tabs ---
  // `?sample=QB…` opens the Samples tab with that sample's row in view.
  const focusSample = $derived(page.url.searchParams.get('sample'));
  let tab = $state(page.url.searchParams.get('sample') ? 'samples' : 'overview');
  $effect(() => {
    if (focusSample) tab = 'samples';
  });
  // Overview shows the prose fields full-width; everything else (except the title,
  // which is the page heading) falls to Details, so a new field is never dropped.
  const OVERVIEW_KEYS = ['description', 'abstract'];
  // `view` names which view of the record the caller's tier earned; not a field.
  const DETAILS_EXCLUDE = new Set(['title', 'view', ...OVERVIEW_KEYS]);
  const ACCESSION_KEYS = new Set(['ena_study_accession', 'bioproject_accession']);
  const TIER_TONE: Record<string, BadgeTone> = { admin: 'purple', member: 'teal', viewer: 'gray', public: 'gray' };
  const accessionLink = (k: string, v: unknown) => (ACCESSION_KEYS.has(k) ? insdcAccessionUrl(String(v)) : null);
  // A study can sit in dozens of pools; the list shows the first few until asked.
  const POOLS_SHOWN = 5;
  let allPools = $state(false);

  // The URL names the study by its handle (or, for older links, its idx).
  let studyIdx = $state(0);
  let resolveErr = $state('');
  $effect(() => {
    const param = page.params.study ?? '';
    if (!auth.isSet) return;
    resolveErr = '';
    resolveStudy(param).then((r) => {
      if (page.params.study !== param) return;
      if (r.ok) studyIdx = r.data;
      else {
        studyIdx = 0;
        record = null;
        loadedFor = -1;
        resolveErr = errorText(r);
      }
    });
  });
  let record = $state<ApiResult<Record<string, unknown>> | null>(null);
  let access = $state<ApiResult<StudyAccessRow[]> | null>(null);
  const accessCols: Col<StudyAccessRow>[] = [
    { name: 'principal_idx', label: 'Principal', cell: principalCell },
    { name: 'access_tier', label: 'Tier', cell: tierCell },
    { name: 'granted_at', label: 'Granted', cell: grantedCell },
    { name: 'granted_by_idx', label: 'Granted by', cell: grantedByCell }
  ];
  let pools = $state<StudySequencedPool[]>([]);
  // The study's biosamples live in the shared store, loaded once per study.
  const samples = $derived(studyMetadata.studyIdx === studyIdx ? studyMetadata.samples : []);
  const total = $derived(studyMetadata.studyIdx === studyIdx ? studyMetadata.total : 0);
  const sampleErr = $derived(studyMetadata.studyIdx === studyIdx ? studyMetadata.error : '');
  const samplesLoading = $derived(studyMetadata.studyIdx !== studyIdx || studyMetadata.loading);
  let addOpen = $state(false);
  let linkOpen = $state(false);
  let sheetLoaded = $state(false);
  let loadSeq = 0;
  let loadedFor = -1;

  // Built once the samples are in, not on every streamed batch.
  const columns = $derived(samplesLoading ? [] : metadataColumns(samples));
  // The grid mounts a frame after its tab is selected, so the tab moves first and
  // a spinner covers the render.
  let gridReady = $state(false);
  $effect(() => {
    if (tab !== 'samples' || samplesLoading) {
      gridReady = false;
      return;
    }
    const id = requestAnimationFrame(() => requestAnimationFrame(() => (gridReady = true)));
    return () => cancelAnimationFrame(id);
  });
  const rec = $derived(record?.ok ? record.data : null);
  const studyTitle = $derived(
    rec && typeof rec.title === 'string' && rec.title ? rec.title : `Study ${page.params.study ?? ''}`
  );
  const overviewFields = $derived(OVERVIEW_KEYS.filter((k) => rec && k in rec));
  const hasOverview = $derived(!!rec && OVERVIEW_KEYS.some((k) => rec[k] != null && rec[k] !== ''));
  const detailFields = $derived(rec ? Object.keys(rec).filter((k) => !DETAILS_EXCLUDE.has(k)) : []);
  const poolsSummary = $derived.by(() => {
    if (!pools.length) return null;
    const platforms = [...new Set(pools.map((p) => p.instrument_model).filter(Boolean))].join(', ');
    const n = pools.reduce((a, p) => a + p.sample_count, 0);
    return `${pools.length} · ${platforms || 'unknown platform'} · ${n} samples`;
  });
  const TABS = $derived([
    { id: 'overview', label: 'Overview' },
    { id: 'samples', label: total ? `Samples (${total})` : 'Samples' },
    { id: 'details', label: 'Details' },
    { id: 'access', label: 'Access' }
  ]);

  // Auto-load when the route idx (or auth) changes.
  $effect(() => {
    const i = studyIdx;
    if (auth.isSet && i && loadedFor !== i) {
      loadedFor = i;
      load(i);
    }
  });

  async function load(i: number, { force = false } = {}) {
    const seq = ++loadSeq;
    access = null;
    pools = [];
    // Metadata starts loading now, alongside the record, for every tab and plot.
    const listed = studyMetadata.load(i, { force });
    // Rendered field by field, whichever view (full, summary, public) the tier earns.
    record = (await api.studyRecord(i)) as ApiResult<Record<string, unknown>>;
    // Access list (member+ only) loads alongside — never blocks sample loading. Reading
    // it takes what writing the study's metadata takes, so it also decides whether the
    // Samples tab is editable.
    api.studyAccess(i).then((r) => {
      if (seq === loadSeq) access = r;
    });
    // Pools summary for the Details tab; non-blocking.
    api.studyPools(i).then((r) => {
      if (seq === loadSeq) pools = r.ok ? r.data.sequenced_pool : [];
    });
    const ok = await listed;
    if (seq !== loadSeq) return;
    if (settings.rememberRecents)
      addRecent({
        idx: i,
        accessible: ok,
        biosampleCount: ok ? studyMetadata.total : null,
        lastOpened: Date.now()
      });
  }
</script>

{#snippet principalCell(a: StudyAccessRow)}<PrincipalName idx={a.principal_idx} />{/snippet}
{#snippet tierCell(a: StudyAccessRow)}
  <Badge tone={TIER_TONE[a.access_tier]} class="capitalize">{a.access_tier}</Badge>
{/snippet}
{#snippet grantedCell(a: StudyAccessRow)}<span class="text-gray-500">{fmtDate(a.granted_at)}</span>{/snippet}
{#snippet grantedByCell(a: StudyAccessRow)}<span class="text-gray-500"><PrincipalName idx={a.granted_by_idx} /></span>{/snippet}

<div class="mb-3">
  <TextLink href="/studies" class="min-h-6 text-sm font-normal">← Studies</TextLink>
</div>

<PageHeading title={studyTitle}>
  {#snippet actions()}
    {#if auth.isSet && studyIdx}
      <Button variant="outline" onclick={() => (linkOpen = true)}>Link samples</Button>
      <Button variant="primary" onclick={() => (addOpen = true)}>Add samples</Button>
    {/if}
  {/snippet}
</PageHeading>

{#if !auth.isSet}
  <LoginPrompt what="view a study" />
{:else if resolveErr}
  <Card><PanelMessage tone="error">{resolveErr}</PanelMessage></Card>
{/if}

{#if record}
  <div class="mb-4">
    {#if record.ok}
      <Card bodyClass="">
        <div class="flex items-center gap-3 border-b border-gray-200 px-4 pt-1 sm:px-6">
          <div class="min-w-0 flex-1"><Tabs tabs={TABS} bind:active={tab} /></div>
          {#if studyIdx && (record.data.study_idx ?? studyIdx) === studyIdx}<StudyExport {studyIdx} record={record.data} />{/if}
        </div>
        <!-- The samples and access grids run flush to the card edges; other tabs are padded. -->
        <div class={tab === 'samples' || tab === 'access' ? '' : 'px-4 py-4 sm:px-6'}>
          {#if tab === 'overview'}
            {#if hasOverview}
              <dl class="space-y-4">
                {#each overviewFields as k (k)}
                  <div>
                    <dt class="mb-1 text-sm font-medium text-gray-500">{k}</dt>
                    <dd class="text-sm whitespace-pre-wrap break-words text-gray-900">
                      {record.data[k] == null || record.data[k] === '' ? '—' : String(record.data[k])}
                    </dd>
                  </div>
                {/each}
              </dl>
            {:else}
              <p class="text-sm text-gray-500">No description or abstract for this study.</p>
            {/if}
          {:else if tab === 'samples'}
            {#if sampleErr}
              <PanelMessage tone="error">{sampleErr}</PanelMessage>
            {:else if samplesLoading || (samples.length && !gridReady)}
              <Spinner
                label={samplesLoading ? 'Loading samples…' : ''}
                progress={samplesLoading && total ? samples.length / total : undefined}
              />
            {:else if samples.length}
              <SampleGrid {studyIdx} {samples} {columns} canEdit={!!access?.ok} focus={focusSample} />
            {:else}
              <PanelMessage>No samples linked to this study.</PanelMessage>
            {/if}
          {:else if tab === 'details'}
            <dl class="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {#if pools.length}
                <div class="flex gap-2 text-sm">
                  <dt class="w-44 shrink-0 font-medium text-gray-500">Sequenced pools</dt>
                  <dd class="min-w-0 break-words text-gray-900">
                    <p class="text-gray-500">{poolsSummary}</p>
                    <ul class="mt-1 space-y-0.5">
                      {#each allPools ? pools : pools.slice(0, POOLS_SHOWN) as p (p.sequenced_pool_idx)}
                        <li>
                          <TextLink href="/sequencing/pool/{p.sequencing_run_idx}/{p.sequenced_pool_idx}">pool #{p.sequenced_pool_idx}</TextLink>
                          <span class="text-gray-500"> · {p.instrument_model || 'unknown platform'} · {p.sample_count} samples</span>
                        </li>
                      {/each}
                    </ul>
                    {#if pools.length > POOLS_SHOWN}
                      <button
                        type="button"
                        class="mt-1 text-sm font-medium text-teal-700 hover:text-teal-900"
                        aria-expanded={allPools}
                        onclick={() => (allPools = !allPools)}
                        >{allPools ? 'Show fewer' : `Show all ${pools.length}`}</button
                      >
                    {/if}
                  </dd>
                </div>
              {/if}
              {#each detailFields as k (k)}<FieldRow name={k} value={record.data[k]} link={accessionLink} />{/each}
            </dl>
          {:else if tab === 'access'}
            {#if access?.ok && access.data.length}
              <Grid columns={accessCols} rows={access.data} search={false} count={false} columnMenu={false} />
            {:else if access && !access.ok && access.status === 403}
              <PanelMessage>The access list is visible to members and admins of this study.</PanelMessage>
            {:else if access}
              <PanelMessage>No access entries.</PanelMessage>
            {:else}
              <div class="py-6"><Spinner label="Loading…" /></div>
            {/if}
          {/if}
        </div>
      </Card>
    {:else if record.status === 403}
      <Card title="Study record">
        <Alert tone="warn">Study record restricted at your tier — {record.detail}. Sample metadata below is still readable.</Alert>
      </Card>
    {:else}
      <Card title="Study record">
        <p class="text-sm text-red-700">{errorText(record)}</p>
      </Card>
    {/if}
  </div>
{:else if auth.isSet && !resolveErr}
  <!-- The record's card, held in place while it loads, so the lineage below it
       doesn't move when it lands. -->
  <div class="mb-4">
    <Card bodyClass="">
      <div class="border-b border-gray-200 px-4 pt-1 sm:px-6"><Tabs tabs={TABS} bind:active={tab} /></div>
      <div class="h-13"></div>
    </Card>
  </div>
{/if}

<!-- Mounted from the first paint, so its loading indicator is the page's one: it
     waits for the study's idx and its record's handle itself. -->
{#if auth.isSet && !resolveErr && (!record || (record.ok && typeof rec?.export_entity_id === 'string'))}
  <StudyLineage
    {studyIdx}
    studyHandle={rec && rec.study_idx === studyIdx && typeof rec.export_entity_id === 'string' ? rec.export_entity_id : null}
    sampleCount={samplesLoading || sampleErr ? null : total}
    onadd={() => (addOpen = true)}
  />
{/if}

<Modal bind:open={linkOpen} size="sm" title="Link existing samples">
  <LinkSamples {studyIdx} onlinked={() => load(studyIdx, { force: true })} />
</Modal>

<Modal bind:open={addOpen} size={sheetLoaded ? 'full' : 'sm'} flush title="Add samples">
  <SampleUploader
    studyIdx={Number(studyIdx)}
    bind:loaded={sheetLoaded}
    onUploaded={() => load(studyIdx, { force: true })}
  />
</Modal>
