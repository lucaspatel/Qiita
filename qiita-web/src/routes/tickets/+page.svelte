<script lang="ts">
  import PrincipalName from '$lib/ui/PrincipalName.svelte';
  import { auth } from '$lib/auth.svelte';
  import { api, type WorkTicketSummary, type ApiResult, type WorkTicketListResponse } from '$lib/api';
  import { actionLabel, duration, scopeLabel, STATE_TONE, ticketSubject, when } from '$lib/tickets';
  import { ticketTargets } from '$lib/ticketTargets.svelte';
  import { relativeTime } from '$lib/utils';
  import { MediaQuery } from 'svelte/reactivity';
  import TicketTarget from '$lib/ui/TicketTarget.svelte';
  import { isAdminRole } from '$lib/roles';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage from '$lib/ui/PanelMessage.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import Select from '$lib/ui/Select.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';

  const FILTERS = ['all', 'active', 'completed', 'failed', 'no_data', 'cancelled'] as const;
  let filter = $state<(typeof FILTERS)[number]>('all');
  let loading = $state(false);
  let res = $state<ApiResult<WorkTicketListResponse> | null>(null);
  let loadSeq = 0;
  // Admins can list everyone's tickets (the server's `all=true`, wet_lab_admin+):
  // e.g. an ENA import that reused a download ticket another admin started.
  let me = $state<{ principal_idx: number; admin: boolean } | null>(null);
  let everyone = $state(false);
  // A phone gets a chip row for the state and a card per ticket, in place of the
  // select and the table.
  const phone = new MediaQuery('(max-width: 639px)');

  const tickets = $derived<WorkTicketSummary[]>(res?.ok ? res.data.tickets : []);

  const subject = (t: WorkTicketSummary) => ticketSubject(t);
  const LIVE = ['pending', 'queued', 'processing'];
  const took = (t: WorkTicketSummary) =>
    duration(t.created_at, LIVE.includes(t.state) ? new Date().toISOString() : t.updated_at);

  type T = WorkTicketSummary;
  const columns = $derived<Col<T>[]>([
    { name: 'ticket', label: 'Ticket', value: (t) => t.work_ticket_idx, cell: ticketCell },
    { name: 'action', label: 'Action', value: (t) => actionLabel(t.action_id), cell: actionCell },
    { name: 'target', label: 'Target', value: (t) => subject(t) ?? scopeLabel(t.scope_target), cell: targetCell },
    ...(everyone ? [{ name: 'by', label: 'Submitted by', value: (t: T) => t.originator_principal_idx, cell: byCell }] : []),
    { name: 'state', label: 'State', value: (t) => t.state, cell: stateCell },
    { name: 'took', label: 'Took', align: 'right', value: (t) => new Date(t.updated_at).getTime() - new Date(t.created_at).getTime(), cell: tookCell },
    { name: 'updated', label: 'Updated', value: (t) => t.updated_at, cell: updatedCell }
  ]);

  async function load() {
    const seq = ++loadSeq;
    loading = true;
    const q =
      filter === 'all' ? {} : filter === 'active' ? { active: true } : { state: filter };
    const r = await api.tickets({ ...q, all: everyone || undefined, limit: 200 });
    if (seq === loadSeq) {
      res = r;
      loading = false;
    }
  }

  $effect(() => {
    if (!auth.isSet) {
      me = null;
      everyone = false;
      return;
    }
    api.whoami().then((r) => {
      me = r.ok ? { principal_idx: r.data.principal_idx, admin: isAdminRole(r.data.system_role) } : null;
    });
  });

  // (Re)load when auth arrives or the filter / scope changes.
  $effect(() => {
    void filter;
    void everyone;
    if (auth.isSet) load();
    else res = null;
  });
</script>

{#snippet ticketCell(t: T)}<TextLink href="/tickets/{t.work_ticket_idx}">#{t.work_ticket_idx}</TextLink>{/snippet}
{#snippet actionCell(t: T)}
  {actionLabel(t.action_id)}
  <span class="block text-xs text-gray-500">{actionLabel(t.action_id) === t.action_id ? '' : t.action_id} @{t.action_version}</span>
{/snippet}
{#snippet targetCell(t: T)}<TicketTarget target={t.scope_target} extra={subject(t)} />{/snippet}
{#snippet byCell(t: T)}
  <span class="text-gray-500">{#if t.originator_principal_idx === me?.principal_idx}you{:else}<PrincipalName idx={t.originator_principal_idx} />{/if}</span>
{/snippet}
{#snippet stateCell(t: T)}
  <Badge tone={STATE_TONE[t.state]} class="capitalize">{t.state.replace('_', ' ')}</Badge>
  {#if t.transient_reason}
    <span class="block text-xs text-amber-700" title={t.transient_since ? `since ${when(t.transient_since)}` : undefined}>retrying · {t.transient_reason}</span>
  {/if}
  {#if t.retry_count}<span class="block text-xs text-gray-500">attempt {t.retry_count + 1} of {(t.max_retries ?? 0) + 1}</span>{/if}
  {#if t.state === 'failed' && t.failure_reason}
    <span class="block max-w-[16rem] truncate text-xs text-red-700" title={t.failure_reason}>{t.failure_reason.split('\n')[0]}</span>
  {/if}
{/snippet}
{#snippet tookCell(t: T)}<span class="text-gray-500 tabular-nums">{took(t) || '—'}</span>{/snippet}
{#snippet updatedCell(t: T)}<span class="text-gray-500">{when(t.updated_at)}</span>{/snippet}

<!-- A ticket on a phone. The whole card opens it, so the target is text, not a link. -->
{#snippet card(t: T)}
  {@const name = ticketTargets.name(t.scope_target)}
  {@const scope = scopeLabel(t.scope_target)}
  {@const sub = [subject(t), name && scope].filter(Boolean).join(' · ')}
  <li>
    <a href="/tickets/{t.work_ticket_idx}" class="block px-4 py-3 active:bg-gray-50">
      <span class="flex items-center gap-2">
        <Badge tone={STATE_TONE[t.state]} class="shrink-0 capitalize">{t.state.replace('_', ' ')}</Badge>
        <span class="min-w-0 flex-1 truncate font-medium text-gray-900">{actionLabel(t.action_id)}</span>
        <span class="shrink-0 text-xs text-gray-500" title={when(t.updated_at)}>{relativeTime(new Date(t.updated_at))}</span>
      </span>
      <span class="mt-1 flex gap-2 text-sm text-gray-700">
        <span class="min-w-0 flex-1 truncate">{name?.label ?? scope}</span>
        <span class="shrink-0 text-xs text-gray-500 tabular-nums">#{t.work_ticket_idx}{took(t) ? ` · ${took(t)}` : ''}</span>
      </span>
      {#if sub}<span class="block truncate text-xs text-gray-500">{sub}</span>{/if}
      {#if t.transient_reason}
        <span class="block truncate text-xs text-amber-700">retrying · {t.transient_reason}</span>
      {:else if t.state === 'failed' && t.failure_reason}
        <!-- The last line: a stderr tail ends in the error, not its preamble. -->
        <span class="block truncate text-xs text-red-700">{t.failure_reason.trim().split('\n').at(-1)}</span>
      {/if}
    </a>
  </li>
{/snippet}

{#snippet whose()}
  {#if me?.admin}
    <SegmentedControl
      label="Whose jobs"
      bind:value={everyone}
      options={[{ value: false, label: 'Mine' }, { value: true, label: 'Everyone' }]}
    />
  {/if}
{/snippet}
{#snippet refresh()}
  <Button variant="outline" onclick={load} disabled={!auth.isSet || loading}>{loading ? 'Loading…' : 'Refresh'}</Button>
{/snippet}

{#if phone.current}
  <PageHeading title="Jobs">
    {#snippet actions()}{@render whose()}{@render refresh()}{/snippet}
  </PageHeading>
  {#if auth.isSet}
    <!-- Scrolls sideways within itself, edge to edge. -->
    <div class="-mx-4 -mt-3 mb-4 overflow-x-auto px-4 pb-1" role="group" aria-label="State">
      <div class="flex w-max gap-2">
        {#each FILTERS as f (f)}
          <button
            type="button"
            aria-pressed={filter === f}
            class="rounded-full px-3 py-1 text-sm font-medium whitespace-nowrap capitalize ring-1 ring-inset {filter === f
              ? 'bg-teal-700 text-white ring-teal-700'
              : 'bg-white text-gray-700 ring-gray-300'}"
            onclick={() => (filter = f)}>{f.replace('_', ' ')}</button
          >
        {/each}
      </div>
    </div>
  {/if}
{:else}
  <PageHeading
    title="Jobs"
    subtitle={everyone
      ? "Everyone's work tickets — pipeline runs, newest activity first."
      : 'Work tickets you submitted — pipeline runs, newest activity first.'}
  >
    {#snippet actions()}
      {@render whose()}
      <Select bind:value={filter} class="w-40 capitalize" aria-label="State">
        {#each FILTERS as f (f)}
          <option value={f}>{f.replace('_', ' ')}</option>
        {/each}
      </Select>
      {@render refresh()}
    {/snippet}
  </PageHeading>
{/if}

{#if !auth.isSet}
  <LoginPrompt what="see your jobs" />
{:else if res && !res.ok}
  <Card><PanelMessage error={res} /></Card>
{:else}
  <Card bodyClass="">
    {#if tickets.length}
      {#if phone.current}
        <ul class="divide-y divide-gray-100">
          {#each tickets as t (t.work_ticket_idx)}{@render card(t)}{/each}
        </ul>
      {:else}
        <Grid {columns} rows={tickets} searchPlaceholder="Filter jobs…" columnMenu={false} />
      {/if}
      {#if res?.ok && res.data.truncated}
        <Alert tone="warn" variant="banner" class="border-t border-b-0">
          Showing the first {res.data.count} — result was capped. Narrow with a state filter.
        </Alert>
      {/if}
    {:else}
      {#if loading}
        <div class="py-10"><Spinner label="Loading…" /></div>
      {:else}
        <PanelMessage>{everyone ? 'No jobs match.' : 'No jobs yet — tickets you submit will show up here.'}</PanelMessage>
      {/if}
    {/if}
  </Card>
{/if}
