// SPDX-License-Identifier: AGPL-3.0-or-later
// A Sheets review keeps its launch language for the entire print job.
// Older dialogs and the standalone editor retain their existing defaults.
const hash = typeof location === 'undefined' ? '' : location.hash;
export const sheetsPicker = hash === '#google-sheets/template' || hash === '#google-sheets/template/en';
export const sheetsReview = sheetsPicker || hash === '#google-sheets' || hash === '#google-sheets/en';
export const language = sheetsReview && hash.endsWith('/en') ? 'en' : 'fr';

export function tr(english: string, french: string) {
  return language === 'en' ? english : french;
}
