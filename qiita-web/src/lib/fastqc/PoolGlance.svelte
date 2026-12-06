<script lang="ts">
  // A pool at a glance: sample and blank counts, the samples' median reads and the
  // blanks' share of it, reads per sample, and the samples worth a look.
  import Card from '$lib/ui/Card.svelte';
  import StatTile from '$lib/ui/StatTile.svelte';
  import { compact } from '$lib/runs';
  import ReadsPerSample from './ReadsPerSample.svelte';
  import { LOOK_SHARE, glance, type Dot } from './report';

  let { dots, what, unit, missing, href }: { dots: Dot[]; what: string; unit: string; missing: number; href: (item: string) => string } = $props();

  const g = $derived(glance(dots));
  const SHOW = 6;
  let all = $state(false);
</script>

<div class="grid grid-cols-3 gap-3">
  <StatTile label="Samples" value={g.samples.toLocaleString('en')} note={g.blanks ? `+ ${g.blanks} blanks` : 'no blanks'} />
  <StatTile label="Median reads" value={g.median == null ? '—' : compact(g.median)} note="per sample" />
  <StatTile
    label="Blank reads"
    value={g.blankShare == null ? '—' : `${(g.blankShare * 100).toFixed(1)}%`}
    note={g.blankShare == null ? 'no blanks' : g.blankShare > LOOK_SHARE ? 'of samples’, high' : 'of samples’'}
    tone={g.blankShare != null && g.blankShare > LOOK_SHARE ? 'warn' : undefined}
  />
</div>

<Card title={what}>
  {#if dots.length}
    <ReadsPerSample {dots} median={g.median} label="{what}, log scale" />
  {:else}
    <p class="text-sm text-gray-500">No read counts yet.</p>
  {/if}
  {#if missing}<p class="mt-2 text-xs text-gray-500">{missing} without a count.</p>{/if}
</Card>

{#if g.look.length}
  <Card title="Worth a look ({g.look.length})" bodyClass="">
    <ul class="divide-y divide-gray-100 text-sm">
      {#each all ? g.look : g.look.slice(0, SHOW) as l (l.item)}
        <li class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 sm:grid-cols-[14rem_1fr] sm:px-6">
          <div class="min-w-0">
            <a href={href(l.item)} class="block truncate font-mono text-xs text-teal-700 hover:underline">{l.item}</a>
            <p class="text-xs text-gray-500">
              {l.blank ? 'blank · ' : ''}<span class="tabular-nums">{l.reads.toLocaleString('en')}</span> {unit}
            </p>
          </div>
          <span class="shrink-0 text-xs {l.why === 'Low reads' ? 'text-gray-600' : 'text-red-700'}">{l.why}</span>
        </li>
      {/each}
    </ul>
    {#if g.look.length > SHOW}
      <button type="button" class="w-full border-t border-gray-100 px-4 py-2 text-left text-xs font-medium text-teal-700 hover:bg-gray-50 sm:px-6" onclick={() => (all = !all)}>
        {all ? 'Show fewer' : `Show all ${g.look.length}`}
      </button>
    {/if}
  </Card>
{/if}
