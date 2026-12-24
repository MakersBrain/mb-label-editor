<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { onMount } from 'svelte';
  import { BrandLockup } from '@makersbrain/ui/svelte';
  import {
    BatchPanel,
    DataView,
    emptyLayout,
    reviewQuantities,
    DirectPrintPanel,
    ExternalResourceConnectionsPanel,
    JobRecoveryPanel,
    LabelEditor,
    LaPostePanel,
    SheetPanel,
    createEditorStore,
    defaultDocument,
    downloadBytes,
    exportPrintPng,
    exportSvg,
    prepareDocumentForOutput,
    printCurrentLabel,
    printableBoundsForResizedMedia,
    safeAreaForResizedMedia,
    serializeDocument,
    studioFileName,
    Modal,
    Menu,
    updateDocument,
    uuid,
    validateContinuousMedia,
    continuousLimitsForPrinter,
    type EditorPreferences,
    type ContinuousPrintOptions,
    type ExternalResourceConnection,
    type PersistedJob,
    type PrinterDefinition,
    type PrintProgress,
    type PrintRoute,
    type SheetFillOrder,
    type SheetLayoutPreset,
    type SheetPreferencesV1,
    loadStockGroups,
    applyFontContent,
    insertGraphic,
    templateDocument,
    type AssetInsertRequest,
    setStudioServices,
  } from '@makersbrain/studio-editor';
  import { createApp } from './app/create-app.svelte.js';
  import { createIntegrationHost, type IntegrationSlot } from './app/integrations.svelte.js';
  import { createRoutes } from './app/routes.svelte.js';
  import { openDataFile } from './data/files.js';
  import { register as registerCloudPrint } from './integrations/cloud-print/cloud-print.svelte.js';
  import { register as registerGoogleDrive } from './integrations/google-drive/register.js';
  import { register as registerLocalAgent } from './integrations/local-agent/local-agent.svelte.js';
  import StudioHome, { type NewDesign } from './home/StudioHome.svelte';
  import HomeAssets from './home/HomeAssets.svelte';
  import ReviewView from './review/ReviewView.svelte';
  import StorageSync from './storage/StorageSync.svelte';
  import { dataFileAccept } from '@makersbrain/studio-editor/data';
  import { sdkBuildLabel } from '@makersbrain/studio-editor/engine';
  const original = createEditorStore(defaultDocument());
  function changeCount(row: number, value: string) {
    const template = editor.document.template;
    const field = quantityField;
    if (!field || !template?.records[row]) return;
    const records = template.records.slice();
    records[row] = { ...records[row], [field]: value };
    editor.execute(updateDocument({ template: { ...template, records } }, `cell:${row}:${field}`));
  }
  async function saveCopy(withRecords: boolean) {
    const copy = withRecords ? { ...editor.document, id: uuid() } : emptyLayout(editor.document);
    try {
      await database.saveDocument(copy);
      status = withRecords
        ? 'Saved a copy with records in the browser library.'
        : 'Saved a template without records in the browser library.';
    } catch (error) {
      status = message(error);
    }
  }
  let status = $state('Ready');
  const blankFormats = [
    ['A4 Portrait', 210, 297],
    ['A4 Landscape', 297, 210],
    ['US Letter', 215.9, 279.4],
    ['A3', 297, 420],
    ['A5', 148, 210],
    ['Business Card', 89, 51],
  ] as const;
  let printerId = $state('');
  let progress = $state.raw<PrintProgress | undefined>();
  let directRoute = $state.raw<PrintRoute | undefined>();
  let online = $state.raw(navigator.onLine);
  let theme = $state<'system' | 'light' | 'dark'>('system');
  let defaultRoute = $state('');
  let sheet = $state.raw<SheetPreferencesV1 | undefined>();
  let updateAvailable = $state(false);
  /** The footer's status line, which the services and the routes report to. */
  const statusLine = { get: () => status, set: (value: string) => (status = value) };
  /** The PWA's services: the database, the document and Drive sessions, the asset sources, preferences, the SDK. */
  // `editor`, `routes` and the callbacks below are declared later, so createApp must not call them synchronously.
  const app = createApp({
    editor: original,
    status: statusLine,
    prepare: (document) => prepareCurrent(true, selectedPrinterDefinition, document),
    online: () => online,
    printerId: () => printerId,
    onPrinter: selectPrinter,
    host: {
      onStorageSettings: () => (dialog = 'storage'),
      get persistData() {
        return !routes.workingCopy;
      },
      onChooseData: () => routes.chooseData(),
    },
    preferences: {
      read: preferences,
      apply: applyPreferences,
      view: () => [editor.view.gridSize, editor.view.showGrid, editor.view.showRulers, editor.view.snapping],
    },
  });
  setStudioServices(app.services);
  const { database, files, session, resourceSettings, ensureSdk, refreshExternalSources } = app;
  /**
   * Google Drive, the local agent and cloud printing add their print routes, menu items, dialogs and recovery here.
   * Like createApp, the host and the integrations must not call what is declared later synchronously.
   */
  const integrations = createIntegrationHost({
    studio: app,
    routes: () => routes,
    editor: () => editor,
    status: (value) => (status = value),
    printer: () => selectedPrinterDefinition,
    usePrinter: (id) => (printerId = id),
    progress: (value) => (progress = value),
    dialog: { get: () => dialog, set: (name) => (dialog = name), close: () => closeDialog() },
    outputError: () => outputSettingsError,
    rememberRoute: (id) => {
      defaultRoute = id;
      persistPreferences();
    },
    preferences: { read: preferences, restore: restorePortable },
  });
  registerGoogleDrive(integrations);
  registerLocalAgent(integrations);
  // Direct browser printing, which the printer panel connects, comes between the local service and the cloud.
  integrations.addPrintTarget({
    get id() {
      return directRoute?.id ?? '';
    },
    label: 'Direct browser',
    get route() {
      return directRoute;
    },
    ready: () => !!directRoute,
  });
  registerCloudPrint(integrations);
  // Until the preferences name another, the default route is the one a new session prints through.
  defaultRoute = integrations.selectedRoute.id;
  /** Home, Design, Data, Review, the working copy and the launch dialog. */
  const routes = createRoutes({ original, database, status: statusLine, ...integrations.launch });
  /** The store the pages edit: the working copy while one is open, otherwise the original. */
  const editor = $derived(routes.editor);
  const quantityField = $derived(editor.document.template?.quantityField);
  const reviewCount = $derived(
    quantityField
      ? reviewQuantities(editor.document.template?.records ?? [], quantityField).total
      : (editor.document.template?.records.length ?? 0),
  );
  const resourceManager = resourceSettings.manager;
  const sdk = $derived(app.sdk);
  const printers = $derived(app.printers);
  const assetSources = $derived(app.assetSources);
  const assetRevision = $derived(app.assetRevision);
  /** The route that prints the current label, and while it only queues single labels, what the app says. */
  const selectedRoute = $derived(integrations.selectedRoute);
  const queued = $derived(integrations.printTarget(selectedRoute.id)?.queued);
  let printing = $state(false);
  let printFailure = $state('');
  const defaultContinuousPrint: ContinuousPrintOptions = {
    cutMode: 'after-each',
    extraFeedBeforeMm: 0,
    extraFeedAfterMm: 0,
    chainCopies: false,
  };
  let continuousPrint = $state.raw<ContinuousPrintOptions>({ ...defaultContinuousPrint });
  let continuousPrintByPrinter = $state.raw<Record<string, ContinuousPrintOptions>>({});
  let continuousPrintPrinterId = $state('');
  const selectedPrinterDefinition = $derived(printers.find((item) => item.id === printerId));
  $effect(() => {
    const id = printerId;
    untrack(() => syncContinuousPrintPrinter(id));
  });
  const outputSettingsError = $derived(continuousSettingsError(editor.document, selectedPrinterDefinition));
  const printAvailable = $derived(
    !!selectedPrinterDefinition && !!integrations.printTarget(selectedRoute.id)?.ready(selectedPrinterDefinition),
  );
  const primaryPrintLabel = $derived(queued ? 'Queue print' : 'Print');
  /** From Home, a graphic or font starts a blank design with it, and a template opens as a copy. */
  async function insertFromHome({ item, source, content, profile }: AssetInsertRequest) {
    if (content.kind === 'template') {
      editor.replace(templateDocument(content.document, item.title));
      routes.dismissHomeAssets();
      routes.leaveHome();
      status = `Opened ${item.title} as a new design.`;
      return status;
    }
    createDesign({ title: 'Design', width: 148, height: 105 });
    routes.dismissHomeAssets();
    if (content.kind === 'graphic') await insertGraphic(editor, content.resource, sdk, undefined, profile);
    else applyFontContent(editor, content);
    status = `Started a design with ${item.title} from ${source.label}.`;
    return status;
  }
  async function restorePortable(next: EditorPreferences) {
    await database.savePreferences(next);
    const { gridSize, showGrid, showRulers, snapping } = next;
    editor.setView({ gridSize, showGrid, showRulers, snapping });
    theme = next.theme;
    sheet = next.sheet;
    applyTheme();
  }
  onMount(() => {
    const update = () => (updateAvailable = true);
    window.addEventListener('mb-pwa-update', update);
    void app.start();
    return () => {
      app.dispose();
      window.removeEventListener('mb-pwa-update', update);
    };
  });
  let dialog = $state('');
  function closeDialog() {
    if (dialog === 'storage') app.searchAssetsAgain();
    dialog = '';
  }
  function applyPreferences(preferences: EditorPreferences) {
    editor.setView({
      gridSize: preferences.gridSize,
      showGrid: preferences.showGrid,
      showRulers: preferences.showRulers,
      snapping: preferences.snapping,
    });
    printerId = preferences.defaultPrinterId ?? printerId;
    theme = preferences.theme;
    defaultRoute = preferences.defaultRoute ?? defaultRoute;
    sheet = preferences.sheet?.version === 1 ? preferences.sheet : undefined;
    continuousPrintByPrinter = continuousPrintPreferences(preferences.continuousPrint);
    continuousPrintPrinterId = '';
    syncContinuousPrintPrinter(printerId);
    applyTheme();
  }
  function preferences() {
    return {
      gridSize: editor.view.gridSize,
      showGrid: editor.view.showGrid,
      showRulers: editor.view.showRulers,
      snapping: editor.view.snapping,
      defaultPrinterId: printerId || undefined,
      defaultRoute,
      theme,
      sheet,
      continuousPrint: continuousPrintByPrinter,
    };
  }
  function applyTheme() {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }
  function persistPreferences() {
    void app.savePreferences();
  }
  const saveState = $derived(integrations.saveState);
  async function open(event?: Event) {
    await session.open((event?.currentTarget as HTMLInputElement)?.files?.[0]);
  }
  function createDesign({ title, width, height, label }: NewDesign) {
    const document = defaultDocument();
    document.title = title;
    const inset = Math.max(0, Math.min(label?.safe ?? 0, Math.min(width, height) / 2));
    document.media = {
      ...document.media,
      width,
      height,
      orientation: width < height ? 'portrait' : 'landscape',
      printableBounds: { x: 0, y: 0, width, height },
      dpi: label ? label.dpi : document.media.dpi,
      shape: label ? label.shape : 'rectangle',
      bleedMm: label ? Math.max(0, label.bleed) : 0,
      safeArea: { x: inset, y: inset, width: width - inset * 2, height: height - inset * 2 },
      showCutLine: !!label?.cut,
      registrationMarks: !!label?.marks,
    };
    editor.replace(document);
    routes.leaveHome();
    const stockPrinter = label?.printerId && printers.find((item) => item.id === label.printerId);
    if (stockPrinter && stockPrinter.id !== printerId) selectPrinter(stockPrinter.id);
    status = stockPrinter ? `Created ${title} for ${stockPrinter.displayName}.` : `Created ${title}.`;
  }
  async function save() {
    await session.save();
  }
  async function exportJson() {
    try {
      const prepared = await prepareCurrent(true);
      const filename = studioFileName(editor.document.title);
      downloadBytes(new TextEncoder().encode(serializeDocument(prepared.document)), {
        filename,
        mimeType: 'application/json',
      });
      status = 'Exported JSON.';
    } catch (error) {
      status = message(error);
    }
  }
  async function prepareCurrent(
    preserveTemplateSource = false,
    printer = selectedPrinterDefinition,
    document = editor.document,
  ) {
    const loaded = await ensureSdk();
    return await prepareDocumentForOutput(
      document,
      { materializer: loaded, measurer: loaded },
      { limits: continuousLimitsForPrinter(printer), preserveTemplateSource },
    );
  }
  function continuousSettingsError(
    document: import('@makersbrain/studio-editor').LabelDocument,
    printer: PrinterDefinition | undefined,
  ) {
    try {
      validateContinuousMedia(document, continuousLimitsForPrinter(printer));
      return '';
    } catch (error) {
      return message(error);
    }
  }
  function selectPrinter(id: string) {
    printerId = id;
    persistPreferences();
    status = id
      ? `Selected ${printers.find((item) => item.id === id)?.displayName ?? id}. Connect it in the printer panel.`
      : 'Select a printer model.';
  }
  function syncContinuousPrintPrinter(id: string) {
    if (continuousPrintPrinterId === id) return;
    continuousPrintPrinterId = id;
    continuousPrint = { ...(continuousPrintByPrinter[id] ?? defaultContinuousPrint) };
  }
  function acceptContinuousPrint(value: ContinuousPrintOptions) {
    continuousPrint = { ...value };
    if (printerId) continuousPrintByPrinter = { ...continuousPrintByPrinter, [printerId]: { ...value } };
    persistPreferences();
  }
  function continuousPrintPreferences(value: unknown): Record<string, ContinuousPrintOptions> {
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(
      Object.entries(value)
        .filter((entry): entry is [string, ContinuousPrintOptions] => isContinuousPrintOptions(entry[1]))
        .map(([id, options]) => [id, { ...options }]),
    );
  }
  function isContinuousPrintOptions(value: unknown): value is ContinuousPrintOptions {
    if (!value || typeof value !== 'object') return false;
    const item = value as Partial<ContinuousPrintOptions>;
    return (
      ['after-each', 'after-job', 'none'].includes(item.cutMode ?? '') &&
      Number.isFinite(item.extraFeedBeforeMm) &&
      Number.isFinite(item.extraFeedAfterMm) &&
      typeof item.chainCopies === 'boolean'
    );
  }
  async function preview() {
    try {
      const loaded = await ensureSdk();
      const prepared = await prepareCurrent();
      const raster = await loaded.render(prepared.document, { exactThermal: true });
      status = `Thermal preview: ${raster.width} × ${raster.height} dots`;
    } catch (error) {
      status = message(error);
    }
  }
  async function exportFile(kind: 'png' | 'pdf') {
    try {
      const loaded = await ensureSdk();
      const prepared = await prepareCurrent();
      const data =
        kind === 'png' ? await loaded.exportPng(prepared.document) : await loaded.exportPdf([prepared.document]);
      downloadBytes(data, { filename: `label.${kind}`, mimeType: kind === 'png' ? 'image/png' : 'application/pdf' });
      status = `Exported ${kind.toUpperCase()}.`;
    } catch (error) {
      status = message(error);
    }
  }
  async function exportSvgFile() {
    try {
      const prepared = await prepareCurrent();
      const data = exportSvg(prepared.document, { templateSource: editor.document });
      downloadBytes(data, { filename: 'label.svg', mimeType: 'image/svg+xml' });
      status = 'Exported SVG.';
    } catch (error) {
      status = message(error);
    }
  }
  /** The colour image a print shop takes. The other PNG is the thermal printer's own dots. */
  async function exportPrintImage() {
    try {
      const prepared = await prepareCurrent();
      const image = await exportPrintPng(prepared.document);
      const name = editor.document.title.trim() || 'Untitled';
      downloadBytes(image.bytes, { filename: `${name}-print.png`, mimeType: 'image/png' });
      status = `Exported print PNG: ${image.width} × ${image.height} pixels at ${image.dpi} DPI.`;
    } catch (error) {
      status = message(error);
    }
  }
  async function print() {
    if (printing) return;
    printing = true;
    progress = undefined;
    try {
      const loaded = await ensureSdk();
      const printer = printers.find((item) => item.id === printerId);
      if (!printer) throw new Error('Select a printer model.');
      const prepared = await prepareCurrent(false, printer);
      const route = selectedRoute;
      status = integrations.printTarget(route.id)?.queued?.status ?? 'Printing…';
      const modes =
        printer.continuousMedia?.cutModes.filter(
          (mode) => mode !== 'after-job' || route.supportsNativeBatch !== false,
        ) ?? [];
      const cut = modes.includes(continuousPrint.cutMode)
        ? continuousPrint
        : { ...continuousPrint, cutMode: modes[0] ?? 'none' };
      const result = await printCurrentLabel(route, loaded, {
        document: prepared.document,
        printer,
        copies: 1,
        ...(editor.document.media.shape === 'continuous' && printer.continuousMedia ? { continuous: cut } : {}),
        onProgress: (value) => (progress = value),
      });
      status =
        result.outcome === 'completed'
          ? `${route.id.startsWith('web-') ? 'Sent' : 'Printed'} ${result.bytesSent} bytes`
          : `${result.outcome}: ${result.error ?? 'Check the printer before retrying.'}`;
      if (result.outcome !== 'completed' && result.outcome !== 'cancelled-before-send') printFailure = status;
    } catch (error) {
      status = message(error);
      printFailure = status;
    } finally {
      printing = false;
    }
  }
  function storeResourceConnections(connections: ExternalResourceConnection[]) {
    resourceSettings.save(connections);
    refreshExternalSources();
  }
  function selectResourceConnection(id: string) {
    const resourceProvider = app.selectResourceConnection(id);
    status = resourceProvider
      ? `Using external resources from ${resourceProvider.displayName}.`
      : 'External resources are disabled.';
  }
  function acceptRoute(route: PrintRoute) {
    directRoute = route;
    integrations.selectRoute(route);
  }
  function chooseRoute(id: string) {
    const route = integrations.printTarget(id)?.route;
    if (route) integrations.selectRoute(route);
  }
  async function retryRecovered(job: PersistedJob) {
    const recover = integrations.printTarget(job.route)?.recover;
    if (recover) return await recover(job);
    status =
      'Reconnect through Direct browser print to start a new explicit hardware job; the interrupted job was not replayed.';
  }
  function applyPrinterMedia(media: { width: number; height: number; shape: 'rectangle' | 'round' | 'continuous' }) {
    const next = {
      ...editor.document.media,
      width: media.width,
      height: media.height,
      shape: media.shape,
      printableBounds: printableBoundsForResizedMedia(editor.document.media, media.width, media.height),
      safeArea: safeAreaForResizedMedia(editor.document.media, media.width, media.height),
    };
    editor.execute(updateDocument({ media: next }));
    status = `Label media set to ${media.width} × ${media.height} mm · ${media.shape}.`;
  }
  function rememberSheet(layoutId: string, fillOrder: SheetFillOrder, custom?: NonNullable<SheetLayoutPreset['grid']>) {
    sheet = { version: 1, layoutId, fillOrder, ...(custom ? { lastCustomGrid: custom } : {}) };
    persistPreferences();
  }
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
</script>

{#snippet batchOutput()}
  {#if routes.workingCopy}<p class="pending">
      Review the batch before printing. Printer recovery may retain submitted labels.
    </p>{/if}
  {#if queued}<p class="pending">
      {queued.batch}
    </p>{/if}{#if sdk}<BatchPanel
      title=""
      document={editor.document}
      {quantityField}
      onQuantityChange={changeCount}
      {sdk}
      materializer={sdk}
      route={queued ? undefined : selectedRoute}
      printer={printers.find((item) => item.id === printerId)}
      continuous={continuousPrint}
    />{:else}<p class="pending">Select a printer model to load the printer SDK first.</p>{/if}
{/snippet}
{#snippet sheetOutput()}
  {#if sdk}<SheetPanel
      document={editor.document}
      exporter={sdk}
      materializer={sdk}
      measurer={sdk}
      initialPreferences={sheet}
      onLayout={rememberSheet}
      onStatus={(value) => (status = value)}
    />{:else}<p class="pending">Loading sheet export support…</p>{/if}
{/snippet}
{#snippet laposteOutput()}
  {#if queued}<p class="pending">
      {queued.laposte}
    </p>{/if}{#if sdk}<LaPostePanel
      title=""
      {sdk}
      route={queued ? undefined : selectedRoute}
      printRequest={printers.find((item) => item.id === printerId)
        ? { printer: printers.find((item) => item.id === printerId)!, copies: 1 }
        : undefined}
    />{:else}<p class="pending">Select a printer model to load the printer SDK first.</p>{/if}
{/snippet}

{#snippet parts(slot: IntegrationSlot)}{#each integrations.parts(slot) as part, index (index)}<part.component
      {...part.props}
    />{/each}{/snippet}

{#snippet workspaceSwitch()}
  <!-- Design, Data and Review keep the same document and rows; Data and Review return to Design. -->
  <div class="workspace-switch" role="group" aria-label="Workspace">
    <button
      type="button"
      aria-current={routes.reviewing ? undefined : 'page'}
      onclick={() => routes.reviewing && routes.leaveReview()}>Design</button
    >
    <button
      type="button"
      data-workspace="data"
      disabled={!routes.workingCopy && !session.ready}
      onclick={routes.chooseData}>Data</button
    >
    <button
      type="button"
      data-workspace="review"
      class:primary={!!routes.workingCopy && !routes.reviewing}
      aria-current={routes.reviewing ? 'page' : undefined}
      onclick={() => routes.openReview()}
      >{reviewCount ? `Review ${reviewCount} ${reviewCount === 1 ? 'label' : 'labels'}` : 'Review'}</button
    >
  </div>
{/snippet}

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />
<div class="app">
  {#if routes.dataStarted}
    <div hidden={!routes.browsing} class="browse">
      <DataView
        current={editor.document}
        accept={dataFileAccept}
        openFile={openDataFile}
        openTemplate={async (file) => (await files.open(file)).document}
        onCancel={routes.returnToDesign}
        onApply={routes.useData}
        {...integrations.props.data}
      />
    </div>
  {/if}
  {#if !routes.browsing && routes.home && !routes.workingCopy && routes.homeAssets}
    <HomeAssets
      registry={assetSources}
      bind:kind={routes.homeAssetKind}
      onInsert={insertFromHome}
      onClose={routes.closeHomeAssets}
      onSettings={() => (dialog = 'storage')}
      revision={assetRevision}
    >
      {#snippet brand()}<BrandLockup product="Studio" href="./" />{/snippet}
    </HomeAssets>
  {:else if !routes.browsing && routes.home && !routes.workingCopy}
    <StudioHome
      formats={blankFormats}
      labelDefaults={{
        dpi: selectedPrinterDefinition?.dpi ?? 300,
        continuous: selectedPrinterDefinition?.continuousMedia?.supported ?? true,
      }}
      current={editor.document.elements.length
        ? { title: editor.document.title, elements: editor.document.elements.length }
        : undefined}
      recent={routes.recent}
      dataReady={session.ready}
      onCreate={createDesign}
      onResume={() => routes.leaveHome()}
      onOpenRecent={routes.openRecent}
      onOpenFile={async (file) => {
        if (await session.open(file)) routes.leaveHome();
      }}
      onData={routes.chooseData}
      onStorage={() => (dialog = 'storage')}
      onAssets={() => routes.openHomeAssets('graphic')}
      onTemplates={() => routes.openHomeAssets('template')}
      loadStock={async () => loadStockGroups(await ensureSdk(), printers, printerId)}
      {...integrations.props.home}
    >
      {#snippet brand()}<BrandLockup product="Studio" href="./" />{/snippet}
    </StudioHome>
  {:else if !routes.browsing}
    <div class="design" class:working={!!routes.workingCopy} hidden={!!routes.reviewing}>
      {#if routes.workingCopy}
        <nav class="batch-nav mb-studio" aria-label="Label workflow">
          <span>Session only · Autosave off</span>
          <button onclick={routes.endData}>Return to original</button>
        </nav>
      {/if}
      {#key editor}
        <LabelEditor
          {editor}
          saveState={routes.workingCopy ? 'Working copy' : saveState}
          initialTab={routes.workingCopy ? 'data' : routes.startTab}
        >
          {#snippet brand()}<BrandLockup product="Studio" href="./" />{/snippet}
          {#snippet menuStart()}<Menu label="File">
              {#if routes.workingCopy}
                <button onclick={() => saveCopy(false)}>Save template</button>
                <button onclick={() => saveCopy(true)}>Save with records</button>
                <button onclick={exportJson} disabled={!!outputSettingsError}>Export JSON with records</button>
                <button onclick={routes.endData}>Return to original</button>
              {:else}
                <button onclick={routes.openHome} title="Start a new design from Home">New</button>
                <hr />
                <button onclick={() => open()}>Open picker</button>
                <label class="file"
                  >Upload<input type="file" accept=".mbs.json,.json,application/json" onchange={open} /></label
                >
                <button onclick={save} disabled={!!outputSettingsError} title={outputSettingsError || undefined}
                  >Save</button
                >
                <button onclick={exportJson} disabled={!!outputSettingsError} title={outputSettingsError || undefined}
                  >Export JSON</button
                >
                {@render parts('file-menu')}
              {/if}
              <hr />
              <button onclick={preview} disabled={!!outputSettingsError} title={outputSettingsError || undefined}
                >Thermal preview</button
              >
              <button
                onclick={() => exportFile('png')}
                disabled={!!outputSettingsError}
                title={outputSettingsError || undefined}>Export PNG</button
              >
              <button
                onclick={() => exportFile('pdf')}
                disabled={!!outputSettingsError}
                title={outputSettingsError || undefined}>Export PDF</button
              >
              <button onclick={exportPrintImage}>Export print PNG</button>
              <button onclick={exportSvgFile}>Export SVG</button>
              <hr />
              <label
                >Theme<select
                  bind:value={theme}
                  onchange={() => {
                    applyTheme();
                    persistPreferences();
                  }}><option>system</option><option>light</option><option>dark</option></select
                ></label
              >
              {@render parts('file-settings')}
              <hr />
              <button onclick={() => (dialog = 'storage')}>Storage and sync…</button>
              <button onclick={() => (dialog = 'external-resources')}>External resources…</button>
              {#if updateAvailable}<button onclick={() => location.reload()}>Update application</button>{/if}
            </Menu>
          {/snippet}
          {#snippet menuEnd()}<Menu label="Print">
              <button
                onclick={print}
                disabled={printing || !printAvailable || !!outputSettingsError}
                title={outputSettingsError || undefined}
                >{primaryPrintLabel} current label via {selectedRoute.label}</button
              >
              <button onclick={() => routes.openReview('print')}>Batch printing…</button>
              <button onclick={() => routes.openReview('sheet')}>Label sheet…</button>
              <button onclick={() => routes.openReview('laposte')}>La Poste sheets…</button>
              <hr />
              {@render parts('print-menu')}
              <button onclick={() => (dialog = 'jobs')}>Recover print jobs…</button>
            </Menu>{/snippet}
          {#snippet workspace()}{@render workspaceSwitch()}{/snippet}
          {#snippet actions()}
            <select
              value={selectedRoute.id}
              onchange={(event) => chooseRoute(event.currentTarget.value)}
              aria-label="Print route"
              class="route-select"
              >{#each integrations.printTargets as target, index (index)}{#if target.route}<option value={target.id}
                    >{target.label}</option
                  >{/if}{/each}</select
            >
            <select
              value={printerId}
              onchange={(event) => selectPrinter(event.currentTarget.value)}
              onfocus={() => void ensureSdk()}
              aria-label="Printer model"
              class="model-select"
              ><option value="">Printer model</option>{#each printers as printer (printer.id)}<option value={printer.id}
                  >{printer.displayName}</option
                >{/each}</select
            >
            <button
              class="primary"
              onclick={print}
              disabled={printing || !printAvailable || !!outputSettingsError}
              title={outputSettingsError || undefined}>{primaryPrintLabel}</button
            >
          {/snippet}
          {#snippet sidebar()}{#if sdk}<DirectPrintPanel
                document={editor.document}
                {sdk}
                materializer={sdk}
                printer={printers.find((item) => item.id === printerId)}
                {database}
                initialContinuous={continuousPrint}
                onContinuous={acceptContinuousPrint}
                onRoute={acceptRoute}
                onPrintError={(error) => (printFailure = error)}
                onMedia={applyPrinterMedia}
                {...integrations.props.printPanel}
              />{:else}<p class="pending">Loading printer support…</p>{/if}{/snippet}
        </LabelEditor>
      {/key}
    </div>
    {#if routes.reviewing}
      <ReviewView
        title={editor.document.title}
        active={routes.reviewing}
        onSelect={(tab) => routes.openReview(tab)}
        onBack={routes.leaveReview}
      >
        {#snippet brand()}<BrandLockup product="Studio" href="./" />{/snippet}
        {#snippet workspace()}{@render workspaceSwitch()}{/snippet}
        {#snippet print()}{@render batchOutput()}{/snippet}
        {#snippet sheet()}{@render sheetOutput()}{/snippet}
        {#snippet laposte()}{@render laposteOutput()}{/snippet}
        {#snippet output()}
          <div class="export-output">
            <p>
              Download this design. PNG and PDF use the selected printer's resolution. For a print shop, use print PNG:
              full colour at 300 DPI, with the bleed.
            </p>
            <div class="export-actions">
              <button
                onclick={() => exportFile('png')}
                disabled={!!outputSettingsError}
                title={outputSettingsError || undefined}>Export PNG</button
              >
              <button
                onclick={() => exportFile('pdf')}
                disabled={!!outputSettingsError}
                title={outputSettingsError || undefined}>Export PDF</button
              >
              <button onclick={exportPrintImage}>Export print PNG</button>
              <button onclick={exportSvgFile}>Export SVG</button>
              <button onclick={exportJson} disabled={!!outputSettingsError} title={outputSettingsError || undefined}
                >{routes.workingCopy ? 'Export JSON with records' : 'Export JSON'}</button
              >
            </div>
          </div>
        {/snippet}
      </ReviewView>
    {/if}
  {/if}
  <footer aria-live="polite">
    <span class:offline={!online}>{online ? 'Online' : 'Offline — local editing and export remain available'}</span> · {status}{#if progress}
      · action {progress.action}/{progress.actions}, {progress.bytesSent}/{progress.totalBytes} bytes{/if}<span
      class="build"
      ><span title="Editor build">tag-{__MB_BUILD_TAG__}</span> · {#if sdk}<span
          title={`Printer SDK ${sdk.buildInfo.name} ${sdk.buildInfo.version}, commit ${sdk.buildInfo.commit}${sdk.buildInfo.dirty ? ' (modified tree)' : ''}`}
          >sdk-{sdkBuildLabel(sdk.buildInfo)}</span
        >{:else}<span title="Printer SDK (WebAssembly)">sdk-loading</span>{/if}</span
    >
  </footer>
  <Modal open={!!printFailure} title="Print problem" onClose={() => (printFailure = '')}>
    <p class="pending" role="alert">{printFailure}</p>
  </Modal>
  {@render parts('dialogs')}
  <Modal open={dialog === 'storage'} title="Storage and sync" size="lg" onClose={closeDialog}
    ><StorageSync
      settings={resourceSettings}
      onChange={refreshExternalSources}
      onExternalSources={() => (dialog = 'external-resources')}
    >
      {#snippet driveSection()}{@render parts('storage')}{/snippet}
    </StorageSync></Modal
  >
  <Modal open={dialog === 'external-resources'} title="External resources" size="lg" onClose={() => (dialog = '')}
    ><ExternalResourceConnectionsPanel
      title=""
      manager={resourceManager}
      onChange={storeResourceConnections}
      onSelect={selectResourceConnection}
    /></Modal
  >
  <Modal open={dialog === 'jobs'} title="Recover print jobs" onClose={() => (dialog = '')}
    ><JobRecoveryPanel title="" {database} onRetry={retryRecovered} /></Modal
  >
</div>

<style>
  .design,
  .browse {
    min-width: 0;
    min-height: 0;
  }
  .design[hidden] {
    display: none;
  }
  .design.working {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
  }
  .export-output {
    display: grid;
    gap: 0.75rem;
  }
  .export-output p {
    margin: 0;
    color: var(--mble-text-muted);
  }
  .export-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .batch-nav {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
    padding: 0.3rem 0.7rem;
    border-bottom: 1px solid var(--mble-border);
  }
  .batch-nav span {
    margin-left: auto;
    color: var(--mble-text-muted);
  }
  /* Between 64rem and 90rem the bar keeps one row: the product name gives way and the printer selects narrow. */
  @media (max-width: 90rem) {
    .design :global(.mb-lockup-product) {
      display: none;
    }
    .route-select,
    .model-select {
      max-width: 8.5rem;
    }
  }
  .workspace-switch {
    display: inline-flex;
    padding: 2px;
    gap: 2px;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-md);
    background: var(--mble-surface-sunken);
  }
  .workspace-switch button {
    border-color: transparent;
    background: transparent;
  }
  .workspace-switch button[aria-current='page'] {
    background: var(--mble-surface);
    border-color: var(--mble-border);
    font-weight: 600;
  }
  .workspace-switch button.primary {
    background: var(--mble-primary);
    border-color: var(--mble-primary);
    color: var(--mble-primary-text);
  }
  .app {
    height: 100dvh;
    min-width: 0;
    overflow: hidden;
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
  }
  .app :global(.mb-lockup) {
    white-space: nowrap;
  }
  .app :global(.menu > .sheet) {
    max-height: calc(100dvh - 5rem);
    overflow-y: auto;
  }
  .file {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    width: 100%;
    padding: 0.3rem 0.45rem;
    border-radius: var(--mb-radius-sm);
    cursor: pointer;
  }
  .file:hover {
    background: var(--mb-surface-2);
  }
  .file input[type='file'] {
    position: absolute;
    opacity: 0;
    width: 1px;
  }
  .primary {
    background: var(--mb-accent);
    color: var(--mb-text-on-accent);
    border: 1px solid var(--mb-accent);
    border-radius: var(--mb-radius-sm);
    padding: 0.28rem 0.55rem;
    white-space: nowrap;
    cursor: pointer;
  }
  .primary:hover:not(:disabled) {
    background: var(--mb-accent-hover);
    border-color: var(--mb-accent-hover);
  }
  .primary:disabled {
    opacity: 0.45;
    cursor: default;
  }
  /* Copied to cloud-print/CloudPrintDialogs.svelte and google-drive/DriveStorage.svelte, whose notices moved there. */
  .pending {
    margin: 0;
    padding: 0.9rem;
    color: var(--mb-text-muted);
    font-size: 0.8125rem;
  }
  footer {
    display: flex;
    gap: 1rem;
    align-items: baseline;
    justify-content: space-between;
    padding: 0.35rem calc(1rem + env(safe-area-inset-right, 0px)) calc(0.35rem + env(safe-area-inset-bottom, 0px))
      calc(1rem + env(safe-area-inset-left, 0px));
    background: var(--mb-bg);
    color: var(--mb-text-muted);
    border-top: var(--mb-border);
    font-size: 0.75rem;
    white-space: nowrap;
    overflow: hidden;
  }
  footer > :first-child {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  footer .build {
    flex: none;
    font-family: monospace;
  }
  @media (max-width: 40rem) {
    footer .build {
      display: none;
    }
  }
  .offline {
    color: var(--mb-warning);
  }
  @media (max-width: 90rem) {
    .app :global(.appbar select) {
      max-width: 9rem;
    }
  }
  @media (max-width: 48rem) {
    .app :global(.appbar select) {
      max-width: 7.5rem;
    }
  }
</style>
