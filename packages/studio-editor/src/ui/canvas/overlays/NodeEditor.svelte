<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The node editor over a selected path, in the unscaled chrome layer: with the Nodes tool its anchors,
  control points and handle lines, node selection with Shift and a marquee, Alt-click deletion,
  dragging and node insertion with a double-click on a segment; with the 3D Box tool the vanishing
  points of a generated box and their guides.
-->
<script lang="ts">
  import { CANVAS_PX_PER_MM } from '../../../core/geometry/canvas-geometry.js';
  import { rebasePathCommands } from '../../../core/geometry/path-operations.js';
  import { elementRootBounds } from '../../../core/geometry/zones.js';
  import { deletePathNode, patchElement, updateGeneratedPath } from '../../../core/commands.js';
  import { labelToScreen } from '../../../core/view.js';
  import type { LabelElement, Point } from '../../../model/model.js';
  import type { EditorStore } from '../../store.svelte.js';
  import { insertPathNodeAt, pathHandles, pathNodes, pathPoint, type PathHandle, type PathNode } from './path-nodes.js';
  interface Props {
    editor: EditorStore;
    /** Height in mm the page is shown at: the prepared length once a continuous label's preview is ready. */
    displayHeight: number;
    /** The page element the path is drawn on, whose box converts pointer positions to the path's unit box. */
    media?: HTMLElement;
  }
  let { editor, displayHeight, media }: Props = $props();
  const pxPerMm = CANVAS_PX_PER_MM;
  type PathElement = Extract<LabelElement, { type: 'path' }>;
  const activePath = $derived(
    (editor.tool === 'nodes' || editor.tool === 'box3d') &&
      editor.selectedElements.length === 1 &&
      editor.selectedElements[0].type === 'path' &&
      (editor.tool === 'nodes' || editor.selectedElements[0].generator?.kind === 'box3d')
      ? editor.selectedElements[0]
      : undefined,
  );
  /**
   * The selected nodes are the editor's node selection, the one the keyboard clears, deletes and nudges,
   * so Escape and Delete act on what the canvas highlights.
   */
  const selectedNodeKeys: ReadonlySet<string> = $derived(
    activePath && editor.nodeSelection.pathId === activePath.id ? editor.nodeSelection.keys : new Set<string>(),
  );
  let selectedNodePathId = $state<string | undefined>();
  $effect(() => {
    const pathId = activePath?.id;
    if (pathId === selectedNodePathId) return;
    selectedNodePathId = pathId;
    editor.clearNodeSelection();
  });
  const pathEditorStyle = (element: PathElement) => {
    const bounds = elementRootBounds(editor.document, element);
    const origin = labelToScreen({ x: bounds.x, y: bounds.y }, editor.view, {
      width: editor.document.media.width,
      height: displayHeight,
    });
    return `left:${origin.x}px;top:${origin.y}px;width:${element.transform.width * pxPerMm * editor.view.zoom}px;height:${element.transform.height * pxPerMm * editor.view.zoom}px;transform:rotate(${element.transform.rotation}deg)`;
  };
  const nodeRadius = (element: PathElement, pixels: number) =>
    Math.min(
      0.025,
      pixels / Math.max(1, Math.max(element.transform.width, element.transform.height) * pxPerMm * editor.view.zoom),
    );
  let pathDrag: { elementId: string; commandIndex: number; valueOffset: number; pointerId: number } | undefined;
  let handleDrag: { elementId: string; commandIndex: number; valueOffset: number; pointerId: number } | undefined;
  let nodeMarquee = $state<{ start: Point; current: Point; pointerId: number; additive: boolean } | undefined>();
  let pathEditorElement = $state.raw<HTMLElement | undefined>();
  let boxHandleDrag: { elementId: string; which: 'primary' | 'secondary'; pointerId: number } | undefined;
  function beginBoxHandle(event: PointerEvent, which: 'primary' | 'secondary') {
    if (!activePath?.generator || activePath.generator.kind !== 'box3d') return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    boxHandleDrag = { elementId: activePath.id, which, pointerId: event.pointerId };
  }
  function moveBoxHandle(event: PointerEvent) {
    if (!boxHandleDrag || boxHandleDrag.pointerId !== event.pointerId) return;
    const element = editor.document.elements.find((item) => item.id === boxHandleDrag!.elementId);
    if (!element || element.type !== 'path' || element.generator?.kind !== 'box3d') return;
    const point = pathPoint(editor, media, event, element);
    const generator = {
      ...element.generator,
      ...(boxHandleDrag.which === 'primary'
        ? { vanishingX: Math.max(-1, Math.min(2, point.x)), vanishingY: Math.max(-1, Math.min(2, point.y)) }
        : {
            secondVanishingX: Math.max(-1, Math.min(2, point.x)),
            secondVanishingY: Math.max(-1, Math.min(2, point.y)),
          }),
    };
    editor.execute(updateGeneratedPath(element.id, generator));
  }
  function finishBoxHandle(event: PointerEvent) {
    if (boxHandleDrag?.pointerId === event.pointerId) boxHandleDrag = undefined;
  }
  function beginPathNode(event: PointerEvent, node: PathNode) {
    if (!activePath || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) {
      editor.setNodeSelection(
        activePath.id,
        selectedNodeKeys.has(node.key)
          ? [...selectedNodeKeys].filter((key) => key !== node.key)
          : [...selectedNodeKeys, node.key],
      );
      return;
    }
    editor.setNodeSelection(activePath.id, [node.key]);
    if (event.altKey && !node.control) {
      editor.execute(deletePathNode(activePath.id, node.commandIndex));
      return;
    }
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    pathDrag = {
      elementId: activePath.id,
      commandIndex: node.commandIndex,
      valueOffset: node.valueOffset,
      pointerId: event.pointerId,
    };
  }
  function movePathNode(event: PointerEvent) {
    if (!pathDrag || event.pointerId !== pathDrag.pointerId) return;
    event.stopPropagation();
    const element = editor.document.elements.find((item) => item.id === pathDrag!.elementId);
    if (!element || element.type !== 'path') return;
    const point = pathPoint(editor, media, event, element);
    const commands = structuredClone(element.commands);
    const command = commands[pathDrag.commandIndex];
    if (!command || command.kind === 'Z') return;
    command.values[pathDrag.valueOffset] = point.x;
    command.values[pathDrag.valueOffset + 1] = point.y;
    const rebased = rebasePathCommands(commands, element.transform);
    editor.execute(patchElement(element.id, { commands: rebased.commands, transform: rebased.transform }));
  }
  function finishPathNode(event: PointerEvent) {
    event.stopPropagation();
    if (pathDrag?.pointerId === event.pointerId) pathDrag = undefined;
  }
  function beginPathHandle(event: PointerEvent, handle: PathHandle) {
    if (!activePath || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    handleDrag = {
      elementId: activePath.id,
      commandIndex: handle.commandIndex,
      valueOffset: handle.valueOffset,
      pointerId: event.pointerId,
    };
  }
  function movePathHandle(event: PointerEvent) {
    if (!handleDrag || handleDrag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const element = editor.document.elements.find((item) => item.id === handleDrag!.elementId);
    if (!element || element.type !== 'path') return;
    const point = pathPoint(editor, media, event, element);
    const commands = structuredClone(element.commands);
    const command = commands[handleDrag.commandIndex];
    if (!command || command.kind === 'L' || command.kind === 'M' || command.kind === 'Z') return;
    command.values[handleDrag.valueOffset] = point.x;
    command.values[handleDrag.valueOffset + 1] = point.y;
    const rebased = rebasePathCommands(commands, element.transform);
    editor.execute(patchElement(element.id, { commands: rebased.commands, transform: rebased.transform }));
  }
  function finishPathHandle(event: PointerEvent) {
    if (handleDrag?.pointerId === event.pointerId) handleDrag = undefined;
  }
  function beginNodeMarquee(event: PointerEvent) {
    if (editor.tool !== 'nodes' || !activePath || event.button !== 0 || (event.target as Element).closest('circle'))
      return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    nodeMarquee = {
      start: { x: event.clientX, y: event.clientY },
      current: { x: event.clientX, y: event.clientY },
      pointerId: event.pointerId,
      additive: event.shiftKey,
    };
  }
  function moveNodeMarquee(event: PointerEvent) {
    if (!nodeMarquee || event.pointerId !== nodeMarquee.pointerId) return;
    nodeMarquee.current = { x: event.clientX, y: event.clientY };
  }
  function finishNodeMarquee(event: PointerEvent) {
    if (!nodeMarquee || event.pointerId !== nodeMarquee.pointerId || !activePath) return;
    const rect = (event.currentTarget as Element).getBoundingClientRect();
    const left = Math.min(nodeMarquee.start.x, nodeMarquee.current.x),
      right = Math.max(nodeMarquee.start.x, nodeMarquee.current.x);
    const top = Math.min(nodeMarquee.start.y, nodeMarquee.current.y),
      bottom = Math.max(nodeMarquee.start.y, nodeMarquee.current.y);
    const keys = pathNodes(activePath)
      .filter((node) => {
        const x = rect.left + node.x * rect.width,
          y = rect.top + node.y * rect.height;
        return x >= left && x <= right && y >= top && y <= bottom;
      })
      .map((node) => node.key);
    editor.setNodeSelection(activePath.id, nodeMarquee.additive ? [...selectedNodeKeys, ...keys] : keys);
    nodeMarquee = undefined;
  }
  /**
   * The node editor covers the path's outline, so a double-click on a segment reaches it rather than the
   * outline in the element layer: insert the node from here.
   */
  function insertNode(event: MouseEvent) {
    if (!activePath || (event.target as Element).closest('circle')) return;
    insertPathNodeAt(editor, media, event, activePath);
  }
</script>

{#if activePath}<div
    bind:this={pathEditorElement}
    class="path-editor"
    class:node-active={editor.tool === 'nodes'}
    style={pathEditorStyle(activePath)}
    role="group"
    aria-label="Path nodes"
    onpointerdown={beginNodeMarquee}
    onpointermove={moveNodeMarquee}
    onpointerup={finishNodeMarquee}
    onpointercancel={() => (nodeMarquee = undefined)}
    ondblclick={insertNode}
  >
    <svg viewBox="0 0 1 1" preserveAspectRatio="none">
      {#if editor.tool === 'nodes'}{#if editor.toolDefaults.showNodeHandles}{#each pathHandles(activePath) as handle (handle.key)}<line
              class="path-handle"
              x1={handle.x1}
              y1={handle.y1}
              x2={handle.x2}
              y2={handle.y2}
            /><circle
              class="path-handle-point control-handle"
              cx={handle.x2}
              cy={handle.y2}
              r={nodeRadius(activePath, 5)}
              role="button"
              tabindex="0"
              aria-label={`Control handle ${handle.key}`}
              onpointerdown={(event) => beginPathHandle(event, handle)}
              onpointermove={movePathHandle}
              onpointerup={finishPathHandle}
              onpointercancel={finishPathHandle}
            />{/each}{/if}
        {#each pathNodes(activePath) as node (node.key)}<!-- svelte-ignore a11y_click_events_have_key_events --><circle
            class:control={node.control}
            class:anchor={!node.control}
            class:selected={selectedNodeKeys.has(node.key)}
            cx={node.x}
            cy={node.y}
            r={nodeRadius(activePath, node.control ? 5 : 7)}
            role="button"
            tabindex="0"
            aria-label={`${node.control ? 'Control' : 'Anchor'} point ${node.key}`}
            onpointerdown={(event) => beginPathNode(event, node)}
            onpointermove={movePathNode}
            onpointerup={finishPathNode}
            onpointercancel={finishPathNode}
            onclick={(event) => event.stopPropagation()}
          />{/each}{/if}
      {#if editor.tool === 'box3d' && activePath.generator?.kind === 'box3d'}
        <line
          class="box-guide"
          x1="0.2"
          y1="0.25"
          x2={activePath.generator.vanishingX}
          y2={activePath.generator.vanishingY}
        />
        <line
          class="box-guide"
          x1="0.8"
          y1="0.25"
          x2={activePath.generator.vanishingX}
          y2={activePath.generator.vanishingY}
        />
        {#if activePath.generator.perspective === 'two-point'}<line
            class="box-guide secondary"
            x1="0.2"
            y1="0.25"
            x2={activePath.generator.secondVanishingX}
            y2={activePath.generator.secondVanishingY}
          /><line
            class="box-guide secondary"
            x1="0.2"
            y1="0.75"
            x2={activePath.generator.secondVanishingX}
            y2={activePath.generator.secondVanishingY}
          />{/if}
      {/if}
      {#if activePath.generator?.kind === 'box3d'}
        <circle
          class="box-handle"
          cx={activePath.generator.vanishingX}
          cy={activePath.generator.vanishingY}
          r="0.035"
          role="button"
          tabindex="0"
          aria-label="Primary vanishing point"
          onpointerdown={(event) => beginBoxHandle(event, 'primary')}
          onpointermove={moveBoxHandle}
          onpointerup={finishBoxHandle}
          onpointercancel={finishBoxHandle}
        />
        {#if activePath.generator.perspective === 'two-point'}<circle
            class="box-handle secondary"
            cx={activePath.generator.secondVanishingX}
            cy={activePath.generator.secondVanishingY}
            r="0.035"
            role="button"
            tabindex="0"
            aria-label="Secondary vanishing point"
            onpointerdown={(event) => beginBoxHandle(event, 'secondary')}
            onpointermove={moveBoxHandle}
            onpointerup={finishBoxHandle}
            onpointercancel={finishBoxHandle}
          />{/if}
      {/if}
    </svg>
    {#if nodeMarquee}<span
        class="node-marquee"
        style={`left:${Math.min(nodeMarquee.start.x, nodeMarquee.current.x) - (pathEditorElement?.getBoundingClientRect().left ?? 0)}px;top:${Math.min(nodeMarquee.start.y, nodeMarquee.current.y) - (pathEditorElement?.getBoundingClientRect().top ?? 0)}px;width:${Math.abs(nodeMarquee.current.x - nodeMarquee.start.x)}px;height:${Math.abs(nodeMarquee.current.y - nodeMarquee.start.y)}px`}
      ></span>{/if}
  </div>{/if}

<style>
  .path-editor {
    position: absolute;
    transform-origin: center;
    pointer-events: none;
    z-index: calc(var(--mble-z-canvas-chrome) + 2);
  }
  .path-editor.node-active {
    pointer-events: auto;
  }
  .node-marquee {
    position: absolute;
    border: 1px dashed var(--mble-primary);
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
    pointer-events: none;
  }
  .path-editor svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .path-handle {
    stroke: var(--mble-accent);
    stroke-width: 0.006;
    stroke-dasharray: 0.015 0.01;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .path-handle-point {
    fill: var(--mble-accent);
    stroke: var(--mble-paper);
    stroke-width: 0.01;
    cursor: grab;
    pointer-events: auto;
  }
  .box-guide {
    stroke: var(--mble-warning);
    stroke-width: 0.004;
    stroke-dasharray: 0.02 0.015;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
    opacity: 0.75;
  }
  .box-guide.secondary {
    stroke: var(--mble-accent);
  }
  .path-editor circle {
    fill: var(--mble-paper);
    stroke: var(--mble-primary);
    stroke-width: 0.008;
    vector-effect: non-scaling-stroke;
    pointer-events: auto;
    cursor: grab;
  }
  .path-editor circle.anchor {
    fill: var(--mble-primary);
    stroke: var(--mble-paper);
    stroke-width: 0.012;
  }
  .path-editor circle.control {
    fill: color-mix(in srgb, var(--mble-primary) 25%, var(--mble-paper));
  }
  .path-editor circle.selected {
    fill: var(--mble-primary);
    stroke: var(--mble-paper);
    stroke-width: 0.008;
  }
  .path-editor circle.box-handle {
    fill: var(--mble-warning);
    stroke: var(--mble-paper);
    stroke-width: 0.01;
    cursor: grab;
  }
  .path-editor circle.box-handle.secondary {
    fill: var(--mble-accent);
  }
  .path-editor circle:active {
    cursor: grabbing;
  }
</style>
