<script lang="ts">
  // Home: what needs the signed-in user and where they were. Each card loads on its own,
  // so a slow or failing read empties one card, with a retry, and never the page.
  import { onMount } from 'svelte';
  import { auth } from '$lib/auth.svelte';
  import { api, type ApiResult, type StudySummaryList, type Whoami, type WorkTicketListResponse } from '$lib/api';
  import { activityByDay, pageOf, recentTickets, sharedWithMe, stats } from '$lib/features/dashboard/summary';
  import { loadRuns, type LoadedRuns } from '$lib/sequencingRuns';
  import JobActivity from '$lib/ui/JobActivity.svelte';
  import { listDrafts } from '$lib/features/library-prep/drafts';
  import { getRecents, type RecentStudy } from '$lib/recents';
  import { isAdminRole } from '$lib/roles';
  import { studyHref } from '$lib/studyRef';
  import { actionLabel, STATE_TONE, ticketSubject, when } from '$lib/tickets';
  import Badge from '$lib/ui/Badge.svelte';
  import Card from '$lib/ui/Card.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Pager from '$lib/ui/Pager.svelte';
  import PanelMessage from '$lib/ui/PanelMessage.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';

  const JOBS_PER_PAGE = 8;
  type Tile = { label: string; value: number | string; href: string; ready: boolean | undefined; alarm?: boolean; err?: string };
  const ACTIVITY_WINDOWS = [7, 14, 30];
  const DAY_MS = 24 * 60 * 60 * 1000;

  let me = $state<Whoami | null>(null);
  let ticketsRes = $state<ApiResult<WorkTicketListResponse> | null>(null);
  let studiesRes = $state<ApiResult<StudySummaryList> | null>(null);
  let recents = $state<RecentStudy[]>([]);
  let drafts = $state(0);
  let jobsPage = $state(0);
  let studyTab = $state<'recent' | 'shared'>('recent');
  let activityDays = $state(7);
  // Whose jobs the tiles and Activity count, as on the Jobs page; staff only.
  let everyone = $state(true);
  let runs = $state<LoadedRuns | null>(null);
  let runsErr = $state('');

  const staff = $derived(isAdminRole(me?.system_role));
  // Staff see everyone's jobs in the activity view (the server's `all`); the list
  // below is still the caller's own.
  const loadTickets = async () => {
    ticketsRes = null;
    ticketsRes = await api.tickets({ limit: 500, all: staff || undefined });
  };
  const loadStudies = async () => {
    studiesRes = null;
    // Owned or shared with the caller: a tier above public is only ever their own grant.
    studiesRes = await api.studies({ min_tier: 'viewer', limit: 500 });
  };
  const loadPools = async () => {
    runsErr = '';
    try {
      runs = await loadRuns();
    } catch (e) {
      runsErr = e instanceof Error ? e.message : String(e);
    }
  };

  onMount(() => {
    recents = getRecents();
    if (!recents.length) studyTab = 'shared';
    drafts = listDrafts().length;
    if (!auth.isSet) return;
    // The pools load is many small reads: start it once the cards' own reads have
    // answered, so it never queues ahead of them.
    const jobsRead = api.whoami().then((r) => {
      me = r.ok ? r.data : null;
      return loadTickets();
    });
    void Promise.allSettled([jobsRead, loadStudies()]).then(loadPools);
  });

  const now = Date.now();
  const all = $derived(ticketsRes?.ok ? ticketsRes.data.tickets : []);
  const tickets = $derived(me ? all.filter((t) => t.originator_principal_idx === me!.principal_idx) : all);
  const studies = $derived(studiesRes?.ok ? studiesRes.data.studies : []);
  const scoped = $derived(staff && everyone ? all : tickets);
  const counts = $derived(stats(scoped, studies, now));
  // Completed and failed count over the Activity window, so the tiles and the chart agree.
  const inWindow = $derived(scoped.filter((t) => now - Date.parse(t.updated_at) <= activityDays * DAY_MS));
  const completed = $derived(inWindow.filter((t) => t.state === 'completed').length);
  const failed = $derived(inWindow.filter((t) => t.state === 'failed').length);
  const titleOf = $derived(new Map(studies.flatMap((s) => ('study_idx' in s ? [[s.study_idx, s.title]] : []))));
  const jobs = $derived(pageOf(recentTickets(tickets), jobsPage, JOBS_PER_PAGE));
  const shared = $derived(sharedWithMe(studies, 10));
  const newUser = $derived(ticketsRes?.ok && studiesRes?.ok && !all.length && !studies.length && !recents.length);
  const activity = $derived(activityByDay(scoped, activityDays, now));

  // The pool tiles, from the same load the Sequencing page uses.
  const pools = $derived((runs?.runs ?? []).flatMap((r) => r.pools));
</script>

<PageHeading title="Home">
  {#snippet actions()}
    {#if staff}
      <SegmentedControl label="Whose jobs" bind:value={everyone} options={[{ value: false, label: 'Mine' }, { value: true, label: 'Everyone' }]} />
    {/if}
  {/snippet}
</PageHeading>

{#snippet link(href: string, label: string, detail: string)}
  <li class="relative px-4 py-3 hover:bg-gray-50 sm:px-6">
    <a {href} class="text-sm font-medium text-gray-900"><span class="absolute inset-0"></span>{label}</a>
    <p class="mt-0.5 text-xs text-gray-500">{detail}</p>
  </li>
{/snippet}

{#if !auth.isSet}
  <LoginPrompt what="see your jobs and studies" />
{:else if newUser}
  <Card title="Where to start">
    <ul class="-mx-4 -my-4 divide-y divide-gray-100 sm:-mx-6">
      {@render link('/studies', 'Create or open a study', 'Studies hold samples and their metadata.')}
      {@render link('/workflows', 'Run a workflow', 'Profile, assemble or import from ENA.')}
      {#if staff}{@render link('/library-prep', 'Start a library prep', 'From the scanned racks to the sample sheet.')}{/if}
    </ul>
  </Card>
{:else}
  <!-- Two bars: what there is, and (right, under the Mine/Everyone switch) the jobs it scopes. -->
  {#snippet tiles(label: string, list: Tile[])}
    <div role="group" aria-label={label} class="grid grid-cols-3 divide-x divide-gray-200 overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-gray-200">
      {#each list as s (s.label)}
        <a href={s.href} class="block min-w-0 px-4 py-4 hover:bg-gray-50 sm:px-5" title={s.err ? `Couldn't load: ${s.err}` : undefined}>
          <!-- Not a <dl>: a link may not sit between a list and its terms. -->
          <span class="block truncate text-sm text-gray-600">{s.label}</span>
          <span class="mt-1 block text-2xl font-semibold tabular-nums {s.alarm ? 'text-red-700' : 'text-gray-900'}">{s.ready ? s.value : '—'}</span>
        </a>
      {/each}
    </div>
  {/snippet}
  <div class="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
    {@render tiles('Studies and pools', [
        { label: 'Studies', value: counts.ownStudies, href: '/studies', ready: studiesRes?.ok },
        { label: 'Shared studies', value: counts.sharedStudies, href: '/studies', ready: studiesRes?.ok },
        { label: 'Pools loaded', value: pools.length, href: '/sequencing', ready: !!runs, alarm: pools.some((p) => p.state === 'attention'), err: runsErr }
    ])}
    {@render tiles('Jobs', [
        { label: 'Jobs running', value: counts.running, href: '/tickets', ready: ticketsRes?.ok },
        { label: 'Jobs completed', value: completed, href: '/tickets', ready: ticketsRes?.ok },
        { label: 'Jobs failed', value: failed, href: '/tickets', ready: ticketsRes?.ok, alarm: failed > 0 }
    ])}
  </div>

  <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
    <!-- The jobs cards sit right, under the jobs tiles; on a phone they come first. -->
    <div class="flex flex-col gap-6 lg:order-2 lg:col-span-2">
      <Card title="Activity" bodyClass="">
        {#snippet actions()}
          <SegmentedControl label="Activity window" size="xs" bind:value={activityDays} options={ACTIVITY_WINDOWS.map((d) => ({ value: d, label: `${d} days` }))} />
        {/snippet}
        {#if !ticketsRes}
          <div class="py-6"><Spinner /></div>
        {:else if !ticketsRes.ok}
          <PanelMessage error={ticketsRes} retry={loadTickets}>Couldn't load</PanelMessage>
        {:else}
          <div class="px-4 py-4 sm:px-6"><JobActivity days={activity} /></div>
        {/if}
      </Card>

      <Card title="Your jobs" bodyClass="">
        {#snippet actions()}<TextLink href="/tickets" class="text-sm">All jobs</TextLink>{/snippet}
        {#if !ticketsRes}
          <div class="py-6"><Spinner /></div>
        {:else if !ticketsRes.ok}
          <PanelMessage error={ticketsRes} retry={loadTickets}>Couldn't load</PanelMessage>
        {:else if tickets.length}
          <ul class="divide-y divide-gray-100" aria-label="Your jobs">
            {#each jobs.items as t (t.work_ticket_idx)}
              <li class="relative flex items-center justify-between gap-x-4 px-4 py-3 hover:bg-gray-50 sm:px-6">
                <div class="min-w-0">
                  <a href="/tickets/{t.work_ticket_idx}" class="text-sm font-medium text-gray-900">
                    <span class="absolute inset-0"></span>{actionLabel(t.action_id)}
                  </a>
                  <p class="mt-0.5 truncate text-xs text-gray-500">
                    {ticketSubject(t) ?? `#${t.work_ticket_idx}`} · {when(t.updated_at)}
                    {#if t.state === 'failed' && t.failure_step_name}· failed at {t.failure_step_name}{/if}
                    {#if t.transient_reason}<span class="text-amber-700">· retrying: {t.transient_reason}</span>{/if}
                  </p>
                </div>
                <Badge tone={STATE_TONE[t.state]} class="shrink-0 capitalize">{t.state.replace('_', ' ')}</Badge>
              </li>
            {/each}
          </ul>
          {#if jobs.pages > 1}
            <Pager
                label="Jobs pages"
                page={jobs.page}
                pages={jobs.pages}
                summary="{jobs.from}–{jobs.to} of {tickets.length}{ticketsRes.data.truncated ? ' latest' : ''}"
                onpage={(p) => (jobsPage = p)}
              />
          {/if}
        {:else}
          <PanelMessage>No jobs yet. <TextLink href="/workflows">Run a workflow</TextLink>.</PanelMessage>
        {/if}
      </Card>

    </div>

    <div class="flex flex-col gap-6 lg:order-1">
      <Card bodyClass="">
        <div class="border-b border-gray-200 px-4 sm:px-6">
          <Tabs
            label="Studies"
            bind:active={studyTab}
            tabs={[
              { id: 'recent', label: 'Recent' },
              { id: 'shared', label: 'Shared', count: studiesRes?.ok ? counts.sharedStudies : undefined }
            ]}
          />
        </div>
        {#if studyTab === 'recent'}
          {#if recents.length}
            <ul class="divide-y divide-gray-100" aria-label="Recently opened">
              {#each recents.slice(0, 10) as r (r.idx)}
                {@render link(`/studies/${r.idx}`, titleOf.get(r.idx) ?? `Study ${r.idx}`, `Opened ${when(new Date(r.lastOpened).toISOString())}`)}
              {/each}
            </ul>
          {:else}
            <PanelMessage>Studies you open show here. <TextLink href="/studies">Browse studies</TextLink>.</PanelMessage>
          {/if}
        {:else if !studiesRes}
          <div class="py-6"><Spinner /></div>
        {:else if !studiesRes.ok}
          <PanelMessage error={studiesRes} retry={loadStudies}>Couldn't load</PanelMessage>
        {:else if shared.length}
          <ul class="divide-y divide-gray-100" aria-label="Shared with you">
            {#each shared as s (s.export_entity_id)}
              {@render link(studyHref(s), s.title, s.caller_tier)}
            {/each}
          </ul>
        {:else}
          <PanelMessage>Nothing shared with you yet.</PanelMessage>
        {/if}
      </Card>

      <Card title="Start" bodyClass="">
        <ul class="divide-y divide-gray-100">
          {#if staff}
            {@render link('/library-prep', drafts ? `Library prep · ${drafts} saved` : 'Start a library prep', drafts ? 'Resume a saved prep or start one.' : 'From the scanned racks to the sample sheet.')}
          {/if}
          {@render link('/studies', 'Open or create a study', 'Upload and check its metadata on the Samples tab.')}
          {@render link('/workflows', 'Run a workflow', 'Profile, assemble or import from ENA.')}
        </ul>
      </Card>

      <Card title="Catalogs" bodyClass="">
        <ul class="divide-y divide-gray-100">
          {@render link('/references', 'Reference databases', 'What profiling and alignment run against.')}
          {@render link('/prep-protocols', 'Prep protocols', 'The library-prep methods this deployment knows.')}
        </ul>
      </Card>
    </div>
  </div>
{/if}
