// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DataSource } from '@makersbrain/studio-editor';
import { tr } from '../../locale.js';
import { driveConfig, runtimeDriveConfig, type DriveConfig } from './config.js';
import type { DriveLaunch } from './launch.js';
import {
  authorize,
  DriveError,
  fileScope,
  folderType,
  installScope,
  select,
  selectFiles,
  settingsScope,
  spreadsheetType,
  type Selection,
} from './google.js';
import { createStorage, DriveHttpError, type StorageFile } from './storage.js';
import { sheetSource } from './sheets.js';

export { DriveError };
export type DriveFile = { id: string; name: string; version: string; mimeType?: string; size?: string };
export interface GoogleDriveService {
  storage?: ReturnType<typeof createStorage>;
  settings?: () => GoogleDriveService;
  onExpired?(listener: () => void): () => void;
  install?(): Promise<void>;
  connect(signal?: AbortSignal, launch?: DriveLaunch): Promise<void>;
  disconnect(): void;
  pickFile(kind: Selection, signal?: AbortSignal): Promise<DriveFile | null>;
  inspectFile(id: string, signal?: AbortSignal): Promise<StorageFile>;
  open(file: DriveFile, byteLimit?: number, signal?: AbortSignal): Promise<File>;
  openSpreadsheet(file: DriveFile, signal: AbortSignal): Promise<DataSource>;
  create(parentId: string, name: string, data: Blob): Promise<DriveFile>;
  update(file: DriveFile, data: Blob): Promise<DriveFile>;
}

export class DriveConflict extends DriveError {
  constructor(readonly latest: DriveFile) {
    super(
      tr(
        'This file changed in Drive. Reload it or save a copy.',
        'Ce fichier a changé dans Drive. Rechargez-le ou enregistrez une copie.',
      ),
    );
  }
}
export class DriveExpired extends DriveError {
  constructor() {
    super(
      tr(
        'Drive access expired. Sign in again. Your changes are still here.',
        'Accès à Drive expiré. Reconnectez-vous. Vos modifications restent ici.',
      ),
    );
  }
}
export function driveMessage(reason: unknown) {
  return reason instanceof DriveError
    ? reason.message
    : tr(
        'Drive operation failed. Check your connection and try again.',
        'Opération Drive impossible. Vérifiez la connexion et réessayez.',
      );
}

type Metadata = StorageFile;
const fields =
  'id,name,version,mimeType,size,trashed,ownedByMe,parents,shared,driveId,webViewLink,modifiedTime,sha256Checksum,appProperties,capabilities(canEdit,canAddChildren,canDownload)';
const files = '/drive/v3/files';
const tooLarge = () => new DriveError(tr('Choose a smaller file.', 'Choisissez un fichier plus petit.'));
function checkedId(id: string) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id))
    throw new DriveError(tr('Invalid Drive file.', 'Fichier Drive invalide.'));
  return id;
}
function validateFile(file: Metadata, expectedId?: string): Metadata {
  if (
    file.trashed ||
    typeof file.name !== 'string' ||
    typeof file.version !== 'string' ||
    !/^\d+$/.test(file.version) ||
    !checkedId(file.id) ||
    (expectedId && expectedId !== file.id)
  )
    throw new DriveError(tr('Drive file unavailable.', 'Fichier Drive indisponible.'));
  return file;
}
async function metadata(response: Response, expectedId?: string) {
  return validateFile(await response.json(), expectedId);
}
async function download(response: Response, file: DriveFile, limit: number) {
  if (!response.body) throw new DriveError(tr('Empty Drive file.', 'Fichier Drive vide.'));
  const reader = response.body.getReader();
  const parts: BlobPart[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge();
    }
    parts.push(value);
  }
  return new File(parts, file.name, { type: response.headers.get('content-type')?.split(';')[0] });
}

export function configuredDrive() {
  const runtime = document.querySelector<HTMLMetaElement>('meta[name="mb-studio-drive"]');
  const config = runtime
    ? runtimeDriveConfig(runtime.content, location.origin)
    : driveConfig({
        VITE_GOOGLE_CLIENT_ID: import.meta.env.VITE_GOOGLE_CLIENT_ID,
        VITE_GOOGLE_PICKER_API_KEY: import.meta.env.VITE_GOOGLE_PICKER_API_KEY,
        VITE_GOOGLE_CLOUD_PROJECT_NUMBER: import.meta.env.VITE_GOOGLE_CLOUD_PROJECT_NUMBER,
      });
  return config ? createDrive(config) : undefined;
}

export function createDrive(
  config: DriveConfig,
  scope: typeof fileScope | typeof settingsScope = fileScope,
): GoogleDriveService {
  let session = new AbortController();
  let resource: { id: string; key: string } | undefined;
  let grant: Awaited<ReturnType<typeof authorize>> | undefined;
  let writing = false;
  let expires: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  function disconnect() {
    clearTimeout(expires);
    session.abort();
    session = new AbortController();
    resource = undefined;
    grant = undefined;
  }
  function expire() {
    disconnect();
    for (const listener of listeners) listener();
  }
  function operationSignal(signal?: AbortSignal) {
    return signal ? AbortSignal.any([session.signal, signal]) : session.signal;
  }
  function access(signal: AbortSignal) {
    signal.throwIfAborted();
    if (!grant || grant.until <= Date.now()) {
      expire();
      throw new DriveExpired();
    }
    return grant.token;
  }
  async function request(
    signal: AbortSignal,
    path: string,
    method = 'GET',
    body?: Blob,
    headers: Record<string, string> = {},
  ) {
    const token = access(signal);
    const sheets = path.startsWith('/v4/spreadsheets/');
    const response = await fetch((sheets ? 'https://sheets.googleapis.com' : 'https://www.googleapis.com') + path, {
      method,
      body,
      signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      headers: { ...headers, Authorization: 'Bearer ' + token },
    });
    signal.throwIfAborted();
    if (response.status === 401) {
      expire();
      throw new DriveExpired();
    }
    if (sheets && response.status === 400)
      throw new DriveError(tr('Check the sheet and range.', 'Vérifiez la feuille et la plage.'));
    if (sheets && response.status === 403)
      throw new DriveError(
        tr(
          'Check your spreadsheet access and that the Google Sheets API is enabled.',
          'Vérifiez vos droits sur la feuille et l’activation de l’API Google Sheets.',
        ),
      );
    if (!response.ok) {
      const error = await response.json().catch(() => undefined);
      throw new DriveHttpError(response.status, error?.error?.errors?.[0]?.reason);
    }
    return response;
  }
  // Only attach a resource key to requests for the exact file that Drive opened.
  function fileHeaders(id: string): Record<string, string> {
    return resource?.id === id ? { 'X-Goog-Drive-Resource-Keys': id + '/' + resource.key } : {};
  }
  async function inspect(signal: AbortSignal, id: string) {
    return metadata(
      await request(signal, files + '/' + checkedId(id) + '?fields=' + fields, 'GET', undefined, fileHeaders(id)),
      id === 'root' ? undefined : id,
    );
  }
  async function checkVersion(signal: AbortSignal, file: DriveFile) {
    const current = await inspect(signal, file.id);
    signal.throwIfAborted();
    if (current.version !== file.version)
      throw new DriveError(
        tr('The file changed while loading. Open it again.', 'Fichier modifié pendant la lecture. Rouvrez-le.'),
      );
  }
  async function write<T>(operation: (signal: AbortSignal) => Promise<T>) {
    if (writing) throw new DriveError(tr('A save is already in progress.', 'Un enregistrement est déjà en cours.'));
    writing = true;
    try {
      return await operation(session.signal);
    } finally {
      writing = false;
    }
  }
  return {
    onExpired(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    settings: scope === fileScope ? () => createDrive(config, settingsScope) : undefined,
    storage: createStorage({
      project: config.appId,
      privateSpace: scope === settingsScope,
      fields,
      checkedId,
      validateFile,
      signal: operationSignal,
      request,
      inspect,
      write,
      pick: (signal) => selectFiles(config, access(signal), 'assets', signal),
    }),
    // Installation is opt-in. Never use its token for file access or replace the current grant.
    install:
      scope === fileScope
        ? async () => {
            await authorize(config, session.signal, installScope);
          }
        : undefined,
    async connect(cancel, launch) {
      cancel?.throwIfAborted();
      disconnect();
      const signal = operationSignal(cancel);
      const next = await authorize(config, signal, scope, launch?.userId);
      signal.throwIfAborted();
      if (launch?.resourceKey) resource = { id: launch.id, key: launch.resourceKey };
      grant = next;
      if (typeof window !== 'undefined')
        expires = setTimeout(
          () => {
            if (grant === next) expire();
          },
          Math.max(0, next.until - Date.now()),
        );
    },
    disconnect,
    inspectFile(id, cancel) {
      return inspect(operationSignal(cancel), id);
    },
    async pickFile(kind, cancel) {
      const signal = operationSignal(cancel);
      const id = await select(config, access(signal), kind, signal);
      if (!id) return null;
      const file = await inspect(signal, id);
      if ((kind === 'folder') !== (file.mimeType === folderType))
        throw new DriveError(tr('Invalid Drive selection.', 'Sélection Drive invalide.'));
      if (kind === 'folder' && !file.capabilities?.canAddChildren)
        throw new DriveError(tr('Read-only folder.', 'Dossier en lecture seule.'));
      if (kind === 'logo' && !['image/png', 'image/svg+xml'].includes(file.mimeType))
        throw new DriveError(tr('Choose a PNG or SVG logo.', 'Choisissez un logo PNG ou SVG.'));
      if (kind === 'spreadsheet' && file.mimeType !== spreadsheetType)
        throw new DriveError(tr('Choose a Google spreadsheet.', 'Choisissez une feuille de calcul Google.'));
      return file;
    },
    async open(file, limit = Infinity, cancel) {
      const signal = operationSignal(cancel);
      if (Number(file.size) > limit) throw tooLarge();
      const response = await request(
        signal,
        files + '/' + checkedId(file.id) + '?alt=media',
        'GET',
        undefined,
        fileHeaders(file.id),
      );
      const data = await download(response, file, limit);
      await checkVersion(signal, file);
      return data;
    },
    async openSpreadsheet(file, cancel) {
      if (file.mimeType !== spreadsheetType)
        throw new DriveError(tr('Choose a Google spreadsheet.', 'Choisissez une feuille de calcul Google.'));
      const path = '/v4/spreadsheets/' + checkedId(file.id);
      return sheetSource(file, cancel, async (suffix, limit, stop) => {
        const signal = operationSignal(stop);
        const response = await request(signal, path + suffix);
        const bytes = await download(response, file, limit);
        const json: unknown = JSON.parse(await bytes.text());
        signal.throwIfAborted();
        if (suffix.startsWith('/values/')) await checkVersion(signal, file);
        return json;
      });
    },
    create(parentId, name, data) {
      return write(async (signal) => {
        const boundary = crypto.randomUUID();
        const header = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n';
        const info = JSON.stringify({ name, parents: [checkedId(parentId)], mimeType: 'application/json' });
        const body = new Blob([header, info, '\r\n', header, data, '\r\n--' + boundary + '--\r\n'], {
          type: 'multipart/related; boundary=' + boundary,
        });
        try {
          return await metadata(
            await request(signal, '/upload' + files + '?uploadType=multipart&fields=' + fields, 'POST', body),
          );
        } catch (reason) {
          if (reason instanceof DriveExpired) throw reason;
          throw new DriveError(
            tr(
              'Could not confirm file creation. Check the Drive folder before trying again.',
              'Création non confirmée. Vérifiez le dossier Drive avant de réessayer.',
            ),
          );
        }
      });
    },
    update(file, data) {
      return write(async (signal) => {
        const latest = await inspect(signal, file.id);
        if (!latest.capabilities?.canEdit)
          throw new DriveError(tr('Read-only file. Save a copy.', 'Fichier en lecture seule. Enregistrez une copie.'));
        if (file.version !== latest.version) throw new DriveConflict(latest);
        // Drive v3 version is a preflight check, not an atomic compare-and-swap.
        const url = '/upload' + files + '/' + checkedId(file.id) + '?uploadType=media&fields=' + fields;
        return metadata(await request(signal, url, 'PATCH', data, fileHeaders(file.id)), file.id);
      });
    },
  };
}
