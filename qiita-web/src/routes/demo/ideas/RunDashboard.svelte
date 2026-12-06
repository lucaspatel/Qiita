<script lang="ts">
  // Run summary: is this run OK? The instrument's numbers on top (as BaseSpace shows
  // them), then one line per pool with its verdict and reads per sample.
  import Card from '$lib/ui/Card.svelte';
  import Caption from './Caption.svelte';
  import RunNeedsBackend from './RunNeedsBackend.svelte';
  import RunSevIcon from './RunSevIcon.svelte';
  import RunStrip from './RunStrip.svelte';
  import { CAT, INK, POOLS, RUN, TOTAL_RAW, UNASSIGNED, compactN, pct, verdict, type Sev } from './run.data';

  const rows = POOLS.map((p) => ({ p, v: verdict(p), wells: p.samples.length }));
  const bad = rows.filter((r) => r.v.sev === 'fail' || r.v.sev === 'warn').length;
  const passing = POOLS.reduce((a, p) => a + p.samples.reduce((b, s) => b + s.passing, 0), 0) / (TOTAL_RAW - UNASSIGNED);
  const unassigned = UNASSIGNED / TOTAL_RAW;

  const tiles: { label: string; value: string; sev?: Sev; note: string; backend?: string }[] = [
    { label: 'Reads', value: compactN(TOTAL_RAW), note: RUN.cycles },
    { label: '≥ Q30', value: pct(RUN.q30), sev: RUN.q30 >= 0.8 ? 'pass' : 'warn', note: 'aim ≥ 80%', backend: 'InterOp' },
    { label: 'Passing QC', value: pct(passing), sev: passing >= 0.8 ? 'pass' : 'warn', note: 'aim ≥ 80%' },
    { label: 'Unassigned', value: pct(unassigned), sev: unassigned > 0.05 ? 'warn' : 'pass', note: 'aim < 5%', backend: 'demux stats' }
  ];
  const TONE: Record<Sev, string> = { pass: 'text-gray-900', warn: 'text-amber-700', fail: 'text-red-700', run: 'text-blue-700' };
  const VTONE: Record<Sev, string> = { ...TONE, pass: 'text-green-700' };
</script>

<Caption
  what="Run summary: is this run OK, and which pool isn't?"
  feeds="GET /sequencing-run/{'{r}'} + …/sequenced-sample/list + …/completion; Q30 & unassigned need InterOp / demux stats"
/>

<div class="space-y-4">
  <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
    <div class="flex items-center gap-2">
      <RunSevIcon sev={bad ? 'fail' : 'pass'} size={20} />
      <h2 class="text-lg font-semibold text-gray-900">{bad ? `${bad} of ${rows.length} pools need a look` : 'All pools OK'}</h2>
    </div>
    <p class="text-sm text-gray-500"><span class="font-mono text-gray-700">{RUN.name}</span> · {RUN.instrument} · {RUN.date}</p>
  </div>

  <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
    {#each tiles as t (t.label)}
      <div class="rounded-lg bg-white px-4 py-3 shadow-sm ring-1 ring-gray-200">
        <p class="truncate text-xs font-medium text-gray-500">{t.label}</p>
        <p class="mt-1 flex items-center gap-1.5 text-2xl font-semibold tracking-tight tabular-nums {TONE[t.sev ?? 'pass']}">
          {t.value}{#if t.sev === 'warn'}<RunSevIcon sev="warn" size={14} />{/if}
        </p>
        <div class="flex items-center justify-between gap-2">
          <p class="truncate text-xs text-gray-500">{t.note}</p>
          {#if t.backend}<RunNeedsBackend what={t.backend} />{/if}
        </div>
      </div>
    {/each}
  </div>

  <Card title="Pools" bodyClass="">
    {#snippet actions()}
      <span class="flex items-center gap-3 text-xs text-gray-500">
        <span class="flex items-center gap-1"><svg width="8" height="8" aria-hidden="true"><circle cx="4" cy="4" r="3" fill={CAT[0]} fill-opacity="0.6" /></svg>sample</span>
        <span class="flex items-center gap-1"><svg width="8" height="8" aria-hidden="true"><circle cx="4" cy="4" r="3" fill={CAT[1]} /></svg>blank</span>
        <span class="flex items-center gap-1"><svg width="3" height="10" aria-hidden="true"><line x1="1.5" x2="1.5" y1="0" y2="10" stroke={INK.ref} stroke-width="1.5" /></svg>median</span>
      </span>
    {/snippet}
    <ul class="divide-y divide-gray-100">
      <li class="hidden px-4 pt-2 sm:grid sm:grid-cols-[11rem_minmax(0,1fr)_15rem] sm:gap-4 sm:px-6" aria-hidden="true">
        <span></span>
        <div><RunStrip samples={[]} axis /></div>
        <span class="text-[10px] text-gray-400">reads passing QC per well</span>
      </li>
      {#each rows as { p, v, wells } (p.name)}
        <li class="grid gap-x-4 gap-y-1.5 px-4 py-3 sm:grid-cols-[11rem_minmax(0,1fr)_15rem] sm:items-center sm:px-6">
          <div class="flex min-w-0 items-center gap-2">
            <RunSevIcon sev={v.sev} />
            <div class="min-w-0">
              <a href="#{p.name}" class="font-mono text-sm font-medium text-teal-700 hover:underline">{p.name}</a>
              <p class="truncate text-xs text-gray-500">{p.study} · {wells}</p>
            </div>
            <span class="ml-auto text-xs font-medium sm:hidden {VTONE[v.sev]}">{v.label}</span>
          </div>
          <div class="min-w-0">
            <RunStrip samples={p.samples} />
            <div class="sm:hidden"><RunStrip samples={[]} axis /></div>
          </div>
          <div class="min-w-0 text-sm">
            <p class="hidden font-medium sm:block {VTONE[v.sev]}">{v.label}</p>
            <p class="text-xs text-gray-600">{v.reason}</p>
          </div>
        </li>
      {/each}
    </ul>
  </Card>
</div>
