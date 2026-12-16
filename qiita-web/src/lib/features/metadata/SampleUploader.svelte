<script lang="ts">
  // Metadata-sheet → bulk biosample import, scoped to ONE study. Embedded on the
  // study detail page (the study is the context, so there's no study-picker here). The
  // sheet is a MetadataSheet: checked by metameq and fixed or edited in place before
  // anything is sent. The check is advisory; upload is blocked only on a repeated
  // sample name. Rows the study already holds are left out of the upload.
  import type { Problem } from '$lib/table/model';
  import { api, type RowError, type BiosampleRow, type BiosampleStudyField, type BulkImportPreview, type BulkImportResult, type Schemas } from '$lib/api';
  import Select from '$lib/ui/Select.svelte';
  import DropZone from '$lib/ui/DropZone.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import { errorText } from '$lib/ui/PanelMessage.svelte';
  import MetadataSheet from './MetadataSheet.svelte';
  import type { Column } from './samples';
  import { repeatedNames } from './sheetChecks';
  import { offers, sentAs, withRename, type Rename } from './rename';
  import { alreadyStored, readSheet } from './upload';
  import { studyMetadata } from '$lib/studyMetadata.svelte';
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
  // Columns sent under another name, picked from the report's suggestions; undone last first.
  let renames = $state<Rename[]>([]);
  let renameMsg = $state('');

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
    sheet.columns.map((key) => {
      const name = sentAs(renames, key);
      return { key, label: key === tubeColumn ? `${key} · tube` : name === key ? key : `${name} (was ${key})`, scope: 'local' };
    })
  );

  // The study field the owner's sample ids are stored in. The importer counts an
  // id as a repeat only within one field, so a sheet stored under a second field
  // would duplicate every biosample: use the study's own (a unique text field)
  // and offer a name only for a study that has none yet.
  const NEW_ID_FIELD = 'owner sample name';
  let idFields = $state<string[] | null>(null);
  let idFieldName = $state(NEW_ID_FIELD);
  // The study's and the global fields, read to describe each field that the report
  // suggests. If a read fails, a suggestion without a description says its details couldn't be loaded.
  let studyFields = $state<BiosampleStudyField[]>([]);
  let globalFields = $state<Schemas['BiosampleGlobalFieldResponse'][]>([]);
  let fieldsUnread = $state(false);
  $effect(() => {
    api.biosampleGlobalFields().then((r) => (r.ok ? (globalFields = r.data) : (fieldsUnread = true)));
  });
  $effect(() => {
    api.biosampleFields(studyIdx).then((r) => {
      if (!r.ok) {
        fieldsUnread = true;
        return;
      }
      studyFields = r.data;
      idFields = r.data.filter((f) => f.unique_in_study && f.data_type === 'text').map((f) => f.display_name);
      if (idFields.length) idFieldName = idFields.includes(SAMPLE_NAME) ? SAMPLE_NAME : idFields[0];
    });
  });

  function parse(text: string) {
    const read = readSheet(text);
    if ('error' in read) {
      parseMsg = read.error;
      return;
    }
    headers = read.headers;
    // Set with the sheet, not after it, so the dialog grows from where it was.
    loaded = true;
    cells = read.cells;
    changes = new Map();
    renames = [];
    renameMsg = '';
    parseMsg = '';
  }

  async function handleFile(f: File | undefined) {
    if (!f) return;
    fileName = f.name;
    result = null;
    submitErr = '';
    refused = [];
    parse(await f.text());
  }

  // Every column as the sheet now reads it, fixes and edits applied, with those metameq
  // added: `key` in the sheet, `name` as sent.
  const effective = $derived(
    columnsOf(sheet, changes).map((key) => ({
      key,
      name: sentAs(renames, key),
      values: sheet.names.map((_, r) => cellOf(sheet, changes, r, key))
    }))
  );
  const metadataColumns = $derived(effective.filter((c) => c.key !== tubeColumn));

  // --- submit ---
  let submitting = $state(false);
  let result = $state<BulkImportResult | null>(null);
  let submitErr = $state('');
  // A 409: some sample is already in the study, which no fix to the sheet's values cures.
  let submitConflict = $state(false);
  // The rows the server refused, as findings on their cells, until a new sheet. A refusal
  // goes once its cell is edited: the server hasn't seen the new value.
  let refused = $state.raw<Problem[]>([]);
  $effect(() => {
    void [sheet, idFieldName];
    refused = [];
  });
  const refusedLeft = $derived(refused.filter((p) => !p.at || !changes.has(`${p.at.row}:${p.at.column}`)));
  // The terms a missing value may take: a refused value that is one of them, but for the
  // prefix, is offered as that term.
  let missingTerms = $state<string[]>([]);
  $effect(() => {
    api.missingValueReasons().then((r) => (missingTerms = r.ok ? r.data.filter((m) => !m.is_obsolete).map((m) => m.name) : []));
  });
  /** A refusal of one value of a field. The import stops at its first bad value, so every
   *  sent row holding the same value in that column is marked: each would fail alike. */
  function refusedValue(e: RowError): Problem[] | null {
    const m = /metadata field '([^']+)' value '([^']*)'/.exec(e.message);
    const column = m && metadataColumns.find((c) => c.name === m[1])?.key;
    if (!m || !column) return null;
    const value = m[2];
    const term = missingTerms.find((t) => t === `missing: ${value}`);
    const reason = e.message.slice(e.message.lastIndexOf(':') + 1).trim();
    return toSend
      .filter((row) => cellOf(sheet, changes, row, column) === value)
      .map((row) => ({
        level: 'error',
        message: `not a ${m[1]}${reason ? ` (${reason})` : ''}`,
        at: { row, column, label: sheet.names[row], value },
        ...(term && { fix: { value: term, label: term, source: 'suggested' as const } })
      }));
  }
  /** A refused row's error on the sheet's cell. The request's row `i` is sheet row `toSend[i]`. */
  function onSheet(e: RowError): Problem | Problem[] {
    if (e.field === null) {
      const many = refusedValue(e);
      if (many?.length) return many;
    }
    const row = toSend[e.row];
    const value = (c: string) => sheet.rows[row]?.[c] ?? '';
    if (e.field === 'matrix_tube_id' && tubeColumn) {
      const v = value(tubeColumn);
      const at = { row, column: tubeColumn, label: sheet.names[row], value: v };
      // A spreadsheet reads a tube ID as a number and drops its leading zero; a cell with no
      // digits at all (a blank's "control sample") names no tube.
      if (/^[0-9]{9}$/.test(v))
        return { level: 'error', message: 'tube ID missing its leading zero', at, fix: { value: `0${v}`, label: `0${v}`, source: 'suggested' } };
      if (/^[^0-9]*$/.test(v)) return { level: 'error', message: 'not a tube ID', at, fix: { value: '', label: 'cleared', source: 'suggested' } };
      return { level: 'error', message: 'not a 10-digit tube ID', at };
    }
    const name = e.field?.startsWith('metadata.') ? e.field.slice('metadata.'.length) : null;
    const column = (name && (metadataColumns.find((c) => c.name === name)?.key ?? name)) || SAMPLE_NAME;
    return { level: 'error', message: e.message, at: { row, column, label: sheet.names[row], value: column === SAMPLE_NAME ? undefined : value(column) } };
  }

  // Each row's metadata as it would be sent.
  const metadataRows = $derived(sheet.names.map((_, r) => Object.fromEntries(metadataColumns.flatMap((c) => (c.values[r] ? [[c.name, c.values[r]]] : [])))));

  // The rows whose sample the study already holds, read from its stored samples (loaded
  // for the page; read here in case they aren't yet). An identical row has nothing to
  // add; one that differs is an edit, made on the Samples tab. Both are left out, rather
  // than sent for the server to refuse the whole sheet.
  $effect(() => {
    if (loaded) studyMetadata.load(studyIdx);
  });
  const storedRead = $derived(studyMetadata.studyIdx === studyIdx && !studyMetadata.loading);
  const stored = $derived(
    storedRead ? alreadyStored(sheet.names, metadataRows, studyMetadata.samples, idFieldName.trim()) : { same: [], differ: [] }
  );
  const leftOut = $derived(new Set([...stored.same, ...stored.differ]));
  const toSend = $derived(sheet.names.flatMap((_, r) => (leftOut.has(r) ? [] : [r])));

  // Every column the rows may carry, in sheet order: the server reads a listed column
  // that no row carries as blank in every row.
  const sentColumns = $derived([...metadataColumns.map((c) => c.name), ...(tubeColumn ? ['matrix_tube_id'] : [])]);
  // A rename is refused a name already sent, but a fix that adds a column can still
  // repeat one, and the import would read the two columns as one.
  const clash = $derived(sentColumns.find((n, i) => sentColumns.indexOf(n) !== i) ?? null);

  function samples(): BiosampleRow[] {
    const tube = effective.find((c) => c.key === tubeColumn);
    return toSend.map((r) => ({
      owner_idx: ownerIdx ?? 0,
      owner_biosample_id_field_name: idFieldName.trim(),
      owner_biosample_id_value: sheet.names[r],
      metadata: metadataRows[r],
      matrix_tube_id: tube ? tube.values[r] || null : null
    }));
  }

  // Two rows of one name would be one sample twice: the sheet's findings name them.
  const repeated = $derived(repeatedNames(sheet.names, SAMPLE_NAME).length > 0);
  const ready = $derived(!!ownerIdx && idCol >= 0 && storedRead && toSend.length > 0 && !repeated && !clash && !submitting);

  // The server's report on how the upload would use each column, until it is approved
  // (the upload sent again with its code). An edit drops it; a rename replaces it by
  // asking again.
  let preview = $state<BulkImportPreview | null>(null);
  $effect(() => {
    void [sheet, changes, idFieldName];
    preview = null;
  });

  // `approve` sends the report's code; without it the import only reports. A refresh
  // follows a rename of a filled column, which the report always lists, so the import
  // answers with a report and creates nothing.
  let refreshing = $state(false);
  let refreshFailed = $state(false);
  // Each request's number, to tell an answer about an earlier sheet.
  let sent = 0;
  $effect(() => {
    void [sheet, changes, idFieldName];
    sent++;
  });
  async function upload(approve = true) {
    const mine = ++sent;
    submitting = true;
    renameMsg = '';
    refreshing = !approve;
    result = null;
    submitErr = '';
    refreshFailed = false;
    const r = await api.bulkImportBiosamples(studyIdx, samples(), sentColumns, approve ? preview?.approval_code : undefined);
    submitting = false;
    refreshing = false;
    // A report or a refresh's answer for an earlier sheet is dropped; an upload's other
    // answers are not, since they say whether samples were created.
    if (mine !== sent && (!approve || 'preview' in r)) return;
    if ('preview' in r) {
      // A stale code is answered with the current report and a new code.
      preview = r.preview;
      return;
    }
    preview = null;
    // A 409 on a refresh means a sample is already in the study: shown as on upload.
    refreshFailed = !approve && !r.ok && r.status !== 409;
    submitConflict = !r.ok && r.status === 409;
    if (r.ok) {
      result = r.data;
      onUploaded?.();
      // Back to the drop zone; the success banner reports the result.
      headers = [];
      cells = [];
      changes = new Map();
      renames = [];
      loaded = false;
      fileName = '';
    } else if ('refused' in r) {
      // Listed with the sheet's other findings, on their cells: no banner to repeat them.
      refused = r.refused.flatMap(onSheet);
    } else {
      submitErr = errorText(r);
    }
  }

  function rename(from: string, to: string) {
    const idField = idFieldName.trim();
    if (to === idField && idField !== SAMPLE_NAME) {
      renameMsg = `Sample ids are stored as ${to}`;
      return;
    }
    const next = withRename(renames, [SAMPLE_NAME, ...sentColumns], from, to);
    if ('refused' in next) {
      renameMsg = next.refused;
      return;
    }
    renames = next;
    upload(false);
  }
  function undoRename() {
    renames = renames.slice(0, -1);
    renameMsg = '';
    upload(false);
  }
  // New columns the report says resemble an existing field: the renames to offer first.
  const renameable = $derived(
    (preview?.report.new_study_local_field_columns ?? []).flatMap((c) => {
      const fields = offers(c.near_matches, studyFields, globalFields);
      return fields.length ? [{ column: c.column, fields }] : [];
    })
  );
  const lastRename = $derived(renames.at(-1));
</script>

<div class="flex h-full flex-col">
  {#if !headers.length}
    <div class="space-y-3 p-4">
      <DropZone
        accept=".tsv,.txt,.csv"
        hint="Drop a metadata sheet, or click to browse"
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
    <!-- What the sheet and the server's report say: capped, so the grid and Upload stay on screen. -->
    <div class="max-h-[40vh] shrink-0 overflow-y-auto">
      {#if renameable.length || lastRename || renameMsg || clash}
        <Alert tone="warn" variant="banner">
          <div class="w-full space-y-1.5">
            {#if renameable.length}
              <p class="font-medium">Existing fields with similar names. Similar names can be different fields.</p>
              <ul class="space-y-1.5">
                {#each renameable as c (c.column)}
                  <li>
                    <code>{c.column}</code>
                    <ul class="mt-0.5 space-y-0.5 pl-4">
                      {#each c.fields as f (f.name)}
                        <li class="flex flex-wrap items-baseline gap-x-2">
                          <Button size="xs" variant="outline" disabled={submitting} onclick={() => rename(c.column, f.name)}>Rename to <code>{f.name}</code></Button>
                          <span class="text-xs text-gray-600"
                            >{f.source} field{f.dataType ? `, ${f.dataType}` : ''}{f.controlled ? ', controlled terms' : ''}: {#if f.description}{f.description}{:else if fieldsUnread}<i>details couldn't be loaded</i
                              >{:else if !f.found}<i>not in the field lists</i>{:else}<i>no description</i>{/if}</span
                          >
                        </li>
                      {/each}
                    </ul>
                  </li>
                {/each}
              </ul>
            {/if}
            {#if renameMsg}<p class="text-red-700">{renameMsg}</p>{/if}
            {#if clash}<p class="text-red-700">Two columns are named {clash}{renames.length ? ': undo a rename' : ''}.</p>{/if}
            {#if lastRename}
              <p class="text-xs">
                Renamed <code>{lastRename.from}</code> → <code>{lastRename.to}</code>
                <TextLink onclick={undoRename} disabled={submitting}>Undo</TextLink>
              </p>
            {/if}
          </div>
        </Alert>
      {/if}
      {#if preview}
        {@const r = preview.report}
        {@const blanks = [...r.blank_cells, ...r.blank_attribute_cells]}
        <Alert tone="info" variant="banner">
          <span class="font-medium">Check before uploading. Nothing is created until you approve.</span>
          <ul class="mt-1 list-disc space-y-0.5 pl-5 text-xs">
            {#if r.new_owner_biosample_id_field}<li>New sample id field: <code>{r.new_owner_biosample_id_field.column}</code></li>{/if}
            {#if r.new_study_local_field_columns.length}
              <li>
                New text fields ({r.new_study_local_field_columns.length}):
                {#each r.new_study_local_field_columns as f, i (f.column)}<code>{f.column}</code>{i < r.new_study_local_field_columns.length - 1 ? ', ' : ''}{/each}
              </li>
            {/if}
            {#if r.empty_columns.length}<li>Blank in every row, skipped: {r.empty_columns.join(', ')}</li>{/if}
            {#if blanks.length}
              <li>Blank cells: {blanks.map((b) => `${b.column} (${b.blank_count} of ${b.row_count})`).join(', ')}</li>
            {/if}
            {#if r.global_field_columns.length + r.study_field_columns.length}<li>Existing fields: {r.global_field_columns.length + r.study_field_columns.length}</li>{/if}
          </ul>
        </Alert>
      {/if}
      {#if submitErr && refreshFailed}
        <Alert tone="error" variant="banner">Couldn't refresh the report: {submitErr}</Alert>
      {:else if submitErr}
        <Alert tone="error" variant="banner">
          {submitErr}
          <span class="text-xs text-red-600/80"
            >No samples were created: {submitConflict
              ? 'a sample already in this study is changed on the Samples tab, not added again.'
              : 'fix them and upload again.'}</span
          >
        </Alert>
      {/if}
      {#if leftOut.size}
        {@const names = (rows: number[]) => rows.slice(0, 5).map((r) => sheet.names[r]).join(', ') + (rows.length > 5 ? ` and ${rows.length - 5} more` : '')}
        <Alert tone="info" variant="banner">
          {#if !toSend.length && !stored.differ.length}
            Nothing new to add: this study already has every sample in the sheet, as it is.
          {:else}
            {#if stored.same.length}{stored.same.length} already in this study as {stored.same.length === 1 ? 'it is' : 'they are'} ({names(stored.same)}), left out.{/if}
            {#if stored.differ.length}
              {stored.differ.length} already in this study with other values ({names(stored.differ)}), left out: change them on the Samples tab.
            {/if}
          {/if}
        </Alert>
      {/if}
    </div>
    {#if idCol < 0}
      <Alert tone="error" variant="banner">
        The sheet has no <code>{SAMPLE_NAME}</code> column, so its rows can't be told apart. Add one and load it again.
      </Alert>
    {:else}
      <MetadataSheet
        {columns}
        names={sheet.names}
        rows={sheet.rows}
        refused={refusedLeft}
        idColumn={{ label: SAMPLE_NAME, values: sheet.names }}
        bind:changes
        editable
        fill
      >
        {#snippet lead()}
          <span class="truncate text-sm font-medium text-gray-900" title={fileName}>{fileName}</span>
          <TextLink class="text-sm" onclick={() => picker?.click()}>Replace…</TextLink>
          {#if idFields && idFields.length > 1}
            <Select bind:value={idFieldName} class="w-44" aria-label="Store sample names as">
              {#each idFields as f (f)}<option value={f}>{f}</option>{/each}
            </Select>
          {/if}
        {/snippet}
      </MetadataSheet>
    {/if}
    <!-- The one action, where a sheet's work ends. -->
    <div class="flex items-center justify-end gap-3 border-t border-gray-200 px-4 py-2.5">
      <Button
        variant="primary"
        onclick={() => upload()}
        disabled={!ready}
        title={repeated ? 'Each sample needs its own name: see the rows listed below' : undefined}
        >{refreshing
          ? 'Checking…'
          : submitting
            ? 'Uploading…'
            : `${preview ? 'Approve and upload' : 'Upload'} ${toSend.length} sample${toSend.length === 1 ? '' : 's'}`}</Button
      >
    </div>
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
  {/if}
</div>
