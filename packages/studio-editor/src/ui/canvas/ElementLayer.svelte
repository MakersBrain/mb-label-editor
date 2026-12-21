<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The elements of one page and the text set along paths, drawn in label space. Each element is a
  button that selects, drags, cycles through stacked elements with Alt and enters groups or text
  editing on a double-click. The per-type branches stay here until element kinds register their views.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { hitTestElement, pathSubpaths } from '../../core/geometry/canvas-geometry.js';
  import { shapePathData } from '../../core/geometry/shape-geometry.js';
  import { elementRootBounds, elementRootOffset } from '../../core/geometry/zones.js';
  import { currentResolvedRecord } from '../../core/template/derived.js';
  import { screenToLabel } from '../../core/view.js';
  import type { LabelDocument, LabelElement, Resource } from '../../model/model.js';
  import { elementAncestry, isEffectivelyLocked, isEffectivelyVisible } from '../../model/model.js';
  import { fontStack } from '../../sources/fonts/fonts.js';
  import type { EditorStore } from '../store.svelte.js';
  import { pathD, pathDCommands, rootPathD, styleFor, textPathFor } from './element-style.js';
  import type { CanvasInteractions } from './interaction.svelte.js';
  import { createTextFit, RUNS_BODY, runStyle, textBoxStyle } from './text-fit.js';
  interface Props {
    editor: EditorStore;
    /** The document as drawn: the drag preview while elements move, the editor's document otherwise. */
    displayDocument: LabelDocument;
    /** Height in mm the page is shown at: the prepared length once a continuous label's preview is ready. */
    displayHeight: number;
    interactions: CanvasInteractions;
    /** The viewport element, whose box converts pointer positions to label space. */
    viewport?: HTMLElement;
    /** The exact printer raster is on the label, so the browser's own rendering stays hidden. */
    exact?: boolean;
    /** The text element being edited in place, hidden here while its editor covers it. */
    editingText?: string;
    /** A double-click on a path's outline, which inserts a node with the Nodes tool. */
    onpathdblclick: (event: MouseEvent, element: Extract<LabelElement, { type: 'path' }>) => void;
  }
  let {
    editor,
    displayDocument,
    displayHeight,
    interactions,
    viewport: viewportElement,
    exact = false,
    editingText = $bindable(),
    onpathdblclick,
  }: Props = $props();
  const drag = $derived(interactions.drag);
  const dragPreviewDelta = $derived(interactions.dragPreviewDelta);
  let cycleState: { x: number; y: number; ids: string[]; index: number } | undefined;
  /** Groups are not drawn, so a click on a grouped child targets its outermost group unless the user already entered the group. */
  function dragTargetFor(element: LabelElement, deep: boolean): LabelElement {
    if (deep) return element;
    const selected = editor.selection;
    const chain = elementAncestry(editor.document, element);
    return chain.find((item) => selected.has(item.id)) ?? chain[chain.length - 1];
  }
  function startDrag(event: PointerEvent, element: LabelElement) {
    if (editor.tool === 'pen' || editor.tool === 'pencil' || editor.tool === 'nodes') return;
    const viewportRect = viewportElement?.getBoundingClientRect();
    if (viewportRect) {
      const point = screenToLabel(
        { x: event.clientX - viewportRect.left, y: event.clientY - viewportRect.top },
        editor.view,
        { width: editor.document.media.width, height: displayHeight },
      );
      const tolerance = Math.max(1.5 / editor.view.zoom, 0.35);
      if (!event.altKey && !hitTestElement(element, point, tolerance)) {
        const underlying = document
          .elementsFromPoint(event.clientX, event.clientY)
          .find((node) => node.classList.contains('element') && node !== event.currentTarget) as
          HTMLElement | undefined;
        const id = underlying?.dataset.id;
        if (!element.groupId && id && id !== element.id) {
          editor.select([id], event.shiftKey);
          return;
        }
      }
    }
    const target =
      !event.ctrlKey && !event.metaKey && element.groupId
        ? (editor.document.elements.find((item) => item.id === element.groupId) ?? element)
        : dragTargetFor(element, event.ctrlKey || event.metaKey);
    if (isEffectivelyLocked(editor.document, target)) return;
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const current = editor.selection;
    const ids = current.has(target.id) ? [...current] : event.shiftKey ? [...current, target.id] : [target.id];
    editor.select([target.id], event.shiftKey);
    interactions.beginMove(event, ids);
    event.stopPropagation();
  }
  /** Double-clicking a grouped child enters the group and selects that child on its own. */
  function enterElement(event: MouseEvent, element: LabelElement) {
    editor.select([element.id]);
    event.stopPropagation();
  }
  function clickElement(event: MouseEvent, element: LabelElement) {
    if (event.detail > 1) return;
    let target =
      !event.ctrlKey && !event.metaKey && element.groupId
        ? (editor.document.elements.find((item) => item.id === element.groupId) ?? element)
        : dragTargetFor(element, event.ctrlKey || event.metaKey);
    if (event.altKey && viewportElement) {
      const rect = viewportElement.getBoundingClientRect();
      const point = screenToLabel({ x: event.clientX - rect.left, y: event.clientY - rect.top }, editor.view, {
        width: editor.document.media.width,
        height: displayHeight,
      });
      const candidates = sortedElements
        .filter((item) => isEffectivelyVisible(displayDocument, item) && !isEffectivelyLocked(displayDocument, item))
        .filter((item) => hitTestElement(item, point, Math.max(1.5 / editor.view.zoom, 0.35)))
        .map((item) =>
          !event.ctrlKey && !event.metaKey && item.groupId
            ? (editor.document.elements.find((candidate) => candidate.id === item.groupId) ?? item)
            : item,
        )
        .filter((item, index, items) => items.findIndex((candidate) => candidate.id === item.id) === index);
      const ids = candidates.map((item) => item.id);
      const samePoint = cycleState && Math.hypot(cycleState.x - point.x, cycleState.y - point.y) < 0.01;
      const sameCandidates =
        samePoint && cycleState?.ids.length === ids.length && cycleState.ids.every((id, index) => id === ids[index]);
      const index = sameCandidates
        ? (cycleState!.index + 1) % Math.max(ids.length, 1)
        : Math.max(0, ids.indexOf(target.id));
      if (ids.length) {
        cycleState = { x: point.x, y: point.y, ids, index };
        target = candidates[index];
      }
    } else {
      cycleState = undefined;
    }
    editor.select([target.id], event.shiftKey);
    event.stopPropagation();
  }
  function movesWithDrag(element: LabelElement): boolean {
    return !!movedIds && elementAncestry(editor.document, element).some((item) => movedIds!.has(item.id));
  }
  const resourcesById = $derived(new Map(editor.document.resources.map((item) => [item.id, item])));
  /** Data URLs are built once per resource object; rebuilding a base64 string per render made every element re-render pay for embedded images. */
  const resourceUrls = new WeakMap<Resource, string>();
  function resourceUrl(resource: Resource): string {
    let url = resourceUrls.get(resource);
    if (!url) {
      url = `data:${resource.mimeType};base64,${resource.data}`;
      resourceUrls.set(resource, url);
    }
    return url;
  }
  const sortedElements = $derived([...displayDocument.elements].sort((a, b) => a.zIndex - b.zIndex));
  const movedIds = $derived(drag?.kind === 'move' ? new Set(drag.ids) : undefined);
  const currentRecord = $derived(currentResolvedRecord(editor.document.template));
  const { merged, displayRuns, runsFit, textStyle, registerFonts } = createTextFit({ record: () => currentRecord });
  let fontGeneration = $state(0);
  $effect(() => {
    const fonts = editor.document.fonts;
    untrack(() =>
      registerFonts(fonts, () => {
        fontGeneration += 1;
      }),
    ).catch(() => {});
  });
  function startTextEdit(element: LabelElement) {
    if (element.type !== 'text') return;
    editingText = element.id;
    editor.select([element.id]);
  }
  /** Double-click edits a text element that is already selectable on its own; inside a group it first selects the child. */
  function activateElement(event: MouseEvent, element: LabelElement) {
    if (element.type === 'text' && (!element.groupId || editor.selection.has(element.id))) {
      event.stopPropagation();
      startTextEdit(element);
    } else enterElement(event, element);
  }
</script>

<div class="elements">
  {#each sortedElements as element, rank (element.id)}
    {#if element.type !== 'group' && isEffectivelyVisible(displayDocument, element)}
      <button
        type="button"
        class:selected={editor.selection.has(element.id)}
        class:locked={isEffectivelyLocked(displayDocument, element)}
        class:exact
        class="element {element.type}"
        data-id={element.id}
        data-group-id={element.groupId}
        style={styleFor(
          element,
          elementRootOffset(displayDocument, element),
          movesWithDrag(element) ? dragPreviewDelta : undefined,
          rank,
        )}
        onpointerdown={(event) => startDrag(event, element)}
        onpointermove={interactions.move}
        onpointerup={interactions.finishDrag}
        onclick={(event) => clickElement(event, element)}
        ondblclick={(event) => activateElement(event, element)}
        aria-label={element.name}
      >
        {#if element.type === 'text' && !textPathFor(displayDocument, element)}<span
            style={textBoxStyle(element)}
            style:visibility={editingText === element.id ? 'hidden' : undefined}
            ><span
              class="text-body"
              style={textStyle(element, fontGeneration) + (element.runs?.length ? RUNS_BODY : '')}
              >{#if element.runs?.length}{@const runs = displayRuns(element)}{@const fit = runsFit(
                  element,
                  runs,
                  fontGeneration,
                )}{#each runs as run, index (index)}<span class="text-run" style={runStyle(element, run, fit)}
                    >{run.text}</span
                  >{/each}{:else}{merged(element.text)}{/if}</span
            ></span
          >
        {:else if element.type === 'barcode'}<span class="placeholder" style:color={element.color}
            >▥ {merged(element.value)}</span
          >
        {:else if element.type === 'qr'}<span class="placeholder" style:color={element.color}>▦</span>
        {:else if element.type === 'rectangle'}<span class="shape-preview rectangle-preview"></span>
        {:else if element.type === 'ellipse'}<span class="shape-preview ellipse-preview"></span>
        {:else if element.type === 'triangle' || element.type === 'polygon' || element.type === 'star'}
          <span class="shape-preview {element.type}-preview"></span><svg
            class="shape-outline"
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            aria-hidden="true"
            ><path
              d={shapePathData(element)}
              fill={element.filled ? (element.fillColor ?? 'black') : 'none'}
              stroke={element.strokeColor ?? 'black'}
              stroke-width={element.strokeWidth / Math.max(element.transform.width, element.transform.height)}
              stroke-linecap={element.strokeCap ?? 'butt'}
              stroke-linejoin={element.strokeJoin ?? 'miter'}
            /></svg
          >
        {:else if element.type === 'line'}<span class="shape-preview line-preview"></span>
        {:else if element.type === 'path'}<svg class="path-preview" viewBox="0 0 1 1" preserveAspectRatio="none"
            ><defs
              >{#if element.fillGradient}<linearGradient
                  id={`gradient-${element.id}`}
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="0"
                  gradientTransform={`rotate(${element.fillGradient.angle} .5 .5)`}
                  >{#each element.fillGradient.stops as stop}<stop
                      offset={stop.offset}
                      stop-color={stop.color}
                      stop-opacity={stop.opacity ?? 1}
                    />{/each}</linearGradient
                >{/if}</defs
            >{#if element.generator?.kind === 'box3d' && element.generator.faceFills?.length}{#each pathSubpaths(element.commands) as face, faceIndex}<path
                  d={pathDCommands(face)}
                  fill={element.generator.faceFills[faceIndex] ?? 'none'}
                  stroke="none"
                />{/each}{/if}<!-- svelte-ignore a11y_no_static_element_interactions --><path
              d={pathD(element)}
              fill={element.generator?.kind === 'box3d' && element.generator.faceFills?.length
                ? 'none'
                : element.filled
                  ? element.fillGradient
                    ? `url(#gradient-${element.id})`
                    : (element.fillColor ?? 'black')
                  : 'none'}
              fill-rule={element.fillRule ?? 'nonzero'}
              stroke={element.strokeColor ?? 'black'}
              stroke-width={element.strokeWidth / Math.max(element.transform.width, element.transform.height)}
              stroke-linecap={element.strokeCap ?? 'butt'}
              stroke-linejoin={element.strokeJoin ?? 'miter'}
              ondblclick={(event) => onpathdblclick(event, element)}
            /></svg
          >
        {:else if element.type === 'image' || element.type === 'svg'}
          {@const resource = resourcesById.get(element.resourceId)}
          {#if resource}<img
              class="asset"
              style={`object-fit:${element.type === 'image' && element.fit === 'stretch' ? 'fill' : element.type === 'image' && element.fit === 'cover' ? 'cover' : 'contain'};filter:${element.type === 'image' && element.invert ? 'invert(1)' : 'none'}`}
              alt={element.name}
              src={resourceUrl(resource)}
            />{:else}<span class="placeholder">Missing asset</span>{/if}
        {:else}<span class="placeholder">{element.type}</span>{/if}
      </button>
    {/if}
  {/each}
</div>
<svg class="text-path-layer" viewBox={`0 0 ${editor.document.media.width} ${displayHeight}`} aria-hidden="true">
  <defs
    >{#each sortedElements as pathOwner (pathOwner.id)}{#if pathOwner.type === 'text'}{@const path = textPathFor(
          displayDocument,
          pathOwner,
        )}{#if path}<path
            id={`canvas-text-path-${path.id}`}
            d={rootPathD(displayDocument, path)}
            fill="none"
            transform={`rotate(${path.transform.rotation} ${elementRootBounds(displayDocument, path).x + elementRootBounds(displayDocument, path).width / 2} ${elementRootBounds(displayDocument, path).y + elementRootBounds(displayDocument, path).height / 2})`}
          />{/if}{/if}{/each}</defs
  >
  {#each sortedElements as pathOwner (pathOwner.id)}{#if pathOwner.type === 'text' && isEffectivelyVisible(displayDocument, pathOwner)}{@const path =
        textPathFor(displayDocument, pathOwner)}{#if path}<text
          font-family={fontStack(pathOwner.fontFamily)}
          font-size={pathOwner.fontSize}
          font-weight={pathOwner.fontWeight}
          letter-spacing={pathOwner.letterSpacing ?? 0}
          fill={pathOwner.color ?? 'black'}
          font-style={pathOwner.fontStyle ?? 'normal'}
          text-decoration={pathOwner.underline ? 'underline' : undefined}
          opacity={pathOwner.opacity ?? 1}
          ><textPath href={`#canvas-text-path-${path.id}`} startOffset={`${pathOwner.textPathOffset ?? 0}%`}
            >{merged(pathOwner.text)}</textPath
          ></text
        >{/if}{/if}{/each}
</svg>

<style>
  /* The thermal preview hides the editing layers; the viewport (in Viewport.svelte) carries the mode. */
  :global(.viewport.thermal-mode) .elements,
  :global(.viewport.thermal-mode) .text-path-layer {
    display: none;
  }
  /* Elements stack among themselves only; the wrapper lets pointer events reach the label behind them. */
  .elements {
    position: absolute;
    inset: 0;
    z-index: 1;
    isolation: isolate;
    pointer-events: none;
  }
  .element {
    position: absolute;
    pointer-events: auto;
    margin: 0;
    padding: 0;
    overflow: visible;
    border: 1px dashed transparent;
    border-radius: 0;
    background: transparent;
    color: var(--mble-ink);
    transform-origin: center;
    cursor: move;
  }
  .element:hover {
    background: transparent;
  }
  .element:not(.selected):hover {
    border-color: var(--mble-border-strong);
  }
  .element.selected {
    border-color: transparent;
    outline: 0;
  }
  .element.locked {
    cursor: not-allowed;
  }
  .element span {
    display: flex;
    width: 100%;
    height: 100%;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .element span.text-body {
    display: block;
    width: 100%;
    min-width: 0;
    height: auto;
    /* A font's strokes can extend past its line height. Only the outer text box should clip them. */
    overflow: visible;
    color: var(--mble-ink);
    position: relative;
    z-index: 1;
  }
  /* Styled runs flow inline inside the text body: the `.element span` rule above would make each run a
     full-width flex box of its own line, centred whatever the text's alignment. */
  .element span.text-run {
    display: inline;
    width: auto;
    height: auto;
    overflow: visible;
  }
  .element span.shape-preview {
    box-sizing: border-box;
    display: block;
    border-width: var(--mb-stroke-width, 1px);
    border-style: var(--mb-stroke-style, solid);
    border-color: var(--mb-stroke, var(--mble-ink));
    background: var(--mb-fill, transparent);
  }
  .rectangle-preview {
    border-radius: var(--mb-radius, 0);
  }
  .ellipse-preview {
    border-radius: 50%;
  }
  .triangle-preview {
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }
  .polygon-preview,
  .star-preview {
    clip-path: var(--mb-polygon);
  }
  .element span.triangle-preview,
  .element span.polygon-preview,
  .element span.star-preview {
    border: 0;
  }
  .shape-outline {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  .element span.line-preview {
    height: var(--mb-stroke-width, 1px);
    margin-top: calc(50% - var(--mb-stroke-width, 1px) / 2);
    border: 0;
  }
  .path-preview {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .text-path-layer {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    z-index: 1;
  }
  .rectangle,
  .ellipse,
  .triangle {
    border: 1px solid var(--mble-ink);
  }
  .rectangle {
    border-radius: 0;
  }
  .ellipse {
    border-radius: 50%;
  }
  .triangle {
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
    background: var(--mble-ink);
  }
  .line {
    background: var(--mble-ink);
  }
  .placeholder {
    font-size: var(--mble-text-micro);
  }
  /* With the exact printer raster on the label, the browser's own rendering stays hidden even when selected: the selection box marks the element and the inline editor takes over for text edits. */
  .element.exact span,
  .element.exact .asset {
    visibility: hidden;
  }
  .asset {
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
</style>
