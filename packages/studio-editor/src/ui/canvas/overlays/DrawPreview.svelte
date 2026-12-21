<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  Drawing previews in the unscaled chrome layer while a tool drags out its shape: the box, ellipse,
  line, triangle, polygon and star, spiral, 3D box, dip pen and Bezier bands, and the pen and pencil
  drafts with their nodes.
-->
<script lang="ts">
  import {
    box3dPathCommands,
    smoothFreehandPoints,
    spiralPathCommands,
  } from '../../../core/geometry/canvas-geometry.js';
  import { shapeVertices } from '../../../core/geometry/shape-geometry.js';
  import type { Point } from '../../../model/model.js';
  import type { EditorStore } from '../../store.svelte.js';
  import type { CanvasInteractions } from '../interaction.svelte.js';
  interface Props {
    editor: EditorStore;
    interactions: CanvasInteractions;
  }
  let { editor, interactions }: Props = $props();
  const draw = $derived(interactions.draw);
  const pen = $derived(interactions.pen);
  const pencil = $derived(interactions.pencil);
  function drawPreviewStyle(band: { at: Point; current: Point }, tool: string | undefined): string {
    const dx = band.current.x - band.at.x;
    const dy = band.current.y - band.at.y;
    if (tool === 'ellipse') {
      const radiusX = Math.max(1, Math.abs(dx));
      const radiusY = Math.max(1, Math.abs(dy));
      return `left:${band.at.x - radiusX}px;top:${band.at.y - radiusY}px;width:${radiusX * 2}px;height:${radiusY * 2}px`;
    }
    if (tool === 'polygon' || tool === 'star' || tool === 'spiral' || tool === 'dipPen') {
      const radius = Math.max(1, Math.hypot(dx, dy));
      return `left:${band.at.x - radius}px;top:${band.at.y - radius}px;width:${radius * 2}px;height:${radius * 2}px`;
    }
    if (tool === 'line')
      return `left:${band.at.x}px;top:${band.at.y}px;width:${Math.max(1, Math.hypot(dx, dy))}px;transform:rotate(${(Math.atan2(dy, dx) * 180) / Math.PI}deg);transform-origin:0 50%`;
    return `left:${Math.min(band.at.x, band.current.x)}px;top:${Math.min(band.at.y, band.current.y)}px;width:${Math.max(1, Math.abs(dx))}px;height:${Math.max(1, Math.abs(dy))}px`;
  }
  function drawPreviewPath(band: { at: Point; current: Point }): string {
    const minX = Math.min(band.at.x, band.current.x);
    const minY = Math.min(band.at.y, band.current.y);
    const width = Math.max(0.5, Math.abs(band.current.x - band.at.x));
    const height = Math.max(0.5, Math.abs(band.current.y - band.at.y));
    const start = { x: ((band.at.x - minX) / width) * 100, y: ((band.at.y - minY) / height) * 100 };
    const end = { x: ((band.current.x - minX) / width) * 100, y: ((band.current.y - minY) / height) * 100 };
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const clamp = (value: number) => Math.max(0, Math.min(100, value));
    const c1 = { x: clamp(start.x + dx * 0.33 - dy * 0.2), y: clamp(start.y + dy * 0.33 + dx * 0.2) };
    const c2 = { x: clamp(start.x + dx * 0.67 - dy * 0.2), y: clamp(start.y + dy * 0.67 + dx * 0.2) };
    return `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`;
  }
  function drawSpiralPreviewPath(): string {
    return spiralPathCommands(
      editor.toolDefaults.turns,
      editor.toolDefaults.divergence,
      editor.toolDefaults.spiralInnerRadius,
      editor.toolDefaults.spiralReverse,
    )
      .map((command) => {
        const [x, y] = command.values as [number, number];
        return `${command.kind === 'M' ? 'M' : 'L'} ${x * 100} ${y * 100}`;
      })
      .join(' ');
  }
  function drawBox3dPreviewPath(): string {
    return box3dPathCommands(
      editor.toolDefaults.boxVanishingX,
      editor.toolDefaults.boxVanishingY,
      editor.toolDefaults.boxDepth,
      editor.toolDefaults.boxPerspective,
      editor.toolDefaults.boxSecondVanishingX,
      editor.toolDefaults.boxSecondVanishingY,
    )
      .map((command) =>
        command.kind === 'Z'
          ? 'Z'
          : `${command.kind} ${(command.values as [number, number])[0] * 100} ${(command.values as [number, number])[1] * 100}`,
      )
      .join(' ');
  }
  function drawShapePreviewPoints(tool: 'polygon' | 'star'): string {
    return shapeVertices({
      type: tool,
      sides: editor.toolDefaults.sides,
      innerRadius: editor.toolDefaults.innerRadius,
      rounded: editor.toolDefaults.rounded,
      randomAmount: editor.toolDefaults.randomAmount,
      randomSeed: editor.toolDefaults.randomSeed,
    })
      .map(([x, y]) => `${x * 100},${y * 100}`)
      .join(' ');
  }
  function pencilPreviewPoints(draft: { points: { x: number; y: number }[] }): string {
    return smoothFreehandPoints(draft.points, editor.toolDefaults.pencilSmoothing)
      .map((point) => `${point.x},${point.y}`)
      .join(' ');
  }
</script>

{#if draw}
  {#if editor.tool === 'path'}
    <svg
      class="draw-preview path"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={drawPreviewStyle(draw, editor.tool)}
      aria-hidden="true"
    >
      <path d={drawPreviewPath(draw)} />
    </svg>
  {:else if editor.tool === 'spiral'}
    <svg
      class="draw-preview path"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={drawPreviewStyle(draw, editor.tool)}
      aria-hidden="true"
    >
      <path d={drawSpiralPreviewPath()} />
    </svg>
  {:else if editor.tool === 'dipPen'}
    <span class="draw-preview dip-pen" style={drawPreviewStyle(draw, editor.tool)}></span>
  {:else if editor.tool === 'box3d'}
    <svg
      class="draw-preview path"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={drawPreviewStyle(draw, editor.tool)}
      aria-hidden="true"
    >
      <path d={drawBox3dPreviewPath()} />
    </svg>
  {:else if editor.tool === 'polygon' || editor.tool === 'star'}
    <svg
      class="draw-preview shape-draft"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={drawPreviewStyle(draw, editor.tool)}
      aria-hidden="true"
    >
      <polygon points={drawShapePreviewPoints(editor.tool === 'polygon' ? editor.toolDefaults.shapeMode : 'star')} />
    </svg>
  {:else}
    <span
      class="draw-preview"
      class:line={editor.tool === 'line'}
      class:ellipse={editor.tool === 'ellipse'}
      class:radial={editor.tool === 'triangle'}
      style={drawPreviewStyle(draw, editor.tool)}
    ></span>
  {/if}
{/if}
{#if pen}
  <svg
    class="draw-preview path pen"
    viewBox={`0 0 ${editor.view.viewport.width} ${editor.view.viewport.height}`}
    aria-label="Pen draft preview"
  >
    <polyline points={pen.points.map((point) => `${point.x},${point.y}`).join(' ')} />
    {#each pen.points as point, index}<circle
        class="pen-node"
        cx={point.x}
        cy={point.y}
        r={index === 0 ? 7 : 5}
        aria-label={`Pen node ${index + 1}`}
      />{/each}
    {#if pen.current}<circle cx={pen.current.x} cy={pen.current.y} r="5" />{/if}
  </svg>
{:else if pencil}
  <svg
    class="draw-preview path pen"
    viewBox={`0 0 ${editor.view.viewport.width} ${editor.view.viewport.height}`}
    aria-label="Pencil draft preview"
  >
    <polyline points={pencilPreviewPoints(pencil)} />
    {#if pencil.current}<circle cx={pencil.current.x} cy={pencil.current.y} r="5" />{/if}
  </svg>
{/if}

<style>
  .shape-draft {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  .shape-draft polygon {
    fill: color-mix(in srgb, var(--mble-primary) 12%, transparent);
    stroke: var(--mble-primary);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .draw-preview {
    box-sizing: border-box;
    border: 1px dashed var(--mble-primary);
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
  }
  .draw-preview.line {
    height: 3px;
    border: 0;
    background: var(--mble-primary);
  }
  .draw-preview.ellipse,
  .draw-preview.radial {
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
  }
  .draw-preview.ellipse {
    border-radius: 50%;
  }
  .draw-preview.radial {
    border-radius: 50%;
  }
  .draw-preview.dip-pen {
    background: color-mix(in srgb, var(--mble-primary) 28%, transparent);
  }
  .draw-preview.path {
    position: absolute;
    overflow: visible;
    border: 0;
    background: transparent;
  }
  .draw-preview.path path {
    fill: none;
    stroke: var(--mble-primary);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
    stroke-dasharray: 5 3;
  }
  .draw-preview.path.pen {
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .draw-preview.path.pen polyline {
    fill: none;
    stroke: var(--mble-primary);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .draw-preview.path.pen circle {
    fill: var(--mble-primary);
  }
  /* The span previews sit directly in the canvas chrome and take the chrome's rule for its spans (`.chrome > span` in Canvas.svelte), at the same specificity. */
  span.draw-preview {
    position: absolute;
    max-width: 40%;
    padding: 2px 5px;
    border-radius: var(--mble-radius-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
