// SPDX-License-Identifier: AGPL-3.0-or-later
import { emptyLayout, type LabelDocument } from '@makersbrain/studio-editor';
import { tr } from '../../locale.js';
import { reviewMapped, type Review } from './inventory.js';

export interface SheetDraft {
  document: LabelDocument;
  quantity: string;
}

/** Keep input values and formulas editable. Only the Sheets review expands quantities. */
export function startDraft(layout: LabelDocument, review: Review | ReturnType<typeof reviewMapped>): SheetDraft {
  const document = emptyLayout(layout);
  const fields = Object.keys(review.items[0].record);
  const taken = new Set([...fields, ...(document.template?.derived ?? []).map((field) => field.name)]);
  const base = tr('Copies', 'Exemplaires');
  let quantity = base;
  for (let i = 2; taken.has(quantity); i++) quantity = `${base} ${i}`;
  document.template = {
    ...document.template,
    fields: [...fields, quantity],
    records: review.items.map(({ record, count, source }) => ({
      ...record,
      [quantity]: String(count ?? source.labelQuantity ?? ''),
    })),
    currentRecord: Math.max(
      0,
      review.items.findIndex((item) => item.count && !item.errors.length),
    ),
  };
  return { document, quantity };
}

export function reviewDraft({ document, quantity }: SheetDraft) {
  const template = document.template;
  const fields = template?.fields ?? [];
  // These are local record numbers. Rows can be added, duplicated or removed in the editor.
  return reviewMapped({
    template: { fields },
    rows: (template?.records ?? []).map((record, index) => ({
      row: index + 1,
      values: fields.map((field) => record[field] ?? ''),
      labelQuantity: fields.includes(quantity) ? (record[quantity] ?? '') : 1,
    })),
  });
}
