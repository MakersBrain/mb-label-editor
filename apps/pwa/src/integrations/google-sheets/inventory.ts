// SPDX-License-Identifier: AGPL-3.0-or-later
import { tr } from '../../locale.js';
import type { Cell, InventoryRow, MappedSnapshot } from './handoff.js';

export type CopyColumn = 'quantityOnHand' | 'labelQuantity';
export const ceramics = {
  qrPrefix: 'https://instagram.com/c_marteau_ceramics/#',
  copies: 'quantityOnHand' as CopyColumn,
};

function copies(value: Cell | undefined) {
  const raw = String(value).trim();
  if (!/^\d+(?:[.,]0+)?$/.test(raw)) return;
  const count = Number(raw.replace(',', '.'));
  if (count <= 100) return count;
}

// Do not guess whether a third decimal digit is a thousands separator or round a money value.
function price(value: Cell) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return;
  const whole = match[1].replace(/^0+(?=\d)/, '');
  const cents = (match[2] ?? '').padEnd(2, '0');
  if (!Number.isSafeInteger(Number(whole + cents))) return;
  return whole + ',' + cents;
}

export function reviewInventory(rows: InventoryRow[], column: CopyColumn, batch: string, qrPrefix = ceramics.qrPrefix) {
  const items = rows.map((source) => {
    const count = copies(source[column]);
    const amount = price(source.salesPrice);
    const mismatch =
      source.labelQuantity !== undefined && copies(source.quantityOnHand) !== copies(source.labelQuantity);
    const errors: string[] = [];
    if (count === undefined)
      errors.push(
        tr('Enter a whole number of copies from 0 to 100.', 'Saisissez un nombre entier de 0 à 100 exemplaires.'),
      );
    else if (count > 0) {
      if (!source.name.trim()) errors.push(tr('Missing name.', 'Nom manquant.'));
      if (!source.sku.trim()) errors.push(tr('Missing internal reference.', 'Référence interne manquante.'));
      if (!amount)
        errors.push(
          tr(
            'Enter a price with at most two decimal places.',
            'Saisissez un prix sans ambiguïté avec deux décimales au maximum.',
          ),
        );
    }
    const record = {
      name: source.name,
      sku: source.sku,
      ref: source.sku,
      price: amount ?? '',
      price_short: amount?.replace(/0+$/, '').replace(/,$/, '') ?? '',
      batch,
      qr: qrPrefix + source.sku + (batch ? '/' + batch : ''),
    };
    return { source, count, record, errors, mismatch };
  });
  return summarize(items);
}

export function reviewMapped(snapshot: Pick<MappedSnapshot, 'rows'> & { template: { fields: string[] } }) {
  return summarize(
    snapshot.rows.map((source) => {
      const count = copies(
        typeof source.labelQuantity === 'string' && !source.labelQuantity.trim() ? 0 : source.labelQuantity,
      );
      const errors =
        count === undefined
          ? [tr('Enter a whole number of copies from 0 to 100.', 'Saisissez un nombre entier de 0 à 100 exemplaires.')]
          : [];
      const record = Object.fromEntries(snapshot.template.fields.map((field, index) => [field, source.values[index]]));
      return { source, count, record, errors, mismatch: false };
    }),
  );
}

function summarize<
  T extends { source: { row: number }; count?: number; errors: string[]; record: Record<string, string> },
>(items: T[]) {
  const printable = items.flatMap(({ source, count, record, errors }) =>
    count && !errors.length ? [{ row: source.row, copies: count, record }] : [],
  );
  const total = printable.reduce((n, item) => n + item.copies, 0);
  const error =
    total > 1000
      ? tr('Select at most 1,000 labels per preview.', 'Sélectionnez au maximum 1 000 étiquettes par aperçu.')
      : !total
        ? tr('No labels to preview.', 'Aucune étiquette à prévisualiser.')
        : '';
  return { items, printable, total, error };
}
export type Review = ReturnType<typeof reviewInventory>;
