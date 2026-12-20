// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { isStudioFileName, studioFileName } from '../src/formats/files.js';

describe('MakersBrain Studio filenames', () => {
  it('uses one suffix for new files, templates and copies', () => {
    expect(studioFileName('Bols')).toBe('Bols.mbs.json');
    expect(studioFileName('Bols.json')).toBe('Bols.mbs.json');
    expect(studioFileName('Bols.MBS.JSON', ' - copie')).toBe('Bols - copie.mbs.json');
    expect(studioFileName('1.2', ' - modèle')).toBe('1.2 - modèle.mbs.json');
  });
  it('only recognizes Studio filenames in the Drive library', () => {
    expect(isStudioFileName('Bols.MBS.JSON')).toBe(true);
    for (const name of ['Bols.json', 'Bols.mb-link.json', 'Bols.mb-label.json', 'Bols.mbs.json.txt'])
      expect(isStudioFileName(name)).toBe(false);
  });
});
