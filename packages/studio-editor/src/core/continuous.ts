// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Continuous media at the document level: the effective roll settings, the error type, the stamp that marks a
 * document as resolved for output and the check that refuses an unresolved one. Pure functions of the document; the
 * length resolution itself is in output/continuous-media.ts, which re-exports these names.
 */
import type { ContinuousMediaSettingsV1, LabelDocument } from '../model/model.js';

export const RESOLVED_LABEL_DOCUMENT: unique symbol = Symbol('makersbrain.resolved-label-document');

export interface ResolutionStamp {
  sourceFingerprint: string;
  recordIndex?: number;
  layoutVersion: string;
  qualifiedPrinterModel?: string;
}

export type ResolvedLabelDocument = LabelDocument & { readonly [RESOLVED_LABEL_DOCUMENT]: ResolutionStamp };

export type ContinuousErrorCode =
  | 'continuous.invalid_width'
  | 'continuous.invalid_fixed_length'
  | 'continuous.invalid_length_range'
  | 'continuous.content_exceeds_maximum'
  | 'continuous.invalid_printable_bounds'
  | 'continuous.invalid_zone'
  | 'continuous.measurement_unavailable'
  | 'continuous.unresolved_document';

export class ContinuousMediaError extends Error {
  constructor(
    readonly code: ContinuousErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ContinuousMediaError';
  }
}

export function defaultContinuousSettings(document: LabelDocument): ContinuousMediaSettingsV1 {
  return {
    version: 1,
    lengthMode: 'fixed',
    fixedLengthMm: document.media.height,
    leadingMarginMm: 2,
    trailingMarginMm: 2,
    batchLengthMode: 'per-record',
  };
}

const settingsCache = new WeakMap<object, ContinuousMediaSettingsV1>();
/** Effective roll settings for a document. Memoised per media object so reactive consumers see a stable value; treat the result as read-only. */
export function continuousSettings(document: LabelDocument): ContinuousMediaSettingsV1 {
  const key = document.media.continuousSettings ?? document.media;
  let settings = settingsCache.get(key);
  if (!settings) {
    settings = structuredClone(document.media.continuousSettings ?? defaultContinuousSettings(document));
    settingsCache.set(key, settings);
  }
  return settings;
}

export function isResolvedLabelDocument(document: LabelDocument): document is ResolvedLabelDocument {
  return Object.hasOwn(document, RESOLVED_LABEL_DOCUMENT);
}

export function resolutionStamp(document: LabelDocument): ResolutionStamp | undefined {
  return isResolvedLabelDocument(document) ? document[RESOLVED_LABEL_DOCUMENT] : undefined;
}

/** Refuses a continuous document that has not been resolved, before any render, export or print reads its length. */
export function assertDocumentReadyForOutput(document: LabelDocument): asserts document is ResolvedLabelDocument {
  if (document.media.shape === 'continuous' && !isResolvedLabelDocument(document)) {
    throw new ContinuousMediaError(
      'continuous.unresolved_document',
      'Continuous labels must be prepared before rendering, export, or printing.',
    );
  }
}
