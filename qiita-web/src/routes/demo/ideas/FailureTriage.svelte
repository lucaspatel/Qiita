<script lang="ts">
  // Failure triage: failed tickets grouped by action, step and normalised reason, so
  // forty failures read as four problems.
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Caption from './Caption.svelte';
  import { FAILED, RUN_POOLS } from './data';

  let pool = $state('all');
  let kind = $state<'all' | 'transient' | 'permanent'>('all');
  let open = $state<string | null>(FAILED[0].pattern);

  const shown = $derived(FAILED.filter((t) => (pool === 'all' || t.pool === pool) && (kind === 'all' || t.type === kind)));
  const groups = $derived.by(() => {
    const by: Record<string, typeof FAILED> = {};
    for (const t of shown) (by[`${t.action}|${t.step}|${t.pattern}`] ??= []).push(t);
    return Object.entries(by)
      .map(([key, ts]) => ({ key, ts, first: ts[0], pools: [...new Set(ts.map((t) => t.pool))].sort() }))
      .sort((a, b) => b.ts.length - a.ts.length);
  });
</script>

<Caption
  what="Failure triage: failed tickets grouped by what went wrong, with a log tail and whether a retry can help."
  feeds="GET /work-ticket?state=failed&all=true → failure_type, failure_stage, failure_step_name, failure_reason, retry_count; step log tail"
/>

<Card title="Failed tickets ({shown.length})" bodyClass="">
  {#snippet actions()}
    <div class="flex flex-wrap items-center gap-2">
      <SegmentedControl
        label="Kind"
        size="xs"
        bind:value={kind}
        options={[
          { value: 'all', label: 'All' },
          { value: 'transient', label: 'Retriable' },
          { value: 'permanent', label: 'Permanent' }
        ]}
      />
      <Select bind:value={pool} aria-label="Pool" class="w-36 py-1 text-xs">
        <option value="all">All pools</option>
        {#each RUN_POOLS as p (p.id)}<option value={p.name}>{p.name}</option>{/each}
      </Select>
    </div>
  {/snippet}
  {#if !groups.length}
    <p class="px-4 py-6 text-sm text-gray-500 sm:px-6">No failed tickets match.</p>
  {/if}
  <ul class="divide-y divide-gray-100">
    {#each groups as g (g.key)}
      {@const isOpen = open === g.first.pattern}
      <li>
        <button
          type="button"
          class="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-gray-50 sm:px-6"
          aria-expanded={isOpen}
          onclick={() => (open = isOpen ? null : g.first.pattern)}
        >
          <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} class="mt-0.5 size-4 shrink-0 text-gray-400" />
          <span class="w-8 shrink-0 text-right text-lg leading-6 font-semibold text-gray-900 tabular-nums">{g.ts.length}</span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium text-gray-900">{g.first.pattern}</span>
            <span class="mt-0.5 block text-xs text-gray-500">
              <span class="font-mono">{g.first.action}</span> › <span class="font-mono">{g.first.step}</span> · {g.first.stage} · {g.pools.join(', ')}
            </span>
          </span>
          <Badge tone={g.first.type === 'transient' ? 'sky' : 'gray'}>{g.first.type === 'transient' ? 'Retriable' : 'Permanent'}</Badge>
        </button>
        {#if isOpen}
          <div class="space-y-3 bg-gray-50/60 px-4 pt-1 pb-4 sm:pl-[4.75rem] sm:pr-6">
            <p class="text-sm text-gray-700">
              e.g. ticket <span class="font-mono">#{g.first.idx}</span>, {g.first.pool}, {g.first.at}: {g.first.reason}
            </p>
            <pre class="overflow-x-auto rounded-md bg-gray-900 px-3 py-2 font-mono text-xs leading-5 text-gray-100">{g.first.log.join('\n')}</pre>
            <div class="flex flex-wrap items-center gap-2">
              {#if g.first.type === 'transient'}
                <Button size="xs" variant="primary">Retry {g.ts.length}</Button>
                <span class="text-xs text-gray-500">already retried {Math.max(...g.ts.map((t) => t.retries))}× at most</span>
              {:else}
                <span class="text-xs text-gray-500">Retrying won't help: the input needs fixing.</span>
              {/if}
              <Button size="xs" variant="ghost" class="ml-auto">List {g.ts.length} tickets</Button>
            </div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</Card>
