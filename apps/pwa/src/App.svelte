<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { onMount } from 'svelte';
  import { BrandLockup } from '@makersbrain/ui/svelte';
  import {
    BatchPanel,
    DataView,
    emptyLayout,
    reviewQuantities,
    type DataDraft,
    type LabelDocument,
    CloudPrintClient,
    CloudPrintPanel,
    CloudPrintRoute,
    DirectPrintPanel,
    loadExternalResourceSettings,
    ExternalResourceConnectionsPanel,
    JobRecoveryPanel,
    JobJournal,
    LabelEditor,
    LaPostePanel,
    LocalServicePanel,
    SheetPanel,
    createEditorStore,
    defaultDocument,
    downloadBytes,
    exportSvg,
    EditorDatabase,
    prepareDocumentForOutput,
    printCurrentLabel,
    printableBoundsForResizedMedia,
    safeAreaForResizedMedia,
    serializeDocument,
    studioFileName,
    LocalApiPrintRoute,
    Modal,
    Menu,
    updateDocument,
    uuid,
    validateContinuousMedia,
    type CloudPrinter,
    continuousLimitsForPrinter,
    type EditorPreferences,
    type PersonalAssetContext,
    type ContinuousPrintOptions,
    type ExternalResourceConnection,
    type ExternalResourceProvider,
    type LocalApiConnection,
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
    type AssetKind,
    type AssetSourceRegistry,
    createAssetLibrary,
    createAssetSourceRegistry,
    createBrowserAssetSource,
    externalAssetSources,
    setStudioServices,
  } from '@makersbrain/studio-editor';
  import { createDocumentFileService } from './app/document-files.js';
  import { dataFileAccept, openDataFile } from './data/files.js';
  import { configuredDrive } from './google-drive/index.js';
  import { takeDriveLaunch } from './google-drive/launch.js';
  import StudioHome, { type NewDesign } from './home/StudioHome.svelte';
  import HomeAssets from './home/HomeAssets.svelte';
  import ReviewView, { type ReviewTab } from './review/ReviewView.svelte';
  import { createDriveSession } from './google-drive/session.svelte.js';
  import DriveAssets from './google-drive/DriveAssets.svelte';
  import DriveSettings from './google-drive/DriveSettings.svelte';
  import { createDriveAssetSource } from './google-drive/asset-source.js';
  import StorageSync from './storage/StorageSync.svelte';
  import { libraryText } from './locale.js';
  import { createDocumentSession } from './app/document-session.svelte.js';
  import { createPreferencePersistence } from './app/preference-persistence.svelte.js';
  import { loadPrinterSdk, sdkBuildLabel } from './sdk.js';
  /** Catalog server URL and token; "Storage and sync" can reach them through resourceSettings.catalogServer(). */
  const resourceSettings = loadExternalResourceSettings(localStorage, {
    defaultCatalogUrl: import.meta.env.VITE_ASSET_CATALOG_URL ?? 'http://127.0.0.1:8766',
  });
  const resourceManager = resourceSettings.manager;
  const original = createEditorStore(defaultDocument());
  let temporary = $state.raw<typeof original>();
  const editor = $derived(temporary ?? original);
  let browsing = $state(false);
  let dataStarted = $state(false);
  const quantityField = $derived(editor.document.template?.quantityField);
  const reviewCount = $derived(
    quantityField
      ? reviewQuantities(editor.document.template?.records ?? [], quantityField).total
      : (editor.document.template?.records.length ?? 0),
  );
  /** Data always returns to Design, also when it is chosen from Review. */
  function chooseData() {
    reviewing = '';
    dataStarted = true;
    browsing = true;
  }
  /** Review is a page over the hidden editor, which keeps its selection, zoom and inspector page. */
  let reviewing = $state<ReviewTab | ''>('');
  async function leaveReview() {
    reviewing = '';
    await tick();
    (document.querySelector('[data-workspace="review"]') as HTMLElement | null)?.focus();
  }
  /** Leaving the data view remounts the editor, so focus goes back to the switch that opened it. */
  async function returnToDesign() {
    browsing = false;
    await tick();
    [...document.querySelectorAll<HTMLElement>('[data-workspace="data"]')]
      .find((button) => button.checkVisibility?.() ?? true)
      ?.focus();
  }
  function useData(draft: DataDraft) {
    // Applying data from Home lands in the editor, so Return to original shows the label, not Home.
    leaveHome();
    // The original store continues to own the autosave and the linked Drive file.
    const working = createEditorStore(draft.document);
    working.setView({ ...editor.view, zoomMode: 'fit' });
    temporary = working;
    void returnToDesign();
    status = 'Editing a temporary copy. Your original label is still open.';
  }
  function endData() {
    if (
      !confirm('Close this working copy and return to the original label? Unsaved edits and records will be discarded.')
    )
      return;
    temporary = undefined;
    dataStarted = false;
    status = 'Returned to the original label.';
  }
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
  const database = new EditorDatabase();
  let status = $state('Ready');
  const blankFormats = [
    ['A4 Portrait', 210, 297],
    ['A4 Landscape', 297, 210],
    ['US Letter', 215.9, 279.4],
    ['A3', 297, 420],
    ['A5', 148, 210],
    ['Business Card', 89, 51],
  ] as const;
  let sdk = $state.raw<Awaited<ReturnType<typeof loadPrinterSdk>> | undefined>();
  let printers = $state.raw<PrinterDefinition[]>([]);
  let printerId = $state('');
  let progress = $state.raw<PrintProgress | undefined>();
  let apiToken = $state.raw(localStorage.getItem('mb-local-api-token') ?? '');
  let resourceProvider = $state.raw<ExternalResourceProvider | undefined>(resourceManager.selected());
  let connectionId = $state.raw(localStorage.getItem('mb-local-api-connection') ?? '');
  let localConnection = $state.raw<LocalApiConnection | undefined>();
  let cloudUrl = $state.raw(localStorage.getItem('mb-cloud-print-url') ?? '');
  let cloudTenant = $state.raw(localStorage.getItem('mb-cloud-print-tenant') ?? '');
  let cloudToken = $state('');
  let cloudPrinterId = $state.raw(localStorage.getItem('mb-cloud-print-printer') ?? '');
  let cloudPrinter = $state.raw<CloudPrinter | undefined>();
  let cloudClient = $state.raw<CloudPrintClient | undefined>();
  let cloudRoute = $state.raw<CloudPrintRoute | undefined>();
  let directRoute = $state.raw<PrintRoute | undefined>();
  let online = $state.raw(navigator.onLine);
  let theme = $state<'system' | 'light' | 'dark'>('system');
  let defaultRoute = $state('local-api');
  let sheet = $state.raw<SheetPreferencesV1 | undefined>();
  let updateAvailable = $state(false);
  const localRoute = new LocalApiPrintRoute({
    token: () => apiToken,
    connection: () => localConnection,
    journal: new JobJournal(database),
  });
  let selectedRoute = $state.raw<PrintRoute>(localRoute);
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
    !!selectedPrinterDefinition &&
      (selectedRoute.id === 'local-api'
        ? !!localConnection && localConnection.model === selectedPrinterDefinition.id
        : selectedRoute.id === 'cloud-api'
          ? !!cloudPrinter?.enabled && cloudPrinter.model === selectedPrinterDefinition.id
          : !!directRoute),
  );
  const primaryPrintLabel = $derived(
    selectedRoute.id === 'cloud-api' && !cloudPrinter?.online ? 'Queue print' : 'Print',
  );
  const persistence = {
    editor: original,
    database,
    files: createDocumentFileService(ensureSdk),
    prepare: (document: typeof editor.document) => prepareCurrent(true, selectedPrinterDefinition, document),
    status: (value: string) => (status = value),
  };
  const session = createDocumentSession(persistence);
  const service = configuredDrive();
  const drive = service && createDriveSession(service, persistence);
  let launch = $state.raw(takeDriveLaunch());
  let launchError = $state('');
  /**
   * Studio Home is the landing page. A reload returns to the editor when the user left it there, and a
   * Drive launch goes straight to the file.
   */
  const viewKey = 'mb-studio:view';
  let home = $state(
    (() => {
      if (untrack(() => launch)) return false;
      try {
        return globalThis.localStorage?.getItem(viewKey) !== 'editor';
      } catch {
        return true;
      }
    })(),
  );
  /** The inspector page the editor opens on when Home hands over, such as Assets. */
  let startTab = $state<'assets' | undefined>();
  /**
   * Asset sources for the Assets chooser: This browser (the IndexedDB library, shipped artwork and fonts, and
   * saved designs), My Drive (listed but skipped until the user connects it), the MakersBrain library and the
   * other external connections. Test mode can swap in stand-in sources to exercise the chooser.
   */
  const assetLibrary = createAssetLibrary(database);
  const browserSource = createBrowserAssetSource({ library: assetLibrary, database });
  const driveSource =
    drive?.library &&
    createDriveAssetSource({
      drive,
      library: drive.library,
      open: async (file) => (await persistence.files.open(file)).document,
    });
  void assetLibrary.restore().catch(() => {});
  const remoteSources = () => externalAssetSources(resourceManager, { online: () => online, favorites: assetLibrary });
  let externalSources = $state.raw(remoteSources());
  /** Bumped when a source's state changes, so an open chooser searches again. */
  let assetRevision = $state(0);
  /** Connections or the catalog server changed: rebuild the external sources. */
  function refreshExternalSources() {
    externalSources = remoteSources();
    assetRevision++;
  }
  const productionSources = createAssetSourceRegistry(() => [
    browserSource,
    ...(driveSource ? [driveSource] : []),
    ...externalSources,
  ]);
  const fakeSources = import.meta.env.MODE === 'test' && localStorage.getItem('mb-studio:test-asset-sources') === '1';
  let assetSources = $state.raw<AssetSourceRegistry | undefined>(fakeSources ? undefined : productionSources);
  let sourceStateRead = false;
  $effect(() => {
    // Connecting, choosing a library or going online changes what the chooser can search.
    void [drive?.connected, drive?.library?.current, drive?.library?.account, online];
    if (sourceStateRead) untrack(() => assetRevision++);
    sourceStateRead = true;
  });
  if (fakeSources)
    import('./testing/fake-asset-sources.js').then(
      ({ createFakeAssetRegistry }) => (assetSources = createFakeAssetRegistry()),
      (error: unknown) => (status = message(error)),
    );
  /** The editor's services. Getters let the editor follow the printer, the sources and a working copy. */
  setStudioServices({
    printing: {
      get sdk() {
        return sdk;
      },
      get materializer() {
        return sdk;
      },
      get printers() {
        return printers;
      },
      get printerId() {
        return printerId;
      },
      onPrinter: selectPrinter,
    },
    assets: {
      get resourceProvider() {
        return resourceProvider;
      },
      get sources() {
        return assetSources;
      },
      library: assetLibrary,
      get revision() {
        return assetRevision;
      },
    },
    host: {
      onStorageSettings: () => (dialog = 'storage'),
      get persistData() {
        return !temporary;
      },
      onChooseData: chooseData,
    },
  });
  /** Home shows the chooser as a page of its own, on the tab its button or card asked for. */
  let homeAssets = $state(false);
  let homeAssetKind = $state<AssetKind>('graphic');
  /** The Home button that opened the chooser, which gets focus back when it closes. */
  let homeAssetsOpener: AssetKind = 'graphic';
  function openHomeAssets(kind: AssetKind) {
    homeAssetKind = kind;
    homeAssetsOpener = kind;
    homeAssets = true;
  }
  async function closeHomeAssets() {
    homeAssets = false;
    await tick();
    document.querySelector<HTMLElement>(`.studio-home [data-home-return="${homeAssetsOpener}"]`)?.focus();
  }
  /** From Home, a graphic or font starts a blank design with it, and a template opens as a copy. */
  async function insertFromHome({ item, source, content, profile }: AssetInsertRequest) {
    if (content.kind === 'template') {
      editor.replace(templateDocument(content.document, item.title));
      homeAssets = false;
      leaveHome();
      status = `Opened ${item.title} as a new design.`;
      return status;
    }
    createDesign({ title: 'Design', width: 148, height: 105 });
    homeAssets = false;
    if (content.kind === 'graphic') await insertGraphic(editor, content.resource, sdk, undefined, profile);
    else applyFontContent(editor, content);
    status = `Started a design with ${item.title} from ${source.label}.`;
    return status;
  }
  let recent = $state.raw<LabelDocument[]>([]);
  $effect(() => {
    const view = home ? 'home' : 'editor';
    try {
      globalThis.localStorage?.setItem(viewKey, view);
    } catch {
      /* storage unavailable */
    }
  });
  $effect(() => {
    if (!home) return;
    void database
      .listDocuments()
      .then((documents) => (recent = documents.slice(0, 6)))
      .catch(() => (recent = []));
  });
  function leaveHome(tab?: 'assets') {
    startTab = tab;
    home = false;
  }
  /** The editor reads the start tab once on mount; later remounts keep the saved inspector page. */
  $effect(() => {
    if (!home && startTab) queueMicrotask(() => (startTab = undefined));
  });
  async function openRecent(document: LabelDocument) {
    editor.replace(structuredClone(document));
    leaveHome();
    status = `Opened ${document.title} from this browser.`;
    await database
      .saveRecent({ id: document.id, kind: 'document', openedAt: new Date().toISOString() })
      .catch(() => {});
  }
  async function openDriveLaunch() {
    if (!drive || !launch || launch === 'invalid' || drive.busy) return;
    launchError = '';
    if (await drive.open(undefined, launch)) launch = undefined;
    else if (launch) launchError = status;
  }
  function cancelDriveLaunch() {
    if (drive?.busy) drive.disconnect();
    launch = undefined;
  }
  const settingsService = service?.settings?.();
  async function restorePortable(next: EditorPreferences) {
    await database.savePreferences(next);
    const { gridSize, showGrid, showRulers, snapping } = next;
    editor.setView({ gridSize, showGrid, showRulers, snapping });
    theme = next.theme;
    sheet = next.sheet;
    applyTheme();
  }
  const preferencePersistence = createPreferencePersistence({
    database,
    read: preferences,
    apply: applyPreferences,
    ready: () => session.ready,
    view: () => [editor.view.gridSize, editor.view.showGrid, editor.view.showRulers, editor.view.snapping],
    status: (value) => (status = value),
  });
  onMount(() => {
    let disposed = false;
    const update = () => (updateAvailable = true);
    window.addEventListener('mb-pwa-update', update);
    void start().then(() => {
      if (disposed) preferencePersistence.dispose();
    });
    return () => {
      disposed = true;
      drive?.disconnect();
      preferencePersistence.dispose();
      window.removeEventListener('mb-pwa-update', update);
      void session.dispose();
    };
  });
  let dialog = $state('');
  /** What the My Drive section of Storage and sync shares with This browser. */
  const driveContext = $derived<PersonalAssetContext>({
    active: dialog === 'storage',
    saved: assetLibrary.savedResources,
    keep: async (item) => {
      await assetLibrary.importCollection([item]);
    },
    useBrowser: () => closeDialog(),
    drag: () => {},
    endDrag: () => {},
  });
  function closeDialog() {
    if (dialog === 'storage') assetRevision++;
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
    void preferencePersistence.save();
  }
  const saveState = $derived(
    drive?.saveState || (drive?.connected ? 'Local · ' + session.saveState : session.saveState),
  );
  async function start() {
    await preferencePersistence.restore();
    await session.start();
    void ensureSdk().catch((error) => (status = message(error)));
  }
  async function open(event?: Event) {
    await session.open((event?.currentTarget as HTMLInputElement)?.files?.[0]);
  }
  /** New opens Home, which offers blank designs, labels, templates and data. */
  function newDocument() {
    home = true;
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
    leaveHome();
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
  async function ensureSdk() {
    if (!sdk) {
      if (status === 'Ready') status = 'Loading printer SDK…';
      sdk = await loadPrinterSdk((event) => {
        if (event.outcome === 'failed') status = `Sheet ${event.operation} failed (${event.errorCode ?? 'unknown'}).`;
        else if (event.operation === 'export') status = `Sheet PDF built in ${Math.round(event.durationMs)} ms.`;
      });
      printers = await sdk.printerDefinitions();
      if (status === 'Loading printer SDK…') status = 'Ready';
    }
    return sdk;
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
      status = route.id === 'cloud-api' && !cloudPrinter?.online ? 'Queueing cloud print…' : 'Printing…';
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
  function storeToken() {
    localStorage.setItem('mb-local-api-token', apiToken);
    status = 'Local service token stored only in this browser.';
  }
  function storeResourceConnections(connections: ExternalResourceConnection[]) {
    resourceSettings.save(connections);
    refreshExternalSources();
  }
  function selectResourceConnection(id: string) {
    resourceProvider = resourceSettings.select(id);
    status = resourceProvider
      ? `Using external resources from ${resourceProvider.displayName}.`
      : 'External resources are disabled.';
  }
  function acceptToken(token: string) {
    apiToken = token;
    storeToken();
  }
  function acceptConnection(connection: LocalApiConnection | undefined, announce = true) {
    localConnection = connection;
    connectionId = connection?.id ?? '';
    if (connection) {
      localStorage.setItem('mb-local-api-connection', connection.id);
      printerId = connection.model;
      selectedRoute = localRoute;
      defaultRoute = localRoute.id;
      persistPreferences();
    } else localStorage.removeItem('mb-local-api-connection');
    if (announce)
      status = connection
        ? `Selected ${connection.id} via ${connection.transport.kind}.`
        : 'Select a persisted local printer connection.';
  }
  function acceptRoute(route: PrintRoute) {
    directRoute = route;
    selectedRoute = route;
    defaultRoute = route.id;
    persistPreferences();
  }
  function chooseRoute(id: string) {
    const route = id === 'local-api' ? localRoute : id === 'cloud-api' ? cloudRoute : directRoute;
    if (route) {
      selectedRoute = route;
      defaultRoute = route.id;
      persistPreferences();
    }
  }
  async function connectCloud() {
    try {
      const baseUrl = cloudUrl.trim().replace(/\/+$/, '');
      const tenantId = cloudTenant.trim();
      if (!cloudToken.trim()) throw new Error('Enter the print-only cloud token for this session.');
      const client = new CloudPrintClient({ baseUrl, tenantId, getAccessToken: () => cloudToken });
      await client.listPrinters();
      await client.negotiateCapabilities().catch(() => ({ nativeBatch: false, continuousOptions: false }));
      cloudUrl = baseUrl;
      cloudTenant = tenantId;
      cloudClient = client;
      cloudRoute = new CloudPrintRoute({ client, printer: () => cloudPrinter, journal: new JobJournal(database) });
      localStorage.setItem('mb-cloud-print-url', baseUrl);
      localStorage.setItem('mb-cloud-print-tenant', tenantId);
      selectedRoute = cloudRoute;
      defaultRoute = cloudRoute.id;
      persistPreferences();
      dialog = 'cloud';
      status = 'Cloud print session connected. The token will be forgotten when this page closes.';
    } catch (error) {
      status = message(error);
    }
  }
  function endCloudSession() {
    cloudToken = '';
    cloudClient = undefined;
    cloudRoute = undefined;
    cloudPrinter = undefined;
    if (selectedRoute.id === 'cloud-api') selectedRoute = localRoute;
    status = 'Cloud print token cleared from this session.';
  }
  function acceptCloudPrinter(value: CloudPrinter | undefined) {
    cloudPrinter = value;
    cloudPrinterId = value?.id ?? '';
    if (value) {
      localStorage.setItem('mb-cloud-print-printer', value.id);
      printerId = value.model;
      selectedRoute = cloudRoute ?? selectedRoute;
      status = `Selected cloud printer ${value.displayName}${value.online ? '' : ' (offline; current labels will queue)'}.`;
    } else localStorage.removeItem('mb-cloud-print-printer');
  }
  async function retryRecovered(job: import('@makersbrain/studio-editor').PersistedJob) {
    if (job.route === 'cloud-api') {
      if (!cloudRoute) {
        dialog = 'cloud-connect';
        status = 'Reconnect the cloud session to resume this job.';
        return;
      }
      const result = await cloudRoute.recover(job);
      status = `Cloud recovery: ${result.outcome}${result.error ? `: ${result.error}` : ''}.`;
      return;
    }
    if (job.route !== 'local-api') {
      status =
        'Reconnect through Direct browser print to start a new explicit hardware job; the interrupted job was not replayed.';
      return;
    }
    if (!localConnection) {
      status = 'Reconnect the saved local printer before resuming this job.';
      return;
    }
    const result = await localRoute.recover(job, undefined, (value) => (progress = value));
    status = `Local recovery: ${result.outcome}${result.error ? `: ${result.error}` : ''}.`;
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
  {#if temporary}<p class="pending">
      Review the batch before printing. Printer recovery may retain submitted labels.
    </p>{/if}
  {#if selectedRoute.id === 'cloud-api' && !cloudPrinter?.online}<p class="pending">
      Cloud batch printing requires the selected printer to be online. Queue only one current label while it is offline.
    </p>{/if}{#if sdk}<BatchPanel
      title=""
      document={editor.document}
      {quantityField}
      onQuantityChange={changeCount}
      {sdk}
      materializer={sdk}
      route={selectedRoute.id === 'cloud-api' && !cloudPrinter?.online ? undefined : selectedRoute}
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
  {#if selectedRoute.id === 'cloud-api' && !cloudPrinter?.online}<p class="pending">
      Cloud La Poste printing requires the selected printer to be online. Queue only one current label while it is
      offline.
    </p>{/if}{#if sdk}<LaPostePanel
      title=""
      {sdk}
      route={selectedRoute.id === 'cloud-api' && !cloudPrinter?.online ? undefined : selectedRoute}
      printRequest={printers.find((item) => item.id === printerId)
        ? { printer: printers.find((item) => item.id === printerId)!, copies: 1 }
        : undefined}
    />{:else}<p class="pending">Select a printer model to load the printer SDK first.</p>{/if}
{/snippet}

{#snippet workspaceSwitch()}
  <!-- Design, Data and Review keep the same document and rows; Data and Review return to Design. -->
  <div class="workspace-switch" role="group" aria-label="Workspace">
    <button type="button" aria-current={reviewing ? undefined : 'page'} onclick={() => reviewing && leaveReview()}
      >Design</button
    >
    <button type="button" data-workspace="data" disabled={!temporary && !session.ready} onclick={chooseData}
      >Data</button
    >
    <button
      type="button"
      data-workspace="review"
      class:primary={!!temporary && !reviewing}
      aria-current={reviewing ? 'page' : undefined}
      onclick={() => (reviewing ||= 'print')}
      >{reviewCount ? `Review ${reviewCount} ${reviewCount === 1 ? 'label' : 'labels'}` : 'Review'}</button
    >
  </div>
{/snippet}

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />
<div class="app">
  {#if dataStarted}
    <div hidden={!browsing} class="browse">
      <DataView
        current={editor.document}
        accept={dataFileAccept}
        openFile={openDataFile}
        openDrive={drive?.openData}
        pickTemplate={drive?.pickTemplate}
        openTemplate={async (file) => (await persistence.files.open(file)).document}
        onCancel={returnToDesign}
        onApply={useData}
      />
    </div>
  {/if}
  {#if !browsing && home && !temporary && homeAssets && assetSources}
    <HomeAssets
      registry={assetSources}
      bind:kind={homeAssetKind}
      onInsert={insertFromHome}
      onClose={closeHomeAssets}
      onSettings={() => (dialog = 'storage')}
      revision={assetRevision}
    >
      {#snippet brand()}<BrandLockup product="Studio" href="./" />{/snippet}
    </HomeAssets>
  {:else if !browsing && home && !temporary}
    <StudioHome
      formats={blankFormats}
      labelDefaults={{
        dpi: selectedPrinterDefinition?.dpi ?? 300,
        continuous: selectedPrinterDefinition?.continuousMedia?.supported ?? true,
      }}
      current={editor.document.elements.length
        ? { title: editor.document.title, elements: editor.document.elements.length }
        : undefined}
      {recent}
      dataReady={session.ready}
      onCreate={createDesign}
      onResume={() => leaveHome()}
      onOpenRecent={openRecent}
      onOpenFile={async (file) => {
        if (await session.open(file)) leaveHome();
      }}
      onOpenDrive={drive?.connected
        ? async () => {
            if (await drive.open()) leaveHome();
          }
        : undefined}
      onData={chooseData}
      onStorage={() => (dialog = 'storage')}
      onAssets={() => (assetSources ? openHomeAssets('graphic') : leaveHome('assets'))}
      onTemplates={assetSources ? () => openHomeAssets('template') : undefined}
      loadStock={async () => loadStockGroups(await ensureSdk(), printers, printerId)}
    >
      {#snippet brand()}<BrandLockup product="Studio" href="./" />{/snippet}
    </StudioHome>
  {:else if !browsing}
    <div class="design" class:working={!!temporary} hidden={!!reviewing}>
      {#if temporary}
        <nav class="batch-nav mb-studio" aria-label="Label workflow">
          <span>Session only · Autosave off</span>
          <button onclick={endData}>Return to original</button>
        </nav>
      {/if}
      {#key editor}
        <LabelEditor
          {editor}
          saveState={temporary ? 'Working copy' : saveState}
          initialTab={temporary ? 'data' : startTab}
        >
          {#snippet brand()}<BrandLockup product="Studio" href="./" />{/snippet}
          {#snippet menuStart()}<Menu label="File">
              {#if temporary}
                <button onclick={() => saveCopy(false)}>Save template</button>
                <button onclick={() => saveCopy(true)}>Save with records</button>
                <button onclick={exportJson} disabled={!!outputSettingsError}>Export JSON with records</button>
                <button onclick={endData}>Return to original</button>
              {:else}
                <button onclick={newDocument} title="Start a new design from Home">New</button>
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
                {#if drive}
                  <hr />
                  {#if drive.connected}
                    <button disabled={drive.busy} onclick={() => drive.open()}>Ouvrir depuis Drive</button>
                    <button
                      disabled={drive.busy || drive.readOnly || !!outputSettingsError}
                      onclick={() => drive.save('save')}>Enregistrer dans Drive</button
                    >
                    <button disabled={drive.busy || !!outputSettingsError} onclick={() => drive.save('copy')}
                      >Enregistrer une copie Drive</button
                    >
                    <button disabled={drive.busy || !!outputSettingsError} onclick={() => drive.save('template')}
                      >Créer un modèle Drive sans données</button
                    >
                    {#if drive.library?.current}
                      {#if !drive.linked}
                        <button disabled={drive.busy || !!outputSettingsError} onclick={() => drive.save('save', true)}
                          >{libraryText(
                            'Save label in another folder',
                            'Enregistrer l’étiquette dans un autre dossier',
                          )}</button
                        >
                      {/if}
                      <button disabled={drive.busy || !!outputSettingsError} onclick={() => drive.save('copy', true)}
                        >{libraryText(
                          'Save a copy in another folder',
                          'Enregistrer une copie dans un autre dossier',
                        )}</button
                      >
                      <button
                        disabled={drive.busy || !!outputSettingsError}
                        onclick={() => drive.save('template', true)}
                        >{libraryText(
                          'Save template in another folder',
                          'Enregistrer un modèle dans un autre dossier',
                        )}</button
                      >
                    {/if}
                    <button disabled={drive.busy} onclick={drive.logo}>Importer un logo Drive</button>
                  {:else if !drive.busy}
                    <button disabled={!session.ready} onclick={() => drive.connect()}>Connecter Google Drive</button>
                  {/if}
                  {#if drive.connected || drive.busy}
                    <button
                      onclick={() => {
                        drive.disconnect();
                        status = 'Drive déconnecté.';
                      }}>Déconnecter Drive</button
                    >
                  {/if}
                  {#if service?.install}
                    <button disabled={drive.busy || !session.ready} onclick={drive.install}
                      >{libraryText('Add Studio to Google Drive', 'Ajouter Studio à Google Drive')}</button
                    >
                  {/if}
                  {#if settingsService}
                    <button disabled={drive.busy || !session.ready} onclick={() => (dialog = 'drive-settings')}
                      >{libraryText('Drive settings backup', 'Sauvegarde des paramètres Drive')}</button
                    >
                  {/if}
                {/if}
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
              <label
                >Local API token<input
                  class="token"
                  type="password"
                  bind:value={apiToken}
                  onchange={storeToken}
                  placeholder="Token"
                  aria-label="Local service token"
                /></label
              >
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
              <button onclick={() => (reviewing = 'print')}>Batch printing…</button>
              <button onclick={() => (reviewing = 'sheet')}>Label sheet…</button>
              <button onclick={() => (reviewing = 'laposte')}>La Poste sheets…</button>
              <hr />
              <button onclick={() => (dialog = 'service')}>Local service…</button>
              <button onclick={() => (dialog = cloudRoute ? 'cloud' : 'cloud-connect')}>Cloud printers…</button>
              {#if cloudRoute}<button onclick={endCloudSession}>End cloud session</button>{/if}
              <button onclick={() => (dialog = 'jobs')}>Recover print jobs…</button>
            </Menu>{/snippet}
          {#snippet workspace()}{@render workspaceSwitch()}{/snippet}
          {#snippet actions()}
            <select
              value={selectedRoute.id}
              onchange={(event) => chooseRoute(event.currentTarget.value)}
              aria-label="Print route"
              class="route-select"
              ><option value="local-api">Local service</option>{#if directRoute}<option value={directRoute.id}
                  >Direct browser</option
                >{/if}{#if cloudRoute}<option value="cloud-api">Cloud</option>{/if}</select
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
                {localRoute}
                {localConnection}
                initialContinuous={continuousPrint}
                onContinuous={acceptContinuousPrint}
                onLocalConnection={acceptConnection}
                onConfigureLocal={() => (dialog = 'service')}
                onSelectLocal={() => chooseRoute('local-api')}
                onRoute={acceptRoute}
                onPrintError={(error) => (printFailure = error)}
                onMedia={applyPrinterMedia}
              />{:else}<p class="pending">Loading printer support…</p>{/if}{/snippet}
        </LabelEditor>
      {/key}
    </div>
    {#if reviewing}
      <ReviewView
        title={editor.document.title}
        active={reviewing}
        onSelect={(tab) => (reviewing = tab)}
        onBack={leaveReview}
      >
        {#snippet brand()}<BrandLockup product="Studio" href="./" />{/snippet}
        {#snippet workspace()}{@render workspaceSwitch()}{/snippet}
        {#snippet print()}{@render batchOutput()}{/snippet}
        {#snippet sheet()}{@render sheetOutput()}{/snippet}
        {#snippet laposte()}{@render laposteOutput()}{/snippet}
        {#snippet output()}
          <div class="export-output">
            <p>Download this design. PNG and PDF use the selected printer's resolution.</p>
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
              <button onclick={exportSvgFile}>Export SVG</button>
              <button onclick={exportJson} disabled={!!outputSettingsError} title={outputSettingsError || undefined}
                >{temporary ? 'Export JSON with records' : 'Export JSON'}</button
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
  {#if launch}
    <Modal open title={libraryText('Open from Google Drive', 'Ouvrir depuis Google Drive')} onClose={cancelDriveLaunch}>
      <section class="cloud-connect">
        {#if launch === 'invalid'}
          <p role="alert">
            {libraryText(
              'Select a single .mbs.json file in Drive and try again.',
              'Sélectionnez un seul fichier .mbs.json dans Drive et réessayez.',
            )}
          </p>
        {:else if !drive}
          <p role="alert">
            {libraryText('Google Drive is disabled in this editor.', 'Google Drive est désactivé dans cet éditeur.')}
          </p>
        {:else}
          <p>
            {libraryText(
              'Open the selected Studio file in this tab? Changes are saved to Drive only when you choose Save to Drive.',
              'Ouvrir le fichier Studio sélectionné dans cet onglet ? Utilisez « Enregistrer dans Drive » pour y enregistrer les modifications.',
            )}
          </p>
          {#if launchError}<p role="alert">{launchError}</p>{/if}
          <button disabled={!session.ready || drive.busy} onclick={openDriveLaunch}>
            {drive.busy
              ? libraryText('Opening…', 'Ouverture…')
              : libraryText('Open Studio file', 'Ouvrir le fichier Studio')}
          </button>
        {/if}
        <button onclick={cancelDriveLaunch}>{libraryText('Cancel', 'Annuler')}</button>
      </section>
    </Modal>
  {/if}
  {#if drive}
    {#if settingsService && dialog === 'drive-settings'}
      <Modal
        open
        title={libraryText('Drive settings backup', 'Sauvegarde des paramètres Drive')}
        onClose={() => (dialog = '')}
      >
        <DriveSettings {drive} service={settingsService} {preferences} apply={restorePortable} />
      </Modal>
    {/if}
    <Modal open={drive.conflict} title="Fichier modifié dans Drive" onClose={drive.dismiss}>
      <section class="cloud-connect">
        <p>La version dans Drive a changé. Recharger remplacera vos modifications locales.</p>
        <button onclick={drive.reload}>Confirmer le rechargement</button>
        <button
          onclick={() => {
            drive.dismiss();
            return drive.save('copy');
          }}>Enregistrer une copie Drive</button
        >
        <button onclick={drive.dismiss}>Garder les modifications locales</button>
      </section>
    </Modal>
  {/if}
  <Modal open={dialog === 'service'} title="Local service" onClose={() => (dialog = '')}
    ><LocalServicePanel
      title=""
      route={localRoute}
      onToken={acceptToken}
      onConnection={acceptConnection}
      selectedId={connectionId}
      paired={!!apiToken}
      active={dialog === 'service'}
    /></Modal
  >
  <Modal open={dialog === 'storage'} title="Storage and sync" size="lg" onClose={closeDialog}
    ><StorageSync
      settings={resourceSettings}
      onChange={refreshExternalSources}
      onExternalSources={() => (dialog = 'external-resources')}
    >
      {#snippet driveSection()}
        {#if drive?.library}
          <!-- Behind Home, Data or Review the design is hidden, so nothing here may insert into it. -->
          <DriveAssets
            {drive}
            library={drive.library}
            {editor}
            context={driveContext}
            canInsert={!browsing && !reviewing && !(home && !temporary)}
          />
          {#if settingsService}
            <button disabled={drive.busy || !session.ready} onclick={() => (dialog = 'drive-settings')}
              >{libraryText('Drive settings backup', 'Sauvegarde des paramètres Drive')}</button
            >
          {/if}
        {:else}
          <p class="pending">
            {libraryText('Google Drive is disabled in this editor.', 'Google Drive est désactivé dans cet éditeur.')}
          </p>
        {/if}
      {/snippet}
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
  <Modal open={dialog === 'cloud-connect'} title="Connect cloud printing" onClose={() => (dialog = '')}
    ><section class="cloud-connect">
      <label>Cloud service URL<input type="url" bind:value={cloudUrl} placeholder="https://print.example.com" /></label
      ><label>Tenant ID<input bind:value={cloudTenant} spellcheck="false" /></label><label
        >Print-only token<input type="password" bind:value={cloudToken} autocomplete="off" /></label
      ><button onclick={connectCloud} disabled={!cloudUrl.trim() || !cloudTenant.trim() || !cloudToken.trim()}
        >Connect for this session</button
      >
      <p>The service URL and tenant are remembered. The token stays only in memory and is forgotten on reload.</p>
    </section></Modal
  >
  <Modal open={dialog === 'cloud'} title="Cloud printers" onClose={() => (dialog = '')}
    >{#if cloudClient && cloudRoute}<CloudPrintPanel
        title=""
        client={cloudClient}
        route={cloudRoute}
        document={editor.document}
        printer={printers.find((item) => item.id === printerId)}
        selectedId={cloudPrinterId}
        onPrinter={acceptCloudPrinter}
      />{:else}<p class="pending">Connect a cloud print session first.</p>{/if}</Modal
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
  .token {
    width: 8rem;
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
  .pending {
    margin: 0;
    padding: 0.9rem;
    color: var(--mb-text-muted);
    font-size: 0.8125rem;
  }
  .cloud-connect {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.8rem;
  }
  .cloud-connect label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: 0.75rem;
  }
  .cloud-connect p {
    font-size: 0.75rem;
    color: var(--mb-text-muted);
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
