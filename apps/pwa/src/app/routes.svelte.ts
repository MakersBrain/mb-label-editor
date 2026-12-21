// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The PWA's view switching: Studio Home and its Assets page, Design, Data, Review, the working copy that applying
 * data opens, and the dialog a Google Drive launch shows. `App.svelte` renders the view these describe and calls the
 * transitions.
 *
 * Studio Home is the landing page. A reload returns to the editor when the user left it there: the view is saved as
 * `home` or `editor` under `mb-studio:view`, and a Drive launch goes straight to the editor. Data, Review, the Home
 * Assets page and the working copy are not saved, so a reload shows Home or the original label in Design.
 *
 * The routes use effects, so call `createRoutes` while a component initialises: the effects then belong to that
 * component and end with it.
 */
import { tick } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import {
  createEditorStore,
  type AssetKind,
  type DataDraft,
  type EditorStore,
  type LabelDocument,
} from '@makersbrain/studio-editor';
import type { EditorDatabase } from '@makersbrain/studio-editor/persistence';
import type { DriveLaunch } from '../integrations/google-drive/launch.js';
import type { DriveSession } from '../integrations/google-drive/session.svelte.js';
import type { ReviewTab } from '../review/ReviewView.svelte';

/** The saved view: `editor` returns a reload to the editor, anything else to Home. */
export const viewKey = 'mb-studio:view';

/** What the routes need from the app. Every function is called without `this`. */
export interface RoutesConfig {
  /** The original editor store. It keeps the autosave and the linked Drive file while a working copy is open. */
  original: EditorStore;
  /** Lists the designs saved in this browser for Home, and records the one opened from there. */
  database: Pick<EditorDatabase, 'listDocuments' | 'saveRecent'>;
  /** The Drive session that opens a launch; undefined without a Drive service. */
  drive: Pick<DriveSession, 'busy' | 'open' | 'disconnect'> | undefined;
  /** The status line in the footer. */
  status: { get(): string; set(message: string): void };
  /** The Drive launch the page was opened with, from `takeDriveLaunch`. */
  launch: DriveLaunch | 'invalid' | undefined;
  /** Holds the saved view. Default: localStorage. */
  storage?: Storage;
  /** Asks before the working copy closes. Default: the browser's confirm dialog. */
  confirm?(message: string): boolean;
  /** Where focus is looked for when a page closes. Default: the document. */
  root?: ParentNode;
}

export function createRoutes(config: RoutesConfig) {
  // Reading localStorage can throw, so it is only read inside try.
  const storage = () => config.storage ?? globalThis.localStorage;
  const ask = (message: string) => (config.confirm ? config.confirm(message) : confirm(message));
  const root = () => config.root ?? globalThis.document;
  const status = (message: string) => config.status.set(message);

  /** The working copy applying data opens. The original store stays open behind it. */
  let temporary = $state.raw<EditorStore>();
  const editor = $derived(temporary ?? config.original);
  /** Data is a page over the editor, which it remounts when it closes. */
  let browsing = $state(false);
  /** The Data page stays mounted, hidden, once it opened, so it keeps its rows until the working copy ends. */
  let dataStarted = $state(false);
  /** Review is a page over the hidden editor, which keeps its selection, zoom and inspector page. */
  let reviewing = $state<ReviewTab | ''>('');
  let launch = $state.raw(config.launch);
  let launchError = $state('');
  let home = $state(startsAtHome());
  /** The inspector page the editor opens on when Home hands over, such as Assets. */
  let startTab = $state<'assets' | undefined>();
  /** Home shows the chooser as a page of its own, on the tab its button or card asked for. */
  let homeAssets = $state(false);
  let homeAssetKind = $state<AssetKind>('graphic');
  /** The Home button that opened the chooser, which gets focus back when it closes. */
  let homeAssetsOpener: AssetKind = 'graphic';
  let recent = $state.raw<LabelDocument[]>([]);

  /** Studio Home is the landing page; a reload returns to the editor when the user left it there. */
  function startsAtHome() {
    if (config.launch) return false;
    try {
      return storage()?.getItem(viewKey) !== 'editor';
    } catch {
      return true;
    }
  }
  $effect(() => {
    const view = home ? 'home' : 'editor';
    try {
      storage()?.setItem(viewKey, view);
    } catch {
      /* storage unavailable */
    }
  });
  $effect(() => {
    if (!home) return;
    void config.database
      .listDocuments()
      .then((documents) => (recent = documents.slice(0, 6)))
      .catch(() => (recent = []));
  });
  /** The editor reads the start tab once on mount; later remounts keep the saved inspector page. */
  $effect(() => {
    if (!home && startTab) queueMicrotask(() => (startTab = undefined));
  });

  /** Data always returns to Design, also when it is chosen from Review. */
  function chooseData() {
    reviewing = '';
    dataStarted = true;
    browsing = true;
  }
  async function leaveReview() {
    reviewing = '';
    await tick();
    (root()?.querySelector('[data-workspace="review"]') as HTMLElement | null)?.focus();
  }
  /** Leaving the data view remounts the editor, so focus goes back to the switch that opened it. */
  async function returnToDesign() {
    browsing = false;
    await tick();
    [...(root()?.querySelectorAll<HTMLElement>('[data-workspace="data"]') ?? [])]
      .find((button) => button.checkVisibility?.() ?? true)
      ?.focus();
  }
  function useData(draft: DataDraft) {
    // Applying data from Home lands in the editor, so Return to original shows the label, not Home.
    leaveHome();
    // The original store continues to own the autosave and the linked Drive file.
    const working = createEditorStore(draft.document);
    working.setView({ ...editor.view, zoomMode: 'fit' });
    temporary = working;
    void returnToDesign();
    status('Editing a temporary copy. Your original label is still open.');
  }
  function endData() {
    if (!ask('Close this working copy and return to the original label? Unsaved edits and records will be discarded.'))
      return;
    temporary = undefined;
    dataStarted = false;
    status('Returned to the original label.');
  }
  function openHomeAssets(kind: AssetKind) {
    homeAssetKind = kind;
    homeAssetsOpener = kind;
    homeAssets = true;
  }
  async function closeHomeAssets() {
    homeAssets = false;
    await tick();
    root()?.querySelector<HTMLElement>(`.studio-home [data-home-return="${homeAssetsOpener}"]`)?.focus();
  }
  function leaveHome(tab?: 'assets') {
    startTab = tab;
    home = false;
  }
  async function openRecent(document: LabelDocument) {
    editor.replace(structuredClone(document));
    leaveHome();
    status(`Opened ${document.title} from this browser.`);
    await config.database
      .saveRecent({ id: document.id, kind: 'document', openedAt: new SvelteDate().toISOString() })
      .catch(() => {});
  }
  async function openDriveLaunch() {
    const drive = config.drive;
    if (!drive || !launch || launch === 'invalid' || drive.busy) return;
    launchError = '';
    if (await drive.open(undefined, launch)) launch = undefined;
    else if (launch) launchError = config.status.get();
  }
  function cancelDriveLaunch() {
    if (config.drive?.busy) config.drive.disconnect();
    launch = undefined;
  }

  return {
    /** The store the pages edit: the working copy while one is open, otherwise the original. */
    get editor() {
      return editor;
    },
    /** The working copy applying data opened, if any. */
    get workingCopy() {
      return temporary;
    },
    /** Studio Home is showing, unless Data or a working copy covers it. */
    get home() {
      return home;
    },
    /** Home shows the asset chooser as its page. */
    get homeAssets() {
      return homeAssets;
    },
    /** The chooser tab on Home's Assets page; the page binds it. */
    get homeAssetKind() {
      return homeAssetKind;
    },
    set homeAssetKind(kind: AssetKind) {
      homeAssetKind = kind;
    },
    /** The Data page shows. */
    get browsing() {
      return browsing;
    },
    /** The Data page is mounted, shown or hidden. */
    get dataStarted() {
      return dataStarted;
    },
    /** The Review tab that shows over the editor, or '' in Design. */
    get reviewing() {
      return reviewing;
    },
    /** The inspector page the editor opens on when Home hands over. */
    get startTab() {
      return startTab;
    },
    /** Up to six designs saved in this browser, listed while Home shows. */
    get recent() {
      return recent;
    },
    /** The Drive launch waiting to be opened or cancelled. */
    get launch() {
      return launch;
    },
    /** Why opening the Drive launch failed. */
    get launchError() {
      return launchError;
    },
    chooseData,
    /** Review closes and focus returns to the Review switch. */
    leaveReview,
    returnToDesign,
    /** Opens a working copy of the applied rows in Design. */
    useData,
    /** Closes the working copy, after asking, and returns to the original label. */
    endData,
    /** Opens Review on a tab; without one, on the tab it shows now, or Print labels when it is closed. */
    openReview(tab?: ReviewTab) {
      reviewing = tab ?? (reviewing || 'print');
    },
    /** New opens Home, which offers blank designs, labels, templates and data. */
    openHome() {
      home = true;
    },
    openHomeAssets,
    /** Closes Home's chooser and returns focus to the button that opened it. */
    closeHomeAssets,
    /** Closes Home's chooser without moving focus, when an inserted asset opens the editor. */
    dismissHomeAssets() {
      homeAssets = false;
    },
    /** Shows the editor, optionally on an inspector page. */
    leaveHome,
    /** Opens a design from Home's Recent and records it as opened. */
    openRecent,
    openDriveLaunch,
    /** Closes the launch dialog and stops a launch that is opening. */
    cancelDriveLaunch,
  };
}

export type StudioRoutes = ReturnType<typeof createRoutes>;
