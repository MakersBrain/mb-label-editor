// SPDX-License-Identifier: AGPL-3.0-or-later
import { downloadBytes } from './browser-files.js';
import type { LabelDocument } from '../model/model.js';
import { fromSdkDocument, toSdkDocument } from '../engine/sdk-document.js';
import { ContinuousMediaError, continuousSettings, isResolvedLabelDocument } from '../core/continuous.js';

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
}
export async function parseDocumentStrict(text: string, validator: CanonicalDocumentValidator): Promise<LabelDocument> {
  const canonical = JSON.parse(text) as unknown;
  const result = await validator.validateCanonical(canonical);
  if (!result.valid) throw new Error(`Document validation failed: ${result.errors.join('; ')}`);
  return fromSdkDocument(canonical);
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
/**
 * Reads `file`, or the one the user picks when none is given, and checks it with `validator`. `beforeCheck` runs once
 * a file is chosen, before the check: not when the picker is cancelled (story E2-47).
 */
export async function openDocument(
  file: File | undefined,
  validator: CanonicalDocumentValidator,
  beforeCheck?: () => void,
): Promise<{ document: LabelDocument; handle?: FileSystemFileHandle }> {
  let handle: FileSystemFileHandle | undefined;
  if (!file && typeof window !== 'undefined' && (window as PickerWindow).showOpenFilePicker)
    [handle] = await (window as PickerWindow).showOpenFilePicker!({ types: labelFileTypes, multiple: false });
  const selected = file ?? (await handle?.getFile());
  if (!selected) throw new Error('No file selected');
  beforeCheck?.();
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
