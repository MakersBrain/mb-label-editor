// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSidebar, type SidebarLayout, type SidebarTab } from '../src/ui/shell/sidebar.svelte.js';
import { effectScope, reactiveValue } from './helpers/runes.svelte.js';

const cleanup: Array<() => void> = [];
let stored: Map<string, string>;
const focus = vi.fn();
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  vi.stubGlobal('innerWidth', 1400);
  vi.stubGlobal('document', { getElementById: (id: string) => ({ id, focus: () => focus(id) }) });
  focus.mockClear();
});
afterEach(() => {
  cleanup.splice(0).forEach((dispose) => dispose());
  vi.unstubAllGlobals();
});

function sidebar(input: { layout?: SidebarLayout; initialTab?: SidebarTab; printer?: boolean } = {}) {
  const host = reactiveValue({ layout: 'desktop' as SidebarLayout, printer: true, ...input });
  const scope = effectScope(() =>
    createSidebar({
      get layout() {
        return host.layout;
      },
      get initialTab() {
        return host.initialTab;
      },
      get printer() {
        return host.printer;
      },
    }),
  );
  cleanup.push(scope.dispose);
  return { host, side: scope.value };
}
const key = (key: string, init: { shiftKey?: boolean; defaultPrevented?: boolean } = {}) => {
  const event = {
    key,
    shiftKey: init.shiftKey ?? false,
    defaultPrevented: init.defaultPrevented ?? false,
    propagationStopped: false,
    preventDefault: () => (event.defaultPrevented = true),
    stopPropagation: () => (event.propagationStopped = true),
  };
  return event;
};
const asKey = (event: ReturnType<typeof key>) => event as unknown as KeyboardEvent;

describe('sidebar tabs and pages', () => {
  it('opens on the initial tab, else the remembered one, else Properties', () => {
    expect(sidebar().side.activeTab).toBe('properties');
    stored.set('mb-studio:inspector-page', 'assets');
    expect(sidebar().side.activeTab).toBe('assets');
    expect(sidebar({ initialTab: 'data' }).side.activeTab).toBe('data');
    stored.set('mb-studio:inspector-page', 'nonsense');
    expect(sidebar().side.activeTab).toBe('properties');
    stored.set('mb-studio:inspector-page', 'printer');
    expect(sidebar().side.activeTab).toBe('printer');
    // A remembered Printer page falls back when this host has none.
    expect(sidebar({ printer: false }).side.activeTab).toBe('properties');
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('storage unavailable');
      },
    });
    expect(sidebar().side.activeTab).toBe('properties');
  });

  it('returns from a rail page to the tab it replaced and focuses that tab', async () => {
    stored.set('mb-studio:inspector-page', 'layers');
    const { side } = sidebar();
    expect(side.returnTab).toBe('layers');
    side.openPage('data');
    expect(side.activeTab).toBe('data');
    expect(side.returnTab).toBe('layers');
    expect(stored.get('mb-studio:inspector-page')).toBe('data');
    await side.goBack();
    expect(side.activeTab).toBe('layers');
    expect(focus).toHaveBeenCalledWith('sidebar-tab-layers');
    expect(sidebar({ initialTab: 'assets' }).side.returnTab).toBe('properties');
  });

  it('remembers the inspector tab chosen last as the way back from a rail page', () => {
    const { side } = sidebar();
    expect(side.returnTab).toBe('properties');
    side.selectTab('layers');
    side.openPage('data');
    expect(side.returnTab).toBe('layers');
  });

  it('goes back with Escape on a rail page only', async () => {
    const { side } = sidebar();
    const onTab = key('Escape');
    side.pageKeys(asKey(onTab));
    expect(onTab.defaultPrevented).toBe(false);
    side.openPage('assets');
    const handled = key('Escape', { defaultPrevented: true });
    side.pageKeys(asKey(handled));
    expect(side.activeTab).toBe('assets');
    const escape = key('Escape');
    side.pageKeys(asKey(escape));
    expect(escape).toMatchObject({ defaultPrevented: true, propagationStopped: true });
    expect(side.activeTab).toBe('properties');
    await vi.waitFor(() => expect(focus).toHaveBeenCalledWith('sidebar-tab-properties'));
  });

  it('switches between Properties and Layers with the arrow keys', () => {
    const { side } = sidebar();
    const right = key('ArrowRight');
    side.tabKeys(asKey(right));
    expect(right.defaultPrevented).toBe(true);
    expect(side.activeTab).toBe('layers');
    expect(focus).toHaveBeenLastCalledWith('sidebar-tab-layers');
    side.tabKeys(asKey(key('ArrowLeft')));
    expect(side.activeTab).toBe('properties');
    const home = key('Home');
    side.tabKeys(asKey(home));
    expect(home.defaultPrevented).toBe(false);
  });

  it('keeps the open state per layout; rail pages open the panel', () => {
    const { host, side } = sidebar({ layout: 'tablet' });
    expect(side.open).toBe(false);
    side.openPage('assets');
    expect(side.open).toBe(true);
    host.layout = 'phone';
    expect(side.open).toBe(false);
    host.layout = 'desktop';
    expect(side.open).toBe(true);
    side.setOpen(false);
    host.layout = 'tablet';
    expect(side.open).toBe(true);
    host.layout = 'desktop';
    expect(side.open).toBe(false);
  });

  it('offers a rail button per page that toggles it', async () => {
    const { host, side } = sidebar();
    expect(side.railPanels.map((panel) => [panel.id, panel.icon, panel.label, panel.open])).toEqual([
      ['assets', 'image', 'Assets', false],
      ['data', 'data', 'Records', false],
      ['printer', 'print', 'Printer', false],
    ]);
    side.railPanels[1].onOpen();
    expect(side.railPanels[1].open).toBe(true);
    side.railPanels[1].onOpen();
    await vi.waitFor(() => expect(side.activeTab).toBe('properties'));
    host.printer = false;
    expect(side.railPanels.map((panel) => panel.id)).toEqual(['assets', 'data']);
    // While the panel is closed, a page's button opens it instead of going back.
    side.selectTab('assets');
    side.setOpen(false);
    side.railPanels[0].onOpen();
    expect(side.open).toBe(true);
    expect(side.activeTab).toBe('assets');
  });
});

describe('sidebar width', () => {
  it('starts at the remembered width, clamped to half the window and 480 px', () => {
    expect(sidebar().side.width).toBe(304);
    stored.set('mb-studio:sidebar-width', '400');
    expect(sidebar().side.width).toBe(400);
    stored.set('mb-studio:sidebar-width', '900');
    expect(sidebar().side.width).toBe(480);
    stored.set('mb-studio:sidebar-width', '100');
    expect(sidebar().side.width).toBe(304);
    stored.set('mb-studio:sidebar-width', '400');
    vi.stubGlobal('innerWidth', 700);
    expect(sidebar().side.width).toBe(350);
  });

  it('clamps, rounds and remembers a new width; a smaller window re-clamps it', () => {
    const { side } = sidebar();
    expect([side.minWidth, side.maxWidth()]).toEqual([240, 480]);
    side.setWidth(333.4);
    expect(side.width).toBe(333);
    expect(stored.get('mb-studio:sidebar-width')).toBe('333');
    side.setWidth(10);
    expect(side.width).toBe(240);
    side.setWidth(2000);
    expect(side.width).toBe(480);
    vi.stubGlobal('innerWidth', 800);
    side.reclamp();
    expect(side.width).toBe(400);
    expect(stored.get('mb-studio:sidebar-width')).toBe('480');
    side.resetWidth();
    expect(side.width).toBe(304);
  });

  it('resizes from the keyboard', () => {
    const { side } = sidebar();
    const steps: [string, boolean, number][] = [
      ['ArrowLeft', false, 320],
      ['ArrowLeft', true, 384],
      ['ArrowRight', false, 368],
      ['Home', false, 480],
      ['End', false, 240],
    ];
    for (const [name, shiftKey, width] of steps) {
      const event = key(name, { shiftKey });
      side.resizeKeys(asKey(event));
      expect(event.defaultPrevented, name).toBe(true);
      expect(side.width, name).toBe(width);
    }
    const other = key('a');
    side.resizeKeys(asKey(other));
    expect(other.defaultPrevented).toBe(false);
  });

  it('resizes by dragging the edge with the primary button', () => {
    const { side } = sidebar();
    const capture = vi.fn();
    const pointer = (init: { button?: number; pointerId?: number; clientX: number }) => {
      const event = {
        button: 0,
        pointerId: 1,
        currentTarget: { setPointerCapture: capture },
        ...init,
        defaultPrevented: false,
        preventDefault: () => (event.defaultPrevented = true),
      };
      return event;
    };
    const asPointer = (event: ReturnType<typeof pointer>) => event as unknown as PointerEvent;
    side.startResize(asPointer(pointer({ button: 2, clientX: 900 })));
    side.moveResize(asPointer(pointer({ clientX: 800 })));
    expect(side.width).toBe(304);
    const down = pointer({ clientX: 900 });
    side.startResize(asPointer(down));
    expect(down.defaultPrevented).toBe(true);
    expect(capture).toHaveBeenCalledWith(1);
    side.moveResize(asPointer(pointer({ pointerId: 2, clientX: 700 })));
    expect(side.width).toBe(304);
    side.moveResize(asPointer(pointer({ clientX: 850 })));
    expect(side.width).toBe(354);
    side.endResize(asPointer(pointer({ clientX: 850 })));
    side.moveResize(asPointer(pointer({ clientX: 700 })));
    expect(side.width).toBe(354);
  });
});
