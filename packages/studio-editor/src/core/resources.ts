// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Resource origins as they leave the open document: in files and in browser storage the account part of an origin
 * key is left out. Pure functions of the document; engine/editor-metadata.ts re-exports them.
 */
import type { LabelDocument, Resource, ResourceOrigin } from '../model/model.js';
import { isRecord } from './document-settings.js';

/**
 * The origin as saved in a file: the account part of the key is left empty (`drive::fileId`), so a shared
 * design never names the Drive account or connection it was assembled from.
 */
export function portableOrigin(origin: ResourceOrigin | undefined): ResourceOrigin | undefined {
  const valid = resourceOrigin(origin);
  if (!valid) return undefined;
  const first = valid.key.indexOf(':');
  const second = first < 0 ? -1 : valid.key.indexOf(':', first + 1);
  if (second < 0 || second === first + 1) return valid.key === origin?.key ? origin : valid;
  return { key: valid.key.slice(0, first + 1) + valid.key.slice(second), source: valid.source };
}
/** A resource with its origin made portable; the same object when there is nothing to strip. */
export function portableResource<T extends Resource>(resource: T): T {
  if (!resource.origin) return resource;
  const origin = portableOrigin(resource.origin);
  if (origin === resource.origin) return resource;
  const { origin: _full, ...rest } = resource;
  return (origin ? { ...rest, origin } : rest) as T;
}
/**
 * A document whose resource and font origins no longer name the account, for browser storage. Full keys stay
 * only in memory, in the open document.
 */
export function portableOrigins<T extends Pick<LabelDocument, 'resources' | 'fonts'>>(document: T): T {
  return {
    ...document,
    resources: document.resources.map(portableResource),
    fonts: document.fonts.map(portableResource),
  };
}
/** A valid origin, or undefined; documents from other writers may carry anything here. */
export function resourceOrigin(value: unknown): ResourceOrigin | undefined {
  if (!isRecord(value) || typeof value.key !== 'string' || typeof value.source !== 'string') return undefined;
  if (!value.key || value.key.length > 2048 || !/^[a-z][a-z0-9-]*$/.test(value.source)) return undefined;
  return { key: value.key, source: value.source };
}
