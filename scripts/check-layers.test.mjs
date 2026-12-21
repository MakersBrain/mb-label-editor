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

const fileAt = (layer, depth, name = 'probe.ts') =>
  `${SRC}/${layer}/${['a', 'b', 'c', 'd', 'e'].slice(0, depth).join('/')}${depth ? '/' : ''}${name}`;
const toSrc = (depth) => '../'.repeat(depth + 1);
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
      for (const name of TOP_MODULES) await assertBlocked(file, valueImport(`${toSrc(depth)}${name}.js`));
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
  ];
  const sources = [...LOWER.map((layer) => [fileAt(layer, 0), '../ui/']), [`${SRC}/preferences.ts`, './ui/']];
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

test('src imports itself by relative path, never through the package name', async () => {
  for (const file of [fileAt('core', 0), fileAt('ui', 1), `${SRC}/index.ts`, `${SRC}/preferences.ts`]) {
    await assertBlocked(file, valueImport('@makersbrain/studio-editor'));
    await assertBlocked(file, valueImport('@makersbrain/studio-editor/style.css'));
  }
});

test('model and core use no browser globals', async () => {
  for (const layer of ['model', 'core'])
    for (const depth of [0, 1, 5]) {
      const file = fileAt(layer, depth);
      for (const name of BROWSER_GLOBALS) {
        await assertBlocked(file, `export const read = () => ${name};\n`, 'no-restricted-globals');
        await assertBlocked(file, `export const read = () => globalThis.${name};\n`, 'no-restricted-properties');
      }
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
  for (const specifier of [
    '@makersbrain/studio-editor/dist/index.js',
    '@makersbrain/studio-editor/src/model/model.js',
    '@makersbrain/studio-editor/package.json',
    '@makersbrain/studio-editor/style.css.map',
    '../../packages/studio-editor/src/model/model.js',
    '../../packages/studio-editor/dist/index.js',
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
