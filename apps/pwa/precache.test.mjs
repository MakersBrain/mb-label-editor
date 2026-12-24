// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import { precacheFiles } from './precache.ts';

const root = '/work/mb-studio/apps/pwa';
const engineDir = '/work/mb-printer-sdk/crates/mb-printer-wasm/pkg/web';
const studioDir = '/work/mb-studio-sdk/crates/mb-studio-wasm/pkg/web';
/** The engine is both SDKs' web builds (story E2-18). */
const engineDirs = [studioDir, engineDir];

const chunk = (fileName, modules, extra = {}) => ({
  type: 'chunk',
  fileName,
  isEntry: false,
  imports: [],
  modules: Object.fromEntries(modules.map((id) => [id, {}])),
  viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
  ...extra,
});
const asset = (fileName, originalFileNames, source = '') => ({ type: 'asset', fileName, originalFileNames, source });
const bundleOf = (...outputs) => Object.fromEntries(outputs.map((output) => [output.fileName, output]));

/**
 * A build shaped like today's: the printer glue sits in the entry chunk, the Studio glue in the engine worker's, and
 * the readers load on first use.
 */
const build = (...extra) =>
  bundleOf(
    chunk('assets/index-a.js', [`${root}/src/main.ts`, `${engineDir}/mb_printer_wasm.js`], {
      isEntry: true,
      imports: ['assets/shared-b.js'],
      viteMetadata: { importedCss: new Set(['assets/index-c.css']), importedAssets: new Set() },
    }),
    chunk('assets/shared-b.js', [`${root}/src/shared.ts`]),
    chunk('assets/parquet-d.js', [`${root}/src/parquet.ts`], { isDynamicEntry: true }),
    asset(
      'assets/index-c.css',
      [],
      '@font-face{src:url(./plex-latin-e.woff2) format("woff2")}.x{background:url("data:image/png;base64,AA")}',
    ),
    asset('assets/plex-latin-e.woff2', ['../../node_modules/@makersbrain/ui/fonts/plex-latin.woff2']),
    asset('assets/merriweather-f.ttf', ['../../packages/studio-editor/assets/merriweather.ttf']),
    asset('assets/mb_printer_wasm_bg-g.wasm', [
      '../../../mb-printer-sdk/crates/mb-printer-wasm/pkg/web/mb_printer_wasm_bg.wasm',
    ]),
    asset('assets/mb_studio_wasm_bg-s.wasm', [
      '../../../mb-studio-sdk/crates/mb-studio-wasm/pkg/web/mb_studio_wasm_bg.wasm',
    ]),
    asset('assets/duckdb-eh-h.wasm', ['../../node_modules/@duckdb/duckdb-wasm/dist/duckdb-eh.wasm']),
    ...extra,
  );

test('lists the entry, its imports, CSS and fonts, and both engine modules, but no reader or label font', () => {
  assert.deepEqual(precacheFiles(build(), { root, base: './', engineDirs }), [
    'assets/index-a.js',
    'assets/index-c.css',
    'assets/mb_printer_wasm_bg-g.wasm',
    'assets/mb_studio_wasm_bg-s.wasm',
    'assets/plex-latin-e.woff2',
    'assets/shared-b.js',
  ]);
  // Each SDK's directory counts on its own.
  const printerOnly = precacheFiles(build(), { root, base: './', engineDirs: [engineDir] });
  assert.ok(printerOnly.includes('assets/mb_printer_wasm_bg-g.wasm'));
  assert.ok(!printerOnly.includes('assets/mb_studio_wasm_bg-s.wasm'));
});

test('lists a chunk that holds engine code outside the entry, with its imports', () => {
  const files = precacheFiles(
    build(
      chunk('assets/engine-worker-i.js', [`${studioDir}/mb_studio_wasm.js`, `${root}/src/app/engine-worker.ts`], {
        imports: ['assets/protocol-j.js'],
      }),
      chunk('assets/protocol-j.js', [`${root}/src/protocol.ts`]),
    ),
    { root, base: './', engineDirs },
  );
  assert.ok(files.includes('assets/engine-worker-i.js'));
  assert.ok(files.includes('assets/protocol-j.js'));
});

test('leaves out an engine file fetched on first use, by its file name, even one built from an engine directory', () => {
  const pdf = (file) => /(?:^|\/)(?:pdf-import|mb_pdf_import_bg)-[\w-]+\.(?:js|wasm)$/.test(file);
  const bundle = build(
    chunk('assets/pdf-import-k.js', [`${engineDir}/mb_pdf_import.js`], { isDynamicEntry: true }),
    asset('assets/mb_pdf_import_bg-l.wasm', [
      '../../../mb-printer-sdk/crates/mb-printer-wasm/pkg/web/mb_pdf_import_bg.wasm',
    ]),
  );
  const all = precacheFiles(bundle, { root, base: './', engineDirs });
  assert.ok(all.includes('assets/pdf-import-k.js') && all.includes('assets/mb_pdf_import_bg-l.wasm'));
  const files = precacheFiles(bundle, { root, base: './', engineDirs, leaveOutFile: pdf });
  assert.ok(!files.includes('assets/pdf-import-k.js'));
  assert.ok(!files.includes('assets/mb_pdf_import_bg-l.wasm'));
  assert.ok(files.includes('assets/mb_printer_wasm_bg-g.wasm'));
});

test('a sibling directory whose name starts like the engine directory is not the engine', () => {
  const files = precacheFiles(
    build(asset('assets/other-m.wasm', ['../../../mb-printer-sdk/crates/mb-printer-wasm/pkg/web-extra/other.wasm'])),
    { root, base: './', engineDirs },
  );
  assert.ok(!files.includes('assets/other-m.wasm'));
});

test('resolves stylesheet URLs against an absolute base, skips data: URLs and reports the rest', () => {
  const css = (source) =>
    build(asset('assets/index-c.css', [], source), asset('assets/bitter-n.woff2', ['../../fonts/bitter.woff2']));
  const warnings = [];
  const options = { root, base: '/mb-studio/', engineDirs, warn: (message) => warnings.push(message) };
  const files = precacheFiles(
    css(
      '@font-face{src:url(/mb-studio/assets/plex-latin-e.woff2)}@font-face{src:url( "./bitter-n.woff2?v=1#x" )}' +
        '.a{background:url(data:image/svg+xml;utf8,<svg/>)}.b{background:url(https://example.com/a.png)}' +
        '.c{background:url(/elsewhere/missing.png)}',
    ),
    options,
  );
  assert.ok(files.includes('assets/plex-latin-e.woff2'));
  assert.ok(files.includes('assets/bitter-n.woff2'));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /\/elsewhere\/missing\.png/);
});

test('lists the engine worker, which Vite emits as an asset naming no source, when a listed chunk loads it', () => {
  // The main bundle holds a module worker as an asset with empty `names` and `originalFileNames` (E2-28).
  const loader = (code) =>
    chunk('assets/index-a.js', [`${root}/src/main.ts`, `${engineDir}/mb_printer_wasm.js`], {
      isEntry: true,
      code,
      viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
    });
  const workerAsset = asset('assets/engine-worker-Ab_9-z.js', []);
  const workers = [`${root}/src/app/engine-worker.ts`];
  const loads = 'new Worker(new URL("/assets/engine-worker-Ab_9-z.js", import.meta.url), { type: "module" })';
  const options = { root, base: './', engineDirs, workers };

  assert.ok(precacheFiles(build(loader(loads), workerAsset), options).includes('assets/engine-worker-Ab_9-z.js'));
  // Without the option, or when no listed chunk names the file, it is not listed.
  assert.ok(
    !precacheFiles(build(loader(loads), workerAsset), { root, base: './', engineDirs }).includes(
      'assets/engine-worker-Ab_9-z.js',
    ),
  );
  assert.ok(!precacheFiles(build(loader(''), workerAsset), options).includes('assets/engine-worker-Ab_9-z.js'));
  // Another worker, or a file only starting like the worker's name, is not the engine worker.
  const others = build(
    loader('"/assets/text-worker-q.js" "/assets/engine-worker-extra-r.css" "/assets/engine-workers-s.js"'),
    asset('assets/text-worker-q.js', []),
    asset('assets/engine-worker-extra-r.css', []),
    asset('assets/engine-workers-s.js', []),
  );
  const listed = precacheFiles(others, options);
  assert.ok(!listed.some((file) => /worker/.test(file)), JSON.stringify(listed));
});

test("lists the assets of the engine worker's own build that its file names, such as the Studio module", () => {
  // The worker's build emits the Studio module, which only the worker loads, as an asset naming no source (E2-18).
  const loader = chunk('assets/index-a.js', [`${root}/src/main.ts`, `${engineDir}/mb_printer_wasm.js`], {
    isEntry: true,
    code: 'new Worker(new URL("/assets/engine-worker-w.js", import.meta.url), { type: "module" })',
    viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
  });
  const files = precacheFiles(
    bundleOf(
      loader,
      asset('assets/engine-worker-w.js', [], 'new URL("/assets/mb_studio_wasm_bg-t.wasm", import.meta.url)'),
      asset('assets/mb_studio_wasm_bg-t.wasm', []),
      asset('assets/text-worker-u.js', []),
    ),
    { root, base: './', engineDirs, workers: [`${root}/src/app/engine-worker.ts`] },
  );
  assert.deepEqual(files, ['assets/engine-worker-w.js', 'assets/index-a.js', 'assets/mb_studio_wasm_bg-t.wasm']);
});

test("leaves out the PDF module that the engine worker's file names, by file name (E2-38)", () => {
  // The worker holds the PDF module's glue and fetches its module on the first PDF import: the module is an asset of
  // the worker's build, naming no source, which the worker's file names, as it names the Studio module.
  const loader = chunk('assets/index-a.js', [`${root}/src/main.ts`, `${engineDir}/mb_printer_wasm.js`], {
    isEntry: true,
    code: 'new Worker(new URL("/assets/engine-worker-w.js", import.meta.url), { type: "module" })',
    viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
  });
  const bundle = bundleOf(
    loader,
    asset(
      'assets/engine-worker-w.js',
      [],
      'new URL("/assets/mb_studio_wasm_bg-t.wasm", import.meta.url); new URL("/assets/mb_studio_pdf_bg-p.wasm", ' +
        'import.meta.url)',
    ),
    asset('assets/mb_studio_wasm_bg-t.wasm', []),
    asset('assets/mb_studio_pdf_bg-p.wasm', []),
  );
  const options = { root, base: './', engineDirs, workers: [`${root}/src/app/engine-worker.ts`] };
  assert.ok(precacheFiles(bundle, options).includes('assets/mb_studio_pdf_bg-p.wasm'));
  const leaveOutFile = (file) => /(?:^|\/)mb_studio_pdf_bg-[\w-]+\.wasm$/.test(file);
  assert.deepEqual(precacheFiles(bundle, { ...options, leaveOutFile }), [
    'assets/engine-worker-w.js',
    'assets/index-a.js',
    'assets/mb_studio_wasm_bg-t.wasm',
  ]);
});
