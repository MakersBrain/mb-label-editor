<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  In-place text editing: the rich text editor over the text element being edited, in the unscaled
  chrome layer, and the commit of its draft as one command. Editing ends when the element stops
  being the only selection.
-->
<script lang="ts">
  import { patchElement } from '../../../core/commands.js';
  import { elementRootBounds } from '../../../core/geometry/zones.js';
  import { labelToScreen, PX_PER_MM } from '../../../core/view.js';
  import type { LabelElement, TextElement } from '../../../model/model.js';
  import RichTextEditor from '../../components/RichTextEditor.svelte';
  import type { EditorStore } from '../../store.svelte.js';
  interface Props {
    editor: EditorStore;
    /** Height in mm the page is shown at: the prepared length once a continuous label's preview is ready. */
    displayHeight: number;
    /** The id of the text element being edited; a double-click on the element layer sets it. */
    editingText?: string;
  }
  let { editor, displayHeight, editingText = $bindable() }: Props = $props();
  const editingElement = $derived(
    editingText
      ? (editor.document.elements.find((item) => item.id === editingText && item.type === 'text') as
          Extract<LabelElement, { type: 'text' }> | undefined)
      : undefined,
  );
  const editingRect = $derived.by(() => {
    const element = editingElement;
    if (!element) return undefined;
    const media = { width: editor.document.media.width, height: displayHeight };
    const root = elementRootBounds(editor.document, element);
    const origin = labelToScreen({ x: root.x, y: root.y }, editor.view, media);
    return {
      left: origin.x,
      top: origin.y,
      width: root.width * PX_PER_MM * editor.view.zoom,
      height: root.height * PX_PER_MM * editor.view.zoom,
    };
  });
  /** The fields in-place editing changes: the text, its runs and the box's character settings. */
  const editedFields = [
    'text',
    'runs',
    'fontFamily',
    'fontWeight',
    'fontResourceId',
    'fontSize',
    'color',
    'fontStyle',
    'underline',
    'letterSpacing',
  ] as const;
  function commitTextEdit(draft: TextElement) {
    const element = editor.document.elements.find((item) => item.id === draft.id);
    if (element?.type !== 'text') return;
    const patch: Partial<TextElement> = {};
    for (const field of editedFields)
      if (JSON.stringify(draft[field]) !== JSON.stringify(element[field]))
        (patch as Record<string, unknown>)[field] = structuredClone($state.snapshot(draft[field]));
    // The draft's runs go with its text, so the command keeps them as typed.
    if ('text' in patch) patch.runs = structuredClone($state.snapshot(draft.runs));
    if (Object.keys(patch).length) editor.execute(patchElement(draft.id, patch));
  }
  // Editing ends when the element stops being the only selection (a click elsewhere, Escape, delete).
  $effect(() => {
    if (editingText && !(editor.selection.size === 1 && editor.selection.has(editingText))) editingText = undefined;
  });
</script>

{#if editingRect && editingElement}
  {#key editingText}
    <RichTextEditor
      {editor}
      element={editingElement}
      rect={editingRect}
      scale={PX_PER_MM * editor.view.zoom}
      oncommit={commitTextEdit}
      onclose={() => (editingText = undefined)}
    />
  {/key}
{/if}
