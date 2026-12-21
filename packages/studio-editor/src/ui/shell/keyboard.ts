// SPDX-License-Identifier: AGPL-3.0-or-later
import { addElement, deletePathNode, movePathNodes, removeElements } from '../../core/commands.js';
import { copyElements, pasteElements } from '../../core/clipboard.js';
import type { EditorPort } from '../../core/editor-port.js';
import { selectionBounds } from '../../core/geometry/zones.js';
import { toolForKey, type InsertType } from '../../core/insert.js';
import { executeSelectionRequest } from '../../core/selection-operations.js';
import { ZOOM_STEP } from '../../core/view.js';
import { isEffectivelyLocked, type Id, type LabelElement } from '../../model/model.js';
import type { ViewState } from '../store.svelte.js';

/** The parts of the editor the shortcuts read and drive. `EditorStore` implements it; a test can pass a plain object. */
export interface KeyboardEditor extends EditorPort {
  readonly selection: ReadonlySet<Id>;
  readonly selectedElements: readonly LabelElement[];
  readonly nodeSelection: { readonly pathId?: Id; readonly keys: ReadonlySet<string> };
  readonly tool: InsertType | undefined;
  readonly view: EditorPort['view'] & Pick<ViewState, 'showRulers' | 'showMeasure'>;
  readonly screenScale: number;
  undo(): void;
  redo(): void;
  clearNodeSelection(): void;
  setTool(tool: InsertType | undefined): void;
  setZoom(zoom: number): void;
  setView(patch: Partial<ViewState>): void;
}

export interface EditorKeysOptions {
  /** Read on every key press, so that a new editor prop takes effect. */
  readonly editor: KeyboardEditor;
  /** The editor's root element: while it is hidden, the shortcuts do nothing. */
  root(): { checkVisibility?(): boolean } | undefined;
  /** Opens the shortcut viewer, or closes it when it is open. */
  toggleShortcuts(): void;
}

export function groupSelected(editor: KeyboardEditor) {
  executeSelectionRequest(editor, { kind: 'group', ids: editor.selection });
}
/** Keyboard resize grows or shrinks the selection's bounding box from its top-left, mirroring the south-east handle. */
export function resizeSelection(editor: KeyboardEditor, dw: number, dh: number) {
  const ids = [...editor.selection].filter((id) => {
    const item = editor.document.elements.find((element) => element.id === id);
    return item && !isEffectivelyLocked(editor.document, item);
  });
  const bounds = selectionBounds(editor.document, ids);
  if (!bounds) return;
  executeSelectionRequest(editor, {
    kind: 'resize',
    ids,
    bounds: {
      ...bounds,
      width: Math.max(0.1, Math.round((bounds.width + dw) * 100) / 100),
      height: Math.max(0.1, Math.round((bounds.height + dh) * 100) / 100),
    },
  });
}
/** Keyboard rotation applies to a single non-group element, like the rotate handle. */
export function rotateSelection(editor: KeyboardEditor, delta: number) {
  const [only] = editor.selectedElements;
  if (editor.selectedElements.length !== 1 || !only || only.type === 'group') return;
  executeSelectionRequest(editor, {
    kind: 'rotate',
    ids: [only.id],
    degrees: (((only.transform.rotation + delta) % 360) + 360) % 360,
  });
}

/** The editor's window `keydown` handler: history, clipboard, view, tools, node editing and selection shortcuts. */
export function createEditorKeys(options: EditorKeysOptions): (event: KeyboardEvent) => void {
  return function keys(event: KeyboardEvent) {
    // A host may hide the editor behind another page, such as Review; its shortcuts must not act unseen.
    if (options.root()?.checkVisibility?.() === false) return;
    const target = event.target as HTMLElement;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return;
    const editor = options.editor;
    const modifier = event.ctrlKey || event.metaKey;
    if (editor.tool === 'nodes') {
      const path =
        editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'path'
          ? editor.selectedElements[0]
          : undefined;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (editor.nodeSelection.keys.size) editor.clearNodeSelection();
        else editor.setTool(undefined);
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        if (path && editor.nodeSelection.pathId === path.id && editor.nodeSelection.keys.size) {
          const indices = [...editor.nodeSelection.keys]
            .map((key) => Number(key.split(':', 1)[0]))
            .filter(Number.isInteger)
            .sort((a, b) => b - a);
          for (const index of [...new Set(indices)]) editor.execute(deletePathNode(path.id, index));
          editor.clearNodeSelection();
        }
        return;
      }
      if (
        editor.nodeSelection.pathId &&
        editor.nodeSelection.keys.size &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
      ) {
        event.preventDefault();
        const selectedPath = editor.document.elements.find((item) => item.id === editor.nodeSelection.pathId);
        if (selectedPath?.type === 'path') {
          const nodes = [...editor.nodeSelection.keys].map((key) => {
            const [commandIndex, valueOffset] = key.split(':').map(Number);
            return { commandIndex, valueOffset };
          });
          const step = event.shiftKey ? 1 : 0.1;
          editor.execute(
            movePathNodes(selectedPath.id, nodes, {
              x: event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
              y: event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
            }),
          );
        }
        return;
      }
    }
    if (modifier && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.shiftKey ? editor.redo() : editor.undo();
    } else if (modifier && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      editor.redo();
    } else if (modifier && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      editor.select(editor.document.elements.map((e) => e.id));
    } else if (modifier && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      copyElements(editor.document.elements, editor.selection);
    } else if (modifier && event.key.toLowerCase() === 'v') {
      event.preventDefault();
      const items = pasteElements();
      for (const item of items) editor.execute(addElement(item));
      editor.select(items.map((i) => i.id));
    } else if (modifier && event.key.toLowerCase() === 'g') {
      event.preventDefault();
      if (event.shiftKey) {
        executeSelectionRequest(editor, {
          kind: 'ungroup',
          ids: editor.selectedElements.filter((item) => item.type === 'group').map((item) => item.id),
          selection: 'retain-survivors',
        });
      } else groupSelected(editor);
    } else if (modifier && (event.key === '0' || event.code === 'Digit0')) {
      event.preventDefault();
      editor.setZoom(editor.screenScale);
    } else if (modifier && (event.key === '=' || event.key === '+')) {
      event.preventDefault();
      editor.setZoom(editor.view.zoom * ZOOM_STEP);
    } else if (modifier && event.key === '-') {
      event.preventDefault();
      editor.setZoom(editor.view.zoom / ZOOM_STEP);
    } else if (!modifier && event.shiftKey && event.code === 'Digit1') {
      event.preventDefault();
      editor.setView({ zoomMode: 'fit' });
    } else if (!modifier && event.shiftKey && event.code === 'Digit2') {
      event.preventDefault();
      editor.setZoom(2);
    } else if (!modifier && event.shiftKey && event.code === 'KeyR') {
      event.preventDefault();
      editor.setView({ showRulers: !editor.view.showRulers });
    } else if (!modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'm') {
      event.preventDefault();
      editor.setView({ showMeasure: !editor.view.showMeasure });
    } else if (event.key === 'Escape' && editor.tool) {
      event.preventDefault();
      editor.setTool(undefined);
    } else if (!modifier && !event.altKey && !event.shiftKey && toolForKey(event.key)) {
      event.preventDefault();
      const tool = toolForKey(event.key);
      editor.setTool(editor.tool === tool ? undefined : tool);
    } else if (event.key === '?' && !modifier) {
      event.preventDefault();
      options.toggleShortcuts();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      const path =
        editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'path'
          ? editor.selectedElements[0]
          : undefined;
      const nodePath = path && editor.nodeSelection.pathId === path.id ? path : undefined;
      if (nodePath && editor.nodeSelection.keys.size) {
        const indices = [...editor.nodeSelection.keys]
          .map((key) => Number(key.split(':', 1)[0]))
          .filter(Number.isInteger)
          .sort((a, b) => b - a);
        for (const index of [...new Set(indices)]) editor.execute(deletePathNode(nodePath.id, index));
        editor.clearNodeSelection();
      } else if (path) {
        const index = [...path.commands]
          .map((command, index) => ({ command, index }))
          .reverse()
          .find(({ command }) => command.kind !== 'M' && command.kind !== 'Z')?.index;
        if (index !== undefined) editor.execute(deletePathNode(path.id, index));
      } else {
        editor.execute(removeElements(editor.selection));
        editor.clearSelection();
      }
    } else if (
      editor.nodeSelection.pathId &&
      editor.nodeSelection.keys.size &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      const path = editor.document.elements.find((item) => item.id === editor.nodeSelection.pathId);
      if (path?.type === 'path') {
        const nodes = [...editor.nodeSelection.keys].map((key) => {
          const [commandIndex, valueOffset] = key.split(':').map(Number);
          return { commandIndex, valueOffset };
        });
        const step = event.shiftKey ? 1 : 0.1;
        editor.execute(
          movePathNodes(path.id, nodes, {
            x: event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
            y: event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
          }),
        );
      }
    } else if (editor.selection.size && (event.key === '[' || event.key === ']')) {
      event.preventDefault();
      rotateSelection(editor, (event.key === ']' ? 1 : -1) * (event.shiftKey ? 1 : 15));
    } else if (
      editor.selection.size &&
      modifier &&
      event.altKey &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      rotateSelection(editor, event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1);
    } else if (
      editor.selection.size &&
      modifier &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      const step = event.shiftKey ? 1 : 0.1;
      resizeSelection(
        editor,
        event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
        event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
      );
    } else if (editor.selection.size && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const step = event.shiftKey ? 1 : 0.1;
      executeSelectionRequest(editor, {
        kind: 'move',
        ids: editor.selection,
        delta: {
          x: event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
          y: event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
        },
      });
    }
  };
}
