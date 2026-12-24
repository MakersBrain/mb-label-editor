// SPDX-License-Identifier: AGPL-3.0-or-later
// Proves the layer rules in eslint.config.js ("Layer rules used by these stories" in docs/stories/e0-layers.md).
// Each case lints a snippet as if it lived at a fake path, so deleting or weakening a block fails a test here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { test } from 'node:test';
import { ESLint } from 'eslint';
import ts from 'typescript-eslint';

const root = fileURLToPath(new URL('..', import.meta.url));
// The snippets are not part of a TypeScript project, so lint them without type information.
const eslint = new ESLint({ cwd: root, overrideConfig: ts.configs.disableTypeChecked });
const SRC = 'packages/studio-editor/src';
const LAYER_RULES = new Set([
  'no-restricted-imports',
  'no-restricted-syntax',
  'no-restricted-globals',
  'no-restricted-properties',
]);

// The table from the story, written out again so that the test does not trust the config it checks.
const MAY_IMPORT = {
  model: [],
  core: ['model'],
  engine: ['model', 'core'],
  persistence: ['model', 'core'],
  formats: ['model', 'core', 'engine', 'persistence'],
  sources: ['model', 'core', 'engine', 'persistence', 'formats'],
  output: ['model', 'core', 'engine', 'persistence', 'formats'],
  data: ['model', 'core', 'engine', 'persistence', 'formats'],
};
const LOWER = Object.keys(MAY_IMPORT);
const LAYERS = [...LOWER, 'ui'];
const TOP_MODULES = ['index', 'preferences', 'services'];
// 0 is a file directly in the layer folder; 5 is past the exactly matched depths in eslint.config.js.
const DEPTHS = [0, 1, 2, 3, 4, 5];
const BROWSER_GLOBALS = ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB', 'location'];
const WINDOW_ALIASES = ['self', 'top', 'parent', 'frames', 'opener'];

const fileAt = (layer, depth, name = 'probe.ts') =>
  `${SRC}/${layer}/${['a', 'b', 'c', 'd', 'e'].slice(0, depth).join('/')}${depth ? '/' : ''}${name}`;
const toSrc = (depth) => '../'.repeat(depth + 1);
// Every file the generated layer blocks cover, at each depth.
const LAYER_FILES = LOWER.flatMap((layer) => DEPTHS.map((depth) => [layer, depth, fileAt(layer, depth)]));
const valueImport = (specifier) => `import { value } from '${specifier}';\nexport const copy = value;\n`;

async function lint(file, code) {
  const [result] = await eslint.lintText(code, { filePath: join(root, file) });
  return result.messages;
}
const show = (messages) => messages.map((m) => `  ${m.ruleId ?? 'fatal'}: ${m.message}`).join('\n') || '  (none)';

async function assertBlocked(file, code, rule = 'no-restricted-imports') {
  const messages = await lint(file, code);
  assert.ok(
    messages.some((m) => m.ruleId === rule && m.severity === 2),
    `${file} should fail ${rule} for:\n${code}\ngot:\n${show(messages)}`,
  );
  return messages;
}
async function assertAllowed(file, code) {
  const messages = await lint(file, code);
  const problems = messages.filter((m) => m.severity === 2 || !m.ruleId || LAYER_RULES.has(m.ruleId));
  assert.deepEqual(problems, [], `${file} should pass for:\n${code}\ngot:\n${show(problems)}`);
}

test('each layer folder imports only the layers below it, at every folder depth', async () => {
  for (const layer of LOWER)
    for (const depth of DEPTHS) {
      const file = fileAt(layer, depth);
      for (const target of LAYERS) {
        const code = valueImport(`${toSrc(depth)}${target}/module.js`);
        if (target === layer || MAY_IMPORT[layer].includes(target)) await assertAllowed(file, code);
        else await assertBlocked(file, code);
      }
      await assertBlocked(file, valueImport(`./${toSrc(depth)}ui/module.js`));
      await assertBlocked(file, valueImport(`${toSrc(depth)}ui?raw`));
      for (const name of TOP_MODULES)
        for (const suffix of ['.js', '.ts', '', '.ts?url'])
          await assertBlocked(file, valueImport(`${toSrc(depth)}${name}${suffix}`));
      // A directory import of src/ is src/index.ts, the whole UI.
      const up = '../'.repeat(depth);
      for (const bare of [`${up}..`, `${up}../`, `${up}../.`, `./${up}..`])
        await assertBlocked(file, valueImport(bare));
      // The layer's own index stays allowed. Past the exactly matched depths it looks like src/index.ts
      // (a known gap noted in eslint.config.js), so it is checked only up to depth 4.
      if (depth <= 4)
        for (const own of depth === 0 ? ['.', './', './index.js'] : [`${'../'.repeat(depth - 1)}..`, `${up}index.js`])
          await assertAllowed(file, valueImport(own));
    }
});

test('a subfolder or a layer index never counts as a layer or a top-level module', async () => {
  await assertAllowed(fileAt('core', 0), valueImport('./index.js'));
  await assertAllowed(fileAt('core', 1), valueImport('../index.js'));
  await assertAllowed(fileAt('core', 1), valueImport('../text/module.js'));
  await assertAllowed(fileAt('output', 1), valueImport('../sheets/module.js'));
  await assertAllowed(fileAt('engine', 0), valueImport('../core/text/module.js'));
  await assertAllowed(fileAt('core', 0), 'export type OpenType = typeof import("opentype.js");\n');
});

test('every import form is checked: type, re-export, side effect, dynamic, import type and new URL', async () => {
  const forms = [
    ['no-restricted-imports', (s) => `import type { Value } from '${s}';\nexport type Copy = Value;\n`],
    ['no-restricted-imports', (s) => `import { type Value } from '${s}';\nexport type Copy = Value;\n`],
    ['no-restricted-imports', (s) => `export { value } from '${s}';\n`],
    ['no-restricted-imports', (s) => `export type { Value } from '${s}';\n`],
    ['no-restricted-imports', (s) => `export * from '${s}';\n`],
    ['no-restricted-imports', (s) => `export * as all from '${s}';\n`],
    ['no-restricted-imports', (s) => `import * as all from '${s}';\nexport { all };\n`],
    ['no-restricted-imports', (s) => `import '${s}';\n`],
    ['no-restricted-syntax', (s) => `export const load = () => import('${s}');\n`],
    ['no-restricted-syntax', (s) => `export const load = (name: string) => import(\`${s}\${name}\`);\n`],
    ['no-restricted-syntax', (s) => `export type Copy = import('${s}').Value;\n`],
    ['no-restricted-syntax', (s) => `export const url = new URL('${s}', import.meta.url);\n`],
    ['no-restricted-syntax', (s) => `export const url = new URL(\`${s}\`, import.meta.url);\n`],
  ];
  const sources = [
    ...LAYER_FILES.map(([, depth, file]) => [file, `${toSrc(depth)}ui/`]),
    [`${SRC}/preferences.ts`, './ui/'],
  ];
  for (const [file, target] of sources)
    for (const [rule, form] of forms) await assertBlocked(file, form(`${target}module.js`), rule);
});

test('.js, .mjs, .mts and Svelte script blocks are checked too', async () => {
  for (const name of ['probe.js', 'probe.mjs', 'probe.mts', 'probe.svelte.ts'])
    await assertBlocked(fileAt('core', 0, name), valueImport('../engine/module.js'));
  const component = `<script lang="ts">\n  import { value } from '../engine/module.js';\n</script>\n\n<p>{value}</p>\n`;
  await assertBlocked(fileAt('core', 0, 'Probe.svelte'), component);
  const moduleScript = `<script lang="ts" module>\n  export type { Value } from '../engine/module.js';\n</script>\n`;
  await assertBlocked(fileAt('core', 0, 'Probe.svelte'), moduleScript);
});

test('only ui and index.ts import Svelte, a component or a runes module', async () => {
  const sources = [...LOWER.flatMap((layer) => DEPTHS.map((depth) => fileAt(layer, depth))), `${SRC}/preferences.ts`];
  const specifiers = ['svelte', 'svelte/store', '../ui/components/Probe.svelte', './probe.svelte.js', './probe.svelte'];
  specifiers.push('./Probe.svelte?raw', './probe.svelte.ts?url');
  for (const file of sources) for (const specifier of specifiers) await assertBlocked(file, valueImport(specifier));
  for (const file of [fileAt('ui', 0), fileAt('ui', 1), `${SRC}/index.ts`])
    for (const specifier of specifiers) await assertAllowed(file, valueImport(specifier));
});

test('components and runes modules live only in ui', async () => {
  for (const layer of LOWER)
    for (const depth of DEPTHS) {
      await assertBlocked(fileAt(layer, depth, 'Probe.svelte'), '<p>probe</p>\n', 'no-restricted-syntax');
      const messages = await assertBlocked(
        fileAt(layer, depth, 'probe.svelte.ts'),
        valueImport(`${toSrc(depth)}ui/module.js`),
        'no-restricted-syntax',
      );
      assert.ok(
        messages.some((m) => m.ruleId === 'no-restricted-imports'),
        `${layer} runes module at depth ${depth} lost the layer rule`,
      );
    }
  await assertAllowed(fileAt('ui', 1, 'probe.svelte.ts'), 'export const value = 1;\n');
  await assertAllowed(fileAt('ui', 1, 'Probe.svelte'), '<p>probe</p>\n');
});

test('ui and index.ts import every layer, and preferences.ts every layer except ui', async () => {
  for (const target of LAYERS) await assertAllowed(fileAt('ui', 1), valueImport(`../../${target}/module.js`));
  for (const name of TOP_MODULES) await assertAllowed(fileAt('ui', 0), valueImport(`../${name}.js`));
  for (const target of LAYERS) await assertAllowed(`${SRC}/index.ts`, valueImport(`./${target}/module.js`));
  for (const file of [`${SRC}/preferences.ts`, `${SRC}/services.ts`]) {
    for (const target of LOWER) await assertAllowed(file, valueImport(`./${target}/module.js`));
    await assertAllowed(file, valueImport('./preferences.js'));
    await assertBlocked(file, valueImport('./ui/module.js'));
    await assertBlocked(file, valueImport('./index.js'));
  }
});

test('src imports itself by relative path, never through the package name or the baseUrl', async () => {
  const files = [...LAYER_FILES.map(([, , file]) => file), fileAt('ui', 1), `${SRC}/index.ts`, `${SRC}/preferences.ts`];
  for (const file of files) {
    await assertBlocked(file, valueImport('@makersbrain/studio-editor'));
    await assertBlocked(file, valueImport('@makersbrain/studio-editor/style.css'));
    await assertBlocked(
      file,
      `import type { Value } from 'packages/studio-editor/src/engine/sdk-types.js';\nexport type Copy = Value;\n`,
    );
  }
});

/** The SDK packages whose modules the host passes in: the printer SDK (E0-16) and the Studio SDK (E2-18). */
const SDK_PACKAGES = ['@makersbrain/printer-sdk', '@makersbrain/studio-sdk'];

test('no file in src imports either SDK, whose modules the host passes in', async () => {
  const files = [
    ...LAYER_FILES.map(([, , file]) => file),
    fileAt('ui', 1),
    fileAt('ui', 0, 'Probe.svelte'),
    `${SRC}/index.ts`,
    `${SRC}/preferences.ts`,
    `${SRC}/services.ts`,
    `${SRC}/probe.ts`,
  ];
  for (const file of files) {
    const component = file.endsWith('.svelte');
    for (const sdk of SDK_PACKAGES) {
      for (const specifier of [sdk, `${sdk}/web`]) {
        const code = valueImport(specifier);
        await assertBlocked(file, component ? `<script lang="ts">\n  ${code}</script>\n\n<p>{copy}</p>\n` : code);
      }
      if (component) continue;
      await assertBlocked(file, `import type * as web from '${sdk}/web';\nexport type Web = typeof web;\n`);
      await assertBlocked(file, `export const load = () => import('${sdk}/web');\n`, 'no-restricted-syntax');
    }
  }
  // The PWA loads the SDKs and passes them in.
  for (const sdk of SDK_PACKAGES) await assertAllowed('apps/pwa/src/app/probe.ts', valueImport(`${sdk}/web`));
});

test('only the data worker entries import a data file reader, an optional peer dependency', async () => {
  const readers = ['@duckdb/duckdb-wasm', 'fflate', 'hyparquet', 'hyparquet-compressors', 'sql.js', 'ssf'];
  const specifiers = [...readers, '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url', 'sql.js/dist/sql-wasm-browser.js'];
  const workers = ['probe.ts', 'probe.js', 'probe.mjs', 'probe.mts'].map((name) => `${SRC}/data/workers/${name}`);
  const others = [
    ...LAYER_FILES.map(([, , file]) => file),
    `${SRC}/data/index.ts`,
    `${SRC}/data/workers/a/probe.ts`,
    fileAt('ui', 1),
    `${SRC}/index.ts`,
    `${SRC}/preferences.ts`,
    `${SRC}/services.ts`,
    `${SRC}/probe.ts`,
  ];
  for (const file of others) {
    for (const specifier of specifiers) await assertBlocked(file, valueImport(specifier));
    await assertBlocked(file, `export const load = () => import('sql.js');\n`, 'no-restricted-syntax');
  }
  for (const file of workers) for (const specifier of specifiers) await assertAllowed(file, valueImport(specifier));
  // The worker entries keep the data layer's rules.
  for (const target of ['ui', 'sources', 'output'])
    await assertBlocked(workers[0], valueImport(`../../${target}/x.js`));
  await assertBlocked(workers[0], valueImport('svelte'));
  await assertBlocked(workers[0], valueImport('@makersbrain/studio-editor/data'));
  for (const target of ['../table.js', '../../core/x.js', '../../formats/x.js'])
    await assertAllowed(workers[0], valueImport(target));
  await assertBlocked(`${SRC}/data/workers/probe.svelte.ts`, valueImport('sql.js'));
  // The PWA passes the readers' WebAssembly URLs in.
  await assertAllowed('apps/pwa/src/data/probe.ts', valueImport('sql.js/dist/sql-wasm-browser.wasm?url'));
});

test('a code file outside the layer folders gets the strictest rules', async () => {
  for (const file of [`${SRC}/probe.ts`, `${SRC}/probe.d.ts`, `${SRC}/workers/probe.ts`, `${SRC}/workers/a/probe.js`]) {
    for (const target of LAYERS) await assertBlocked(file, valueImport(`../${target}/module.js`));
    await assertBlocked(file, valueImport('svelte'));
    await assertBlocked(file, `export const read = () => window;\n`, 'no-restricted-globals');
  }
  await assertBlocked(`${SRC}/probe.ts`, valueImport('./ui/module.js'));
  await assertBlocked(`${SRC}/probe.ts`, valueImport('.'));
  await assertBlocked(`${SRC}/probe.ts`, valueImport('./index.js'));
  await assertBlocked(`${SRC}/workers/probe.ts`, valueImport('..'));
  await assertBlocked(`${SRC}/workers/probe.ts`, valueImport('../preferences.js'));
  for (const name of ['Probe.svelte', 'probe.svelte.ts', 'workers/Probe.svelte'])
    await assertBlocked(
      `${SRC}/${name}`,
      name.endsWith('.ts') ? 'export const value = 1;\n' : '<p>probe</p>\n',
      'no-restricted-syntax',
    );
});

test('model and core use no browser globals', async () => {
  for (const layer of ['model', 'core'])
    for (const depth of DEPTHS) {
      const file = fileAt(layer, depth);
      for (const name of [...BROWSER_GLOBALS, ...WINDOW_ALIASES])
        await assertBlocked(file, `export const read = () => ${name};\n`, 'no-restricted-globals');
      for (const name of [...BROWSER_GLOBALS, 'self'])
        await assertBlocked(file, `export const read = () => globalThis.${name};\n`, 'no-restricted-properties');
      await assertAllowed(file, 'export const id = () => globalThis.crypto.randomUUID();\n');
      await assertAllowed(file, 'export const read = (document: { title: string }) => document.title;\n');
    }
  await assertAllowed(fileAt('engine', 0), 'export const read = () => window.devicePixelRatio;\n');
});

test('apps/pwa imports the package through its exports only', async () => {
  const file = 'apps/pwa/src/probe.ts';
  const exportsMap = JSON.parse(readFileSync(join(root, 'packages/studio-editor/package.json'), 'utf8')).exports;
  for (const key of Object.keys(exportsMap)) {
    const specifier = `@makersbrain/studio-editor${key.slice(1)}`;
    await assertAllowed(file, key === '.' ? valueImport(specifier) : `import '${specifier}';\n`);
  }
  await assertAllowed(file, valueImport('@makersbrain/studio-editor/style.css?inline'));
  // Test fixtures read the package's shipped assets.
  await assertAllowed(
    file,
    'export const font = (name: string) => new URL(`../../../../packages/studio-editor/assets/fonts/${name}`, import.meta.url);\n',
  );
  for (const specifier of [
    '@makersbrain/studio-editor/dist/index.js',
    '@makersbrain/studio-editor/src/model/model.js',
    '@makersbrain/studio-editor/package.json',
    '@makersbrain/studio-editor/style.css.map',
    '../../packages/studio-editor/src/model/model.js',
    '../../packages/studio-editor/dist/index.js',
    '../../node_modules/@makersbrain/studio-editor/dist/index.js',
    '../../../node_modules/@makersbrain/studio-editor/src/model/model.js',
  ])
    await assertBlocked(file, valueImport(specifier));
  await assertBlocked(file, `import type { Value } from '../../packages/studio-editor/src/model/model.js';\n`);
  await assertBlocked(
    file,
    `export const load = () => import('@makersbrain/studio-editor/dist/index.js');\n`,
    'no-restricted-syntax',
  );
  await assertBlocked(
    'apps/pwa/src/app/Probe.svelte',
    `<script lang="ts">\n  import { value } from '../../../../packages/studio-editor/src/model/model.js';\n</script>\n\n<p>{value}</p>\n`,
  );
});
