// SPDX-License-Identifier: AGPL-3.0-or-later
import { cloneDocument, type LabelDocument } from '../../model/model.js';
import type { EvaluationContext } from './context.js';
import { evaluateTemplate, templateExpressions } from './evaluate.js';
import { elementRuns, mergeRuns, normalizeRuns } from '../text/text-runs.js';
import type { TextElement } from '../../model/model.js';
import { resolveRecord } from './derived.js';
export function materializeRecord(
  document: LabelDocument,
  recordIndex: number,
  options: { locale?: string; now?: Date } = {},
): LabelDocument {
  const raw = document.template?.records[recordIndex];
  if (!raw) throw new Error(`Unknown template record ${recordIndex}`);
  const record = resolveRecord(document.template, raw, options);
  const result = cloneDocument(document);
  result.elements.forEach((element) => {
    if (element.type === 'text') {
      const merged = mergeText(element, { record, ...options });
      element.text = merged.text;
      if (merged.runs) element.runs = merged.runs;
      else delete element.runs;
    } else if (element.type === 'barcode' || element.type === 'qr')
      element.value = evaluateTemplate(element.value, { record, ...options });
  });
  delete result.template;
  return result;
}
export function materializeBatch(document: LabelDocument, options: { locale?: string; now?: Date } = {}) {
  return (document.template?.records ?? []).map((_, index) => materializeRecord(document, index, options));
}

/** Data merge on a text element, keeping its styled runs in step with the merged text. */
export function mergeText(element: TextElement, context: EvaluationContext): Pick<TextElement, 'text' | 'runs'> {
  // Runs that no longer join to the text are ignored, as everywhere else.
  const styled = elementRuns(element);
  if (styled !== element.runs) return { text: evaluateTemplate(element.text, context), runs: undefined };
  const runs = mergeRuns(styled, templateExpressions(element.text, context), element.text);
  const text = runs.map((run) => run.text).join('');
  return { text, runs: normalizeRuns({ ...element, text, runs }) };
}
