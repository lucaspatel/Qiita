<script lang="ts">
  // The real Load-a-run modal against a mocked server (./server.svelte.ts): pick where to
  // start and how the server behaves, then click through the modal. `?frame=1` is the
  // modal alone, for the phone-width frame.
  import { onDestroy, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import LoadRunModal from '$lib/ui/LoadRunModal.svelte';
  import { DEFAULT_KNOBS, install, knobs, loadingSince, log, reset, uninstall, type Knobs } from './server.svelte';
  import { POOL_IDX, RUN_IDX, STUDY, sheetText, FILE_NAMES, type SheetVariant } from './data';

  type Start = { drop?: SheetVariant | 'user'; track?: number; pool?: number };
  type Scenario = { id: string; label: string; knobs?: Partial<Knobs>; start?: Start };
  const D: Start = { drop: 'v1' };
  const TRACK = (ms: number): Start => ({ track: ms });
  const GROUPS: [string, Scenario[]][] = [
    [
      'Sheet',
      [
        { id: 'empty', label: 'Empty (drop zone)', start: {} },
        { id: 'reading', label: 'Reading…', knobs: { sheet: 'reading' }, start: { drop: 'user' } },
        { id: 'v1', label: 'Amplicon v1', start: D },
        { id: 'v2', label: 'Amplicon v2 (well_id_384)', start: { drop: 'v2' } },
        { id: 'refused', label: 'Refused: missing columns', knobs: { sheet: 'refused' }, start: { drop: 'user' } },
        { id: 'unrecognized', label: 'Not a pre-prep sheet', knobs: { sheet: 'unrecognized' }, start: { drop: 'user' } },
        { id: 'barcodes', label: 'Barcodes clash', start: { drop: 'badBarcodes' } }
      ]
    ],
    [
      'Study',
      [{ id: 'unnamed', label: 'Study not named: pick it', knobs: { studyNamed: false }, start: D }]
    ],
    [
      'Presubmit',
      [
        { id: 'pre-ok', label: 'OK: 60 blanks made', start: D },
        { id: 'pre-warn', label: 'OK with warnings', knobs: { presubmit: 'warnings' }, start: D },
        { id: 'pre-refused', label: 'Refused: problems', knobs: { presubmit: 'refused' }, start: D },
        { id: 'pre-noname', label: 'No sample_name field', knobs: { presubmit: 'noSampleName' }, start: D },
        { id: 'pre-busy', label: '503, then OK on retry', knobs: { presubmit: 'busyThenOk' }, start: D },
        { id: 'pre-500', label: '500', knobs: { presubmit: 'error500' }, start: D },
        { id: 'pre-timeout', label: 'Times out', knobs: { presubmit: 'timeout' }, start: D },
        { id: 'pre-slow', label: 'Slow server', knobs: { latency: 'slow' }, start: D }
      ]
    ],
    [
      'Run',
      [
        { id: 'run-empty', label: 'Run ID empty', knobs: { runIdOnSheet: 'no' }, start: D },
        { id: 'run-suffix', label: 'Not found (_1 suffix)', knobs: { runIdOnSheet: 'suffix' }, start: D },
        { id: 'run-found', label: 'Found, new', start: D },
        { id: 'run-registered', label: 'Registered, other pool', knobs: { run: 'otherPool' }, start: D },
        { id: 'run-overlap', label: 'Second sheet: overlap', knobs: { run: 'loaded' }, start: { drop: 'repool' } }
      ]
    ],
    [
      'Pool',
      [
        { id: 'pool-loaded', label: 'Already loaded', knobs: { run: 'loaded' }, start: D },
        { id: 'pool-loading', label: 'Loading now', knobs: { run: 'loading' }, start: D },
        { id: 'pool-failed', label: 'Last load: 3 failed', knobs: { run: 'failed' }, start: D },
        { id: 'pool-jobfailed', label: 'Load failed', knobs: { run: 'loaded', progress: 'jobFailed' }, start: D },
        { id: 'pool-partial', label: 'Stopped after 40', knobs: { run: 'partial' }, start: D }
      ]
    ],
    [
      'Load (click Load)',
      [
        { id: 'load-ok', label: 'OK, then progress', start: D },
        { id: 'load-40', label: 'Sample 40 fails', knobs: { load: 'failAt40' }, start: D },
        { id: 'load-409', label: '409 already started', knobs: { load: 'conflict409' }, start: D },
        { id: 'load-timeout', label: 'Submit times out', knobs: { load: 'timeout' }, start: D },
        { id: 'load-slow', label: 'Slow server', knobs: { latency: 'slow' }, start: D }
      ]
    ],
    [
      'Following a load',
      [
        { id: 'f-0', label: 'Just started', start: TRACK(0) },
        { id: 'f-40', label: '40 of 96', start: TRACK(6_000) },
        { id: 'f-some', label: 'Done, 3 failed', knobs: { progress: 'someFailed', asv: 'none' }, start: TRACK(3_600_000) },
        { id: 'f-failed', label: 'Job failed', knobs: { progress: 'jobFailed' }, start: TRACK(3_600_000) },
        { id: 'f-cancelled', label: 'Cancelled', knobs: { progress: 'cancelled' }, start: TRACK(3_600_000) },
        { id: 'f-old', label: 'Old server (no ingest_*)', knobs: { progress: 'oldServer' }, start: TRACK(20_000) },
        { id: 'f-asv-run', label: 'ASVs running', knobs: { asv: 'running' }, start: TRACK(12_000) },
        { id: 'f-asv-failed', label: 'ASVs failed', knobs: { asv: 'failed' }, start: TRACK(3_600_000) },
        { id: 'f-asv-nostart', label: 'ASVs didn’t start', knobs: { asv: 'didntStart' }, start: TRACK(3_600_000) },
        { id: 'f-done', label: 'Done, per-sample results', start: TRACK(3_600_000) },
        { id: 'f-mismatch', label: 'Link to the wrong pool', start: { track: 3_600_000, pool: 99 } }
      ]
    ],
    ['Network', [{ id: 'down', label: 'Network down', knobs: { network: 'down' }, start: D }]]
  ];
  const ALL = GROUPS.flatMap(([, s]) => s);

  const KNOB_CHOICES: { [K in keyof Knobs]: Knobs[K][] } = {
    latency: ['fast', 'normal', 'slow'],
    network: ['up', 'down'],
    sheet: ['v1', 'v2', 'repool', 'badBarcodes', 'refused', 'unrecognized', 'reading'],
    runIdOnSheet: ['yes', 'no', 'suffix'],
    studyNamed: [true, false],
    presubmit: ['ok', 'warnings', 'refused', 'noSampleName', 'busyThenOk', 'error500', 'timeout'],
    run: ['new', 'otherPool', 'loaded', 'loading', 'failed', 'partial'],
    load: ['ok', 'failAt40', 'conflict409', 'timeout'],
    progress: ['advance', 'someFailed', 'jobFailed', 'cancelled', 'oldServer'],
    asv: ['completed', 'running', 'failed', 'didntStart', 'none']
  };
  const KNOB_HINT: Partial<Record<keyof Knobs, string>> = {
    sheet: 'a file you drop',
    run: 'what the run holds at start',
    progress: 'how a load goes',
    asv: 'the ASV follow-on'
  };

  // The frame reads its scenario and knobs from its URL once.
  const frame = page.url.searchParams.get('frame') === '1';
  let current = $state(page.url.searchParams.get('s') ?? 'v1');
  if (frame) {
    try {
      Object.assign(knobs, JSON.parse(page.url.searchParams.get('k') ?? '{}'));
    } catch {
      /* the defaults */
    }
  }
  install();
  onDestroy(uninstall);

  let nonce = $state(0);
  let phone = $state(false);
  let panelOpen = $state(true);
  const open = $derived(page.url.searchParams.get('load') === 'run');

  function setOpen(on: boolean) {
    const u = new URL(page.url);
    if (on) u.searchParams.set('load', 'run');
    else for (const k of ['load', 'run', 'pool', 'study']) u.searchParams.delete(k);
    goto(u.pathname + u.search, { replaceState: true, keepFocus: true, noScroll: true });
  }
  const trackQuery = (pool = POOL_IDX) => `&run=${RUN_IDX}&pool=${pool}&study=${STUDY.study_idx}`;

  /** Start a scenario: the server as it says, the modal fresh, and its first move made. */
  async function start(id: string, keepKnobs = false) {
    const s = ALL.find((x) => x.id === id) ?? ALL[0];
    current = s.id;
    if (!keepKnobs) Object.assign(knobs, DEFAULT_KNOBS, s.knobs ?? {});
    const st = s.start ?? {};
    reset();
    if (st.track != null) loadingSince(st.track);
    log.length = 0;
    const q = `?load=run${st.track != null ? trackQuery(st.pool) : ''}`;
    await goto(q, { replaceState: true, keepFocus: true, noScroll: true });
    nonce++;
    if (phone && !frame) return;
    if (st.drop) {
      await tick();
      drop(st.drop === 'user' ? 'v1' : st.drop, st.drop === 'user');
    }
  }

  /** Drop a sheet into the open modal, as a tech would. `asKnob`: a file without the
   *  demo's header, read as the server's sheet knob says. */
  async function drop(v: SheetVariant, asKnob = false) {
    for (let i = 0; i < 40; i++) {
      const input = document.querySelector<HTMLInputElement>('[role=dialog] input[type=file]');
      if (input) {
        const n = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        const text = asKnob ? sheetText(v, n).split('\n').slice(1).join('\n') + `\n# ${n}` : sheetText(v, n);
        const dt = new DataTransfer();
        dt.items.add(new File([text], FILE_NAMES[v], { type: 'text/plain' }));
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  // Start the first scenario once.
  start(page.url.searchParams.get('s') ?? 'v1', frame);

  const frameSrc = $derived(`/demo/load-run?frame=1&s=${current}&k=${encodeURIComponent(JSON.stringify(knobs))}&n=${nonce}`);
</script>

{#if frame}
  {#if open}{#key nonce}<LoadRunModal bind:open={() => open, setOpen} />{/key}{/if}
{:else}
  <h1 class="text-lg font-semibold text-gray-900">Load a run — mocked</h1>
  <p class="text-sm text-gray-500">Pick a start on the left; the modal runs against a fake server.</p>
  {#if !open}
    <button class="mt-4 rounded border border-gray-300 px-3 py-1 text-sm" onclick={() => start(current)}>Open the modal</button>
  {/if}

  <!-- A transformed box holds the modal's fixed overlay, so it centers beside the panel. -->
  {#if open && !phone}
    <div class="fixed inset-y-0 right-0 z-50 transform-gpu {panelOpen ? 'left-[18.5rem]' : 'left-0'}">
      {#key nonce}<LoadRunModal bind:open={() => open, setOpen} />{/key}
    </div>
  {/if}

  {#if phone}
    <div class="fixed top-4 left-[19rem] z-[60] overflow-hidden rounded-[2rem] border-8 border-gray-800 bg-white shadow-2xl">
      {#key frameSrc}<iframe title="Phone width" src={frameSrc} class="block h-[780px] w-[390px]"></iframe>{/key}
    </div>
  {/if}

  <aside
    class="fixed top-2 bottom-2 left-2 z-[60] flex flex-col overflow-hidden rounded-lg border border-gray-300 bg-white text-xs shadow-xl {panelOpen ? 'w-72' : 'w-auto'}"
  >
    <div class="flex items-center gap-2 border-b border-gray-200 px-3 py-2">
      <span class="font-semibold text-gray-900">{panelOpen ? 'Load a run demo' : ''}</span>
      <button class="ml-auto text-gray-500 hover:text-gray-900" onclick={() => (panelOpen = !panelOpen)}>{panelOpen ? 'Hide' : 'Demo'}</button>
    </div>
    {#if panelOpen}
      <div class="flex flex-wrap gap-1 border-b border-gray-200 px-3 py-2">
        <button class="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-50" onclick={() => start(current, true)}>Restart</button>
        <button class="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-50" onclick={() => drop('v1')}>Drop v1</button>
        <button class="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-50" onclick={() => drop('repool')}>Drop repool</button>
        <button class="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-50" onclick={() => goto(`?load=run${trackQuery()}`, { replaceState: true })}
          >Reopen ?load=run</button
        >
        <label class="flex items-center gap-1 px-1"><input type="checkbox" bind:checked={phone} /> Phone</label>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {#each GROUPS as [group, list] (group)}
          <p class="mt-2 mb-1 font-semibold text-gray-500 uppercase first:mt-0">{group}</p>
          <div class="flex flex-wrap gap-1">
            {#each list as s (s.id)}
              <button
                class="rounded px-2 py-0.5 {current === s.id ? 'bg-teal-700 text-white' : 'bg-gray-100 text-gray-800 hover:bg-gray-200'}"
                onclick={() => start(s.id)}>{s.label}</button
              >
            {/each}
          </div>
        {/each}

        <p class="mt-4 mb-1 font-semibold text-gray-500 uppercase">Server</p>
        <div class="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1">
          {#each Object.keys(KNOB_CHOICES) as k (k)}
            {@const key = k as keyof Knobs}
            <label for="knob-{k}" class="text-gray-600" title={KNOB_HINT[key]}>{k}</label>
            <select
              id="knob-{k}"
              class="rounded border border-gray-300 px-1 py-0.5"
              value={String(knobs[key])}
              onchange={(e) => {
                const v = e.currentTarget.value;
                (knobs as Record<string, unknown>)[key] = v === 'true' ? true : v === 'false' ? false : v;
              }}
            >
              {#each KNOB_CHOICES[key] as c (String(c))}<option value={String(c)}>{String(c)}</option>{/each}
            </select>
          {/each}
        </div>
        <p class="mt-1 text-gray-400">Knobs apply to the next request; <em>run</em> on Restart.</p>

        <p class="mt-4 mb-1 font-semibold text-gray-500 uppercase">Requests</p>
        <ul class="space-y-0.5 font-mono text-[10px] text-gray-700">
          {#each log.slice(0, 25) as l, i (i)}
            <li class="truncate" title={l.what}>
              <span class={typeof l.status === 'number' && l.status >= 400 ? 'text-red-700' : l.status === 'net' ? 'text-amber-700' : 'text-gray-400'}
                >{l.status}</span
              >
              {l.ms}ms {l.what}
            </li>
          {:else}<li class="text-gray-400">none yet</li>{/each}
        </ul>
      </div>
    {/if}
  </aside>
{/if}
