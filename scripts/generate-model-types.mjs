// SPDX-License-Identifier: AGPL-3.0-or-later
// Generates the Studio v6 document types from the schema at the pinned SDK commit.
//
//   npm run generate:model-types        # write packages/studio-editor/src/model/generated.ts
//   npm run check:model-types           # fail if that file is stale, without writing it
//
// The schema is read with `git show <sdk-ref>:schema/studio-v6.schema.json` from the sibling
// mb-printer-sdk checkout, where <sdk-ref> is .github/sdk-ref, so the result depends on the pin and
// not on whatever the sibling has checked out. MB_PRINTER_SDK_DIR points at another clone.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { compile } from 'json-schema-to-typescript';
import * as prettier from 'prettier';

const root = new URL('../', import.meta.url);
const sdk = process.env.MB_PRINTER_SDK_DIR ?? fileURLToPath(new URL('../mb-printer-sdk/', root));
const output = fileURLToPath(new URL('packages/studio-editor/src/model/generated.ts', root));
const schemaPath = 'schema/studio-v6.schema.json';
const check = process.argv.includes('--check');

const ref = (await readFile(new URL('.github/sdk-ref', root), 'utf8')).trim();
let text;
try {
  text = execFileSync('git', ['-C', sdk, 'show', `${ref}:${schemaPath}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch (error) {
  console.error(
    `Cannot read ${schemaPath} at ${ref} from ${sdk}: ${error.stderr?.trim() || error.message}\n` +
      'Clone mb-printer-sdk beside this repository and fetch the commit in .github/sdk-ref.',
  );
  process.exit(1);
}
const schema = JSON.parse(text);

/**
 * Shapes the schema for the generator without changing what a valid document looks like:
 * - `if`/`then`/`else` only add rules on top of the shape; left in, they turn into `[k: string]: unknown`.
 *   An `allOf` entry that held nothing else is dropped with them.
 * - A `$ref` with sibling keywords makes the generator copy the target under a new name (`Stroke1`) or
 *   intersect it with the default's type (`Permille & number`). The `default` goes; a `description` stays
 *   for the doc comment, with the reference moved into an `allOf` so the named type is kept.
 */
function normalise(node) {
  if (Array.isArray(node)) return node.map(normalise);
  if (node === null || typeof node !== 'object') return node;
  const result = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'if' || key === 'then' || key === 'else') continue;
    result[key] = normalise(value);
  }
  if (Array.isArray(result.allOf)) {
    result.allOf = result.allOf.filter((entry) => Object.keys(entry).length > 0);
    if (result.allOf.length === 0) delete result.allOf;
  }
  if (result.$ref && Object.keys(result).length > 1) {
    const { $ref, ...annotations } = result;
    delete annotations.default;
    return Object.keys(annotations).length === 0 ? { $ref } : { ...annotations, allOf: [{ $ref }] };
  }
  return result;
}

const normalised = normalise(schema);
// The generator names the root after its title; the editor's name for it is StudioDocument.
normalised.title = 'StudioDocument';
// Extension values belong to other programs: any JSON value, under a namespaced key the schema checks.
normalised.properties.extensions.tsType = 'Record<string, unknown>';

const { version: generatorVersion } = JSON.parse(
  await readFile(new URL('node_modules/json-schema-to-typescript/package.json', root), 'utf8'),
);
const banner = `// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Studio document v6 types: generated, do not edit. Run \`npm run generate:model-types\`.
 *
 * Schema: ${schema.$id}
 * From: mb-printer-sdk ${ref}:${schemaPath} (the commit in .github/sdk-ref)
 * Generator: scripts/generate-model-types.mjs with json-schema-to-typescript ${generatorVersion}
 *
 * The types carry the shape the schema describes, not every rule of it. The rules JSON Schema expresses
 * but TypeScript cannot (string patterns and formats, numeric ranges and integers, lengths and item limits,
 * unique items, the extension key pattern, the output profile's if/then rules) and the document rules of
 * E1-05 are checked by validation, not by the compiler. A value of these types is not a valid document
 * until it has been validated.
 */`;

const generated = await compile(normalised, 'StudioDocument', {
  additionalProperties: false,
  bannerComment: banner,
  format: false,
});
const options = await prettier.resolveConfig(output);
const formatted = await prettier.format(generated, { ...options, filepath: output });

let current = null;
try {
  current = await readFile(output, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const relative = 'packages/studio-editor/src/model/generated.ts';
if (check) {
  if (current !== formatted) {
    console.error(
      `${relative} is stale: it does not match ${schemaPath} at mb-printer-sdk ${ref}. ` +
        'Run npm run generate:model-types and commit the result.',
    );
    process.exit(1);
  }
  console.log(`${relative} matches ${schemaPath} at mb-printer-sdk ${ref}`);
} else if (current === formatted) {
  console.log(`${relative} is up to date`);
} else {
  await writeFile(output, formatted);
  console.log(`Wrote ${relative} from ${schemaPath} at mb-printer-sdk ${ref}`);
}
