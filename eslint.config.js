// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import svelteConfig from './packages/studio-editor/svelte.config.js';

// Layer rules: "Layer rules used by these stories" in docs/stories/e0-layers.md (plan section 3.4).
// Every code file under src/ gets the restrictions of its layer from the blocks generated below, and
// apps/pwa gets the public entry points rule. They are errors, so they never use the warning cap.
// scripts/check-layers.test.mjs proves each block (`npm run test:layers`).
const SRC = 'packages/studio-editor/src';
const CODE = '{ts,mts,cts,js,mjs,cjs,svelte}';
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
const LAYERS = [...Object.keys(MAY_IMPORT), 'ui'];
// Modules directly in src/. They sit above the layer folders (index.ts imports ui).
const TOP_MODULES = ['index', 'preferences', 'services'];
// Files up to this many folders below their layer folder match the climb back to src/ exactly,
// so a subfolder or a layer index.ts never looks like a layer; deeper files share one looser block.
const EXACT_DEPTH = 4;
const BROWSER_GLOBALS = ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB', 'location'];
// Other names for the window, banned with the list above.
const WINDOW_ALIASES = ['self', 'top', 'parent', 'frames', 'opener'];
// Subpaths the package publishes, read from its `exports` so that new entry points need no change here.
const STUDIO_SUBPATHS = Object.keys(
  JSON.parse(readFileSync(new URL('./packages/studio-editor/package.json', import.meta.url), 'utf8')).exports,
)
  .filter((key) => key !== '.')
  .map((key) => key.slice(2));
// Known gaps, all of them visible in review and absent from the code today:
// - paths that are not normalised, such as `.././ui/x.js`, `../core/../ui/x.js` or `../../src/ui/x.js`;
// - files more than EXACT_DEPTH folders below their layer, where a subfolder named after a layer is flagged;
// - `import.meta.glob(...)`, computed or concatenated `import()`, `new globalThis.URL(...)`, `require()` in .cjs
//   and JSDoc `import()` types;
// - browser APIs outside the lists above (`fetch`, `matchMedia`), `typeof window` in a type, and globals reached
//   through an alias of `globalThis` or `Reflect.get`.

// An optional query such as `?url`, `?raw` or `?inline`, which Vite reads after a path.
const QUERY = '(?:\\?.*)?';
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const anyOf = (names) => `(?:${names.map(escapeRegex).join('|')})`;
// An `exports` key such as `data/workers/*` matches any path in place of its `*`.
const anySubpath = (keys) => `(?:${keys.map((key) => escapeRegex(key).replaceAll('\\*', '.+')).join('|')})`;
// A relative specifier that climbs `up` folders (`./` for 0) and then names one of `folders` or `modules`.
// When `modules` include index, the bare end of the climb (`..`, `../`, `../.`; `.` for 0) is src/index.ts too.
function climbTo(up, folders, modules, exact = true) {
  const count = (n) => `{${n}${exact ? '' : ','}}`;
  const climb = up === 0 ? '\\./' : `(?:\\./)?(?:\\.\\./)${count(up)}`;
  const targets = [];
  if (folders.length) targets.push(`${anyOf(folders)}(?:[/?]|$)`);
  if (modules.length) targets.push(`${anyOf(modules)}(?:\\.[cm]?[jt]s)?${QUERY}$`);
  const alternatives = [`${climb}(?:${targets.join('|')})`];
  if (modules.includes('index'))
    alternatives.push(up === 0 ? '\\.(?:/\\.?)?$' : `(?:\\./)?(?:\\.\\./)${count(up - 1)}\\.\\.(?:/\\.?)?$`);
  return `^(?:${alternatives.join('|')})`;
}
// One block for `files`. `no-restricted-imports` covers static imports, `import type` and `export ... from`;
// `no-restricted-syntax` covers dynamic `import()` (string or template), `import('...')` types and
// `new URL('...', import.meta.url)`, which is how workers and assets are loaded.
function restrictImports(
  files,
  restrictions,
  { browserGlobals = false, componentsBanned = false, ignores = undefined } = {},
) {
  const syntax = restrictions.flatMap(({ regex, message }) => {
    const literal = `/${new RegExp(regex).source}/`;
    return [
      `ImportExpression[source.value=${literal}]`,
      `ImportExpression[source.quasis.0.value.cooked=${literal}]`,
      `TSImportType[source.value=${literal}]`,
      `NewExpression[callee.name='URL'][arguments.0.value=${literal}]`,
      `NewExpression[callee.name='URL'][arguments.0.quasis.0.value.cooked=${literal}]`,
    ].map((selector) => ({ selector, message }));
  });
  if (componentsBanned)
    syntax.push({
      selector: 'Program',
      message: 'Svelte components (.svelte) and runes modules (.svelte.ts) belong in ui/.',
    });
  const rules = {
    'no-restricted-imports': [
      'error',
      { patterns: restrictions.map(({ regex, message }) => ({ regex, message, caseSensitive: true })) },
    ],
    'no-restricted-syntax': ['error', ...syntax],
  };
  if (browserGlobals) {
    const message = 'model and core must not use browser globals; take the value as a parameter.';
    const names = [...BROWSER_GLOBALS, ...WINDOW_ALIASES];
    rules['no-restricted-globals'] = ['error', ...names.map((name) => ({ name, message }))];
    rules['no-restricted-properties'] = [
      'error',
      ...[...BROWSER_GLOBALS, 'self'].map((property) => ({ object: 'globalThis', property, message })),
    ];
  }
  return ignores ? { files, ignores, rules } : { files, rules };
}
// Inside src/, modules import each other by relative path. The package name resolves to dist/, and
// `packages/...` resolves through the root tsconfig's baseUrl; both would skip the layer rules.
// The package depends on neither SDK either: the host passes their modules in (E0-16, E2-18).
const NO_PACKAGE_PATHS = [
  {
    regex: '^@makersbrain/studio-editor(?:/|$)',
    message: 'Inside src/, import other modules by relative path, not through the package name.',
  },
  { regex: '^packages/', message: 'Inside src/, import by relative path.' },
  {
    regex: '^@makersbrain/printer-sdk(?:/|$)',
    message: 'The package does not depend on the printer SDK: the host passes its module to createPrinterSdk.',
  },
  {
    regex: '^@makersbrain/studio-sdk(?:/|$)',
    message: 'The package does not depend on the Studio SDK: the host passes its module to createPrinterSdk.',
  },
];
// The data file readers are optional peer dependencies of the package. Only the worker entries directly in
// src/data/workers/ import them, so that no other entry point loads one (E0-17).
const READERS = ['@duckdb/duckdb-wasm', 'fflate', 'hyparquet', 'hyparquet-compressors', 'sql.js', 'ssf'];
const READER_FILES = `${SRC}/data/workers/*.{ts,mts,cts,js,mjs,cjs}`;
const NO_READERS = [
  {
    regex: `^${anyOf(READERS)}(?:[/?]|$)`,
    message: 'Only the worker entries in src/data/workers/ import a data file reader (an optional peer dependency).',
  },
];
const NO_SVELTE = [
  { regex: '^svelte(?:/|$)', message: 'Only ui may import Svelte.' },
  {
    regex: `\\.svelte(?:\\.[cm]?[jt]s)?${QUERY}$`,
    message: 'Only ui may import a Svelte component or runes module.',
  },
];
const layerRules = [];
for (const [layer, allowed] of Object.entries(MAY_IMPORT)) {
  const forbidden = LAYERS.filter((other) => other !== layer && !allowed.includes(other));
  const message = allowed.length
    ? `${layer} may import only ${allowed.join(', ')} (docs/stories/e0-layers.md).`
    : 'model may not import another layer (docs/stories/e0-layers.md).';
  const options = { browserGlobals: layer === 'model' || layer === 'core' };
  for (let depth = 0; depth <= EXACT_DEPTH; depth++) {
    const exact = depth < EXACT_DEPTH;
    const dir = `${SRC}/${layer}/${'*/'.repeat(depth)}${exact ? '' : '**/'}`;
    const restrictions = [
      { regex: climbTo(depth + 1, forbidden, TOP_MODULES, exact), message },
      ...NO_SVELTE,
      ...NO_PACKAGE_PATHS,
    ];
    layerRules.push(restrictImports([`${dir}*.${CODE}`], [...restrictions, ...NO_READERS], options));
    // The worker entries keep their layer's rules and may import the readers.
    if (layer === 'data' && depth === 1)
      layerRules.push(restrictImports([READER_FILES], restrictions, { ...options, ignores: ['**/*.svelte.{ts,js}'] }));
    layerRules.push(
      restrictImports([`${dir}*.svelte`, `${dir}*.svelte.{ts,js}`], [...restrictions, ...NO_READERS], {
        ...options,
        componentsBanned: true,
      }),
    );
  }
}
// Any other code file directly in src/, or in a folder under src/ that is not a layer, gets model's rules
// until the table names its place.
const UNPLACED = {
  ignores: [`${SRC}/{index,preferences,services}.${CODE}`, `${SRC}/{${LAYERS.join(',')}}/**`],
  restrictions: [
    {
      regex: `^(?:(?:\\./)?(?:\\.\\./)*(?:${anyOf(LAYERS)}(?:[/?]|$)|${anyOf(TOP_MODULES)}(?:\\.[cm]?[jt]s)?${QUERY}$)|\\.{1,2}(?:/\\.{1,2})*/?$)`,
      message: 'This file is in no layer: place it in a layer folder (docs/stories/e0-layers.md).',
    },
    ...NO_SVELTE,
    ...NO_PACKAGE_PATHS,
    ...NO_READERS,
  ],
};
layerRules.push(
  restrictImports([`${SRC}/**/*.${CODE}`], UNPLACED.restrictions, { browserGlobals: true, ignores: UNPLACED.ignores }),
  restrictImports([`${SRC}/**/*.svelte`, `${SRC}/**/*.svelte.{ts,js}`], UNPLACED.restrictions, {
    browserGlobals: true,
    componentsBanned: true,
    ignores: UNPLACED.ignores,
  }),
  restrictImports(
    [`${SRC}/{preferences,services}.${CODE}`],
    [
      {
        regex: climbTo(0, ['ui'], ['index']),
        message: 'preferences.ts and services.ts may import every layer except ui.',
      },
      ...NO_SVELTE,
      ...NO_PACKAGE_PATHS,
      ...NO_READERS,
    ],
  ),
  restrictImports([`${SRC}/index.ts`, `${SRC}/ui/**/*.${CODE}`], [...NO_PACKAGE_PATHS, ...NO_READERS]),
  restrictImports(
    [`apps/pwa/**/*.${CODE}`],
    [
      {
        regex: '(?:^|/)(?:packages/studio-editor|node_modules/@makersbrain/studio-editor)/(?:src|dist)(?:/|$)',
        message: 'apps/pwa imports @makersbrain/studio-editor through its public entry points only.',
      },
      {
        regex: `^@makersbrain/studio-editor/(?!${anySubpath(STUDIO_SUBPATHS)}${QUERY}$)`,
        message: 'This path is not in the exports of @makersbrain/studio-editor.',
      },
    ],
  ),
);

export default ts.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.package-consumer-*/**',
      '**/.worktrees/**',
      '**/.svelte-kit/**',
      'apps/pwa/public/**',
      'packages/studio-editor/assets/**',
      'release-artifacts/**',
      'test-results/**',
      'playwright-report/**',
      // Agent worktrees and settings; .gitignore and .prettierignore exclude them too.
      '.claude/**',
    ],
  },
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  {
    files: ['**/*.ts', '**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { projectService: true, extraFileExtensions: ['.svelte'] } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      'prefer-const': ['error', { ignoreReadBeforeAssign: true }],
      'svelte/no-reactive-reassign': 'error',
      'svelte/no-unused-svelte-ignore': 'error',
      'svelte/no-useless-mustaches': 'off',
      // Ratchet: these are warnings while the runes migration is in flight and
      // `npm run lint` caps the count with --max-warnings. Each converted
      // component lowers the cap; the remaining sites are cleared as the files are touched.
      '@typescript-eslint/no-floating-promises': ['warn', { ignoreVoid: false }],
      '@typescript-eslint/no-unused-expressions': 'warn',
      'svelte/require-each-key': 'warn',
      'svelte/prefer-svelte-reactivity': 'warn',
      'svelte/infinite-reactive-loop': 'warn',
    },
  },
  // The catalog builders concatenate these files into classic browser scripts.
  {
    files: ['integrations/asset-catalog/*.js'],
    languageOptions: { sourceType: 'script' },
    rules: { 'svelte/no-inner-declarations': 'off', 'no-inner-declarations': 'error' },
  },
  { files: ['**/*.cjs'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { parser: ts.parser, svelteConfig } },
    // `let { x } = $props()` and `let y = $derived()` are reassignable by design; the Svelte variant knows that.
    rules: { 'prefer-const': 'off', 'svelte/prefer-const': ['error', { ignoreReadBeforeAssign: true }] },
  },
  ...layerRules,
);
