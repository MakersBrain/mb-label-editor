// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Command } from './commands.js';
import type { ToolDefaults } from './insert.js';
import type { ViewPlacement } from './view.js';
import type { Id, LabelDocument, LabelElement } from '../model/model.js';

/**
 * The parts of the editor that `core` and `sources` code reads and drives: the document, the selection, where the
 * label sits in the viewport and the tool defaults. `EditorStore` implements it; a test can pass a plain object.
 */
export interface EditorPort {
  readonly document: LabelDocument;
  readonly selectedElements: readonly LabelElement[];
  /** Placement in the viewport, for inserting into the visible part of the label, and the grid step. */
  readonly view: Readonly<ViewPlacement> & { readonly gridSize: number };
  readonly toolDefaults: ToolDefaults;
  execute(command: Command): void;
  select(ids: Iterable<Id>, additive?: boolean): void;
  clearSelection(): void;
}
