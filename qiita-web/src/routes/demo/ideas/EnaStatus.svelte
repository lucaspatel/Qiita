<script lang="ts">
  // ENA status: where each of a study's samples stands with ENA, and why the rejected
  // ones bounced, grouped by ENA's message so nine rejections read as three fixes.
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import BackendTag from './BackendTag.svelte';
  import IdeaHead from './IdeaHead.svelte';
  import { ENA, ENA_READS, groupBy, type EnaState } from './studyideas.data';

  const STATES: { s: EnaState; label: string; fill: string; mark: string }[] = [
    { s: 'current', label: 'In ENA', fill: '#0ca30c', mark: '✓' },
    { s: 'changed', label: 'Edited since sent', fill: '#fab219', mark: '~' },
    { s: 'rejected', label: 'Rejected', fill: '#d03b3b', mark: '!' },
    { s: 'unsent', label: 'Not sent', fill: '#d1d5db', mark: '–' }
  ];
  const count = (s: EnaState) => ENA.filter((e) => e.state === s).length;
  const total = ENA.length;

  const errors = groupBy(
    ENA.filter((e) => e.error),
    (e) => e.error!
  ).map(({ key, items }) => {
    const ids = items.map((e) => e.id);
    const [field, ...rest] = key.split(': ');
    return rest.length ? { field, text: rest.join(': '), ids } : { field: '', text: key, ids };
  });
  const toSend = count('changed') + count('unsent');
  const readsMissing = ENA_READS.reduce((n, p) => n + p.missing, 0);
  let hover = $state<EnaState | null>(null);
</script>

<IdeaHead title="Are these samples in ENA?" feeds="GET /study/{'{s}'}/biosample/{'{b}'} (ena_sample_accession, submission_error, last_*_at) · pool …/sequenced-sample/exceptions" />

<Card bodyClass="px-4 py-4 sm:px-6">
  <p class="text-sm text-gray-700"><span class="text-2xl font-semibold text-gray-900 tabular-nums">{count('current')}</span> of {total} samples are in ENA and up to date.</p>

  <div class="mt-3 flex h-3 gap-0.5" role="img" aria-label="Samples by ENA status">
    {#each STATES as st (st.s)}
      {#if count(st.s)}
        <span
          role="presentation"
          onmouseenter={() => (hover = st.s)}
          onmouseleave={() => (hover = null)}
          class="first:rounded-l last:rounded-r"
          style="flex:{count(st.s)};background:{st.fill};opacity:{hover && hover !== st.s ? 0.35 : 1}"
        ></span>
      {/if}
    {/each}
  </div>
  <ul class="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-600">
    {#each STATES as st (st.s)}
      <li class="inline-flex items-center gap-1.5">
        <span class="grid size-3.5 place-items-center rounded-sm text-[9px] leading-none font-bold text-white" style="background:{st.fill}">{st.mark}</span>
        {st.label} <span class="font-semibold text-gray-900 tabular-nums">{count(st.s)}</span>
      </li>
    {/each}
  </ul>

  <div class="mt-4 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
    <p class="mr-auto text-sm text-gray-700">{toSend} to send: {count('changed')} edited, {count('unsent')} new.</p>
    <span class="ml-auto flex items-center gap-2">
      <BackendTag note="No route submits biosamples to ENA yet" />
      <Button size="xs" variant="primary" disabled>Send {toSend}</Button>
    </span>
  </div>
</Card>

<h3 class="mt-6 mb-2 text-sm font-semibold text-gray-900">Rejected by ENA</h3>
<Card bodyClass="">
  <ul class="divide-y divide-gray-100">
    {#each errors as e (e.text)}
      <li class="flex items-start gap-3 px-4 py-3 sm:px-6">
        <span class="mt-0.5 w-6 shrink-0 text-right text-sm font-semibold text-gray-900 tabular-nums">{e.ids.length}</span>
        <div class="min-w-0 flex-1">
          <p class="text-sm text-gray-800">{#if e.field}<span class="mr-1 rounded bg-gray-100 px-1 font-mono text-xs">{e.field}</span>{/if}{e.text}</p>
          <p class="mt-0.5 truncate font-mono text-[11px] text-gray-500">{e.ids.join(', ')}</p>
        </div>
        <Button size="xs" variant="ghost">Fix <Icon name="chevron-right" class="size-3.5" /></Button>
      </li>
    {/each}
  </ul>
</Card>

<p class="mt-4 text-xs text-gray-500">
  Reads: {total - readsMissing} of {total} samples have a run accession.
  {#each ENA_READS.filter((p) => p.missing) as p, i (p.pool)}{i ? ', ' : ' Missing in '}<span class="text-gray-700">{p.pool}</span>{/each}.
</p>
