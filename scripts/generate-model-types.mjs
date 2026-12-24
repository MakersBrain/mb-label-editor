// SPDX-License-Identifier: AGPL-3.0-or-later
// Generates the Studio v6 document types from the schema at the pinned Studio SDK commit.
//
//   npm run generate:model-types        # write packages/studio-editor/src/model/generated.ts
//   npm run check:model-types           # fail if that file is stale, without writing it
//
// The schema is read with `git show <sdk-ref>:schema/studio-v6.schema.json` from the sibling
// mb-studio-sdk checkout, where <sdk-ref> is .github/studio-sdk-ref, so the result depends on the pin and
// not on whatever the sibling has checked out. MB_STUDIO_SDK_DIR points at another clone.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { compile } from 'json-schema-to-typescript';
import * as prettier from 'prettier';

const root = new URL('../', import.meta.url);
const sdk = process.env.MB_STUDIO_SDK_DIR ?? fileURLToPath(new URL('../mb-studio-sdk/', root));
const output = fileURLToPath(new URL('packages/studio-editor/src/model/generated.ts', root));
const schemaPath = 'schema/studio-v6.schema.json';
const check = process.argv.includes('--check');

const ref = (await readFile(new URL('.github/studio-sdk-ref', root), 'utf8')).trim();
let text;
try {
  text = execFileSync('git', ['-C', sdk, 'show', `${ref}:${schemaPath}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch (error) {
  console.error(
    `Cannot read ${schemaPath} at ${ref} from ${sdk}: ${error.stderr?.trim() || error.message}\n` +
      'Clone mb-studio-sdk beside this repository and fetch the commit in .github/studio-sdk-ref.',
  );
  process.exit(1);
}
const schema = JSON.parse(text);

// Keywords whose value maps names to schemas: a key in such a map is a name, never a keyword.
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);

/** The schema of property `name` in an `allOf` entry, following a local `$ref`. */
function propertyOf(entry, name) {
  const target = entry.$ref
    ? entry.$ref
        .replace(/^#\//, '')
        .split('/')
        .reduce((node, key) => node?.[key], schema)
    : entry;
  return target?.properties?.[name];
}

/**
 * Shapes the schema for the generator without changing what a valid document looks like:
 * - `if`/`then`/`else` only add rules on top of the shape; left in, they turn into `[k: string]: unknown`.
 *   An `allOf` entry that held nothing else is dropped with them. A property of that name stays.
 * - A `required` beside an `allOf` names properties the generator cannot see, so it leaves them optional
 *   (a story's `defaults` would lose `font` and `size`). It moves into an `allOf` entry of its own that
 *   repeats those properties' schemas.
 * - An item count turns an array into a tuple, which `map` and `filter` cannot return. Only a fixed count
 *   stays a tuple (path values, CMYK, Lab, and the empty `Z` values); other counts are left to validation.
 * - A `$ref` with sibling keywords makes the generator copy the target under a new name (`Stroke1`) or
 *   intersect it with the default's type (`Permille & number`). The `default` goes; a `description` stays
 *   for the doc comment, with the reference moved into an `allOf` so the named type is kept.
 */
function normalise(node, isMap = false) {
  if (Array.isArray(node)) return node.map((entry) => normalise(entry));
  if (node === null || typeof node !== 'object') return node;
  const result = {};
  for (const [key, value] of Object.entries(node)) {
    if (isMap) {
      result[key] = normalise(value);
      continue;
    }
    if (key === 'if' || key === 'then' || key === 'else') continue;
    result[key] = normalise(value, SCHEMA_MAPS.has(key));
  }
  if (isMap) return result;
  if (Array.isArray(result.allOf)) {
    result.allOf = result.allOf.filter((entry) => Object.keys(entry).length > 0);
    if (result.allOf.length === 0) delete result.allOf;
  }
  if (Array.isArray(result.allOf) && Array.isArray(result.required) && !result.properties) {
    const properties = {};
    for (const name of result.required) {
      const found = result.allOf.map((entry) => propertyOf(entry, name)).find(Boolean);
      if (!found) throw new Error(`required property ${name} is in none of the allOf entries`);
      // The shape only: the description is the optional property's, such as "Absent: the default font".
      const shape = { ...found };
      delete shape.description;
      properties[name] = normalise(shape);
    }
    result.allOf.push({ type: 'object', required: result.required, properties });
    delete result.required;
  }
  if (result.type === 'array' && result.minItems !== result.maxItems && result.maxItems !== 0) {
    delete result.minItems;
    delete result.maxItems;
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
 * From: mb-studio-sdk ${ref}:${schemaPath} (the commit in .github/studio-sdk-ref)
 * Generator: scripts/generate-model-types.mjs with json-schema-to-typescript ${generatorVersion}
 *
 * The types carry the shape the schema describes, not every rule of it. The rules JSON Schema expresses
 * but TypeScript cannot (string patterns and formats, numeric ranges and integers, string lengths, item
 * counts other than a fixed one, unique items, the extension key pattern, the output profile's if/then
 * rules) and the document rules of E1-05 are checked by validation, not by the compiler. A \`oneOf\` whose
 * alternatives share no tag is a plain union, not an exclusive one: a font source with both a resource and
 * a builtin name, or a sheet with both a preset and kind grid, compiles. A value of these types is not a
 * valid document until it has been validated.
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
      `${relative} is stale: it does not match ${schemaPath} at mb-studio-sdk ${ref}. ` +
        'Run npm run generate:model-types and commit the result.',
    );
    process.exit(1);
  }
  console.log(`${relative} matches ${schemaPath} at mb-studio-sdk ${ref}`);
} else if (current === formatted) {
  console.log(`${relative} is up to date`);
} else {
  await writeFile(output, formatted);
  console.log(`Wrote ${relative} from ${schemaPath} at mb-studio-sdk ${ref}`);
}
