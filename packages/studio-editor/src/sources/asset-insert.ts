// SPDX-License-Identifier: AGPL-3.0-or-later
/** Turns what an asset source loads into an edit: a placed graphic, an applied font or an opened template. */
import { addFont, patchElement } from '../core/commands.js';
import { fromSdkDocument } from '../engine/sdk-document.js';
import { createAssetPlacement } from './asset-placement.js';
import { insertElement, insertPlacement } from '../core/insert.js';
import {
  uuid,
  type FontResource,
  type LabelDocument,
  type LabelElement,
  type Point,
  type Resource,
} from '../model/model.js';
import type { EditorPort } from '../core/editor-port.js';
import type { PrinterSdk } from '../engine/sdk-types.js';
import { visibleLabelArea } from '../core/view.js';
import type { AssetContent } from './types.js';

const decode = (data: string) => Uint8Array.from(atob(data), (character) => character.charCodeAt(0));

/** Width over height from the file itself: an SVG's viewBox or size, a PNG header, or the browser's decoder. */
export async function graphicAspect(resource: Resource): Promise<number> {
  try {
    const bytes = decode(resource.data);
    if (resource.mimeType === 'image/svg+xml') {
      const source = new TextDecoder().decode(bytes);
      const box = source.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
      const width = Number(box?.[1] ?? source.match(/<svg[^>]*\swidth\s*=\s*["']([\d.]+)/i)?.[1]);
      const height = Number(box?.[2] ?? source.match(/<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i)?.[1]);
      if (width > 0 && height > 0) return width / height;
    } else if (resource.mimeType === 'image/png' && bytes.length > 24) {
      const view = new DataView(bytes.buffer, bytes.byteOffset);
      const width = view.getUint32(16);
      const height = view.getUint32(20);
      if (width > 0 && height > 0) return width / height;
    } else if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: resource.mimeType }));
      const ratio = bitmap.width / bitmap.height;
      bitmap.close();
      if (ratio > 0 && Number.isFinite(ratio)) return ratio;
    }
  } catch {
    /* an unreadable size falls back to a square */
  }
  return 1;
}

/**
 * Places a graphic in the visible part of the label through `createAssetPlacement(...).insert`,
 * at most 30 mm on its longer side, and selects it. With `at`, the graphic is centred there instead, as when
 * it is dropped on the label. `profile` sets how a raster graphic is dithered for the printer.
 */
export async function insertGraphic(
  editor: EditorPort,
  resource: Resource,
  sdk?: PrinterSdk,
  at?: Point,
  profile: 'photo' | 'logo' | 'line-art' = 'logo',
): Promise<LabelElement | undefined> {
  const aspect = await graphicAspect(resource);
  const media = editor.document.media;
  const longest = Math.max(4, Math.min(30, media.width * 0.6, media.height * 0.6 * Math.max(1, aspect)));
  const width = Math.round((aspect >= 1 ? longest : longest * aspect) * 100) / 100;
  const height = Math.round((aspect >= 1 ? longest / aspect : longest) * 100) / 100;
  const area = visibleLabelArea(editor.view, media);
  const corner = at
    ? { x: at.x - width / 2, y: at.y - height / 2 }
    : insertPlacement(editor.document.elements, 'image', { width, height }, area, editor.view.gridSize);
  const placement = createAssetPlacement({
    editor,
    sdk,
    provider: undefined,
    profile,
    // Inserting from a source does not copy the file into This browser; saving offline is the source's action.
    library: { remember: async () => {}, saveResource: async () => {} },
    status: () => {},
    refresh: async () => {},
  });
  const resourceId = editor.document.resources.some((item) => item.id === resource.id) ? uuid() : resource.id;
  placement.insert(
    { kind: 'graphic', resource: { ...resource, id: resourceId } },
    { x: corner.x + width / 2, y: corner.y + height / 2 },
    { width, height },
  );
  const placed = [...editor.document.elements]
    .reverse()
    .find((element) => 'resourceId' in element && element.resourceId === resourceId);
  if (placed) editor.select([placed.id]);
  return placed;
}

/**
 * Embeds a font's faces once, then applies the regular face to the selected text. Without selected text it adds
 * a text box set in the font, named after it.
 */
export function applyFontContent(editor: EditorPort, content: Extract<AssetContent, { kind: 'font' }>) {
  const faces: FontResource[] = content.resources.map((resource) => {
    const face = resource as Partial<FontResource> & Resource;
    return {
      ...resource,
      family: face.family ?? content.family,
      weight: face.weight ?? 400,
      style: face.style === 'italic' ? 'italic' : 'normal',
    };
  });
  if (!faces.length) throw new Error(`${content.family} has no font files to embed.`);
  const embedded = faces.map((face) => {
    const existing = editor.document.fonts.find((font) => font.sha256 === face.sha256);
    if (existing) return existing;
    editor.execute(addFont(face));
    return face;
  });
  const regular =
    embedded.find((face) => face.weight === 400 && face.style === 'normal') ??
    embedded.find((face) => face.style === 'normal') ??
    embedded[0];
  const apply = (id: string) =>
    editor.execute(
      patchElement(id, { fontResourceId: regular.id, fontFamily: regular.family, fontWeight: regular.weight }),
    );
  const texts = editor.selectedElements.filter((element) => element.type === 'text');
  if (texts.length) {
    for (const text of texts) apply(text.id);
    return { applied: texts.length, family: regular.family };
  }
  const added = insertElement(editor, 'text', { size: { width: 40, height: 9 } });
  editor.execute(patchElement(added.id, { text: content.family, name: content.family }));
  apply(added.id);
  return { applied: 0, family: regular.family, added: added.id };
}

const isLabelDocument = (value: unknown): value is LabelDocument =>
  !!value &&
  typeof value === 'object' &&
  'media' in value &&
  Array.isArray((value as LabelDocument).elements) &&
  Array.isArray((value as LabelDocument).resources);

/** A template as an independent document: a fresh id, so saving never overwrites the template itself. */
export function templateDocument(value: unknown, title?: string): LabelDocument {
  const parsed =
    typeof value === 'string'
      ? fromSdkDocument(JSON.parse(value) as unknown)
      : isLabelDocument(value)
        ? structuredClone(value)
        : fromSdkDocument(value);
  const now = new Date().toISOString();
  return { ...parsed, id: uuid(), title: title ?? parsed.title, createdAt: now, modifiedAt: now };
}
