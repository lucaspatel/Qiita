<script lang="ts">
  // Any runnable lineage workflow's form, rendered from its registry entry
  // (`nodeWorkflows.ts`): what it runs on, its fields, and Run, which submits one work
  // ticket per target.
  import { api, type Reference } from '$lib/api';
  import type { LineageGroup, LineageNode } from '$lib/lineage/model';
  import { fieldOk, referenceChoices, TARGET_NOUN, targetsFor, ticketBodies, type RunnableWorkflow } from '$lib/nodeWorkflows';
  import Button from './Button.svelte';
  import Checkbox from './Checkbox.svelte';
  import Select from './Select.svelte';
  import TextInput from './TextInput.svelte';
  import TextLink from './TextLink.svelte';
  import { untrack } from 'svelte';

  let {
    workflow,
    node,
    group,
    chosen,
    onSubmitted
  }: {
    workflow: RunnableWorkflow;
    node: LineageNode;
    group: LineageGroup;
    /** The prep_samples ticked in the node's table: a per-sample run's targets. */
    chosen: number[];
    /** Called once a submission is in, to reload the lineage. */
    onSubmitted: () => void;
  } = $props();

  const perSample = $derived(workflow.target === 'prep_sample');
  const targets = $derived(targetsFor(workflow, node, group, chosen));
  let targetPick = $state('');
  const picked = $derived(
    perSample ? targets : targets.filter((t) => t.key === targetPick || (targets.length === 1 && !targetPick))
  );

  // The form is keyed by its workflow, so its defaults are read once.
  let values = $state<Record<string, unknown>>(
    Object.fromEntries(untrack(() => workflow.fields).flatMap((f) => (f.default === undefined ? [] : [[f.key, f.default]])))
  );

  const refFields = $derived(workflow.fields.filter((f) => f.type === 'integer' && f.ref));
  let refs = $state<Reference[] | null>(null);
  let refsError = $state('');
  $effect(() => {
    if (!refFields.length) return;
    api.references().then((r) => {
      if (!r.ok) {
        refsError = `The references can’t be read: ${r.detail}`;
        return;
      }
      refs = r.data;
      for (const f of refFields)
        if (f.type === 'integer' && f.ref && values[f.key] == null) {
          const preset = referenceChoices(r.data, f.ref).preset;
          if (preset) values[f.key] = preset.reference_idx;
        }
    });
  });
  const choices = (f: (typeof refFields)[number]) => (f.type === 'integer' && f.ref && refs ? referenceChoices(refs, f.ref) : null);
  const missing = $derived(
    refFields.flatMap((f) => {
      const c = choices(f);
      return f.type === 'integer' && f.ref?.prefer && c && !c.preset ? [f.ref.prefer] : [];
    })
  );

  const ok = $derived(workflow.fields.every((f) => fieldOk(f, values[f.key])));
  let busy = $state(false);
  let started = $state<number[]>([]);
  let errors = $state<string[]>([]);
  async function run() {
    busy = true;
    started = [];
    errors = [];
    const bodies = ticketBodies(workflow, picked, values);
    for (const [i, body] of bodies.entries()) {
      const r = await api.submitWorkTicket(body);
      const name = picked[i].name;
      if (r.ok) started = [...started, r.data.work_ticket_idx];
      else
        errors = [
          ...errors,
          r.status === 409
            ? `${name} already has a ${workflow.label} run.`
            : r.status === 0
              ? `No answer from Qiita for ${name} (${r.detail}); it may have started. Check Jobs before trying again.`
              : `${name} can’t be started: ${r.detail}`
        ];
    }
    busy = false;
    if (started.length) onSubmitted();
  }
</script>

{#if perSample}
  <div class="flex flex-col gap-1 text-xs text-gray-600">
    {TARGET_NOUN[workflow.target]}
    <span class="py-1.5 text-sm text-gray-900">{targets.length} ticked below</span>
  </div>
{:else if targets.length > 1}
  <label class="flex flex-col gap-1 text-xs text-gray-600">
    {TARGET_NOUN[workflow.target]}
    <Select class="w-56" bind:value={targetPick}>
      <option value="" disabled>Choose…</option>
      {#each targets as t (t.key)}<option value={t.key}>{t.label}</option>{/each}
    </Select>
  </label>
{/if}
{#each workflow.fields as f (f.key)}
  {@const bad = !fieldOk(f, values[f.key])}
  {#if f.type === 'boolean'}
    <Checkbox class="py-1.5" label={f.title ?? f.key} bind:checked={() => !!values[f.key], (v) => (values[f.key] = v)} />
  {:else}
    <label class="flex flex-col gap-1 text-xs text-gray-600" title={f.description}>
      {f.title ?? f.key}
      {#if f.type === 'integer' && f.ref}
        {@const c = choices(f)}
        <Select
          class="w-56"
          disabled={!c}
          bind:value={() => (values[f.key] == null ? '' : String(values[f.key])), (v) => (values[f.key] = v ? Number(v) : null)}
        >
          <option value="" disabled>{c ? 'Choose a reference…' : 'Loading…'}</option>
          {#each c?.refs ?? [] as r (r.reference_idx)}
            <option value={String(r.reference_idx)} disabled={f.ref.only && r.name !== f.ref.prefer}>{r.name} {r.version}</option>
          {/each}
        </Select>
      {:else if f.type === 'integer' && f.enum}
        <Select class="w-24" bind:value={() => String(values[f.key] ?? ''), (v) => (values[f.key] = v ? Number(v) : null)}>
          {#each f.enum as e (e)}<option value={String(e)}>{e}</option>{/each}
        </Select>
      {:else if f.type === 'string' && f.enum}
        <Select class="w-40" bind:value={() => (values[f.key] as string) ?? '', (v) => (values[f.key] = v)}>
          {#if !f.required}<option value="">—</option>{/if}
          {#each f.enum as e (e)}<option value={e}>{e}</option>{/each}
        </Select>
      {:else}
        <TextInput
          type={f.type === 'integer' ? 'number' : 'text'}
          min={f.type === 'integer' ? f.minimum : undefined}
          max={f.type === 'integer' ? f.maximum : undefined}
          step={f.type === 'integer' ? 1 : undefined}
          class={f.type === 'integer' ? 'w-24' : 'w-48'}
          invalid={bad}
          bind:value={() => values[f.key] as string | number | null, (v) => (values[f.key] = v)}
        />
      {/if}
    </label>
  {/if}
{/each}
<Button variant="primary" loading={busy} disabled={!picked.length || !ok || busy || started.length > 0} onclick={run}>Run</Button>
{#if refsError}
  <p class="w-full text-xs text-red-700">{refsError}</p>
{/if}
{#each missing as name (name)}
  <p class="w-full text-xs text-amber-700">No {name} reference is loaded. Ask a Qiita admin to load it.</p>
{/each}
{#each workflow.fields.filter((f) => f.type === 'integer' && !f.ref && !f.enum && !fieldOk(f, values[f.key])) as f (f.key)}
  <p class="w-full text-xs text-red-700">
    {f.title ?? f.key} is a whole number{f.type === 'integer' && f.minimum != null ? `, ${f.minimum} or more` : ''}.
  </p>
{/each}
{#if started.length}
  <p class="w-full text-xs text-gray-700">
    Started {#each started as t, i (t)}{i ? ', ' : ''}<TextLink href="/tickets/{t}" class="text-xs">job #{t}</TextLink>{/each}. Results show here
    when it finishes.
  </p>
{/if}
{#each errors as e (e)}<p class="w-full text-xs text-red-700" role="alert">{e}</p>{/each}
