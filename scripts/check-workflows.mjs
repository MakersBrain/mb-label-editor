// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks the workflows' policy: SPDX headers, actions pinned by commit, the SDK and UI pins, the SDK package builds
// and their caches, the public editor build script and Dockerfile that the service release builds both packages
// with, and the steps the release, service release and Pages workflows must keep.
// scripts/check-workflows.test.mjs proves the pin and package rules.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const directory = new URL('.github/workflows/', root);
const files = (await readdir(directory)).filter((name) => /\.ya?ml$/.test(name));
const workflows = new Map(
  await Promise.all(files.map(async (name) => [name, await readFile(new URL(name, directory), 'utf8')])),
);
const errors = [];

for (const [name, workflow] of workflows) {
  for (const match of workflow.matchAll(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/gm)) {
    const value = match[1];
    if (value.startsWith('./')) continue;
    if (!/@[0-9a-f]{40}$/.test(value)) {
      errors.push(`${name}: action is not pinned to a full commit: ${value}`);
    }
  }
  if (!workflow.startsWith('# SPDX-License-Identifier: AGPL-3.0-or-later')) {
    errors.push(`${name}: missing SPDX header`);
  }
}

// One pin per SDK (scripts/pin-sdk.mjs writes them), and the mb-ui pin.
const SDKS = ['printer-sdk', 'studio-sdk'];
async function requirePin(file, what) {
  let text;
  try {
    text = await readFile(new URL(file, root), 'utf8');
  } catch {
    errors.push(`${file} is missing: it must pin ${what}`);
    return;
  }
  if (!/^[0-9a-f]{40}$/.test(text.trim())) errors.push(`${file} must be the full commit SHA of ${what}`);
}
for (const sdk of SDKS) await requirePin(`.github/${sdk}-ref`, `an mb-${sdk} commit on main`);
await requirePin('.github/ui-ref', 'an mb-ui commit on main');
if (existsSync(new URL('.github/sdk-ref', root))) {
  errors.push('.github/sdk-ref was renamed to .github/printer-sdk-ref: remove it');
}

const indentOf = (line) => line.search(/\S/);

/** The jobs of a workflow: each key under `jobs:`, with its lines and the file line it starts on. */
function jobs(workflow) {
  const lines = workflow.split('\n');
  const top = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (top < 0) return [];
  const found = [];
  for (let index = top + 1; index < lines.length && !/^\S/.test(lines[index]); index += 1) {
    const key = /^ {2}([\w-]+):\s*$/.exec(lines[index]);
    if (key) found.push({ name: key[1], start: index });
  }
  return found.map(({ name, start }, at) => {
    let end = at + 1 < found.length ? found[at + 1].start : lines.length;
    for (let index = start + 1; index < end; index += 1) {
      if (/^\S/.test(lines[index])) end = index;
    }
    return { name, offset: start, lines: lines.slice(start, end) };
  });
}

/** The steps of a job: each list entry under its `steps:`, as text, with the file line it starts on. */
function steps(job) {
  const { lines, offset } = job;
  const found = [];
  const top = lines.findIndex((line) => /^\s*steps:\s*$/.test(line));
  if (top < 0) return found;
  for (let index = top + 1; index < lines.length; index += 1) {
    if (!/^\s*-\s/.test(lines[index])) continue;
    const indent = indentOf(lines[index]);
    let end = index + 1;
    while (end < lines.length && (!lines[end].trim() || indentOf(lines[end]) > indent)) end += 1;
    found.push({ line: offset + index + 1, text: lines.slice(index, end).join('\n') });
    index = end - 1;
  }
  return found;
}

/** The value of `key` in a step, flow or block style, without its quotes. */
const field = (text, key) =>
  new RegExp(`(?:^|[\\s{,])${key}:\\s*('[^']*'|"[^"]*"|[^\\s,}#]+)`, 'm')
    .exec(text)?.[1]
    .replace(/^(['"])(.*)\1$/, '$2');

/** Shell loops of the form `for dep in printer-sdk studio-sdk ui; do`. */
const loopsOf = (text) =>
  [...text.matchAll(/\bfor (\w+) in ([\w -]+); do\b/g)].map(([, variable, list]) => ({
    variable,
    items: list.trim().split(/\s+/),
  }));

/** Whether `text` holds `pattern(sdk)` itself, or `pattern('$dep')` inside a loop over names that include `sdk`. */
function names(text, sdk, pattern) {
  return (
    text.includes(pattern(sdk)) ||
    loopsOf(text).some(({ variable, items }) => items.includes(sdk) && text.includes(pattern(`$${variable}`)))
  );
}

// The printer CLI builds against both SDKs at its own pins (its .github/printer-sdk-ref and .github/studio-sdk-ref,
// story E2-23), checked out under cli-integration/: see the cli_sdk step in ci.yml.
const isCli = (path) => path?.startsWith('cli-integration/');

// Building against an SDK's moving main makes an editor run fail whenever a change spans repositories and the
// SDK half has not landed yet, so every job that checks out an SDK checks out both, each at its pin, from the
// outputs of an `id: sdk` step in the same job. An output the step does not write is empty, and a checkout at
// `ref: ''` builds the SDK's main without a word. Each workflow that checks out an SDK also checks each pin
// against that SDK's main. A step may name the SDK itself (`.github/printer-sdk-ref`) or loop over the names
// (`for dep in printer-sdk studio-sdk ui; do`, then `.github/$dep-ref`).
for (const [name, workflow] of workflows) {
  const compares = (sdk) =>
    names(workflow, sdk, (value) => `repos/MakersBrain/mb-${value}/compare/main...`) ||
    loopsOf(workflow).some(
      ({ variable, items }) =>
        items.includes(sdk) &&
        workflow.includes(`repo=mb-$${variable}`) &&
        workflow.includes('repos/MakersBrain/$repo/compare/main...'),
    );
  const used = new Set();
  for (const job of jobs(workflow)) {
    const jobSteps = steps(job);
    const checkouts = jobSteps
      .filter(({ text }) => /^\s*(?:-\s+)?uses:\s*actions\/checkout@/m.test(text))
      .map(({ line, text }) => ({
        line,
        repository: field(text, 'repository'),
        path: field(text, 'path'),
        ref: field(text, 'ref'),
      }))
      .filter(({ repository, path }) => SDKS.some((sdk) => repository === `MakersBrain/mb-${sdk}`) && !isCli(path));
    if (!checkouts.length) continue;
    const where = `${name}: job ${job.name}`;
    const pinStep = jobSteps.find(({ text }) => /^\s*(?:-\s+)?id:\s*sdk\s*$/m.test(text));
    for (const sdk of SDKS) {
      const pin = `.github/${sdk}-ref`;
      const expected = `\${{ steps.sdk.outputs.${sdk} }}`;
      const own = checkouts.filter(({ repository }) => repository === `MakersBrain/mb-${sdk}`);
      if (!own.length) {
        errors.push(`${where} checks out an SDK but not mb-${sdk}`);
        continue;
      }
      used.add(sdk);
      for (const step of own) {
        if (step.ref !== expected) {
          errors.push(
            `${name}:${step.line}: the mb-${sdk} checkout must use ref: '${expected}', the commit pinned in ${pin}` +
              (step.ref ? `, not ${step.ref}` : ''),
          );
        }
      }
      if (
        !pinStep ||
        !names(pinStep.text, sdk, (value) => `.github/${value}-ref`) ||
        !names(pinStep.text, sdk, (value) => `"${value}=`)
      ) {
        errors.push(`${where}: its id: sdk step must read ${pin} into the ${sdk} output`);
      }
    }
  }
  for (const sdk of used) {
    if (!compares(sdk)) {
      errors.push(`${name}: the commit in .github/${sdk}-ref must be checked against mb-${sdk} main (compare/main...)`);
    }
  }
}

// A job that builds the printer CLI (a checkout at cli-integration/mb-printer-cli) builds it against both SDKs at the
// CLI's own pins (story E2-23): an `id: cli_sdk` step reads the CLI's .github/printer-sdk-ref into its `ref` output
// and its .github/studio-sdk-ref into `studio-ref`, with no fallback to the .github/sdk-ref of CLI commits before its
// E2-20; each SDK is checked out beside the CLI at that output; and every cache of the CLI's target names both
// outputs in its key, so that a new pin of either SDK never restores a CLI built against the old one.
const CLI_SDKS = new Map([
  ['printer-sdk', 'ref'],
  ['studio-sdk', 'studio-ref'],
]);
for (const [name, workflow] of workflows) {
  for (const job of jobs(workflow)) {
    const jobSteps = steps(job);
    const builds = jobSteps.some(
      ({ text }) =>
        /^\s*(?:-\s+)?uses:\s*actions\/checkout@/m.test(text) &&
        field(text, 'path') === 'cli-integration/mb-printer-cli',
    );
    if (!builds) continue;
    const where = `${name}: job ${job.name}`;
    if (job.lines.some((line) => line.includes('.github/sdk-ref'))) {
      errors.push(
        `${where} reads the CLI's .github/sdk-ref: read its .github/printer-sdk-ref and .github/studio-sdk-ref`,
      );
    }
    const pinStep = jobSteps.find(({ text }) => /^\s*(?:-\s+)?id:\s*cli_sdk\s*$/m.test(text));
    for (const [sdk, output] of CLI_SDKS) {
      const expected = `\${{ steps.cli_sdk.outputs.${output} }}`;
      if (!pinStep || !pinStep.text.includes(`.github/${sdk}-ref`) || !pinStep.text.includes(`"${output}=`)) {
        errors.push(`${where}: its id: cli_sdk step must read the CLI's .github/${sdk}-ref into the ${output} output`);
      }
      const checkout = jobSteps.find(
        ({ text }) =>
          /^\s*(?:-\s+)?uses:\s*actions\/checkout@/m.test(text) &&
          field(text, 'repository') === `MakersBrain/mb-${sdk}` &&
          field(text, 'path') === `cli-integration/mb-${sdk}`,
      );
      if (!checkout) {
        errors.push(`${where} must check out mb-${sdk} into cli-integration/mb-${sdk} for the CLI`);
      } else if (field(checkout.text, 'ref') !== expected) {
        errors.push(`${name}:${checkout.line}: the CLI's mb-${sdk} checkout must use ref: '${expected}'`);
      }
      for (const cache of jobSteps.filter(
        ({ text }) =>
          /^\s*(?:-\s+)?uses:\s*actions\/cache(?:\/restore|\/save)?@/m.test(text) &&
          text.includes('cli-integration/mb-printer-cli/target') &&
          !/key:\s*\$\{\{\s*steps\.\w+\.outputs\.cache-primary-key\s*\}\}/.test(text),
      )) {
        if (!(/^\s*(?:-\s+)?key:\s*(.*)$/m.exec(cache.text)?.[1] ?? '').includes(expected)) {
          errors.push(`${name}:${cache.line}: the CLI cache key must name ${expected}, the CLI's mb-${sdk} pin`);
        }
      }
    }
  }
}

// Every job that builds the printer package also builds the Studio package (story E2-44), and each package has
// its own cache entry: a cache step holds one SDK's package under a key that names that SDK's pin, and a build
// that a cache hit skips is skipped only by the cache of its own package. The printer package is E2-12's
// printers-only build (story E2-18, question 14), so users download one full engine, the Studio package's: each
// build of it runs `npm run build:printers`, and its cache key names that feature set (`sdk-wasm-printers-v1-`), so
// that no cache restores the full printer module E2-44 cached under the same pin (`sdk-wasm-v1-`). The service
// release builds both in the Dockerfile, through scripts/build-public-editor.sh: see the checks of those two files
// below.
const PACKAGES = new Map([
  ['printer-sdk', 'mb-printer-sdk/crates/mb-printer-wasm'],
  ['studio-sdk', 'mb-studio-sdk/crates/mb-studio-wasm'],
]);
/** The npm script each package is built with: the printer package without its Studio code. */
const BUILD_SCRIPTS = new Map([
  ['printer-sdk', 'build:printers'],
  ['studio-sdk', 'build'],
]);
/** The npm build scripts a command runs, such as `build` and `build:printers`. */
const buildScripts = (text) => [...text.matchAll(/\bnpm run (build(?::[\w-]+)?)(?![\w:-])/g)].map((match) => match[1]);
/** The start of the printer package's cache key, which names the printers-only feature set. */
const PRINTERS_CACHE_KEY = 'sdk-wasm-printers-v1-';
/** The value of `key` in a step, to the end of its line. */
const lineOf = (text, key) => new RegExp(`^\\s*(?:-\\s+)?${key}:\\s*(.*)$`, 'm').exec(text)?.[1] ?? '';
for (const [name, workflow] of workflows) {
  for (const job of jobs(workflow)) {
    const jobSteps = steps(job);
    const caches = jobSteps
      .filter(({ text }) => /^\s*(?:-\s+)?uses:\s*actions\/cache(?:\/restore)?@/m.test(text))
      .map(({ line: at, text }) => ({
        line: at,
        id: field(text, 'id'),
        key: lineOf(text, 'key'),
        sdks: SDKS.filter((sdk) => text.includes(`${PACKAGES.get(sdk)}/`)),
      }));
    for (const cache of caches) {
      if (cache.sdks.length > 1) {
        errors.push(
          `${name}:${cache.line}: one cache step holds both SDK packages; give each its own, keyed by its pin`,
        );
      }
      if (cache.sdks.includes('printer-sdk') && !cache.key.startsWith(PRINTERS_CACHE_KEY)) {
        errors.push(
          `${name}:${cache.line}: the mb-printer-sdk package's cache key must start with ${PRINTERS_CACHE_KEY}, ` +
            'the printers-only build, so that no full module cached under the same pin is restored',
        );
      }
      for (const sdk of cache.sdks) {
        const own = `steps.sdk.outputs.${sdk}`;
        const others = SDKS.filter((other) => other !== sdk).map((other) => `steps.sdk.outputs.${other}`);
        if (!cache.key.includes(own) || others.some((other) => cache.key.includes(other))) {
          errors.push(`${name}:${cache.line}: the mb-${sdk} package's cache key must name its pin, ${own}, alone`);
        }
      }
    }
    const builds = (sdk) =>
      jobSteps.filter(
        ({ text }) => field(text, 'working-directory') === PACKAGES.get(sdk) && /\bnpm run build\b/.test(text),
      );
    if (builds('printer-sdk').length && !builds('studio-sdk').length) {
      errors.push(
        `${name}: job ${job.name} builds the mb-printer-sdk package but not the mb-studio-sdk one ` +
          `(npm run build in ${PACKAGES.get('studio-sdk')})`,
      );
    }
    for (const sdk of SDKS) {
      for (const step of builds(sdk)) {
        const expected = BUILD_SCRIPTS.get(sdk);
        if (buildScripts(step.text).some((script) => script !== expected)) {
          errors.push(`${name}:${step.line}: the mb-${sdk} package must be built with npm run ${expected}`);
        }
        for (const [, id] of lineOf(step.text, 'if').matchAll(/\bsteps\.(\w+)\.outputs\.cache-hit\b/g)) {
          if (!caches.some((cache) => cache.id === id && cache.sdks.includes(sdk))) {
            errors.push(
              `${name}:${step.line}: the mb-${sdk} package build is skipped by ${id}, which does not cache it`,
            );
          }
        }
      }
    }
    // A Rust toolchain skipped on a cache hit must be installed when any package cache misses, or the build of
    // the missed package runs without Rust.
    const packageCaches = caches.filter((cache) => cache.sdks.length && cache.id);
    for (const step of jobSteps.filter(({ text }) => /^\s*(?:-\s+)?uses:\s*dtolnay\/rust-toolchain@/m.test(text))) {
      const condition = lineOf(step.text, 'if');
      if (!/\.outputs\.cache-hit\b/.test(condition)) continue;
      for (const cache of packageCaches) {
        if (!condition.includes(`steps.${cache.id}.outputs.cache-hit`)) {
          errors.push(
            `${name}:${step.line}: the Rust toolchain is skipped on a cache hit, so its if: must name ${cache.id}, ` +
              `the mb-${cache.sdks[0]} package cache, as well`,
          );
        }
      }
    }
    // npm's cache follows every package lock the job installs from.
    for (const step of jobSteps.filter(({ text }) => /^\s*(?:-\s+)?uses:\s*actions\/setup-node@/m.test(text))) {
      if (!/cache-dependency-path:/.test(step.text)) continue;
      for (const sdk of SDKS.filter((value) => builds(value).length)) {
        const lock = `${PACKAGES.get(sdk)}/package-lock.json`;
        if (!step.text.includes(lock)) {
          errors.push(`${name}:${step.line}: setup-node's cache-dependency-path must list ${lock}`);
        }
      }
    }
  }
}

// The service release builds the image through scripts/build-public-editor.sh, which archives each sibling
// checkout into the Docker context and passes each SDK's commit; the Dockerfile builds both packages from it.
/** A file of the repository, or an error naming it when it is missing. */
async function source(file) {
  try {
    return await readFile(new URL(file, root), 'utf8');
  } catch {
    errors.push(`${file} is missing`);
    return '';
  }
}
const publicEditor = await source('scripts/build-public-editor.sh');
const repos = /^\s*for repo in ([\w -]+); do/m.exec(publicEditor)?.[1].trim().split(/\s+/) ?? [];
for (const repo of ['mb-studio', 'mb-printer-sdk', 'mb-studio-sdk', 'mb-ui']) {
  if (!repos.includes(repo)) errors.push(`scripts/build-public-editor.sh: its for repo in list must include ${repo}`);
}
for (const required of ['--build-arg "MB_SDK_GIT_COMMIT=', '--build-arg "MB_STUDIO_SDK_GIT_COMMIT=']) {
  if (!publicEditor.includes(required)) errors.push(`scripts/build-public-editor.sh: missing ${required}`);
}
const dockerfile = await source('Dockerfile');
for (const [sdk, directory] of PACKAGES) {
  for (const required of [`COPY mb-${sdk} ./mb-${sdk}`, `WORKDIR /workspace/${directory}`]) {
    if (!dockerfile.includes(required)) errors.push(`Dockerfile: missing ${required}`);
  }
  // The first RUN after the package's WORKDIR builds it, with the package's own build script.
  const after = dockerfile.split(`WORKDIR /workspace/${directory}\n`)[1] ?? '';
  const run = /^RUN\b(?:.*\\\n)*.*$/m.exec(after)?.[0] ?? '';
  const expected = BUILD_SCRIPTS.get(sdk);
  const scripts = buildScripts(run);
  if (after && (!scripts.length || scripts.some((script) => script !== expected))) {
    errors.push(`Dockerfile: the RUN after WORKDIR /workspace/${directory} must run npm run ${expected}`);
  }
}
for (const required of ['ARG MB_SDK_GIT_COMMIT', 'ARG MB_STUDIO_SDK_GIT_COMMIT']) {
  if (!dockerfile.includes(required)) errors.push(`Dockerfile: missing ${required}`);
}

const service = workflows.get('service-release.yml');
for (const required of [
  "ref: '${{ steps.sdk.outputs.ui }}'",
  'bash mb-studio/scripts/build-public-editor.sh',
  'bash mb-studio/scripts/smoke-public-editor.sh',
  'environment: production',
  'cosign verify',
  '-a environment=staging',
  '$STAGING/__release',
  'cosign sign --yes -a environment=production',
]) {
  if (!service.includes(required)) errors.push(`service-release.yml: missing ${required}`);
}

const release = workflows.get('release.yml');
for (const required of [
  'contents: write',
  'id-token: write',
  'attestations: write',
  'https://registry.npmjs.org',
  'release:candidate',
  'attest-build-provenance',
]) {
  if (!release.includes(required)) errors.push(`release.yml: missing ${required}`);
}

const deploy = workflows.get('deploy-pages.yml');
for (const required of ['pages: write', 'id-token: write', 'artifact.tar', 'name: github-pages', 'deploy-pages']) {
  if (!deploy.includes(required)) errors.push(`deploy-pages.yml: missing ${required}`);
}

if (errors.length) throw new Error(errors.join('\n'));
console.log(
  `${files.length} workflow files satisfy SPDX, pinned-action, SDK pin, registry, provenance, and Pages policy`,
);
