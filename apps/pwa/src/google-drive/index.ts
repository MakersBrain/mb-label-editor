// SPDX-License-Identifier: AGPL-3.0-or-later
import { driveConfig, type DriveConfig } from './config.js';
import { authorize, DriveError, folderType, select, type Selection } from './google.js';

export { DriveError };
export type DriveFile = { id: string; name: string; version: string };
export interface GoogleDriveService {
  connect(): Promise<void>;
  disconnect(): void;
  pickFile(kind: Selection): Promise<DriveFile | null>;
  open(file: DriveFile, byteLimit?: number): Promise<File>;
  create(parentId: string, name: string, data: Blob): Promise<DriveFile>;
  update(file: DriveFile, data: Blob): Promise<DriveFile>;
}

export class DriveConflict extends DriveError {
  constructor(readonly latest: DriveFile) {
    super('Ce fichier a changé dans Drive. Rechargez-le ou enregistrez une copie.');
  }
}
export class DriveExpired extends DriveError {
  constructor() {
    super('Accès à Drive expiré. Reconnectez-vous. Vos modifications restent ici.');
  }
}
export function driveMessage(reason: unknown) {
  return reason instanceof DriveError
    ? reason.message
    : 'Opération Drive impossible. Vérifiez la connexion et réessayez.';
}

type Metadata = DriveFile & {
  mimeType: string;
  size?: string;
  trashed?: boolean;
  capabilities?: { canEdit?: boolean; canAddChildren?: boolean };
};
const fields = 'id,name,version,mimeType,size,trashed,capabilities(canEdit,canAddChildren)';
const files = '/drive/v3/files';
const tooLarge = () => new DriveError('Choisissez un fichier plus petit.');
function checkedId(id: string) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new DriveError('Fichier Drive invalide.');
  return id;
}
async function metadata(response: Response, expectedId?: string): Promise<Metadata> {
  const file: Metadata = await response.json();
  if (
    file.trashed ||
    typeof file.name !== 'string' ||
    typeof file.version !== 'string' ||
    !/^\d+$/.test(file.version) ||
    !checkedId(file.id) ||
    (expectedId && expectedId !== file.id)
  )
    throw new DriveError('Fichier Drive indisponible.');
  return file;
}
async function download(response: Response, file: DriveFile, limit: number) {
  if (!response.body) throw new DriveError('Fichier Drive vide.');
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
  const config = driveConfig({
    VITE_GOOGLE_CLIENT_ID: import.meta.env.VITE_GOOGLE_CLIENT_ID,
    VITE_GOOGLE_PICKER_API_KEY: import.meta.env.VITE_GOOGLE_PICKER_API_KEY,
    VITE_GOOGLE_CLOUD_PROJECT_NUMBER: import.meta.env.VITE_GOOGLE_CLOUD_PROJECT_NUMBER,
  });
  return config ? createDrive(config) : undefined;
}

export function createDrive(config: DriveConfig): GoogleDriveService {
  let session = new AbortController();
  let grant: Awaited<ReturnType<typeof authorize>> | undefined;
  let writing = false;
  function disconnect() {
    session.abort();
    session = new AbortController();
    grant = undefined;
  }
  function access(signal: AbortSignal) {
    signal.throwIfAborted();
    if (!grant || grant.until <= Date.now()) {
      disconnect();
      throw new DriveExpired();
    }
    return grant.token;
  }
  async function request(signal: AbortSignal, path: string, method = 'GET', body?: Blob) {
    const token = access(signal);
    const response = await fetch('https://www.googleapis.com' + path, {
      method,
      body,
      signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token },
    });
    signal.throwIfAborted();
    if (response.status === 401) {
      disconnect();
      throw new DriveExpired();
    }
    if (!response.ok) throw new DriveError('Échec de la requête Drive. Vérifiez vos droits et la connexion.');
    return response;
  }
  async function inspect(signal: AbortSignal, id: string) {
    return metadata(await request(signal, files + '/' + checkedId(id) + '?fields=' + fields), id);
  }
  async function write(operation: (signal: AbortSignal) => Promise<DriveFile>) {
    if (writing) throw new DriveError('Un enregistrement est déjà en cours.');
    writing = true;
    try {
      return await operation(session.signal);
    } finally {
      writing = false;
    }
  }
  return {
    async connect() {
      disconnect();
      const { signal } = session;
      const next = await authorize(config, signal);
      signal.throwIfAborted();
      grant = next;
    },
    disconnect,
    async pickFile(kind) {
      const { signal } = session;
      const id = await select(config, access(signal), kind, signal);
      if (!id) return null;
      const file = await inspect(signal, id);
      if ((kind === 'folder') !== (file.mimeType === folderType)) throw new DriveError('Sélection Drive invalide.');
      if (kind === 'folder' && !file.capabilities?.canAddChildren) throw new DriveError('Dossier en lecture seule.');
      if (kind === 'logo' && !['image/png', 'image/svg+xml'].includes(file.mimeType))
        throw new DriveError('Choisissez un logo PNG ou SVG.');
      return file;
    },
    async open(file, limit = Infinity) {
      const { signal } = session;
      const response = await request(signal, files + '/' + checkedId(file.id) + '?alt=media');
      const data = await download(response, file, limit);
      const current = await inspect(signal, file.id);
      if (current.version !== file.version) throw new DriveError('Fichier modifié pendant la lecture. Rouvrez-le.');
      return data;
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
          throw new DriveError('Création non confirmée. Vérifiez le dossier Drive avant de réessayer.');
        }
      });
    },
    update(file, data) {
      return write(async (signal) => {
        const latest = await inspect(signal, file.id);
        if (!latest.capabilities?.canEdit) throw new DriveError('Fichier en lecture seule. Enregistrez une copie.');
        if (file.version !== latest.version) throw new DriveConflict(latest);
        // Drive v3 version is a preflight check, not an atomic compare-and-swap.
        const url = '/upload' + files + '/' + checkedId(file.id) + '?uploadType=media&fields=' + fields;
        return metadata(await request(signal, url, 'PATCH', data), file.id);
      });
    },
  };
}
