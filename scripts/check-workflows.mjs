// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks the workflows' policy: SPDX headers, actions pinned by commit, the SDK and UI pins, and the steps the
// release, service release and Pages workflows must keep. scripts/check-workflows.test.mjs proves the pin rules.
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

/** Every `actions/checkout` step of a workflow, with the repository, path and ref it names. */
function checkouts(workflow) {
  const lines = workflow.split('\n');
  const indentOf = (line) => line.search(/\S/);
  const steps = [];
  lines.forEach((line, index) => {
    if (!/^\s*(?:-\s+)?uses:\s*actions\/checkout@/.test(line)) return;
    // The step starts at its list dash: this line, or the nearest one above it at a smaller indent.
    let start = index;
    while (start > 0 && !(/^\s*-\s/.test(lines[start]) && indentOf(lines[start]) <= indentOf(line))) start -= 1;
    const indent = indentOf(lines[start]);
    let end = start + 1;
    while (end < lines.length && (!lines[end].trim() || indentOf(lines[end]) > indent)) end += 1;
    const text = lines.slice(start, end).join('\n');
    const field = (key) =>
      new RegExp(`(?:^|[\\s{,])${key}:\\s*('[^']*'|"[^"]*"|[^\\s,}#]+)`, 'm')
        .exec(text)?.[1]
        .replace(/^(['"])(.*)\1$/, '$2');
    steps.push({ line: start + 1, repository: field('repository'), path: field('path'), ref: field('ref') });
  });
  return steps;
}

// Building against an SDK's moving main makes an editor run fail whenever a change spans repositories and the
// SDK half has not landed yet, so every workflow that checks out an SDK checks out both, each at its pin, and
// checks the pins against each SDK's main. A step that reads, writes or compares a pin may name the SDK itself
// (`.github/printer-sdk-ref`) or loop over the names (`for dep in printer-sdk studio-sdk ui; do`, then
// `.github/$dep-ref`).
for (const [name, workflow] of workflows) {
  const loops = [...workflow.matchAll(/\bfor (\w+) in ([\w -]+); do\b/g)].map(([, variable, list]) => ({
    variable,
    items: list.trim().split(/\s+/),
  }));
  const names = (sdk, text) =>
    workflow.includes(text(sdk)) ||
    loops.some(({ variable, items }) => items.includes(sdk) && workflow.includes(text(`$${variable}`)));
  const compares = (sdk) =>
    names(sdk, (value) => `repos/MakersBrain/mb-${value}/compare/main...`) ||
    loops.some(
      ({ variable, items }) =>
        items.includes(sdk) &&
        workflow.includes(`repo=mb-$${variable}`) &&
        workflow.includes('repos/MakersBrain/$repo/compare/main...'),
    );
  const steps = checkouts(workflow);
  const checksOut = SDKS.filter((sdk) =>
    steps.some(
      ({ repository, path }) => repository === `MakersBrain/mb-${sdk}` && !path?.startsWith('cli-integration/'),
    ),
  );
  if (!checksOut.length) continue;
  for (const sdk of SDKS) {
    const pin = `.github/${sdk}-ref`;
    const expected = `\${{ steps.sdk.outputs.${sdk} }}`;
    if (!checksOut.includes(sdk)) {
      errors.push(`${name}: checks out ${checksOut.map((other) => `mb-${other}`).join(' and ')} but not mb-${sdk}`);
      continue;
    }
    for (const step of steps.filter(({ repository }) => repository === `MakersBrain/mb-${sdk}`)) {
      // The printer CLI builds against its own SDK pin (its .github/sdk-ref), checked out under cli-integration/.
      if (step.path?.startsWith('cli-integration/')) continue;
      if (step.ref !== expected) {
        errors.push(
          `${name}:${step.line}: the mb-${sdk} checkout must use ref: '${expected}', the commit pinned in ${pin}` +
            (step.ref ? `, not ${step.ref}` : ''),
        );
      }
    }
    if (!names(sdk, (value) => `.github/${value}-ref`) || !names(sdk, (value) => `"${value}=`)) {
      errors.push(`${name}: the sdk step must read ${pin} into the ${sdk} output`);
    }
    if (!compares(sdk)) {
      errors.push(`${name}: the commit in ${pin} must be checked against mb-${sdk} main (compare/main...)`);
    }
  }
}

const service = workflows.get('service-release.yml');
for (const required of [
  "ref: '${{ steps.sdk.outputs.ui }}'",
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
