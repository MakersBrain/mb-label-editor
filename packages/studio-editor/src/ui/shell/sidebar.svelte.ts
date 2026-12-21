// SPDX-License-Identifier: AGPL-3.0-or-later
import { tick, untrack } from 'svelte';
import type { RailPanel } from '../components/ToolRail.svelte';

/**
 * One inspector beside the canvas. Properties and Layers are its tabs; the rail opens Assets, Records and
 * Printer in their place, each with a way back to the tab it replaced.
 */
export type SidebarTab = 'properties' | 'layers' | 'assets' | 'data' | 'printer';
export type InspectorTab = 'properties' | 'layers';
export const inspectorTabs: InspectorTab[] = ['properties', 'layers'];
const sidebarTabs: SidebarTab[] = [...inspectorTabs, 'assets', 'data', 'printer'];
export const tabTitles: Record<SidebarTab, string> = {
  properties: 'Properties',
  layers: 'Layers',
  assets: 'Assets',
  data: 'Records',
  printer: 'Printer',
};
/** A new key: the old one stored "layers" when that tab also showed the properties. */
const sidebarTabKey = 'mb-studio:inspector-page';
export const isInspectorTab = (tab: SidebarTab): tab is InspectorTab => (inspectorTabs as string[]).includes(tab);

const sidebarWidthKey = 'mb-studio:sidebar-width';
const defaultSidebarWidth = 304;
const minSidebarWidth = 240;
/** Width in pixels; wider panels let the asset grid grow more columns and keep font rows from wrapping. */
/** Never more than half the window, and capped at 480px so the label keeps room. */
const maxSidebarWidth = () =>
  Math.max(minSidebarWidth, Math.min(480, Math.round((globalThis.innerWidth || 1200) * 0.5)));

export type SidebarLayout = 'phone' | 'tablet' | 'desktop';

export interface SidebarOptions {
  /** The shell's current layout: the side panel is opened and closed for each layout on its own. */
  readonly layout: SidebarLayout;
  /** The tab to open on instead of the remembered one. Read once. */
  readonly initialTab?: SidebarTab;
  /** Whether the host gives a Printer page. */
  readonly printer: boolean;
}

/**
 * The side panel's open state, its tabs and rail pages, the way back from a page, and its width. The chosen tab
 * and the width survive reloads in local storage.
 */
export function createSidebar(options: SidebarOptions) {
  /** Overlays start closed so the label is visible first; side-by-side layouts start open. Kept per layout. */
  const openByLayout = $state({ phone: false, tablet: false, desktop: true });
  const open = $derived(openByLayout[options.layout]);
  function setOpen(value: boolean) {
    openByLayout[options.layout] = value;
  }
  /** The chosen page survives reloads; storage may be unavailable in private windows. */
  let activeTab: SidebarTab = $state(
    (() => {
      const requested = untrack(() => options.initialTab);
      if (requested) return requested;
      try {
        const saved = globalThis.localStorage?.getItem(sidebarTabKey);
        if (saved === 'printer' && !untrack(() => options.printer)) return 'properties';
        return sidebarTabs.includes(saved as SidebarTab) ? (saved as SidebarTab) : 'properties';
      } catch {
        return 'properties';
      }
    })(),
  );
  /** The tab a rail page returns to. */
  let returnTab: InspectorTab = $state(untrack(() => (isInspectorTab(activeTab) ? activeTab : 'properties')));
  function selectTab(tab: SidebarTab) {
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
    selectTab(tab);
    setOpen(true);
  }
  /** Leaving a rail page returns to the tab it replaced and puts focus on that tab. */
  async function goBack() {
    selectTab(returnTab);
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
    selectTab(next);
    (document.getElementById(`sidebar-tab-${next}`) as HTMLElement | null)?.focus();
  }
  const railPanels = $derived<RailPanel[]>(
    (
      [['assets', 'image'], ['data', 'data'], ...(options.printer ? [['printer', 'print']] : [])] as [
        SidebarTab,
        RailPanel['icon'],
      ][]
    ).map(([id, icon]) => ({
      id,
      icon,
      label: tabTitles[id],
      open: open && activeTab === id,
      onOpen: () => (open && activeTab === id ? void goBack() : openPage(id)),
    })),
  );

  let width: number = $state(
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
  function reclamp() {
    if (width > maxSidebarWidth()) width = maxSidebarWidth();
  }
  function setWidth(next: number) {
    width = Math.round(Math.min(maxSidebarWidth(), Math.max(minSidebarWidth, next)));
    try {
      globalThis.localStorage?.setItem(sidebarWidthKey, String(width));
    } catch {
      /* storage unavailable */
    }
  }
  let resizing: { pointerId: number; startX: number; startWidth: number } | undefined = $state();
  function startResize(event: PointerEvent) {
    if (event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    resizing = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
    event.preventDefault();
  }
  function moveResize(event: PointerEvent) {
    if (!resizing || event.pointerId !== resizing.pointerId) return;
    setWidth(resizing.startWidth + (resizing.startX - event.clientX));
  }
  function endResize(event: PointerEvent) {
    if (resizing && event.pointerId === resizing.pointerId) resizing = undefined;
  }
  function resizeKeys(event: KeyboardEvent) {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setWidth(width + step);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setWidth(width - step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setWidth(maxSidebarWidth());
    } else if (event.key === 'End') {
      event.preventDefault();
      setWidth(minSidebarWidth);
    }
  }

  return {
    /** Whether the side panel is open in the current layout. */
    get open() {
      return open;
    },
    get activeTab() {
      return activeTab;
    },
    get returnTab() {
      return returnTab;
    },
    get railPanels() {
      return railPanels;
    },
    /** The side panel's width in pixels. */
    get width() {
      return width;
    },
    /** The narrowest and widest the side panel may be, in pixels. */
    minWidth: minSidebarWidth,
    maxWidth: maxSidebarWidth,
    setOpen,
    selectTab,
    openPage,
    goBack,
    pageKeys,
    tabKeys,
    setWidth,
    /** Goes back to the default width. */
    resetWidth: () => setWidth(defaultSidebarWidth),
    reclamp,
    startResize,
    moveResize,
    endResize,
    resizeKeys,
  };
}
