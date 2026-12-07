<script lang="ts">
  // One sample's FastQC report: the module summary down the side (a select on a phone),
  // the chosen module beside it. Modules the stored report has no data for sit at the
  // bottom, grayed.
  import Card from '$lib/ui/Card.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Select from '$lib/ui/Select.svelte';
  import { cn } from '$lib/utils';
  import FqIcon from './FqIcon.svelte';
  import FqModule from './FqModule.svelte';
  import { MODULES, firstLook, type ClientMod, type GcRefs, mateCalls, type ModId, type Point, type QcReport, type View } from './report';

  let {
    item,
    tube,
    place = null,
    blank,
    report,
    point,
    view,
    refs,
    note = null
  }: {
    item: string;
    tube: string | null;
    /** Its sample plate and well. */
    place?: string | null;
    blank: boolean;
    report: QcReport;
    point: Point;
    view: View;
    refs: GcRefs | null;
    /** The sample's depth problem, in a line. */
    note?: string | null;
  } = $props();

  const start = $derived(firstLook(report, view, refs, blank));
  // Opens on the worst call; the mate and module are the reader's after that.
  let pick = $state<{ mate: 1 | 2; mod: ModId } | null>(null);
  const mate = $derived(pick?.mate ?? start.mate);
  const mod = $derived(pick?.mod ?? start.mod);
  const rep = $derived(mate === 2 && report.r2 ? report.r2 : report.r1);
  const calls = $derived(rep ? mateCalls(rep, refs, blank) : null);
  const cur = $derived(MODULES.find((m) => m.id === mod)!);
  const callOf = (id: ModId) => (calls && id in calls ? calls[id as keyof typeof calls] : null);
  const curCall = $derived(callOf(mod));
  const NB = 'Needs the QC report job extended.';
  const setMate = (m: 1 | 2) => (pick = { mate: m, mod });
  const setMod = (m: ModId) => (pick = { mate, mod: m });
</script>

{#snippet noData()}<span class="inline-block size-4 shrink-0 rounded-full border border-dashed border-gray-300" aria-hidden="true"></span>{/snippet}

<Card title="{place ? `${tube ?? item} · ${place}` : tube ? `${tube} · ${item}` : item}{blank ? ' · blank' : ''}">
  {#snippet actions()}
    {#if report.r2}
      <SegmentedControl
        label="Mate"
        size="xs"
        bind:value={() => mate, setMate}
        options={[
          { value: 1, label: 'R1' },
          { value: 2, label: 'R2' }
        ]}
      />
    {/if}
  {/snippet}
  {#if note}<p class="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{note}</p>{/if}
  {#if !rep || !calls}
    <p class="text-sm text-gray-500">No reads in this report.</p>
  {:else}
    <div class="grid gap-5 md:grid-cols-[15rem_minmax(0,1fr)]">
      <Select bind:value={() => mod, setMod} aria-label="Module" class="md:hidden">
        {#each MODULES as m (m.id)}
          {@const c = callOf(m.id)}
          <option value={m.id}>{c ? (c.sev === 'pass' ? '✓' : c.sev === 'warn' ? '!' : '✗') : '·'} {m.name}{m.client ? '' : ' (no data)'}</option>
        {/each}
      </Select>
      <nav aria-label="Modules" class="hidden md:block">
        <p class="mb-2 text-xs font-semibold text-gray-500">Summary</p>
        <ul class="space-y-0.5">
          {#each MODULES as m, i (m.id)}
            {@const c = callOf(m.id)}
            {#if !m.client && MODULES[i - 1]?.client}<li class="px-2 pt-3 pb-1 text-[11px] text-gray-500">No data yet</li>{/if}
            <li>
              <button
                type="button"
                aria-current={mod === m.id ? 'true' : undefined}
                onclick={() => setMod(m.id)}
                class={cn(
                  'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm',
                  mod === m.id ? 'bg-gray-100 text-gray-900' : m.client ? 'text-gray-700 hover:bg-gray-50' : 'text-gray-500 hover:bg-gray-50'
                )}
              >
                <span class="mt-0.5">
                  {#if c}<span class={c.expected ? 'opacity-35' : ''}><FqIcon sev={c.sev} /></span>{:else}{@render noData()}{/if}
                </span>
                <span class="min-w-0 leading-snug">
                  {m.name}
                  {#if c?.expected}<span class="block text-[10px] text-gray-500">expected for a blank</span>{/if}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      </nav>
      <section class="min-w-0" aria-label={cur.name}>
        <h4 class={cn('mb-2 flex items-center gap-2 text-sm font-semibold', cur.client ? 'text-gray-900' : 'text-gray-500')}>
          {#if curCall}<span class={curCall.expected ? 'opacity-35' : ''}><FqIcon sev={curCall.sev} /></span>{:else}{@render noData()}{/if}{cur.name}
        </h4>
        {#if cur.client}
          <FqModule id={cur.id as ClientMod} {rep} {item} {tube} {point} {refs} />
        {:else}
          <p class="text-sm text-gray-500">{NB}</p>
        {/if}
      </section>
    </div>
  {/if}
</Card>
