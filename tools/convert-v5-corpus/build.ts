// SPDX-License-Identifier: AGPL-3.0-or-later
// Builds the v5 corpus of story E1-11 (docs/stories/e1-v6-schema.md) with today's editor code.
//
//   npm run generate:v5-corpus -- --out <dir>   # write the corpus into <dir>, normally
//                                                # ../mb-studio-sdk/tools/convert-v5/fixtures/v5
//   npm run check:v5-corpus                      # fail if the SDK's committed copy is stale
//
// For every corpus file <name> it writes:
// - <name>.mbs.json, the v5 file: a synthetic document saved with `serializeDocument`, or one of the
//   four known files of Appendix A copied as it is;
// - <name>.editor.json, the document `parseDocument` reads back from it, without the id and times the
//   editor invents when the file has none (`completeEditorMetadata`, editor-metadata.ts:200-202);
// - <name>.thermal-input.json, what the editor sends to the SDK to print it: `toThermalDocument` of that
//   document (sdk-document.ts:118), as printer-sdk-adapter.ts does for printing, PNG and PDF.
//
// Both modes first check that every file opens and saves back unchanged and that the corpus covers the
// v5 schema and the editor state (coverage.ts, checklist.ts). The schemas are read with
// `git show <sdk-ref>:<path>` from the sibling mb-studio-sdk checkout, where <sdk-ref> is .github/studio-sdk-ref;
// MB_STUDIO_SDK_DIR points at another clone and `--sdk-ref <commit>` at another commit. The check mode
// compares the files with tools/convert-v5/fixtures/v5 at that commit, byte for byte.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument, serializeDocument } from '../../packages/studio-editor/src/formats/files.js';
import { documentsEqual, type LabelDocument } from '../../packages/studio-editor/src/model/model.js';
import { toThermalDocument } from '../../packages/studio-editor/src/engine/sdk-document.js';
import { decodeEditorMetadata } from '../../packages/studio-editor/src/engine/editor-metadata.js';
import { continuousSettings, isResolvedLabelDocument } from '../../packages/studio-editor/src/core/continuous.js';
import { resolveContinuousDocument } from '../../packages/studio-editor/src/output/continuous-media.js';
import { boxMeasurement, KNOWN_FILES, syntheticCorpus } from './corpus.js';
import { gaps, observe, renderExtensionsShape, schemaShape, typeShape, type Gap, type Seen } from './coverage.js';
import { checklist, type CorpusFile } from './checklist.js';

const root = new URL('../../', import.meta.url);
const SDK_CORPUS = 'tools/convert-v5/fixtures/v5';
const SUFFIXES = ['.mbs.json', '.editor.json', '.thermal-input.json'];
/** Stand-ins for the id and times the editor invents for a file without them; only the editor state carries them. */
const INVENTED = {
  id: 'editor-invented-id',
  createdAt: '1970-01-01T00:00:00.000Z',
  modifiedAt: '1970-01-01T00:00:00.000Z',
};
/** Enum values no corpus file can hold, with the reason. */
const EXEMPT = new Map([
  ['$.version=4', 'the corpus is v5: the editor writes version 5 (sdk-document.ts:326) and opens nothing else (:418)'],
  ['$.elements[text].fontStyle=normal', 'the editor writes fontStyle only when it is italic (sdk-document.ts:252)'],
  ['$.elements[text].underline=false', 'the editor writes underline only when it is true (sdk-document.ts:253)'],
  [
    '$.elements[svg].constraints.preserveAspect=false',
    'the editor always keeps the aspect of an SVG it prints (sdk-document.ts:98-111)',
  ],
  [
    'editor:state.elements{}.fitToBox=false',
    'the editor state holds fitToBox only when it is true (editor-metadata.ts:182)',
  ],
  [
    'extensions.makersbrain.render:images{}.invert=false',
    'the editor writes invert only when it is true (sdk-document.ts:628-631)',
  ],
]);
/**
 * Known files that today's editor changes on their first save, and the only fields it may change. Both come
 * from files the editor did not write: a contain-fit image gains the `aspect` constraint the saved
 * `preserveAspect` reads back as (sdk-document.ts:98-111, :642), and an image without a dither gains the
 * `auto` dither the editor writes for printing (:635-638), read back as the image's own (:437, :448).
 * The editor prints the file the same before and after: `toThermalDocument` writes both already.
 */
const FIRST_SAVE_CHANGES: Record<string, string[]> = {
  'product-label': ['elements[1].constraints', 'elements[1].dither'],
};

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const check = args.includes('--check');
const out = option('--out');
if (!check && !out) {
  console.error('Usage: build.ts --out <dir> | --check [--sdk-ref <commit>]');
  process.exit(2);
}
const sdkDir = process.env.MB_STUDIO_SDK_DIR ?? fileURLToPath(new URL('../mb-studio-sdk/', root));
const sdkRef = option('--sdk-ref') ?? readFileSync(new URL('.github/studio-sdk-ref', root), 'utf8').trim();
const git = (...command: string[]) =>
  execFileSync('git', ['-C', sdkDir, ...command], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1 << 28,
  });
function atSdk(path: string): string {
  try {
    return git('show', `${sdkRef}:${path}`);
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Cannot read ${path} at ${sdkRef} from ${sdkDir}: ${reason}`, { cause: error });
  }
}

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
/** The paths where two documents differ, `modifiedAt` and undefined fields ignored as `documentsEqual` does. */
function differences(a: unknown, b: unknown, path = ''): string[] {
  if (documentsEqual({ value: a } as never, { value: b } as never)) return [];
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return [path];
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter((key) => key !== 'modifiedAt');
  const at = (key: string) => (Array.isArray(a) ? `${path}[${key}]` : path ? `${path}.${key}` : key);
  return keys.flatMap((key) => differences(left[key], right[key], at(key)));
}
/** Saves as the editor does; a fit-content label is resolved first, as the editor resolves it before saving. */
function save(document: LabelDocument): string {
  const ready =
    document.media.shape === 'continuous' &&
    continuousSettings(document).lengthMode === 'fit-content' &&
    !isResolvedLabelDocument(document)
      ? resolveContinuousDocument(document, boxMeasurement(document)).document
      : document;
  return serializeDocument(ready);
}

interface Built extends CorpusFile {
  files: Map<string, string>;
}
const problems: string[] = [];
const sources = [
  ...syntheticCorpus().map(({ name, document }) => ({ name, text: save(document), synthetic: true })),
  ...KNOWN_FILES.map(({ name, path }) => ({ name, text: readFileSync(new URL(path, root), 'utf8'), synthetic: false })),
];
const corpus: Built[] = sources.map(({ name, text, synthetic }) => {
  const sdk = JSON.parse(text) as Record<string, unknown>;
  const editor = parseDocument(text);
  // Opens and saves back unchanged: the editor's own equality, and for synthetic files the same bytes.
  const again = save(editor);
  const reopened = parseDocument(again);
  if (!documentsEqual(editor, reopened)) {
    const changed = differences(editor, reopened);
    const allowed = FIRST_SAVE_CHANGES[name] ?? [];
    if (changed.sort().join() !== [...allowed].sort().join())
      problems.push(`${name}: saving it changes ${changed.join(', ')}`);
    // A file the first save changed must then be stable.
    if (!documentsEqual(reopened, parseDocument(save(reopened)))) problems.push(`${name}: a second save changes it`);
  } else if (FIRST_SAVE_CHANGES[name]) problems.push(`${name}: no longer changes on its first save`);
  if (synthetic && again !== text) problems.push(`${name}: a second save changes the bytes`);
  const saved = decodeEditorMetadata(
    (sdk.extensions as Record<string, unknown> | undefined)?.['makersbrain.editor:state'],
  );
  const invented = (['id', 'createdAt', 'modifiedAt'] as const).filter((key) => saved[key] === undefined);
  const view: Partial<LabelDocument> = { ...editor };
  for (const key of invented) delete view[key];
  const printed = { ...editor, ...Object.fromEntries(invented.map((key) => [key, INVENTED[key]])) };
  return {
    name,
    sdk,
    editor,
    files: new Map([
      [`${name}.mbs.json`, text],
      [`${name}.editor.json`, json(view)],
      [`${name}.thermal-input.json`, json(toThermalDocument(printed))],
    ]),
  };
});

// Coverage: the v5 schema at the pinned SDK commit, the editor state's declared type, the render extensions.
const schema = schemaShape(JSON.parse(atSdk('schema/mb-label-v5.schema.json')));
const editorState = typeShape(new URL('packages/studio-editor/src/engine/editor-metadata.ts', root), 'EditorMetadata');
const renderExtensions = renderExtensionsShape();
const v6Id = new RegExp(JSON.parse(atSdk('schema/studio-v6.schema.json')).$defs.id.pattern);
const seen: Seen = new Map();
const unknown = new Set<string>();
for (const file of corpus) {
  observe(schema, file.sdk, '$', file.name, seen, unknown);
  const extensions = (file.sdk.extensions ?? {}) as Record<string, unknown>;
  if (extensions['makersbrain.editor:state'] !== undefined)
    observe(editorState, extensions['makersbrain.editor:state'], 'editor:state', file.name, seen, unknown);
  const rendering = Object.fromEntries(
    Object.entries(extensions).filter(([key]) => key.startsWith('makersbrain.render:')),
  );
  observe(renderExtensions, rendering, 'extensions', file.name, seen, unknown);
}
const missing: Gap[] = [
  ...gaps(schema, '$', seen, EXEMPT),
  ...gaps(editorState, 'editor:state', seen, EXEMPT),
  ...gaps(renderExtensions, 'extensions', seen, EXEMPT),
];
for (const gap of missing) problems.push(`coverage: no corpus file has ${gap.missing} at ${gap.path}`);
for (const path of unknown) problems.push(`coverage: ${path} is in a corpus file but not in the schema or type`);
for (const { item, holds } of checklist(v6Id))
  if (!holds(corpus)) problems.push(`checklist: no corpus file has ${item}`);

const fileCount = corpus.length;
const pathCount = seen.size;
if (problems.length) {
  for (const problem of problems) console.error(problem);
  console.error(`${problems.length} problem(s) in the v5 corpus of ${fileCount} files.`);
  process.exit(1);
}

const outputs = new Map(corpus.flatMap((file) => [...file.files]));
if (check) {
  let listing: string[];
  try {
    listing = git('ls-tree', '--name-only', `${sdkRef}:${SDK_CORPUS}`).split('\n').filter(Boolean);
  } catch (error) {
    console.error(
      `The SDK at ${sdkRef} has no ${SDK_CORPUS}: ${(error as { stderr?: string }).stderr?.trim() ?? error}\n` +
        'Write the corpus with npm run generate:v5-corpus -- --out <sdk>/' +
        SDK_CORPUS +
        ', merge it in the SDK, then run npm run sdk:pin -- studio.',
    );
    process.exit(1);
  }
  const committed = listing.filter((name) => SUFFIXES.some((suffix) => name.endsWith(suffix)));
  const stale = [
    ...[...outputs]
      .filter(([name, text]) => !committed.includes(name) || atSdk(`${SDK_CORPUS}/${name}`) !== text)
      .map(([name]) => name),
    ...committed.filter((name) => !outputs.has(name)).map((name) => `${name} (no longer generated)`),
  ];
  if (stale.length) {
    console.error(`The corpus in mb-studio-sdk ${SDK_CORPUS} at ${sdkRef} is stale:\n  ${stale.join('\n  ')}`);
    console.error(
      'Regenerate it with npm run generate:v5-corpus -- --out <sdk>/' + SDK_CORPUS + ' and commit it there.',
    );
    process.exit(1);
  }
  console.log(`v5 corpus: ${fileCount} files cover ${pathCount} paths and match the SDK at ${sdkRef}.`);
} else {
  const dir = out!;
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir))
    if (SUFFIXES.some((suffix) => name.endsWith(suffix)) && !outputs.has(name)) rmSync(join(dir, name));
  for (const [name, text] of outputs) writeFileSync(join(dir, name), text);
  console.log(`v5 corpus: wrote ${outputs.size} files for ${fileCount} corpus files (${pathCount} paths) to ${dir}.`);
}
