<script lang="ts">
  // Resequenced samples: biosamples sequenced in more than one run or pool, each
  // run's depth side by side, and whether the total still needs a top-up.
  import Badge from '$lib/ui/Badge.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Caption from './Caption.svelte';
  import { CAT, RESEQ, TOPUP_TARGET, compactN, fmt } from './data';

  const max = Math.max(...RESEQ.map((r) => r.total), TOPUP_TARGET) * 1.05;
  const short = RESEQ.filter((r) => r.total < TOPUP_TARGET).length;
  // A run keeps its color across rows: the newest run is the accent.
  const runs = [...new Set(RESEQ.flatMap((r) => r.seen.map((s) => s.run)))].sort();
  const runColor = Object.fromEntries(runs.map((r, i) => [r, CAT[(runs.length - 1 - i) % CAT.length]]));
</script>

<Caption what="Resequenced samples: one biosample's depth across runs, and which still need a top-up." feeds="GET /sequencing-run/{'{r}'}/sequenced-sample/list per run, grouped by biosample → sequencing_run, sequenced_pool, quality_filtered_read_count_r1r2" />

<Card title="Sequenced more than once ({RESEQ.length})" bodyClass="">
  {#snippet actions()}
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
      {#each runs as r (r)}<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-sm" style="background:{runColor[r]}"></span><span class="font-mono">{r}</span></span>{/each}
      <span class="inline-flex items-center gap-1.5"><span class="h-3 w-px bg-gray-900"></span>target {compactN(TOPUP_TARGET)}</span>
    </div>
  {/snippet}
  <div class="overflow-x-auto">
    <table class="w-full min-w-[40rem] text-sm">
      <thead class="text-left text-xs text-gray-500">
        <tr class="border-b border-gray-200">
          <th class="px-4 py-2 font-medium sm:px-6">BioSample</th>
          <th class="px-2 py-2 font-medium">Runs</th>
          <th class="w-[40%] px-2 py-2 font-medium">Reads passing QC</th>
          <th class="px-2 py-2 text-right font-medium">Total</th>
          <th class="px-4 py-2 font-medium sm:px-6"></th>
        </tr>
      </thead>
      <tbody class="divide-y divide-gray-100">
        {#each RESEQ as r (r.biosample)}
          <tr>
            <td class="px-4 py-2 sm:px-6">
              <div class="font-mono text-xs text-gray-900">{r.biosample}</div>
              <div class="font-mono text-xs text-gray-500">{r.sample}</div>
            </td>
            <td class="px-2 py-2 text-xs text-gray-600">
              {#each r.seen as s, i (i)}<div><span class="font-mono">{s.pool}</span> <span class="text-gray-400">{s.run}</span></div>{/each}
            </td>
            <td class="px-2 py-2">
              <div class="relative flex h-4 gap-0.5" title={r.seen.map((s) => `${s.run}: ${fmt(s.reads)}`).join(' · ')}>
                {#each r.seen as s, i (i)}
                  <div class="h-full first:rounded-l last:rounded-r" style="width:{(s.reads / max) * 100}%;background:{runColor[s.run]}"></div>
                {/each}
                <div class="absolute -top-0.5 -bottom-0.5 w-px bg-gray-900" style="left:{(TOPUP_TARGET / max) * 100}%"></div>
              </div>
              <div class="mt-1 text-xs text-gray-500 tabular-nums">{r.seen.map((s) => compactN(s.reads)).join(' + ')}</div>
            </td>
            <td class="px-2 py-2 text-right font-medium tabular-nums">{fmt(r.total)}</td>
            <td class="px-4 py-2 text-right sm:px-6">
              {#if r.total < TOPUP_TARGET}<Badge tone="amber">Top-up needed</Badge>{:else}<Badge tone="green">Enough</Badge>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <p class="border-t border-gray-100 px-4 py-2 text-xs text-gray-500 sm:px-6">{short} of {RESEQ.length} still under {fmt(TOPUP_TARGET)} reads in total.</p>
</Card>
