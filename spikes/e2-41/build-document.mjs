// SPDX-License-Identifier: AGPL-3.0-or-later
// Story E2-41: builds the 200-page v6 document from mb-studio-sdk's fixtures/v6/valid/leaflet-a5.json and checks it
// with the Studio module's validate (Node build), as a flat file and, without the font's data, as a package's
// document.json. Run in the web dev shell:
//   node build-document.mjs <mb-studio-sdk checkout> <out dir>
// Writes <out>/leaflet-200.flat.json and <out>/leaflet-200.package.json and prints one JSON line with their sizes,
// SHA-256 and counts. The output is deterministic.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [sdkArgument, out] = process.argv.slice(2);
if (!sdkArgument || !out) throw new Error('usage: node build-document.mjs <mb-studio-sdk> <out dir>');
const sdk = resolve(sdkArgument);
const leaflet = JSON.parse(readFileSync(`${sdk}/fixtures/v6/valid/leaflet-a5.json`, 'utf8'));
const PAGES = 200;

// The fields that hold the id of a page, element, zone or story, which each copy of a page renames. Swatch, font,
// resource and output ids are the document's and stay shared.
const RENAMED = new Set(['id', 'story', 'zone', 'element', 'cloneOf']);
const renamed = (value, suffix) => {
  if (Array.isArray(value)) return value.map((item) => renamed(item, suffix));
  if (value === null || typeof value !== 'object') return value;
  const copy = {};
  for (const [key, item] of Object.entries(value)) {
    if (RENAMED.has(key) && typeof item === 'string') copy[key] = `${item}-${suffix}`;
    else if (key === 'children' && Array.isArray(item)) copy[key] = item.map((child) => `${child}-${suffix}`);
    else copy[key] = renamed(item, suffix);
  }
  return copy;
};

const copies = PAGES / leaflet.pages.length;
const pages = [];
const stories = [];
for (let index = 0; index < copies; index++) {
  const suffix = String(index + 1).padStart(3, '0');
  for (const page of leaflet.pages) {
    const copy = renamed(page, suffix);
    copy.name = `${page.name} ${index + 1}`;
    pages.push(copy);
  }
  for (const story of leaflet.stories) {
    const copy = renamed(story, suffix);
    // A story without runs gets its copy's number, so the copies differ; runs must join to the text (rule 4).
    if (!copy.runs) copy.text = `${copy.text} ${index + 1}`;
    stories.push(copy);
  }
}
const flat = { ...leaflet, id: `${leaflet.id}-200`, title: `${leaflet.title} (200 pages)`, pages, stories };
const pkg = { ...flat, resources: flat.resources.map(({ dataBase64, ...resource }) => resource) };

const require = createRequire(import.meta.url);
const studio = require(`${sdk}/crates/mb-studio-wasm/pkg/node/mb_studio_wasm.cjs`);
mkdirSync(out, { recursive: true });
const report = { pages: pages.length, stories: stories.length };
report.elements = pages.reduce((sum, page) => sum + page.elements.length, 0);
report.textFrames = pages.reduce((sum, page) => sum + page.elements.filter((e) => e.type === 'text').length, 0);
for (const [name, document, container] of [
  ['flat', flat, 'flat'],
  ['package', pkg, 'package'],
]) {
  const text = JSON.stringify(document);
  const bytes = new TextEncoder().encode(text);
  const result = JSON.parse(studio.validate(bytes, JSON.stringify({ container })));
  if (!result.valid) throw new Error(`${name}: refused ${JSON.stringify(result.errors.slice(0, 5))}`);
  writeFileSync(`${out}/leaflet-200.${name}.json`, text);
  report[name] = {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    valid: result.valid,
    resultBytes: Buffer.byteLength(JSON.stringify(result.document)),
  };
}
console.log(JSON.stringify(report));
