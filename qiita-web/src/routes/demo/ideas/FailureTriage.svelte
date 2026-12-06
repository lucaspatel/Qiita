<script lang="ts">
  // Failure triage: a run's failed tickets grouped by cause, each with what to do
  // about it. Thirty failures read as four problems.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Caption from './Caption.svelte';
  import RunNeedsBackend from './RunNeedsBackend.svelte';
  import { FAILURES, RUN } from './run.data';

  const total = FAILURES.reduce((a, g) => a + g.count, 0);
  const retriable = FAILURES.filter((g) => g.retriable).reduce((a, g) => a + g.count, 0);
  let log = $state<string | null>(null);
</script>

<Caption
  what="Failure triage: what went wrong in this run, and what to do about each."
  feeds="GET /work-ticket?state=failed → failure_type, failure_step_name, failure_reason; step logs"
/>

<div class="space-y-4">
  <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
    <h2 class="text-lg font-semibold text-gray-900">{total} failed tickets, {FAILURES.length} causes</h2>
    <p class="text-sm text-gray-500"><span class="font-mono text-gray-700">{RUN.name}</span> · {retriable} retriable</p>
  </div>

  <Card bodyClass="">
    <ul class="divide-y divide-gray-100">
      {#each FAILURES as g (g.cause)}
        {@const open = log === g.cause}
        <li class="flex gap-3 px-4 py-4 sm:gap-5 sm:px-6">
          <span class="w-8 shrink-0 text-right text-2xl leading-7 font-semibold text-gray-900 tabular-nums">{g.count}</span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2">
              <h3 class="text-sm font-semibold text-gray-900">{g.cause}</h3>
              <span class="rounded px-1.5 text-[11px] font-medium {g.retriable ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-600'}">
                {g.retriable ? 'retriable' : "retry won't help"}
              </span>
            </div>
            <p class="mt-0.5 text-xs text-gray-500">{g.where} · <span class="font-mono">{g.step}</span></p>
            <div class="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
              <p class="min-w-0 flex-1 text-sm text-gray-800">{g.todo}</p>
              <div class="flex shrink-0 items-center gap-2">
                {#if g.cause === 'Too few reads to denoise'}<RunNeedsBackend what="a re-prep list" />{/if}
                <Button size="xs" variant={g.retriable ? 'primary' : 'secondary'}>{g.action}</Button>
                <button
                  type="button"
                  class="flex items-center gap-0.5 rounded px-1 py-0.5 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                  aria-expanded={open}
                  onclick={() => (log = open ? null : g.cause)}
                >
                  <Icon name={open ? 'chevron-down' : 'chevron-right'} class="size-3.5" />Log
                </button>
              </div>
            </div>
            {#if open}
              <p class="mt-3 mb-1 text-xs text-gray-500">#{g.example.ticket} · <span class="font-mono">{g.example.sample}</span> · {g.example.at}</p>
              <pre class="overflow-x-auto rounded-md bg-gray-900 px-3 py-2 font-mono text-xs leading-5 text-gray-100">{g.log.join('\n')}</pre>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  </Card>
</div>
