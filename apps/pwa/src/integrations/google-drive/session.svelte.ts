// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  addElement,
  addResource,
  emptyLayout,
  importAsset,
  isStudioFileName,
  serializeDocument,
  studioFileName,
  uuid,
  type DataSource,
  type EditorStore,
  type LabelDocument,
} from '@makersbrain/studio-editor';
import { maxDataFileBytes } from '@makersbrain/studio-editor/data';
import { openDataFile } from '../../data/files.js';
import type { DocumentSessionDependencies } from '../../app/document-session.svelte.js';
import { maxTemplateBytes } from '../google-sheets/preview.js';
import { libraryText, tr } from '../../locale.js';
import type { DriveLaunch } from './launch.js';
import { spreadsheetType } from './google.js';
import { personalLibrary, type LibraryFile } from './library.svelte.js';
import { checkEmbedded, labelLimit } from './assets.js';
import {
  DriveConflict,
  DriveError,
  DriveExpired,
  driveMessage,
  type DriveFile,
  type GoogleDriveService,
} from './index.js';

type Dependencies = Pick<DocumentSessionDependencies, 'editor' | 'files' | 'prepare' | 'status' | 'replacing'>;
type Link = {
  session: number;
  file: DriveFile;
  documentId: string;
  saved: LabelDocument;
  libraryFile?: boolean;
  readOnly?: boolean;
};

export function createDriveSession(
  service: GoogleDriveService,
  { editor, files, prepare, status, replacing }: Dependencies,
) {
  let connected = $state(false);
  let busy = $state(false);
  let link = $state.raw<Link>();
  let conflict = $state.raw<DriveFile>();
  let epoch = 0;
  let readingData = false;
  const library = service.storage && personalLibrary(service, service.storage);
  const target = () => (link?.session === editor.documentSession ? link : undefined);

  service.onExpired?.(() => {
    // Data reports read failures in its own alert.
    const report = !readingData;
    reset();
    if (report) status(driveMessage(new DriveExpired()));
  });
  function disconnect() {
    reset();
    service.disconnect();
  }
  function reset() {
    ++epoch;
    library?.reset();
    readingData = false;
    connected = false;
    busy = false;
    link = undefined;
    conflict = undefined;
  }
  async function run<T>(action: (current: () => boolean) => Promise<T>) {
    if (busy) return;
    const session = editor.documentSession;
    const generation = epoch;
    const current = () => generation === epoch && session === editor.documentSession;
    busy = true;
    try {
      return await action(current);
    } catch (reason) {
      if (!current() || (reason instanceof DOMException && reason.name === 'AbortError')) return;
      if (reason instanceof DriveExpired) disconnect();
      if (reason instanceof DriveConflict) conflict = reason.latest;
      status(driveMessage(reason));
    } finally {
      if (generation === epoch) busy = false;
    }
  }
  // Reading data is independent of the linked label, including its save target.
  async function read<T>(signal: AbortSignal, action: () => Promise<T>) {
    signal.throwIfAborted();
    if (busy) throw new DriveError(tr('Drive is busy. Try again.', 'Drive est occupé. Réessayez.'));
    const generation = epoch;
    function check() {
      signal.throwIfAborted();
      if (generation !== epoch) throw new DOMException('Drive disconnected', 'AbortError');
    }
    readingData = true;
    busy = true;
    try {
      if (!connected) {
        await service.connect(signal);
        check();
        connected = true;
      }
      const result = await action();
      check();
      return result;
    } catch (reason) {
      if (generation === epoch && reason instanceof DriveExpired) disconnect();
      if (reason instanceof TypeError) throw new DriveError(driveMessage(reason));
      throw reason;
    } finally {
      if (generation === epoch) {
        busy = false;
        readingData = false;
      }
    }
  }
  async function openData(sheetsOnly: boolean, signal: AbortSignal, driveId?: string): Promise<DataSource | undefined> {
    return read<DataSource | undefined>(signal, async () => {
      const file = driveId
        ? await service.inspectFile(driveId, signal)
        : await service.pickFile(sheetsOnly ? 'spreadsheet' : 'data', signal);
      if (!file) return;
      if (file.mimeType === spreadsheetType) {
        const sheet = await service.openSpreadsheet(file, signal);
        return {
          ...sheet,
          read: (table, options, stop) => read(stop, () => sheet.read(table, options, stop)),
        };
      }
      if (sheetsOnly)
        throw new DriveError(tr('Choose a Google spreadsheet.', 'Choisissez une feuille de calcul Google.'));
      const source = await openDataFile(await service.open(file, maxDataFileBytes, signal), signal);
      return { ...source, driveId: file.id };
    });
  }
  function pickTemplate(signal: AbortSignal) {
    return read(signal, async () => {
      const file = await service.pickFile('label', signal);
      if (!file) return;
      const data = await service.open(file, maxTemplateBytes, signal);
      const opened = await files.open(data).catch(() => {
        throw new DriveError(tr('Choose a valid Studio label.', 'Choisissez une étiquette Studio valide.'));
      });
      return emptyLayout(opened.document);
    });
  }
  function open(reload?: DriveFile, launch?: DriveLaunch) {
    return run(async (current) => {
      const initial = editor.document;
      const libraryFile = !!launch || (!!reload && target()?.libraryFile);
      let file = reload;
      let readOnly = false;
      if (launch) {
        await service.connect(undefined, launch);
        if (!current()) return;
        connected = true;
        const selected = await service.inspectFile(launch.id);
        if (
          !isStudioFileName(selected.name) ||
          !['application/json', 'application/octet-stream', 'text/plain'].includes(selected.mimeType)
        )
          throw new DriveError(
            libraryText('Choose a .mbs.json file in Drive.', 'Choisissez un fichier .mbs.json dans Drive.'),
          );
        if (selected.capabilities?.canDownload === false)
          throw new DriveError(
            libraryText(
              'Drive does not allow downloading this file.',
              'Drive interdit le téléchargement de ce fichier.',
            ),
          );
        readOnly = selected.capabilities?.canEdit !== true;
        file = selected;
      } else if (!file) file = (await service.pickFile('label')) ?? undefined;
      if (!file || !current()) return;
      const data = await service.open(file, libraryFile ? labelLimit : undefined);
      if (!current()) return;
      // The current label leaves the engine before the file's check puts the new one's resources (story E2-47).
      const leaving = replacing?.();
      try {
        const opened = await files.open(data).catch(() => {
          throw new DriveError(
            launch
              ? libraryText('Invalid Studio document.', 'Document Studio invalide.')
              : 'Étiquette invalide. Choisissez un fichier Studio (.mbs.json).',
          );
        });
        if (libraryFile) await checkEmbedded(opened.document);
        if (!current()) return;
        if (initial !== editor.document)
          throw new DriveError('Document modifié pendant la lecture. Ouverture annulée.');
        // Copies made in Drive can have identical file contents. Give each open
        // its own browser draft and preserve the portable ID on linked updates.
        const id = reload ? initial.id : uuid();
        editor.replace({ ...opened.document, id });
        link = {
          session: editor.documentSession,
          file,
          documentId: opened.document.id,
          saved: editor.document,
          libraryFile,
          readOnly,
        };
        status(
          readOnly
            ? libraryText(
                'Read-only file. Save a copy to keep changes.',
                'Fichier en lecture seule. Enregistrez une copie pour conserver les modifications.',
              )
            : launch
              ? libraryText('Opened from Drive.', 'Fichier ouvert depuis Drive.')
              : 'Étiquette ouverte depuis Drive.',
        );
        return true;
      } finally {
        leaving?.();
      }
    });
  }
  function openLibrary(file: LibraryFile, template: boolean, cancel: AbortSignal) {
    return run(async (current) => {
      if (!library?.current) return;
      const signal = AbortSignal.any([cancel, library.signal]);
      const before = editor.document;
      const data = await library.read(file, signal);
      // The current label leaves the engine before the file's check puts the new one's resources (story E2-47).
      const leaving = replacing?.();
      try {
        const { document } = await files.open(data);
        await checkEmbedded(document);
        if (!current() || signal.aborted || before !== editor.document) return;
        if (
          !confirm(
            tr(
              'Replace this label with ' + file.name + '? Save any changes first.',
              'Remplacer cette étiquette par ' + file.name + ' ? Enregistrez vos modifications au préalable.',
            ),
          )
        )
          return;
        editor.replace(template ? emptyLayout(document) : { ...document, id: uuid() });
        link = template
          ? undefined
          : {
              session: editor.documentSession,
              file,
              documentId: document.id,
              saved: editor.document,
              libraryFile: true,
            };
        status(
          template
            ? tr('New label from template.', 'Nouvelle étiquette à partir du modèle.')
            : 'Étiquette ouverte depuis Drive.',
        );
      } finally {
        leaving?.();
      }
    });
  }
  function save(mode: 'save' | 'copy' | 'template', chooseFolder = false) {
    return run(async (current) => {
      const document = editor.document;
      const existing = mode === 'save' ? target() : undefined;
      if (existing?.readOnly) throw new DriveError(libraryText('Save a copy.', 'Enregistrez une copie.'));
      const destination = !existing && !chooseFolder && library?.current ? library : undefined;
      const signal = destination?.signal;
      if (
        library?.current &&
        mode !== 'template' &&
        document.template?.records.length &&
        !confirm(
          tr(
            'Include all records in this Drive label?',
            'Inclure tous les enregistrements dans cette étiquette Drive ?',
          ),
        )
      )
        return;
      const parent = existing || destination ? null : await service.pickFile('folder');
      if ((!existing && !destination && !parent) || !current()) return;
      const id = mode === 'copy' ? uuid() : (existing?.documentId ?? document.id);
      const source = mode === 'template' ? emptyLayout(document) : { ...document, id };
      const prepared = await prepare(source);
      if (!current()) return;
      const data = new Blob([serializeDocument(prepared.document)], { type: 'application/json' });
      if (destination || existing?.libraryFile) {
        if (data.size > labelLimit)
          throw new DriveError(
            tr('Label exceeds 8 MiB. Export it locally.', 'Étiquette de plus de 8 Mio. Exportez-la localement.'),
          );
        await checkEmbedded(prepared.document);
        if (!current() || signal?.aborted) return;
      }
      const suffix = mode === 'template' ? ' - modèle' : mode === 'copy' ? ' - copie' : '';
      const name = studioFileName(document.title, suffix);
      const saved = existing
        ? await service.update(existing.file, data)
        : destination
          ? await destination.saveLabel(mode === 'template' ? 'templates' : 'labels', name, data, signal)
          : await service.create(parent!.id, name, data);
      if (!current()) return;
      if (mode === 'template') {
        status('Modèle sans données enregistré dans Drive.');
        return;
      }
      const snapshot = mode === 'copy' ? editor.fork(id, document) : document;
      link = {
        session: editor.documentSession,
        file: saved,
        documentId: id,
        saved: snapshot,
        libraryFile: !!destination || existing?.libraryFile,
      };
      status(
        snapshot === editor.document
          ? 'Enregistré dans Drive.'
          : 'Version enregistrée dans Drive. Des modifications restent en local.',
      );
    });
  }
  return {
    library,
    openLibrary,
    install() {
      return run(async (current) => {
        if (!service.install) return;
        await service.install();
        if (current())
          status(
            libraryText(
              'Refresh Drive and choose Open with → MakersBrain Studio.',
              'Actualisez Drive et choisissez Ouvrir avec → MakersBrain Studio.',
            ),
          );
      });
    },
    get readOnly() {
      return !!target()?.readOnly;
    },
    get linked() {
      return !!target();
    },
    identity: (signal: AbortSignal) => (connected ? service.storage?.account(signal) : undefined),
    get connected() {
      return connected;
    },
    get busy() {
      return busy;
    },
    get saveState() {
      const handle = target();
      if (handle?.readOnly) return libraryText('Drive · Read only', 'Drive · Lecture seule');
      return handle ? (handle.saved === editor.document ? 'Drive enregistré' : 'Drive à enregistrer') : '';
    },
    get conflict() {
      return !!conflict && !!target();
    },
    dismiss() {
      conflict = undefined;
    },
    reload() {
      const file = conflict;
      conflict = undefined;
      if (file && target()) return open(file);
    },
    disconnect,
    connect(signal?: AbortSignal) {
      const generation = epoch;
      return run(async (current) => {
        await service.connect(signal);
        if (generation !== epoch) return;
        if (!current() || signal?.aborted) {
          service.disconnect();
          return;
        }
        connected = true;
        status('Drive connecté pour cet onglet.');
      });
    },
    open,
    openData,
    pickTemplate,
    save,
    logo() {
      return run(async (current) => {
        const file = await service.pickFile('logo');
        if (!file || !current()) return;
        const data = await service.open(file);
        if (!current()) return;
        if (!['image/svg+xml', 'image/png'].includes(data.type)) throw new DriveError('Choisissez un logo PNG ou SVG.');
        const { resource } = await importAsset(data, undefined, editor.document.media.dpi, { preserveSvg: true }).catch(
          () => {
            throw new DriveError('Logo invalide ou non autorisé.');
          },
        );
        if (current()) {
          placeLogo(editor, resource);
          status('Logo Drive ajouté.');
        }
      });
    },
  };
}

export type DriveSession = ReturnType<typeof createDriveSession>;

function placeLogo(editor: EditorStore, resource: LabelDocument['resources'][number]) {
  const { media, elements } = editor.document;
  const size = Math.min(20, media.width * 0.8, media.height * 0.8);
  const base = {
    id: uuid(),
    name: resource.name,
    resourceId: resource.id,
    transform: { x: 0, y: 0, width: size, height: size, rotation: 0 },
    zIndex: elements.length,
    visible: true,
    locked: false,
  };
  const element = addElement(
    resource.mimeType === 'image/svg+xml'
      ? { ...base, type: 'svg' }
      : { ...base, type: 'image', fit: 'contain', dither: { algorithm: 'bayer', threshold: 128 } },
  );
  editor.execute({
    label: 'Ajouter le logo',
    apply: (doc) => element.apply(addResource(resource).apply(doc)),
  });
  editor.select([base.id]);
}
