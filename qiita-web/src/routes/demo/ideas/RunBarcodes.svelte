<script lang="ts">
  // Barcodes: where the run's reads went (each pool, or unassigned), and the top
  // barcodes no sheet claimed, with a guess at whose they are. The demux's
  // "Top Unknown Barcodes", read for the tech.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Caption from './Caption.svelte';
  import RunNeedsBackend from './RunNeedsBackend.svelte';
  import RunSevIcon from './RunSevIcon.svelte';
  import { CAT, POOLS, TOTAL_RAW, UNASSIGNED, UNKNOWN_BARCODES, compactN, fmt, pct } from './run.data';

  const GRAY = '#9ca3af';
  const parts = [
    ...POOLS.map((p, i) => ({ name: p.name, reads: p.samples.reduce((a, s) => a + s.raw, 0), color: CAT[i] })),
    { name: 'Unassigned', reads: UNASSIGNED, color: GRAY }
  ];
  const share = UNASSIGNED / TOTAL_RAW;
  const top = UNKNOWN_BARCODES[0].reads;
  const flagged = UNKNOWN_BARCODES.filter((b) => b.sev === 'fail');
  const flaggedReads = flagged.reduce((a, b) => a + b.reads, 0);
  let hover = $state<string | null>(null);
</script>

<Caption
  what="Barcodes: where the reads went, and whose barcodes the unassigned ones are."
  feeds="demux stats + top unknown barcodes per run (not stored yet)"
/>

<div class="space-y-4">
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
    <RunSevIcon sev={share > 0.05 ? 'warn' : 'pass'} size={20} />
    <h2 class="text-lg font-semibold text-gray-900">{pct(share)} of reads unassigned</h2>
    <span class="text-sm text-gray-500">aim for under 5%</span>
    <RunNeedsBackend what="demux stats" />
  </div>

  <Card title="Reads by pool">
    <div class="relative">
      <div class="flex h-6 gap-0.5" role="img" aria-label="Share of the run's reads per pool and unassigned">
        {#each parts as p (p.name)}
          <div
            role="presentation"
            title="{p.name}: {pct(p.reads / TOTAL_RAW)}"
            class="h-full first:rounded-l last:rounded-r"
            style="flex:{p.reads} 0 0;background:{p.color};opacity:{hover && hover !== p.name ? 0.35 : 1}"
            onpointerenter={() => (hover = p.name)}
            onpointerleave={() => (hover = null)}
          ></div>
        {/each}
      </div>
    </div>
    <ul class="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:flex sm:flex-wrap sm:gap-x-6">
      {#each parts as p (p.name)}
        <li class="flex items-center gap-1.5 {hover && hover !== p.name ? 'opacity-50' : ''}">
          <span class="size-2.5 shrink-0 rounded-sm" style="background:{p.color}"></span>
          <span class="font-mono text-gray-700">{p.name}</span>
          <span class="text-gray-900 tabular-nums">{pct(p.reads / TOTAL_RAW)}</span>
          <span class="text-gray-400 tabular-nums">{compactN(p.reads)}</span>
        </li>
      {/each}
    </ul>
  </Card>

  <Card title="Top unassigned barcodes" bodyClass="">
    <div class="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-gray-100 bg-red-50/60 px-4 py-3 sm:px-6">
      <RunSevIcon sev="fail" size={16} />
      <p class="min-w-0 flex-1 text-sm text-gray-800">
        P25005 B6–B11 are in the sheet reverse-complemented ({compactN(flaggedReads)} reads lost). Fix the sheet, then re-demux.
      </p>
      <Button size="xs" variant="primary">Open P25005 sheet</Button>
    </div>
    <table class="w-full text-sm">
      <thead>
        <tr class="text-left text-xs text-gray-500">
          <th class="px-4 py-2 font-medium sm:px-6">Barcode</th>
          <th class="px-2 py-2 text-right font-medium">Reads</th>
          <th class="hidden w-1/4 px-2 py-2 font-medium sm:table-cell"><span class="sr-only">Share</span></th>
          <th class="px-4 py-2 font-medium sm:px-6">Likely</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-gray-100">
        {#each UNKNOWN_BARCODES as b (b.seq)}
          <tr>
            <td class="px-4 py-1.5 font-mono text-xs text-gray-900 sm:px-6">{b.seq}</td>
            <td class="px-2 py-1.5 text-right text-xs text-gray-700 tabular-nums" title={fmt(b.reads)}>{compactN(b.reads)}</td>
            <td class="hidden px-2 py-1.5 sm:table-cell">
              <div class="h-2 rounded-r-sm bg-gray-300" style="width:{(b.reads / top) * 100}%"></div>
            </td>
            <td class="px-4 py-1.5 text-xs sm:px-6 {b.sev === 'fail' ? 'text-red-700' : 'text-gray-500'}">{b.hint}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </Card>
</div>
