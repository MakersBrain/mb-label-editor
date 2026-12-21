// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as google from '../../../apps/pwa/src/integrations/google-drive/google.js';
import { createDrive, DriveExpired } from '../../../apps/pwa/src/integrations/google-drive/index.js';
import { createDriveSession } from '../../../apps/pwa/src/integrations/google-drive/session.svelte.js';
import { createEditorStore, defaultDocument, type LabelDocument } from '../src/index.js';

const sheet = { id: 'products', version: '4', name: 'Stock', mimeType: google.spreadsheetType };
const tab = "Store's 2026";
const values = [['Inventory'], ['sku', 'name'], ['0018', 'Mug'], [], ['0072']];
const config = { clientId: 'test', key: 'test', appId: 'test' };

function fixture() {
  const authorize = vi.spyOn(google, 'authorize').mockResolvedValue({ token: 'test', until: Date.now() + 60000 });
  const select = vi.spyOn(google, 'select').mockResolvedValue(sheet.id);
  const requests = vi.fn(async (url: string, init: RequestInit) => {
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: 'Bearer test' },
    });
    const target = new URL(url);
    if (target.host === 'www.googleapis.com') return Response.json(sheet);
    expect(target.host).toBe('sheets.googleapis.com');
    if (target.pathname.includes('/values/')) return Response.json({ values });
    return Response.json({ sheets: [{ properties: { title: tab } }, { properties: { title: 'Print' } }] });
  });
  vi.stubGlobal('fetch', requests);
  const drive = createDrive(config);
  const editor = createEditorStore(defaultDocument());
  const files = {
    open: vi.fn(async () => ({ document: defaultDocument() })),
    save: vi.fn(async () => undefined),
  };
  const prepare = vi.fn(async (document: LabelDocument) => ({ document }));
  const session = createDriveSession(drive, { editor, files, prepare, status: vi.fn() });
  const controller = new AbortController();
  return { session, drive, controller, signal: controller.signal, requests, authorize, select, editor, files };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('read-only Google Drive data', () => {
  it('reads just tab names before loading a formatted range and retains physical row numbers', async () => {
    const { session, requests, signal, editor, authorize, select } = fixture();
    const before = editor.document;
    const source = await session.openData(true, signal);
    expect(session.connected).toBe(true);
    expect(select.mock.calls[0][2]).toBe('spreadsheet');
    expect(source).toMatchObject({ kind: 'sheet', name: 'Stock', tables: [tab, 'Print'], driveId: sheet.id });
    expect(requests).toHaveBeenCalledTimes(2);
    expect(requests.mock.calls[1][0]).toContain('?fields=sheets(properties(');
    const table = await source!.read(tab, { range: 'B8:C', header: 2 }, signal);
    const url = new URL(requests.mock.calls[2][0]);
    expect(decodeURIComponent(url.pathname)).toBe("/v4/spreadsheets/products/values/'Store''s 2026'!B8:C");
    expect(url.searchParams.get('valueRenderOption')).toBe('FORMATTED_VALUE');
    expect(table).toEqual({
      fields: ['sku', 'name'],
      rows: [
        ['0018', 'Mug'],
        ['0072', ''],
      ],
      rowNumbers: [10, 12],
    });
    await session.openData(false, signal, source!.driveId);
    expect(authorize).toHaveBeenCalledOnce();
    expect(select).toHaveBeenCalledOnce();
    expect(editor.document).toBe(before);
    expect(session.saveState).toBe('');
  });

  it('rejects invalid IDs, unknown tabs and range overrides before any data request', async () => {
    const { session, signal, requests } = fixture();
    await expect(session.openData(false, signal, '../other')).rejects.toThrow();
    expect(requests).not.toHaveBeenCalled();
    const source = await session.openData(false, signal);
    await expect(source!.read('Secret', {}, signal)).rejects.toThrow();
    for (const range of ['Print!A:D', 'A0', 'A1:B2?key=x', 'A1/values']) {
      await expect(source!.read(tab, { range }, signal)).rejects.toThrow();
    }
    expect(requests).toHaveBeenCalledTimes(2);
  });

  it('rejects oversize and malformed Sheets data, changed versions and expired access', async () => {
    const { session, signal, requests } = fixture();
    const source = await session.openData(false, signal);
    const read = () => source!.read(tab, {}, signal);
    requests.mockResolvedValueOnce(Response.json({ values: [Array(257).fill('header')] }));
    await expect(read()).rejects.toThrow();
    requests.mockResolvedValueOnce(Response.json({ values: [[{}]] }));
    await expect(read()).rejects.toThrow();
    requests
      .mockResolvedValueOnce(Response.json({ values }))
      .mockResolvedValueOnce(Response.json({ ...sheet, version: '5' }));
    await expect(read()).rejects.toThrow(/modifié/);
    requests.mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(read()).rejects.toBeInstanceOf(DriveExpired);
    expect(session.connected).toBe(false);
    expect(session.busy).toBe(false);
  });

  it('handles picker cancellation and cancels a late Sheets read without revoking the connection', async () => {
    const { session, signal, requests, select, controller } = fixture();
    select.mockResolvedValueOnce(null);
    await expect(session.openData(false, signal)).resolves.toBeUndefined();
    expect(requests).not.toHaveBeenCalled();
    const source = await session.openData(true, signal);
    const pending = source!.read(tab, {}, signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(requests.mock.calls[2][1].signal?.aborted).toBe(true);
    expect(session.busy).toBe(false);
    expect(session.connected).toBe(true);
  });

  it('checks both reported and downloaded file sizes before parsing', async () => {
    const { session, signal, requests } = fixture();
    const file = { ...sheet, name: 'inventory.csv', mimeType: 'text/csv' };
    requests.mockResolvedValueOnce(Response.json({ ...file, size: '90000000' }));
    await expect(session.openData(false, signal)).rejects.toThrow(/plus petit/);
    expect(requests).toHaveBeenCalledOnce();
    requests
      .mockResolvedValueOnce(Response.json(file))
      .mockResolvedValueOnce(new Response('x'.repeat(16 * 1024 * 1024 + 1)));
    await expect(session.openData(false, signal)).rejects.toThrow(/plus petit/);
    expect(requests).toHaveBeenCalledTimes(3);
  });

  it('loads a clean template without replacing or relinking the active document', async () => {
    const { session, signal, editor, files, requests } = fixture();
    const original = editor.document;
    const layout = defaultDocument();
    layout.template = { fields: ['sku'], records: [{ sku: 'private' }], currentRecord: 0 };
    const file = { ...sheet, name: 'template.json', mimeType: 'application/json' };
    requests
      .mockResolvedValueOnce(Response.json(file))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json(file));
    files.open.mockResolvedValueOnce({ document: layout });
    const loaded = await session.pickTemplate(signal);
    expect(loaded?.template?.records).toEqual([]);
    expect(loaded?.id).not.toBe(layout.id);
    expect(editor.document).toBe(original);
    expect(session.saveState).toBe('');
    expect(files.save).not.toHaveBeenCalled();
  });
});
