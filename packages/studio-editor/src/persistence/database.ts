// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LabelDocument, Resource, TemplateData } from '../model/model.js';
import { portableOrigins, portableResource } from '../core/resources.js';

const DB_NAME = 'makersbrain-studio';
const DB_VERSION = 1;
export type StoreName = 'documents' | 'autosaves' | 'templates' | 'assets' | 'recent' | 'preferences' | 'jobs';
export interface PersistedJob {
  id: string;
  documentId: string;
  createdAt: string;
  state: string;
  route: string;
  resumable: boolean;
  details?: unknown;
}
export interface RecentItem {
  id: string;
  kind: 'document' | 'template' | 'asset';
  openedAt: string;
}
/**
 * The shape of the stored preferences, by key. Persistence does not know it: the layer that owns the preferences
 * fills this interface in by module augmentation (src/preferences.ts declares `editor: EditorPreferences`).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled in by module augmentation
export interface StoredPreferences {}
type Preferences = StoredPreferences extends { editor: infer P } ? P : unknown;
const stores: StoreName[] = ['documents', 'autosaves', 'templates', 'assets', 'recent', 'preferences', 'jobs'];
export class EditorDatabase {
  #database?: Promise<IDBDatabase>;
  private open() {
    return (this.#database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        for (const name of stores)
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
  }
  async put<T>(store: StoreName, key: IDBValidKey, value: T) {
    const db = await this.open();
    const transaction = db.transaction(store, 'readwrite');
    const done = transactionComplete(transaction);
    const request = requestResult(transaction.objectStore(store).put(structuredClone(value), key));
    await Promise.all([request, done]);
  }
  async get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
    const db = await this.open();
    const transaction = db.transaction(store);
    const done = transactionComplete(transaction);
    const request = requestResult(transaction.objectStore(store).get(key));
    const [value] = await Promise.all([request, done]);
    return value as T | undefined;
  }
  async delete(store: StoreName, key: IDBValidKey) {
    const db = await this.open();
    const transaction = db.transaction(store, 'readwrite');
    const done = transactionComplete(transaction);
    const request = requestResult(transaction.objectStore(store).delete(key));
    await Promise.all([request, done]);
  }
  async entries<T>(store: StoreName): Promise<{ key: IDBValidKey; value: T }[]> {
    const db = await this.open();
    const transaction = db.transaction(store);
    const done = transactionComplete(transaction);
    const objectStore = transaction.objectStore(store);
    /* Queue both requests before yielding, while the transaction is active. */ const keysRequest = requestResult(
      objectStore.getAllKeys(),
    );
    const valuesRequest = requestResult(objectStore.getAll()) as Promise<T[]>;
    const [keys, values] = await Promise.all([keysRequest, valuesRequest, done]);
    return keys.map((key, index) => ({ key, value: values[index] }));
  }
  /** Resource origins are stored without their account, as in files; the open document keeps full keys. */
  saveDocument(document: LabelDocument) {
    return this.put('documents', document.id, portableOrigins(document));
  }
  async listDocuments() {
    return (await this.entries<LabelDocument>('documents'))
      .map((entry) => entry.value)
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }
  async removeDocument(id: string) {
    await this.delete('documents', id);
    await this.delete('autosaves', id);
  }
  autosave(document: LabelDocument) {
    return this.put('autosaves', document.id, {
      document: portableOrigins(document),
      savedAt: new Date().toISOString(),
    });
  }
  async latestAutosave() {
    const entries = await this.entries<{ document: LabelDocument; savedAt: string }>('autosaves');
    return entries.map((entry) => entry.value).sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
  }
  saveTemplate(id: string, template: TemplateData) {
    return this.put('templates', id, template);
  }
  saveAsset(asset: Resource) {
    return this.put('assets', asset.sha256, portableResource(asset));
  }
  saveJob(job: PersistedJob) {
    return this.put('jobs', job.id, job);
  }
  saveRecent(item: RecentItem) {
    return this.put('recent', `${item.kind}:${item.id}`, item);
  }
  async listRecent(limit = 20) {
    return (await this.entries<RecentItem>('recent'))
      .map((entry) => entry.value)
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
      .slice(0, limit);
  }
  /** The editor's preferences, stored as one value under the `editor` key. */
  savePreferences(preferences: Preferences): Promise<void> {
    return this.put('preferences', 'editor', preferences);
  }
  getPreferences(): Promise<Preferences | undefined> {
    return this.get<Preferences>('preferences', 'editor');
  }
}
const requestResult = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const transactionComplete = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () => {
      /* onabort carries the final transaction error */
    };
  });

export interface Autosaver {
  (document: LabelDocument): void;
  flush(): Promise<void>;
  dispose(): Promise<void>;
}
/**
 * Debounces autosaves by `intervalMs`, but never waits longer than `maxWaitMs`
 * after the first unsaved change, so continuous editing still lands on disk.
 * Documents are treated as immutable; `put()` clones what it stores.
 */
export function createAutosaver(
  database: Pick<EditorDatabase, 'autosave'>,
  intervalMs = 1500,
  onError: (error: unknown) => void = () => {},
  maxWaitMs = 5000,
  onSaved: (document: LabelDocument) => void = () => {},
) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pending: LabelDocument | undefined;
  let firstPendingAt: number | undefined;
  let inFlight = Promise.resolve();
  let disposed = false;
  const queue = () => {
    const document = pending;
    pending = undefined;
    firstPendingAt = undefined;
    if (!document) return inFlight;
    inFlight = inFlight
      .catch(() => {})
      .then(() => database.autosave(document))
      .then(() => onSaved(document));
    return inFlight;
  };
  const autosaver = ((document: LabelDocument) => {
    if (disposed) return;
    // A quick switch to a new document must not discard the previous draft.
    if (pending && pending.id !== document.id) void queue().catch(onError);
    pending = document;
    const now = Date.now();
    firstPendingAt ??= now;
    if (timeout) clearTimeout(timeout);
    const delay = Math.max(0, Math.min(intervalMs, firstPendingAt + maxWaitMs - now));
    timeout = setTimeout(() => {
      timeout = undefined;
      void queue().catch(onError);
    }, delay);
  }) as Autosaver;
  autosaver.flush = async () => {
    if (timeout) {
      clearTimeout(timeout);
      timeout = undefined;
    }
    await queue();
  };
  autosaver.dispose = async () => {
    disposed = true;
    try {
      await autosaver.flush();
    } catch (error) {
      onError(error);
    }
  };
  return autosaver;
}
