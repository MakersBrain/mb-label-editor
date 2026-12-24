// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { createDriveSession } from '../../../apps/pwa/src/integrations/google-drive/session.svelte.js';
import type { DriveFile, GoogleDriveService } from '../../../apps/pwa/src/integrations/google-drive/index.js';
import {
  createAutosaver,
  createEditorStore,
  defaultDocument,
  EditorDatabase,
  parseDocument,
  serializeDocument,
  updateDocument,
  type LabelDocument,
} from '../src/index.js';

/** A library with a current folder whose files read as `libraryFiles` gives them (the Drive library's opens). */
const libraryFiles = vi.hoisted(() => ({ read: undefined as undefined | (() => Promise<File>) }));
vi.mock('../../../apps/pwa/src/integrations/google-drive/library.svelte.js', () => ({
  personalLibrary: () => ({
    current: { id: 'library' },
    signal: new AbortController().signal,
    read: async () => libraryFiles.read!(),
    reset: () => {},
  }),
}));
afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const original = defaultDocument();
  original.template = { fields: ['name'], currentRecord: 0, records: [{ name: 'private' }] };
  const file = { id: 'original', name: 'original.json', version: '1' };
  const copy = { ...file, id: 'copy' };
  const service = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    pickFile: vi.fn(async (kind: string): Promise<DriveFile | null> =>
      kind === 'folder' ? { ...file, id: 'folder' } : file,
    ),
    inspectFile: vi.fn(),
    openSpreadsheet: vi.fn(),
    open: vi.fn(async () => new File([serializeDocument(original)], file.name)),
    create: vi.fn(async (_parent: string, _name: string, _data: Blob) => copy),
    update: vi.fn(async (target: DriveFile, _data: Blob) => target),
  } satisfies GoogleDriveService;
  const editor = createEditorStore(original);
  const session = createDriveSession(service, {
    editor,
    files: {
      open: async (source) => ({ document: parseDocument(await source!.text()) }),
      save: vi.fn(),
    },
    prepare: async (document: LabelDocument) => ({ document }),
    status: vi.fn(),
  });
  return { editor, session, service, original, file, copy };
}

it('isolates identical Drive files and flushes both drafts even within one debounce interval', async () => {
  const { editor, session, service, original, copy } = fixture();
  const database = new EditorDatabase();
  const autosave = createAutosaver(database, 60000);
  await session.open();
  editor.execute(updateDocument({ title: 'Original edits' }));
  const first = editor.document;
  autosave(first);
  service.pickFile.mockResolvedValueOnce(copy);
  await session.open();
  editor.execute(updateDocument({ title: 'Other edits' }));
  const second = editor.document;
  autosave(second);
  await autosave.dispose();
  expect(new Set([first.id, second.id, original.id]).size).toBe(3);
  for (const document of [first, second])
    expect(await database.get('autosaves', document.id)).toMatchObject({ document });
  await session.save('save');
  const [target, data] = service.update.mock.calls[0];
  expect(target.id).toBe(copy.id);
  expect(parseDocument(await data.text()).id).toBe(original.id);
});

it('switches to a fresh copy after confirmation and preserves in-flight edits, undo and redo', async () => {
  const { editor, session, service, original, copy } = fixture();
  await session.open();
  editor.execute(updateDocument({ title: 'Before save' }));
  const before = editor.document;
  const previous = editor.documentSession;
  service.pickFile.mockResolvedValueOnce({ id: 'my-workshop', name: 'Workshop', version: '1' });
  service.create.mockImplementationOnce(async () => {
    editor.execute(updateDocument({ title: 'Edited while saving' }));
    return copy;
  });
  await session.save('copy');
  expect(service.pickFile).toHaveBeenLastCalledWith('folder');
  expect(service.create.mock.calls[0][0]).toBe('my-workshop');
  const uploaded = parseDocument(await service.create.mock.calls[0][2].text());
  expect(uploaded.id).not.toBe(before.id);
  expect(uploaded.id).not.toBe(original.id);
  expect(uploaded.template?.records).toEqual(original.template?.records);
  expect(editor.documentSession).not.toBe(previous);
  expect(editor.document).toMatchObject({ id: uploaded.id, title: 'Edited while saving' });
  expect(session.saveState).toBe('Drive à enregistrer');
  editor.undo();
  expect(editor.document).toMatchObject({ id: uploaded.id, title: 'Before save' });
  expect(session.saveState).toBe('Drive enregistré');
  editor.undo();
  expect(editor.document.id).toBe(uploaded.id);
  editor.redo();
  editor.redo();
  expect(editor.document.id).toBe(uploaded.id);
  await session.save('save');
  const [target, data] = service.update.mock.calls[0];
  expect(target.id).toBe(copy.id);
  expect(parseDocument(await data.text())).toMatchObject({ id: uploaded.id, title: 'Edited while saving' });
});

it('never switches the working document or save target for a template or failed copy', async () => {
  const { editor, session, service, file } = fixture();
  await session.open();
  const before = editor.document;
  await session.save('template');
  expect(await service.create.mock.calls[0][2].text()).not.toContain('private');
  service.pickFile.mockResolvedValueOnce(null);
  await session.save('copy');
  expect(service.create).toHaveBeenCalledTimes(1);
  service.create.mockRejectedValueOnce(new Error('unconfirmed'));
  await session.save('copy');
  expect(editor.document).toBe(before);
  await session.save('save');
  expect(service.update.mock.calls[0][0]).toEqual(file);
});

it('ignores a late copy response after a different document opens', async () => {
  const { editor, session, service, copy } = fixture();
  await session.open();
  const next = defaultDocument();
  service.create.mockImplementationOnce(async () => {
    editor.replace(next);
    return copy;
  });
  await session.save('copy');
  expect(editor.document).toEqual(next);
  expect(session.saveState).toBe('');
  await session.save('save');
  expect(service.update).not.toHaveBeenCalled();
  expect(service.create).toHaveBeenCalledTimes(2);
});

/**
 * Story E2-47: the engine stops keeping the open label before a Drive file's check, which puts the file's resources, and
 * keeps it again once the open ends, however it ends.
 */
function engineFixture(withLibrary = false) {
  const order: string[] = [];
  const next = defaultDocument();
  const service = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    pickFile: vi.fn(async (): Promise<DriveFile | null> => ({ id: 'next', name: 'next.mbs.json', version: '1' })),
    inspectFile: vi.fn(),
    openSpreadsheet: vi.fn(),
    open: vi.fn(async () => {
      order.push('download');
      return new File([serializeDocument(next)], 'next.mbs.json');
    }),
    create: vi.fn(),
    update: vi.fn(),
    ...(withLibrary ? { storage: { project: 'test' } as GoogleDriveService['storage'] } : {}),
  } satisfies GoogleDriveService;
  libraryFiles.read = async () => {
    order.push('download');
    return new File([serializeDocument(next)], 'next.mbs.json');
  };
  const editor = createEditorStore(defaultDocument());
  const check = vi.fn(async (source?: File) => {
    order.push('check');
    return { document: parseDocument(await source!.text()) };
  });
  const status = vi.fn();
  const session = createDriveSession(service, {
    editor,
    files: { open: check, save: vi.fn() },
    prepare: async (document: LabelDocument) => ({ document }),
    status,
    replacing: () => {
      order.push('replacing');
      return () => order.push('ended');
    },
  });
  return { editor, session, order, check, next, status };
}

it("stops the engine keeping the label before a Drive file's check, and ends that once the open ends", async () => {
  const { editor, session, order, check, next } = engineFixture();
  expect(await session.open()).toBe(true);
  expect(order).toEqual(['download', 'replacing', 'check', 'ended']);
  expect(editor.document.title).toBe(next.title);
  // A file that fails its check ends it too.
  order.length = 0;
  check.mockImplementationOnce(async () => {
    order.push('check');
    throw new Error('Document validation failed: bad');
  });
  await session.open();
  expect(order).toEqual(['download', 'replacing', 'check', 'ended']);
});

it("stops the engine keeping the label before a Drive library file's check, and ends that once the open ends", async () => {
  const { editor, session, order, check } = engineFixture(true);
  const before = editor.documentSession;
  vi.stubGlobal('confirm', () => {
    order.push('confirm');
    return true;
  });
  const file = { id: 'next', name: 'next.mbs.json', version: '1' } as never;
  await session.openLibrary(file, false, new AbortController().signal);
  expect(order).toEqual(['download', 'replacing', 'check', 'confirm', 'ended']);
  expect(editor.documentSession).not.toBe(before);
  // A file that fails its check ends it too, and so does a replace the user declines.
  order.length = 0;
  check.mockImplementationOnce(async () => {
    order.push('check');
    throw new Error('Document validation failed: bad');
  });
  await session.openLibrary(file, false, new AbortController().signal);
  expect(order).toEqual(['download', 'replacing', 'check', 'ended']);
  order.length = 0;
  vi.stubGlobal('confirm', () => {
    order.push('declined');
    return false;
  });
  await session.openLibrary(file, false, new AbortController().signal);
  expect(order).toEqual(['download', 'replacing', 'check', 'declined', 'ended']);
});
