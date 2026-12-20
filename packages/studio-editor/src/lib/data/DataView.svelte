<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { defaultDocument, type LabelDocument } from '../../model/model.js';
  import { EditorDatabase } from '../../persistence/database.js';
  import type { DataSource, DataTable, DataReadOptions } from '../../data/source.js';
  import { emptyQuery, queryTable, type DataQuery } from '../../data/query.js';
  import type { DataDraft, FieldMapping } from '../../data/mapping.js';
  import DataGrid from './DataGrid.svelte';
  import DataMapping from './DataMapping.svelte';

  let {
    current,
    accept,
    openFile,
    openDrive,
    pickTemplate,
    openTemplate,
    onCancel,
    onApply,
  }: {
    current: LabelDocument;
    accept: string;
    openFile: (file: File, signal: AbortSignal) => Promise<DataSource>;
    openDrive?: (sheetsOnly: boolean, signal: AbortSignal, id?: string) => Promise<DataSource | undefined>;
    pickTemplate?: (signal: AbortSignal) => Promise<LabelDocument | undefined>;
    openTemplate: (file: File) => Promise<LabelDocument>;
    onCancel: () => void;
    onApply: (draft: DataDraft) => void;
  } = $props();

  interface Settings {
    name: string;
    driveId?: string;
    table: string;
    options: DataReadOptions;
    query: DataQuery;
    mapping?: FieldMapping;
  }
  interface Loaded {
    source: DataSource;
    table: string;
    options: DataReadOptions;
    data: DataTable;
  }
  const key = 'mb-studio:data-source-v1';
  function recentSettings(): Settings | undefined {
    try {
      const obj = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (
        typeof obj?.name === 'string' &&
        typeof obj.table === 'string' &&
        (!obj.driveId || typeof obj.driveId === 'string') &&
        Array.isArray(obj.query?.filters) &&
        typeof obj.mapping?.quantity === 'string' &&
        Array.isArray(obj.mapping.bindings) &&
        obj.mapping.bindings.every(
          (item: FieldMapping['bindings'][number]) =>
            typeof item?.name === 'string' &&
            typeof item.source === 'string' &&
            (item.constant === undefined || typeof item.constant === 'string'),
        )
      )
        return obj;
    } catch {
      /* Local storage may be unavailable. */
    }
  }
  let recent = $state.raw(recentSettings());
  let restoring: Settings | undefined;
  let active = $state.raw<Loaded>();
  let pending = $state.raw<DataSource>();
  let table = $state('');
  let options = $state<DataReadOptions>({});
  let stage = $state<'source' | 'scope' | 'grid' | 'mapping'>('source');
  let query = $state.raw<DataQuery>(emptyQuery());
  let selection = $state.raw<number[]>([]);
  let mapping = $state.raw<FieldMapping>();
  let layout = $state.raw<LabelDocument>();
  let library = $state.raw<LabelDocument[]>([]);
  let fileInput: HTMLInputElement;
  let labelInput: HTMLInputElement;
  let task = $state.raw<AbortController>();
  let error = $state('');
  let info = $state('');
  const database = new EditorDatabase();

  function stop() {
    task?.abort();
    task = undefined;
  }
  onDestroy(() => {
    stop();
    if (pending !== active?.source) pending?.close?.();
    active?.source.close?.();
  });
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    stop();
    const controller = new AbortController();
    task = controller;
    error = '';
    try {
      await work(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) error = e instanceof Error ? e.message : String(e);
    } finally {
      if (task === controller) task = undefined;
    }
  }
  function leave() {
    stop();
    if (pending !== active?.source) pending?.close?.();
    pending = undefined;
    layout = undefined;
    stage = active ? 'grid' : 'source';
    error = '';
    onCancel();
  }
  function back() {
    stop();
    error = '';
    if (stage === 'mapping') {
      stage = 'grid';
      return;
    }
    if (stage === 'scope' || stage === 'source') {
      if (pending !== active?.source) pending?.close?.();
      pending = undefined;
      if (active) {
        stage = 'grid';
        return;
      }
      if (stage === 'scope') {
        stage = 'source';
        return;
      }
    }
    leave();
  }
  function settings(): Settings {
    const { source, table, options } = active!;
    return { name: source.name, driveId: source.driveId, table, options, query, mapping };
  }
  function forget() {
    try {
      localStorage.removeItem(key);
      recent = undefined;
    } catch {
      error = 'Could not remove the saved source from this browser.';
    }
  }
  function pickLocal(saved?: Settings) {
    restoring = saved;
    fileInput.click();
  }
  function pickCloud(sheets: boolean, saved?: Settings) {
    if (!openDrive) return;
    return choose((signal) => openDrive!(sheets, signal, saved?.driveId), saved);
  }
  async function choose(get: (signal: AbortSignal) => Promise<DataSource | undefined>, saved?: Settings) {
    await run(async (signal) => {
      const src = await get(signal);
      if (!src) return;
      if (signal.aborted) {
        src.close?.();
        return;
      }
      if (pending !== active?.source && pending !== src) pending?.close?.();
      pending = src;
      restoring = saved;
      const missing = saved && !src.tables.includes(saved.table);
      table = saved && !missing ? saved.table : src.tables[0];
      options = saved && !missing ? { ...saved.options } : { header: 1 };
      stage = 'scope';
      if (missing) {
        error = 'The previous table is missing. Choose another table.';
        return;
      }
      if (saved || (src.kind !== 'sheet' && src.tables.length === 1)) await read(signal);
    });
  }
  async function read(signal: AbortSignal) {
    const src = pending!;
    const scope = table;
    const opts = $state.snapshot(options);
    const data = await src.read(scope, opts, signal);
    if (signal.aborted) return;
    if (!data.fields.length) throw new Error('No columns found. Try another range or source.');
    let next = restoring?.query ?? emptyQuery();
    info = '';
    try {
      queryTable(data, next);
    } catch {
      next = emptyQuery();
      info = 'Columns changed. Check the filters and field mapping again.';
    }
    if (active && selection.length && !confirm('Loading new rows clears your selection. Continue?')) {
      back();
      return;
    }
    if (active && active.source !== src) active.source.close?.();
    if (restoring?.mapping && restoring.mapping.bindings.some((b) => b.source && !data.fields.includes(b.source))) {
      info = 'Some mapped columns are missing. Review the field mapping before using these rows.';
    }
    active = { source: src, data, table: scope, options: opts };
    selection = [];
    mapping = restoring?.mapping;
    query = next;
    pending = undefined;
    stage = 'grid';
  }
  function refresh() {
    const saved = settings();
    if (saved.driveId) return pickCloud(false, saved);
    else pickLocal(saved);
  }
  function adjust() {
    if (!active) return;
    pending = active.source;
    restoring = settings();
    table = active.table;
    options = { ...active.options };
    stage = 'scope';
  }
  async function map() {
    error = '';
    layout ??= current;
    stage = 'mapping';
    try {
      library = await database.listDocuments();
    } catch {
      info = 'The browser library is unavailable. You can still open a template file.';
    }
  }
  function changeLayout(doc: LabelDocument) {
    layout = doc;
    mapping = undefined;
    error = '';
  }
  function loadLayout(loader: (signal: AbortSignal) => Promise<LabelDocument | undefined>) {
    return run(async (signal) => {
      const doc = await loader(signal);
      if (doc && !signal.aborted) changeLayout(doc);
    });
  }
  function apply(draft: DataDraft, fields: FieldMapping, remember: boolean) {
    const count = current.template?.records.length ?? 0;
    if (count && !confirm(`Replace ${count} records in the working copy? Changes to those records will be discarded.`))
      return;
    mapping = fields;
    if (remember) {
      try {
        const saved = settings();
        localStorage.setItem(key, JSON.stringify(saved));
        recent = saved;
      } catch {
        error = 'Cannot save this source. Uncheck Remember source to continue.';
        return;
      }
    }
    stage = 'grid';
    layout = undefined;
    onApply(draft);
  }
</script>

<main class="mb-studio data-view" aria-label="Data">
  <header>
    <div class="trail">
      <strong>Data</strong>
      <span>/</span>
      {#if stage === 'source'}<span>Choose a source</span>
      {:else if stage === 'scope'}<span>{pending?.name}</span>
      {:else if active}
        <span title={active.source.name}>{active.source.name}</span>
        {#if active.table !== active.source.name}<span>/</span><span>{active.table}</span>{/if}
        {#if stage === 'mapping'}<span>/</span><span>Map fields</span>{/if}
      {/if}
    </div>
    <button class="outline" onclick={leave}>Back to Design</button>
  </header>
  <input
    hidden
    type="file"
    aria-label="Data file"
    {accept}
    bind:this={fileInput}
    onchange={(e) => {
      const file = e.currentTarget.files?.[0];
      e.currentTarget.value = '';
      if (file) return choose((signal) => openFile(file, signal), restoring);
    }}
  />
  <input
    hidden
    type="file"
    aria-label="Template file"
    accept=".json"
    bind:this={labelInput}
    onchange={(e) => {
      const file = e.currentTarget.files?.[0];
      e.currentTarget.value = '';
      if (file) return loadLayout(() => openTemplate(file));
    }}
  />
  {#if task}<div class="notice" role="status">Loading… <button onclick={stop}>Cancel loading</button></div>{/if}
  {#if error}<div class="notice" role="alert">{error}</div>{/if}
  {#if info}<div class="notice" role="status">{info}<button onclick={() => (info = '')}>Dismiss</button></div>{/if}
  <div class="workspace" inert={!!task}>
    {#if stage === 'source'}
      <div class="chooser">
        <h1>Choose a data source</h1>
        <p>Find the rows you need, then match them to your label.</p>
        <div class="sources">
          <button aria-label="Import from device" onclick={() => pickLocal()}>
            <svg viewBox="0 0 24 24" aria-hidden="true"
              ><path d="M4 20h16V8l-5-5H4zM14 3v6h6M12 17v-6m-3 3 3-3 3 3" /></svg
            >
            <b>Import from device</b>
            <small>CSV, TSV, JSON, JSONL, Excel, SQLite, DuckDB or Parquet</small>
          </button>
          <button aria-label="Load from Google Drive" disabled={!openDrive} onclick={() => pickCloud(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"
              ><path d="M9 3h6l7 12-3 5H5l-3-5zM9 3l7 12M5 20l7-12M8 15h14" /></svg
            >
            <b>Load from Google Drive</b><small>Browse data files and spreadsheets in Drive</small>
          </button>
          <button aria-label="Open Google Sheets" disabled={!openDrive} onclick={() => pickCloud(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"
              ><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M3 14h18M10 9v11" /></svg
            >
            <b>Open Google Sheets</b><small>Choose a spreadsheet, worksheet and range</small>
          </button>
        </div>
        <p>Files up to 16 MiB · Up to 25,000 rows, 256 columns and 500,000 cells per table.</p>
        {#if !openDrive}<p>
            Google Drive and Sheets are unavailable in this build. You can import a downloaded file.
          </p>{/if}
        {#if recent}
          <div class="row">
            <strong>Saved on this device</strong><button
              class="outline"
              disabled={!!recent.driveId && !openDrive}
              onclick={() => (recent?.driveId ? pickCloud(false, recent) : pickLocal(recent))}
              >{recent.name} {recent.driveId ? '' : '· Choose file again'}</button
            ><button onclick={forget}>Forget</button>
          </div>
        {/if}
        {#if active}<button class="outline" onclick={back}>Cancel</button>{/if}
      </div>
    {:else if stage === 'scope' && pending}
      <form
        class="chooser scope"
        onsubmit={(e) => {
          e.preventDefault();
          return run(read);
        }}
      >
        <h1>{pending.name}</h1>
        <label
          >{pending.kind === 'sheet' ? 'Worksheet' : 'Table'}<select bind:value={table}>
            {#each pending.tables as name (name)}<option>{name}</option>{/each}
          </select></label
        >
        {#if pending.kind === 'sheet'}
          <label>Range<input placeholder="A1:D100" bind:value={options.range} /></label>
          <p>Leave blank for the whole worksheet. All rows in the range are included, even hidden or filtered rows.</p>
        {:else if pending.kind === 'text'}
          <label
            >Delimiter<select bind:value={options.delimiter}>
              <option value={undefined}>Automatic</option><option value=",">Comma</option><option value=";"
                >Semicolon</option
              ><option value={'\t'}>Tab</option><option value="|">Pipe</option>
            </select></label
          >
        {/if}
        {#if pending.kind === 'sheet' || pending.kind === 'text'}
          <label>Header row<input type="number" min="1" step="1" required bind:value={options.header} /></label>
          <small>Count from the start of the selected range.</small>
        {/if}
        <div class="row">
          <button type="button" class="outline" onclick={back}>Cancel</button><button type="submit" class="primary"
            >Load rows</button
          >
        </div>
      </form>
    {/if}
    {#if active}
      <div class="grid-stage" hidden={stage !== 'grid'}>
        <div class="row">
          <button
            class="outline"
            onclick={() => {
              stage = 'source';
              error = '';
            }}>Change source</button
          >
          <button class="outline" onclick={refresh}>Refresh</button>
          {#if ['sheet', 'text'].includes(active.source.kind) || active.source.tables.length > 1}
            <button class="outline" onclick={adjust}>Source settings</button>
          {/if}
          {#if active.source.kind === 'sheet'}<small
              >{active.options.range || 'Whole worksheet'} · Includes hidden rows</small
            >{/if}
        </div>
        {#key active}
          <DataGrid table={active.data} bind:selection bind:query />
        {/key}
        <div class="row foot">
          <button onclick={leave}>Cancel</button>
          <span>{selection.length} selected</span>
          <button class="primary" disabled={!selection.length} onclick={map}
            >{current.elements.length
              ? `Map ${selection.length} ${selection.length === 1 ? 'row' : 'rows'}`
              : 'Choose template'}</button
          >
        </div>
      </div>
      {#if stage === 'mapping' && layout}
        <div class="row templates">
          <label
            >Label template
            <select
              value={layout === current ? 'current' : layout.id}
              onchange={(e) => {
                const value = e.currentTarget.value;
                changeLayout(
                  value === 'current' ? current : (library.find((doc) => doc.id === value) ?? defaultDocument()),
                );
              }}
            >
              <option value="current">Current · {current.title}</option>
              <option value="new">New label</option>
              {#each library as doc (doc.id)}<option value={doc.id}>{doc.title} · This device</option>{/each}
              {#if layout !== current && !library.some((doc) => doc.id === layout?.id)}<option value={layout.id}
                  >{layout.title}</option
                >{/if}
            </select>
          </label>
          <button class="outline" onclick={() => labelInput.click()}>Open template file</button>
          {#if pickTemplate}<button class="outline" onclick={() => loadLayout(pickTemplate!)}
              >Template from Drive</button
            >{/if}
          <small>Session only · Closing this tab discards unsaved records.</small>
        </div>
        {#key layout}
          <DataMapping
            {layout}
            table={active.data}
            ids={selection}
            saved={mapping}
            allowRemember={true}
            onUse={apply}
            onBack={(fields) => {
              mapping = fields;
              back();
            }}
            onExclude={(ids) => {
              const invalid = new Set(ids);
              selection = selection.filter((id) => !invalid.has(id));
              if (!selection.length) back();
            }}
          />
        {/key}
      {/if}
    {/if}
  </div>
</main>

<style>
  .data-view {
    height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--mble-surface);
  }
  header,
  .row,
  .trail {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    flex-wrap: wrap;
  }
  header {
    justify-content: space-between;
    padding: 0.75rem clamp(0.75rem, 3vw, 2.1rem);
    border-bottom: 1px solid var(--mble-border);
    background: var(--mble-background);
  }
  .trail {
    min-width: 0;
    flex: 1;
    flex-wrap: nowrap;
    color: var(--mble-text-muted);
  }
  .trail span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .trail strong {
    font-size: var(--mble-text-h4);
    color: var(--mble-text);
  }
  .workspace,
  .grid-stage {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
    flex: 1;
  }
  .workspace {
    padding: 1rem clamp(0.75rem, 3vw, 2.1rem);
    overflow: auto;
    width: 100%;
    max-width: 100rem;
    align-self: center;
    box-sizing: border-box;
  }
  .grid-stage[hidden] {
    display: none;
  }
  .chooser {
    width: min(100%, 56rem);
    margin: auto;
    overflow-wrap: anywhere;
  }
  h1 {
    font-size: var(--mble-text-view-title);
    letter-spacing: -0.03em;
    margin: 0;
  }
  p,
  small {
    color: var(--mble-text-muted);
    line-height: 1.55;
  }
  small {
    font-size: var(--mble-text-small);
  }
  .sources {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.9rem;
    margin: 1.5rem 0;
  }
  .sources button {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    align-items: start;
    padding: 1.25rem;
    border-color: var(--mble-border);
    border-radius: var(--mble-radius-md);
    text-align: left;
    background: var(--mble-background);
  }
  .sources button:enabled:hover {
    border-color: var(--mble-primary);
    background: var(--mble-primary-tint);
  }
  .sources b {
    font-size: var(--mble-text-h4);
  }
  svg {
    width: 1.55rem;
    height: 1.55rem;
    fill: none;
    stroke: var(--mble-primary);
    stroke-width: 1.6;
    stroke-linejoin: round;
    stroke-linecap: round;
    margin-bottom: 0.75rem;
  }
  .scope {
    display: grid;
    gap: 0.75rem;
    max-width: 32rem;
  }
  .scope p {
    margin: 0;
  }
  label {
    display: grid;
    gap: 0.3rem;
  }
  .scope .row {
    justify-content: end;
  }
  button.outline {
    border-color: var(--mble-border-strong);
    background: var(--mble-surface);
  }
  .notice {
    background: var(--mble-surface-muted);
    padding: 0.6rem 1rem;
    overflow-wrap: anywhere;
  }
  .notice[role='alert'] {
    color: var(--mble-danger);
  }
  .foot {
    justify-content: end;
    border-top: 1px solid var(--mble-border);
    padding-top: 0.75rem;
  }
  .foot span {
    margin-left: auto;
  }
  .templates {
    align-items: end;
  }
  .templates small {
    margin-left: auto;
  }
  .templates select {
    max-width: min(25rem, 100%);
  }
  @media (max-width: 48rem) {
    .sources {
      grid-template-columns: 1fr;
      margin: 1rem 0;
    }
    .sources button {
      display: grid;
      grid-template-columns: auto 1fr;
      align-items: center;
      padding: 1rem;
      gap: 0.15rem 1rem;
    }
    svg {
      grid-row: span 2;
      margin-bottom: 0;
    }
    .grid-stage {
      min-height: fit-content;
    }
    .foot {
      position: sticky;
      bottom: -1rem;
      z-index: var(--mble-z-panel-sticky);
      background: var(--mble-surface);
      padding-bottom: 1rem;
      gap: 0.2rem;
    }
    .row {
      gap: 0.25rem;
    }
    .workspace {
      padding-top: 0.6rem;
    }
  }
</style>
