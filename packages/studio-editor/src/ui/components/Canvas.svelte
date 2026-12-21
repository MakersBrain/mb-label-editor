<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { createCanvasInteractions } from '../canvas/interaction.svelte.js';
  import { elementRootBounds } from '../../core/geometry/zones.js';
  import type { DocumentMaterializer } from '../../engine/materialization.js';
  import { onDestroy } from 'svelte';
  import type { EditorStore } from '../store.svelte.js';
  import { labelToScreen, PX_PER_MM } from '../../core/view.js';
  import { patchElement } from '../../core/commands.js';
  import Viewport from '../canvas/Viewport.svelte';
  import PageView from '../canvas/PageView.svelte';
  import ProofPreview from '../canvas/ProofPreview.svelte';
  import ElementLayer from '../canvas/ElementLayer.svelte';
  import SelectionOverlay from '../canvas/overlays/SelectionOverlay.svelte';
  import NodeEditor from '../canvas/overlays/NodeEditor.svelte';
  import DrawPreview from '../canvas/overlays/DrawPreview.svelte';
  import Guides from '../canvas/overlays/Guides.svelte';
  import Measure from '../canvas/overlays/Measure.svelte';
  import { insertPathNodeAt } from '../canvas/overlays/path-nodes.js';
  import type { PrinterDefinition, PrinterSdk } from '../../engine/sdk-types.js';
  import RichTextEditor from './RichTextEditor.svelte';
  import type { LabelDocument, LabelElement, Point, TextElement } from '../../model/model.js';
  import type { InsertType } from '../../core/insert.js';
  interface Props {
    editor: EditorStore;
    sdk?: PrinterSdk;
    printer?: PrinterDefinition;
    materializer?: Pick<DocumentMaterializer, 'materializeRecord'>;
    /** Folds the selection bar's alignment tools into a menu on narrow screens. */
    compact?: boolean;
    previewMode?: 'svg' | 'thermal';
  }
  let { editor, sdk, printer, materializer, compact: _compact = false, previewMode = 'svg' }: Props = $props();
  let previewDocument = $state.raw<LabelDocument | undefined>();
  let previewError = $state('');
  let previewWarning = $state('');
  const interactions = createCanvasInteractions({
    get editor() {
      return editor;
    },
    get displayHeight() {
      return displayHeight;
    },
    viewportPoint,
    mediaOrigin: () => {
      const rect = mediaElement?.getBoundingClientRect();
      return rect ? { x: rect.left, y: rect.top } : undefined;
    },
  });
  const dragPreview = $derived(interactions.dragPreview);
  let mediaElement = $state.raw<HTMLElement | undefined>();
  const draw = $derived(interactions.draw);
  const marquee = $derived(interactions.marquee);
  const pen = $derived(interactions.pen);
  const pencil = $derived(interactions.pencil);
  let previousTool = $state<InsertType | undefined>();
  $effect(() => {
    const tool = editor.tool;
    if (tool !== previousTool && (draw || pen || pencil)) {
      interactions.cancel({
        pointerId: -1,
        clientX: 0,
        clientY: 0,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
      });
    }
    previousTool = tool;
  });
  function gestureStart(event: PointerEvent) {
    if (event.target !== event.currentTarget && !(event.target as HTMLElement).classList.contains('media')) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    interactions.gestureStart(event, !!viewportElement);
  }
  function viewportPoint(event: Pick<PointerEvent, 'clientX' | 'clientY'>): Point {
    const rect = viewportElement?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  }
  const moveDrag = interactions.move;
  const gestureEnd = interactions.gestureEnd;
  function cancelInteraction(event: PointerEvent) {
    interactions.cancel(event);
  }
  function clearSelection(event: MouseEvent) {
    if (interactions.consumeDrawClick()) return;
    // Clicks on canvas chrome (the selection bar, zoom control and rulers) are not clicks on empty label space.
    if (!(event.target as Element).closest('.element,.selection-box,.selection-bar,.zoom-control,.ruler'))
      editor.clearSelection();
  }
  function canvasKeydown(event: KeyboardEvent) {
    if (editor.tool !== 'pen' && editor.tool !== 'pencil') return;
    if (editor.tool === 'pen' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) interactions.redoDraft();
      else interactions.undoDraft();
      return;
    }
    if (editor.tool === 'pen' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      event.stopPropagation();
      interactions.redoDraft();
      return;
    }
    if (event.key === 'Enter' && editor.tool === 'pen') {
      event.preventDefault();
      interactions.finishPen(event.shiftKey);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      interactions.cancel({
        pointerId: -1,
        clientX: 0,
        clientY: 0,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
      });
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      interactions.removePenPoint();
    }
  }
  /** The ruler guides, whose drag the Viewport's rulers start. */
  let guides: ReturnType<typeof Guides> | undefined = $state();
  /** Bound from the Viewport: pointer positions convert to label space from its box. */
  let viewportElement: HTMLElement | undefined = $state.raw();
  const displayDocument = $derived(dragPreview ?? editor.document);
  onDestroy(() => {
    interactions.dispose();
  });
  const displayHeight = $derived(previewDocument?.media.height ?? editor.document.media.height);
  /** Text element being edited in place, with its draft. The textarea lives in the unscaled chrome layer over the element. */
  let editingText = $state<string | undefined>();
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
  /** Screen anchors for the informational chrome, which is not scaled with the label. */
  const chromeAt = $derived((point: { x: number; y: number }) =>
    labelToScreen(point, editor.view, { width: editor.document.media.width, height: displayHeight }),
  );
</script>

<Viewport
  {editor}
  {displayHeight}
  {previewMode}
  bind:element={viewportElement}
  onclick={clearSelection}
  onpointerdown={gestureStart}
  onpointermove={moveDrag}
  onpointerup={gestureEnd}
  onpointercancel={cancelInteraction}
  onkeydown={canvasKeydown}
  onguidestart={(event, axis) => guides?.start(event, axis)}
  onguidemove={(event) => guides?.move(event)}
  onguideend={(event) => guides?.end(event)}
>
  <PageView {editor} {displayHeight} bind:element={mediaElement}>
    <ProofPreview
      {editor}
      {sdk}
      {printer}
      {materializer}
      {previewMode}
      bind:previewDocument
      bind:previewError
      bind:previewWarning
    />
    <ElementLayer
      {editor}
      {displayDocument}
      {displayHeight}
      {interactions}
      viewport={viewportElement}
      exact={previewMode === 'thermal' && !!sdk}
      bind:editingText
      onpathdblclick={(event, element) => insertPathNodeAt(editor, mediaElement, event, element)}
    />
    <SelectionOverlay {editor} {displayDocument} {interactions} />
    <Guides bind:this={guides} {editor} {viewportPoint} />
    <Measure {editor} {displayDocument} {previewMode} />
  </PageView>
  {#snippet chrome()}
    <div class="chrome" aria-live="polite">
      <NodeEditor {editor} {displayHeight} media={mediaElement} />
      {#if marquee}<span
          class="marquee"
          style={`left:${Math.min(marquee.at.x, marquee.current.x)}px;top:${Math.min(marquee.at.y, marquee.current.y)}px;width:${Math.abs(marquee.current.x - marquee.at.x)}px;height:${Math.abs(marquee.current.y - marquee.at.y)}px`}
        ></span>{/if}
      <DrawPreview {editor} {interactions} />
      {#if editor.document.media.shape === 'continuous'}
        {@const cut = chromeAt({ x: editor.document.media.width, y: displayHeight })}
        <span class="cut-label" style={`left:${cut.x}px;top:${cut.y}px`}>Cut at {displayHeight.toFixed(2)} mm</span>
      {/if}
      {#if editor.document.template?.records.length}
        {@const origin = chromeAt({ x: 0, y: 0 })}
        <span
          class="record-badge mb-badge busy"
          role="status"
          style={`left:${origin.x + 6}px;top:${origin.y + 6}px`}
          title="Values from this record are shown; pick another row in the Data tab"
          >Record {editor.document.template.currentRecord + 1} of {editor.document.template.records.length}</span
        >
      {/if}
      {#if previewWarning}
        {@const corner = chromeAt({ x: 0, y: displayHeight })}
        <span
          class="preview-warning"
          role="status"
          style={`left:${corner.x + 6}px;top:${corner.y - 6}px`}
          title={previewWarning}>{previewWarning}</span
        >
      {/if}
      {#if previewError && !previewDocument}
        {@const corner = chromeAt({ x: editor.document.media.width, y: displayHeight })}
        <span
          class="preview-error"
          role="alert"
          style={`left:${corner.x - 6}px;top:${corner.y - 6}px`}
          title={previewError}
          >Fit preview unavailable: {previewError.length > 90 ? `${previewError.slice(0, 89)}…` : previewError}</span
        >
      {/if}
      {#if !editor.document.elements.length}
        <p class="empty-hint">Add text or a shape from the tools on the left, or drop an asset here.</p>
      {/if}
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
    </div>
  {/snippet}
</Viewport>

<style>
  /* The thermal preview hides the editing layers; the viewport (in Viewport.svelte) carries the mode. */
  :global(.viewport.thermal-mode) .chrome {
    display: none;
  }
  .marquee {
    position: absolute;
    box-sizing: border-box;
    border: 1px solid var(--mble-primary);
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
    pointer-events: none;
    z-index: var(--mble-z-canvas-chrome);
  }
  .chrome {
    position: absolute;
    inset: 0;
    z-index: calc(var(--mble-z-canvas-chrome) + 1);
    pointer-events: none;
    font-size: var(--mble-text-micro);
  }
  .chrome > span {
    position: absolute;
    max-width: 40%;
    padding: 2px 5px;
    border-radius: var(--mble-radius-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cut-label {
    transform: translate(-100%, -100%);
    background: var(--mble-surface);
    color: var(--mble-danger);
  }
  .preview-warning {
    transform: translateY(-100%);
    background: var(--mble-warning-tint);
    color: var(--mble-danger);
  }
  .preview-error {
    transform: translate(-100%, -100%);
    max-width: min(32rem, 90%);
    background: var(--mble-surface);
    color: var(--mble-danger);
    white-space: normal;
  }
  .empty-hint {
    position: absolute;
    left: 50%;
    top: 50%;
    max-width: 18rem;
    margin: 0;
    transform: translate(-50%, -50%);
    text-align: center;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-body);
  }
</style>
