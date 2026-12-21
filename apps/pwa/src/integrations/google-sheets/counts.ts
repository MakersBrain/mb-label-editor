// SPDX-License-Identifier: AGPL-3.0-or-later
import { tr } from '../../locale.js';

export function labels(n: number) {
  return n + ' ' + (n === 1 ? tr('label', 'étiquette') : tr('labels', 'étiquettes'));
}

export function copies(n: number | undefined) {
  return (n ?? '—') + ' ' + (n === 1 ? tr('copy', 'exemplaire') : tr('copies', 'exemplaires'));
}

export function summary(products: number, skipped: number, invalid: number, mapped = false) {
  const noun = mapped ? tr('row', 'ligne') : tr('product', 'produit');
  const subject = products + ' ' + noun + (products === 1 ? '' : 's');
  return tr(
    `${subject} to preview · ${skipped} skipped · ${invalid} invalid`,
    `${subject} à prévisualiser · ${skipped} ignoré${skipped === 1 ? '' : 's'} · ${invalid} invalide${invalid === 1 ? '' : 's'}`,
  );
}
