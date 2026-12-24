// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The colour PNG a print shop takes: the page with its bleed, at a print resolution, without guides or marks.
 *
 * The printer SDK draws grey dots for thermal printers, so the browser draws this image, from the SVG export. The
 * export's plain `<text>` neither wraps nor shrinks, so text is set here as the canvas sets it (`text-fit.ts`), in HTML
 * at the canvas's own scale: lines break where the designer saw them break. An SVG drawn as an image sees none of the
 * page's faces, so the ones the text uses travel inside it.
 */
import { CANVAS_PX_PER_MM } from '../../core/geometry/canvas-geometry.js';
import { elementRuns, resolveRun } from '../../core/text/text-runs.js';
import { exportSvg } from '../../formats/svg-export.js';
import type { Bounds, FontResource, LabelDocument, TextElement } from '../../model/model.js';
import { createTextFit, RUNS_BODY, runStyle, textBoxStyle } from './text-fit.js';

/** What print shops ask for at the final size. */
const PRINT_DPI = 300;
/** The largest canvas Chromium and Firefox both allocate, on a side and in all. */
const MAX_SIDE = 16_384;
const MAX_PIXELS = 268_435_456;
const pxPerMm = CANVAS_PX_PER_MM;

type TextFit = ReturnType<typeof createTextFit>;
let sharedFit: TextFit | undefined;

export interface PrintImage {
  bytes: Uint8Array;
  /** Size in pixels, bleed included. */
  width: number;
  height: number;
  dpi: number;
}

/** The page of a document prepared for output, bleed included, as a PNG at `dpi` (300 when absent). */
export async function exportPrintPng(source: LabelDocument, options: { dpi?: number } = {}): Promise<PrintImage> {
  const dpi = options.dpi ?? PRINT_DPI;
  const bleed = Math.max(0, source.media.bleedMm ?? 0);
  const width = Math.max(1, Math.round(((source.media.width + bleed * 2) / 25.4) * dpi));
  const height = Math.max(1, Math.round(((source.media.height + bleed * 2) / 25.4) * dpi));
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS)
    throw new Error(`This page is too large for a PNG at ${dpi} DPI (${width} × ${height} pixels).`);
  // Shared, so each face is registered with the page once however often a design is exported.
  const fit = (sharedFit ??= createTextFit({ record: () => undefined }));
  await fit.registerFonts(source.fonts, () => {});
  const image = new Image();
  // A data URL: Chromium refuses to read back a canvas that drew HTML text from a blob URL.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(printImageSvg(source, fit))}`;
  try {
    await image.decode();
  } catch (cause) {
    throw new Error('The browser could not draw this design.', { cause });
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser could not allocate the image.');
  context.drawImage(image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The browser could not write the image.');
  return { bytes: withResolution(new Uint8Array(await blob.arrayBuffer()), dpi), width, height, dpi };
}

/** The SVG behind the image. */
export function printImageSvg(source: LabelDocument, fit: TextFit): string {
  // Registration marks are for cutters; a print shop would print them.
  const page = { ...source, media: { ...source.media, registrationMarks: false } };
  return new TextDecoder().decode(
    exportSvg(page, {
      bleed: source.media.bleedMm,
      css: usedFonts(source).map(fontFace).join(''),
      text: (element, box) => textMarkup(element, box, fit),
    }),
  );
}

function textMarkup(element: TextElement, box: Bounds, fit: TextFit): string {
  const width = box.width * pxPerMm;
  const height = box.height * pxPerMm;
  const styled = !!element.runs?.length;
  const runs = elementRuns(element);
  const scale = styled ? fit.runsFit(element, runs) : 1;
  const content = styled
    ? runs.map((run) => `<span style="${escape(runStyle(element, run, scale))}">${escape(run.text)}</span>`).join('')
    : escape(element.text);
  // The canvas insets text by its element's 1 px border, which decides where lines break.
  const outer = `box-sizing:border-box;width:${width}px;height:${height}px;padding:1px`;
  const inner = `box-sizing:border-box;width:100%;height:100%;${textBoxStyle(element)}`;
  const body = `width:100%;min-width:0;color:black;${fit.textStyle(element)}${styled ? RUNS_BODY : ''}`;
  return (
    `<g transform="translate(${box.x} ${box.y}) scale(${1 / pxPerMm})">` +
    `<foreignObject width="${width}" height="${height}" style="overflow:visible">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="${outer}"><div style="${escape(inner)}">` +
    `<div style="${escape(body)}">${content}</div></div></div></foreignObject></g>`
  );
}

/** The embedded faces of the families the text names, so an unused face does not weigh the image down. */
function usedFonts(source: LabelDocument): FontResource[] {
  const families = new Set(
    source.elements.flatMap((element) =>
      element.type === 'text'
        ? [element.fontFamily, ...elementRuns(element).map((run) => resolveRun(element, run).fontFamily)]
        : [],
    ),
  );
  return source.fonts.filter((font) => families.has(font.family));
}
function fontFace(font: FontResource): string {
  const family = JSON.stringify(font.family).replace(/</g, '\\3c ').replace(/&/g, '\\26 ');
  return `@font-face{font-family:${family};font-weight:${font.weight};font-style:${font.style};src:url(data:${font.mimeType};base64,${font.data})}`;
}
/** XML text and attribute values. Drops the control characters XML cannot hold, which would void the whole image. */
function escape(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(
      /[&<>"]/g,
      (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character] ?? character,
    );
}

/** Writes the resolution into a PNG (its `pHYs` chunk), so layout programs place it at its physical size. */
export function withResolution(png: Uint8Array, dpi: number): Uint8Array {
  // After the signature (8 bytes) and the header chunk (25), where every encoder's `pHYs` may go.
  const at = 33;
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  const perMetre = Math.round(dpi / 0.0254);
  view.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);
  view.setUint32(8, perMetre);
  view.setUint32(12, perMetre);
  chunk[16] = 1;
  view.setUint32(17, crc32(chunk.subarray(4, 17)));
  const result = new Uint8Array(png.length + chunk.length);
  result.set(png.subarray(0, at));
  result.set(chunk, at);
  result.set(png.subarray(at), at + chunk.length);
  return result;
}
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
