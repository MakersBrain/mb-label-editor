// SPDX-License-Identifier: AGPL-3.0-or-later
// Loads every Playwright spec without running one, so a spec that cannot load fails in the static job instead of
// leaving the browser jobs with nothing to run. `npm run check` does not type-check tests/browser, and a spec that
// imports a name its package no longer exports fails only when Playwright loads it: Playwright then lists no test of
// any file. This runs `playwright test --list` and fails unless it succeeds and lists a test in each spec file.
//
//   npm run check:browser-specs
import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// The visual spec is listed only in CI or with VISUAL=1 (playwright.config.ts); list it here too.
const env = { ...process.env, VISUAL: '1' };
let output;
try {
  output = execFileSync('npx', ['playwright', 'test', '--list'], { cwd: root, env, encoding: 'utf8', stdio: 'pipe' });
} catch (error) {
  process.stderr.write(`${error.stdout ?? ''}${error.stderr ?? ''}`);
  console.error('Playwright could not load the browser specs.');
  process.exit(1);
}
const specs = (await readdir(new URL('../tests/browser/', import.meta.url))).filter((name) =>
  name.endsWith('.spec.ts'),
);
const listed = new Set([...output.matchAll(/^\s+\[[^\]]+\] › ([^:]+\.spec\.ts):\d+:\d+ › /gm)].map(([, file]) => file));
const missing = specs.filter((spec) => !listed.has(spec));
if (missing.length) {
  console.error(`Playwright listed no test in ${missing.join(', ')}.`);
  process.exit(1);
}
console.log(`${output.trim().split('\n').at(-1)} (every spec in tests/browser loads)`);
