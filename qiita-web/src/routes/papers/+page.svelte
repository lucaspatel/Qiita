<script lang="ts">
  // Papers feed (stateless demo): recent metagenomics papers from Europe PMC, newest
  // first, filterable by journal and by whether we detected deposited data. Each paper
  // links to the publisher (read it) and, when it reports ENA/BioProject accessions,
  // imports them straight into the ENA ingestion workflow. Everything is fetched in the
  // browser and cached for an hour; nothing is stored server-side.
  import { fetchRecentPapers, cachedAccessions, checkPaper, JOURNAL_FILTERS, richText, type Paper } from '$lib/papers/europepmc';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Checkbox from '$lib/ui/Checkbox.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Menu from '$lib/ui/Menu.svelte';
  import PanelMessage from '$lib/ui/PanelMessage.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Select from '$lib/ui/Select.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import { CHECK } from '$lib/ui/styles';
  import EnaImportModal from '$lib/ui/EnaImportModal.svelte';
  import { api } from '$lib/api';
  import { studyHref } from '$lib/studyRef';

  let days = $state(30);
  let papers = $state<Paper[]>([]);
  let loading = $state(false);
  let err = $state('');
  let loadedFor = -1;

  async function load(force = false) {
    loading = true;
    err = '';
    const want = days;
    try {
      // Show what arrives early (the last list seen, a first page); the full list replaces it.
      const full = await fetchRecentPapers(days, force, (early) => days === want && (papers = early));
      if (days === want) papers = full;
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
      papers = [];
    }
    loading = false;
  }
  // Load on first view and whenever the window changes.
  $effect(() => {
    if (days !== loadedFor) {
      // Another window's list would mislead while this one loads.
      if (loadedFor !== -1) papers = [];
      loadedFor = days;
      load();
    }
  });

  // Journal filter: the named venues, all on by default, plus an "Other" escape.
  let enabled = $state<boolean[]>(JOURNAL_FILTERS.map(() => true));
  // Curated by default (Other off): the named venues are the morning list. Turn Other on
  // for everything (most metagenomics is in Frontiers, Sci Reports, IJMS… — now that the
  // fetch is wide and the toggle works, "all journals" actually returns the full volume).
  let showOther = $state(false);
  // Preprints have no journal, so the named-journal chips never match them. They're
  // highly relevant here, so govern them with their own switch, on by default.
  let includePreprints = $state(true);
  let hasDataOnly = $state(true);
  const resetFilters = () => {
    enabled = JOURNAL_FILTERS.map(() => true);
    showOther = true;
    includePreprints = true;
    hasDataOnly = false;
  };

  const matchesJournal = (p: Paper) => {
    if (p.isPreprint) return includePreprints; // no journal — its own switch governs it
    const named = JOURNAL_FILTERS.some((f) => f.test(p.journalNorm));
    const sel = JOURNAL_FILTERS.some((f, i) => enabled[i] && f.test(p.journalNorm));
    return sel || (showOther && !named);
  };
  const hasData = (p: Paper) => p.hasData || p.accessions.length > 0;
  const filtered = $derived(papers.filter((p) => matchesJournal(p) && (!hasDataOnly || hasData(p))));
  const withData = $derived(papers.filter(hasData).length);
  const selectedCount = $derived(enabled.filter(Boolean).length);
  const allOn = $derived(selectedCount === JOURNAL_FILTERS.length && showOther && includePreprints);
  const selectAll = () => (enabled = JOURNAL_FILTERS.map(() => true));
  const selectNone = () => (enabled = JOURNAL_FILTERS.map(() => false));

  const today = new Date().toISOString().slice(0, 10);

  // Accessions beyond the abstract, checked per paper as its row comes into view:
  // undefined until then, null while checking.
  let found = $state<Record<string, string[] | null>>({});
  const accsOf = (p: Paper) => [...new Set([...p.accessions, ...(found[p.id] ?? [])])];
  function check(p: Paper) {
    if (p.id in found) return;
    const cached = cachedAccessions(p.id);
    found[p.id] = cached;
    if (cached) findStudies(p);
    else
      checkPaper(p).then((a) => {
        found[p.id] = a;
        findStudies(p);
      });
  }

  // The Qiita studies already holding a paper's accessions, by handle. A study keeps
  // an accession in either column, so both are asked; signed out, both just fail.
  let studies = $state<Record<string, string[]>>({});
  async function findStudies(p: Paper) {
    const accs = accsOf(p);
    if (!accs.length) return;
    const keys = ['bioproject_accession', 'ena_study_accession'] as const;
    const rs = await Promise.all(keys.map((k) => api.lookupStudies(k, accs, 'export_entity_id')));
    studies[p.id] = [...new Set(rs.flatMap((r) => (r.ok ? Object.values(r.data.resolved).map(String) : [])))];
  }
  /** Check the paper when its row nears the screen. */
  const whenShown = (p: Paper) => (node: Element) => {
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        check(p);
        io.disconnect();
      },
      { rootMargin: '300px' }
    );
    io.observe(node);
    return () => io.disconnect();
  };

  // ENA import, pre-filled from a paper's accessions.
  let enaOpen = $state(false);
  let enaInitial = $state('');
  function importPaper(p: Paper) {
    enaInitial = accsOf(p).join('\n');
    enaOpen = true;
  }
</script>

<PageHeading title="Papers" subtitle="Recent metagenomics papers with public data — read, and import into ENA ingestion.">
  {#snippet actions()}
    {#if loading && papers.length}<span class="text-xs text-gray-500">Updating…</span>{/if}
    <Button onclick={() => load(true)} disabled={loading}>Refresh</Button>
  {/snippet}
</PageHeading>

<!-- Controls: a standalone bar so the journal dropdown can overflow freely (a Card's
     overflow-hidden would clip it when the list is short). -->
<div class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-white px-4 py-3 shadow-sm ring-1 ring-gray-200">
    <label class="inline-flex items-center gap-1.5 text-sm text-gray-700">
      <span class="text-gray-500">Window</span>
      <Select bind:value={days} class="w-28">
        {#each [7, 30, 90] as d (d)}<option value={d}>{d} days</option>{/each}
      </Select>
    </label>
    <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-gray-700 select-none">
      <input type="checkbox" class={CHECK} bind:checked={hasDataOnly} />
      Has deposited data{#if papers.length}<span class="text-gray-500"> ({withData}/{papers.length})</span>{/if}
    </label>
    <!-- Journals: a dropdown multi-toggle (the named venues, all on by default, + Other). -->
    <Menu
      align="left"
      width="w-60"
      class="group text-sm"
      triggerClass="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-1.5 font-medium text-gray-700 shadow-xs ring-1 ring-gray-300 ring-inset hover:bg-gray-50"
    >
      {#snippet trigger()}
        {allOn ? 'All journals' : 'Journals'} <span class="text-gray-500">({selectedCount}{showOther ? '+other' : ''}/{JOURNAL_FILTERS.length})</span>
        <Icon name="chevron-down" class="size-4 text-gray-400 transition-transform group-open:rotate-180" />
      {/snippet}
      <div class="px-2">
        <div class="flex items-center justify-between px-1 pb-1.5 text-xs text-gray-500">
          <span>Show papers in…</span>
          <span class="flex gap-2">
            <TextLink tone="muted" class="font-normal" onclick={selectAll}>All</TextLink>
            <TextLink tone="muted" class="font-normal" onclick={selectNone}>None</TextLink>
          </span>
        </div>
        <div class="max-h-64 overflow-auto">
          {#each JOURNAL_FILTERS as f, i (f.label)}
            <Checkbox bind:checked={enabled[i]} label={f.label} class="rounded px-1 py-1 hover:bg-gray-50" />
          {/each}
          <Checkbox bind:checked={includePreprints} label="Preprints" class="mt-1 rounded border-t border-gray-100 px-1 pt-1.5 pb-1 hover:bg-gray-50" />
          <Checkbox bind:checked={showOther} label="Other journals" class="rounded px-1 py-1 hover:bg-gray-50" />
        </div>
      </div>
    </Menu>
</div>

<Card bodyClass="">
  {#if loading && !papers.length}
    <div class="flex justify-center py-12"><Spinner /></div>
  {:else if err}
    <PanelMessage tone="error" class="py-10">
      Couldn't load papers: {err}
      <span class="mt-1 block text-xs text-gray-500">If this is a CORS error, the feed needs a small proxy (control-plane route) — see PAPERS_FEED.md.</span>
    </PanelMessage>
  {:else if !filtered.length}
    {#if papers.length === 0}
      <PanelMessage class="py-12">No metagenomics papers indexed in the last {days} days. Try a longer window.</PanelMessage>
    {:else}
      <div class="flex flex-col items-center pb-12">
        <PanelMessage class="pt-12 pb-3">{papers.length} papers fetched, but none match your filters{hasDataOnly ? ' with detected data' : ''}.</PanelMessage>
        <Button variant="primary" onclick={resetFilters}>Show all journals</Button>
      </div>
    {/if}
  {:else}
    <ul role="list" class="divide-y divide-gray-100">
      {#each filtered as p (p.id)}
        {@const accs = accsOf(p)}
        <li class="flex items-start justify-between gap-x-6 px-4 py-4 sm:px-6" {@attach whenShown(p)}>
          <div class="min-w-0 flex-1">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- richText escapes everything, then re-allows only bare <i>/<em>/<sup>/<sub>/<b>/<strong>/<u> -->
            <TextLink href={p.url} external class="inline text-sm/6 font-semibold text-gray-900 hover:text-teal-700 hover:no-underline">{@html richText(p.title)}</TextLink>
            <!-- authors, under the title -->
            {#if p.authors}<p class="mt-0.5 line-clamp-2 text-xs text-gray-500">{p.authors}</p>{/if}
            <!-- meta: journal · date · pills · links -->
            <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/5 text-gray-500">
              <span class="font-medium text-gray-700">{p.journal}</span>
              <svg viewBox="0 0 2 2" class="size-0.5 fill-current"><circle r="1" cx="1" cy="1" /></svg>
              <span class="whitespace-nowrap">{p.date || 'undated'}</span>
              {#if p.date === today}<Badge tone="amber">New</Badge>{/if}
              {#if p.isPreprint}<Badge tone="violet">Preprint</Badge>{/if}
              {#if p.isOpenAccess}<Badge tone="green">Open access</Badge>{/if}
              {#if p.hasData || accs.length}<Badge tone="blue">Data</Badge>{/if}
              {#if accs.length}<span class="font-mono text-gray-700">{accs.join(' · ')}</span>{/if}
            </div>
          </div>
          <!-- direct import only when an accession is actually in hand (the PRJ/ERP chip);
               the modal opens pre-filled. The server enforces auth on submit. -->
          {#if studies[p.id]?.length}
            <div class="flex shrink-0 flex-col items-end gap-2">
              {#each studies[p.id] as qs (qs)}
                <Button variant="primary" href={studyHref({ export_entity_id: qs })} title="Already loaded as {qs}">Open in Qiita</Button>
              {/each}
            </div>
          {:else if accs.length}
            <Button variant="primary" title="Import {accs.join(', ')} into ENA ingestion" onclick={() => importPaper(p)}>Import → ENA</Button>
          {:else if found[p.id] === null}
            <span class="inline-flex shrink-0 items-center gap-1.5 py-2 text-xs text-gray-500" title="Looking for accessions in the paper">
              <svg class="size-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" /><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" /></svg>
              Checking…
            </span>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</Card>

<EnaImportModal bind:open={enaOpen} initial={enaInitial} />
