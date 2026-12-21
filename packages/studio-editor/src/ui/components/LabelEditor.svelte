<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { Snippet } from 'svelte';
  import type { EditorStore } from '../store.svelte.js';
  import type { PrinterDefinition, PrinterSdk } from '../../engine/sdk-types.js';
  import type { DocumentMaterializer } from '../../engine/materialization.js';
  import type { AssetCatalogClient } from '../../sources/asset-catalog/client.js';
  import type { ExternalResourceProvider } from '../../sources/external-resources/types.js';
  import Canvas from './Canvas.svelte';
  import ShortcutsPanel from './ShortcutsPanel.svelte';
  import TemplateSyntaxPanel from './TemplateSyntaxPanel.svelte';
  import Inspector from './Inspector.svelte';
  import Layers from './Layers.svelte';
  import DataPanel from './DataPanel.svelte';
  import DataSheet from './DataSheet.svelte';
  import StatusBar from './StatusBar.svelte';
  import type { PersonalAssetPanel, PersonalAssetContext } from './AssetPanel.svelte';
  import AssetChooser, { type AssetInsertRequest } from './AssetChooser.svelte';
  import AssetImport from './AssetImport.svelte';
  import type { AssetKind, AssetSourceRegistry } from '../../sources/types.js';
  import type { createAssetLibrary } from '../assets/asset-library.svelte.js';
  import { createDefaultServices } from '../default-services.js';
  import { getStudioServices, servicesFromProps } from '../services-context.js';
  import { resolveServices } from '../../services.js';
  import { assetDrag, ASSET_DRAG_TYPE } from '../assets/asset-drag.svelte.js';
  import { applyFontContent, insertGraphic, templateDocument } from '../../sources/asset-insert.js';
  import type { LabelDocument } from '../../model/model.js';
  import MediaPanel from './MediaPanel.svelte';
  import LibraryPanel from './LibraryPanel.svelte';
  import GuidesPanel from './GuidesPanel.svelte';
  import ToolRail from './ToolRail.svelte';
  import ToolSettings from './ToolSettings.svelte';
  import SelectionBar from './SelectionBar.svelte';
  import HistoryButtons from './HistoryButtons.svelte';
  import DocumentTitle from './DocumentTitle.svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import EditorMenus from './EditorMenus.svelte';
  import Modal from './Modal.svelte';
  import { createEditorKeys } from '../shell/keyboard.js';
  import { createSidebar, inspectorTabs, isInspectorTab, tabTitles, type SidebarTab } from '../shell/sidebar.svelte.js';
  /**
   * The service and host props are deprecated: give them as `StudioServices` through `setStudioServices`. They keep
   * working until the next major release, and a prop wins over the same service in the context.
   */
  interface Props {
    editor: EditorStore;
    /** @deprecated Give `printing.sdk` through `setStudioServices`. */
    sdk?: PrinterSdk;
    /** @deprecated Give `printing.materializer` through `setStudioServices`. */
    materializer?: Pick<DocumentMaterializer, 'materializeRecord'>;
    /** @deprecated Give `assets.resourceProvider` through `setStudioServices`. */
    resourceProvider?: ExternalResourceProvider;
    /**
     * @deprecated Offer a personal library as an asset source instead. Until the next major release, the
     * Assets page still renders `personalPanel` under the chooser, headed by `personalAssets.label`.
     */
    personalAssets?: PersonalAssetPanel;
    /** @deprecated See `personalAssets`. */
    personalPanel?: Snippet<[PersonalAssetContext]>;
    /** @deprecated Pass resourceProvider instead. */
    assetCatalog?: AssetCatalogClient;
    /**
     * Asset sources for the Assets chooser on the Assets page, such as This browser, My Drive, the MakersBrain
     * library and external sources. Without one the chooser offers This browser and `resourceProvider`.
     * @deprecated Give `assets.sources` through `setStudioServices`.
     */
    assetSources?: AssetSourceRegistry;
    /**
     * The browser asset library behind This browser; file imports on the Assets page are saved to it.
     * @deprecated Give `assets.library` through `setStudioServices`.
     */
    assetLibrary?: ReturnType<typeof createAssetLibrary>;
    /**
     * Changing it makes the Assets chooser search again, for example after a source connected.
     * @deprecated Give `assets.revision` through `setStudioServices`.
     */
    assetRevision?: number;
    /**
     * Opens the host's Storage and sync settings from the Assets chooser.
     * @deprecated Give `host.onStorageSettings` through `setStudioServices`.
     */
    onStorageSettings?: () => void;
    /** The chooser tab the Assets page opens on. */
    initialAssetKind?: AssetKind;
    /**
     * Opens a template chosen in the chooser. Without it the editor replaces its document with the copy.
     * @deprecated Give `host.onOpenTemplate` through `setStudioServices`.
     */
    onOpenTemplate?: (document: LabelDocument) => void;
    /** @deprecated Give `printing.printers` through `setStudioServices`. */
    printers?: PrinterDefinition[];
    /** @deprecated Give `printing.printerId` through `setStudioServices`. */
    printerId?: string;
    /** @deprecated Give `printing.onPrinter` through `setStudioServices`. */
    onPrinter?: (id: string) => void;
    /** What the host knows about persistence, shown under the document title (for example "Saved"). */
    saveState?: string;
    /**
     * Hosts working with temporary records can opt out of browser data storage.
     * @deprecated Give `host.persistData` through `setStudioServices`.
     */
    persistData?: boolean;
    /** @deprecated Give `host.onChooseData` through `setStudioServices`. */
    onChooseData?: () => void;
    initialTab?: SidebarTab;
    /** Host-provided regions of the shell: brand lockup, extra menus, header actions and the printer tab. */
    brand?: Snippet;
    menuStart?: Snippet;
    menuEnd?: Snippet;
    actions?: Snippet;
    sidebar?: Snippet;
    /** The host's workspace switch, such as Design, Data and Review, shown beside the document title. */
    workspace?: Snippet;
  }
  let {
    editor,
    initialAssetKind = 'graphic',
    saveState = '',
    initialTab,
    brand,
    menuStart,
    menuEnd,
    actions,
    sidebar,
    workspace,
    ...props
  }: Props = $props();
  /** The host's services: each prop given wins over the same service from `setStudioServices`. */
  const context = getStudioServices();
  const services = $derived(resolveServices(servicesFromProps(props), context));
  /** The defaults of an absent service, created once so that they keep their identity. */
  const noPrinters: PrinterDefinition[] = [];
  const noPrinter = () => {};
  const sdk = $derived(services.printing.sdk);
  const materializer = $derived(services.printing.materializer);
  const printers = $derived(services.printing.printers ?? noPrinters);
  const printerId = $derived(services.printing.printerId ?? '');
  const onPrinter = $derived(services.printing.onPrinter ?? noPrinter);
  const resourceProvider = $derived(services.assets.resourceProvider);
  const assetSources = $derived(services.assets.sources);
  const assetRevision = $derived(services.assets.revision ?? 0);
  const assetCatalog = $derived(services.assets.catalog);
  const personalAssets = $derived(services.assets.personal);
  const personalPanel = $derived(services.assets.personalPanel);
  const onStorageSettings = $derived(services.host.onStorageSettings);
  const onOpenTemplate = $derived(services.host.onOpenTemplate);
  const onChooseData = $derived(services.host.onChooseData);
  const persistData = $derived(services.host.persistData ?? true);
  /** Below 64rem the selection bar folds its alignment tools away and the tool rail runs along the top. */
  const narrow = new MediaQuery('(max-width: 64rem)');
  /** Below 40rem the menus collapse behind one Menu button. */
  const phone = new MediaQuery('(max-width: 40rem)');
  /** Below 48rem the inspector overlays the label: a right drawer on tablets, a bottom sheet on phones. */
  const tablet = new MediaQuery('(max-width: 48rem)');
  const layout = $derived<'phone' | 'tablet' | 'desktop'>(
    phone.current ? 'phone' : tablet.current ? 'tablet' : 'desktop',
  );
  let dialog = $state('');
  let assetKind = $state<AssetKind>(untrack(() => initialAssetKind));
  const hasSelectedText = $derived(editor.selectedElements.some((element) => element.type === 'text'));
  /** Graphics land on the label, fonts embed and apply, and templates open as an independent copy. */
  async function insertFromSource({ item, source, content, at, profile }: AssetInsertRequest) {
    if (content.kind === 'graphic') {
      await insertGraphic(editor, content.resource, sdk, at, profile);
      return `Inserted ${item.title} from ${source.label}.`;
    }
    if (content.kind === 'font') {
      const result = applyFontContent(editor, content);
      return result.applied
        ? `Applied ${result.family} to ${result.applied === 1 ? 'the selected text' : `${result.applied} text layers`}.`
        : `Added a text box in ${result.family}.`;
    }
    const document = templateDocument(content.document, item.title);
    if (onOpenTemplate) onOpenTemplate(document);
    else editor.replace(document);
    return `Opened ${item.title} as a new design.`;
  }
  let previewMode = $state<'svg' | 'thermal'>('svg');
  const activeResourceProvider = $derived(resourceProvider ?? assetCatalog);
  /** Without a host library or host sources, the editor's own: see `createDefaultServices`. */
  const defaults = createDefaultServices({
    library: untrack(() => services.assets.library),
    resourceProvider: () => activeResourceProvider,
  });
  const library = defaults.assets.library;
  const registry = $derived(assetSources ?? defaults.assets.sources);
  let imports = $state(0);
  const selectedPrinter = $derived(printers.find((item) => item.id === printerId));
  const dialogTitles: Record<string, string> = {
    media: 'Media & zones',
    data: 'Data',
    assets: 'Assets',
    library: 'Library',
    guides: 'Guides',
    shortcuts: 'Keyboard shortcuts',
    syntax: 'Template syntax',
  };
  /** The side panel: open per layout, its tabs and rail pages, and its width. */
  const side = createSidebar({
    get layout() {
      return layout;
    },
    get initialTab() {
      return initialTab;
    },
    get printer() {
      return !!sidebar;
    },
  });
  /** The record sheet can leave the side panel: a region under the label on desktop, a dialog on small screens. */
  let sheetDocked = $state(false);
  const sheetOpen = $derived(sheetDocked && !!editor.document.template);
  /** Assets and Records open in the inspector; the other menu entries open dialogs. */
  function openPanel(name: string) {
    if (name === 'assets' || name === 'data') side.openPage(name);
    else dialog = name;
  }
  let root: HTMLDivElement | undefined = $state();
  const keys = createEditorKeys({
    get editor() {
      return editor;
    },
    root: () => root,
    toggleShortcuts: () => {
      dialog = dialog === 'shortcuts' ? '' : 'shortcuts';
    },
  });
  /** What a deprecated `personalPanel` receives: This browser's saved resources and a way to keep a copy. */
  const personalContext = $derived<PersonalAssetContext>({
    active: side.activeTab === 'assets' && side.open,
    saved: library.savedResources,
    keep: async (item) => {
      await library.importCollection([item]);
      imports++;
    },
    useBrowser: () => {},
    drag: (event, label, place) => {
      event.dataTransfer?.setData(ASSET_DRAG_TYPE, label);
      event.dataTransfer?.setData('text/plain', label);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
      assetDrag.current = { label, place };
    },
    endDrag: () => {
      assetDrag.current = undefined;
    },
  });
</script>

<svelte:window onkeydown={keys} onresize={side.reclamp} />
<div class="editor mb-studio" bind:this={root}>
  {#snippet menus()}
    {@render menuStart?.()}
    <EditorMenus {editor} sidebarOpen={side.open} onOpen={openPanel} onToggleSidebar={() => side.setOpen(!side.open)} />
    <HistoryButtons {editor} />
    {@render menuEnd?.()}
  {/snippet}
  <header class="appbar" class:phone={phone.current}>
    <div class="brand">{@render brand?.()}</div>
    <DocumentTitle {editor} {saveState} />
    {#if workspace}<div class="workspace-slot">{@render workspace()}</div>{/if}
    {#if phone.current}
      <details class="menu-drawer">
        <summary aria-label="Menu" title="Menu">☰</summary>
        <nav class="menubar" aria-label="Editor menus">{@render menus()}</nav>
      </details>
    {:else}
      <nav class="menubar" aria-label="Editor menus">{@render menus()}</nav>
    {/if}
    <div class="appbar-actions">
      {@render actions?.()}
    </div>
  </header>
  <main class:sidebar-closed={!side.open} class:overlay={tablet.current} style={`--sidebar-width:${side.width}px`}>
    <ToolRail {editor} orientation={narrow.current ? 'horizontal' : 'vertical'} panels={side.railPanels} />
    <div class="canvas">
      <ToolSettings {editor} />
      {#if editor.selection.size}<SelectionBar {editor} floating={false} compact={narrow.current} />{/if}
      <div class="canvas-area">
        <Canvas {editor} {sdk} {materializer} printer={selectedPrinter} compact={narrow.current} {previewMode} />
      </div>
      {#if sheetOpen && !narrow.current}
        <section class="sheet-dock" aria-label="Data records">
          <div class="sheet-dock-bar">
            <h2>Data records</h2>
            <button type="button" onclick={() => (sheetDocked = false)}>Collapse sheet</button>
          </div>
          <div class="sheet-dock-body"><DataSheet {editor} /></div>
        </section>
      {/if}
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    {#if side.open}<div
        class="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side panel"
        aria-valuemin={side.minWidth}
        aria-valuemax={side.maxWidth()}
        aria-valuenow={side.width}
        tabindex="0"
        title="Drag to resize the side panel"
        onpointerdown={side.startResize}
        onpointermove={side.moveResize}
        onpointerup={side.endResize}
        onpointercancel={side.endResize}
        onkeydown={side.resizeKeys}
        ondblclick={side.resetWidth}
      ></div>{/if}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <aside id="side-panels" class:open={side.open} aria-label="Inspector" onkeydown={side.pageKeys}>
      {#if isInspectorTab(side.activeTab)}
        <div class="tabs mb-tabs" role="tablist" aria-label="Inspector tabs">
          {#each inspectorTabs as tab (tab)}
            <button
              type="button"
              role="tab"
              class="mb-tab"
              id={`sidebar-tab-${tab}`}
              aria-selected={side.activeTab === tab}
              aria-controls={`sidebar-panel-${tab}`}
              tabindex={side.activeTab === tab ? 0 : -1}
              onclick={() => side.selectTab(tab)}
              onkeydown={side.tabKeys}>{tabTitles[tab]}</button
            >
          {/each}
        </div>
      {:else}
        <div class="page-head">
          <button
            type="button"
            class="back"
            aria-label={`Back to ${tabTitles[side.returnTab]}`}
            title={`Back to ${tabTitles[side.returnTab]}`}
            onclick={side.goBack}><span aria-hidden="true">‹</span> Back</button
          >
          <h2>{tabTitles[side.activeTab]}</h2>
        </div>
      {/if}
      <div
        id="sidebar-panel-properties"
        class="page"
        role="tabpanel"
        aria-labelledby="sidebar-tab-properties"
        hidden={side.activeTab !== 'properties'}
      >
        <Inspector {editor} title="" resourceProvider={activeResourceProvider} />
      </div>
      <div
        id="sidebar-panel-layers"
        class="page"
        role="tabpanel"
        aria-labelledby="sidebar-tab-layers"
        hidden={side.activeTab !== 'layers'}
      >
        <Layers {editor} title="" />
      </div>
      <section id="sidebar-panel-assets" class="page" aria-label="Assets" hidden={side.activeTab !== 'assets'}>
        <AssetChooser
          {registry}
          bind:kind={assetKind}
          active={side.activeTab === 'assets' && side.open}
          revision={assetRevision + imports}
          insertLabels={{ font: hasSelectedText ? 'Apply font' : 'Add text' }}
          onInsert={insertFromSource}
          onManageTemplates={() => (dialog = 'library')}
          onSettings={onStorageSettings}
          dragToLabel
          renderingChoice
        >
          {#snippet footer()}
            <AssetImport {editor} {sdk} {library} onImported={() => imports++} />
            {#if personalAssets && personalPanel}
              <section class="personal-assets" aria-label={personalAssets.label}>
                <h3>{personalAssets.label}</h3>
                {@render personalPanel(personalContext)}
              </section>
            {/if}
          {/snippet}
        </AssetChooser>
      </section>
      <section id="sidebar-panel-data" class="page" aria-label="Records" hidden={side.activeTab !== 'data'}>
        <DataPanel
          {editor}
          {persistData}
          {onChooseData}
          onSyntaxHelp={() => (dialog = 'syntax')}
          docked={sheetOpen}
          onDock={() => (sheetDocked = !sheetDocked)}
        />
      </section>
      {#if sidebar}
        <section id="sidebar-panel-printer" class="page" aria-label="Printer" hidden={side.activeTab !== 'printer'}>
          {@render sidebar()}
        </section>
      {/if}
    </aside>
    {#if tablet.current}
      {#if side.open}<button
          type="button"
          class="scrim"
          tabindex="-1"
          aria-label="Close side panels"
          onclick={() => side.setOpen(false)}
        ></button>{/if}
      <button
        type="button"
        class="panels-toggle"
        aria-expanded={side.open}
        aria-controls="side-panels"
        onclick={() => side.setOpen(!side.open)}>{side.open ? 'Close panels' : 'Panels'}</button
      >
    {/if}
  </main>
  <StatusBar {editor}
    ><div class="preview-mode" role="group" aria-label="Rendering mode">
      <button
        type="button"
        class:active={previewMode === 'svg'}
        aria-pressed={previewMode === 'svg'}
        onclick={() => (previewMode = 'svg')}>SVG editor</button
      >
      <button
        type="button"
        class:active={previewMode === 'thermal'}
        aria-pressed={previewMode === 'thermal'}
        disabled={!sdk}
        title={sdk ? 'Show the selected printer output' : 'Select a printer to enable thermal preview'}
        onclick={() => (previewMode = 'thermal')}>Thermal preview</button
      >
    </div></StatusBar
  >
  <Modal open={dialog === 'media'} title={dialogTitles.media} onClose={() => (dialog = '')}
    ><MediaPanel title="" {editor} {sdk} {materializer} {printers} {printerId} {onPrinter} /></Modal
  >
  <Modal open={dialog === 'library'} title={dialogTitles.library} onClose={() => (dialog = '')}
    ><LibraryPanel title="" {editor} {persistData} /></Modal
  >
  <Modal open={dialog === 'guides'} title={dialogTitles.guides} onClose={() => (dialog = '')}
    ><GuidesPanel title="" {editor} /></Modal
  >
  <Modal open={dialog === 'shortcuts'} title={dialogTitles.shortcuts} onClose={() => (dialog = '')}
    ><ShortcutsPanel title="" /></Modal
  >
  <Modal open={dialog === 'syntax'} title={dialogTitles.syntax} onClose={() => (dialog = '')}
    ><TemplateSyntaxPanel title="" {editor} /></Modal
  >
  <Modal open={sheetOpen && narrow.current} title="Data records" size="lg" onClose={() => (sheetDocked = false)}
    ><DataSheet {editor} /></Modal
  >
</div>

<style>
  .editor {
    height: 100%;
    min-width: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    color: var(--mble-text);
    background: var(--mble-background);
    font-family: var(--mble-font-ui);
  }
  /* The bar wraps only when its items do not fit, so the printer controls never slide under the menus. */
  .appbar {
    display: flex;
    flex-wrap: wrap;
    row-gap: 0.3rem;
    gap: 0.6rem;
    align-items: center;
    min-width: 0;
    flex: none;
    padding: calc(0.3rem + env(safe-area-inset-top, 0px)) calc(0.5rem + env(safe-area-inset-right, 0px)) 0.3rem
      calc(0.5rem + env(safe-area-inset-left, 0px));
    border-bottom: 1px solid var(--mble-border);
  }
  .brand {
    min-width: 0;
    display: flex;
    align-items: center;
  }
  /* One row, never a scroll container: an overflow rule here would clip the menu sheets that open below it. */
  .menubar {
    display: flex;
    gap: 0.1rem;
    align-items: center;
    flex-wrap: nowrap;
    min-width: 0;
  }
  .workspace-slot {
    display: flex;
    flex: none;
  }
  .appbar-actions {
    display: flex;
    gap: 0.25rem;
    align-items: center;
    margin-left: auto;
  }
  .menu-drawer {
    position: relative;
  }
  .menu-drawer > summary {
    padding: 0.25rem 0.55rem;
    border-radius: var(--mble-radius-sm);
    list-style: none;
    font-size: var(--mble-text-h4);
    line-height: 1;
  }
  .menu-drawer > summary::-webkit-details-marker {
    display: none;
  }
  .menu-drawer[open] > summary {
    background: var(--mble-surface-sunken);
  }
  .menu-drawer > .menubar {
    position: absolute;
    left: 0;
    top: calc(100% + 0.3rem);
    z-index: var(--mble-z-menu);
    flex-direction: column;
    align-items: stretch;
    min-width: 12rem;
    padding: 0.35rem;
    background: var(--mble-surface);
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-md);
    box-shadow: var(--mble-shadow);
  }
  main {
    position: relative;
    display: grid;
    grid-template-columns: auto minmax(20rem, 1fr) auto minmax(0, var(--sidebar-width, 19rem));
    min-width: 0;
    min-height: 0;
    flex: 1;
  }
  .sidebar-resizer {
    position: relative;
    z-index: var(--mble-z-panel-sticky);
    width: 6px;
    margin: 0 -3px;
    cursor: col-resize;
    touch-action: none;
    background: transparent;
  }
  .sidebar-resizer::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 2px;
    width: 2px;
    background: transparent;
    transition: background var(--mble-dur-fast);
  }
  /* A finger needs a wider strip and a visible grip. */
  @media (pointer: coarse) {
    .sidebar-resizer {
      width: 16px;
      margin: 0 -8px;
    }
    .sidebar-resizer::after {
      left: 7px;
      top: 50%;
      bottom: auto;
      height: 3rem;
      transform: translateY(-50%);
      border-radius: 2px;
      background: var(--mble-border-strong);
    }
  }
  .sidebar-resizer:hover::after,
  .sidebar-resizer:focus-visible::after {
    background: var(--mble-primary);
  }
  .sidebar-resizer:focus-visible {
    outline: none;
  }
  .canvas {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .canvas-area {
    position: relative;
    isolation: isolate;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  /* A view control, not a document action: it sits in the status bar, clear of the label and the canvas chrome. */
  .preview-mode {
    display: flex;
    flex: none;
    gap: 0.15rem;
  }
  /* With a mouse the buttons are as tall as the status text, so the canvas keeps its height; touch needs 44px. */
  .preview-mode button {
    min-height: 0;
    height: auto;
    padding: 0 0.45rem;
    border: 0;
    border-radius: var(--mble-radius-sm);
    background: transparent;
    font-size: inherit;
    line-height: inherit;
  }
  .preview-mode button.active {
    background: var(--mble-surface-sunken);
    box-shadow: inset 0 0 0 1px var(--mble-border);
    color: var(--mble-text);
    font-weight: 600;
  }
  @media (pointer: coarse) {
    .preview-mode button {
      height: 2.75rem;
    }
  }
  .sheet-dock {
    display: flex;
    flex-direction: column;
    max-height: 40%;
    border-top: 1px solid var(--mble-border);
    background: var(--mble-surface);
  }
  .sheet-dock-bar {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    justify-content: space-between;
    padding: 0.3rem 0.75rem;
    border-bottom: 1px solid var(--mble-border);
  }
  .sheet-dock-bar h2 {
    margin: 0;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
    font-weight: 600;
  }
  .sheet-dock-body {
    min-height: 0;
    overflow: auto;
    padding: 0 0.75rem 0.5rem;
  }
  main.sidebar-closed {
    grid-template-columns: auto minmax(0, 1fr);
  }
  main.sidebar-closed aside {
    display: none;
  }
  aside {
    width: 100%;
    box-sizing: border-box;
  }
  aside {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    overscroll-behavior: contain;
    background: var(--mble-background);
    border-left: 1px solid var(--mble-border);
  }
  aside .page {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }
  aside .page[hidden] {
    display: none;
  }
  .page-head {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    flex: none;
    min-height: 2.4rem;
    padding: 0.25rem 0.5rem;
    border-bottom: 1px solid var(--mble-border);
  }
  .personal-assets {
    display: grid;
    gap: 0.5rem;
    padding-top: 0.5rem;
    border-top: 1px solid var(--mble-border);
  }
  .personal-assets h3 {
    margin: 0;
    font-size: var(--mble-text-small);
  }
  .page-head h2 {
    margin: 0;
    font-size: var(--mble-text-small);
    font-weight: 600;
  }
  .back {
    flex: none;
  }
  .tabs {
    position: sticky;
    top: 0;
    z-index: var(--mble-z-panel-sticky);
    display: flex;
    background: var(--mble-background);
    border-bottom: 1px solid var(--mble-border);
  }
  .tabs {
    gap: 0;
  }
  .tabs [role='tab'] {
    flex: 1;
    justify-content: center;
    padding-inline: 0.75rem;
    font-weight: 600;
  }
  @media (max-width: 64rem) {
    .appbar {
      flex-wrap: wrap;
      gap: 0.35rem;
    }
    .brand {
      flex: none;
      order: 0;
    }
    .appbar-actions {
      order: 1;
      margin-left: auto;
    }
    .menubar {
      order: 2;
      flex-basis: 100%;
    }
  }
  /* Tablet: the side panel is a drawer over the right of the label. */
  @media (max-width: 48rem) {
    .sidebar-resizer {
      display: none;
    }
    main,
    main.sidebar-closed {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(0, 1fr);
    }
    /* The drawer and its scrim cover the canvas row only, so the rail above can still switch pages. */
    main.overlay aside,
    .scrim {
      grid-row: 2;
      grid-column: 1;
    }
    main.overlay aside {
      position: absolute;
      z-index: var(--mble-z-drawer);
      top: 0;
      right: 0;
      bottom: 0;
      width: min(22rem, 80vw);
      box-shadow: var(--mble-shadow);
    }
    main.overlay.sidebar-closed aside {
      display: none;
    }
    .scrim {
      position: absolute;
      z-index: calc(var(--mble-z-drawer) - 1);
      inset: 0;
      padding: 0;
      border: 0;
      border-radius: 0;
      background: var(--mble-scrim);
    }
    .panels-toggle {
      position: absolute;
      z-index: var(--mble-z-panel-sticky);
      left: 0.6rem;
      bottom: calc(0.6rem + env(safe-area-inset-bottom, 0px));
      min-height: 2.75rem;
      padding: 0 0.9rem;
      border-color: var(--mble-border-strong);
      background: var(--mble-surface);
      box-shadow: var(--mble-shadow);
    }
    main.overlay:not(.sidebar-closed) .panels-toggle {
      z-index: calc(var(--mble-z-drawer) + 1);
    }
  }
  /* Phone: the same panel rises from the bottom as a sheet, and the workspace switch takes its own row. */
  @media (max-width: 40rem) {
    .workspace-slot {
      order: 3;
      flex-basis: 100%;
      justify-content: center;
    }
    main.overlay aside {
      top: auto;
      left: 0;
      right: 0;
      width: auto;
      height: min(70dvh, calc(100% - 3rem));
      border-left: 0;
      border-top: 1px solid var(--mble-border);
      border-radius: var(--mble-radius-md) var(--mble-radius-md) 0 0;
    }
  }
</style>
