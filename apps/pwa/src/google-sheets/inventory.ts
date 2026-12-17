// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Cell, InventoryRow } from './handoff.js';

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
  let total = 0;
  const items = rows.map((source) => {
    const count = copies(source[column]);
    const amount = price(source.salesPrice);
    const mismatch =
      source.labelQuantity !== undefined && copies(source.quantityOnHand) !== copies(source.labelQuantity);
    const errors: string[] = [];
    if (count === undefined) errors.push('Copies must be a whole number from 0 to 100.');
    else if (count > 0) {
      if (!source.name.trim()) errors.push('Missing name.');
      if (!source.sku.trim()) errors.push('Missing internal reference.');
      if (!amount) errors.push('Enter an unambiguous price with up to two decimals.');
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
    if (count && !errors.length) total += count;
    return { source, count, record, errors, mismatch };
  });
  const printable = items.flatMap(({ source, count, record, errors }) =>
    count && !errors.length ? [{ row: source.row, copies: count, record }] : [],
  );
  const error = total > 1000 ? 'Select at most 1,000 labels per preview.' : !total ? 'No labels to preview.' : '';
  return { items, printable, total, error };
}
export type Review = ReturnType<typeof reviewInventory>;
