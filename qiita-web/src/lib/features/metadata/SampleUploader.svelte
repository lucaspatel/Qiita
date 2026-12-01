<script lang="ts">
  // Metadata-sheet → bulk biosample import, scoped to ONE study. Embedded on the
  // study detail page (the study is the context, so there's no study-picker here). The
  // sheet is a MetadataSheet: checked by metameq and fixed or edited in place before
  // anything is sent. The check is advisory; upload is never blocked on it.
  import { api, type ApiResult, type BiosampleRow, type BulkImportResult } from '$lib/api';
  import Select from '$lib/ui/Select.svelte';
  import DropZone from '$lib/ui/DropZone.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import { errorText } from '$lib/ui/PanelMessage.svelte';
  import MetadataSheet from './MetadataSheet.svelte';
  import { createFields, planFields, type FieldCreate } from './fields';
  import type { Column } from './samples';
  import { cellOf, columnsOf, SAMPLE_NAME, type Changes, type Sheet } from './validate';

  let {
    studyIdx,
    onUploaded,
    loaded = $bindable(false)
  }: {
    studyIdx: number;
    onUploaded?: () => void;
    /** Out: whether a sheet is loaded, so the dialog can grow to show it. */
    loaded?: boolean;
  } = $props();

  // Owner defaults to the logged-in principal.
  let ownerIdx = $state<number | null>(null);
  $effect(() => {
    if (ownerIdx == null) api.whoami().then((r) => r.ok && (ownerIdx = r.data.principal_idx));
  });

  // --- the sheet (parsed here, in the browser) ---
  let fileName = $state('');
  let headers = $state<string[]>([]);
  let cells = $state.raw<string[][]>([]);
  let parseMsg = $state('');
  let picker = $state<HTMLInputElement>();
  let changes = $state<Changes>(new Map());

  // Rows are identified by `sample_name`: the column metameq keys every row by.
  const idCol = $derived(headers.indexOf(SAMPLE_NAME));
  // The tube column, if the sheet has one under a name labs use.
  const TUBE_COLUMN = /^(matrix_)?tube_?(id|code)$|^tubecode$/i;
  const tubeColumn = $derived(headers.find((h) => TUBE_COLUMN.test(h)) ?? null);

  const sheet = $derived<Sheet>({
    names: cells.map((row) => row[idCol] ?? ''),
    columns: headers.filter((h) => h !== SAMPLE_NAME),
    rows: cells.map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i] ?? ''])))
  });
  const columns = $derived<Column[]>(
    sheet.columns.map((key) => ({ key, label: key === tubeColumn ? `${key} · tube` : key, scope: 'local' }))
  );

  // The study field the owner's sample ids are stored in. The importer counts an
  // id as a repeat only within one field, so a sheet stored under a second field
  // would duplicate every biosample: use the study's own (a unique text field)
  // and offer a name only for a study that has none yet.
  const NEW_ID_FIELD = 'owner sample name';
  let idFields = $state<string[] | null>(null);
  let idFieldName = $state(NEW_ID_FIELD);
  $effect(() => {
    api.biosampleFields(studyIdx).then((r) => {
      if (!r.ok) return;
      idFields = r.data.filter((f) => f.unique_in_study && f.data_type === 'text').map((f) => f.display_name);
      if (idFields.length) idFieldName = idFields.includes(SAMPLE_NAME) ? SAMPLE_NAME : idFields[0];
    });
  });

  function parse(text: string) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '');
    if (!lines.length) {
      parseMsg = 'The file is empty.';
      return;
    }
    const delim = lines[0].includes('\t') ? '\t' : ','; // lab prep templates are TSV
    const names = lines[0].split(delim).map((h) => h.trim());
    const repeated = names.filter((h, i) => names.indexOf(h) !== i);
    if (repeated.length) {
      parseMsg = `The sheet names ${[...new Set(repeated)].join(', ')} more than once, so which value belongs where can't be told.`;
      return;
    }
    headers = names;
    // Set with the sheet, not after it, so the dialog grows from where it was.
    loaded = true;
    cells = lines.slice(1).map((l) => {
      const row = l.split(delim).map((c) => c.trim());
      while (row.length < names.length) row.push(''); // rectangular, for editing
      return row;
    });
    changes = new Map();
    parseMsg = '';
  }

  async function handleFile(f: File | undefined) {
    if (!f) return;
    fileName = f.name;
    result = null;
    submitErr = '';
    parse(await f.text());
  }

  // Every column as the sheet now reads it, fixes and edits applied, with those metameq added.
  const effective = $derived(
    columnsOf(sheet, changes).map((name) => ({ name, values: sheet.names.map((_, r) => cellOf(sheet, changes, r, name)) }))
  );
  // The study fields the sheet's columns need, created on upload: a write never creates
  // one, so a column the study lacks would refuse the whole sheet.
  const metadataColumns = $derived(effective.filter((c) => c.name !== tubeColumn));
  // Which fields are new depends on the names alone; their types are read at upload.
  const columnNames = $derived(metadataColumns.map((c) => c.name).join('\t'));
  let newFields = $state<FieldCreate[] | null>(null);
  $effect(() => {
    const names = columnNames ? columnNames.split('\t') : [];
    newFields = null;
    if (!names.length) return;
    let stale = false;
    planFields(studyIdx, names.map((name) => ({ name, values: [] }))).then((r) => !stale && r.ok && (newFields = r.data));
    return () => (stale = true);
  });

  // --- submit ---
  let submitting = $state(false);
  let result = $state<BulkImportResult | null>(null);
  let submitErr = $state('');

  function samples(): BiosampleRow[] {
    const tube = effective.find((c) => c.name === tubeColumn);
    return sheet.names.map((name, r) => ({
      owner_idx: ownerIdx ?? 0,
      owner_biosample_id_field_name: idFieldName.trim(),
      owner_biosample_id_value: name,
      metadata: Object.fromEntries(metadataColumns.flatMap((c) => (c.values[r] ? [[c.name, c.values[r]]] : []))),
      matrix_tube_id: tube ? tube.values[r] || null : null
    }));
  }

  const ready = $derived(!!ownerIdx && idCol >= 0 && cells.length > 0 && !submitting);

  async function createAndImport(): Promise<ApiResult<BulkImportResult>> {
    const planned = await planFields(studyIdx, metadataColumns);
    if (!planned.ok) return planned;
    const created = await createFields(studyIdx, planned.data);
    if (!created.ok) return created;
    return api.bulkImportBiosamples(studyIdx, samples());
  }

  async function upload() {
    submitting = true;
    result = null;
    submitErr = '';
    const r = await createAndImport();
    submitting = false;
    if (r.ok) {
      result = r.data;
      onUploaded?.();
      // Back to the drop zone; the success banner reports the result.
      headers = [];
      cells = [];
      changes = new Map();
      loaded = false;
      fileName = '';
    } else {
      submitErr = errorText(r);
    }
  }
</script>

<div class="flex h-full flex-col">
  {#if !headers.length}
    <div class="space-y-3 p-4">
      <DropZone
        accept=".tsv,.txt,.csv"
        hint="Drop a metadata sheet (one row per sample, with a sample_name column), or click to browse"
        onfile={handleFile}
      />
      {#if parseMsg}<p class="text-sm text-red-700">{parseMsg}</p>{/if}
      {#if result}
        <Alert tone="success">
          ✓ Created {result.results.length} biosamples ({result.results[0]?.export_entity_id}–{result.results[result.results.length - 1]?.export_entity_id}).
        </Alert>
      {/if}
    </div>
  {:else}
    <!-- The sheet, how its rows are identified, and the one action. -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-gray-200 px-4 py-2.5 text-sm">
      <span class="font-medium text-gray-900">{fileName}</span>
      <span class="text-gray-400">{cells.length} rows × {headers.length} columns</span>
      <TextLink onclick={() => picker?.click()}>Replace…</TextLink>
      <input
        bind:this={picker}
        type="file"
        accept=".tsv,.txt,.csv"
        class="hidden"
        onchange={(e) => {
          const el = e.currentTarget as HTMLInputElement;
          handleFile(el.files?.[0]);
          el.value = '';
        }}
      />
      <span class="text-gray-500">
        {#if idCol >= 0}
          Samples by <code class="text-gray-800">{SAMPLE_NAME}</code>, stored as
          {#if idFields && idFields.length > 1}
            <Select bind:value={idFieldName} class="inline-block w-44">
              {#each idFields as f (f)}<option value={f}>{f}</option>{/each}
            </Select>
          {:else}
            <code class="text-gray-800" title={idFields?.length ? "The study's sample id field" : 'A new field: the study has no sample id field yet'}>{idFieldName}</code>{idFields?.length ? '' : ' (new)'}
          {/if}
          {#if newFields?.length}
            · <span class="text-teal-700" title={newFields.map((f) => f.display_name).join(', ')}
              >{newFields.length} new field{newFields.length === 1 ? '' : 's'}</span
            >
          {/if}
          · tubes {#if tubeColumn}by <code class="text-gray-800">{tubeColumn}</code>{:else}<span class="text-gray-400">none in sheet</span>{/if}
        {/if}
      </span>
      <Button variant="primary" class="ml-auto" onclick={upload} disabled={!ready}
        >{submitting ? 'Uploading…' : `Upload ${cells.length} sample${cells.length === 1 ? '' : 's'}`}</Button
      >
    </div>
    {#if submitErr}
      <Alert tone="error" variant="banner">
        {submitErr}
        <span class="text-xs text-red-600/80">No samples were created: fix the named row and upload again.</span>
      </Alert>
    {/if}
    {#if idCol < 0}
      <Alert tone="error" variant="banner">
        The sheet has no <code>{SAMPLE_NAME}</code> column, so its rows can't be told apart. Add one and load it again.
      </Alert>
    {:else}
      <MetadataSheet
        {columns}
        names={sheet.names}
        rows={sheet.rows}
        idColumn={{ label: SAMPLE_NAME, values: sheet.names }}
        bind:changes
        editable
        height="55vh"
      />
    {/if}
  {/if}
</div>
