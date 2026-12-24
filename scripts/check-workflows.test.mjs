// SPDX-License-Identifier: AGPL-3.0-or-later
// Proves the SDK pin rules (story E2-17) and the SDK package rules (story E2-44) of scripts/check-workflows.mjs:
// each case copies the script, the workflows and the pins into a scratch folder, breaks one thing and expects
// `npm run check:workflows` to fail.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'check-workflows-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const SDKS = ['printer-sdk', 'studio-sdk'];
const WORKFLOWS = ['ci.yml', 'deploy-pages.yml', 'release.yml', 'service-release.yml'];
let count = 0;

/** A copy of the script, the workflows and the pins, changed by `edit`, and the result of checking it. */
function check(edit = () => {}) {
  const dir = join(scratch, String((count += 1)));
  cpSync(join(root, 'scripts/check-workflows.mjs'), join(dir, 'scripts/check-workflows.mjs'));
  cpSync(join(root, '.github'), join(dir, '.github'), { recursive: true });
  edit({
    path: (name) => join(dir, name),
    rewrite(name, change) {
      const path = join(dir, name);
      const before = readFileSync(path, 'utf8');
      const text = change(before);
      assert.notEqual(text, before, `the case must change ${name}`);
      writeFileSync(path, text);
    },
  });
  const run = spawnSync(process.execPath, [join(dir, 'scripts/check-workflows.mjs')], { encoding: 'utf8' });
  return { status: run.status, stderr: run.stderr };
}

function fails(result, message) {
  assert.notEqual(result.status, 0, 'the check passed');
  assert.match(result.stderr, message);
}

test("the repository's workflows and pins pass", () => {
  const result = check();
  assert.equal(result.status, 0, result.stderr);
});

for (const sdk of SDKS) {
  const pin = `.github/${sdk}-ref`;

  test(`fails when ${pin} is missing`, () => {
    fails(
      check(({ path }) => rmSync(path(pin))),
      new RegExp(`${pin} is missing`),
    );
  });

  for (const [what, value] of [
    ['a short SHA', 'c20e38d\n'],
    ['a branch', 'main\n'],
    ['empty', ''],
  ]) {
    test(`fails when ${pin} is ${what}`, () => {
      fails(
        check(({ path }) => writeFileSync(path(pin), value)),
        new RegExp(`${pin} must be the full commit SHA`),
      );
    });
  }

  for (const name of WORKFLOWS) {
    const expected = `ref: '\${{ steps.sdk.outputs.${sdk} }}'`;

    test(`fails when ${name} checks out mb-${sdk} at another ref`, () => {
      fails(
        check(({ rewrite }) => rewrite(`.github/workflows/${name}`, (text) => text.replaceAll(expected, 'ref: main'))),
        new RegExp(`${name}:\\d+: the mb-${sdk} checkout must use .*, not main`),
      );
    });

    test(`fails when ${name} checks out mb-${sdk} without a ref`, () => {
      fails(
        check(({ rewrite }) =>
          rewrite(`.github/workflows/${name}`, (text) =>
            text.replaceAll(new RegExp(`^ *${escapeRegExp(expected)}\\n`, 'gm'), ''),
          ),
        ),
        new RegExp(`${name}:\\d+: the mb-${sdk} checkout must use`),
      );
    });

    test(`fails when ${name} does not check out mb-${sdk}`, () => {
      fails(
        check(({ rewrite }) =>
          rewrite(`.github/workflows/${name}`, (text) =>
            text.replaceAll(`repository: MakersBrain/mb-${sdk}`, 'repository: MakersBrain/mb-other'),
          ),
        ),
        new RegExp(`${name}: job [\\w-]+ checks out an SDK but not mb-${sdk}`),
      );
    });

    // ci.yml, deploy-pages.yml and release.yml compare both pins in one loop; the service release's pin loop
    // compares each name it reads.
    test(`fails when ${name} does not compare the mb-${sdk} pin with its main`, () => {
      const other = SDKS.find((value) => value !== sdk);
      fails(
        check(({ rewrite }) =>
          rewrite(`.github/workflows/${name}`, (text) =>
            name === 'service-release.yml'
              ? text.replace('compare/main...$ref', 'commits/$ref')
              : text.replace('for sdk in printer-sdk studio-sdk; do', `for sdk in ${other}; do`),
          ),
        ),
        new RegExp(`${name}: the commit in \\.github/${sdk}-ref must be checked against mb-${sdk} main`),
      );
    });
  }

  // An output the job's sdk step does not write is empty, and a checkout at ref: '' builds the SDK's main.
  for (const job of ['static', 'browser', 'engines']) {
    test(`fails when only ci.yml's ${job} job stops writing the ${sdk} output`, () => {
      const result = check(({ rewrite }) =>
        rewrite('.github/workflows/ci.yml', (text) => {
          const start = text.indexOf(`\n  ${job}:\n`);
          const end = text.indexOf('\n  # ', start + 1);
          const line = new RegExp(`^ *echo "${sdk}=.*\\n`, 'm');
          return text.slice(0, start) + text.slice(start, end).replace(line, '') + text.slice(end);
        }),
      );
      fails(
        result,
        new RegExp(`ci\\.yml: job ${job}: its id: sdk step must read \\.github/${sdk}-ref into the ${sdk} output`),
      );
      assert.equal(result.stderr.match(/its id: sdk step must read/g)?.length, 1, result.stderr);
    });
  }
}

test("fails when the service release's loop leaves an SDK out", () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/service-release.yml', (text) =>
        text.replace('for dep in printer-sdk studio-sdk ui; do', 'for dep in studio-sdk ui; do'),
      ),
    ),
    /service-release\.yml: job build: its id: sdk step must read \.github\/printer-sdk-ref/,
  );
});

test('fails when a job reads a pin into another output', () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/release.yml', (text) => text.replace('echo "studio-sdk=', 'echo "studio=')),
    ),
    /release\.yml: job publish: its id: sdk step must read \.github\/studio-sdk-ref into the studio-sdk output/,
  );
});

test("fails when a job's checkouts have no id: sdk step", () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/deploy-pages.yml', (text) => text.replace('- id: sdk', '- id: pins')),
    ),
    /deploy-pages\.yml: job deploy: its id: sdk step must read \.github\/printer-sdk-ref/,
  );
});

test('fails when the old .github/sdk-ref comes back', () => {
  fails(
    check(({ path }) => writeFileSync(path('.github/sdk-ref'), readFileSync(path('.github/printer-sdk-ref')))),
    /\.github\/sdk-ref was renamed/,
  );
});

test("allows the printer CLI's own SDK checkout under cli-integration/ at the CLI's pin", () => {
  const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /path: cli-integration\/mb-printer-sdk\n\s+ref: '\$\{\{ steps\.cli_sdk\.outputs\.ref \}\}'/);
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/ci.yml', (text) =>
        text.replace('path: cli-integration/mb-printer-sdk', 'path: mb-printer-sdk-cli'),
      ),
    ),
    /ci\.yml:\d+: the mb-printer-sdk checkout must use .*, not \$\{\{ steps\.cli_sdk\.outputs\.ref \}\}/,
  );
});

// Story E2-44: every job that builds the printer package builds the Studio package, each cached by its own pin.
const STUDIO_BUILD = 'working-directory: mb-studio-sdk/crates/mb-studio-wasm';
const BUILDERS = {
  'ci.yml': ['static', 'browser', 'engines'],
  'deploy-pages.yml': ['deploy'],
  'release.yml': ['publish'],
};

for (const [name, jobNames] of Object.entries(BUILDERS)) {
  test(`fails when ${name} builds the printer package but not the Studio one`, () => {
    const result = check(({ rewrite }) =>
      rewrite(`.github/workflows/${name}`, (text) => text.replaceAll(STUDIO_BUILD, 'working-directory: mb-studio-sdk')),
    );
    fails(
      result,
      new RegExp(`${name}: job ${jobNames[0]} builds the mb-printer-sdk package but not the mb-studio-sdk`),
    );
    assert.equal(result.stderr.match(/builds the mb-printer-sdk package but not/g)?.length, jobNames.length);
  });
}

for (const job of BUILDERS['ci.yml']) {
  test(`fails when only ci.yml's ${job} job stops building the Studio package`, () => {
    const result = check(({ rewrite }) =>
      rewrite('.github/workflows/ci.yml', (text) => {
        const start = text.indexOf(`\n  ${job}:\n`);
        const end = text.indexOf('\n  # ', start + 1);
        return (
          text.slice(0, start) + text.slice(start, end).replace(STUDIO_BUILD, 'working-directory: .') + text.slice(end)
        );
      }),
    );
    fails(result, new RegExp(`ci\\.yml: job ${job} builds the mb-printer-sdk package but not the mb-studio-sdk`));
    assert.equal(result.stderr.match(/builds the mb-printer-sdk package but not/g)?.length, 1, result.stderr);
  });
}

test("fails when ci.yml caches the Studio package under the printer SDK's pin", () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/ci.yml', (text) =>
        text.replaceAll(
          'studio-sdk-wasm-v1-${{ runner.os }}-${{ steps.sdk.outputs.studio-sdk }}',
          'studio-sdk-wasm-v1-${{ runner.os }}-${{ steps.sdk.outputs.printer-sdk }}',
        ),
      ),
    ),
    /ci\.yml:\d+: the mb-studio-sdk package's cache key must name its pin, steps\.sdk\.outputs\.studio-sdk, alone/,
  );
});

test('fails when ci.yml caches both packages in one step', () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/ci.yml', (text) =>
        text.replaceAll(
          '            mb-printer-sdk/crates/mb-printer-wasm/LICENSE\n',
          (line) => `${line}            mb-studio-sdk/crates/mb-studio-wasm/pkg\n`,
        ),
      ),
    ),
    /ci\.yml:\d+: one cache step holds both SDK packages/,
  );
});

test("fails when ci.yml skips the Studio build on the printer package's cache hit", () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/ci.yml', (text) =>
        text.replaceAll(
          "if: steps.studio_wasm.outputs.cache-hit != 'true'\n        run:",
          "if: steps.sdk_wasm.outputs.cache-hit != 'true'\n        run:",
        ),
      ),
    ),
    /ci\.yml:\d+: the mb-studio-sdk package build is skipped by sdk_wasm, which does not cache it/,
  );
});

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
