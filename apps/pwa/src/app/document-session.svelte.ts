// SPDX-License-Identifier: AGPL-3.0-or-later
import { untrack } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import { createAutosaver, type EditorDatabase, type EditorStore, type LabelDocument } from '@makersbrain/studio-editor';
import type { DocumentFileHandle, DocumentFileService } from './document-files.js';
import { debounced } from './persistence-timer.js';

export interface DocumentSessionDependencies {
  editor: EditorStore;
  database: Pick<EditorDatabase, 'autosave' | 'latestAutosave' | 'saveRecent' | 'saveDocument' | 'saveTemplate'>;
  files: DocumentFileService;
  prepare(document: LabelDocument): Promise<{ document: LabelDocument }>;
  status(message: string): void;
  /**
   * Called once a file that is to replace the editor's document is chosen, before it is checked, since the check runs
   * in the engine, which puts its resources: the engine stops keeping the current document's (story E2-47). A
   * cancelled picker calls nothing. Call what it returns once the open has ended, however it ended.
   */
  replacing?(): () => void;
}

/** Owns one editor's persistence lifecycle; create inside a Svelte effect scope. */
export function createDocumentSession({
  editor,
  database,
  files,
  prepare,
  status,
  replacing,
}: DocumentSessionDependencies) {
  let handle: DocumentFileHandle | undefined;
  let handleSession = -1;
  let savedDocument = $state.raw<LabelDocument | undefined>();
  let armed = $state(false);
  let lastTemplateId: string | undefined;
  let lastTemplate: LabelDocument['template'];
  const report = (label: string) => (error: unknown) => status(`${label}: ${message(error)}`);
  const autosave = createAutosaver(database, 1500, report('Autosave unavailable'), 5000, (document) => {
    savedDocument = document;
  });
  const templateSaver = debounced(1500, (id: string, template: NonNullable<LabelDocument['template']>) =>
    database.saveTemplate(id, template).catch(report('Records not saved')),
  );
  $effect(() => {
    if (!armed) return;
    const document = editor.document;
    untrack(() => autosave(document));
  });
  $effect(() => {
    if (!armed) return;
    const id = editor.document.id;
    const template = editor.document.template;
    if (template && (id !== lastTemplateId || template !== lastTemplate)) {
      lastTemplateId = id;
      lastTemplate = template;
      untrack(() => templateSaver(id, template));
    }
  });
  function rememberRecent(id: string) {
    database
      .saveRecent({ id, kind: 'document', openedAt: new SvelteDate().toISOString() })
      .catch(report('Recent list not updated'));
  }
  return {
    get ready() {
      return armed;
    },
    get saveState() {
      return !armed ? '' : editor.document === savedDocument ? 'Saved' : 'Unsaved changes';
    },
    async start() {
      try {
        const recovered = await database.latestAutosave();
        if (recovered) {
          editor.replace(recovered.document);
          rememberRecent(recovered.document.id);
          status(`Recovered autosave from ${new SvelteDate(recovered.savedAt).toLocaleTimeString()}`);
        }
      } catch (error) {
        report('Autosave recovery unavailable')(error);
      }
      armed = true;
    },
    /** Resolves true once a document has replaced the current one. */
    async open(file?: File) {
      let leaving: (() => void) | undefined;
      try {
        const opened = await files.open(file, () => {
          leaving = replacing?.();
        });
        editor.replace(opened.document);
        rememberRecent(opened.document.id);
        handle = opened.handle;
        handleSession = editor.documentSession;
        status(`Opened ${opened.document.title}`);
        return true;
      } catch (error) {
        status(message(error));
        return false;
      } finally {
        leaving?.();
      }
    },
    async save() {
      const document = editor.document;
      const session = editor.documentSession;
      const existing = handleSession === session ? handle : undefined;
      try {
        const prepared = await prepare(document);
        const savedHandle = await files.save(prepared.document, existing);
        await database.saveDocument(document);
        if (editor.documentSession === session) {
          handle = savedHandle;
          handleSession = session;
          status('Saved');
        }
      } catch (error) {
        status(message(error));
      }
    },
    async dispose() {
      templateSaver.cancel();
      await autosave.dispose();
    },
  };
}
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
