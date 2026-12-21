// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import {
  createAutosaver,
  defaultDocument,
  EditorDatabase,
  type EditorPreferences,
  parseDocument,
  parseDocumentStrict,
  serializeDocument,
  toSdkDocument,
  downgradeSdkDocument,
} from '../src/index.js';
describe('local persistence', () => {
  it('round-trips saved files', () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    expect(parseDocument(serializeDocument(doc))).toEqual(doc);
    expect(() => parseDocument('{"version":3}')).toThrow(/version 5/);
  });
  it('keeps shape paint and element opacity through a save', () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    const common = { zIndex: 0, visible: true, locked: false, strokeWidth: 0.3 };
    doc.elements = [
      {
        ...common,
        id: 'box',
        name: 'Box',
        type: 'rectangle',
        transform: { x: 1, y: 1, width: 20, height: 10, rotation: 0 },
        filled: true,
        fillColor: '#839AF7',
        strokeColor: '#3D3B3A',
        // Dashes and rounded corners send a shape as SVG (see thermal-svg tests); this one stays native.
        strokeJoin: 'round',
        cornerRadius: 0,
        opacity: 0.7,
      },
      {
        ...common,
        id: 'rule',
        name: 'Rule',
        type: 'line',
        zIndex: 1,
        transform: { x: 1, y: 15, width: 30, height: 0.3, rotation: 0 },
        filled: false,
        strokeColor: '#FF0000',
        strokeCap: 'round',
      },
      {
        id: 'label',
        name: 'Label',
        type: 'text',
        zIndex: 2,
        visible: true,
        locked: false,
        transform: { x: 1, y: 20, width: 30, height: 5, rotation: 0 },
        text: 'Faded',
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'word-wrap',
        opacity: 0.5,
        color: '#7b4c2d',
        letterSpacing: 0.1234,
        fontStyle: 'italic',
        underline: true,
        lineHeight: 1.33,
      },
    ];
    const saved = serializeDocument(doc);
    expect(parseDocument(saved)).toEqual(doc);
    // The SDK fields carry the printable form; the editor state keeps the exact values.
    const sdk = JSON.parse(saved);
    expect(sdk.version).toBe(5);
    expect(sdk.elements[0]).toMatchObject({ fillColor: '#839af7', strokeColor: '#3d3b3a', opacityPermille: 700 });
    expect(sdk.elements[2]).toMatchObject({ letterSpacing: 123, lineHeightPermille: 1330, color: '#7b4c2d' });
    // Another program's change to an SDK field wins over the stale editor state.
    sdk.elements[0].fillColor = '#00ff00';
    sdk.elements[0].opacityPermille = 250;
    sdk.elements[2].lineHeightPermille = 2000;
    const edited = parseDocument(JSON.stringify(sdk));
    expect(edited.elements[0]).toMatchObject({ fillColor: '#00ff00', strokeColor: '#3D3B3A', opacity: 0.25 });
    expect(edited.elements[2]).toMatchObject({ lineHeight: 2, letterSpacing: 0.1234 });
  });
  it('keeps barcode, QR and page colours through a save', () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    doc.media.background = '#f5f0e6';
    doc.media.paperColor = '#fdf6e3';
    const common = {
      zIndex: 0,
      visible: true,
      locked: false,
      transform: { x: 1, y: 1, width: 30, height: 15, rotation: 0 },
    };
    doc.elements = [
      {
        ...common,
        id: 'bars',
        name: 'Bars',
        type: 'barcode',
        value: 'MB-42',
        symbology: 'code128',
        showText: true,
        color: '#1f2a44',
      },
      { ...common, id: 'qr', name: 'QR', type: 'qr', value: 'makersbrain', errorCorrection: 'M', color: '#003366' },
    ];
    const saved = serializeDocument(doc);
    const sdk = JSON.parse(saved);
    expect(sdk.media.background).toBe('#f5f0e6');
    // Paper colour is the stock, never ink: only the editor state keeps it.
    expect(sdk.media).not.toHaveProperty('paperColor');
    expect(JSON.stringify(sdk.elements)).not.toContain('#fdf6e3');
    expect(sdk.elements.map((element: { color?: string }) => element.color)).toEqual(['#1f2a44', '#003366']);
    expect(parseDocument(saved)).toEqual(doc);
    const old = downgradeSdkDocument(toSdkDocument(doc));
    expect(old.media).not.toHaveProperty('background');
    expect(old.elements[0]).not.toHaveProperty('color');
  });
  it('prints italic text in the family italic face when the label embeds one', () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    const face = (id: string, style: 'normal' | 'italic') => ({
      id,
      name: id,
      mimeType: 'font/ttf',
      sha256: id.padEnd(64, '0'),
      data: '',
      family: 'Open Sans',
      weight: 400,
      style,
    });
    doc.fonts = [face('upright', 'normal'), face('slanted', 'italic')];
    const text = (id: string, fontStyle?: 'italic') => ({
      id,
      name: id,
      type: 'text' as const,
      text: id,
      fontFamily: 'Open Sans',
      fontSize: 3,
      fontWeight: 400,
      horizontalAlign: 'left' as const,
      verticalAlign: 'top' as const,
      overflow: 'clip' as const,
      ...(fontStyle ? { fontStyle } : {}),
      transform: { x: 1, y: 1, width: 30, height: 5, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
    });
    doc.elements = [text('plain'), text('emphasis', 'italic')];
    const sdk = toSdkDocument(doc);
    expect(sdk.elements.map((element) => element.fontResource)).toEqual(['upright', 'slanted']);
    expect(sdk.elements[1]).toMatchObject({ fontStyle: 'italic' });
  });
  it('refuses v4 documents, which only print-only consumers receive', () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    doc.elements = [
      {
        id: 'box',
        name: 'Box',
        type: 'rectangle',
        zIndex: 0,
        visible: true,
        locked: false,
        strokeWidth: 0.3,
        transform: { x: 1, y: 1, width: 20, height: 10, rotation: 0 },
        filled: true,
        fillColor: 'navy',
        opacity: 0.4,
      },
    ];
    const v4 = JSON.stringify(downgradeSdkDocument(toSdkDocument(doc)));
    expect(JSON.parse(v4).version).toBe(4);
    expect(() => parseDocument(v4)).toThrow(/version 5/);
  });
  it('stores documents in IndexedDB', async () => {
    const database = new EditorDatabase();
    const doc = defaultDocument();
    await database.saveDocument(doc);
    expect(await database.get('documents', doc.id)).toEqual(doc);
  });
  it('stores resource origins without the account while the open document keeps the full key', async () => {
    const database = new EditorDatabase();
    const origin = { key: 'drive:account-one:file-1', source: 'drive' };
    const resource = { id: 'r', name: 'R', mimeType: 'image/png', sha256: 'h-origin', data: 'AA==', origin };
    const font = { ...resource, id: 'f', mimeType: 'font/ttf', family: 'Face', weight: 400, style: 'normal' as const };
    const doc = { ...defaultDocument(), resources: [resource], fonts: [font] };
    await database.saveDocument(doc);
    await database.autosave(doc);
    await database.saveAsset(resource);
    const stored = JSON.stringify([
      await database.get('documents', doc.id),
      await database.get('autosaves', doc.id),
      await database.get('assets', 'h-origin'),
    ]);
    expect(stored).not.toContain('account-one');
    expect(stored).toContain('drive::file-1');
    expect(doc.resources[0].origin.key).toBe('drive:account-one:file-1');
    expect(doc.fonts[0].origin.key).toBe('drive:account-one:file-1');
    await database.removeDocument(doc.id);
    await database.delete('assets', 'h-origin');
  });
  it('selects the newest autosave for crash recovery', async () => {
    const database = new EditorDatabase();
    const older = defaultDocument('2026-01-01T00:00:00Z');
    older.title = 'older';
    const newer = defaultDocument('2026-01-02T00:00:00Z');
    newer.title = 'newer';
    await database.put('autosaves', older.id, { document: older, savedAt: '2026-01-01T00:00:00Z' });
    await database.put('autosaves', newer.id, { document: newer, savedAt: '2026-01-02T00:00:00Z' });
    expect((await database.latestAutosave())?.document.title).toBe('newer');
  });
});
describe('stored preferences', () => {
  // Written with the raw IndexedDB API and literal names, as the app has stored them since the database's version 1,
  // so a change to EditorDatabase cannot silently move or reshape what browsers already hold.
  const saved: EditorPreferences = {
    gridSize: 2.5,
    showGrid: false,
    showRulers: true,
    snapping: false,
    defaultPrinterId: 'phomemo-m110',
    defaultRoute: 'bluetooth',
    theme: 'dark',
    sheet: {
      version: 1,
      layoutId: 'custom',
      fillOrder: 'column-major',
      lastCustomGrid: {
        rows: 4,
        columns: 3,
        labelWidthMm: 63.5,
        labelHeightMm: 38.1,
        marginLeftMm: 7,
        marginTopMm: 15,
        gapXMm: 2.5,
        gapYMm: 0,
        fillOrder: 'column-major',
      },
    },
    continuousPrint: {
      'brother-ql-820nwb': { cutMode: 'after-job', extraFeedBeforeMm: 0, extraFeedAfterMm: 3, chainCopies: true },
    },
  };
  const stores = ['assets', 'autosaves', 'documents', 'jobs', 'preferences', 'recent', 'templates'];
  const openRaw = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('makersbrain-studio', 1);
      request.onupgradeneeded = () => {
        for (const name of stores) request.result.createObjectStore(name);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const raw = async (mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest) => {
    const db = await openRaw();
    try {
      const request = run(db.transaction('preferences', mode).objectStore('preferences'));
      return await new Promise<unknown>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  };

  it('loads preferences that an earlier version of the app saved', async () => {
    await raw('readwrite', (store) => store.put(structuredClone(saved), 'editor'));
    expect(await new EditorDatabase().getPreferences()).toEqual(saved);
    const db = await openRaw();
    expect({ version: db.version, stores: [...db.objectStoreNames].sort() }).toEqual({ version: 1, stores });
    db.close();
  });
  it('saves preferences in the shape and place that earlier versions read', async () => {
    // The previous test left the same value under 'editor'; start without it so only savePreferences can write it.
    await raw('readwrite', (store) => store.delete('editor'));
    expect(await raw('readonly', (store) => store.get('editor'))).toBeUndefined();
    await new EditorDatabase().savePreferences(saved);
    expect(await raw('readonly', (store) => store.get('editor'))).toEqual(saved);
  });
});
describe('strict document opening', () => {
  it('passes the untouched canonical value to the authoritative validator', async () => {
    const raw = { ...toSdkDocument(defaultDocument()), unknownField: true };
    const validateCanonical = vi.fn(async (value: unknown) => ({
      valid: !(value as Record<string, unknown>).unknownField,
      errors: ['unknown field unknownField'],
    }));
    await expect(parseDocumentStrict(JSON.stringify(raw), { validateCanonical })).rejects.toThrow(/unknown field/);
    expect(validateCanonical).toHaveBeenCalledWith(raw);
  });
});
describe('persistence lifecycle', () => {
  it('returns keys and values from requests queued in one active transaction', async () => {
    const database = new EditorDatabase();
    const first = defaultDocument('2026-01-01T00:00:00Z');
    const second = defaultDocument('2026-01-02T00:00:00Z');
    await database.put('documents', 'first', first);
    await database.put('documents', 'second', second);
    const entries = await database.entries<typeof first>('documents');
    expect(entries.find((item) => item.key === 'first')?.value).toEqual(first);
    expect(entries.find((item) => item.key === 'second')?.value).toEqual(second);
  });
  it('flushes only the latest pending autosave and ignores schedules after disposal', async () => {
    const database = new EditorDatabase();
    const autosaver = createAutosaver(database, 60_000);
    const first = defaultDocument('2026-01-01T00:00:00Z');
    const latest = { ...first, title: 'latest' };
    autosaver(first);
    autosaver(latest);
    await autosaver.flush();
    expect((await database.get<{ document: typeof first }>('autosaves', first.id))?.document.title).toBe('latest');
    await autosaver.dispose();
    const ignored = { ...first, title: 'ignored' };
    autosaver(ignored);
    await autosaver.flush();
    expect((await database.get<{ document: typeof first }>('autosaves', first.id))?.document.title).toBe('latest');
  });
  it('saves at the maximum wait even while changes keep arriving, then again once they settle', async () => {
    vi.useFakeTimers();
    try {
      const autosave = vi.fn().mockResolvedValue(undefined);
      const saved: string[] = [];
      const autosaver = createAutosaver(
        { autosave } as unknown as EditorDatabase,
        1500,
        () => {},
        5000,
        (document) => saved.push(document.title),
      );
      const base = defaultDocument();
      for (let step = 0; step < 16; step++) {
        autosaver({ ...base, title: `edit ${step}` });
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(autosave).toHaveBeenCalledTimes(1);
      expect(autosave.mock.calls[0][0].title).toBe('edit 9');
      await vi.advanceTimersByTimeAsync(1500);
      expect(autosave).toHaveBeenCalledTimes(2);
      expect(autosave.mock.calls[1][0].title).toBe('edit 15');
      expect(saved).toEqual(['edit 9', 'edit 15']);
      await autosaver.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
  it('reports timer-triggered autosave failures and continues with a later save', async () => {
    vi.useFakeTimers();
    try {
      const autosave = vi.fn().mockRejectedValueOnce(new Error('quota')).mockResolvedValue(undefined);
      const errors: unknown[] = [];
      const autosaver = createAutosaver({ autosave } as unknown as EditorDatabase, 10, (error) => errors.push(error));
      autosaver(defaultDocument());
      await vi.advanceTimersByTimeAsync(10);
      expect(errors).toHaveLength(1);
      autosaver(defaultDocument());
      await vi.advanceTimersByTimeAsync(10);
      expect(autosave).toHaveBeenCalledTimes(2);
      await autosaver.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
