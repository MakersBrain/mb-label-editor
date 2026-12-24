// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';
import { openPanel } from './panels.js';
import { serveRelease } from './release-server.js';

/**
 * The engine worker of E2-28: the SDKs' document calls run in apps/pwa/src/app/engine-worker.ts, behind the
 * `BrowserSdk` that `loadPrinterSdk()` returns, and give what they gave on the page. E2-33 runs this spec in Firefox
 * and WebKit too.
 *
 * Each module runs in its host (E2-34): the worker loads the Studio module, compiles it and posts it in `ready`, and the
 * page instantiates it as its inline host without compiling it (E2-29); the page compiles the printer module itself,
 * the small printers-only build (E2-18). A print renders its pages in the worker and plans them on the page. The
 * project `chromium-module-withheld` of playwright.config.ts runs this spec again with `withholdModule`: the page
 * receives `ready` without the module, as where a browser cannot post one, and then has no inline host.
 */
const test = base.extend<{ withholdModule: boolean }>({
  withholdModule: [false, { option: true }],
  page: async ({ page, withholdModule }, use) => {
    if (withholdModule) await page.addInitScript(withholdEngineModule);
    await use(page);
  },
});

/** Hands each listener of a worker's messages its `ready` without the module (an init script). */
function withholdEngineModule() {
  type Listener = (this: Worker, event: MessageEvent) => unknown;
  const wrappers = new WeakMap<Listener, Listener>();
  const { addEventListener, removeEventListener } = Worker.prototype;
  const wrapped = (listener: Listener) => {
    let wrapper = wrappers.get(listener);
    if (!wrapper) {
      wrapper = function (this: Worker, event: MessageEvent) {
        const data = event.data as { type?: unknown; module?: unknown } | null;
        if (data?.type !== 'ready' || !('module' in data)) return listener.call(this, event);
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

/** The module functions the page may call itself: the printer module's build, catalogue, media, status and plan. */
const PRINTER_FUNCTIONS = [
  'buildInfo',
  'printerCapabilities',
  'mediaPresets',
  'statusPlan',
  'parseStatus',
  'plan',
  'executePlan',
];
const root = new URL('../../', import.meta.url).pathname;
/** The SDK glue the app imports, of each SDK, served by the dev server from where it resolves. */
const glue = (name: string) => `/@fs${fileURLToPath(import.meta.resolve(`${name}/web`))}`;
const GLUE = { studioGlue: glue('@makersbrain/studio-sdk'), printerGlue: glue('@makersbrain/printer-sdk') };

test('the page compiles only the printer module, and instantiates the Studio module the worker posts', async ({
  page,
  withholdModule,
}) => {
  // Every way the page could compile a module, by URL where it streams one, and each instantiation of a compiled one:
  // of a module the page compiled itself (`own`), or of another (`posted`). The constructors count too: wasm-bindgen's
  // `initSync` compiles with `new WebAssembly.Module(bytes)` and instantiates with `new WebAssembly.Instance`.
  await page.addInitScript(() => {
    const seen = ((
      window as unknown as { __mbWasm: { compiled: string[]; instantiated: { own: number; posted: number } } }
    ).__mbWasm = { compiled: [], instantiated: { own: 0, posted: 0 } });
    const own = new WeakSet<WebAssembly.Module>();
    const wasm = WebAssembly as unknown as Record<string, (...args: unknown[]) => unknown>;
    const keep = (result: unknown) => {
      Promise.resolve(result).then(
        (module) => module instanceof WebAssembly.Module && own.add(module),
        () => undefined,
      );
      return result;
    };
    for (const name of ['compileStreaming', 'instantiateStreaming']) {
      const original = wasm[name];
      wasm[name] = function (this: unknown, source: unknown, ...rest: unknown[]) {
        const entry = seen.compiled.push(name) - 1;
        Promise.resolve(source).then(
          (response) => (seen.compiled[entry] = `${name} ${new URL((response as Response).url).pathname}`),
          () => undefined,
        );
        return keep(original.call(this, source, ...rest));
      };
    }
    const compile = wasm.compile;
    wasm.compile = function (this: unknown, ...args: unknown[]) {
      seen.compiled.push('compile');
      return keep(compile.apply(this, args));
    };
    const instantiate = wasm.instantiate;
    wasm.instantiate = function (this: unknown, source: unknown, ...rest: unknown[]) {
      if (source instanceof WebAssembly.Module) seen.instantiated[own.has(source) ? 'own' : 'posted']++;
      else seen.compiled.push('instantiate');
      return instantiate.call(this, source, ...rest);
    };
    WebAssembly.Module = new Proxy(WebAssembly.Module, {
      construct(target, args: [BufferSource]) {
        seen.compiled.push('Module');
        const module = new target(...args);
        own.add(module);
        return module;
      },
    });
    WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
      construct(target, args: [WebAssembly.Module, WebAssembly.Imports?]) {
        seen.instantiated[own.has(args[0]) ? 'own' : 'posted']++;
        return new target(...args);
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  // The printer catalogue comes from the page's own instance.
  await expect.poll(() => page.evaluate(() => window.__mbPerf?.page ?? [])).toContain('printerCapabilities');
  const seen = await page.evaluate(
    () =>
      (window as unknown as { __mbWasm: { compiled: string[]; instantiated: { own: number; posted: number } } })
        .__mbWasm,
  );
  // One compile on the page, of the printer module, while it downloads; the Studio module, posted or not, never.
  expect(seen.compiled).toHaveLength(1);
  expect(seen.compiled[0]).toMatch(/^compileStreaming \/.*mb_printer_wasm_bg\.wasm$/);
  expect(seen.instantiated).toEqual({ own: 1, posted: withholdModule ? 0 : 1 });
});

test("the footer shows the Studio SDK's version and names both builds in its tooltip", async ({ page }) => {
  await page.goto('/');
  const label = page.locator('footer .build span', { hasText: /^sdk-/ });
  await expect(label).toHaveText(/^sdk-[0-9]/, { timeout: 20000 });
  const build = (sdk: string, name: string) => `${sdk} ${name} [^ ,]+, commit [0-9a-f]{40}(?: \\(modified tree\\))?\\.`;
  await expect(label).toHaveAttribute(
    'title',
    new RegExp(`^${build('Studio SDK', 'mb-studio-wasm')} ${build('Printer SDK', 'mb-printer-wasm')}$`),
  );
  // The label is the Studio SDK's version: the version its tooltip names first.
  const [, version] = /^Studio SDK \S+ ([^ ,]+),/.exec((await label.getAttribute('title')) ?? '') ?? [];
  await expect(label).toHaveText(new RegExp(`^sdk-${version.replaceAll('.', '\\.')}`));
});

test('no document call runs on the main thread', async ({ page }) => {
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'fixture.mbs.json',
    mimeType: 'application/json',
    buffer: fixture,
  });
  await expect(page.locator('footer')).toContainText('Opened');
  // The thermal preview renders through the SDK.
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Thermal preview' }).click();
  await expect.poll(() => page.evaluate(() => window.__mbPerf?.render ?? 0)).toBeGreaterThan(0);
  await expect(page.locator('.media canvas')).toBeAttached({ timeout: 20000 });

  // Every other document method, through the SDK the app holds.
  const results = await page.evaluate(
    async ({ base, source }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const { fromSdkDocument } = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const sdk = await loadPrinterSdk();
      const label = fromSdkDocument(source);
      const materialized = await sdk.materializeRecord(defaultDocument(), {});
      const measured = await sdk.measure!(label);
      const png = await sdk.exportPng(label);
      const pdf = await sdk.exportPdf([label]);
      const raster = await sdk.render(label);
      const validation = await sdk.validate(label);
      const printers = await sdk.printerDefinitions();
      return {
        materialized: materialized.media.width,
        measured: measured.elements.length,
        png: [...png.subarray(0, 4)],
        pdf: [...pdf.subarray(0, 4)],
        raster: raster.width > 0 && raster.rgba.length === raster.width * raster.height * 4,
        valid: validation.valid,
        printers: printers.length,
        pageCalls: [...new Set(window.__mbPerf!.page)],
      };
    },
    { base: `/@fs${root}`, source: JSON.parse(fixture.toString('utf8')) as unknown },
  );
  expect(results).toMatchObject({
    png: [137, 80, 78, 71],
    pdf: [37, 80, 68, 70],
    raster: true,
    valid: true,
  });
  expect(results.materialized).toBeGreaterThan(0);
  expect(results.measured).toBeGreaterThan(0);
  expect(results.printers).toBeGreaterThan(0);
  expect(results.pageCalls).toContain('printerCapabilities');
  expect(results.pageCalls.filter((name) => !PRINTER_FUNCTIONS.includes(name))).toEqual([]);
});

test('the PDF module loads in the worker on the first PDF import, and never on the page (E2-38)', async ({
  page,
  context,
}) => {
  // Every request of the page and its workers for the PDF module. Its glue is part of the engine worker, which the dev
  // server serves as a module of its own. So is the module's URL (`?import&url`), which the release build inlines:
  // that one holds only the URL, so it is left out.
  const pdfModule = /mb_studio_pdf_bg/;
  const requested: string[] = [];
  context.on('request', (request) => {
    const url = request.url();
    if (pdfModule.test(url) && !url.endsWith('?import&url')) requested.push(url);
  });
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'fixture.mbs.json',
    mimeType: 'application/json',
    buffer: fixture,
  });
  await expect(page.locator('footer')).toContainText('Opened');
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Thermal preview' }).click();
  await expect.poll(() => page.evaluate(() => window.__mbPerf?.render ?? 0)).toBeGreaterThan(0);

  // The document calls, the PDF exports included, never load it. The sheet PDF, the label in the middle of each cell of
  // a 3 by 8 grid on A4, is the La Poste sheet the import reads below.
  const exported = await page.evaluate(
    async ({ base, source }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const { fromSdkDocument } = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const sdk = await loadPrinterSdk();
      const label = fromSdkDocument(source);
      await sdk.validate(label);
      await sdk.exportPng(label);
      await sdk.exportPdf([label]);
      const slots = Array.from({ length: 24 }, (_, index) => ({
        xUm: (index % 3) * 70_000 + 20_000,
        yUm: Math.floor(index / 3) * 37_125 + 8_562,
        widthUm: 30_000,
        heightUm: 20_000,
      }));
      const layout = { kind: 'explicit' as const, id: 'grid', paperWidthUm: 210_000, paperHeightUm: 297_000, slots };
      return [...(await sdk.exportSheetPdf(Array(24).fill(label), layout, { firstSlot: 0, dpi: 150 }))];
    },
    { base: `/@fs${root}`, source: JSON.parse(fixture.toString('utf8')) as unknown },
  );
  expect(requested).toEqual([]);

  // The first import loads it in the worker; the page itself fetches nothing of it.
  const imported = await page.evaluate(async (pdf) => {
    const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
    const sdk = await loadPrinterSdk();
    const bytes = new Uint8Array(pdf);
    const image = await sdk.importFirstPdfPage(bytes, 72);
    const stamps = await sdk.inspectLaPoste(bytes, 'L24A');
    return {
      image: [image.mimeType, Math.round(image.widthMm), Math.round(image.heightMm), image.data.length > 8],
      stamps: stamps.filter((stamp) => stamp.occupied).length,
      pageEntries: performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => name.includes('mb_studio_pdf_bg')),
      worker: [...new Set(window.__mbPerf!.worker)],
      page: [...new Set(window.__mbPerf!.page)],
    };
  }, exported);
  expect(imported.image).toEqual(['image/png', 210, 297, true]);
  expect(imported.stamps).toBeGreaterThan(0);
  expect(imported.pageEntries).toEqual([]);
  expect(imported.worker).toEqual(expect.arrayContaining(['normalizePdf', 'extractLaPostePdf']));
  expect(imported.page).not.toContain('normalizePdf');
  expect(imported.page).not.toContain('extractLaPostePdf');
  expect(requested.some((url) => /mb_studio_pdf_bg[^/]*\.wasm/.test(url))).toBe(true);
  // Loaded once: a second import fetches nothing more.
  const before = requested.length;
  await page.evaluate(async (pdf) => {
    const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
    await (await loadPrinterSdk()).importFirstPdfPage(new Uint8Array(pdf), 72);
  }, exported);
  expect(requested).toHaveLength(before);
});

test('a print renders in the worker and plans on the page, as in one host, and the inline store holds nothing', async ({
  page,
  withholdModule,
}) => {
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue, source }) => {
      // The module as the app loaded it (the dev server may add a query to its URL), for its inline host.
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { inlineHost, loadPrinterSdk } = (await import(
        url
      )) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers);
      const sdk = await loadPrinterSdk();
      const perf = window.__mbPerf!;
      const label = engine.fromSdkDocument(source);
      const definitions = await sdk.printerDefinitions();
      // A printer whose head is wide enough for the label, and a Brother one for the batch.
      const settled = await Promise.allSettled(
        definitions.map((printer) => inline.plan(label, printer, { copies: 1 })),
      );
      const printer = definitions[settled.findIndex(({ status }) => status === 'fulfilled')];
      const brother = definitions.find(
        (item, index) => item.protocols.includes('brother') && settled[index].status === 'fulfilled',
      )!;
      perf.reset();
      const single = await sdk.plan(label, printer, { copies: 2 });
      const batch = await sdk.planBatch!([label, label], brother, { copies: 1 });
      const calls = { page: [...perf.page], worker: [...perf.worker] };
      const host = inlineHost();
      return {
        single: JSON.stringify(single) === JSON.stringify(await inline.plan(label, printer, { copies: 2 })),
        batch:
          JSON.stringify(batch) === JSON.stringify(await inline.planBatch!([label, label], brother, { copies: 1 })),
        actions: single.actions.length,
        calls,
        inline: host && { resources: host.resources.size, build: host.buildInfo.commit === sdk.buildInfo.commit },
      };
    },
    { base: `/@fs${root}`, ...GLUE, source: JSON.parse(fixture.toString('utf8')) as unknown },
  );
  expect(result.actions).toBeGreaterThan(0);
  expect(result.single).toBe(true);
  expect(result.batch).toBe(true);
  // Three pages rendered in the worker, planned in two calls on the page.
  expect(result.calls.worker.filter((name) => name === 'renderMonoPage')).toHaveLength(3);
  expect(result.calls.worker).not.toContain('plan');
  expect(result.calls.page.filter((name) => name === 'plan')).toHaveLength(2);
  expect(result.calls.page).not.toContain('renderMonoPage');
  // The page's instance of the posted Studio module, with an empty store (E2 keeps no resource inline).
  expect(result.inline).toEqual(withholdModule ? undefined : { resources: 0, build: true });
});

// In a time zone west of UTC, where a `now` late in the evening is on the next day in UTC: the inline host sends `now`
// as its UTC date, as the TypeScript evaluator reads it, never its local one.
test.describe('west of UTC', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('the inline host evaluates every template of the SDK corpus as the TypeScript evaluator does', async ({
    page,
    withholdModule,
  }) => {
    const corpus = JSON.parse(
      await readFile(new URL('../../../mb-studio-sdk/fixtures/template/corpus.json', import.meta.url), 'utf8'),
    ) as { cases: { name: string; template: string; fields: Record<string, string>; locale: string; date: string }[] };
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
    const result = await page.evaluate(
      async ({ base, cases }) => {
        const url = performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
        const { inlineHost, loadPrinterSdk } = (await import(
          url
        )) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
        const { evaluateTemplate } = await import(`${base}packages/studio-editor/dist/index.js`);
        await loadPrinterSdk();
        const host = inlineHost();
        if (!host) return undefined;
        // Which failure is tests/inline-host.test.ts's to compare, on the same module's Node build.
        const outcome = (run: () => string) => {
          try {
            return run();
          } catch {
            return 'throws';
          }
        };
        const now = new Date('2026-12-24T23:30:00-05:00');
        const contexts = cases.flatMap((test) => [
          { source: test.template, context: { record: test.fields, locale: test.locale, currentDate: test.date } },
          // `now`, which the page sends as `currentDate`.
          { source: test.template, context: { record: test.fields, locale: test.locale, now } },
        ]);
        return {
          count: contexts.length,
          differ: contexts
            .map(({ source, context }) => ({
              source,
              engine: outcome(() => host.evaluate(source, context)),
              typescript: outcome(() => evaluateTemplate(source, context) as string),
            }))
            .filter(({ engine, typescript }) => engine !== typescript),
          date: outcome(() => host.evaluate('{{@date}}', { record: {}, now })),
          localDay: now.getDate(),
        };
      },
      { base: `/@fs${root}`, cases: corpus.cases },
    );
    if (withholdModule) {
      expect(result).toBeUndefined();
      return;
    }
    expect(result).toEqual({ count: corpus.cases.length * 2, differ: [], date: '2026-12-25', localDay: 24 });
  });
});

test('the equivalence fixture renders to the same bytes through the worker as on the page', async ({ page }) => {
  const fixture = JSON.parse(
    await readFile(new URL('../../../mb-studio-sdk/fixtures/wasm/equivalence.json', import.meta.url), 'utf8'),
  ) as { document: Record<string, unknown>; expectedPackedHex: string };
  await page.goto('/');
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue, document }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      // The /engine entry the app loads, and an adapter on the page of the SDK glue the app loads.
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers);
      const worker = await loadPrinterSdk();
      const label = engine.fromSdkDocument(document);
      const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      // One bit per dot, set for a dark dot, rows padded to whole bytes: the fixture's packed raster.
      const packed = ({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }) => {
        const stride = Math.ceil(width / 8);
        const bytes = new Uint8Array(stride * height);
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++)
            if (rgba[(y * width + x) * 4] < 128) bytes[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
        return hex(bytes);
      };
      const raster = [await worker.render(label), await inline.render(label)];
      return {
        png: [hex(await worker.exportPng(label)), hex(await inline.exportPng(label))],
        pdf: [hex(await worker.exportPdf([label])), hex(await inline.exportPdf([label]))],
        rgba: raster.map((item) => hex(item.rgba)),
        packed: raster.map(packed),
      };
    },
    // The fixture is a v4 document; read as v5, its one filled rectangle is the same document.
    {
      base: `/@fs${root}`,
      ...GLUE,
      document: { ...fixture.document, version: 5 },
    },
  );
  expect(result.png[0].length).toBeGreaterThan(16);
  expect(result.png[0]).toBe(result.png[1]);
  expect(result.pdf[0]).toBe(result.pdf[1]);
  expect(result.rgba[0]).toBe(result.rgba[1]);
  expect(result.packed).toEqual([fixture.expectedPackedHex, fixture.expectedPackedHex]);
});

// Story E2-33: the worker host in every Playwright engine. Firefox and WebKit run this spec in CI's engines job and in
// the pinned image (`npm run test:engines`); docs/engine-worker-browsers.md records what each engine does.

/**
 * Whether the worker's `ready` carries the compiled module in each engine (E2-29: the page compiles it itself where
 * it does not), as Playwright 1.62.1's builds behave. docs/engine-worker-browsers.md records the same table.
 */
const READY_CARRIES_MODULE: Record<string, boolean> = { chromium: true, firefox: true, webkit: true };

type EngineMessage = {
  from: 'page' | 'worker';
  type: unknown;
  id: unknown;
  method: unknown;
  module: boolean;
  code: unknown;
  /** The module function a `mb-perf-worker-call` names (test mode only). */
  name: unknown;
};

/**
 * Keeps a summary of each message between the page and the engine worker in `window.__mbEngineMessages` (an init
 * script, so it works in the release build too): who sent it, its type, call id and method, whether it carried a
 * compiled module, the code of its error and the module function its call log names. A message the page could not
 * deserialize shows as `messageerror`. The worker's messages are kept in the order it posted them.
 */
function recordEngineMessages() {
  const log: EngineMessage[] = ((window as unknown as { __mbEngineMessages: EngineMessage[] }).__mbEngineMessages = []);
  const summary = (from: EngineMessage['from'], data: unknown): EngineMessage => {
    const message = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
    const error = message.error as { code?: unknown } | undefined;
    const module = message.module instanceof WebAssembly.Module;
    const { type, id, method, name } = message;
    return { from, type, id, method, module, code: error?.code, name };
  };
  // No class fields: Playwright's transform of an init script would call helpers the page lacks.
  const engines = new WeakSet<Worker>();
  class RecordedWorker extends Worker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      if (!String(url).includes('engine-worker')) return;
      engines.add(this);
      this.addEventListener('message', (event) => log.push(summary('worker', event.data)));
      this.addEventListener('messageerror', () => log.push(summary('worker', { type: 'messageerror' })));
    }
    postMessage(message: unknown, transfer?: Transferable[] | StructuredSerializeOptions) {
      if (engines.has(this)) log.push(summary('page', message));
      super.postMessage(message, transfer as Transferable[]);
    }
  }
  window.Worker = RecordedWorker;
}
const engineMessages = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mbEngineMessages: EngineMessage[] }).__mbEngineMessages);
/** How the worker started, from the messages recorded: `ready` (with or without the module) or its failure. */
const engineStarts = async (page: Page) =>
  (await engineMessages(page))
    .filter(({ from, type }) => from === 'worker' && ['ready', 'start-failed', 'messageerror'].includes(String(type)))
    .map(({ type, module, code }) => ({ type, module, code }));

/** Turns on the thermal preview in the editor, which the engine worker renders; the button waits for the engine. */
async function renderThermalPreview(page: Page) {
  await page
    .getByRole('group', { name: 'Rendering mode' })
    .getByRole('button', { name: 'Thermal preview' })
    .click({ timeout: 30000 });
  await expect(page.locator('canvas[aria-label="Exact thermal SDK preview"]')).toBeAttached({ timeout: 30000 });
}
/** Opens the release build in the editor, as a returning user would: the release server is an origin of its own. */
const openEditor = (page: Page) => page.addInitScript(() => localStorage.setItem('mb-studio:view', 'editor'));

test('the worker answers ready, with the compiled module where the engine posts one', async ({
  page,
  browserName,
  withholdModule,
}) => {
  await page.addInitScript(recordEngineMessages);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const starts = await engineStarts(page);
  test.info().annotations.push({ type: 'ready', description: JSON.stringify(starts) });
  expect(starts).toEqual([
    { type: 'ready', module: !withholdModule && READY_CARRIES_MODULE[browserName], code: undefined },
  ]);
});

test('a cancelled queued call rejects with engine.cancelled and never runs in the worker', async ({ page }) => {
  await page.addInitScript(recordEngineMessages);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base }) => {
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const sdk = await loadPrinterSdk();
      const log = (window as unknown as { __mbEngineMessages: EngineMessage[] }).__mbEngineMessages;
      const until = async (found: () => EngineMessage | undefined) => {
        for (let tries = 0; tries < 600; tries++) {
          const message = found();
          if (message) return message;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('the engine worker never sent the message awaited');
      };
      window.__mbPerf!.reset();
      // Three PDFs of 100 labels keep the worker busy, so the render posted after them waits in its queue.
      const labels = Array.from({ length: 100 }, () => defaultDocument());
      const busy = Promise.all(Array.from({ length: 3 }, () => sdk.exportPdf(labels)));
      const controller = new AbortController();
      const render = sdk.render(defaultDocument(), undefined, { signal: controller.signal }).then(
        () => 'resolved',
        (error: unknown) => (error instanceof DOMException ? [error.name, error.message] : String(error)),
      );
      const posted = await until(() => log.find(({ from, method }) => from === 'page' && method === 'render'));
      controller.abort();
      // The page rejects at once; the worker drops the call from its queue and answers its own error.
      const rejected = await render;
      const answer = await until(() => log.find(({ from, id }) => from === 'worker' && id === posted.id));
      await busy;
      const worker = [...window.__mbPerf!.worker];
      return { rejected, answer: { type: answer.type, code: answer.code }, worker };
    },
    { base: `/@fs${root}` },
  );
  expect(result.rejected).toEqual(['AbortError', 'The call was cancelled.']);
  expect(result.answer).toEqual({ type: 'error', code: 'engine.cancelled' });
  expect(result.worker.filter((name) => name === 'renderBatchPdf')).toHaveLength(3);
  expect(result.worker).not.toContain('renderPng');
});

test('the worker serves offline after one online start of the release build', async ({
  page,
  context,
  browserName,
}) => {
  test.slow();
  const release = await serveRelease();
  try {
    await page.addInitScript(recordEngineMessages);
    await openEditor(page);
    // One online start: the service worker installs, precaching the engine, and the engine worker starts.
    await page.goto(release.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => engineStarts(page), { timeout: 20000 }).toHaveLength(1);
    // The online start ends once the service worker controls the page and the page has loaded the Studio glue of its
    // inline host, which it imports only after a `ready` that carries the module. Going offline sooner fails a request
    // of the online start: the glue still on its way, from the network while the page is not yet controlled, or
    // aborted by the reload.
    const [{ module: inlineHost }] = await engineStarts(page);
    await expect
      .poll(
        () =>
          page.evaluate(() => ({
            controlled: navigator.serviceWorker.controller !== null,
            glue: performance
              .getEntriesByType('resource')
              .some(({ name }) => /\/assets\/mb_studio_wasm-[^/]*\.js$/.test(name)),
          })),
        { timeout: 20000 },
      )
      .toEqual({ controlled: true, glue: inlineHost });
    // Offline: the server stops. Playwright's WebKit fails any navigation while the context is set offline, even one
    // the service worker answers, so there the stopped server alone stands for the network.
    await release.stop();
    if (browserName !== 'webkit') await context.setOffline(true);
    const failed: string[] = [];
    page.on('requestfailed', (request) => failed.push(request.url()));
    await page.reload();
    // The engine starts from the precache first, so a file missing there fails here, naming the start.
    await expect
      .poll(async () => (await engineStarts(page)).map(({ type }) => type), { timeout: 20000 })
      .toEqual(['ready']);
    await renderThermalPreview(page);
    expect(failed).toEqual([]);
  } finally {
    await context.setOffline(false);
    await release.close();
  }
});

/**
 * The Content-Security-Policy a deployment could set without changing the app: scripts and workers from the app's
 * origin, and WebAssembly compilation. mb-studio sets none today; docs/engine-worker-browsers.md says why each part.
 */
const POLICY = "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'";

test('a PDF import that could not fetch the PDF module fails alone, and the next one loads it in the same worker', async ({
  page,
  context,
}) => {
  // E2-38: the worker fetches the PDF module on the first import, and fetches it again where that failed. WebKit keeps
  // a failed dynamic import() for the worker's life, so the module's glue is part of the worker and only the module
  // is fetched then. The release build, as the service worker serves it in every engine.
  test.slow();
  const release = await serveRelease();
  const requested: string[] = [];
  context.on('request', (request) => {
    if (/mb_studio_pdf_bg/.test(request.url())) requested.push(request.url());
  });
  try {
    await page.addInitScript(recordEngineMessages);
    await openEditor(page);
    await page.goto(release.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => engineStarts(page), { timeout: 20000 }).toHaveLength(1);
    await renderThermalPreview(page);
    expect(requested).toEqual([]);

    await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByRole('tablist', { name: 'Output' }).getByRole('tab', { name: 'La Poste sheets' }).click();
    const laposte = page.getByRole('tabpanel', { name: 'La Poste sheets' });
    const status = laposte.locator('p[aria-live="polite"]');
    const broken = { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') };
    // The server stops: the module cannot be fetched, and the import fails with the fetch's error.
    await release.stop();
    await laposte.locator('input[type=file]').setInputFiles(broken);
    await expect(status).not.toBeEmpty({ timeout: 20000 });
    await expect(status).not.toContainText('PDF is malformed');
    // The server runs again: the same worker fetches the module, and the module reads the file.
    await release.start();
    await laposte.locator('input[type=file]').setInputFiles([]);
    await laposte.locator('input[type=file]').setInputFiles(broken);
    await expect(status).toHaveText('The PDF is malformed or not supported.', { timeout: 20000 });
    expect(await engineStarts(page)).toHaveLength(1);
    expect(requested.length).toBeGreaterThan(0);
  } finally {
    await release.close();
  }
});

test('the engine runs under a strict Content-Security-Policy, which it would break without wasm-unsafe-eval', async ({
  page,
  withholdModule,
}) => {
  test.slow();
  const policies = [POLICY, "script-src 'self'; worker-src 'self'"];
  const [release, strict] = await Promise.all(
    policies.map((policy) => serveRelease({ 'content-security-policy': policy })),
  );
  try {
    await page.addInitScript(recordEngineMessages);
    // The document's violations only: the worker's are not reported here, and its ready or start-failed covers it.
    await page.addInitScript(() => {
      const violations: string[] = ((window as unknown as { __violations: string[] }).__violations = []);
      document.addEventListener('securitypolicyviolation', (event) =>
        violations.push(`${event.effectiveDirective} ${event.blockedURI}`),
      );
    });
    await openEditor(page);
    await page.goto(release.url);
    await renderThermalPreview(page);
    expect(await engineStarts(page)).toEqual([{ type: 'ready', module: !withholdModule, code: undefined }]);
    expect(await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations)).toEqual([]);

    // The control: without 'wasm-unsafe-eval' the worker cannot compile the module, so the policy is in force.
    await page.goto(strict.url);
    await expect
      .poll(async () => (await engineStarts(page)).map(({ type }) => type), { timeout: 20000 })
      .toEqual(['start-failed']);
  } finally {
    await Promise.all([release.close(), strict.close()]);
  }
});

test('a sheet PDF export still reports its time, and a failed one its code, in the status line', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  // The panel replaces the diagnostics status with its own as soon as the PDF is built: keep every status shown.
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { __statuses: string[] }).__statuses = []);
    const footer = document.querySelector('footer')!;
    new MutationObserver(() => seen.push(footer.textContent ?? '')).observe(footer, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await page.locator('.menubar').getByText('Print', { exact: true }).click();
  await page.getByRole('button', { name: 'Label sheet…' }).click();
  const dialog = page.getByRole('tabpanel', { name: 'Label sheet' });
  await dialog.getByRole('combobox', { name: 'Label sheet' }).selectOption({ label: 'Custom grid…' });
  await expect(dialog.getByText(/1 page · 24 labels per full sheet/)).toBeVisible();
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export sheet PDF' }).click();
  await pending;
  await expect(page.locator('footer')).toContainText('Sheet PDF ready: 1 page.');
  const statuses = await page.evaluate(() => (window as unknown as { __statuses: string[] }).__statuses);
  expect(statuses.some((text) => /Sheet PDF built in \d+ ms\./.test(text))).toBe(true);

  // A sheet export the SDK refuses, with its code's fixed message (story E2-36): its diagnostics name the SDK's code. The SDK is the app's own, which reports to
  // the status line: the module as the app loaded it (the dev server may add a query to its URL).
  const error = await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
    const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
    const sdk = await loadPrinterSdk();
    const layout = {
      kind: 'explicit' as const,
      id: 'one-slot',
      paperWidthUm: 210_000,
      paperHeightUm: 297_000,
      slots: [{ xUm: 0, yUm: 0, widthUm: 50_000, heightUm: 30_000 }],
    };
    return sdk.exportSheetPdf([], layout, { firstSlot: 0, dpi: 0 }).then(
      () => 'resolved',
      (reason: unknown) => [reason instanceof Error, reason instanceof Error ? reason.message : String(reason)],
    );
  });
  expect(error).toEqual([true, 'The sheet resolution must be positive.']);
  await expect(page.locator('footer')).toContainText('Sheet export failed (sheet.invalid_dpi).');
});

test("an SDK error reaches the status line with its code's fixed message", async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const broken = { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') };
  // The SDK rejects with the code `pdf.invalid` and its fixed message (story E2-36), where it threw the Rust error's
  // text before: the asset import shows the message...
  await openPanel(page, 'Assets');
  await page.locator('input[type=file][accept*="application/pdf"]').first().setInputFiles(broken);
  await expect(page.getByRole('status').filter({ hasText: 'PDF is malformed' })).toHaveText(
    'The PDF is malformed or not supported.',
  );
  // ...and so does the La Poste panel, which shows `String(error)`: the message alone, not "Error: ...".
  await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('tablist', { name: 'Output' }).getByRole('tab', { name: 'La Poste sheets' }).click();
  const laposte = page.getByRole('tabpanel', { name: 'La Poste sheets' });
  await laposte.locator('input[type=file]').setInputFiles(broken);
  await expect(laposte).toContainText('The PDF is malformed or not supported.');
  await expect(laposte).not.toContainText('Error: The PDF');
  await expect(laposte).not.toContainText('StudioSdkError');
});

test("a fixed message of the adapter reaches the canvas's preview error", async ({ page }) => {
  // The product label's fields are not in the imported CSV, so the preview's materialization fails in the worker with
  // a DocumentMaterializationError, whose fixed message the canvas shows.
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'fixture.mbs.json',
    mimeType: 'application/json',
    buffer: fixture,
  });
  await expect(page.locator('footer')).toContainText('Opened');
  await openPanel(page, 'Records');
  await page
    .locator('#sidebar-panel-data input[type=file][accept*=".csv"]')
    .setInputFiles({ name: 'other.csv', mimeType: 'text/csv', buffer: Buffer.from('other\n1\n') });
  await expect(page.getByRole('alert').filter({ hasText: 'Fit preview unavailable' })).toHaveText(
    'Fit preview unavailable: A template expression could not be evaluated.',
  );
  // It was the worker's call: the page called no materialize function itself.
  const calls = await page.evaluate(() => ({
    materialize: window.__mbPerf?.materialize ?? 0,
    page: window.__mbPerf?.page ?? [],
  }));
  expect(calls.materialize).toBeGreaterThan(0);
  expect(calls.page.filter((name) => !PRINTER_FUNCTIONS.includes(name))).toEqual([]);
});

// Story E2-30: stale previews are cancelled, and a batch runs chunk by chunk with progress. `window.__mbPerf.worker`
// lists the module functions the engine worker called, in the order they started (test mode only).

/**
 * Opens the editor with one selected text element in the thermal preview, rendered once, and clears the counters.
 * With `records`, the label first gets the sample CSV's records, so each preview's preparation materializes the current
 * record in the worker before it renders.
 */
async function thermalPreviewWithSelection(page: Page, { records = false } = {}) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.getByRole('button', { name: 'Text', exact: true }).first().click();
  await expect(page.locator('.element.selected')).toHaveCount(1);
  if (records) {
    await openPanel(page, 'Records');
    const panel = page.locator('#sidebar-panel-data');
    await panel.getByRole('button', { name: 'Load sample CSV' }).click();
    await expect(panel.getByText('3 records · 3 columns')).toBeVisible();
    await expect(page.locator('.element.selected')).toHaveCount(1);
  }
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Thermal preview' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__mbPerf!.worker.filter((name) => name === 'renderPng').length))
    .toBeGreaterThan(0);
  // Let the preview settle: the insert and the mode switch may each have asked for one.
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__mbPerf!.reset());
}

/** Nudges the selection right once per delay, as `count` key presses on the page (not in a form field). */
function nudge(page: Page, count: number, delayMs: number) {
  return page.evaluate(
    async ({ count, delayMs }) => {
      for (let index = 0; index < count; index++) {
        if (index) await new Promise((resolve) => setTimeout(resolve, delayMs));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      }
    },
    { count, delayMs },
  );
}

const workerRenders = (page: Page) =>
  page.evaluate(() => window.__mbPerf!.worker.filter((name) => name === 'renderPng').length);

test('ten edits within the debounce cause at most two worker renders', async ({ page }) => {
  await thermalPreviewWithSelection(page);
  const before = await page.locator('.element.selected').getAttribute('style');
  // Each edit 40 ms after the last, inside the preview's 120 ms debounce.
  await nudge(page, 10, 40);
  await expect.poll(() => workerRenders(page)).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  expect(await workerRenders(page)).toBeLessThanOrEqual(2);
  // The edits landed.
  expect(await page.locator('.element.selected').getAttribute('style')).not.toBe(before);
});

/**
 * Keeps the engine worker busy with 300 batch PDF chunks of 100 labels posted at once, on the SDK the previews use, so
 * that a call posted after them waits in the worker's queue: on a fast runner the worker takes seconds to start them
 * all. `stopBusyWorker` aborts the chunks not yet started, so the test never waits for them.
 */
function keepWorkerBusy(page: Page) {
  return page.evaluate(
    async ({ base }) => {
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const sdk = await loadPrinterSdk();
      const labels = Array.from({ length: 100 }, () => defaultDocument());
      const controller = new AbortController();
      const busy = Promise.allSettled(
        Array.from({ length: 300 }, () => sdk.exportPdf(labels, { signal: controller.signal })),
      );
      (window as unknown as { __busy: { controller: AbortController; busy: Promise<unknown> } }).__busy = {
        controller,
        busy,
      };
    },
    { base: `/@fs${root}` },
  );
}
/**
 * Aborts the batch chunks the worker has not started yet. Their promises on the page settle at once; the worker drops
 * the queued chunks as the cancels arrive, and finishes the one it is running.
 */
const stopBusyWorker = (page: Page) =>
  page.evaluate(async () => {
    const { controller, busy } = (
      window as unknown as { __busy: { controller: AbortController; busy: Promise<unknown> } }
    ).__busy;
    controller.abort();
    await busy;
  });

/**
 * `dropped` where the worker dropped the first call of `method` posted after the batch from its queue while it still
 * had batch chunks to start: it answered that call with `engine.cancelled`, and then started a chunk. The worker posts
 * its answers and its call log in one stream, so their order is the order of what happened there, however fast the
 * machine is; the call waited behind every chunk not yet started, so it never ran. Otherwise, what is missing: `no
 * call after batch`, `not cancelled by worker` or `no chunk after cancel`.
 */
const droppedBehindBatch = async (page: Page, method: string) => {
  const messages = await engineMessages(page);
  const posted = (message: EngineMessage, name: string) =>
    message.from === 'page' && message.type === 'call' && message.method === name;
  const batch = messages.map((message) => posted(message, 'exportPdf')).lastIndexOf(true);
  const first = batch < 0 ? undefined : messages.slice(batch + 1).find((message) => posted(message, method));
  if (!first) return 'no call after batch';
  const dropped = messages.findIndex(
    (message) => message.from === 'worker' && message.id === first.id && message.code === 'engine.cancelled',
  );
  if (dropped < 0) return 'not cancelled by worker';
  const chunkAfter = messages
    .slice(dropped)
    .some(
      (message) =>
        message.from === 'worker' && message.type === 'mb-perf-worker-call' && message.name === 'renderBatchPdf',
    );
  return chunkAfter ? 'dropped' : 'no chunk after cancel';
};

test('a preview superseded while the worker is busy never renders there', async ({ page }) => {
  await page.addInitScript(recordEngineMessages);
  await thermalPreviewWithSelection(page);
  await keepWorkerBusy(page);
  // Two edits, each past the debounce: the first preview's render waits behind the batch, and the second replaces it.
  await nudge(page, 1, 0);
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.render)).toBe(1);
  await nudge(page, 1, 0);
  // The worker dropped the first render from its queue while it still had batch chunks to start...
  await expect.poll(() => droppedBehindBatch(page, 'render')).toBe('dropped');
  // ...and the second is asked for while chunks remain queued.
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.render)).toBe(2);
  await stopBusyWorker(page);
  await expect.poll(() => workerRenders(page)).toBe(1);
  await page.waitForTimeout(500);
  const log = await page.evaluate(() => ({ posted: window.__mbPerf!.render, worker: [...window.__mbPerf!.worker] }));
  // Two renders were asked for, and only the second ran, after the batch.
  expect(log.posted).toBe(2);
  expect(log.worker.filter((name) => name === 'renderPng')).toEqual(['renderPng']);
  expect(log.worker.lastIndexOf('renderBatchPdf')).toBeLessThan(log.worker.indexOf('renderPng'));
});

test("a superseded preview's preparation never materializes its record in the worker", async ({ page }) => {
  await page.addInitScript(recordEngineMessages);
  await thermalPreviewWithSelection(page, { records: true });
  await keepWorkerBusy(page);
  // Two edits, each past the debounce: the first preparation's materialization waits behind the batch, and the
  // second edit cancels that preparation.
  await nudge(page, 1, 0);
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.materialize)).toBe(1);
  await nudge(page, 1, 0);
  // The worker dropped the first materialization from its queue while it still had batch chunks to start...
  await expect.poll(() => droppedBehindBatch(page, 'materializeRecord')).toBe('dropped');
  // ...and the second is asked for while chunks remain queued.
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.materialize)).toBe(2);
  await stopBusyWorker(page);
  await expect.poll(() => workerRenders(page)).toBe(1);
  await page.waitForTimeout(500);
  const log = await page.evaluate(() => ({
    posted: window.__mbPerf!.materialize,
    worker: [...window.__mbPerf!.worker],
  }));
  // Two materializations were asked for, and only the second ran, after the batch, before its render.
  expect(log.posted).toBe(2);
  expect(log.worker.filter((name) => name === 'materializeRecord')).toEqual(['materializeRecord']);
  expect(log.worker.lastIndexOf('renderBatchPdf')).toBeLessThan(log.worker.indexOf('materializeRecord'));
  expect(log.worker.indexOf('materializeRecord')).toBeLessThan(log.worker.indexOf('renderPng'));
});

test('a 300-record batch export reports rising progress, stops within one chunk, and lets a preview in', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue }) => {
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const { exportBatchPdf } = await import(`${base}packages/studio-editor/dist/output/print/batch-pdf.js`);
      const { materializeBatchPages } = await import(
        `${base}packages/studio-editor/dist/output/print/batch-documents.js`
      );
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers);
      const sdk = await loadPrinterSdk();
      const perf = window.__mbPerf!;

      // A label with one field, and 300 records.
      const label = defaultDocument();
      label.template = {
        fields: ['name'],
        records: Array.from({ length: 300 }, (_, index) => ({ name: `Item ${index + 1}` })),
        currentRecord: 0,
      };
      label.elements = [
        {
          id: 'name',
          name: 'Name',
          type: 'text',
          text: '{{name}}',
          fontFamily: 'sans-serif',
          fontSize: 3,
          fontWeight: 400,
          horizontalAlign: 'left',
          verticalAlign: 'top',
          overflow: 'auto-height',
          transform: { x: 2, y: 2, width: 30, height: 5, rotation: 0 },
          zIndex: 0,
          visible: true,
          locked: false,
        },
      ];
      const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      const steps = (log: { done: number; total: number }[]) => log.map(({ done, total }) => `${done}/${total}`);

      // Materialize and export through the worker, reporting progress, and on the page as before.
      perf.reset();
      const materializing: { done: number; total: number }[] = [];
      const pages = await materializeBatchPages(label, sdk, [], undefined, {
        onProgress: (step: { done: number; total: number }) => materializing.push(step),
      });
      const jobs = pages.map(({ document }: { document: unknown }) => ({ document, copies: 1 }));
      const exporting: { done: number; total: number }[] = [];
      // A preview asked for while the first chunk runs in the worker: the page asks as the worker reports the chunk.
      const push = perf.worker.push.bind(perf.worker);
      let preview: Promise<unknown> | undefined;
      perf.worker.push = (...names: string[]) => {
        if (names.includes('renderBatchPdf')) preview ??= sdk.render(jobs[0].document);
        return push(...names);
      };
      const pdf = await exportBatchPdf(sdk, jobs, {
        signal: new AbortController().signal,
        onProgress: (step: { done: number; total: number }) => exporting.push(step),
      });
      await preview;
      perf.worker.push = push;
      const order = perf.worker.filter((name) => name === 'renderBatchPdf' || name === 'renderPng');
      const before = await exportBatchPdf(
        inline,
        (await materializeBatchPages(label, inline, [])).map(({ document }: { document: unknown }) => ({
          document,
          copies: 1,
        })),
      );

      // Aborted as the first chunk's progress arrives: no other chunk starts.
      perf.reset();
      const controller = new AbortController();
      const aborted = await exportBatchPdf(sdk, jobs, {
        signal: controller.signal,
        onProgress: () => controller.abort(),
      }).then(
        () => 'resolved',
        (error: unknown) => (error instanceof DOMException ? error.name : String(error)),
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      return {
        materializing: steps(materializing),
        exporting: steps(exporting),
        order,
        same: hex(pdf) === hex(before),
        bytes: pdf.byteLength,
        aborted,
        chunksAfterAbort: perf.worker.filter((name) => name === 'renderBatchPdf').length,
      };
    },
    { base: `/@fs${root}`, ...GLUE },
  );
  expect(result.materializing).toEqual([
    ...Array.from({ length: 14 }, (_, index) => `${(index + 1) * 20}/300`),
    '300/300',
  ]);
  expect(result.exporting).toEqual(['100/300', '200/300', '300/300']);
  expect(result.order).toEqual(['renderBatchPdf', 'renderPng', 'renderBatchPdf', 'renderBatchPdf']);
  expect(result.bytes).toBeGreaterThan(1000);
  expect(result.same).toBe(true);
  expect(result.aborted).toBe('AbortError');
  expect(result.chunksAfterAbort).toBe(1);
});

test('each resource goes to the worker and its module once: a later call of the product label posts at most 4 KB', async ({
  page,
}) => {
  test.slow();
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  const source = JSON.parse(fixture.toString('utf8')) as { resources: { dataBase64: string }[] };
  expect(source.resources[0].dataBase64.length).toBe(178_304);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue, source }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const output = await import(`${base}packages/studio-editor/dist/output/index.js`);
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers);
      const sdk = await loadPrinterSdk();
      const perf = window.__mbPerf!;
      const label = engine.fromSdkDocument(source);
      const record = (index: number) => ({
        name: `Produit ${index}`,
        price: '12.50',
        price_short: '12',
        ref: `REF-${index}`,
        batch: `L${index}`,
        qr: `https://example.test/p/${index}`,
      });
      const options = { locale: 'fr-FR', currentDate: '2026-12-23' };
      const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      // A materialized record gets a new id each time.
      const same = (document: { id: string }) => JSON.stringify({ ...document, id: '' });
      const calls: Record<string, (sdk: typeof inline) => Promise<string>> = {
        exportPng: async (sdk) => hex(await sdk.exportPng(label)),
        render: async (sdk) => hex((await sdk.render(label)).rgba),
        exportPdf: async (sdk) => hex(await sdk.exportPdf([label])),
        measure: async (sdk) => JSON.stringify(await sdk.measure(label)),
        validate: async (sdk) => JSON.stringify(await sdk.validate(label)),
        materializeRecord: async (sdk) => same(await sdk.materializeRecord(label, record(1), options)),
      };
      perf.reset();
      const sizes: Record<string, { posted: number[]; received: number[] }> = {};
      // Story E2-35: the module functions each call ran in the worker, with the JSON each took into WebAssembly.
      const module: Record<string, { name: string; json: number }[]> = {};
      const identical: Record<string, boolean> = {};
      for (const [name, call] of Object.entries(calls)) {
        const [worker, page] = [await call(sdk), await call(inline)];
        identical[name] = worker === page && worker.length > 16;
        sizes[name] = { posted: [...perf.posted], received: [...perf.received] };
        module[name] = perf.worker.map((call, index) => ({ name: call, json: perf.workerJson[index] }));
        perf.reset();
      }

      // A batch of 1,000 records, materialized one by one as `materializeBatchPages` does, then exported in the
      // groups `exportBatchPdf` makes: here the first hundred labels, since rendering a thousand takes minutes.
      const layout = { ...label, template: { fields: Object.keys(record(0)), records: [], currentRecord: 0 } };
      const pages = [];
      for (let index = 0; index < 1_000; index++)
        pages.push({ document: await sdk.materializeRecord(layout, record(index), options), copies: 1 });
      const restored = pages.every(({ document }) => document.resources[0].data === source.resources[0].dataBase64);
      const materialized = { posted: [...perf.posted], received: [...perf.received] };
      const batchModule = perf.worker.map((call, index) => ({ name: call, json: perf.workerJson[index] }));
      perf.reset();
      const pdf = await output.exportBatchPdf(sdk, pages.slice(0, 100));
      const exported = { posted: [...perf.posted], received: [...perf.received] };
      const inlinePdf = await output.exportBatchPdf(inline, pages.slice(0, 100));
      return {
        sizes,
        module,
        batchModule,
        identical,
        restored,
        materialized,
        exported,
        pdf: hex(pdf) === hex(inlinePdf),
      };
    },
    {
      base: `/@fs${root}`,
      ...GLUE,
      source: source as unknown,
    },
  );
  const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
  // The first call puts the artwork; every later one carries the label's structure only, and gives the same output.
  const [first, ...later] = Object.entries(result.sizes);
  expect(first[1].posted).toHaveLength(1);
  expect(first[1].posted[0]).toBeGreaterThan(178_304);
  for (const [name, { posted, received }] of later) {
    expect(posted, name).toHaveLength(1);
    expect(posted[0], name).toBeLessThanOrEqual(4_096);
    if (name === 'materializeRecord') expect(received[0], name).toBeLessThanOrEqual(4_096);
  }
  expect(result.identical).toEqual(Object.fromEntries(Object.keys(result.sizes).map((name) => [name, true])));
  // Story E2-35: the first call puts the artwork into the module, which hashes it then and only then; every call's
  // document enters WebAssembly in at most 4 KB of JSON (181,742 characters with the artwork), as the module reads the
  // artwork from its store.
  const puts = Object.values(result.module).map((calls) => calls.filter(({ name }) => name === 'putResource').length);
  expect(puts).toEqual([1, ...later.map(() => 0)]);
  for (const [name, calls] of Object.entries(result.module)) {
    const json = calls.filter((call) => call.name !== 'putResource').map((call) => call.json);
    expect(json.length, name).toBeGreaterThan(0);
    expect(Math.max(...json), name).toBeLessThanOrEqual(4_096);
  }
  const batch = result.batchModule.filter(({ name }) => name === 'materializeRecord');
  expect(batch).toHaveLength(1_000);
  expect(result.batchModule.some(({ name }) => name === 'putResource')).toBe(false);
  expect(Math.max(...batch.map(({ json }) => json))).toBeLessThanOrEqual(4_096);
  // The batch: each record in and out in at most 4 KB, and its artwork back on the page.
  expect(result.restored).toBe(true);
  expect(result.materialized.posted).toHaveLength(1_000);
  expect(Math.max(...result.materialized.posted, ...result.materialized.received)).toBeLessThanOrEqual(4_096);
  expect(result.pdf).toBe(true);
  // At this rate the whole batch, exported, posts at most 15 MB of documents (the PDF that comes back is output).
  const exportedPerLabel = sum(result.exported.posted) / 100;
  const total = sum(result.materialized.posted) + sum(result.materialized.received) + exportedPerLabel * 1_000;
  expect(total).toBeLessThanOrEqual(15_000_000);
});

// Story E2-32: a worker that stops fails the calls pending there once, and the next call runs in a new worker, started
// as the first was. `window.__mbPerf.crashOn` kills the worker as it starts calling the module function it names, and
// `window.__mbPerf.workers` counts the workers started (test mode only).

test("a worker killed during a preview's preparation fails it once, and the next preview renders and clears it", async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.getByRole('button', { name: 'Text', exact: true }).first().click();
  await expect(page.locator('.element.selected')).toHaveCount(1);
  // With records, each preview's preparation materializes the current record in the worker.
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await panel.getByRole('button', { name: 'Load sample CSV' }).click();
  await expect(panel.getByText('3 records · 3 columns')).toBeVisible();
  await expect(page.locator('.element.selected')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.worker.includes('materializeRecord'))).toBe(true);
  await page.waitForTimeout(500);
  const alert = page.getByRole('alert').filter({ hasText: 'Fit preview unavailable' });
  await expect(alert).toHaveCount(0);
  // Every change of the preview error the canvas shows, from here on.
  await page.evaluate(() => {
    const shown: string[] = ((window as unknown as { __shown: string[] }).__shown = []);
    const read = () => document.querySelector('.preview-error')?.textContent?.trim() ?? '';
    new MutationObserver(() => {
      const text = read();
      if (text !== (shown.at(-1) ?? '')) shown.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    window.__mbPerf!.reset();
    window.__mbPerf!.crashOn = 'materializeRecord';
  });

  await nudge(page, 1, 0);
  await expect(alert).toHaveText('Fit preview unavailable: The label engine stopped. Try again.');
  await page.waitForTimeout(500);
  await nudge(page, 1, 0);
  await expect(alert).toHaveCount(0);
  await page.waitForTimeout(500);
  const result = await page.evaluate(() => ({
    shown: (window as unknown as { __shown: string[] }).__shown,
    workers: window.__mbPerf!.workers,
    materialized: window.__mbPerf!.worker.filter((name) => name === 'materializeRecord').length,
    crashOn: window.__mbPerf!.crashOn,
  }));
  // The error showed once, and went with the next preview, which a new worker prepared.
  expect(result.shown).toEqual(['Fit preview unavailable: The label engine stopped. Try again.', '']);
  expect(result.crashOn).toBeUndefined();
  expect(result.workers).toBe(1);
  expect(result.materialized).toBeGreaterThanOrEqual(2);
});

test("a trap in the thermal preview's render stops the worker, and the next render runs in a new one", async ({
  page,
}) => {
  await thermalPreviewWithSelection(page);
  const unavailable = page.getByText('SDK preview unavailable');
  await expect(unavailable).toHaveCount(0);
  // The module throws what a trap throws as the next render starts in the worker.
  await page.evaluate(() => window.__mbPerf!.trapNext('renderPng'));
  await nudge(page, 1, 0);
  await expect(unavailable).toHaveAttribute('title', 'The label engine stopped. Try again.');
  await page.waitForTimeout(300);
  await nudge(page, 1, 0);
  await expect(unavailable).toHaveCount(0);
  await expect(page.locator('.media canvas')).toBeAttached();
  const log = await page.evaluate(() => ({ workers: window.__mbPerf!.workers, worker: [...window.__mbPerf!.worker] }));
  // The render that trapped, then the next, in a new worker.
  expect(log.workers).toBe(1);
  expect(log.worker.filter((name) => name === 'renderPng')).toEqual(['renderPng', 'renderPng']);
});
