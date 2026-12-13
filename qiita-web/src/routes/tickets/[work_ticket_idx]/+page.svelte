<script lang="ts">
  import Grid from '$lib/ui/grid/Grid.svelte';
  import PrincipalName from '$lib/ui/PrincipalName.svelte';
  import { page } from '$app/state';
  import { auth } from '$lib/auth.svelte';
  import {
    api,
    type Reference,
    type WorkTicket,
    type WorkTicketStepLogs,
    type ApiResult
  } from '$lib/api';
  import {
    actionLabel,
    classifyLog,
    stepReceipt,
    type Receipt,
    contextFields,
    duration,
    STATE_TONE,
    when
  } from '$lib/tickets';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Checkbox from '$lib/ui/Checkbox.svelte';
  import CopyButton from '$lib/ui/CopyButton.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage from '$lib/ui/PanelMessage.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import TicketTarget from '$lib/ui/TicketTarget.svelte';

  const idx = $derived(Number(page.params.work_ticket_idx));
  let res = $state<ApiResult<WorkTicket> | null>(null);
  let loadedFor = -1;
  let me = $state<number | null>(null);

  const t = $derived<WorkTicket | null>(res?.ok ? res.data : null);
  const live = $derived(t ? ['pending', 'queued', 'processing'].includes(t.state) : false);
  const fields = $derived(t ? contextFields(t.action_context ?? {}) : []);
  let showRaw = $state(false);

  // The references an action context names, by idx, for their name and version.
  let refs = $state<Record<number, Reference | null>>({});
  $effect(() => {
    for (const f of fields)
      if (f.kind === 'reference' && !(f.referenceIdx in refs)) {
        const i = f.referenceIdx;
        refs = { ...refs, [i]: null };
        api.reference(i).then((r) => {
          if (r.ok) refs = { ...refs, [i]: r.data };
        });
      }
  });

  // The steps that have run. The server has no step list, but the logs route
  // answers for every step that reached a backend (with its name and latest
  // attempt) and 404s past the last, so the steps are found by asking, a few at
  // a time. A one-line tail is the step's receipt, when it wrote one.
  type Step = { index: number; name: string; attempts: number; receipt: Receipt | null };
  let steps = $state<Step[] | null>(null);
  const MAX_STEPS = 30;
  const PROBE = 6;

  async function discoverSteps(): Promise<Step[]> {
    const found: Step[] = [];
    for (let i = 0; i < MAX_STEPS; i += PROBE) {
      const got = await Promise.all(
        Array.from({ length: PROBE }, (_, k) => api.ticketLogs(idx, i + k, { tailLines: 1 }))
      );
      for (const [k, r] of got.entries()) {
        if (!r.ok) return found;
        found.push({
          index: i + k,
          name: r.data.step_name,
          attempts: r.data.attempt + 1,
          receipt: stepReceipt(r.data.stdout ?? '')
        });
      }
    }
    return found;
  }
  // The failing step when it left no log (it failed before reaching a backend).
  const lostStep = $derived(
    t?.failure_step_name && steps && !steps.some((s) => s.name === t.failure_step_name) ? t.failure_step_name : null
  );

  let stepIndex = $state<number | null>(null);
  // null: the latest attempt.
  let attempt = $state<number | null>(null);
  let tailLines = $state(200);
  let logs = $state<ApiResult<WorkTicketStepLogs> | null>(null);
  let logsLoading = $state(false);
  let wrap = $state(true);
  let showStdout = $state(false);

  async function loadLogs() {
    if (stepIndex == null) return;
    logsLoading = true;
    logs = await api.ticketLogs(idx, stepIndex, { attempt: attempt ?? undefined, tailLines });
    logsLoading = false;
  }

  function pick(step: Step) {
    stepIndex = step.index;
    attempt = null;
    tailLines = 200;
    showStdout = false;
    loadLogs();
  }

  async function refresh(first: boolean) {
    const r = await api.ticket(idx);
    res = r;
    if (!r.ok) return;
    steps = await discoverSteps();
    // Open the failing step if one is named, else the latest one.
    if (first && steps.length) {
      const failing = steps.find((s) => s.name === r.data.failure_step_name);
      pick(failing ?? steps[steps.length - 1]);
    } else if (stepIndex != null && attempt == null) loadLogs();
  }

  $effect(() => {
    const i = idx;
    if (auth.isSet && i && loadedFor !== i) {
      loadedFor = i;
      steps = null;
      logs = null;
      stepIndex = null;
      refresh(true);
      api.whoami().then((w) => (me = w.ok ? w.data.principal_idx : null));
    }
  });

  // While the ticket is live, follow it: its state, new steps, the open log.
  $effect(() => {
    if (!live) return;
    const timer = setInterval(() => refresh(false), 15000);
    return () => clearInterval(timer);
  });

  const stderrLines = $derived(logs?.ok ? classifyLog(logs.data.stderr ?? '') : []);
  const outcomes = $derived(stderrLines.flatMap((l) => (l.kind === 'outcome' ? [l] : [])));
  const receipt = $derived(logs?.ok ? stepReceipt(logs.data.stdout ?? '') : null);
  const selected = $derived(steps?.find((s) => s.index === stepIndex) ?? null);

  const logText = () => (logs?.ok ? [logs.data.stderr, logs.data.stdout].filter(Boolean).join('\n') : '');


  const OUTCOME_CLASS: Record<string, string> = {
    completed: 'text-teal-700',
    no_data: 'text-gray-500',
    failed: 'text-red-700',
    running: 'text-blue-700',
    retrying: 'text-amber-700'
  };

  const LEVEL_CLASS = {
    error: 'text-red-300',
    warning: 'text-amber-300',
    info: 'text-gray-100'
  } as const;
</script>

<div class="mb-3">
  <TextLink href="/tickets" class="py-1 text-sm font-normal">← Jobs</TextLink>
</div>

<PageHeading
  title="Ticket #{idx}{t ? ` · ${actionLabel(t.action_id)}` : ''}"
  subtitle={t ? `${actionLabel(t.action_id) === t.action_id ? '' : t.action_id} @${t.action_version}` : undefined}
/>

{#if !auth.isSet}
  <LoginPrompt what="view a ticket" />
{:else if res && !res.ok}
  <Card>
    <PanelMessage error={res} />
    {#if res.status === 403 || res.status === 404}
      <p class="pb-4 text-center text-xs text-gray-500">
        You can only see tickets you submitted (wet_lab_admin+ sees all).
      </p>
    {/if}
  </Card>
{:else if t}
  <div class="mb-4">
    <Card title="Lifecycle">
      {#snippet actions()}
        {#if live}<span class="text-xs text-gray-500">refreshing every 15s</span>{/if}
        <Badge tone={STATE_TONE[t.state]} class="capitalize">{t.state.replace('_', ' ')}</Badge>
      {/snippet}
      <DescList layout="grid">
        <DescItem label="Target"><TicketTarget target={t.scope_target} /></DescItem>
        <DescItem label="Submitted by">
          {#if t.originator_principal_idx === me}you{:else}<PrincipalName idx={t.originator_principal_idx} />{/if}
        </DescItem>
        <DescItem label="Created">{when(t.created_at)}</DescItem>
        <DescItem label={live ? 'Running for' : 'Took'}>
          {duration(t.created_at, live ? new Date().toISOString() : t.updated_at) || '—'}
        </DescItem>
        {#if t.retry_count}<DescItem label="Retries">{t.retry_count} of {t.max_retries}</DescItem>{/if}
        {#if t.on_success || t.follow_on_work_ticket_idx || t.follow_on_error}
          <DescItem label="Then">
            {#if t.follow_on_work_ticket_idx}<TextLink href="/tickets/{t.follow_on_work_ticket_idx}">#{t.follow_on_work_ticket_idx}</TextLink>{/if}
            {#if t.on_success}{actionLabel(t.on_success.action_id)}{/if}
            {#if t.follow_on_error}<span class="block text-xs text-red-700">{t.follow_on_error}</span>{/if}
          </DescItem>
        {/if}
        {#if t.mask_idx != null}<DescItem label="Mask">mask {t.mask_idx}</DescItem>{/if}
        {#if t.shard_id != null}<DescItem label="Shard">{t.shard_id}</DescItem>{/if}
      </DescList>
      <!-- A no-data end is recorded only in the step's log: say so here. -->
      {#if t.state === 'no_data'}
        {#each outcomes as o, i (i)}
          <p class="mt-3 rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-700 ring-1 ring-gray-200">
            Ended with no data{o.step ? ` at ${o.step}` : ''}: {o.reason}
          </p>
        {/each}
      {/if}
    </Card>
  </div>

  {#if t.transient_reason}
    <div class="mb-4">
      <Alert tone="warn">
        Retrying in place — {t.transient_reason}{t.transient_since
          ? ` (since ${when(t.transient_since)})`
          : ''}. Still processing, not failed.
      </Alert>
    </div>
  {/if}

  {#if t.state === 'failed' || t.failure_reason}
    <div class="mb-4">
      <Card title="Failure">
        <DescList layout="grid">
          <DescItem label="Type">{t.failure_type ?? '—'}</DescItem>
          <DescItem label="Stage">{t.failure_stage ?? '—'}</DescItem>
          {#if t.failure_step_name}<DescItem label="Step">{t.failure_step_name}</DescItem>{/if}
        </DescList>
        {#if t.failure_reason}
          <pre class="mt-3 overflow-x-auto rounded-md bg-red-50 p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere] text-red-800 ring-1 ring-red-600/10">{t.failure_reason}</pre>
        {/if}
      </Card>
    </div>
  {/if}

  {#if fields.length}
    <div class="mb-4">
      <Card title="Action context">
        {#snippet actions()}
          <TextLink class="text-xs" onclick={() => (showRaw = !showRaw)}>{showRaw ? 'Fields' : 'Raw JSON'}</TextLink>
        {/snippet}
        {#if showRaw}
          <pre class="overflow-x-auto rounded-md bg-gray-50 p-3 text-xs text-gray-700 ring-1 ring-gray-200">{JSON.stringify(t.action_context, null, 2)}</pre>
        {:else}
          <dl class="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {#each fields as f (f.key)}
              <div class="flex min-w-0 gap-2 {f.kind === 'rows' || f.kind === 'json' ? 'sm:col-span-2' : ''}">
                <dt class="w-28 shrink-0 font-medium text-gray-500" title={f.key}>{f.label}</dt>
                <dd class="min-w-0 flex-1 break-all text-gray-900">
                  {#if f.kind === 'text'}{f.text}
                  {:else if f.kind === 'reference'}
                    {@const r = refs[f.referenceIdx]}
                    <TextLink href="/references/{f.referenceIdx}">{r ? `${r.name} ${r.version}` : `reference ${f.referenceIdx}`}</TextLink>
                  {:else if f.kind === 'link'}
                    <TextLink href={f.href} external>{f.text}</TextLink>
                  {:else if f.kind === 'rows'}
                    {@const cols = Object.keys(f.rows[0])}
                    <details>
                      <summary class="cursor-pointer text-gray-700">{f.rows.length} entries</summary>
                      <div class="mt-2 overflow-hidden rounded-md ring-1 ring-gray-200">
                        <Grid
                          columns={cols.map((c) => ({ name: c, mono: true }))}
                          rows={f.rows}
                          height="18rem"
                          compact
                          search={false}
                          count={false}
                          columnMenu={false}
                        />
                      </div>
                    </details>
                  {:else}
                    <pre class="overflow-x-auto rounded-md bg-gray-50 p-2 text-xs text-gray-700 ring-1 ring-gray-200">{JSON.stringify(f.value, null, 2)}</pre>
                  {/if}
                </dd>
              </div>
            {/each}
          </dl>
        {/if}
      </Card>
    </div>
  {/if}

  <Card title="Steps" bodyClass="">
    {#if steps === null}
      <div class="py-6"><Spinner label="Finding steps…" /></div>
    {:else if !steps.length}
      <PanelMessage>No step has reached a backend yet{live ? ' — this page follows the ticket' : ''}.</PanelMessage>
    {:else}
      <!-- One row per step that has run, with what its receipt counted; click for its log. -->
      <ol class="divide-y divide-gray-100 border-b border-gray-200 text-sm">
        {#each steps as s (s.index)}
          {@const failing = s.name === t.failure_step_name}
          {@const outcome = failing ? 'failed' : (s.receipt?.outcome ?? (live && s.index === steps.length - 1 ? (t.transient_reason ? 'retrying' : 'running') : null))}
          <li>
            <button
              type="button"
              onclick={() => pick(s)}
              class="flex w-full items-baseline gap-3 px-4 py-2 text-left sm:px-6 {stepIndex === s.index ? 'bg-teal-50' : 'hover:bg-gray-50'}"
            >
              <span class="w-5 shrink-0 text-right text-gray-500 tabular-nums">{s.index + 1}</span>
              <span class="w-56 shrink-0 truncate font-medium {failing ? 'text-red-700' : 'text-gray-900'}" title={s.name}>{s.name}</span>
              <span class="w-20 shrink-0 text-xs {OUTCOME_CLASS[outcome ?? ''] ?? 'text-gray-500'}">{(outcome ?? '—').replace('_', ' ')}</span>
              <span class="min-w-0 flex-1 truncate text-xs text-gray-600">
                {#each s.receipt?.summary ?? [] as f, i (f.label)}{i ? ' · ' : ''}<span class="text-gray-500">{f.label}</span> <span class="tabular-nums">{f.value}</span>{/each}
                {#if !s.receipt?.summary.length && s.receipt?.reason}{s.receipt.reason}{/if}
              </span>
              {#if s.attempts > 1}<span class="shrink-0 text-xs text-amber-700">{s.attempts} attempts</span>{/if}
            </button>
          </li>
        {/each}
        {#if lostStep}
          <li class="flex items-baseline gap-3 px-4 py-2 sm:px-6">
            <span class="w-5 shrink-0 text-right text-gray-500 tabular-nums">{steps.length + 1}</span>
            <span class="w-56 shrink-0 truncate font-medium text-red-700">{lostStep}</span>
            <span class="w-20 shrink-0 text-xs text-red-700">failed</span>
            <span class="text-xs text-gray-500">no log: it failed before reaching a backend</span>
          </li>
        {/if}
      </ol>

      {#if selected}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-xs text-gray-500 sm:px-6">
          {#if selected.attempts > 1}
            <span class="flex items-center gap-1">
              Attempt
              {#each Array.from({ length: selected.attempts }, (_, a) => a) as a (a)}
                {@const on = (attempt ?? selected.attempts - 1) === a}
                <button
                  type="button"
                  class="rounded px-1.5 py-0.5 ring-1 ring-inset {on
                    ? 'bg-gray-800 text-white ring-gray-800'
                    : 'ring-gray-300 hover:bg-gray-50'}"
                  onclick={() => {
                    attempt = a === selected.attempts - 1 ? null : a;
                    loadLogs();
                  }}>{a + 1}</button
                >
              {/each}
            </span>
          {/if}
          <span class="flex-1"></span>
          <Checkbox bind:checked={wrap} label="Wrap" size="xs" />
          {#if logs?.ok}<CopyButton text={logText} />{/if}
          <Button size="xs" onclick={loadLogs} disabled={logsLoading}>{logsLoading ? 'Loading…' : 'Reload'}</Button>
        </div>

        <div class="px-4 pb-4 sm:px-6">
          {#if !logs}
            <div class="py-6"><Spinner label="Loading logs…" /></div>
          {:else if !logs.ok}
            <PanelMessage error={logs} />
          {:else}
            {@const d = logs.data}
            <!-- The receipt is on the step's row; a step without one may still have said why it ended. -->
            {#if !receipt}
              {#each outcomes as o, i (i)}
                <p class="mb-2 rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-700 ring-1 ring-gray-200">
                  <span class="font-medium">{o.outcome.replace('_', ' ')}</span>{o.step
                    ? ` at ${o.step}`
                    : ''}: {o.reason}
                </p>
              {/each}
            {/if}
            <!-- The step's narrative is on stderr, so it leads; stdout holds the receipt above. -->
            <div class="mb-1 flex items-center gap-2 text-xs font-semibold tracking-wide text-gray-500 uppercase">
              stderr
              {#if d.stderr_truncated}
                <span class="font-normal text-amber-700 normal-case">last {tailLines} lines</span>
                {#if tailLines < 5000}
                  <TextLink
                    class="font-normal normal-case"
                    onclick={() => {
                      tailLines = tailLines < 1000 ? 1000 : 5000;
                      loadLogs();
                    }}>show more</TextLink
                  >
                {/if}
              {/if}
            </div>
            {#if d.stderr}
              <pre
                class="max-h-[32rem] overflow-auto rounded-md bg-gray-900 p-3 text-xs {wrap
                  ? 'break-all whitespace-pre-wrap'
                  : 'whitespace-pre'}">{#each stderrLines as l, i (i)}<span
                    class={l.kind === 'outcome' ? 'text-sky-300' : LEVEL_CLASS[l.level]}>{l.text + '\n'}</span
                  >{/each}</pre>
            {:else}
              <p class="text-sm text-gray-500">(empty)</p>
            {/if}
            <div class="mt-3 text-xs font-semibold tracking-wide text-gray-500 uppercase">
              {#if d.stdout}
                <button
                  type="button"
                  class="tracking-wide uppercase hover:text-gray-700"
                  onclick={() => (showStdout = !showStdout)}
                  >{showStdout ? '▾' : '▸'} stdout{d.stdout_truncated ? ' (older lines dropped)' : ''}</button
                >
              {:else}
                stdout <span class="font-normal text-gray-500 normal-case">(empty)</span>
              {/if}
            </div>
            {#if d.stdout && showStdout}
              <pre
                class="mt-1 max-h-96 overflow-auto rounded-md bg-gray-900 p-3 text-xs text-gray-100 {wrap
                  ? 'break-all whitespace-pre-wrap'
                  : 'whitespace-pre'}">{d.stdout}</pre>
            {/if}
          {/if}
        </div>
      {/if}
    {/if}
  </Card>
{/if}
