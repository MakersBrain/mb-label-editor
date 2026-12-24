// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultDocument } from '../src/model/index.js';
import { isStudioFileName, openDocument, serializeDocument, studioFileName } from '../src/formats/files.js';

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

describe('opening a Studio file (E2-47)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const text = () => serializeDocument(defaultDocument());
  /** A validator and a `beforeCheck` that record the order they run in, with what the picker did. */
  function recorder() {
    const order: string[] = [];
    const validator = {
      validateCanonical: vi.fn(async () => {
        order.push('check');
        return { valid: true, errors: [] };
      }),
    };
    return { order, validator, beforeCheck: () => order.push('before check') };
  }

  it('runs beforeCheck once a file is picked, before the check', async () => {
    const { order, validator, beforeCheck } = recorder();
    const file = new File([text()], 'label.mbs.json');
    vi.stubGlobal('window', {
      showOpenFilePicker: async () => {
        order.push('picked');
        return [{ getFile: async () => file, createWritable: vi.fn() }];
      },
    });
    await openDocument(undefined, validator, beforeCheck);
    expect(order).toEqual(['picked', 'before check', 'check']);
  });

  it('runs nothing when the picker is cancelled', async () => {
    const { order, validator, beforeCheck } = recorder();
    vi.stubGlobal('window', {
      showOpenFilePicker: async () => {
        throw new DOMException('The user aborted a request.', 'AbortError');
      },
    });
    await expect(openDocument(undefined, validator, beforeCheck)).rejects.toThrow('aborted');
    expect(order).toEqual([]);
  });

  it('runs beforeCheck before the check of a given file', async () => {
    const { order, validator, beforeCheck } = recorder();
    await openDocument(new File([text()], 'label.mbs.json'), validator, beforeCheck);
    expect(order).toEqual(['before check', 'check']);
  });
});
