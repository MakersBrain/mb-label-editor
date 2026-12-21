// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const exec = promisify(execFile);
const LAYERS = ['model', 'core', 'engine', 'persistence', 'formats', 'output', 'sources', 'data'];
const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(root, '.package-consumer-'));

try {
  const modules = join(temporary, 'node_modules');
  const scope = join(modules, '@makersbrain');
  await mkdir(scope, { recursive: true });
  let archive = process.env.PACKAGE_TARBALL;
  if (!archive) {
    const { stdout } = await exec('npm', ['pack', '--json', '--pack-destination', temporary], {
      cwd: join(root, 'packages/studio-editor'),
      env: { ...process.env, npm_config_cache: join(temporary, 'cache') },
    });
    archive = join(temporary, JSON.parse(stdout)[0].filename);
  }

  const output = join(scope, 'studio-editor');
  await mkdir(output);
  await exec('tar', ['-xzf', archive, '-C', output, '--strip-components=1']);
  await symlink(join(root, 'node_modules', 'svelte'), join(modules, 'svelte'), 'dir');

  const manifest = JSON.parse(await readFile(join(output, 'package.json'), 'utf8'));
  if (
    manifest.types !== './dist/index.d.ts' ||
    manifest.exports?.['.']?.svelte !== './dist/index.js' ||
    manifest.publishConfig?.registry !== 'https://registry.npmjs.org/'
  )
    throw new Error('packed package entrypoints or registry are incomplete');
  if (manifest.dependencies?.['@makersbrain/ui'] || manifest.peerDependencies?.['@makersbrain/ui']) {
    throw new Error('standalone editor package must not depend on @makersbrain/ui');
  }
  for (const entry of ['./core.css', './themes/standalone.css', './themes/mb-ui.css']) {
    if (!manifest.exports?.[entry]) throw new Error(`packed package is missing ${entry}`);
    await readFile(join(output, manifest.exports[entry].replace('./', '')), 'utf8');
  }
  const adapter = await readFile(join(output, 'dist/themes/mb-ui.css'), 'utf8');
  if (!adapter.includes('@makersbrain/ui/adapters/shadcn.css')) {
    throw new Error('MB UI adapter must consume the canonical Shadcn token bridge');
  }
  // Both themes must provide the pattern classes: mb-ui by importing patterns.css, standalone by its snapshot.
  const standalone = await readFile(join(output, 'dist/themes/standalone.css'), 'utf8');
  for (const className of [
    '.mb-panel',
    '.mb-tab',
    '.mb-notice',
    '.mb-badge',
    '.mb-empty',
    '.mb-table-wrap',
    '.mb-datalist',
  ]) {
    if (
      !standalone.includes(`${className} `) &&
      !standalone.includes(`${className}{`) &&
      !standalone.includes(`${className},`)
    )
      throw new Error(`standalone theme is missing the ${className} pattern snapshot`);
  }
  if (!adapter.includes('@makersbrain/ui/patterns.css'))
    throw new Error('MB UI theme must import the mb-ui pattern classes');
  for (const name of ['LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.md']) {
    await readFile(join(output, name), 'utf8');
  }

  // Each layer has an entry point (docs/stories/e0-layers.md, E0-07), and the tarball holds its files.
  for (const layer of LAYERS) {
    const entry = manifest.exports?.[`./${layer}`];
    const expected = {
      types: `./dist/${layer}/index.d.ts`,
      svelte: `./dist/${layer}/index.js`,
      default: `./dist/${layer}/index.js`,
    };
    if (JSON.stringify(entry) !== JSON.stringify(expected))
      throw new Error(`packed package exports ./${layer} as ${JSON.stringify(entry)}, not ${JSON.stringify(expected)}`);
    for (const file of new Set(Object.values(expected))) await readFile(join(output, file), 'utf8');
  }
  // The model and core layers are pure: plain Node loads them from the tarball, without Vite, and a resolve hook
  // fails the import if they reach Svelte, a component or a runes module.
  await writeFile(
    join(temporary, 'reject-svelte.mjs'),
    `export async function resolve(specifier, context, next) {
  if (/^svelte(\\/|$)/.test(specifier) || /\\.svelte(\\.[cm]?[jt]s)?$/.test(specifier))
    throw new Error(\`\${context.parentURL} imports \${specifier}, which only the ui layer may load\`);
  return next(specifier, context);
}
`,
  );
  await writeFile(
    join(temporary, 'register.mjs'),
    "import{register}from'node:module';register('./reject-svelte.mjs',import.meta.url);",
  );
  await writeFile(
    join(temporary, 'pure.mjs'),
    `import { readFile } from 'node:fs/promises';
import * as model from '@makersbrain/studio-editor/model';
import * as core from '@makersbrain/studio-editor/core';
const document = model.defaultDocument();
model.assertV4Document(document);
const history = new core.DocumentHistory(document);
history.execute(core.updateDocument({ title: 'Pure' }));
if (history.document.title !== 'Pure') throw new Error('core commands did not change the document');
if (!core.encodeQr('pure', 'M').size) throw new Error('qrcode did not encode in plain Node');
const bytes = await readFile(new URL('./node_modules/@makersbrain/studio-editor/assets/fonts/dejavu-sans-400.ttf', import.meta.url));
const font = core.parseFont(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
if (!font.unitsPerEm) throw new Error('opentype.js did not parse a font in plain Node');
console.log(Object.keys(model).length + ' model and ' + Object.keys(core).length + ' core exports');
`,
  );
  const pure = await exec(process.execPath, ['--import', './register.mjs', 'pure.mjs'], { cwd: temporary });
  console.log(`plain Node loaded ${pure.stdout.trim()} from the packed tarball`);

  await writeFile(join(temporary, 'index.html'), '<div id="app"></div><script type="module" src="/main.js"></script>');
  await writeFile(
    join(temporary, 'main.js'),
    "import{mount}from'svelte';import{LabelEditor,createEditorStore,defaultDocument}from'@makersbrain/studio-editor';import'@makersbrain/studio-editor/core.css';import'@makersbrain/studio-editor/themes/standalone.css';mount(LabelEditor,{target:document.querySelector('#app'),props:{editor:createEditorStore(defaultDocument())}});",
  );
  await build({
    root: temporary,
    logLevel: 'silent',
    plugins: [svelte()],
    build: { outDir: join(temporary, 'consumer-dist') },
  });
  await readFile(join(temporary, 'consumer-dist', 'index.html'), 'utf8');
  console.log(`dependency-free standalone, optional MB UI and ${LAYERS.length} layer entry point boundaries passed`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
