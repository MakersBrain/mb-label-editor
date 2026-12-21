<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { executeSelectionRequest } from '../../core/selection-operations.js';
  import { tick, untrack } from 'svelte';
  import type { Snippet } from 'svelte';
  import type { EditorStore } from '../store.svelte.js';
  import { ZOOM_STEP } from '../../core/view.js';
  import type { PrinterDefinition, PrinterSdk } from '../../engine/sdk-types.js';
  import type { DocumentMaterializer } from '../../engine/materialization.js';
  import type { AssetCatalogClient } from '../../sources/asset-catalog/client.js';
  import type { ExternalResourceProvider } from '../../sources/external-resources/types.js';
  import { addElement, deletePathNode, movePathNodes, removeElements } from '../../core/commands.js';
  import { isEffectivelyLocked } from '../../model/model.js';
  import { selectionBounds } from '../../core/geometry/zones.js';
  import { copyElements, pasteElements } from '../../core/clipboard.js';
  import Canvas from './Canvas.svelte';
  import ShortcutsPanel from './ShortcutsPanel.svelte';
  import TemplateSyntaxPanel from './TemplateSyntaxPanel.svelte';
  import Inspector from './Inspector.svelte';
  import Layers from './Layers.svelte';
  import DataPanel from './DataPanel.svelte';
  import DataSheet from './DataSheet.svelte';
  import StatusBar from './StatusBar.svelte';
  import { toolForKey } from '../../core/insert.js';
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
  import ToolRail, { type RailPanel } from './ToolRail.svelte';
  import ToolSettings from './ToolSettings.svelte';
  import SelectionBar from './SelectionBar.svelte';
  import HistoryButtons from './HistoryButtons.svelte';
  import DocumentTitle from './DocumentTitle.svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import EditorMenus from './EditorMenus.svelte';
  import Modal from './Modal.svelte';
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
  /** Overlays start closed so the label is visible first; side-by-side layouts start open. Kept per layout. */
  const openByLayout = $state({ phone: false, tablet: false, desktop: true });
  const sidebarOpen = $derived(openByLayout[layout]);
  function setSidebarOpen(open: boolean) {
    openByLayout[layout] = open;
  }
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
  /**
   * One inspector beside the canvas. Properties and Layers are its tabs; the rail opens Assets, Records and
   * Printer in their place, each with a way back to the tab it replaced.
   */
  type SidebarTab = 'properties' | 'layers' | 'assets' | 'data' | 'printer';
  type InspectorTab = 'properties' | 'layers';
  const inspectorTabs: InspectorTab[] = ['properties', 'layers'];
  const sidebarTabs: SidebarTab[] = [...inspectorTabs, 'assets', 'data', 'printer'];
  const tabTitles: Record<SidebarTab, string> = {
    properties: 'Properties',
    layers: 'Layers',
    assets: 'Assets',
    data: 'Records',
    printer: 'Printer',
  };
  /** A new key: the old one stored "layers" when that tab also showed the properties. */
  const sidebarTabKey = 'mb-studio:inspector-page';
  const isInspectorTab = (tab: SidebarTab): tab is InspectorTab => (inspectorTabs as string[]).includes(tab);
  /** The chosen page survives reloads; storage may be unavailable in private windows. */
  let activeTab: SidebarTab = $state(
    (() => {
      const requested = untrack(() => initialTab);
      if (requested) return requested;
      try {
        const saved = globalThis.localStorage?.getItem(sidebarTabKey);
        if (saved === 'printer' && !untrack(() => sidebar)) return 'properties';
        return sidebarTabs.includes(saved as SidebarTab) ? (saved as SidebarTab) : 'properties';
      } catch {
        return 'properties';
      }
    })(),
  );
  /** The tab a rail page returns to. */
  let returnTab: InspectorTab = $state(untrack(() => (isInspectorTab(activeTab) ? activeTab : 'properties')));
  /** The record sheet can leave the side panel: a region under the label on desktop, a dialog on small screens. */
  let sheetDocked = $state(false);
  const sheetOpen = $derived(sheetDocked && !!editor.document.template);
  function selectSidebarTab(tab: SidebarTab) {
    activeTab = tab;
    if (isInspectorTab(tab)) returnTab = tab;
    try {
      globalThis.localStorage?.setItem(sidebarTabKey, tab);
    } catch {
      /* storage unavailable */
    }
  }
  /** Rail pages open the inspector too, so they also work while a drawer is closed. */
  function openPage(tab: SidebarTab) {
    selectSidebarTab(tab);
    setSidebarOpen(true);
  }
  /** Leaving a rail page returns to the tab it replaced and puts focus on that tab. */
  async function goBack() {
    selectSidebarTab(returnTab);
    await tick();
    (document.getElementById(`sidebar-tab-${returnTab}`) as HTMLElement | null)?.focus();
  }
  function pageKeys(event: KeyboardEvent) {
    if (event.key !== 'Escape' || isInspectorTab(activeTab) || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    void goBack();
  }
  function tabKeys(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = activeTab === 'properties' ? 'layers' : 'properties';
    selectSidebarTab(next);
    (document.getElementById(`sidebar-tab-${next}`) as HTMLElement | null)?.focus();
  }
  const railPanels = $derived<RailPanel[]>(
    (
      [['assets', 'image'], ['data', 'data'], ...(sidebar ? [['printer', 'print']] : [])] as [
        SidebarTab,
        RailPanel['icon'],
      ][]
    ).map(([id, icon]) => ({
      id,
      icon,
      label: tabTitles[id],
      open: sidebarOpen && activeTab === id,
      onOpen: () => (sidebarOpen && activeTab === id ? void goBack() : openPage(id)),
    })),
  );
  /** Assets and Records open in the inspector; the other menu entries open dialogs. */
  function openPanel(name: string) {
    if (name === 'assets' || name === 'data') openPage(name);
    else dialog = name;
  }
  const sidebarWidthKey = 'mb-studio:sidebar-width';
  const defaultSidebarWidth = 304;
  const minSidebarWidth = 240;
  /** Width in pixels; wider panels let the asset grid grow more columns and keep font rows from wrapping. */
  /** Never more than half the window, and capped at 480px so the label keeps room. */
  const maxSidebarWidth = () =>
    Math.max(minSidebarWidth, Math.min(480, Math.round((globalThis.innerWidth || 1200) * 0.5)));
  let sidebarWidth: number = $state(
    (() => {
      try {
        const saved = Number(globalThis.localStorage?.getItem(sidebarWidthKey));
        return Number.isFinite(saved) && saved >= minSidebarWidth
          ? Math.min(saved, maxSidebarWidth())
          : defaultSidebarWidth;
      } catch {
        return defaultSidebarWidth;
      }
    })(),
  );
  /** A smaller window re-clamps a remembered width instead of squeezing the label. */
  function reclampSidebar() {
    if (sidebarWidth > maxSidebarWidth()) sidebarWidth = maxSidebarWidth();
  }
  function setSidebarWidth(width: number) {
    sidebarWidth = Math.round(Math.min(maxSidebarWidth(), Math.max(minSidebarWidth, width)));
    try {
      globalThis.localStorage?.setItem(sidebarWidthKey, String(sidebarWidth));
    } catch {
      /* storage unavailable */
    }
  }
  let resizing: { pointerId: number; startX: number; startWidth: number } | undefined = $state();
  function startSidebarResize(event: PointerEvent) {
    if (event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    resizing = { pointerId: event.pointerId, startX: event.clientX, startWidth: sidebarWidth };
    event.preventDefault();
  }
  function moveSidebarResize(event: PointerEvent) {
    if (!resizing || event.pointerId !== resizing.pointerId) return;
    setSidebarWidth(resizing.startWidth + (resizing.startX - event.clientX));
  }
  function endSidebarResize(event: PointerEvent) {
    if (resizing && event.pointerId === resizing.pointerId) resizing = undefined;
  }
  function sidebarResizeKeys(event: KeyboardEvent) {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setSidebarWidth(sidebarWidth + step);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setSidebarWidth(sidebarWidth - step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setSidebarWidth(maxSidebarWidth());
    } else if (event.key === 'End') {
      event.preventDefault();
      setSidebarWidth(minSidebarWidth);
    }
  }
  function groupSelected() {
    executeSelectionRequest(editor, { kind: 'group', ids: editor.selection });
  }
  /** Keyboard resize grows or shrinks the selection's bounding box from its top-left, mirroring the south-east handle. */
  function resizeSelection(dw: number, dh: number) {
    const ids = [...editor.selection].filter((id) => {
      const item = editor.document.elements.find((element) => element.id === id);
      return item && !isEffectivelyLocked(editor.document, item);
    });
    const bounds = selectionBounds(editor.document, ids);
    if (!bounds) return;
    executeSelectionRequest(editor, {
      kind: 'resize',
      ids,
      bounds: {
        ...bounds,
        width: Math.max(0.1, Math.round((bounds.width + dw) * 100) / 100),
        height: Math.max(0.1, Math.round((bounds.height + dh) * 100) / 100),
      },
    });
  }
  /** Keyboard rotation applies to a single non-group element, like the rotate handle. */
  function rotateSelection(delta: number) {
    const [only] = editor.selectedElements;
    if (editor.selectedElements.length !== 1 || !only || only.type === 'group') return;
    executeSelectionRequest(editor, {
      kind: 'rotate',
      ids: [only.id],
      degrees: (((only.transform.rotation + delta) % 360) + 360) % 360,
    });
  }
  let root: HTMLDivElement | undefined = $state();
  function keys(event: KeyboardEvent) {
    // A host may hide the editor behind another page, such as Review; its shortcuts must not act unseen.
    if (root?.checkVisibility?.() === false) return;
    const target = event.target as HTMLElement;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return;
    const modifier = event.ctrlKey || event.metaKey;
    if (editor.tool === 'nodes') {
      const path =
        editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'path'
          ? editor.selectedElements[0]
          : undefined;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (editor.nodeSelection.keys.size) editor.clearNodeSelection();
        else editor.setTool(undefined);
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        if (path && editor.nodeSelection.pathId === path.id && editor.nodeSelection.keys.size) {
          const indices = [...editor.nodeSelection.keys]
            .map((key) => Number(key.split(':', 1)[0]))
            .filter(Number.isInteger)
            .sort((a, b) => b - a);
          for (const index of [...new Set(indices)]) editor.execute(deletePathNode(path.id, index));
          editor.clearNodeSelection();
        }
        return;
      }
      if (
        editor.nodeSelection.pathId &&
        editor.nodeSelection.keys.size &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
      ) {
        event.preventDefault();
        const selectedPath = editor.document.elements.find((item) => item.id === editor.nodeSelection.pathId);
        if (selectedPath?.type === 'path') {
          const nodes = [...editor.nodeSelection.keys].map((key) => {
            const [commandIndex, valueOffset] = key.split(':').map(Number);
            return { commandIndex, valueOffset };
          });
          const step = event.shiftKey ? 1 : 0.1;
          editor.execute(
            movePathNodes(selectedPath.id, nodes, {
              x: event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
              y: event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
            }),
          );
        }
        return;
      }
    }
    if (modifier && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.shiftKey ? editor.redo() : editor.undo();
    } else if (modifier && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      editor.redo();
    } else if (modifier && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      editor.select(editor.document.elements.map((e) => e.id));
    } else if (modifier && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      copyElements(editor.document.elements, editor.selection);
    } else if (modifier && event.key.toLowerCase() === 'v') {
      event.preventDefault();
      const items = pasteElements();
      for (const item of items) editor.execute(addElement(item));
      editor.select(items.map((i) => i.id));
    } else if (modifier && event.key.toLowerCase() === 'g') {
      event.preventDefault();
      if (event.shiftKey) {
        executeSelectionRequest(editor, {
          kind: 'ungroup',
          ids: editor.selectedElements.filter((item) => item.type === 'group').map((item) => item.id),
          selection: 'retain-survivors',
        });
      } else groupSelected();
    } else if (modifier && (event.key === '0' || event.code === 'Digit0')) {
      event.preventDefault();
      editor.setZoom(editor.screenScale);
    } else if (modifier && (event.key === '=' || event.key === '+')) {
      event.preventDefault();
      editor.setZoom(editor.view.zoom * ZOOM_STEP);
    } else if (modifier && event.key === '-') {
      event.preventDefault();
      editor.setZoom(editor.view.zoom / ZOOM_STEP);
    } else if (!modifier && event.shiftKey && event.code === 'Digit1') {
      event.preventDefault();
      editor.setView({ zoomMode: 'fit' });
    } else if (!modifier && event.shiftKey && event.code === 'Digit2') {
      event.preventDefault();
      editor.setZoom(2);
    } else if (!modifier && event.shiftKey && event.code === 'KeyR') {
      event.preventDefault();
      editor.setView({ showRulers: !editor.view.showRulers });
    } else if (!modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'm') {
      event.preventDefault();
      editor.setView({ showMeasure: !editor.view.showMeasure });
    } else if (event.key === 'Escape' && editor.tool) {
      event.preventDefault();
      editor.setTool(undefined);
    } else if (!modifier && !event.altKey && !event.shiftKey && toolForKey(event.key)) {
      event.preventDefault();
      const tool = toolForKey(event.key);
      editor.setTool(editor.tool === tool ? undefined : tool);
    } else if (event.key === '?' && !modifier) {
      event.preventDefault();
      dialog = dialog === 'shortcuts' ? '' : 'shortcuts';
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      const path =
        editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'path'
          ? editor.selectedElements[0]
          : undefined;
      const nodePath = path && editor.nodeSelection.pathId === path.id ? path : undefined;
      if (nodePath && editor.nodeSelection.keys.size) {
        const indices = [...editor.nodeSelection.keys]
          .map((key) => Number(key.split(':', 1)[0]))
          .filter(Number.isInteger)
          .sort((a, b) => b - a);
        for (const index of [...new Set(indices)]) editor.execute(deletePathNode(nodePath.id, index));
        editor.clearNodeSelection();
      } else if (path) {
        const index = [...path.commands]
          .map((command, index) => ({ command, index }))
          .reverse()
          .find(({ command }) => command.kind !== 'M' && command.kind !== 'Z')?.index;
        if (index !== undefined) editor.execute(deletePathNode(path.id, index));
      } else {
        editor.execute(removeElements(editor.selection));
        editor.clearSelection();
      }
    } else if (
      editor.nodeSelection.pathId &&
      editor.nodeSelection.keys.size &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      const path = editor.document.elements.find((item) => item.id === editor.nodeSelection.pathId);
      if (path?.type === 'path') {
        const nodes = [...editor.nodeSelection.keys].map((key) => {
          const [commandIndex, valueOffset] = key.split(':').map(Number);
          return { commandIndex, valueOffset };
        });
        const step = event.shiftKey ? 1 : 0.1;
        editor.execute(
          movePathNodes(path.id, nodes, {
            x: event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
            y: event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
          }),
        );
      }
    } else if (editor.selection.size && (event.key === '[' || event.key === ']')) {
      event.preventDefault();
      rotateSelection((event.key === ']' ? 1 : -1) * (event.shiftKey ? 1 : 15));
    } else if (
      editor.selection.size &&
      modifier &&
      event.altKey &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      rotateSelection(event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1);
    } else if (
      editor.selection.size &&
      modifier &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      const step = event.shiftKey ? 1 : 0.1;
      resizeSelection(
        event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
        event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
      );
    } else if (editor.selection.size && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const step = event.shiftKey ? 1 : 0.1;
      executeSelectionRequest(editor, {
        kind: 'move',
        ids: editor.selection,
        delta: {
          x: event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
          y: event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
        },
      });
    }
  }
  /** What a deprecated `personalPanel` receives: This browser's saved resources and a way to keep a copy. */
  const personalContext = $derived<PersonalAssetContext>({
    active: activeTab === 'assets' && sidebarOpen,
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

<svelte:window onkeydown={keys} onresize={reclampSidebar} />
<div class="editor mb-studio" bind:this={root}>
  {#snippet menus()}
    {@render menuStart?.()}
    <EditorMenus {editor} {sidebarOpen} onOpen={openPanel} onToggleSidebar={() => setSidebarOpen(!sidebarOpen)} />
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
  <main class:sidebar-closed={!sidebarOpen} class:overlay={tablet.current} style={`--sidebar-width:${sidebarWidth}px`}>
    <ToolRail {editor} orientation={narrow.current ? 'horizontal' : 'vertical'} panels={railPanels} />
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
    {#if sidebarOpen}<div
        class="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side panel"
        aria-valuemin={minSidebarWidth}
        aria-valuemax={maxSidebarWidth()}
        aria-valuenow={sidebarWidth}
        tabindex="0"
        title="Drag to resize the side panel"
        onpointerdown={startSidebarResize}
        onpointermove={moveSidebarResize}
        onpointerup={endSidebarResize}
        onpointercancel={endSidebarResize}
        onkeydown={sidebarResizeKeys}
        ondblclick={() => setSidebarWidth(defaultSidebarWidth)}
      ></div>{/if}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <aside id="side-panels" class:open={sidebarOpen} aria-label="Inspector" onkeydown={pageKeys}>
      {#if isInspectorTab(activeTab)}
        <div class="tabs mb-tabs" role="tablist" aria-label="Inspector tabs">
          {#each inspectorTabs as tab (tab)}
            <button
              type="button"
              role="tab"
              class="mb-tab"
              id={`sidebar-tab-${tab}`}
              aria-selected={activeTab === tab}
              aria-controls={`sidebar-panel-${tab}`}
              tabindex={activeTab === tab ? 0 : -1}
              onclick={() => selectSidebarTab(tab)}
              onkeydown={tabKeys}>{tabTitles[tab]}</button
            >
          {/each}
        </div>
      {:else}
        <div class="page-head">
          <button
            type="button"
            class="back"
            aria-label={`Back to ${tabTitles[returnTab]}`}
            title={`Back to ${tabTitles[returnTab]}`}
            onclick={goBack}><span aria-hidden="true">‹</span> Back</button
          >
          <h2>{tabTitles[activeTab]}</h2>
        </div>
      {/if}
      <div
        id="sidebar-panel-properties"
        class="page"
        role="tabpanel"
        aria-labelledby="sidebar-tab-properties"
        hidden={activeTab !== 'properties'}
      >
        <Inspector {editor} title="" resourceProvider={activeResourceProvider} />
      </div>
      <div
        id="sidebar-panel-layers"
        class="page"
        role="tabpanel"
        aria-labelledby="sidebar-tab-layers"
        hidden={activeTab !== 'layers'}
      >
        <Layers {editor} title="" />
      </div>
      <section id="sidebar-panel-assets" class="page" aria-label="Assets" hidden={activeTab !== 'assets'}>
        <AssetChooser
          {registry}
          bind:kind={assetKind}
          active={activeTab === 'assets' && sidebarOpen}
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
      <section id="sidebar-panel-data" class="page" aria-label="Records" hidden={activeTab !== 'data'}>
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
        <section id="sidebar-panel-printer" class="page" aria-label="Printer" hidden={activeTab !== 'printer'}>
          {@render sidebar()}
        </section>
      {/if}
    </aside>
    {#if tablet.current}
      {#if sidebarOpen}<button
          type="button"
          class="scrim"
          tabindex="-1"
          aria-label="Close side panels"
          onclick={() => setSidebarOpen(false)}
        ></button>{/if}
      <button
        type="button"
        class="panels-toggle"
        aria-expanded={sidebarOpen}
        aria-controls="side-panels"
        onclick={() => setSidebarOpen(!sidebarOpen)}>{sidebarOpen ? 'Close panels' : 'Panels'}</button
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
