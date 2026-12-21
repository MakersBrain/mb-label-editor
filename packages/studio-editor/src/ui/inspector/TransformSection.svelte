<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- The inspector's name, position, size, rotation and layer fields, shown for every element. -->
<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement } from '../../core/commands.js';
  import { executeSelectionRequest } from '../../core/selection-operations.js';
  import type { LabelElement } from '../../model/model.js';
  import { elementRootBounds } from '../../core/geometry/zones.js';
  import { millimetres, number } from './fields.js';
  let { editor, element }: { editor: EditorStore; element: LabelElement } = $props();
  const patch = (id: string, value: Record<string, unknown>) => editor.execute(patchElement(id, value));
  function editGeometry(element: LabelElement, key: 'x' | 'y' | 'width' | 'height', value: number) {
    value = millimetres(value);
    if (key === 'width' || key === 'height') value = Math.max(0.1, value);
    if (element.type !== 'group') {
      patch(element.id, { transform: { ...element.transform, [key]: value } });
    } else if (key === 'x' || key === 'y') {
      executeSelectionRequest(editor, {
        kind: 'move',
        ids: [element.id],
        delta: { x: 0, y: 0, [key]: value - element.transform[key] },
      });
    } else {
      executeSelectionRequest(editor, {
        kind: 'resize',
        ids: [element.id],
        bounds: { ...elementRootBounds(editor.document, element), [key]: value },
      });
    }
  }
</script>

<label>Name <input value={element.name} onchange={(e) => patch(element.id, { name: e.currentTarget.value })} /></label>
<div class="grid">
  <label
    >X (mm)<input
      type="number"
      step=".01"
      value={millimetres(element.transform.x)}
      onchange={(e) => editGeometry(element, 'x', number(e.currentTarget.value))}
    /></label
  >
  <label
    >Y (mm)<input
      type="number"
      step=".01"
      value={millimetres(element.transform.y)}
      onchange={(e) => editGeometry(element, 'y', number(e.currentTarget.value))}
    /></label
  >
  <label
    >Width<input
      type="number"
      min=".1"
      step=".01"
      value={millimetres(element.transform.width)}
      onchange={(e) => editGeometry(element, 'width', number(e.currentTarget.value))}
    /></label
  >
  <label
    >Height<input
      type="number"
      min=".1"
      step=".01"
      value={millimetres(element.transform.height)}
      onchange={(e) => editGeometry(element, 'height', number(e.currentTarget.value))}
    /></label
  >
  <label
    >Rotation<input
      type="number"
      step="1"
      value={element.transform.rotation}
      onchange={(e) =>
        patch(element.id, { transform: { ...element.transform, rotation: number(e.currentTarget.value) } })}
    /></label
  >
  <label
    >Layer<input
      type="number"
      step="1"
      value={element.zIndex}
      onchange={(e) => patch(element.id, { zIndex: number(e.currentTarget.value) })}
    /></label
  >
</div>

<style>
  /* The inspector's field layout, repeated from Inspector.svelte at the same specificity: scoped rules do not reach a child component. */
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }
  label {
    display: flex;
    flex-direction: column;
    font-size: var(--mble-text-small);
    margin-bottom: 0.5rem;
  }
  input {
    max-width: 100%;
    box-sizing: border-box;
  }
</style>
