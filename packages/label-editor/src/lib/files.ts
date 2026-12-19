// SPDX-License-Identifier: AGPL-3.0-or-later
import { downloadBytes } from './browser-files.js';
import type { LabelDocument } from './model.js';
import { fromSdkDocument, toSdkDocument } from './sdk-document.js';
import { ContinuousMediaError, continuousSettings, isResolvedLabelDocument } from './continuous-media.js';

interface FileSystemFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Blob | string): Promise<void>; close(): Promise<void> }>;
}
interface PickerWindow extends Window {
  showOpenFilePicker?: (options: unknown) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: unknown) => Promise<FileSystemFileHandle>;
}
export const serializeDocument = (document: LabelDocument) => {
  if (
    document.media.shape === 'continuous' &&
    continuousSettings(document).lengthMode === 'fit-content' &&
    !isResolvedLabelDocument(document)
  )
    throw new ContinuousMediaError(
      'continuous.unresolved_document',
      'Fit-content continuous labels must be prepared before serialization.',
    );
  return JSON.stringify(toSdkDocument(document), null, 2) + '\n';
};
export function parseDocument(text: string): LabelDocument {
  return fromSdkDocument(JSON.parse(text) as unknown);
}
export interface CanonicalDocumentValidator {
  validateCanonical(value: unknown): Promise<{ valid: boolean; errors: string[] }>;
  importV3Canonical?(value: unknown): Promise<unknown>;
}
export async function parseDocumentStrict(text: string, validator: CanonicalDocumentValidator): Promise<LabelDocument> {
  const source = JSON.parse(text) as unknown;
  let canonical = source;
  if (canonical && typeof canonical === 'object' && (canonical as { version?: unknown }).version === 3) {
    if (!validator.importV3Canonical) throw new Error('Canonical v3 import is unavailable.');
    canonical = await validator.importV3Canonical(canonical);
  }
  const result = await validator.validateCanonical(canonical);
  if (!result.valid) throw new Error(`Document validation failed: ${result.errors.join('; ')}`);
  const document = fromSdkDocument(canonical);
  if (source !== canonical) restoreV3Styles(document, source);
  return document;
}

/** Restore font styles, alignment and explicit QR settings omitted by the v3 importer. */
function restoreV3Styles(document: LabelDocument, source: unknown) {
  const elements = new Map(document.elements.map((element) => [element.id, element]));
  function visit(items: unknown, prefix: string) {
    if (!Array.isArray(items)) return;
    for (const [index, raw] of items.entries()) {
      if (!raw || typeof raw !== 'object') continue;
      const id = typeof raw.id === 'string' ? raw.id : prefix + index;
      const element = elements.get(id);
      if (element?.type === 'group') visit(raw.children ?? raw.elements, id + '-child-');
      if (element?.type === 'qr') {
        if (Number.isInteger(raw.margin) && raw.margin >= 0 && raw.margin <= 16) {
          element.quietZone = raw.margin;
          element.fitToBox = true;
        }
        const level = String(raw.errorCorrection).toUpperCase();
        if (level === 'L' || level === 'M' || level === 'Q' || level === 'H') element.errorCorrection = level;
      }
      if (element?.type !== 'text') continue;
      const family = String(raw.fontFamily || raw.font || 'sans')
        .split(',')[0]
        .trim()
        .replace(/^['"]|['"]$/g, '');
      if (/^(sans|sans-serif)$/i.test(family)) element.fontFamily = 'DejaVu Sans';
      else if (/^[\p{L}\p{N} ._-]{1,128}$/u.test(family)) element.fontFamily = family;
      element.fontWeight =
        raw.bold || /^(bold|bolder)$/i.test(raw.fontWeight) || Number(raw.fontWeight) >= 600 ? 700 : 400;
      const align = raw.align || raw.textAlign;
      if (!align || align === 'center') element.horizontalAlign = 'center';
      if (align === 'right' || align === 'left') element.horizontalAlign = align;
      const vertical = raw.verticalAlign || raw.valign;
      if (!vertical || vertical === 'middle') element.verticalAlign = 'middle';
    }
  }
  visit((source as { elements?: unknown }).elements, 'legacy-');
}
// Only suggest a new name on export or creation. Existing file handles and Drive IDs stay linked.
export function studioFileName(title: string, suffix = '') {
  const stem = title
    .trim()
    .replace(/\.(?:mbs\.)?json$/i, '')
    .trimEnd();
  return (stem || 'Untitled') + suffix + '.mbs.json';
}

/** Drive library discovery should not treat unrelated JSON documents as Studio files. */
export function isStudioFileName(name: string) {
  return /\.mbs\.json$/i.test(name);
}

// Keep the picker broad enough to import plain JSON through the same validator.
export const labelFileTypes = [{ description: 'MakersBrain Studio', accept: { 'application/json': ['.json'] } }];
export async function openDocument(
  file: File | undefined,
  validator: CanonicalDocumentValidator,
): Promise<{ document: LabelDocument; handle?: FileSystemFileHandle }> {
  let handle: FileSystemFileHandle | undefined;
  if (!file && typeof window !== 'undefined' && (window as PickerWindow).showOpenFilePicker)
    [handle] = await (window as PickerWindow).showOpenFilePicker!({ types: labelFileTypes, multiple: false });
  const selected = file ?? (await handle?.getFile());
  if (!selected) throw new Error('No file selected');
  return { document: await parseDocumentStrict(await selected.text(), validator), handle };
}
export async function saveDocument(
  document: LabelDocument,
  suggestedName = studioFileName(document.title),
  existing?: FileSystemFileHandle,
) {
  const contents = serializeDocument(document);
  let handle = existing;
  if (!handle && typeof window !== 'undefined' && (window as PickerWindow).showSaveFilePicker)
    handle = await (window as PickerWindow).showSaveFilePicker!({ suggestedName, types: labelFileTypes });
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(contents);
    await writable.close();
    return handle;
  }
  downloadBytes(new TextEncoder().encode(contents), { filename: suggestedName, mimeType: 'application/json' });
  return undefined;
}
export async function sha256(data: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
