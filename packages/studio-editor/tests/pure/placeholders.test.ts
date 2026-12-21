// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { documentFields, documentInputs, placeholderFields } from '../../src/core/template/placeholders.js';
import { defaultDocument } from '../../src/model/model.js';

describe('placeholderFields', () => {
  it('collects unique field names in order and ignores transforms and built-ins', () => {
    expect(placeholderFields(['{{name | upper}} {{price|number:2}}', '{{@date}} {{ name }}', 'plain'])).toEqual([
      'name',
      'price',
    ]);
  });
  it('reads the text, barcode and qr elements of a document', () => {
    const document = defaultDocument();
    document.elements = [
      { ...document.elements[0], id: 't', type: 'text', text: '{{name}}' } as never,
      { ...document.elements[0], id: 'b', type: 'barcode', value: '{{sku}}' } as never,
      { ...document.elements[0], id: 'r', type: 'rectangle' } as never,
    ];
    expect(documentFields(document)).toEqual(['name', 'sku']);
  });
  it('only asks for template inputs used by the layout and its formula dependencies', () => {
    const document = defaultDocument();
    document.elements = [
      { type: 'text', text: '{{formatted}} {{@date}}' } as never,
      { type: 'qr', value: '{{ticket}}' } as never,
      { type: 'barcode', value: '{{ticket}}' } as never,
    ];
    const derived = [
      { name: 'full', expression: '{{first}} {{last}}' },
      { name: 'formatted', expression: '{{full | upper}}' },
      { name: 'unused', expression: '{{sensitive}}' },
    ];
    document.template = { fields: ['ticket', 'first', 'last', 'sensitive'], records: [], currentRecord: 0, derived };
    expect(documentInputs(document)).toEqual({ fields: ['ticket', 'first', 'last'], derived: derived.slice(0, 2) });
  });
});
