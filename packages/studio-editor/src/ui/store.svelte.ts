// SPDX-License-Identifier: AGPL-3.0-or-later
import { SvelteSet } from 'svelte/reactivity';
import type { Command } from '../core/commands.js';
import { DocumentHistory, type HistoryState } from '../core/history.js';
import {
  indexDocument,
  type Id,
  type LabelDocument,
  type LabelElement,
  type Point,
  type TextElement,
} from '../model/model.js';
import type { CharacterChange } from '../core/text/text-runs.js';
import { clampZoom, type ViewportSize } from '../core/view.js';
import type { InsertType } from '../core/insert.js';

/**
 * A text element being edited in place: its draft and selected characters, so the Inspector can
 * show and change the selection's character settings, as InDesign and Figma do.
 */
export interface TextEditSession {
  id: Id;
  /** The draft as typed, which may be ahead of the document. */
  element: TextElement;
  start: number;
  end: number;
  /** Applies character settings to the selection (or the whole draft when nothing is selected). */
  apply(change: CharacterChange): void;
}
export interface ViewState {
  zoom: number;
  pan: Point;
  gridSize: number;
  showGrid: boolean;
  showRulers: boolean;
  /** Distances from the selection to the label's trim edges, drawn on the canvas and never printed. */
  showMeasure: boolean;
  snapping: boolean;
  guides: { axis: 'x' | 'y'; value: number }[];
  manualGuides: { axis: 'x' | 'y'; value: number }[];
  /** Size of the canvas viewport in CSS pixels, reported by the canvas. */
  viewport: ViewportSize;
  /** `fit` keeps the whole label in view until the user zooms or pans by hand. */
  zoomMode: 'fit' | 'manual';
}

const defaultView = (): ViewState => ({
  zoom: 1,
  pan: { x: 0, y: 0 },
  gridSize: 1,
  showGrid: true,
  showRulers: true,
  showMeasure: false,
  snapping: true,
  guides: [],
  manualGuides: [],
  viewport: { width: 0, height: 0 },
  zoomMode: 'fit',
});

/**
 * Editor state as fine-grained runes. Reading `editor.view.zoom` inside a
 * component tracks only `zoom`; reading `editor.document` tracks only the
 * document, which commands replace wholesale and never mutate, so it is held
 * as raw state without a deep proxy.
 */
export class EditorStore {
  /** Changes when another document is opened, including another copy with the same ID. */
  #documentSession = $state(0);
  get documentSession(): number {
    return this.#documentSession;
  }
  document: LabelDocument = $state.raw(undefined as unknown as LabelDocument);
  readonly selection = new SvelteSet<Id>();
  view: ViewState = $state(defaultView());
  /** Monitor calibration: render scale corresponding to physical 100%. */
  screenScale = $state(1);
  /** An armed drawing tool: the next drag on the label draws that element instead of panning. */
  tool: InsertType | undefined = $state(undefined);
  /** Per-tool creation defaults; changing these does not enter document history. */
  toolDefaults = $state({
    strokeWidth: 0.3,
    fillDefault: false,
    fillColor: '#000000',
    penAngleSnap: 15,
    showNodeHandles: true,
    sides: 6,
    innerRadius: 0.45,
    rounded: 0,
    randomAmount: 0,
    randomSeed: 1,
    shapeMode: 'polygon' as 'polygon' | 'star',
    turns: 3,
    divergence: 1,
    spiralInnerRadius: 0,
    spiralReverse: false,
    boxPerspective: 'one-point' as 'one-point' | 'two-point',
    boxVanishingX: 0.5,
    boxVanishingY: 0.05,
    boxDepth: 1,
    boxSecondVanishingX: 1.5,
    boxSecondVanishingY: 0.5,
    dipWidth: 4,
    dipThinning: 10,
    dipAngle: 30,
    dipMass: 2,
    dipFixation: -90,
    pressureSensitive: false,
    minWidth: 0.5,
    maxWidth: 2,
    pencilSmoothing: 15,
    pencilCap: 'round' as 'butt' | 'round' | 'square',
  });
  nodeSelection = $state<{ pathId?: Id; keys: Set<string> }>({ keys: new Set() });
  /** Pointer position over the label in millimetres, for the status bar; undefined when the pointer is elsewhere. */
  pointer: Point | undefined = $state.raw(undefined);
  /** Set while a text element is edited in place on the canvas. */
  textEdit: TextEditSession | undefined = $state.raw(undefined);
  canUndo = $state(false);
  canRedo = $state(false);
  undoLabel = $state<string | undefined>(undefined);
  redoLabel = $state<string | undefined>(undefined);
  readonly selectedElements: LabelElement[] = $derived(
    this.document ? this.document.elements.filter((item) => this.selection.has(item.id)) : [],
  );
  readonly #history: DocumentHistory;

  constructor(document: LabelDocument) {
    this.#history = new DocumentHistory(document);
    this.#sync(this.#history.state);
  }

  execute(command: Command): void {
    this.#sync(this.#history.execute(command));
  }
  undo(): void {
    this.#sync(this.#history.undo());
  }
  redo(): void {
    this.#sync(this.#history.redo());
  }
  /** Return the saved snapshot in the new session, keeping edits made during the save. */
  fork(id: Id, snapshot: LabelDocument): LabelDocument {
    const saved = this.#history.fork(id, snapshot);
    this.#documentSession += 1;
    this.#sync(this.#history.state);
    return saved;
  }
  replace(next: LabelDocument): void {
    this.#documentSession += 1;
    this.#sync(this.#history.replace(next));
    this.selection.clear();
    this.view.zoomMode = 'fit';
  }
  select(ids: Iterable<Id>, additive = false): void {
    const next = [...ids];
    if (!additive) for (const id of [...this.selection]) if (!next.includes(id)) this.selection.delete(id);
    for (const id of next) this.selection.add(id);
  }
  clearSelection(): void {
    this.selection.clear();
    this.nodeSelection = { keys: new Set() };
  }
  setNodeSelection(pathId: Id, keys: Iterable<string>): void {
    this.nodeSelection = { pathId, keys: new Set(keys) };
  }
  clearNodeSelection(): void {
    this.nodeSelection = { keys: new Set() };
  }
  setTool(tool: InsertType | undefined): void {
    this.tool = tool;
  }
  setView(patch: Partial<ViewState>): void {
    Object.assign(this.view, patch);
  }
  /**
   * Zooms by hand, keeping the label point under `anchor` (an offset from the
   * viewport centre, in pixels) where it is. Leaves fit mode.
   */
  setZoom(zoom: number, anchor: Point = { x: 0, y: 0 }): void {
    const next = clampZoom(zoom);
    const ratio = next / this.view.zoom;
    const pan = {
      x: this.view.pan.x + (anchor.x - this.view.pan.x) * (1 - ratio),
      y: this.view.pan.y + (anchor.y - this.view.pan.y) * (1 - ratio),
    };
    Object.assign(this.view, { zoom: next, pan, zoomMode: 'manual' });
  }

  #sync(state: HistoryState): void {
    if (state.document !== this.document) this.document = state.document;
    const existing = indexDocument(state.document).byId;
    for (const id of this.selection) if (!existing.has(id)) this.selection.delete(id);
    this.canUndo = state.canUndo;
    this.canRedo = state.canRedo;
    this.undoLabel = state.undoLabel;
    this.redoLabel = state.redoLabel;
  }
}

export const createEditorStore = (document: LabelDocument): EditorStore => new EditorStore(document);
