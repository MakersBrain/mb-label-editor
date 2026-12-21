// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StorageFile } from './storage.js';

const limit = 64 * 1024 * 1024;
type Entry = { key: string; account: string; used: number; file: File };

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>) {
  const request = indexedDB.open('makersbrain-drive-cache', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('files', { keyPath: 'key' }).createIndex('account', 'account');
  };
  const db = await result(request);
  try {
    const tx = db.transaction('files', mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const [value] = await Promise.all([work(tx.objectStore('files')), done]);
    return value;
  } finally {
    db.close();
  }
}

/**
 * Offline copies of Drive library files. Entries are scoped to one account and one library and keyed by the
 * file's id and version, so another library or a newer Drive revision never reuses them; the size limit applies
 * per account.
 */
export function driveCache(account: string, library: string) {
  const key = (file: StorageFile) => [account, library, file.id, file.version].join(':');
  return {
    read: (item: StorageFile) =>
      transaction('readwrite', async (store) => {
        const entry: Entry | undefined = await result(store.get(key(item)));
        if (entry) {
          entry.used = Date.now();
          await result(store.put(entry));
        }
        return entry?.file;
      }),
    /** True when this version of the file is cached; unlike `read`, it does not count as a use. */
    has: (item: StorageFile) =>
      transaction('readonly', async (store) => (await result(store.getKey(key(item)))) !== undefined),
    write: (item: StorageFile, file: File, signal: AbortSignal) =>
      transaction('readwrite', async (store) => {
        const entries: Entry[] = await result(store.index('account').getAll(account));
        signal.throwIfAborted();
        let size = file.size;
        for (const entry of entries.sort((a, b) => b.used - a.used)) {
          if (entry.key === key(item)) continue;
          if (size + entry.file.size > limit) store.delete(entry.key);
          else size += entry.file.size;
        }
        await result(store.put({ key: key(item), account, file, used: Date.now() }));
      }),
    clear: () =>
      transaction('readwrite', async (store) => {
        const keys = await result(store.index('account').getAllKeys(account));
        for (const id of keys) store.delete(id);
      }),
  };
}
