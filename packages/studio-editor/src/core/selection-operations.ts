// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  groupElements,
  moveElements,
  resizeElements,
  rotateElements,
  rotateSelection,
  ungroup,
  type Command,
} from './commands.js';
import { booleanElements } from './geometry/boolean-operations.js';
import type { Bounds, Point } from '../model/model.js';
import type { EditorStore } from '../lib/store.svelte.js';

export type SelectionTransformRequest =
  | { kind: 'move'; ids: Iterable<string>; delta: Point }
  | { kind: 'resize'; ids: Iterable<string>; bounds: Bounds }
  | { kind: 'rotate'; ids: Iterable<string>; degrees: number; center?: Point };
export type SelectionRequest =
  | SelectionTransformRequest
  | { kind: 'group'; ids: Iterable<string> }
  | { kind: 'ungroup'; ids: Iterable<string>; selection: 'clear' | 'retain-survivors' }
  | { kind: 'boolean'; ids: Iterable<string>; operation: 'union' | 'subtract' | 'intersect' };

/** The same immutable command is used for a transient preview and its final commit. */
export function selectionTransformCommand(request: SelectionTransformRequest): Command {
  switch (request.kind) {
    case 'move':
      return moveElements(request.ids, request.delta);
    case 'resize':
      return resizeElements(request.ids, request.bounds);
    case 'rotate':
      return request.center
        ? rotateSelection(request.ids, request.center, request.degrees)
        : rotateElements(request.ids, request.degrees);
  }
}

/** Selection effects are explicit; callers retain their existing ungroup policy. */
export function executeSelectionRequest(editor: EditorStore, request: SelectionRequest): void {
  if (request.kind === 'group') {
    const ids = [...request.ids];
    if (ids.length < 2) return;
    const command = groupElements(ids);
    editor.execute(command);
    editor.select([command.createdId]);
  } else if (request.kind === 'ungroup') {
    for (const id of request.ids) editor.execute(ungroup(id));
    if (request.selection === 'clear') editor.clearSelection();
  } else if (request.kind === 'boolean') {
    const command = booleanElements(request.ids, request.operation);
    editor.execute(command);
    editor.select([command.createdId]);
  } else editor.execute(selectionTransformCommand(request));
}
