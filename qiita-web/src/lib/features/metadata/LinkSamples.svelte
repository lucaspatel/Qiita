<script lang="ts">
  // Link existing samples into a study: one identifier per line, all of one kind, in one
  // all-or-nothing request. The server resolves them; its refusal is listed as sent.
  import { api, type AllOrNothingFailure, type BiosampleLookupKey } from '$lib/api';
  import { detectSampleKey } from '$lib/sample';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import { errorText } from '$lib/ui/PanelMessage.svelte';

  let { studyIdx, onlinked }: { studyIdx: number; onlinked: () => void } = $props();

  const KINDS: [BiosampleLookupKey, string][] = [
    ['export_entity_id', 'Handle (QB)'],
    ['biosample_accession', 'BioSample accession'],
    ['ena_sample_accession', 'ENA sample accession'],
    ['matrix_tube_id', 'Matrix tube id']
  ];

  let text = $state('');
  let picked = $state<BiosampleLookupKey | 'detect'>('detect');
  let busy = $state(false);
  let result = $state<
    { kind: 'ok'; linked: number; already: number } | { kind: 'refused'; failure: AllOrNothingFailure } | { kind: 'error'; text: string } | null
  >(null);

  const values = $derived([...new Set(text.split('\n').map((v) => v.trim()).filter(Boolean))]);
  const detected = $derived(detectSampleKey(values));
  const key = $derived(picked === 'detect' ? (detected === 'mixed' ? null : detected) : picked);

  async function link() {
    if (!key || !values.length) return;
    busy = true;
    result = null;
    const r = await api.bulkLinkBiosamples(studyIdx, key, values);
    busy = false;
    if (r.ok) {
      result = { kind: 'ok', linked: r.data.linked.length, already: r.data.already_linked.length };
      if (r.data.linked.length) onlinked();
    } else if ('refused' in r) result = { kind: 'refused', failure: r.refused };
    else result = { kind: 'error', text: errorText(r) };
  }
</script>

<div class="flex flex-col gap-3">
  <Textarea bind:value={text} rows={8} mono aria-label="Samples, one per line" placeholder="QB123&#10;SAMEA3604232&#10;0363132553" />
  <div class="flex flex-wrap items-center gap-3">
    <Select bind:value={picked} aria-label="Identifier kind">
      <option value="detect">Detect{picked === 'detect' && detected && detected !== 'mixed' ? `: ${KINDS.find(([k]) => k === detected)?.[1]}` : ''}</option>
      {#each KINDS as [k, label] (k)}<option value={k}>{label}</option>{/each}
    </Select>
    <Button variant="primary" onclick={link} disabled={!key || !values.length} loading={busy}>
      Link{values.length ? ` ${values.length}` : ''}
    </Button>
  </div>
  {#if picked === 'detect' && values.length && !key}
    <p class="text-sm text-amber-700">{detected === 'mixed' ? 'Mixed kinds: link one kind at a time, or pick one.' : 'Unrecognized: pick a kind.'}</p>
  {/if}
  {#if result?.kind === 'ok'}
    <Alert tone="success">Linked {result.linked}{result.already ? ` · ${result.already} already linked` : ''}.</Alert>
  {:else if result?.kind === 'refused'}
    <Alert tone="error">
      {result.failure.message}; nothing was linked.
      <ul class="mt-1 list-disc pl-5 text-xs">
        {#each result.failure.problems as p (p.item_id)}<li><span class="font-mono">{p.item_id}</span>: {p.message}</li>{/each}
      </ul>
    </Alert>
  {:else if result?.kind === 'error'}
    <Alert tone="error">{result.text}</Alert>
  {/if}
</div>
