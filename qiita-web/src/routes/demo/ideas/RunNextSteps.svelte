<script lang="ts">
  // Next steps: the run's path from instrument to ENA as a checklist. Each step says
  // where it stands and the one thing to do, so "what now?" has one answer.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Caption from './Caption.svelte';
  import RunNeedsBackend from './RunNeedsBackend.svelte';
  import RunSevIcon from './RunSevIcon.svelte';
  import { POOLS, RUN, STATUS, TOTAL_RAW, compactN, pct, type Sev } from './run.data';

  const wells = POOLS.reduce((a, p) => a + p.samples.length, 0);
  const masked = POOLS.reduce((a, p) => a + p.masked, 0);
  const running = POOLS.reduce((a, p) => a + p.running, 0);
  const failed = POOLS.reduce((a, p) => a + p.failed, 0);

  type Step = { title: string; sev: Sev | 'todo'; detail: string; action?: string; primary?: boolean; backend?: string; bar?: boolean };
  const steps: Step[] = [
    { title: 'Sequenced', sev: 'pass', detail: `${RUN.date} · ${compactN(TOTAL_RAW)} reads · ${pct(RUN.q30)} ≥ Q30` },
    { title: 'Demultiplexed', sev: 'fail', detail: 'P25005 B6–B11 got no reads: barcodes reverse-complemented in the sheet', action: 'Fix sheet', primary: true },
    { title: 'Host filtered', sev: 'run', detail: `${masked} of ${wells} done · 6 wait on the sheet fix`, action: 'Retry 4 (out of memory)', bar: true },
    { title: 'QC reviewed', sev: 'warn', detail: 'P25004: dirty blank H12, column 7 low', action: 'Review P25004' },
    { title: 'Sent to ENA', sev: 'todo', detail: 'After QC is signed off', backend: 'QC sign-off' }
  ];
  const next = steps.find((s) => s.primary)!;
  const seg = [
    { n: masked, c: STATUS.pass, label: 'done' },
    { n: running, c: STATUS.run, label: 'running' },
    { n: failed, c: STATUS.fail, label: 'failed' }
  ];
</script>

<Caption
  what="Next steps: where the run stands, and the one thing to do at each step."
  feeds="…/completion (demux_state, sample buckets), …/work-ticket/summary, read_metrics ENA counts"
/>

<div class="space-y-4">
  <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
    <h2 class="text-lg font-semibold text-gray-900">Next: {next.action?.toLowerCase()} for P25005</h2>
    <p class="text-sm text-gray-500"><span class="font-mono text-gray-700">{RUN.name}</span> · {RUN.instrument}</p>
  </div>

  <Card bodyClass="">
    <ol class="py-2">
      {#each steps as s, i (s.title)}
        <li class="relative flex gap-3 px-4 py-3 sm:gap-4 sm:px-6">
          {#if i < steps.length - 1}<span class="absolute top-9 bottom-0 left-[1.6rem] w-px bg-gray-200 sm:left-[2.1rem]" aria-hidden="true"></span>{/if}
          <span class="relative mt-0.5">
            {#if s.sev === 'todo'}
              <svg width="20" height="20" viewBox="0 0 16 16" role="img" aria-label="Not started"><circle cx="8" cy="8" r="7" fill="white" stroke="#d1d5db" stroke-width="2" /></svg>
            {:else}<RunSevIcon sev={s.sev} size={20} />{/if}
          </span>
          <div class="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
            <div class="min-w-0 flex-1">
              <p class="flex flex-wrap items-center gap-2 text-sm font-semibold {s.sev === 'todo' ? 'text-gray-500' : 'text-gray-900'}">
                {s.title}{#if s.backend}<RunNeedsBackend what={s.backend} />{/if}
              </p>
              <p class="mt-0.5 text-sm text-gray-600">{s.detail}</p>
              {#if s.bar}
                <div class="mt-2 flex h-1.5 max-w-sm gap-0.5" role="img" aria-label="{masked} done, {running} running, {failed} failed">
                  {#each seg as g (g.label)}<span class="h-full first:rounded-l-full last:rounded-r-full" style="flex:{g.n} 0 0;background:{g.c}"></span>{/each}
                </div>
                <p class="mt-1 flex gap-3 text-xs text-gray-500 tabular-nums">
                  {#each seg as g (g.label)}<span><span class="mr-1 inline-block size-2 rounded-full align-middle" style="background:{g.c}"></span>{g.n} {g.label}</span>{/each}
                </p>
              {/if}
            </div>
            {#if s.action}
              <Button size="xs" variant={s.primary ? 'primary' : 'secondary'} class="self-start">{s.action}</Button>
            {/if}
          </div>
        </li>
      {/each}
    </ol>
  </Card>
</div>
