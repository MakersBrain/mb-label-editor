// SPDX-License-Identifier: AGPL-3.0-or-later
// Proves the SDK pin rules (story E2-17) and the SDK package rules (stories E2-44 and E2-18) of
// scripts/check-workflows.mjs:
// each case copies the script, the workflows, the pins, scripts/build-public-editor.sh and the Dockerfile into a
// scratch folder, breaks one thing and expects `npm run check:workflows` to fail.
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

/**
 * A copy of the script, the workflows, the pins, the public editor build script and the Dockerfile, changed by
 * `edit`, and the result of checking it.
 */
function check(edit = () => {}) {
  const dir = join(scratch, String((count += 1)));
  for (const file of ['scripts/check-workflows.mjs', 'scripts/build-public-editor.sh', 'Dockerfile']) {
    cpSync(join(root, file), join(dir, file));
  }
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

// The printer CLI builds against both SDKs at its own pins (story E2-23), each read by the browser job's cli_sdk step.
for (const [sdk, output] of [
  ['printer-sdk', 'ref'],
  ['studio-sdk', 'studio-ref'],
]) {
  test(`allows the printer CLI's own mb-${sdk} checkout under cli-integration/ at the CLI's pin`, () => {
    const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
    const ref = `'\${{ steps.cli_sdk.outputs.${output} }}'`;
    assert.ok(
      ci.includes(`path: cli-integration/mb-${sdk}\n          ref: ${ref}`),
      `cli-integration/mb-${sdk} at ${ref}`,
    );
    fails(
      check(({ rewrite }) =>
        rewrite('.github/workflows/ci.yml', (text) =>
          text.replace(`path: cli-integration/mb-${sdk}`, `path: mb-${sdk}-cli`),
        ),
      ),
      new RegExp(
        `ci\\.yml:\\d+: the mb-${sdk} checkout must use .*, not \\$\\{\\{ steps\\.cli_sdk\\.outputs\\.${output} \\}\\}`,
      ),
    );
  });

  test(`fails when the CLI's mb-${sdk} checkout leaves the CLI's pin`, () => {
    fails(
      check(({ rewrite }) =>
        rewrite('.github/workflows/ci.yml', (text) =>
          text.replace(
            `path: cli-integration/mb-${sdk}\n          ref: '\${{ steps.cli_sdk.outputs.${output} }}'`,
            `path: cli-integration/mb-${sdk}\n          ref: main`,
          ),
        ),
      ),
      new RegExp(`ci\\.yml:\\d+: the CLI's mb-${sdk} checkout must use ref: `),
    );
  });

  test(`fails when the CLI cache key does not name the CLI's mb-${sdk} pin`, () => {
    fails(
      check(({ rewrite }) =>
        rewrite('.github/workflows/ci.yml', (text) =>
          // Only the key has the output after a dash; the checkouts quote it.
          text.replace(`-\${{ steps.cli_sdk.outputs.${output} }}`, ''),
        ),
      ),
      new RegExp(`ci\\.yml:\\d+: the CLI cache key must name \\$\\{\\{ steps\\.cli_sdk\\.outputs\\.${output} \\}\\}`),
    );
  });

  test(`fails when the cli_sdk step does not read the CLI's .github/${sdk}-ref`, () => {
    fails(
      check(({ rewrite }) =>
        rewrite('.github/workflows/ci.yml', (text) => text.replace(`echo "${output}=`, `echo "other-${output}=`)),
      ),
      new RegExp(`its id: cli_sdk step must read the CLI's \\.github/${sdk}-ref into the ${output} output`),
    );
  });
}

test("fails when the browser job falls back to the CLI's old .github/sdk-ref", () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/ci.yml', (text) =>
        text.replace(
          "printer=$(tr -d '[:space:]' < .github/printer-sdk-ref)",
          'f=.github/printer-sdk-ref; [ -f "$f" ] || f=.github/sdk-ref\n          printer=$(tr -d \'[:space:]\' < "$f")',
        ),
      ),
    ),
    /reads the CLI's \.github\/sdk-ref/,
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

// Story E2-18: every build of the printer package is the printers-only one, cached under a key that names it.
for (const [name, jobNames] of Object.entries(BUILDERS)) {
  test(`fails when ${name} builds the full printer package`, () => {
    const result = check(({ rewrite }) =>
      rewrite(`.github/workflows/${name}`, (text) => text.replaceAll('npm run build:printers', 'npm run build')),
    );
    fails(result, new RegExp(`${name}:\\d+: the mb-printer-sdk package must be built with npm run build:printers`));
    assert.equal(result.stderr.match(/package must be built with/g)?.length, jobNames.length, result.stderr);
  });
}

test('fails when ci.yml builds the Studio package with the printers-only script', () => {
  fails(
    check(({ rewrite }) =>
      rewrite('.github/workflows/ci.yml', (text) =>
        text.replace(
          `npm ci && npm run build\n        ${STUDIO_BUILD}`,
          `npm ci && npm run build:printers\n        ${STUDIO_BUILD}`,
        ),
      ),
    ),
    /ci\.yml:\d+: the mb-studio-sdk package must be built with npm run build$/m,
  );
});

test("fails when ci.yml caches the printers-only package under the full build's key", () => {
  const result = check(({ rewrite }) =>
    rewrite('.github/workflows/ci.yml', (text) => text.replaceAll('key: sdk-wasm-printers-v1-', 'key: sdk-wasm-v1-')),
  );
  fails(result, /ci\.yml:\d+: the mb-printer-sdk package's cache key must start with sdk-wasm-printers-v1-/);
  assert.equal(result.stderr.match(/cache key must start with/g)?.length, 3, result.stderr);
});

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

test("fails when ci.yml installs Rust on the printer package's cache miss alone", () => {
  const result = check(({ rewrite }) =>
    rewrite('.github/workflows/ci.yml', (text) =>
      text.replaceAll(
        "if: steps.sdk_wasm.outputs.cache-hit != 'true' || steps.studio_wasm.outputs.cache-hit != 'true'",
        "if: steps.sdk_wasm.outputs.cache-hit != 'true'",
      ),
    ),
  );
  fails(result, /ci\.yml:\d+: the Rust toolchain is skipped on a cache hit, so its if: must name studio_wasm/);
  // The static and engines jobs skip Rust on a cache hit; the browser job always installs it for the CLI.
  assert.equal(result.stderr.match(/the Rust toolchain is skipped/g)?.length, 2, result.stderr);
});

test("fails when ci.yml's npm cache leaves out the Studio package lock", () => {
  const result = check(({ rewrite }) =>
    rewrite('.github/workflows/ci.yml', (text) =>
      text.replaceAll('            mb-studio-sdk/crates/mb-studio-wasm/package-lock.json\n', ''),
    ),
  );
  fails(
    result,
    /ci\.yml:\d+: setup-node's cache-dependency-path must list mb-studio-sdk\/crates\/mb-studio-wasm\/package-lock\.json/,
  );
  assert.equal(result.stderr.match(/cache-dependency-path must list/g)?.length, 3, result.stderr);
});

// The service release builds both packages in the Dockerfile, through scripts/build-public-editor.sh.
for (const [what, file, change, message] of [
  [
    'the service release does not run scripts/build-public-editor.sh',
    '.github/workflows/service-release.yml',
    (text) => text.replace('bash mb-studio/scripts/build-public-editor.sh', 'bash mb-studio/scripts/other.sh'),
    /service-release\.yml: missing bash mb-studio\/scripts\/build-public-editor\.sh/,
  ],
  [
    'scripts/build-public-editor.sh does not archive mb-studio-sdk',
    'scripts/build-public-editor.sh',
    (text) =>
      text.replace(
        'for repo in mb-studio mb-printer-sdk mb-studio-sdk mb-ui; do',
        'for repo in mb-studio mb-printer-sdk mb-ui; do',
      ),
    /scripts\/build-public-editor\.sh: its for repo in list must include mb-studio-sdk/,
  ],
  [
    'scripts/build-public-editor.sh does not pass the Studio SDK commit',
    'scripts/build-public-editor.sh',
    (text) => text.replace(/^ *--build-arg "MB_STUDIO_SDK_GIT_COMMIT=.*\n/m, ''),
    /scripts\/build-public-editor\.sh: missing --build-arg "MB_STUDIO_SDK_GIT_COMMIT=/,
  ],
  [
    'the Dockerfile does not copy mb-studio-sdk',
    'Dockerfile',
    (text) => text.replace('COPY mb-studio-sdk ./mb-studio-sdk\n', ''),
    /Dockerfile: missing COPY mb-studio-sdk \.\/mb-studio-sdk/,
  ],
  [
    'the Dockerfile does not take MB_STUDIO_SDK_GIT_COMMIT',
    'Dockerfile',
    (text) => text.replace(/^ARG MB_STUDIO_SDK_GIT_COMMIT=\n/m, ''),
    /Dockerfile: missing ARG MB_STUDIO_SDK_GIT_COMMIT/,
  ],
  [
    'the Dockerfile has no Studio package WORKDIR',
    'Dockerfile',
    (text) =>
      text.replace('WORKDIR /workspace/mb-studio-sdk/crates/mb-studio-wasm\n', 'WORKDIR /workspace/mb-studio-sdk\n'),
    /Dockerfile: missing WORKDIR \/workspace\/mb-studio-sdk\/crates\/mb-studio-wasm/,
  ],
  [
    'the Dockerfile does not build the Studio package after its WORKDIR',
    'Dockerfile',
    (text) => {
      const at = text.indexOf('WORKDIR /workspace/mb-studio-sdk/crates/mb-studio-wasm\n');
      return text.slice(0, at) + text.slice(at).replace('&& npm run build', '&& npm run lint');
    },
    /Dockerfile: the RUN after WORKDIR \/workspace\/mb-studio-sdk\/crates\/mb-studio-wasm must run npm run build/,
  ],
  [
    'the Dockerfile builds the full printer package',
    'Dockerfile',
    (text) => text.replace('&& npm run build:printers', '&& npm run build'),
    /Dockerfile: the RUN after WORKDIR \/workspace\/mb-printer-sdk\/crates\/mb-printer-wasm must run npm run build:printers/,
  ],
]) {
  test(`fails when ${what}`, () => {
    fails(
      check(({ rewrite }) => rewrite(file, change)),
      message,
    );
  });
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
