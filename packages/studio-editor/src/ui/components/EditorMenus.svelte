<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import {
    alignElements,
    distributeElements,
    groupElements,
    joinLineElements,
    removeElements,
    reorderElement,
    pathOperation,
    regenerateGeneratedPath,
    convertGeneratedPath,
    ungroup,
    addElement,
    type Alignment,
  } from '../../core/commands.js';
  import { copyElements, pasteElements } from '../../core/clipboard.js';
  import type { EditorStore } from '../store.svelte.js';
  import { drawOnlyTypes, insertElement, insertLabels, insertTypes } from '../../core/insert.js';
  import Icon from './Icon.svelte';
  import Menu from './Menu.svelte';
  import { shortcutLabel } from '../shortcuts.js';
  import { ZOOM_STEP } from '../../core/view.js';
  let {
    editor,
    sidebarOpen = true,
    onOpen = () => {},
    onToggleSidebar = () => {},
  }: {
    editor: EditorStore;
    sidebarOpen?: boolean;
    onOpen?: (dialog: string) => void;
    onToggleSidebar?: () => void;
  } = $props();
  const alignments: [Alignment, string][] = [
    ['left', 'Left'],
    ['center-x', 'Center'],
    ['right', 'Right'],
    ['top', 'Top'],
    ['center-y', 'Middle'],
    ['bottom', 'Bottom'],
  ];
  const orders: ['front' | 'forward' | 'backward' | 'back', string][] = [
    ['front', 'Bring to front'],
    ['forward', 'Bring forward'],
    ['backward', 'Send backward'],
    ['back', 'Send to back'],
  ];
  const align = (value: Alignment) => editor.execute(alignElements(editor.selection, value));
  function reorder(value: 'front' | 'forward' | 'backward' | 'back') {
    const id = [...editor.selection][0];
    if (id) editor.execute(reorderElement(id, value));
  }
  function group() {
    if (editor.selection.size < 2) return;
    const command = groupElements(editor.selection);
    editor.execute(command);
    editor.select([command.createdId]);
  }
  function paste() {
    const items = pasteElements();
    for (const item of items) editor.execute(addElement(item));
    editor.select(items.map((item) => item.id));
  }
  const selectedPath = $derived(
    editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'path'
      ? editor.selectedElements[0]
      : undefined,
  );
  const selectedLines = $derived(
    editor.selectedElements.filter((element) => element.type === 'line' && !element.locked),
  );
  const insertMenuTypes = insertTypes.filter((type) => type !== 'line' && type !== 'path' && type !== 'star');
  function pathAction(
    kind: 'simplify' | 'offset' | 'inset' | 'reverse' | 'join' | 'break' | 'corner' | 'smooth' | 'symmetric',
  ) {
    if (!selectedPath) return;
    if (kind === 'reverse' || kind === 'join') {
      editor.execute(pathOperation(selectedPath.id, { kind }));
      return;
    }
    if (kind === 'break' || kind === 'corner' || kind === 'smooth' || kind === 'symmetric') {
      const index = Number(
        globalThis.prompt(
          kind === 'break'
            ? 'Break after command index'
            : `${kind[0].toUpperCase()}${kind.slice(1)} node command index`,
          '1',
        ),
      );
      if (Number.isInteger(index) && index > 0)
        editor.execute(pathOperation(selectedPath.id, { kind, commandIndex: index }));
      return;
    }
    const value = Number(
      globalThis.prompt(
        kind === 'simplify' ? 'Simplify tolerance in mm' : `${kind === 'offset' ? 'Offset' : 'Inset'} distance in mm`,
        kind === 'simplify' ? '0.05' : '0.5',
      ),
    );
    if (!Number.isFinite(value) || value <= 0) return;
    editor.execute(
      pathOperation(selectedPath.id, kind === 'simplify' ? { kind, toleranceMm: value } : { kind, distanceMm: value }),
    );
  }
</script>

<Menu label="Edit">
  <button onclick={() => editor.undo()} disabled={!editor.canUndo} title={shortcutLabel('Mod+Z')}
    ><Icon name="undo" />Undo<kbd>{shortcutLabel('Mod+Z')}</kbd></button
  >
  <button onclick={() => editor.redo()} disabled={!editor.canRedo} title={shortcutLabel('Mod+Shift+Z')}
    ><Icon name="redo" />Redo<kbd>{shortcutLabel('Mod+Shift+Z')}</kbd></button
  >
  <hr />
  <button onclick={() => editor.select(editor.document.elements.map((item) => item.id))}>Select all</button>
  <button onclick={() => copyElements(editor.document.elements, editor.selection)} disabled={!editor.selection.size}
    >Copy</button
  >
  <button onclick={paste}>Paste</button>
  <hr />
  <button onclick={group} disabled={editor.selection.size < 2}><Icon name="group" />Group</button>
  <button
    onclick={() => {
      for (const id of editor.selection) editor.execute(ungroup(id));
      editor.clearSelection();
    }}
    disabled={!editor.selectedElements.some((item) => item.type === 'group')}><Icon name="ungroup" />Ungroup</button
  >
  <button
    onclick={() => {
      editor.execute(removeElements(editor.selection));
      editor.clearSelection();
    }}
    disabled={!editor.selection.size}><Icon name="delete" />Delete</button
  >
</Menu>
<Menu label="Insert">
  {#each insertMenuTypes as type (type)}<button
      onclick={() =>
        drawOnlyTypes.includes(type)
          ? editor.setTool(editor.tool === type ? undefined : type)
          : insertElement(editor, type)}><Icon name={type} />{insertLabels[type]}</button
    >{/each}
</Menu>
<Menu label="Label">
  <button onclick={() => onOpen('media')}>Media &amp; zones…</button>
  <button onclick={() => onOpen('data')}>Data…</button>
  <button onclick={() => onOpen('assets')}>Assets…</button>
  <button onclick={() => onOpen('library')}>Library…</button>
</Menu>
<Menu label="Arrange">
  <p class="group-label">Align</p>
  {#each alignments as [value, text] (value)}<button onclick={() => align(value)} disabled={editor.selection.size < 2}
      >{text}</button
    >{/each}
  <p class="group-label">Distribute</p>
  <button
    onclick={() => editor.execute(distributeElements(editor.selection, 'horizontal'))}
    disabled={editor.selection.size < 3}>Horizontally</button
  >
  <button
    onclick={() => editor.execute(distributeElements(editor.selection, 'vertical'))}
    disabled={editor.selection.size < 3}>Vertically</button
  >
  <p class="group-label">Order</p>
  {#each orders as [value, text] (value)}<button onclick={() => reorder(value)} disabled={editor.selection.size !== 1}
      >{text}</button
    >{/each}
  <p class="group-label">Path</p>
  <button onclick={() => pathAction('simplify')} disabled={!selectedPath}>Simplify selected path…</button>
  <button onclick={() => pathAction('offset')} disabled={!selectedPath}>Offset selected path…</button>
  <button onclick={() => pathAction('inset')} disabled={!selectedPath}>Inset selected path…</button>
  <button onclick={() => pathAction('reverse')} disabled={!selectedPath}>Reverse selected path</button>
  <button onclick={() => pathAction('join')} disabled={!selectedPath}>Join selected path subpaths</button>
  <button onclick={() => pathAction('break')} disabled={!selectedPath}>Break selected path…</button>
  <button onclick={() => pathAction('corner')} disabled={!selectedPath}>Make path node corner…</button>
  <button onclick={() => pathAction('smooth')} disabled={!selectedPath}>Make path node smooth…</button>
  <button onclick={() => pathAction('symmetric')} disabled={!selectedPath}>Make path node symmetric…</button>
  <button
    onclick={() => selectedPath && editor.execute(regenerateGeneratedPath(selectedPath.id))}
    disabled={!selectedPath?.generator}>Regenerate generated path</button
  >
  <button
    onclick={() => selectedPath && editor.execute(convertGeneratedPath(selectedPath.id))}
    disabled={!selectedPath?.generator}>Convert to ordinary path</button
  >
  <button
    onclick={() => {
      editor.execute(joinLineElements(selectedLines.map((element) => element.id)));
      editor.select([selectedLines[0].id]);
    }}
    disabled={selectedLines.length < 2}>Join selected lines into path</button
  >
</Menu>
<Menu label="View">
  <label class="check"
    ><input
      type="checkbox"
      checked={editor.view.showGrid}
      onchange={(e) => editor.setView({ showGrid: e.currentTarget.checked })}
    />Grid</label
  >
  <label class="check"
    ><input
      type="checkbox"
      checked={editor.view.showRulers}
      onchange={(e) => editor.setView({ showRulers: e.currentTarget.checked })}
    />Rulers</label
  >
  <label class="check"
    ><input
      type="checkbox"
      checked={editor.view.showMeasure}
      onchange={(e) => editor.setView({ showMeasure: e.currentTarget.checked })}
    />Measurements</label
  >
  <label class="check"
    ><input
      type="checkbox"
      checked={editor.view.snapping}
      onchange={(e) => editor.setView({ snapping: e.currentTarget.checked })}
    />Snap</label
  >
  <label
    >Grid mm<input
      type="number"
      min=".1"
      step=".1"
      value={editor.view.gridSize}
      onchange={(e) => editor.setView({ gridSize: Math.max(0.1, +e.currentTarget.value) })}
    /></label
  >
  <hr />
  <button onclick={() => onOpen('guides')}>Guides…</button>
  <button onclick={onToggleSidebar}>{sidebarOpen ? 'Hide panels' : 'Show panels'}</button>
  <hr />
  <button onclick={() => editor.setZoom(editor.view.zoom * ZOOM_STEP)}>Zoom in</button>
  <button onclick={() => editor.setZoom(editor.view.zoom / ZOOM_STEP)}>Zoom out</button>
  <button onclick={() => editor.setView({ zoomMode: 'fit' })}>Fit to window</button>
  <button onclick={() => editor.setZoom(editor.screenScale)}>Actual size</button>
</Menu>
<Menu label="Help">
  <button onclick={() => onOpen('shortcuts')}>Keyboard shortcuts…<kbd>?</kbd></button>
  <button onclick={() => onOpen('syntax')}>Template syntax…</button>
</Menu>
