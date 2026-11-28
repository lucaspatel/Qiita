<script lang="ts">
  // The caller's studies from GET /study. "Mine" (the default) is their own and
  // shared studies — min_tier=viewer — since on a deploy with many public
  // studies those otherwise bury the few a person works on; "Include public"
  // lists everything they can read. `unsupported` turns true on a server that
  // predates the route — 405, since POST /study shares the path (404 if not) —
  // so the page can fall back to its recents list.
  import { api, type StudySummary } from '$lib/api';
  import Badge, { type BadgeTone } from './Badge.svelte';
  import Card from './Card.svelte';
  import Pager from './Pager.svelte';
  import PanelMessage from './PanelMessage.svelte';
  import Spinner from './Spinner.svelte';
  import TextInput from './TextInput.svelte';
  import TextLink from './TextLink.svelte';
  import SegmentedControl from './SegmentedControl.svelte';
  import Grid, { type Col } from './grid/Grid.svelte';
  import { studyHref } from '$lib/studyRef';

  let { unsupported = $bindable(false) }: { unsupported?: boolean } = $props();

  const PAGE = 10;
  let scope = $state<'mine' | 'all'>('mine');
  let query = $state('');
  let rows = $state<StudySummary[]>([]);
  // Cursor pages: `starts[i]` is the after_study_idx that opens page i (undefined
  // for the first); `next` opens the page after this one, null at the end.
  let starts = $state<(number | undefined)[]>([undefined]);
  let pageNo = $state(0);
  let next = $state<number | null>(null);
  let loading = $state(false);
  let error = $state<{ status: number; detail: string } | null>(null);
  let seq = 0;

  async function load(page: number) {
    const mine = ++seq;
    loading = true;
    error = null;
    const r = await api.studies({
      q: query.trim() || undefined,
      min_tier: scope === 'mine' ? 'viewer' : undefined,
      after_study_idx: starts[page],
      limit: PAGE
    });
    if (mine !== seq) return; // a newer page/search/scope superseded this one
    loading = false;
    if (!r.ok) {
      if (r.status === 405 || r.status === 404) unsupported = true;
      else error = r;
      return;
    }
    rows = r.data.studies;
    pageNo = page;
    next = r.data.next_after_study_idx;
    if (next != null) starts[page + 1] = next;
  }

  function reset() {
    starts = [undefined];
    next = null;
    load(0);
  }

  // Reload on scope change, and on search after a short pause in typing.
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void scope;
    void query;
    clearTimeout(timer);
    timer = setTimeout(reset, 250);
    return () => clearTimeout(timer);
  });

  // Rows arrive a server page at a time, so a column sort would order only the page
  // shown: the columns don't sort, and search runs on the server.
  const columns: Col<StudySummary>[] = [
    { name: 'study', label: 'Study', value: (s) => s.title, cell: studyCell, wrap: true, sortable: false },
    { name: 'accession', label: 'Accession', value: (s) => s.bioproject_accession ?? s.ena_study_accession, mono: true, sortable: false },
    { name: 'access', label: 'Your access', value: (s) => access(s).label, cell: accessCell, sortable: false },
    { name: 'updated', label: 'Updated', value: (s) => ('updated_at' in s ? new Date(s.updated_at).toLocaleDateString() : null), sortable: false }
  ];

  function access(s: StudySummary): { label: string; tone: BadgeTone } {
    switch (s.access_via) {
      case 'owner':
        return { label: 'owner', tone: 'teal' };
      case 'grant':
        return { label: s.caller_tier, tone: 'blue' };
      case 'public':
        return { label: 'public', tone: 'gray' };
      case 'role':
        return { label: 'by role', tone: 'purple' };
    }
  }
</script>

{#snippet studyCell(s: StudySummary)}
  <a href={studyHref(s)} class="font-medium text-teal-700 hover:underline">{s.title}</a>
  <span class="block text-xs text-gray-500">{s.export_entity_id}{s.alias ? ` · ${s.alias}` : ''}</span>
{/snippet}
{#snippet accessCell(s: StudySummary)}
  {@const a = access(s)}
  <Badge tone={a.tone} class="capitalize">{a.label}</Badge>
{/snippet}

{#if !unsupported}
  <Card title="Your studies" bodyClass="">
    {#snippet actions()}
      <div class="flex min-w-0 flex-1 items-center justify-end gap-2 sm:flex-none">
        <TextInput placeholder="search…" bind:value={query} class="min-w-0 sm:w-56" />
        <SegmentedControl
          label="Studies to list"
          bind:value={scope}
          options={[{ value: 'mine', label: 'Mine' }, { value: 'all', label: 'Public too' }]}
        />
      </div>
    {/snippet}

    {#if error}
      <PanelMessage {error} />
    {:else if rows.length}
      <Grid {columns} {rows} search={false} count={false} columnMenu={false} />
      <Pager
        page={pageNo}
        hasNext={next != null}
        summary="Page {pageNo + 1}{next == null ? ' · end of list' : ''}"
        {loading}
        onpage={load}
      />
    {:else if loading}
      <Spinner />
    {:else if next != null}
      <!-- A short page can be empty yet not the last (the server filtered a batch). -->
      <PanelMessage>Nothing on this page — <TextLink onclick={() => load(pageNo + 1)}>next page</TextLink></PanelMessage>
    {:else}
      <PanelMessage>
        {#if query.trim()}No studies match “{query.trim()}”.{:else if scope === 'mine'}
          Nothing of your own or shared with you yet —
          <TextLink onclick={() => (scope = 'all')}>include public studies</TextLink>.
        {:else}No studies you can read.{/if}
      </PanelMessage>
    {/if}
  </Card>
{/if}
