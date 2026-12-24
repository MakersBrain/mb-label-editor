// SPDX-License-Identifier: AGPL-3.0-or-later
// Proves scripts/pin-sdk.mjs (story E2-17): each case copies the script into a scratch mb-studio beside two scratch
// SDK repositories, whose origin/main is a plain ref, and runs `npm run sdk:pin` there.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const script = fileURLToPath(new URL('pin-sdk.mjs', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'pin-sdk-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const OLD = { printer: 'a'.repeat(40), studio: 'b'.repeat(40) };
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};
let count = 0;

/**
 * A scratch workspace: mb-studio with the script and the old pins, and one repository per SDK in `sdks`. Each SDK
 * has two commits on origin/main, `merged` and `head`, and `ahead`, a commit on its local main only when `ahead`
 * names it.
 */
function workspace({ sdks = ['printer', 'studio'], ahead = [] } = {}) {
  const dir = join(scratch, String((count += 1)));
  const studio = join(dir, 'mb-studio');
  cpSync(script, join(studio, 'scripts/pin-sdk.mjs'));
  mkdirSync(join(studio, '.github'));
  for (const [sdk, commit] of Object.entries(OLD)) writeFileSync(join(studio, `.github/${sdk}-sdk-ref`), `${commit}\n`);
  const commits = {};
  for (const sdk of sdks) {
    const repo = join(dir, `mb-${sdk}-sdk`);
    const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env }).trim();
    mkdirSync(repo);
    git('init', '--quiet', '--initial-branch=main');
    const commit = (message) => {
      git('commit', '--quiet', '--allow-empty', '-m', message);
      return git('rev-parse', 'HEAD');
    };
    const merged = commit(`${sdk} merged`);
    const head = commit(`${sdk} head`);
    git('update-ref', 'refs/remotes/origin/main', head);
    commits[sdk] = { merged, head, ahead: ahead.includes(sdk) ? commit(`${sdk} unmerged`) : undefined };
  }
  const pin = (...args) => {
    const run = spawnSync(process.execPath, [join(studio, 'scripts/pin-sdk.mjs'), ...args], { encoding: 'utf8', env });
    return { status: run.status, stdout: run.stdout, stderr: run.stderr };
  };
  const pins = () =>
    Object.fromEntries(
      Object.keys(OLD).map((sdk) => [sdk, readFileSync(join(studio, `.github/${sdk}-sdk-ref`), 'utf8')]),
    );
  return { commits, pin, pins };
}

test('with no name, pins both SDKs to their main', () => {
  const { commits, pin, pins } = workspace();
  const result = pin();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(pins(), { printer: `${commits.printer.head}\n`, studio: `${commits.studio.head}\n` });
  assert.match(result.stdout, /Pinned mb-printer-sdk to [0-9a-f]{40} in \.github\/printer-sdk-ref/);
  assert.match(result.stdout, /Pinned mb-studio-sdk to [0-9a-f]{40} in \.github\/studio-sdk-ref/);
});

for (const sdk of ['printer', 'studio']) {
  const other = sdk === 'printer' ? 'studio' : 'printer';

  test(`pins ${sdk} alone to its main`, () => {
    const { commits, pin, pins } = workspace();
    const result = pin(sdk);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(pins()[sdk], `${commits[sdk].head}\n`);
    assert.equal(pins()[other], `${OLD[other]}\n`);
  });

  test(`pins ${sdk} alone to an explicit commit, short or full`, () => {
    const { commits, pin, pins } = workspace();
    const result = pin(sdk, commits[sdk].merged.slice(0, 12));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(pins()[sdk], `${commits[sdk].merged}\n`);
    assert.equal(pins()[other], `${OLD[other]}\n`);
  });

  test(`refuses a ${sdk} commit that is not on its origin/main`, () => {
    const { commits, pin, pins } = workspace({ ahead: [sdk] });
    const result = pin(sdk, commits[sdk].ahead);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`${commits[sdk].ahead} is not on mb-${sdk}-sdk origin/main`));
    assert.deepEqual(pins(), { printer: `${OLD.printer}\n`, studio: `${OLD.studio}\n` });
  });

  test(`with no name, writes neither pin when ${sdk}'s main is not on its origin/main`, () => {
    const { pin, pins } = workspace({ ahead: [sdk] });
    const result = pin();
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`is not on mb-${sdk}-sdk origin/main`));
    assert.deepEqual(pins(), { printer: `${OLD.printer}\n`, studio: `${OLD.studio}\n` });
  });

  test(`says to clone mb-${sdk}-sdk when it is missing`, () => {
    const { pin, pins } = workspace({ sdks: [other] });
    const result = pin();
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`Clone mb-${sdk}-sdk beside this repository`));
    assert.deepEqual(pins(), { printer: `${OLD.printer}\n`, studio: `${OLD.studio}\n` });
  });
}

test('refuses a commit without an SDK name, an unknown name and extra arguments', () => {
  const { commits, pin, pins } = workspace();
  for (const args of [[commits.printer.head], ['cli'], ['printer', commits.printer.head, 'extra']]) {
    const result = pin(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.match(result.stderr, /Usage: npm run sdk:pin/);
  }
  assert.deepEqual(pins(), { printer: `${OLD.printer}\n`, studio: `${OLD.studio}\n` });
});

test('refuses a revision that is not a commit', () => {
  const { pin } = workspace();
  const result = pin('studio', 'no-such-branch');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Cannot read no-such-branch from .*mb-studio-sdk/);
});
