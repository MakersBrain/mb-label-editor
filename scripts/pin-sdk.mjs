// SPDX-License-Identifier: AGPL-3.0-or-later
// Records the SDK commits this repository builds against, one pin per SDK:
// .github/printer-sdk-ref for mb-printer-sdk and .github/studio-sdk-ref for mb-studio-sdk.
//
//   npm run sdk:pin                         # both, at whatever ../mb-printer-sdk and ../mb-studio-sdk have on main
//   npm run sdk:pin -- printer              # one of them at its main
//   npm run sdk:pin -- studio <commit>      # one of them at an explicit commit
//
// Each commit has to be on its SDK's origin/main, so a change spanning repositories lands in the SDK
// first and the editor then follows it. With no name, nothing is written unless both commits pass.
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const SDKS = ['printer', 'studio'];
const usage = 'Usage: npm run sdk:pin [-- printer|studio [<commit>]]';

const [name, requested, ...extra] = process.argv.slice(2);
if (extra.length || (name !== undefined && !SDKS.includes(name))) {
  console.error(usage);
  process.exit(2);
}

const pins = [];
for (const sdk of name ? [name] : SDKS) {
  const repo = `mb-${sdk}-sdk`;
  const dir = fileURLToPath(new URL(`../${repo}/`, root));
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  const wanted = requested ?? 'main';
  let commit;
  try {
    commit = git('rev-parse', '--verify', '--end-of-options', `${wanted}^{commit}`);
  } catch {
    console.error(`Cannot read ${wanted} from ${dir}. Clone ${repo} beside this repository.`);
    process.exit(1);
  }
  try {
    git('merge-base', '--is-ancestor', commit, 'origin/main');
  } catch {
    console.error(`${commit} is not on ${repo} origin/main. Merge the SDK change first.`);
    process.exit(1);
  }
  pins.push({ repo, file: `.github/${sdk}-sdk-ref`, commit });
}

for (const { repo, file, commit } of pins) {
  await writeFile(new URL(file, root), `${commit}\n`);
  console.log(`Pinned ${repo} to ${commit} in ${file}`);
}
