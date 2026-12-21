// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrintTarget } from '../../../apps/pwa/src/app/integrations.svelte.js';
import type { PersistedJob } from '../src/index.js';
import { fakeRoute, hostFixture, printers } from './helpers/integration-host.js';
import { derivedValue, reactiveValue } from './helpers/runes.svelte.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
function fixture(...args: Parameters<typeof hostFixture>) {
  const value = hostFixture(...args);
  cleanups.push(value.dispose);
  return value;
}

const target = (id: string, extra: Partial<PrintTarget> = {}): PrintTarget => ({
  id,
  label: `${id} option`,
  route: fakeRoute(id),
  ready: () => true,
  ...extra,
});

/** A route that is offered only once it connected, like direct browser printing. */
function connectable(id: string) {
  const state = reactiveValue({ route: undefined as ReturnType<typeof fakeRoute> | undefined });
  return {
    state,
    target: {
      get id() {
        return state.route?.id ?? '';
      },
      label: 'Later',
      get route() {
        return state.route;
      },
      ready: () => !!state.route,
    } satisfies PrintTarget,
    connect: () => (state.route = fakeRoute(id)),
  };
}

describe('createIntegrationHost', () => {
  describe('print routes', () => {
    it('offers the routes in the order they registered and prints through the first until one is chosen', () => {
      const { host } = fixture();
      const later = connectable('web-usb');
      host.addPrintTarget(later.target);
      host.addPrintTarget(target('local-api'));
      host.addPrintTarget(target('cloud-api'));
      expect(host.printTargets.map((item) => item.label)).toEqual(['Later', 'local-api option', 'cloud-api option']);
      // A route that is not connected yet is not offered, so it does not print either.
      expect(host.selectedRoute.id).toBe('local-api');
      later.connect();
      expect(host.selectedRoute.id).toBe('web-usb');
    });

    it('says so when no route registered', () => {
      const { host } = fixture();
      expect(() => host.selectedRoute).toThrow('No print route is registered.');
    });

    it('remembers a chosen route as the default, unless told not to', () => {
      const { host, remembered } = fixture();
      host.addPrintTarget(target('local-api'));
      const cloud = fakeRoute('cloud-api');
      host.selectRoute(cloud);
      expect(host.selectedRoute).toBe(cloud);
      expect(remembered).toEqual(['cloud-api']);
      const usb = fakeRoute('web-usb');
      host.selectRoute(usb, false);
      expect(host.selectedRoute).toBe(usb);
      expect(remembered).toEqual(['cloud-api']);
    });

    it('hands printing back to the first route when the route that prints ends, and only then', () => {
      const { host, remembered } = fixture();
      host.addPrintTarget(target('local-api'));
      host.addPrintTarget(target('cloud-api'));
      const local = host.printTarget('local-api')!.route!;
      host.selectRoute(host.printTarget('cloud-api')!.route!);
      host.releaseRoute('web-usb');
      expect(host.selectedRoute.id).toBe('cloud-api');
      host.releaseRoute('cloud-api');
      expect(host.selectedRoute).toBe(local);
      expect(remembered).toEqual(['cloud-api']);
    });

    it('finds a route by id, also one whose id follows its connection, and follows the selection reactively', () => {
      const { host } = fixture();
      const later = connectable('web-bluetooth');
      host.addPrintTarget(target('local-api'));
      host.addPrintTarget(later.target);
      expect(host.printTarget('web-bluetooth')).toBeUndefined();
      later.connect();
      expect(host.printTarget('web-bluetooth')).toBe(later.target);
      expect(host.printTarget('cloud-api')).toBeUndefined();
      const selected = derivedValue(() => host.selectedRoute.id);
      expect(selected.current).toBe('local-api');
      host.selectRoute(later.state.route!);
      expect(selected.current).toBe('web-bluetooth');
    });

    it('finds no route for an empty id, even while a route with no connection has no id yet', () => {
      const { host } = fixture();
      const later = connectable('web-usb');
      host.addPrintTarget(later.target);
      expect(later.target.id).toBe('');
      expect(host.printTarget('')).toBeUndefined();
      later.connect();
      expect(host.printTarget('')).toBeUndefined();
      expect(host.printTarget('web-usb')).toBe(later.target);
    });

    it('finds a route with a fixed id before it connects, so it can still ask to reconnect for its jobs', () => {
      const { host } = fixture();
      const cloud = target('cloud-api', { route: undefined, recover: vi.fn(async () => {}) });
      host.addPrintTarget(cloud);
      expect(host.printTarget('cloud-api')).toBe(cloud);
    });

    it('lets a route recover its own jobs', async () => {
      const { host } = fixture();
      const recover = vi.fn(async () => {});
      host.addPrintTarget(target('local-api', { recover }));
      const job = { id: 'job', route: 'local-api' } as PersistedJob;
      await host.printTarget(job.route)?.recover?.(job);
      expect(recover).toHaveBeenCalledWith(job);
    });
  });

  describe('parts and page props', () => {
    it('keeps each slot in the order its parts registered', () => {
      const { host } = fixture();
      const [first, second, third] = [vi.fn(), vi.fn(), vi.fn()] as unknown as Parameters<typeof host.addPart>[1][];
      host.addPart('dialogs', first, { name: 'first' });
      host.addPart('print-menu', second, {});
      host.addPart('dialogs', third, { name: 'third' });
      expect(host.parts('dialogs')).toEqual([
        { component: first, props: { name: 'first' } },
        { component: third, props: { name: 'third' } },
      ]);
      expect(host.parts('print-menu')).toHaveLength(1);
      expect(host.parts('storage')).toEqual([]);
    });

    it('merges the props integrations add to a page and keeps their getters', () => {
      const { host } = fixture();
      const state = reactiveValue({ connected: false });
      const open = async () => {};
      host.extend('home', {
        get onOpenDrive() {
          return state.connected ? open : undefined;
        },
      });
      const openDrive = vi.fn();
      host.extend('data', { openDrive });
      host.extend('data', { pickTemplate: vi.fn() });
      expect(host.props.home.onOpenDrive).toBeUndefined();
      state.connected = true;
      expect(host.props.home.onOpenDrive).toBe(open);
      expect(host.props.data.openDrive).toBe(openDrive);
      expect(Object.keys(host.props.data)).toEqual(['openDrive', 'pickTemplate']);
      expect(host.props.printPanel).toEqual({});
    });
  });

  describe('launch and save state', () => {
    it('opens no launch until an integration sets one', () => {
      const { host } = fixture();
      expect(host.launch).toEqual({ drive: undefined, launch: undefined });
      host.setLaunch({ drive: undefined, launch: 'invalid' });
      expect(host.launch).toEqual({ drive: undefined, launch: 'invalid' });
    });

    it("reads the session's save state through each description in turn", () => {
      const { host, state } = fixture();
      expect(host.saveState).toBe('Saved');
      host.describeSaveState((value) => `Local · ${value}`);
      host.describeSaveState((value) => `${value}!`);
      state.saveState = 'Unsaved changes';
      expect(host.saveState).toBe('Local · Unsaved changes!');
    });
  });

  describe('what it passes on from the app', () => {
    it('reads and sets the dialog, the status, the printer and the progress through the app', () => {
      const { host, state, closed, editor, preferences } = fixture();
      host.dialog = 'service';
      expect(state.dialog).toBe('service');
      expect(host.dialog).toBe('service');
      host.closeDialog();
      expect(closed).toHaveBeenCalledTimes(1);
      expect(host.dialog).toBe('');
      host.status('Hello');
      expect(state.status).toBe('Hello');
      expect(host.printer).toBeUndefined();
      host.usePrinter('m200');
      expect(host.printer).toBe(printers[1]);
      host.progress({ action: 1, actions: 2, bytesSent: 3, totalBytes: 4, phase: 'sending' });
      expect(state.progress?.bytesSent).toBe(3);
      state.outputError = 'Too long';
      expect(host.outputError).toBe('Too long');
      expect(host.editor).toBe(editor);
      expect(host.preferences).toBe(preferences);
    });

    it('reads the routes only when asked, since the app creates them after the integrations', () => {
      const { host, createRoutes } = fixture();
      expect(() => host.routes).toThrow('The routes do not exist yet.');
      const routes = createRoutes();
      expect(host.routes).toBe(routes);
    });
  });
});
