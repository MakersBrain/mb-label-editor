// SPDX-License-Identifier: AGPL-3.0-or-later
// Proves the SDK pin rules of scripts/check-workflows.mjs (story E2-17): each case copies the script, the
// workflows and the pins into a scratch folder, breaks one thing and expects `npm run check:workflows` to fail.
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
        new RegExp(`${name}: checks out .* but not mb-${sdk}`),
      );
    });
  }
}

test('fails when a workflow does not compare the Studio SDK pin with its main', () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/deploy-pages.yml', (text) =>
        text.replace('for sdk in printer-sdk studio-sdk; do', 'for sdk in printer-sdk; do'),
      ),
    ),
    /deploy-pages\.yml: the commit in \.github\/studio-sdk-ref must be checked against mb-studio-sdk main/,
  );
});

test("fails when the service release's loop leaves an SDK out", () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/service-release.yml', (text) =>
        text.replace('for dep in printer-sdk studio-sdk ui; do', 'for dep in studio-sdk ui; do'),
      ),
    ),
    /service-release\.yml: the sdk step must read \.github\/printer-sdk-ref/,
  );
});

test('fails when a job reads a pin into another output', () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/release.yml', (text) => text.replace('echo "studio-sdk=', 'echo "studio=')),
    ),
    /release\.yml: the sdk step must read \.github\/studio-sdk-ref into the studio-sdk output/,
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

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
