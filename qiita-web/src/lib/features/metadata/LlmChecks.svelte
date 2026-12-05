<script lang="ts">
  // The LLM checks' place in the findings band: running, or what they found, and what
  // each one sent to the endpoint — the exact payloads, as JSON.
  import type { CheckReport } from '$lib/llm/runner';
  import Modal from '$lib/ui/Modal.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';

  let { reports, running, found, endpoint }: { reports: CheckReport[]; running: boolean; found: number; endpoint: string } = $props();

  let open = $state(false);
  let focus = $state<string | null>(null);
  /** Open the sent payloads at one check's. */
  export function show(check: string | null = null) {
    focus = check;
    open = true;
  }

  const failed = $derived(reports.filter((r) => r.status === 'error'));
  const status = (r: CheckReport) =>
    r.status === 'skipped'
      ? 'nothing to ask'
      : r.status === 'error'
        ? `failed: ${r.error}`
        : [`${r.findings} found`, r.cached && `${r.cached} cached`, r.dropped.length && `${r.dropped.length} dropped`].filter(Boolean).join(' · ');
</script>

<span class="flex items-center gap-1.5 text-xs text-violet-700" aria-label="AI checks">
  {#if running}
    <Spinner inline label="AI checking" /><span>AI checking…</span>
  {:else if reports.length}
    <span title="AI suggestions: check each before applying">AI · {found}</span>
    {#if failed.length}
      <span class="text-red-600" title={failed.map((r) => `${r.title}: ${r.error}`).join('\n')}>· {failed.length} failed</span>
    {/if}
  {/if}
  {#if reports.length}
    <button type="button" class="text-gray-500 underline decoration-dotted hover:text-gray-900" onclick={() => show()}>sent</button>
  {/if}
</span>

<Modal bind:open title="Sent to your LLM">
  <p class="mb-3 text-xs text-gray-500">
    To <span class="font-mono">{endpoint}</span>. Column names, counts and sampled values; never sample names or rows.
  </p>
  <ul class="flex flex-col gap-2 text-xs">
    {#each reports as r (r.id)}
      <li>
        <details open={focus === r.id}>
          <summary class="cursor-pointer text-gray-700">
            <span class="font-medium text-gray-900">{r.title}</span>
            <span class={r.status === 'error' ? 'text-red-600' : 'text-gray-500'} title={r.dropped.join('\n') || undefined}> · {status(r)}</span>
          </summary>
          {#if r.sent.length}
            <pre class="mt-1 max-h-64 overflow-auto rounded bg-gray-50 p-2 font-mono text-[11px] text-gray-700">{JSON.stringify(r.sent, null, 2)}</pre>
          {/if}
        </details>
      </li>
    {/each}
  </ul>
</Modal>
