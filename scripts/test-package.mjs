// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const exec = promisify(execFile);
// The layers below ui and what each may import: "Layer rules used by these stories" in docs/stories/e0-layers.md,
// as eslint.config.js enforces them on src/.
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
const LAYERS = Object.keys(MAY_IMPORT);
// The data file workers: each entry point `/data/workers/<name>` exports its handler. Their readers are optional peer
// dependencies that only these entries import (docs/stories/e0-layers.md, E0-17).
const WORKERS = {
  duckdb: { handler: 'readDuckdbFile', readers: ['@duckdb/duckdb-wasm'] },
  excel: { handler: 'readExcelFile', readers: ['fflate', 'ssf'] },
  parquet: { handler: 'readParquetFile', readers: ['hyparquet', 'hyparquet-compressors'] },
  sqlite: { handler: 'readSqliteFile', readers: ['sql.js'] },
  text: { handler: 'readTextFile', readers: [] },
};
const READERS = ['@duckdb/duckdb-wasm', 'fflate', 'hyparquet', 'hyparquet-compressors', 'sql.js', 'ssf'];
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// An import of a reader or one of its files, static, dynamic or in a declaration: the second group names the reader.
const READER_IMPORT = new RegExp(
  `(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*)(['"])(${READERS.map(escapeRegex).join('|')})(?:/[^'"]*)?\\1`,
  'g',
);
// Relative specifiers in emitted code and declarations: `from '...'`, `import '...'`, `import('...')` (declarations
// name inferred types this way) and `new URL('...', import.meta.url)`.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew\s+URL\(\s*)(['"])(\.{1,2}\/[^'"]*)\1/g;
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
  // The host passes each SDK's WebAssembly module to createPrinterSdk: the printer SDK's
  // (docs/stories/e0-layers.md, E0-16) and the Studio SDK's (docs/stories/e2-sdk-split.md, E2-18).
  const SDKS = ['@makersbrain/printer-sdk', '@makersbrain/studio-sdk'];
  for (const SDK of SDKS)
    for (const field of ['dependencies', 'peerDependencies', 'devDependencies', 'optionalDependencies'])
      if (manifest[field]?.[SDK]) throw new Error(`packed package lists ${SDK} in ${field}`);
  // Comments may name an SDK; an import of one, static, dynamic or in a declaration, may not.
  const SDK_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(@makersbrain\/(?:printer|studio)-sdk)(?:\/[^'"]*)?\1/;
  const sdkImports = [];
  for (const file of await readdir(join(output, 'dist'), { recursive: true })) {
    if (!/\.(?:js|d\.ts|svelte)$/.test(file)) continue;
    const imported = SDK_IMPORT.exec(await readFile(join(output, 'dist', file), 'utf8'))?.[2];
    if (imported) sdkImports.push(`dist/${file} (${imported})`);
  }
  if (sdkImports.length) throw new Error(`packed files import an SDK:\n  ${sdkImports.join('\n  ')}`);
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
  // Lint keeps src/ inside the layer rules, but the emitted files can still leave them: a declaration names an
  // inferred type by the path TypeScript finds, which may be the root entry. Then a consumer of one layer loads the
  // root declarations and the ui components. Check every emitted file of each layer against the rules.
  const crossings = [];
  for (const layer of LAYERS) {
    const files = await readdir(join(output, 'dist', layer), { recursive: true });
    for (const file of files.filter((name) => /\.(?:js|d\.ts)$/.test(name))) {
      const path = posix.join(layer, file.split('\\').join('/'));
      const text = await readFile(join(output, 'dist', path), 'utf8');
      for (const [, , specifier] of text.matchAll(SPECIFIER)) {
        const target = posix.normalize(posix.join(posix.dirname(path), specifier));
        if (target.startsWith('../')) continue; // the package's assets/ folder
        const top = target.split('/')[0];
        const allowed = top === layer || MAY_IMPORT[layer].includes(top);
        if (!allowed || /\.svelte(?:\.[cm]?[jt]s)?$/.test(target))
          crossings.push(`dist/${path} imports ${specifier} (dist/${target})`);
      }
    }
  }
  if (crossings.length) throw new Error(`packed layer files leave their layer rules:\n  ${crossings.join('\n  ')}`);

  // The data worker entries are in the exports and the tarball, the readers are optional peer dependencies, and only
  // the worker entries import them.
  for (const name of Object.keys(WORKERS)) {
    const entry = manifest.exports?.[`./data/workers/${name}`];
    const expected = { types: `./dist/data/workers/${name}.d.ts`, default: `./dist/data/workers/${name}.js` };
    if (JSON.stringify(entry) !== JSON.stringify(expected))
      throw new Error(
        `packed package exports ./data/workers/${name} as ${JSON.stringify(entry)}, not ${JSON.stringify(expected)}`,
      );
    for (const file of Object.values(expected)) await readFile(join(output, file), 'utf8');
  }
  for (const reader of READERS) {
    for (const field of ['dependencies', 'optionalDependencies'])
      if (manifest[field]?.[reader]) throw new Error(`packed package lists the data file reader ${reader} in ${field}`);
    if (!manifest.peerDependencies?.[reader] || manifest.peerDependenciesMeta?.[reader]?.optional !== true)
      throw new Error(`packed package must list the data file reader ${reader} as an optional peer dependency`);
  }
  const readerImports = [];
  for (const file of await readdir(join(output, 'dist'), { recursive: true })) {
    if (!/\.(?:js|d\.ts|svelte)$/.test(file)) continue;
    const text = await readFile(join(output, 'dist', file), 'utf8');
    for (const reader of new Set([...text.matchAll(READER_IMPORT)].map((match) => match[2])))
      readerImports.push(`dist/${file.split('\\').join('/')} imports ${reader}`);
  }
  const expectedReaderImports = Object.entries(WORKERS).flatMap(([name, { readers }]) =>
    readers.map((reader) => `dist/data/workers/${name}.js imports ${reader}`),
  );
  if (JSON.stringify(readerImports.sort()) !== JSON.stringify(expectedReaderImports.sort()))
    throw new Error(
      `only the data worker entries may import the data file readers. Expected:\n  ${expectedReaderImports.join(
        '\n  ',
      )}\nFound:\n  ${readerImports.join('\n  ')}`,
    );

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

  // /data loads in plain Node without a reader: a resolve hook fails the import if it reaches one. Then each worker
  // entry loads with the readers the workspace installs, as a host would, and exports only its handler, and the text
  // reader reads a CSV file.
  await writeFile(
    join(temporary, 'reject-readers.mjs'),
    `const READERS = ${JSON.stringify(READERS)};
export async function resolve(specifier, context, next) {
  if (READERS.some((reader) => specifier === reader || specifier.startsWith(reader + '/')))
    throw new Error(\`\${context.parentURL} imports \${specifier}, a data file reader that only the worker entries load\`);
  return next(specifier, context);
}
`,
  );
  await writeFile(
    join(temporary, 'register-readers.mjs'),
    "import{register}from'node:module';register('./reject-readers.mjs',import.meta.url);",
  );
  await writeFile(
    join(temporary, 'data.mjs'),
    `import * as data from '@makersbrain/studio-editor/data';
if (typeof data.openDataFile !== 'function' || typeof data.normalizeTable !== 'function')
  throw new Error('/data lacks openDataFile or normalizeTable');
console.log(Object.keys(data).length);
`,
  );
  const data = await exec(process.execPath, ['--import', './register-readers.mjs', 'data.mjs'], { cwd: temporary });
  const handlers = Object.fromEntries(Object.entries(WORKERS).map(([name, { handler }]) => [name, handler]));
  await writeFile(
    join(temporary, 'workers.mjs'),
    `for (const [name, handler] of Object.entries(${JSON.stringify(handlers)})) {
  const entry = await import('@makersbrain/studio-editor/data/workers/' + name);
  if (Object.keys(entry).join() !== handler || typeof entry[handler] !== 'function')
    throw new Error('/data/workers/' + name + ' exports ' + Object.keys(entry).join() + ', not ' + handler);
}
const { readTextFile } = await import('@makersbrain/studio-editor/data/workers/text');
const table = await readTextFile({ file: new File(['SKU,Product\\n0018,Mug\\n'], 'mugs.csv'), options: {} });
if (JSON.stringify(table.rows) !== '[["0018","Mug"]]') throw new Error('the text reader read ' + JSON.stringify(table));
`,
  );
  await exec(process.execPath, ['workers.mjs'], { cwd: temporary });
  console.log(
    `plain Node loaded ${data.stdout.trim()} /data exports without a data file reader and the ` +
      `${Object.keys(WORKERS).length} data worker entries with their handlers`,
  );

  await writeFile(join(temporary, 'index.html'), '<div id="app"></div><script type="module" src="/main.js"></script>');
  await writeFile(
    join(temporary, 'main.js'),
    // Every layer entry point too, so that a module file missing from the tarball fails the bundle.
    "import{mount}from'svelte';import{LabelEditor,createEditorStore,defaultDocument}from'@makersbrain/studio-editor';" +
      LAYERS.map((layer) => `import*as ${layer} from'@makersbrain/studio-editor/${layer}';`).join('') +
      "import'@makersbrain/studio-editor/core.css';import'@makersbrain/studio-editor/themes/standalone.css';" +
      `globalThis.studioLayers={${LAYERS.join(',')}};` +
      // Start each data worker the way a host does, so that its entry and its readers must bundle as a worker.
      `globalThis.studioWorkers={${Object.keys(WORKERS)
        .map(
          (name) =>
            `${name}:()=>new Worker(new URL('@makersbrain/studio-editor/data/workers/${name}',import.meta.url),{type:'module'})`,
        )
        .join(',')}};` +
      "mount(LabelEditor,{target:document.querySelector('#app'),props:{editor:createEditorStore(defaultDocument())}});",
  );
  await build({
    root: temporary,
    logLevel: 'silent',
    plugins: [svelte()],
    build: { outDir: join(temporary, 'consumer-dist') },
  });
  await readFile(join(temporary, 'consumer-dist', 'index.html'), 'utf8');
  // Vite names a worker chunk after its entry, with an 8-character hash, and the entry chunk starts it by that name.
  const chunks = await readdir(join(temporary, 'consumer-dist', 'assets'));
  const page = await readFile(join(temporary, 'consumer-dist', 'index.html'), 'utf8');
  const entryChunk = /<script type="module"[^>]*src="\/assets\/(index-[\w-]{8}\.js)"/.exec(page)?.[1];
  if (!entryChunk || !chunks.includes(entryChunk))
    throw new Error(`the consumer build has no entry chunk: index.html loads ${entryChunk}, assets are ${chunks}`);
  const entryCode = await readFile(join(temporary, 'consumer-dist', 'assets', entryChunk), 'utf8');
  for (const name of Object.keys(WORKERS)) {
    const matches = chunks.filter((chunk) => new RegExp(`^${name}-[\\w-]{8}\\.js$`).test(chunk));
    if (matches.length !== 1)
      throw new Error(
        `the consumer build emitted ${matches.length} worker chunks for /data/workers/${name}: ${chunks}`,
      );
    // As a string, `"/assets/<chunk>"` with the default base or `"<chunk>"` with a relative one.
    if (!new RegExp(`["/]${escapeRegex(matches[0])}["']`).test(entryCode))
      throw new Error(`the consumer entry chunk ${entryChunk} does not start the worker chunk ${matches[0]}`);
  }
  console.log(
    `dependency-free standalone, no printer SDK dependency, optional MB UI, ${LAYERS.length} layer entry point ` +
      `boundaries and ${Object.keys(WORKERS).length} data worker entries with optional readers passed`,
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
