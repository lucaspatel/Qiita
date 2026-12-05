<script lang="ts">
  // The study's "Export" button: builds the study's zip in this tab (build.ts) and
  // saves it. While it builds, the button gives way to its progress and a Cancel.
  import { api } from '$lib/api';
  import type { ReferenceHandle } from '$lib/featureTable';
  import { people } from '$lib/people.svelte';
  import { settings } from '$lib/settings.svelte';
  import { studyMetadata } from '$lib/studyMetadata.svelte';
  import { loadViews } from '$lib/tableViews';
  import Button from '$lib/ui/Button.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import { buildStudyExport, type ExportProgress } from './build';

  let { studyIdx, record }: { studyIdx: number; record: Record<string, unknown> } = $props();

  let running = $state<AbortController | null>(null);
  let progress = $state<ExportProgress>({ label: '', fraction: 0 });
  let failed = $state('');

  /** The taxonomy views saved in this browser, by the table they read (`table:<key>`). */
  async function savedViews(): Promise<Map<string, ReferenceHandle[]>> {
    const protocols = await api.prepProtocols();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to this call, never state
    const out = new Map<string, ReferenceHandle[]>();
    for (const p of protocols.ok ? protocols.data : [])
      for (const v of loadViews(studyIdx, p.name)) {
        if (!v.from.startsWith('table:')) continue;
        const key = v.from.slice('table:'.length);
        const list = out.get(key) ?? [];
        if (!list.some((r) => r.name === v.taxonomy.name && r.version === v.taxonomy.version)) list.push(v.taxonomy);
        out.set(key, list);
      }
    return out;
  }

  function save(blob: Blob, name: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
  }

  async function start() {
    const ctl = new AbortController();
    running = ctl;
    failed = '';
    progress = { label: 'Starting…', fraction: 0 };
    try {
      const views = await savedViews();
      const pi = typeof record.principal_investigator_idx === 'number' && settings.namePrincipals
        ? people.name(record.principal_investigator_idx)
        : null;
      const out = await buildStudyExport({
        studyIdx,
        record,
        pi,
        views: (key) => views.get(key) ?? [],
        samples: async () => {
          if (!(await studyMetadata.load(studyIdx)) || studyMetadata.studyIdx !== studyIdx) throw new Error(studyMetadata.error || 'samples could not be read');
          return studyMetadata.samples;
        },
        signal: ctl.signal,
        onProgress: (p) => {
          if (running === ctl) progress = p;
        }
      });
      if (!ctl.signal.aborted) save(out.blob, out.name);
    } catch (e) {
      if (!ctl.signal.aborted) failed = e instanceof Error ? e.message : String(e);
    } finally {
      if (running === ctl) running = null;
    }
  }
</script>

{#if running}
  <span class="inline-flex items-center gap-2">
    <Spinner inline label={progress.label} progress={progress.fraction} />
    <Button size="xs" variant="ghost" onclick={() => {
        running?.abort();
        running = null;
      }}>Cancel</Button>
  </span>
{:else}
  <span class="inline-flex items-center gap-2">
    {#if failed}<span class="text-xs text-red-700" title={failed}>Export failed</span>{/if}
    <Button size="xs" onclick={start} title="Download the study as a zip: metadata, feature tables, taxonomy, README">Export</Button>
  </span>
{/if}
