// SPDX-License-Identifier: AGPL-3.0-or-later

export const maxBatchLabels = 1_000;

/** Counts and invalid indexes refer to the original records, including skipped rows. */
export function reviewQuantities(records: readonly Record<string, string>[], field: string) {
  const invalid: number[] = [];
  let total = 0;
  let skipped = 0;
  const counts = records.map((record, index) => {
    const text = Object.hasOwn(record, field) ? (record[field] ?? '').trim() : '';
    // Keep the same whole-number decimal formats as the Sheets handoff.
    const count = text === '' ? 0 : /^\d+(?:[.,]0+)?$/.test(text) ? Number(text.replace(',', '.')) : NaN;
    if (!Number.isSafeInteger(count) || count > 100) {
      invalid.push(index);
      return 0;
    }
    if (count === 0) skipped++;
    total += count;
    return count;
  });
  let error = '';
  if (invalid.length) error = 'Enter a whole number from 0 to 100 for each quantity.';
  else if (!total) error = 'Choose at least one label.';
  else if (total > maxBatchLabels) error = `The batch exceeds 1,000 labels by ${total - maxBatchLabels}.`;
  return { counts, total, skipped, invalid, error };
}

export type QuantityReview = ReturnType<typeof reviewQuantities>;
