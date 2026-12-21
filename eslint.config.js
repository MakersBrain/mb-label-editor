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
// Subpaths the package publishes, read from its `exports` so that new entry points need no change here.
const STUDIO_SUBPATHS = Object.keys(
  JSON.parse(readFileSync(new URL('./packages/studio-editor/package.json', import.meta.url), 'utf8')).exports,
)
  .filter((key) => key !== '.')
  .map((key) => key.slice(2));

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const anyOf = (names) => `(?:${names.map(escapeRegex).join('|')})`;
// An `exports` key such as `data/workers/*` matches any path in place of its `*`.
const anySubpath = (keys) => `(?:${keys.map((key) => escapeRegex(key).replaceAll('\\*', '.+')).join('|')})`;
// A relative specifier that climbs `up` folders (`./` for 0) and then names one of `folders` or `modules`.
function climbTo(up, folders, modules, exact = true) {
  const climb = up === 0 ? '\\./' : `(?:\\./)?(?:\\.\\./){${up}${exact ? '' : ','}}`;
  const targets = [];
  if (folders.length) targets.push(`${anyOf(folders)}(?:/|$)`);
  if (modules.length) targets.push(`${anyOf(modules)}(?:\\.[cm]?[jt]s)?$`);
  return `^${climb}(?:${targets.join('|')})`;
}
// One block for `files`. `no-restricted-imports` covers static imports, `import type` and `export ... from`;
// `no-restricted-syntax` covers dynamic `import()` (string or template), `import('...')` types and
// `new URL('...', import.meta.url)`, which is how workers and assets are loaded.
function restrictImports(files, restrictions, { browserGlobals = false, componentsBanned = false } = {}) {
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
    rules['no-restricted-globals'] = ['error', ...BROWSER_GLOBALS.map((name) => ({ name, message }))];
    rules['no-restricted-properties'] = [
      'error',
      ...BROWSER_GLOBALS.map((property) => ({ object: 'globalThis', property, message })),
    ];
  }
  return { files, rules };
}
const NO_SELF_IMPORT = {
  regex: '^@makersbrain/studio-editor(?:/|$)',
  message: 'Inside src/, import other modules by relative path, not through the package name.',
};
const NO_SVELTE = [
  { regex: '^svelte(?:/|$)', message: 'Only ui may import Svelte.' },
  { regex: '\\.svelte(?:\\.[cm]?[jt]s)?$', message: 'Only ui may import a Svelte component or runes module.' },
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
      NO_SELF_IMPORT,
    ];
    layerRules.push(restrictImports([`${dir}*.${CODE}`], restrictions, options));
    layerRules.push(
      restrictImports([`${dir}*.svelte`, `${dir}*.svelte.{ts,js}`], restrictions, {
        ...options,
        componentsBanned: true,
      }),
    );
  }
}
layerRules.push(
  restrictImports(
    [`${SRC}/{preferences,services}.${CODE}`],
    [
      {
        regex: climbTo(0, ['ui'], ['index']),
        message: 'preferences.ts and services.ts may import every layer except ui.',
      },
      ...NO_SVELTE,
      NO_SELF_IMPORT,
    ],
  ),
  restrictImports([`${SRC}/index.ts`, `${SRC}/ui/**/*.${CODE}`], [NO_SELF_IMPORT]),
  restrictImports(
    [`apps/pwa/**/*.${CODE}`],
    [
      {
        regex: '(?:^|/)packages/studio-editor/(?:src|dist)(?:/|$)',
        message: 'apps/pwa imports @makersbrain/studio-editor through its public entry points only.',
      },
      {
        regex: `^@makersbrain/studio-editor/(?!${anySubpath(STUDIO_SUBPATHS)}$)`,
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
