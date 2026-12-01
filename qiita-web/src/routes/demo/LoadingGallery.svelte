<script lang="ts">
  // Ways a row's name can arrive after its idxs: the same fake lookups, replayed
  // through each variant side by side, at a chosen lookup speed.
  import { cubicIn, cubicOut } from 'svelte/easing';
  import { blur, fade, fly } from 'svelte/transition';
  import Button from '$lib/ui/Button.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Toggle from '$lib/ui/Toggle.svelte';

  const ROWS = [
    { name: '16S amplicon sequence analysis of human gut microbiome in Iwaki', idx: 'prep_sample 25535' },
    { name: 'Minderoo - ocean water', idx: 'prep_sample 30507' },
    { name: 'PRJDB42707:illumina', idx: 'pool 25001 · run 1' },
    { name: 'gg2-mini 2024.09', idx: 'reference 2' },
    { name: 'silva-88-otus 1', idx: 'reference 1' }
  ];
  const SPEEDS = [
    { label: 'Cached', range: [0, 0] },
    { label: 'Fast', range: [40, 160] },
    { label: 'Typical', range: [150, 900] },
    { label: 'Slow', range: [900, 2500] }
  ];
  let speed = $state(2);
  let loop = $state(true);
  // How long the finished table holds before the loop starts it again.
  const HOLD = 1500;

  // When each row's name arrives (ms after start), and which have.
  let done = $state<boolean[]>(ROWS.map(() => false));
  let all = $state(false);
  let slow = $state(false);
  let timers: ReturnType<typeof setTimeout>[] = [];

  // Batched: hold the names until every one is in, or this long.
  const BATCH_WAIT = 700;
  // Delayed skeleton: show nothing for this long, so fast lookups never flash one.
  const SKELETON_AFTER = 250;

  function replay() {
    for (const t of timers) clearTimeout(t);
    timers = [];
    done = ROWS.map(() => false);
    all = false;
    slow = false;
    const [lo, hi] = SPEEDS[speed].range;
    const at = ROWS.map(() => lo + Math.random() * (hi - lo));
    if (loop) timers.push(setTimeout(replay, Math.max(...at) + HOLD));
    if (hi === 0) {
      done = ROWS.map(() => true);
      all = true;
      return;
    }
    at.forEach((ms, i) => timers.push(setTimeout(() => (done[i] = true), ms)));
    timers.push(setTimeout(() => (all = true), Math.min(Math.max(...at), BATCH_WAIT)));
    timers.push(setTimeout(() => (slow = true), SKELETON_AFTER));
  }
  $effect(() => {
    void speed;
    void loop;
    replay();
    return () => timers.forEach(clearTimeout);
  });

  const VARIANTS = [
    { id: 'swap', title: 'Swap', note: 'No reserve: idxs, then name over idxs. Rows grow.' },
    { id: 'fade', title: 'Fade (current)', note: 'Both lines reserved; the name fades in over an empty line.' },
    { id: 'skeleton', title: 'Skeleton', note: 'A gray bar holds the name line, then crossfades to it.' },
    { id: 'late', title: 'Late skeleton', note: `Blank for ${SKELETON_AFTER}ms, then a bar; names that beat it just appear.` },
    { id: 'crossfade', title: 'Idxs → name', note: 'The idxs hold the top line, then crossfade into the name; the idx line fades in below.' },
    { id: 'blur', title: 'Blur in', note: 'The name sharpens into place.' },
    { id: 'rise', title: 'Rise', note: 'The name rises into a clipped line, like a ticker.' },
    { id: 'batch', title: 'Batched', note: `Every name lands at once (waits up to ${BATCH_WAIT}ms); stragglers fade in after.` },
    { id: 'droprise', title: 'Drop & rise', note: 'The idxs sink and fade as a group; then name and idxs rise into place together.' },
    { id: 'droprise-batch', title: 'Drop & rise, batched', note: 'The same, with every row swapping at once.' }
  ] as const;
</script>

{#snippet idxLine(text: string)}<span class="block h-4 truncate text-xs text-gray-500">{text}</span>{/snippet}
{#snippet nameText(text: string)}<span class="text-teal-700">{text}</span>{/snippet}
{#snippet bar()}<span class="inline-block h-3 w-40 animate-pulse rounded bg-gray-200 align-middle"></span>{/snippet}

{#snippet cell(v: (typeof VARIANTS)[number]['id'], r: (typeof ROWS)[number], ok: boolean)}
  {#if v === 'swap'}
    {#if ok}<span class="block truncate">{@render nameText(r.name)}</span>{@render idxLine(r.idx)}{:else}<span class="block">{r.idx}</span>{/if}
  {:else if v === 'fade'}
    <span class="block h-5 truncate">{#if ok}<span in:fade={{ duration: 180 }}>{@render nameText(r.name)}</span>{/if}</span>
    {@render idxLine(r.idx)}
  {:else if v === 'skeleton'}
    <span class="grid h-5 truncate">
      {#if ok}<span class="truncate [grid-area:1/1]" in:fade={{ duration: 200 }}>{@render nameText(r.name)}</span>
      {:else}<span class="[grid-area:1/1]" out:fade={{ duration: 200 }}>{@render bar()}</span>{/if}
    </span>
    {@render idxLine(r.idx)}
  {:else if v === 'late'}
    <span class="grid h-5 truncate">
      {#if ok}<span class="truncate [grid-area:1/1]" in:fade={{ duration: slow ? 200 : 0 }}>{@render nameText(r.name)}</span>
      {:else if slow}<span class="[grid-area:1/1]" in:fade={{ duration: 150 }} out:fade={{ duration: 200 }}>{@render bar()}</span>{/if}
    </span>
    {@render idxLine(r.idx)}
  {:else if v === 'crossfade'}
    <span class="grid h-5">
      {#if ok}<span class="truncate [grid-area:1/1]" in:fade={{ duration: 220 }}>{@render nameText(r.name)}</span>
      {:else}<span class="truncate [grid-area:1/1]" out:fade={{ duration: 220 }}>{r.idx}</span>{/if}
    </span>
    <span class="block h-4">{#if ok}<span in:fade={{ duration: 220, delay: 80 }}>{@render idxLine(r.idx)}</span>{/if}</span>
  {:else if v === 'blur'}
    <span class="block h-5 truncate">{#if ok}<span class="inline-block" in:blur={{ amount: 4, duration: 260 }}>{@render nameText(r.name)}</span>{/if}</span>
    {@render idxLine(r.idx)}
  {:else if v === 'rise'}
    <span class="block h-5 overflow-hidden">{#if ok}<span class="block truncate" in:fly={{ y: 14, duration: 260, opacity: 1 }}>{@render nameText(r.name)}</span>{/if}</span>
    {@render idxLine(r.idx)}
  {:else if v === 'batch'}
    <span class="block h-5 truncate">{#if ok && all}<span in:fade={{ duration: 200 }}>{@render nameText(r.name)}</span>{/if}</span>
    {@render idxLine(r.idx)}
  {:else if v === 'droprise' || v === 'droprise-batch'}
    {@const swapped = ok && (v === 'droprise' || all)}
    <!-- Both states stack in one fixed box, so the swap moves nothing around it. -->
    <span class="grid h-9 overflow-hidden">
      {#if swapped}
        <span class="min-w-0 [grid-area:1/1]" in:fly={{ y: 6, duration: 200, delay: 140, easing: cubicOut }}>
          <span class="block h-5 truncate">{@render nameText(r.name)}</span>
          {@render idxLine(r.idx)}
        </span>
      {:else}
        <span class="min-w-0 [grid-area:1/1]" out:fly={{ y: 6, duration: 140, easing: cubicIn }}>
          <span class="block h-5 truncate">{r.idx}</span>
        </span>
      {/if}
    </span>
  {/if}
{/snippet}

<div class="mb-4 flex flex-wrap items-center gap-3">
  <SegmentedControl label="Lookup speed" bind:value={speed} options={SPEEDS.map((s, value) => ({ value, label: s.label }))} />
  <Toggle bind:checked={loop} label="Loop" />
  <Button variant="outline" onclick={replay}>Replay</Button>
  <span class="text-xs text-gray-500">Each lookup lands at a random time in the chosen range.</span>
</div>

<div class="grid gap-4 lg:grid-cols-2">
  {#each VARIANTS as v (v.id)}
    <Card title={v.title} bodyClass="">
      <p class="px-4 pt-3 text-xs text-gray-500 sm:px-6">{v.note}</p>
      <table class="mt-2 w-full text-sm">
        <tbody class="divide-y divide-gray-100">
          {#each ROWS as r, i (r.idx)}
            <tr>
              <td class="w-16 py-2 pl-4 align-top text-teal-700 sm:pl-6">#{10 - i}</td>
              <td class="max-w-0 py-2 pr-4 align-top sm:pr-6">{@render cell(v.id, r, done[i])}</td>
              <td class="w-24 py-2 pr-4 align-top text-gray-500 sm:pr-6">you</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </Card>
  {/each}
</div>
