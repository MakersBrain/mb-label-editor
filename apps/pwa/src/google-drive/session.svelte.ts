// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  addElement,
  addResource,
  emptyLayout,
  importAsset,
  serializeDocument,
  uuid,
  type DataSource,
  type EditorStore,
  type LabelDocument,
} from '@makersbrain/label-editor';
import { maxDataFileBytes, openDataFile } from '../data/files.js';
import type { DocumentSessionDependencies } from '../document-session.svelte.js';
import { maxTemplateBytes } from '../google-sheets/preview.js';
import { tr } from '../locale.js';
import { spreadsheetType } from './google.js';
import {
  DriveConflict,
  DriveError,
  DriveExpired,
  driveMessage,
  type DriveFile,
  type GoogleDriveService,
} from './index.js';

type Dependencies = Pick<DocumentSessionDependencies, 'editor' | 'files' | 'prepare' | 'status'>;
type Link = { session: number; file: DriveFile; saved: LabelDocument };

export function createDriveSession(service: GoogleDriveService, { editor, files, prepare, status }: Dependencies) {
  let connected = $state(false);
  let busy = $state(false);
  let link = $state.raw<Link>();
  let conflict = $state.raw<DriveFile>();
  let epoch = 0;
  const target = () => (link?.session === editor.documentSession ? link : undefined);

  function disconnect() {
    ++epoch;
    connected = false;
    busy = false;
    link = undefined;
    conflict = undefined;
    service.disconnect();
  }
  async function run(action: (current: () => boolean) => Promise<void>) {
    if (busy) return;
    const session = editor.documentSession;
    const generation = epoch;
    const current = () => generation === epoch && session === editor.documentSession;
    busy = true;
    try {
      await action(current);
    } catch (reason) {
      if (!current()) return;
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
      if (generation === epoch) busy = false;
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
        throw new DriveError(
          tr('Choose a valid v3 or v4 JSON label.', 'Choisissez une étiquette JSON v3 ou v4 valide.'),
        );
      });
      return emptyLayout(opened.document);
    });
  }
  function open(reload?: DriveFile) {
    return run(async (current) => {
      const initial = editor.document;
      const file = reload ?? (await service.pickFile('label'));
      if (!file || !current()) return;
      const data = await service.open(file);
      if (!current()) return;
      const opened = await files.open(data).catch(() => {
        throw new DriveError('Étiquette invalide. Choisissez un fichier JSON v3 ou v4.');
      });
      if (!current()) return;
      if (initial !== editor.document) throw new DriveError('Document modifié pendant la lecture. Ouverture annulée.');
      editor.replace(opened.document);
      link = { session: editor.documentSession, file, saved: editor.document };
      status('Étiquette ouverte depuis Drive.');
    });
  }
  function save(mode: 'save' | 'copy' | 'template') {
    return run(async (current) => {
      const document = editor.document;
      const existing = mode === 'save' ? target()?.file : undefined;
      const parent = existing ? null : await service.pickFile('folder');
      if ((!existing && !parent) || !current()) return;
      const source = mode === 'template' ? emptyLayout(document) : document;
      const prepared = await prepare(source);
      if (!current()) return;
      const data = new Blob([serializeDocument(prepared.document)], { type: 'application/json' });
      const suffix = mode === 'template' ? ' - modèle' : mode === 'copy' ? ' - copie' : '';
      const saved = existing
        ? await service.update(existing, data)
        : await service.create(parent!.id, document.title + suffix + '.mb-label.json', data);
      if (!current()) return;
      if (mode === 'template') {
        status('Modèle sans données enregistré dans Drive.');
        return;
      }
      link = { session: editor.documentSession, file: saved, saved: document };
      status(
        document === editor.document
          ? 'Enregistré dans Drive.'
          : 'Version enregistrée dans Drive. Des modifications restent en local.',
      );
    });
  }
  return {
    get connected() {
      return connected;
    },
    get busy() {
      return busy;
    },
    get saveState() {
      const handle = target();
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
    connect() {
      return run(async (current) => {
        await service.connect();
        if (!current()) return;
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
        const { resource } = await importAsset(data).catch(() => {
          throw new DriveError('Logo invalide ou non autorisé.');
        });
        if (current()) {
          placeLogo(editor, resource);
          status('Logo Drive ajouté.');
        }
      });
    },
  };
}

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
