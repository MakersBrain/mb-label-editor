// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { addElement } from '../../src/core/commands.js';
import { defaultToolDefaults, insertElement, type InsertType } from '../../src/core/insert.js';
import { ZOOM_STEP } from '../../src/core/view.js';
import { defaultDocument, type Id, type PathElement } from '../../src/model/model.js';
import { createEditorKeys, type KeyboardEditor } from '../../src/ui/shell/keyboard.js';

type Patch = { zoomMode?: 'fit' | 'manual'; showRulers?: boolean; showMeasure?: boolean };

/** An editor without Svelte: commands apply in place and the history and view calls are recorded. */
function plainEditor() {
  let document = defaultDocument();
  const selection = new Set<Id>();
  const executed: string[] = [];
  const view = {
    zoom: 2,
    pan: { x: 0, y: 0 },
    viewport: { width: 400, height: 300 },
    gridSize: 1,
    showRulers: true,
    showMeasure: false,
  };
  const editor = {
    get document() {
      return document;
    },
    selection,
    get selectedElements() {
      return document.elements.filter((element) => selection.has(element.id));
    },
    nodeSelection: { keys: new Set<string>() } as { pathId?: Id; keys: Set<string> },
    tool: undefined as InsertType | undefined,
    view,
    screenScale: 3,
    toolDefaults: defaultToolDefaults(),
    executed,
    execute(command) {
      executed.push(command.label);
      document = command.apply(document);
    },
    select(ids, additive = false) {
      if (!additive) selection.clear();
      for (const id of ids) selection.add(id);
    },
    clearSelection() {
      selection.clear();
      editor.nodeSelection = { keys: new Set() };
    },
    clearNodeSelection() {
      editor.nodeSelection = { keys: new Set() };
    },
    setTool(tool) {
      editor.tool = tool;
    },
    undo: vi.fn(),
    redo: vi.fn(),
    setZoom: vi.fn(),
    setView: vi.fn((patch: Patch) => Object.assign(view, patch)),
  } satisfies KeyboardEditor & { executed: string[] };
  return editor;
}

type Init = Partial<Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'code'>> & {
  target?: { tagName: string; isContentEditable?: boolean };
};
/** A key press as the window handler sees it; `defaultPrevented` records whether the shortcut claimed it. */
function press(handler: (event: KeyboardEvent) => void, key: string, init: Init = {}) {
  const event = {
    key,
    code: init.code ?? '',
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    shiftKey: init.shiftKey ?? false,
    altKey: init.altKey ?? false,
    target: { isContentEditable: false, ...(init.target ?? { tagName: 'BODY' }) },
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
  };
  handler(event as unknown as KeyboardEvent);
  return event;
}

function setup(root: { checkVisibility?(): boolean } | undefined = { checkVisibility: () => true }) {
  const editor = plainEditor();
  const toggleShortcuts = vi.fn();
  const keys = createEditorKeys({ editor, root: () => root, toggleShortcuts });
  const a = insertElement(editor, 'rectangle');
  const b = insertElement(editor, 'ellipse');
  editor.clearSelection();
  return { editor, keys, toggleShortcuts, a, b };
}

function addPath(editor: ReturnType<typeof plainEditor>) {
  const path: PathElement = {
    id: 'path',
    name: 'Path',
    type: 'path',
    transform: { x: 5, y: 5, width: 10, height: 10, rotation: 0 },
    zIndex: 9,
    visible: true,
    locked: false,
    strokeWidth: 0.3,
    filled: false,
    commands: [
      { kind: 'M', values: [0, 0] },
      { kind: 'L', values: [1, 0] },
      { kind: 'L', values: [1, 1] },
      { kind: 'L', values: [0, 1] },
      { kind: 'Z', values: [] },
    ],
  };
  editor.execute(addElement(path));
  editor.select([path.id]);
  return path;
}
const pathOf = (editor: ReturnType<typeof plainEditor>) =>
  editor.document.elements.find((element) => element.id === 'path') as PathElement;

describe('editor keys: guards', () => {
  it('ignores every key while the editor is hidden, for example behind Review', () => {
    const { editor, keys, toggleShortcuts, a } = setup({ checkVisibility: () => false });
    editor.select([a.id]);
    for (const key of ['Delete', 'ArrowRight', 'r', '?', 'm'])
      expect(press(keys, key).defaultPrevented, key).toBe(false);
    expect(press(keys, 'z', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(editor.executed).toEqual(['Add rectangle', 'Add ellipse']);
    expect(editor.undo).not.toHaveBeenCalled();
    expect(editor.tool).toBeUndefined();
    expect(toggleShortcuts).not.toHaveBeenCalled();
    expect(editor.view.showMeasure).toBe(false);
  });

  it('acts while the editor is visible, without a root yet, and where checkVisibility is missing', () => {
    for (const root of [{ checkVisibility: () => true }, undefined, {}]) {
      const { editor, keys, a } = setup(root);
      editor.select([a.id]);
      expect(press(keys, 'Delete').defaultPrevented).toBe(true);
      expect(editor.document.elements.map((element) => element.id)).not.toContain(a.id);
    }
  });

  it('leaves keys typed into form fields and editable text alone', () => {
    const targets = [
      { tagName: 'INPUT' },
      { tagName: 'TEXTAREA' },
      { tagName: 'SELECT' },
      { tagName: 'DIV', isContentEditable: true },
      { tagName: 'SPAN', isContentEditable: true },
    ];
    for (const target of targets) {
      const { editor, keys, toggleShortcuts, a } = setup();
      editor.select([a.id]);
      for (const key of ['Delete', 'Backspace', 'ArrowLeft', 'r', '?', ']'])
        expect(press(keys, key, { target }).defaultPrevented, `${target.tagName} ${key}`).toBe(false);
      expect(press(keys, 'a', { ctrlKey: true, target }).defaultPrevented).toBe(false);
      expect(editor.document.elements).toHaveLength(2);
      expect(editor.selection).toEqual(new Set([a.id]));
      expect(editor.tool).toBeUndefined();
      expect(toggleShortcuts).not.toHaveBeenCalled();
    }
  });

  it('acts on keys from buttons and other elements that are not form fields', () => {
    const { editor, keys, a } = setup();
    editor.select([a.id]);
    expect(press(keys, 'Delete', { target: { tagName: 'BUTTON' } }).defaultPrevented).toBe(true);
    expect(editor.document.elements).toHaveLength(1);
  });

  it('leaves unclaimed keys to the browser', () => {
    const { editor, keys } = setup();
    // Nothing selected: arrows scroll the page. Browser shortcuts such as Mod+R keep working.
    expect(press(keys, 'ArrowDown').defaultPrevented).toBe(false);
    expect(press(keys, 'r', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press(keys, '?', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press(keys, 'Escape').defaultPrevented).toBe(false);
    expect(press(keys, 'x').defaultPrevented).toBe(false);
    expect(editor.executed).toEqual(['Add rectangle', 'Add ellipse']);
  });
});

describe('editor keys: shortcuts', () => {
  it('reads the editor on every key press, so a new editor prop takes effect', () => {
    const first = plainEditor();
    const second = plainEditor();
    let current = first;
    const keys = createEditorKeys({
      get editor() {
        return current;
      },
      root: () => undefined,
      toggleShortcuts: () => {},
    });
    current = second;
    press(keys, 'r');
    expect(second.tool).toBe('rectangle');
    expect(first.tool).toBeUndefined();
  });

  it('undoes and redoes with Mod+Z, Mod+Shift+Z and Mod+Y', () => {
    const { editor, keys } = setup();
    expect(press(keys, 'z', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(editor.undo).toHaveBeenCalledTimes(1);
    press(keys, 'Z', { metaKey: true, shiftKey: true });
    press(keys, 'y', { ctrlKey: true });
    expect(editor.redo).toHaveBeenCalledTimes(2);
  });

  it('selects all, copies and pastes offset copies that become the selection', () => {
    const { editor, keys, a, b } = setup();
    press(keys, 'a', { ctrlKey: true });
    expect(editor.selection).toEqual(new Set([a.id, b.id]));
    editor.select([a.id]);
    press(keys, 'c', { ctrlKey: true });
    expect(press(keys, 'v', { metaKey: true }).defaultPrevented).toBe(true);
    const [copy] = editor.selectedElements;
    expect(editor.document.elements).toHaveLength(3);
    expect(copy).toMatchObject({ name: `${a.name} copy`, type: 'rectangle' });
    expect(copy.id).not.toBe(a.id);
    expect(copy.transform.x).toBeCloseTo(a.transform.x + 1);
  });

  it('groups with Mod+G and ungroups with Mod+Shift+G', () => {
    const { editor, keys, a, b } = setup();
    editor.select([a.id, b.id]);
    press(keys, 'g', { ctrlKey: true });
    expect(editor.selectedElements).toMatchObject([{ type: 'group', childIds: [a.id, b.id] }]);
    press(keys, 'G', { ctrlKey: true, shiftKey: true });
    expect(editor.document.elements.some((element) => element.type === 'group')).toBe(false);
    expect(editor.executed.slice(-2)).toEqual(['Group elements', 'Ungroup elements']);
  });

  it('zooms, fits, toggles the rulers and Measure', () => {
    const { editor, keys } = setup();
    press(keys, '0', { ctrlKey: true });
    expect(editor.setZoom).toHaveBeenLastCalledWith(3);
    press(keys, ')', { ctrlKey: true, code: 'Digit0' });
    expect(editor.setZoom).toHaveBeenLastCalledWith(3);
    press(keys, '=', { ctrlKey: true });
    expect(editor.setZoom).toHaveBeenLastCalledWith(2 * ZOOM_STEP);
    press(keys, '+', { metaKey: true });
    expect(editor.setZoom).toHaveBeenLastCalledWith(2 * ZOOM_STEP);
    press(keys, '-', { ctrlKey: true });
    expect(editor.setZoom).toHaveBeenLastCalledWith(2 / ZOOM_STEP);
    press(keys, '@', { shiftKey: true, code: 'Digit2' });
    expect(editor.setZoom).toHaveBeenLastCalledWith(2);
    press(keys, '!', { shiftKey: true, code: 'Digit1' });
    expect(editor.setView).toHaveBeenLastCalledWith({ zoomMode: 'fit' });
    press(keys, 'R', { shiftKey: true, code: 'KeyR' });
    expect(editor.view.showRulers).toBe(false);
    press(keys, 'm');
    expect(editor.view.showMeasure).toBe(true);
    expect(press(keys, 'M', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(press(keys, 'm', { altKey: true }).defaultPrevented).toBe(false);
    expect(editor.view.showMeasure).toBe(true);
  });

  it('arms a tool with its letter, puts it away with the same letter or Escape', () => {
    const { editor, keys } = setup();
    press(keys, 'r');
    expect(editor.tool).toBe('rectangle');
    press(keys, 'R');
    expect(editor.tool).toBeUndefined();
    press(keys, 't');
    press(keys, 'e');
    expect(editor.tool).toBe('ellipse');
    expect(press(keys, 'Escape').defaultPrevented).toBe(true);
    expect(editor.tool).toBeUndefined();
    expect(press(keys, 'l', { shiftKey: true }).defaultPrevented).toBe(false);
  });

  it('toggles the shortcut viewer with ?', () => {
    const { keys, toggleShortcuts } = setup();
    expect(press(keys, '?', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(toggleShortcuts).toHaveBeenCalledTimes(1);
  });

  it('deletes the selection with Delete or Backspace', () => {
    const { editor, keys, a, b } = setup();
    editor.select([a.id]);
    press(keys, 'Backspace');
    expect(editor.document.elements.map((element) => element.id)).toEqual([b.id]);
    expect(editor.selection.size).toBe(0);
  });

  it('nudges by 0.1 mm, or 1 mm with Shift', () => {
    const { editor, keys, a } = setup();
    editor.select([a.id]);
    const { x, y } = a.transform;
    press(keys, 'ArrowRight');
    press(keys, 'ArrowDown', { shiftKey: true });
    expect(editor.selectedElements[0].transform.x).toBeCloseTo(x + 0.1);
    expect(editor.selectedElements[0].transform.y).toBeCloseTo(y + 1);
  });

  it('resizes from the top-left with Mod+Arrow and keeps at least 0.1 mm', () => {
    const { editor, keys, a } = setup();
    editor.select([a.id]);
    const { width, height } = a.transform;
    press(keys, 'ArrowRight', { ctrlKey: true });
    press(keys, 'ArrowUp', { ctrlKey: true, shiftKey: true });
    expect(editor.selectedElements[0].transform).toMatchObject({ x: a.transform.x, y: a.transform.y });
    expect(editor.selectedElements[0].transform.width).toBeCloseTo(width + 0.1);
    expect(editor.selectedElements[0].transform.height).toBeCloseTo(height - 1);
    for (let i = 0; i < 40; i++) press(keys, 'ArrowLeft', { ctrlKey: true, shiftKey: true });
    expect(editor.selectedElements[0].transform.width).toBe(0.1);
  });

  it('rotates one element with [ and ], Shift for 1 degree, and Mod+Alt+Arrow', () => {
    const { editor, keys, a, b } = setup();
    editor.select([a.id]);
    press(keys, '[');
    expect(editor.selectedElements[0].transform.rotation).toBe(345);
    press(keys, ']', { shiftKey: true });
    press(keys, 'ArrowDown', { ctrlKey: true, altKey: true });
    expect(editor.selectedElements[0].transform.rotation).toBe(347);
    press(keys, 'ArrowLeft', { metaKey: true, altKey: true });
    expect(editor.selectedElements[0].transform.rotation).toBe(346);
    // Two elements: the key is claimed but nothing turns, like the rotate handle.
    editor.select([a.id, b.id]);
    const before = editor.document;
    expect(press(keys, ']').defaultPrevented).toBe(true);
    expect(editor.document).toBe(before);
  });

  it('deletes the last node of a selected path instead of the path', () => {
    const { editor, keys } = setup();
    addPath(editor);
    press(keys, 'Delete');
    expect(pathOf(editor).commands.map((command) => command.kind)).toEqual(['M', 'L', 'L', 'Z']);
    expect(editor.selection).toEqual(new Set(['path']));
  });

  it('moves and deletes selected nodes outside the Nodes tool', () => {
    const { editor, keys } = setup();
    addPath(editor);
    editor.nodeSelection = { pathId: 'path', keys: new Set(['1:0', '2:0']) };
    press(keys, 'ArrowLeft');
    expect(editor.executed.at(-1)).toBe('Move path nodes');
    press(keys, 'Delete');
    expect(pathOf(editor).commands.map((command) => command.kind)).toEqual(['M', 'L', 'Z']);
    expect(editor.nodeSelection.keys.size).toBe(0);
  });
});

describe('editor keys: Nodes tool', () => {
  it('clears the node selection with Escape, then puts the tool away', () => {
    const { editor, keys } = setup();
    addPath(editor);
    editor.setTool('nodes');
    editor.nodeSelection = { pathId: 'path', keys: new Set(['1:0']) };
    expect(press(keys, 'Escape').defaultPrevented).toBe(true);
    expect(editor.nodeSelection.keys.size).toBe(0);
    expect(editor.tool).toBe('nodes');
    press(keys, 'Escape');
    expect(editor.tool).toBeUndefined();
  });

  it('deletes only the selected nodes, highest index first, and never the path', () => {
    const { editor, keys } = setup();
    addPath(editor);
    editor.setTool('nodes');
    expect(press(keys, 'Delete').defaultPrevented).toBe(true);
    expect(pathOf(editor).commands).toHaveLength(5);
    editor.nodeSelection = { pathId: 'path', keys: new Set(['1:0', '3:0', '3:2']) };
    press(keys, 'Backspace');
    expect(pathOf(editor).commands.map((command) => command.kind)).toEqual(['M', 'L', 'Z']);
    expect(pathOf(editor).commands[1].values).toEqual([1, 1]);
    expect(editor.nodeSelection.keys.size).toBe(0);
  });

  it('nudges the selected nodes and not the path', () => {
    const { editor, keys } = setup();
    const path = addPath(editor);
    editor.setTool('nodes');
    editor.nodeSelection = { pathId: 'path', keys: new Set(['1:0']) };
    press(keys, 'ArrowDown', { shiftKey: true });
    expect(editor.executed.at(-1)).toBe('Move path nodes');
    expect(pathOf(editor).transform.x).toBe(path.transform.x);
    // Shortcuts outside the node keys still work in the tool.
    press(keys, 'z', { ctrlKey: true });
    expect(editor.undo).toHaveBeenCalledTimes(1);
  });
});
