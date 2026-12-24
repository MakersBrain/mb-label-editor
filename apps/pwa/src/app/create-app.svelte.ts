// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Builds the PWA's services in one place: the external resource settings, the browser database, the document and
 * Drive sessions, the asset sources, preference persistence and the printer SDK. `App.svelte` calls `createApp` once
 * and gives `services` to the editor with `setStudioServices`.
 *
 * The sessions, the asset sources and preference persistence use effects, so call `createApp` while a component
 * initialises: the effects then belong to that component and end with it. Call `start` once the component is mounted
 * and `dispose` when it is destroyed.
 */
import { untrack } from 'svelte';
import {
  createAssetLibrary,
  createAssetSourceRegistry,
  createBrowserAssetSource,
  externalAssetSources,
  loadExternalResourceSettings,
  type AssetSourceRegistry,
  type EditorPreferences,
  type EditorStore,
  type ExternalResourceProvider,
  type LabelDocument,
  type PrinterDefinition,
  type StudioHostServices,
  type StudioServices,
} from '@makersbrain/studio-editor';
import { EditorDatabase } from '@makersbrain/studio-editor/persistence';
import { createDriveAssetSource } from '../integrations/google-drive/asset-source.js';
import { configuredDrive } from '../integrations/google-drive/index.js';
import { createDriveSession } from '../integrations/google-drive/session.svelte.js';
import { engineDocumentsChanged, loadPrinterSdk, openEngineDocument, replacingEngineDocument } from './printer-sdk.js';
import { createDocumentFileService } from './document-files.js';
import { createDocumentSession } from './document-session.svelte.js';
import { createPreferencePersistence } from './preference-persistence.svelte.js';

/** What the app around the services gives them. Every function is called without `this`. */
export interface AppConfig {
  /** The original editor store. It keeps the autosave and the linked Drive file while a working copy is open. */
  editor: EditorStore;
  /** The working copy's editor store, while one is open: the engine keeps its resources too (story E2-47). */
  workingCopy?(): EditorStore | undefined;
  /** The status line in the footer. */
  status: { get(): string; set(message: string): void };
  /** Prepares a document for saving to a file, with the selected printer's limits. */
  prepare(document: LabelDocument): Promise<{ document: LabelDocument }>;
  /** Whether the browser is online. */
  online(): boolean;
  /** The selected printer model. */
  printerId(): string;
  /** Called when the editor selects a printer model. */
  onPrinter(id: string): void;
  /** What the editor asks of the app. It reaches the editor as given, so its getters keep working. */
  host: StudioHostServices;
  /** The preferences to store, how to apply stored ones, and the view settings whose changes store them. */
  preferences: {
    read(): EditorPreferences;
    apply(preferences: EditorPreferences): void;
    view(): unknown[];
  };
  /** Holds the external resource settings and the test switch for stand-in asset sources. Default: localStorage. */
  storage?: Storage;
}

export type BrowserPrinterSdk = Awaited<ReturnType<typeof loadPrinterSdk>>;

export function createApp(config: AppConfig) {
  const storage = config.storage ?? localStorage;
  const status = (value: string) => config.status.set(value);
  /** Catalog server URL and token; "Storage and sync" can reach them through resourceSettings.catalogServer(). */
  const resourceSettings = loadExternalResourceSettings(storage, {
    defaultCatalogUrl: import.meta.env.VITE_ASSET_CATALOG_URL ?? 'http://127.0.0.1:8766',
  });
  let resourceProvider = $state.raw<ExternalResourceProvider | undefined>(resourceSettings.manager.selected());
  const database = new EditorDatabase();

  let sdk = $state.raw<BrowserPrinterSdk | undefined>();
  let printers = $state.raw<PrinterDefinition[]>([]);
  async function ensureSdk() {
    if (!sdk) {
      if (config.status.get() === 'Ready') status('Loading printer SDK…');
      sdk = await loadPrinterSdk((event) => {
        if (event.outcome === 'failed') status(`Sheet ${event.operation} failed (${event.errorCode ?? 'unknown'}).`);
        else if (event.operation === 'export') status(`Sheet PDF built in ${Math.round(event.durationMs)} ms.`);
      });
      printers = await sdk.printerDefinitions();
      if (config.status.get() === 'Loading printer SDK…') status('Ready');
    }
    return sdk;
  }

  // The engine keeps only the resources of the open documents (story E2-47): the original and any working copy. A
  // document replaced or a copy started or ended sends the list at once; an edit within a second.
  const copies = new WeakMap<EditorStore, number>();
  let copyCount = 0;
  const copyId = (store: EditorStore) => {
    let id = copies.get(store);
    if (id === undefined) copies.set(store, (id = ++copyCount));
    return id;
  };
  // Opened in `start`: `workingCopy` may read what the app declares after `createApp`.
  const closeDocuments: (() => void)[] = [];
  const originalDocument = () =>
    untrack(() => ({ session: config.editor.documentSession, document: config.editor.document }));
  const workingDocument = () =>
    untrack(() => {
      const copy = config.workingCopy?.();
      return copy && { session: `${copyId(copy)}:${copy.documentSession}`, document: copy.document };
    });
  const openDocuments = () =>
    closeDocuments.push(openEngineDocument(originalDocument), openEngineDocument(workingDocument));
  $effect(() => {
    const copy = config.workingCopy?.();
    void [config.editor.documentSession, config.editor.document, copy, copy?.documentSession, copy?.document];
    untrack(engineDocumentsChanged);
  });

  const files = createDocumentFileService(ensureSdk);
  const persistence = {
    editor: config.editor,
    database,
    files,
    prepare: config.prepare,
    status,
    // A file opened into the original editor is checked in the engine first (story E2-47).
    replacing: () => replacingEngineDocument(originalDocument),
  };
  const session = createDocumentSession(persistence);
  const driveService = configuredDrive();
  const drive = driveService && createDriveSession(driveService, persistence);
  const driveSettings = driveService?.settings?.();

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
      // A template replaces the label: the current one leaves the engine before the file's check puts the
      // template's resources (story E2-47).
      open: async (file) => {
        const leaving = persistence.replacing();
        try {
          return (await files.open(file)).document;
        } finally {
          leaving();
        }
      },
    });
  void assetLibrary.restore().catch(() => {});
  const remoteSources = () =>
    externalAssetSources(resourceSettings.manager, { online: () => config.online(), favorites: assetLibrary });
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
  const fakeSources = import.meta.env.MODE === 'test' && storage.getItem('mb-studio:test-asset-sources') === '1';
  /** The test-mode stand-ins, once their module has loaded. */
  let fakeRegistry: AssetSourceRegistry | undefined;
  // The registry exists from the start in every mode, so Home and the editor never act as a build without
  // asset sources while the stand-ins load. They join it when they arrive, and the revision bump makes an
  // open chooser search again.
  const assetSources: AssetSourceRegistry = fakeSources
    ? createAssetSourceRegistry(() => fakeRegistry?.sources() ?? [])
    : productionSources;
  let sourceStateRead = false;
  $effect(() => {
    // Connecting, choosing a library or going online changes what the chooser can search.
    void [drive?.connected, drive?.library?.current, drive?.library?.account, config.online()];
    if (sourceStateRead) untrack(() => assetRevision++);
    sourceStateRead = true;
  });
  if (fakeSources)
    import('../testing/fake-asset-sources.js').then(
      ({ createFakeAssetRegistry }) => {
        fakeRegistry = createFakeAssetRegistry();
        assetRevision++;
      },
      (error: unknown) => status(message(error)),
    );

  const preferences = createPreferencePersistence({
    database,
    read: () => config.preferences.read(),
    apply: (value) => config.preferences.apply(value),
    ready: () => session.ready,
    view: () => config.preferences.view(),
    status,
  });

  /** The editor's services. Getters let the editor follow the printer, the sources and a working copy. */
  const services = {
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
        return config.printerId();
      },
      onPrinter: (id: string) => config.onPrinter(id),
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
    host: config.host,
  } satisfies StudioServices;

  let disposed = false;
  return {
    services,
    resourceSettings,
    database,
    files,
    session,
    /** The Google Drive service, when this build or page configures one. */
    driveService,
    /** The Drive session; undefined without a Drive service. */
    drive,
    /** The Drive service for the settings backup, when the Drive service offers one. */
    driveSettings,
    assetLibrary,
    get resourceProvider() {
      return resourceProvider;
    },
    get sdk() {
      return sdk;
    },
    get printers() {
      return printers;
    },
    /** In test mode with the stand-ins switched on, empty until they load. */
    get assetSources() {
      return assetSources;
    },
    get assetRevision() {
      return assetRevision;
    },
    /** Loads the printer SDK and its printer definitions once. */
    ensureSdk,
    /** Selects the external resource connection, or none, and returns its provider. */
    selectResourceConnection(id: string) {
      return (resourceProvider = resourceSettings.select(id));
    },
    refreshExternalSources,
    /** Makes an open chooser search again. */
    searchAssetsAgain() {
      assetRevision++;
    },
    savePreferences: () => preferences.save(),
    /** Restores the preferences, then the autosave, then loads the printer SDK. */
    async start() {
      if (!disposed && !closeDocuments.length) openDocuments();
      await preferences.restore();
      await session.start();
      void ensureSdk().catch((error) => status(message(error)));
      // Kept from App.svelte as a safeguard; no save can be pending here. Only a view change after the preference
      // effect's first ready run schedules one, which cannot happen before this line, and once App.svelte is
      // destroyed its effects no longer run.
      if (disposed) preferences.dispose();
    },
    dispose() {
      disposed = true;
      for (const close of closeDocuments.splice(0)) close();
      drive?.disconnect();
      preferences.dispose();
      void session.dispose();
    },
  };
}

export type StudioApp = ReturnType<typeof createApp>;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
