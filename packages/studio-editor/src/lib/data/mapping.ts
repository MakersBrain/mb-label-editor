// SPDX-License-Identifier: AGPL-3.0-or-later
import { uuid, type LabelDocument, type TemplateData } from '../../model/model.js';
import { emptyLayout } from '../../core/template/layout.js';
import { documentInputs } from '../../core/template/placeholders.js';
import { DERIVED_NAME } from '../../core/template/derived.js';
import type { DataTable } from './source.js';

export interface DataDraft {
  document: LabelDocument;
  quantity: string;
}
export interface Binding {
  name: string;
  source: string;
  constant?: string;
}
export interface FieldMapping {
  bindings: Binding[];
  quantity: string;
  fixed: number;
}
export function suggestMapping(doc: LabelDocument, fields: string[], previous?: FieldMapping): FieldMapping {
  const inputs = documentInputs(doc).fields;
  const bindings = inputs.map((name) => {
    const saved = previous?.bindings.find((item) => item.name === name);
    if (saved) return { ...saved, source: fields.includes(saved.source) ? saved.source : '' };
    const matches = fields.filter((field) => field.toLowerCase() === name.toLowerCase());
    const source = fields.includes(name) ? name : matches.length === 1 ? matches[0] : '';
    return { name, source };
  });
  return { bindings, quantity: previous?.quantity ?? '', fixed: previous?.fixed ?? 1 };
}

function unique(name: string, taken: Set<string>) {
  let key = name;
  for (let i = 2; taken.has(key); i++) key = `${name} ${i}`;
  taken.add(key);
  return key;
}

/** A blank layout can start from user-selected headers. Generate safe placeholder names even for unusual headers. */
export function starterBindings(fields: string[], doc: LabelDocument): Binding[] {
  const taken = new Set(doc.template?.derived?.map((item) => item.name));
  return fields.map((source, i) => ({
    name: unique(DERIVED_NAME.test(source) ? source : `Field ${i + 1}`, taken),
    source,
  }));
}

export function recordsFor(table: DataTable, ids: number[], doc: LabelDocument, mapping: FieldMapping) {
  const { bindings, quantity, fixed } = mapping;
  const fields = bindings.map((b) => b.name);
  const taken = new Set([...fields, ...(doc.template?.derived ?? []).map((d) => d.name)]);
  const countField = unique('Copies', taken);
  const countIndex = table.fields.indexOf(quantity);
  const columns = bindings.map((b) => table.fields.indexOf(b.source));
  const records = ids.map((id) => {
    const row = table.rows[id];
    const record = Object.fromEntries(bindings.map((b, i) => [b.name, b.constant ?? row[columns[i]] ?? '']));
    record[countField] = countIndex < 0 ? String(fixed) : (row[countIndex] ?? '');
    return record;
  });
  const template: TemplateData = {
    ...doc.template,
    fields: [...fields, countField],
    records,
    currentRecord: 0,
    quantityField: countField,
  };
  return { template, quantity: countField };
}

export function prepareDraft(
  layout: LabelDocument,
  template: TemplateData,
  quantity: string,
  lines: string[],
): DataDraft {
  const document = emptyLayout(layout);
  document.template = template;
  if (!document.elements.length && lines.length) {
    const { width, height } = document.media;
    const step = height / (lines.length + 1);
    document.elements = lines.map((name, i) => ({
      id: uuid(),
      type: 'text',
      name,
      text: `{{${name}}}`,
      zIndex: i,
      visible: true,
      locked: false,
      transform: { x: width * 0.06, y: step * (i + 0.55), width: width * 0.88, height: step * 0.9, rotation: 0 },
      fontFamily: 'sans-serif',
      fontSize: Math.min(step * 0.6, i ? 3.5 : 4.5),
      fontWeight: i ? 400 : 700,
      horizontalAlign: 'left',
      verticalAlign: 'middle',
      overflow: 'shrink-to-fit',
    }));
  }
  return { document, quantity };
}
