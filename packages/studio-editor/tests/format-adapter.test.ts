// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Engine, EngineCall, EngineError, ImportedContent } from '../src/engine/engine.js';
import type {
  ContentAdapter,
  ExportAdapter,
  ExportingAdapter,
  ExportMethod,
  ExportOptions,
  ExportResult,
  Fidelity,
  FontAdapter,
  FontImportResult,
  FormatAdapter,
  FormatContext,
  FormatRegistry,
  ImportMethod,
  ImportResult,
  OpenMethod,
  OpenResult,
  ReadingAdapter,
} from '../src/formats/format-adapter.js';
import type { Font, Sha256, Story, StudioDocument, Swatch } from '../src/model/generated.js';

/**
 * The format adapter contract of E1-10 (src/formats/format-adapter.ts). The fakes below declare an adapter of each
 * fidelity, the font adapter and an export-only adapter; `npm run check` compiles them, together with the
 * `expectTypeOf` assertions and the `@ts-expect-error` lines, which fail the check if the contract stops refusing
 * what they write. At run time the fakes run once against a stub engine.
 */

const hash: Sha256 = 'a'.repeat(64);
const document: StudioDocument = {
  format: 'makersbrain.studio',
  version: 6,
  id: 'doc',
  title: 'Label',
  createdAt: '2026-12-21T00:00:00Z',
  modifiedAt: '2026-12-21T00:00:00Z',
  pages: [{ id: 'page', size: { width: 50_000, height: 30_000 }, elements: [] }],
  resources: [{ sha256: hash, mediaType: 'image/png', byteLength: 3 }],
  outputs: [{ id: 'pdf', name: 'PDF', kind: 'pdf', colour: { space: 'srgb' } }],
};
const bytes = new Uint8Array([1, 2, 3]);
const notices: EngineError[] = [];
const placedImage: ImportedContent = {
  pages: [
    {
      sourcePage: 1,
      size: { width: 20_000, height: 10_000 },
      elements: [
        {
          id: 'image',
          type: 'image',
          resource: hash,
          transform: { x: 0, y: 0, width: 20_000, height: 10_000 },
        },
      ],
    },
  ],
  resources: [{ resource: { sha256: hash, mediaType: 'image/png', byteLength: 3 }, bytes }],
};

/** `editable`: the flat native format, which opens a whole document and exports one. */
const mbsJson: ContentAdapter = {
  id: 'mbs-json',
  extensions: ['mbs.json'],
  mimeTypes: ['application/json'],
  fidelity: 'editable',
  runsIn: 'main',
  sniff: (head) => new TextDecoder().decode(head).includes('"makersbrain.studio"'),
  async open(file, _options, context) {
    const json = new Uint8Array(await file.arrayBuffer());
    const result = await context.engine.validate(json, { container: 'flat' }, context);
    if (!result.valid) throw result.errors[0];
    return { document: result.document, blobs: new Map([[hash, new Blob([bytes])]]), fidelity: 'editable', notices };
  },
  async export(source, blobs) {
    // A flat file carries every resource's bytes inline, as `dataBase64` (rule 7 of `schema/studio-v6.md`).
    const resources = await Promise.all(
      (source.resources ?? []).map(async (resource) => {
        const blob = blobs.get(resource.sha256);
        if (!blob) throw { version: 1, code: 'resource.missing', message: 'A resource has no bytes.' } as EngineError;
        const data = new Uint8Array(await blob.arrayBuffer());
        return { ...resource, dataBase64: btoa(String.fromCharCode(...data)) };
      }),
    );
    const text = JSON.stringify({ ...source, resources });
    return {
      name: `${source.title}.mbs.json`,
      mediaType: 'application/json',
      bytes: new TextEncoder().encode(text),
      notices,
    };
  },
};

/** `placed`: an image kept whole, placed on the current page. */
const image: ContentAdapter = {
  id: 'image',
  extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'],
  mimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'],
  fidelity: 'placed',
  runsIn: 'main',
  import: () => Promise.resolve({ ...placedImage, fidelity: 'placed', notices }),
};

/** `raster`: a PDF page drawn at a resolution, as `importFirstPdfPage` does today, through the engine. */
const pdf: ContentAdapter = {
  id: 'pdf',
  extensions: ['pdf'],
  mimeTypes: ['application/pdf'],
  fidelity: 'raster',
  runsIn: 'render-wasm',
  async import(file, options, context) {
    const content = await context.engine.importPdf(
      new Uint8Array(await file.arrayBuffer()),
      { dpi: options.dpi ?? 300, pages: options.pages ?? [1] },
      context,
    );
    return { ...content, fidelity: 'raster', notices };
  },
  async export(source, _blobs, options, context) {
    const data = await context.engine.export(source, { format: 'pdf', profile: options.profile ?? 'pdf' }, context);
    return { name: 'label.pdf', mediaType: 'application/pdf', bytes: data, notices };
  },
};

/** `raster`, reached by id only: the La Poste stamps of a PDF, one page each. */
const laposte: ContentAdapter = {
  id: 'laposte',
  extensions: ['pdf'],
  mimeTypes: ['application/pdf'],
  explicit: true,
  fidelity: 'raster',
  runsIn: 'render-wasm',
  readOptionsSchema: { type: 'object', required: ['format', 'stamps'] },
  open: () => Promise.resolve({ document, blobs: new Map(), fidelity: 'raster', notices }),
};

/** The font adapter: faces, no content, no fidelity. */
const font: FontAdapter = {
  id: 'font',
  extensions: ['woff2', 'woff', 'ttf', 'otf', 'ttc'],
  mimeTypes: ['font/woff2', 'font/woff', 'font/ttf', 'font/otf', 'font/collection'],
  runsIn: 'main',
  import: () =>
    Promise.resolve({
      fonts: [{ id: 'font', family: 'Inter', weight: 400, style: 'normal', source: { resource: hash } }],
      resources: [{ resource: { sha256: hash, mediaType: 'font/woff2', byteLength: 3 }, bytes }],
      notices,
    }),
};

/** Export only. */
const png: ExportAdapter = {
  id: 'png',
  extensions: ['png'],
  mimeTypes: ['image/png'],
  runsIn: 'render-wasm',
  optionsSchema: { type: 'object', properties: { dpi: { type: 'integer' } } },
  async export(source, _blobs, options, context) {
    const data = await context.engine.export(
      source,
      { format: 'png', profile: options.profile ?? 'pdf', ...(options.dpi ? { dpi: options.dpi } : {}) },
      context,
    );
    return { name: 'label.png', mediaType: 'image/png', bytes: data, notices };
  },
};

// @ts-expect-error A content adapter must say how faithfully it reads.
const noFidelity: ContentAdapter = { ...image, fidelity: undefined };
// @ts-expect-error A content adapter opens or imports.
const readsNothing: ContentAdapter = { id: 'x', extensions: [], mimeTypes: [], runsIn: 'main', fidelity: 'raster' };
// @ts-expect-error An adapter that only exports has no fidelity.
const exportWithFidelity: FormatAdapter = {
  id: 'x',
  extensions: [],
  mimeTypes: [],
  runsIn: 'main',
  fidelity: 'raster',
  export: () => Promise.resolve({ name: 'x', mediaType: 'x', bytes, notices }),
};
const fontThatOpens: FontAdapter = {
  ...font,
  // @ts-expect-error The font adapter places no content and opens no document.
  open: () => Promise.resolve({ document, blobs: new Map(), fidelity: 'editable', notices }),
};
const documentAlone: ContentAdapter = {
  ...mbsJson,
  // @ts-expect-error `open` returns the structure and its blobs by hash, not the document alone (plan 3.7, P7).
  open: () => Promise.resolve(document),
};

const adapters: FormatAdapter[] = [mbsJson, image, pdf, laposte, font, png];
const fidelities = [mbsJson.fidelity, image.fidelity, pdf.fidelity] as const;

describe('FormatAdapter types', () => {
  it('declares an adapter of each fidelity, the font adapter and an export-only adapter', () => {
    expectTypeOf<Fidelity>().toEqualTypeOf<'editable' | 'placed' | 'raster'>();
    expectTypeOf<FormatAdapter>().toEqualTypeOf<ContentAdapter | FontAdapter | ExportAdapter>();
    expectTypeOf<ReadingAdapter>().toEqualTypeOf<ContentAdapter | FontAdapter>();
    expectTypeOf<FormatAdapter['id']>().toEqualTypeOf<string>();
    expect([...new Set(fidelities)].sort()).toEqual(['editable', 'placed', 'raster']);
    expect(adapters.map((adapter) => adapter.id)).toEqual(['mbs-json', 'image', 'pdf', 'laposte', 'font', 'png']);
    expect([noFidelity, readsNothing, exportWithFidelity, fontThatOpens, documentAlone]).toHaveLength(5);
  });

  it('opens a document as its structure and its resources as blobs by hash', () => {
    expectTypeOf<OpenResult['document']>().toEqualTypeOf<StudioDocument>();
    expectTypeOf<OpenResult['blobs']>().toEqualTypeOf<ReadonlyMap<Sha256, Blob>>();
    expectTypeOf<OpenMethod>().returns.toEqualTypeOf<Promise<OpenResult>>();
    expectTypeOf<ImportMethod>().returns.toEqualTypeOf<Promise<ImportResult>>();
    expectTypeOf<NonNullable<ContentAdapter['open']>>().toEqualTypeOf<OpenMethod>();
    expectTypeOf<ImportResult>().toMatchTypeOf<ImportedContent>();
    expectTypeOf<FontAdapter['import']>().returns.toEqualTypeOf<Promise<FontImportResult>>();
    expectTypeOf<ExportAdapter['export']>().toEqualTypeOf<ExportMethod>();
    expectTypeOf<ExportMethod>().parameter(1).toEqualTypeOf<ReadonlyMap<Sha256, Blob>>();
    expectTypeOf<ExportMethod>().returns.toEqualTypeOf<Promise<ExportResult>>();
    expectTypeOf<ReturnType<FormatRegistry['exporters']>>().toEqualTypeOf<ExportingAdapter[]>();
    expectTypeOf<ExportingAdapter['export']>().toEqualTypeOf<ExportMethod>();
  });

  it('imports the stories, fonts and swatches of editable content', () => {
    expectTypeOf<ImportResult['stories']>().toEqualTypeOf<Story[] | undefined>();
    expectTypeOf<ImportResult['fonts']>().toEqualTypeOf<Font[] | undefined>();
    expectTypeOf<ImportResult['swatches']>().toEqualTypeOf<Swatch[] | undefined>();
  });

  it('hands adapters the engine and the call options of engine.ts', () => {
    expectTypeOf<FormatContext['engine']>().toEqualTypeOf<Engine>();
    expectTypeOf<FormatContext>().toMatchTypeOf<EngineCall>();
    expectTypeOf<ExportOptions['profile']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<FormatRegistry['match']>().toBeCallableWith(new File([], 'a.svg'), 'import');
    expectTypeOf<FormatRegistry['export']>().returns.toEqualTypeOf<Promise<ExportResult>>();
  });
});

describe('FormatAdapter fakes', () => {
  const engine = {
    validate: () => Promise.resolve({ valid: true, document }),
    importPdf: () => Promise.resolve(placedImage),
    export: () => Promise.resolve(bytes),
  } as unknown as Engine;
  const context: FormatContext = { engine, signal: new AbortController().signal };
  const file = (name: string, type: string) => new File([bytes], name, { type });

  it('run against a stub engine', async () => {
    const opened = await mbsJson.open!(file('a.mbs.json', 'application/json'), {}, context);
    expect(opened.document).toBe(document);
    expect(opened.blobs.get(hash)?.size).toBe(3);
    expect((await pdf.import!(file('a.pdf', 'application/pdf'), { dpi: 203 }, context)).fidelity).toBe('raster');
    expect((await image.import!(file('a.png', 'image/png'), {}, context)).pages[0].elements[0].type).toBe('image');
    expect((await font.import(file('a.woff2', 'font/woff2'), {}, context)).fonts[0].source).toEqual({ resource: hash });
    expect((await png.export(document, new Map(), { dpi: 300 }, context)).bytes).toBe(bytes);
    const flat = await mbsJson.export!(document, opened.blobs, {}, context);
    const written = JSON.parse(new TextDecoder().decode(flat.bytes)) as StudioDocument;
    expect(written.resources?.[0].dataBase64).toBe(btoa(String.fromCharCode(...bytes)));
    await expect(mbsJson.export!(document, new Map(), {}, context)).rejects.toMatchObject({ code: 'resource.missing' });
    expect(
      (
        await laposte.open!(
          file('a.pdf', 'application/pdf'),
          { settings: { format: 'L24A', stamps: [{ sourcePage: 1, slot: 0 }] } },
          context,
        )
      ).fidelity,
    ).toBe('raster');
  });
});
