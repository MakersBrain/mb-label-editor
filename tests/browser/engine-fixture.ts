// SPDX-License-Identifier: AGPL-3.0-or-later
import { test as base } from '@playwright/test';

/**
 * The `test` of the specs that the project `chromium-module-withheld` of playwright.config.ts runs again with
 * `withholdModule`: the engine-worker spec and the direct-print ones. The page then receives neither module the engine
 * worker posts, as where a browser cannot post one (E2-29): `ready` comes without the Studio module, so the page has
 * no inline host (E2-34), and the printer module's message of its own comes without the printer module, so the page
 * compiles the printer module itself (E2-45a). The message itself is kept: since `ready` no longer waits for the
 * printer module, the page waits for that message, and a page that never got it would never make its printer side.
 */
export const test = base.extend<{ withholdModule: boolean }>({
  withholdModule: [false, { option: true }],
  page: async ({ page, withholdModule }, use) => {
    if (withholdModule) await page.addInitScript(withholdEngineModules);
    await use(page);
  },
});

/**
 * Hands each listener of a worker's messages its `ready` and its printer-module message without the module (an init
 * script).
 */
function withholdEngineModules() {
  type Listener = (this: Worker, event: MessageEvent) => unknown;
  const wrappers = new WeakMap<Listener, Listener>();
  const { addEventListener, removeEventListener } = Worker.prototype;
  const wrapped = (listener: Listener) => {
    let wrapper = wrappers.get(listener);
    if (!wrapper) {
      wrapper = function (this: Worker, event: MessageEvent) {
        const data = event.data as { type?: unknown; module?: unknown } | null;
        const posted = data?.type === 'ready' || data?.type === 'printer-module';
        if (!posted || !('module' in data)) return listener.call(this, event);
        const { module: _module, ...withheld } = data;
        return listener.call(this, new MessageEvent('message', { data: withheld }));
      };
      wrappers.set(listener, wrapper);
    }
    return wrapper;
  };
  Worker.prototype.addEventListener = function (this: Worker, type: string, listener: unknown, options?: unknown) {
    const own = type === 'message' && typeof listener === 'function' ? wrapped(listener as Listener) : listener;
    return addEventListener.call(this, type, own as EventListener, options as AddEventListenerOptions);
  } as typeof addEventListener;
  Worker.prototype.removeEventListener = function (this: Worker, type: string, listener: unknown, options?: unknown) {
    const own = (type === 'message' && wrappers.get(listener as Listener)) || listener;
    return removeEventListener.call(this, type, own as EventListener, options as EventListenerOptions);
  } as typeof removeEventListener;
}
