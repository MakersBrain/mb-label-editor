// SPDX-License-Identifier: AGPL-3.0-or-later
import { sha256 } from '@makersbrain/studio-editor';
import { folderType, DriveError } from './google.js';
import type { DriveFile } from './index.js';
import { tr } from '../../locale.js';

export type StorageFile = DriveFile & {
  mimeType: string;
  trashed?: boolean;
  ownedByMe?: boolean;
  parents?: string[];
  driveId?: string;
  shared?: boolean;
  webViewLink?: string;
  modifiedTime?: string;
  sha256Checksum?: string;
  appProperties?: Record<string, string>;
  capabilities?: { canEdit?: boolean; canAddChildren?: boolean; canDownload?: boolean };
};
export type Account = { permissionId: string; displayName?: string; emailAddress?: string };
export type Storage = ReturnType<typeof createStorage>;

export class DriveHttpError extends DriveError {
  constructor(
    readonly status: number,
    readonly reason?: string,
  ) {
    super(
      reason === 'storageQuotaExceeded'
        ? tr('Your Drive is full. Save a local copy.', 'Drive est plein. Enregistrez une copie locale.')
        : tr(
            'Drive request failed. Check your permissions and connection.',
            'Échec de la requête Drive. Vérifiez vos droits et la connexion.',
          ),
    );
  }
}

interface Transport {
  project: string;
  privateSpace: boolean;
  fields: string;
  signal(signal?: AbortSignal): AbortSignal;
  request(
    signal: AbortSignal,
    path: string,
    method?: string,
    body?: Blob,
    headers?: Record<string, string>,
  ): Promise<Response>;
  inspect(signal: AbortSignal, id: string): Promise<StorageFile>;
  checkedId(id: string): string;
  validateFile(file: StorageFile, id?: string): StorageFile;
  write<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T>;
  pick(signal: AbortSignal): Promise<string[]>;
}

const files = '/drive/v3/files';
const json = (value: unknown) => new Blob([JSON.stringify(value)], { type: 'application/json' });
export function invalid() {
  return new DriveError(
    tr(
      'Invalid or changed Drive item. Refresh and try again.',
      'Élément Drive invalide ou modifié. Actualisez et réessayez.',
    ),
  );
}
export function driveUrl(file: StorageFile) {
  if (file.webViewLink) {
    try {
      const url = new URL(file.webViewLink);
      if (url.origin === 'https://drive.google.com' && !url.username && !url.password) return url.href;
    } catch {
      /* use the file ID */
    }
  }
  return 'https://drive.google.com/open?id=' + encodeURIComponent(file.id);
}

async function retryRead<T>(signal: AbortSignal, operation: () => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const result = await operation();
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (
        attempt >= 2 ||
        !(error instanceof DriveHttpError) ||
        !(
          error.status === 429 ||
          error.status >= 500 ||
          error.reason === 'rateLimitExceeded' ||
          error.reason === 'userRateLimitExceeded'
        )
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, (250 + Math.random() * 200) * 2 ** attempt));
    }
  }
}

export function createStorage(api: Transport) {
  const { project, fields, checkedId, privateSpace } = api;
  const space = privateSpace ? 'appDataFolder' : 'drive';
  const inspect = (id: string, cancel?: AbortSignal) => {
    const signal = api.signal(cancel);
    return retryRead(signal, () => api.inspect(signal, id));
  };
  async function account(cancel?: AbortSignal): Promise<Account> {
    const signal = api.signal(cancel);
    const { user } = await retryRead(signal, async () =>
      (await api.request(signal, '/drive/v3/about?fields=user(permissionId,displayName,emailAddress)')).json(),
    );
    if (!user || typeof user.permissionId !== 'string' || !/^[\w-]+$/.test(user.permissionId)) throw invalid();
    return user;
  }
  async function list(query: string, cancel?: AbortSignal, onPage?: (page: StorageFile[]) => void) {
    const signal = api.signal(cancel);
    const all = new Map<string, StorageFile>();
    const tokens = new Set<string>();
    let token = '';
    let restarted = false;
    do {
      const params = new URLSearchParams({
        q: 'trashed = false and (' + query + ')',
        spaces: space,
        corpora: 'user',
        fields: 'nextPageToken,incompleteSearch,files(' + fields + ')',
        pageSize: '100',
      });
      if (token) params.set('pageToken', token);
      try {
        const data = await retryRead(signal, async () => (await api.request(signal, files + '?' + params)).json());
        if (!Array.isArray(data.files)) throw invalid();
        const page = data.files.map((file: StorageFile) => api.validateFile(file)) as StorageFile[];
        for (const file of page) all.set(file.id, file);
        onPage?.(page);
        if (data.incompleteSearch)
          throw new DriveError(
            tr('Incomplete listing. Refresh to continue.', 'Liste incomplète. Actualisez pour continuer.'),
          );
        token = data.nextPageToken ?? '';
        if (typeof token !== 'string' || tokens.has(token)) throw invalid();
        tokens.add(token);
      } catch (error) {
        if (!token || restarted || !(error instanceof DriveHttpError) || error.status !== 400) throw error;
        restarted = true;
        token = '';
        tokens.clear();
        all.clear();
        continue;
      }
      if (!token) break;
    } while (true);
    return [...all.values()];
  }

  async function upload(signal: AbortSignal, info: Record<string, unknown>, data?: Blob) {
    if (!data) return api.request(signal, files + '?fields=' + fields, 'POST', json(info));
    if (data.size <= 5_000_000) {
      const boundary = crypto.randomUUID();
      const body = new Blob(
        [
          '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
          json(info),
          '\r\n--' + boundary + '\r\nContent-Type: ' + data.type + '\r\n\r\n',
          data,
          '\r\n--' + boundary + '--\r\n',
        ],
        { type: 'multipart/related; boundary=' + boundary },
      );
      return api.request(signal, '/upload' + files + '?uploadType=multipart&fields=' + fields, 'POST', body);
    }
    const start = await api.request(
      signal,
      '/upload' + files + '?uploadType=resumable&fields=' + fields,
      'POST',
      json(info),
      { 'X-Upload-Content-Type': data.type, 'X-Upload-Content-Length': String(data.size) },
    );
    const url = new URL(start.headers.get('Location') ?? '');
    if (
      url.origin !== 'https://www.googleapis.com' ||
      url.pathname !== '/upload' + files ||
      !url.searchParams.has('upload_id')
    )
      throw invalid();
    return api.request(signal, url.pathname + url.search, 'PUT', data);
  }

  function create(
    user: Account,
    parent: string,
    name: string,
    properties: Record<string, string>,
    data?: Blob,
    cancel?: AbortSignal,
  ) {
    return api.write(async () => {
      const signal = api.signal(cancel);
      const digest = data ? await sha256(await data.arrayBuffer()) : '';
      const info = {
        name,
        parents: [checkedId(parent)],
        mimeType: data?.type ?? folderType,
        appProperties: properties,
      };
      // A receipt contains no file name, content, token or upload URL. An uncertain
      // write can only be retried with the same Drive ID under this account.
      const key =
        'mb-drive-pending:' +
        [project, user.permissionId, space, await sha256(await json([info, digest]).arrayBuffer())].join(':');
      signal.throwIfAborted();
      const pending = localStorage.getItem(key);
      let id = pending;
      if (!id) {
        const generated = await api.request(signal, files + '/generateIds?count=1&space=' + space);
        id = checkedId((await generated.json()).ids?.[0]);
        signal.throwIfAborted();
        localStorage.setItem(key, id);
      }
      const expected = checkedId(id);
      async function verify() {
        const item = await inspect(expected, signal);
        if (
          item.mimeType !== info.mimeType ||
          (!privateSpace && !item.parents?.includes(parent)) ||
          Object.entries(properties).some(([k, v]) => item.appProperties?.[k] !== v) ||
          (data && (Number(item.size) !== data.size || (item.sha256Checksum && item.sha256Checksum !== digest)))
        )
          throw invalid();
        localStorage.removeItem(key);
        return item;
      }
      if (pending) {
        try {
          return await verify();
        } catch (error) {
          if (!(error instanceof DriveHttpError && error.status === 404)) throw error;
        }
      }
      try {
        const result = await upload(signal, { ...info, id: expected }, data);
        api.validateFile(await result.json(), expected);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof DriveHttpError && error.status < 500 && error.status !== 409) throw error;
        try {
          return await verify();
        } catch {
          signal.throwIfAborted();
          throw new DriveError(
            tr(
              'Upload unconfirmed. Check Drive before retrying.',
              'Envoi non confirmé. Vérifiez Drive avant de réessayer.',
            ),
          );
        }
      }
      return verify();
    });
  }

  return {
    project,
    inspect,
    account,
    list,
    create,
    children: (parent: string, signal?: AbortSignal, onPage?: (page: StorageFile[]) => void) =>
      list("'" + checkedId(parent) + "' in parents", signal, onPage),
    async pickAssets(cancel?: AbortSignal) {
      const signal = api.signal(cancel);
      const ids = await api.pick(signal);
      const result: StorageFile[] = [];
      for (const id of new Set(ids)) result.push(await inspect(checkedId(id), signal));
      return result;
    },
    mark(folder: StorageFile, properties: Record<string, string>, cancel?: AbortSignal) {
      return api.write(async () => {
        const signal = api.signal(cancel);
        const current = await inspect(folder.id, signal);
        if (
          privateSpace ||
          current.version !== folder.version ||
          current.mimeType !== folderType ||
          !current.capabilities?.canEdit
        )
          throw invalid();
        const result = await api.request(
          signal,
          files + '/' + checkedId(folder.id) + '?fields=' + fields,
          'PATCH',
          json({ appProperties: properties }),
        );
        const marked = api.validateFile(await result.json(), folder.id);
        if (
          marked.parents?.[0] !== folder.parents?.[0] ||
          marked.shared !== folder.shared ||
          Object.entries(properties).some(([key, value]) => marked.appProperties?.[key] !== value)
        )
          throw invalid();
        return marked;
      });
    },
    removeSnapshot: async (item: StorageFile, cancel?: AbortSignal) => {
      const signal = api.signal(cancel);
      const current = await inspect(item.id, signal);
      if (!privateSpace || current.version !== item.version || current.appProperties?.mbKind !== 'settings')
        throw invalid();
      await api.request(signal, files + '/' + checkedId(item.id), 'DELETE');
    },
  };
}
