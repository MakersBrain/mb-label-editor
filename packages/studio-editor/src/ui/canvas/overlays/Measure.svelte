<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  Measurements on the page when the view shows them: the gap from the selection's outer bounds to
  each trim edge, with its value kept at screen size. Hidden in the thermal preview.
-->
<script lang="ts">
  import { CANVAS_PX_PER_MM } from '../../../core/geometry/canvas-geometry.js';
  import { elementRootBounds } from '../../../core/geometry/zones.js';
  import type { LabelDocument } from '../../../model/model.js';
  import type { EditorStore } from '../../store.svelte.js';
  interface Props {
    editor: EditorStore;
    /** The document as drawn: the drag preview while elements move, the editor's document otherwise. */
    displayDocument: LabelDocument;
    previewMode?: 'svg' | 'thermal';
  }
  let { editor, displayDocument, previewMode = 'svg' }: Props = $props();
  const pxPerMm = CANVAS_PX_PER_MM;
  /** Gaps from the selection's outer bounds to each trim edge; bleed is outside the trim and never counted. */
  const measured = $derived.by(() => {
    if (!editor.view.showMeasure || !editor.selection.size || previewMode === 'thermal') return undefined;
    // Rotated elements count by the box around their visible corners, as the rotation is drawn about the centre.
    const boxes = displayDocument.elements
      .filter((item) => editor.selection.has(item.id))
      .map((item) => {
        const box = elementRootBounds(displayDocument, item);
        const turn = ((item.transform.rotation ?? 0) * Math.PI) / 180;
        if (!turn) return box;
        const cos = Math.abs(Math.cos(turn));
        const sin = Math.abs(Math.sin(turn));
        const width = box.width * cos + box.height * sin;
        const height = box.width * sin + box.height * cos;
        return {
          x: box.x + box.width / 2 - width / 2,
          y: box.y + box.height / 2 - height / 2,
          width,
          height,
        };
      });
    if (!boxes.length) return undefined;
    const left0 = Math.min(...boxes.map((box) => box.x));
    const top0 = Math.min(...boxes.map((box) => box.y));
    const bounds = {
      x: left0,
      y: top0,
      width: Math.max(...boxes.map((box) => box.x + box.width)) - left0,
      height: Math.max(...boxes.map((box) => box.y + box.height)) - top0,
    };
    const { width, height } = displayDocument.media;
    const midX = bounds.x + bounds.width / 2;
    const midY = bounds.y + bounds.height / 2;
    const mm = (value: number) => `${(Math.round(value * 10) / 10).toFixed(1)} mm`;
    const left = bounds.x;
    const right = width - bounds.x - bounds.width;
    const top = bounds.y;
    const bottom = height - bounds.y - bounds.height;
    return [
      { side: 'left', x: 0, y: midY, width: Math.max(0, left), height: 0, label: mm(left) },
      { side: 'right', x: bounds.x + bounds.width, y: midY, width: Math.max(0, right), height: 0, label: mm(right) },
      { side: 'top', x: midX, y: 0, width: 0, height: Math.max(0, top), label: mm(top) },
      {
        side: 'bottom',
        x: midX,
        y: bounds.y + bounds.height,
        width: 0,
        height: Math.max(0, bottom),
        label: mm(bottom),
      },
    ];
  });
</script>

{#if measured}
  <div class="measure" aria-label="Measurements" role="group">
    {#each measured as line (line.side)}<div
        class="measure-line {line.side}"
        style={`left:${line.x * pxPerMm}px;top:${line.y * pxPerMm}px;width:${line.width * pxPerMm}px;height:${line.height * pxPerMm}px`}
      >
        <span class="measure-value" style={`transform:scale(${1 / editor.view.zoom})`}>{line.label}</span>
      </div>{/each}
  </div>
{/if}

<style>
  .measure {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .measure-line {
    position: absolute;
    box-sizing: border-box;
    border-color: var(--mble-primary);
    border-style: dashed;
    border-width: 0;
  }
  .measure-line.left,
  .measure-line.right {
    border-top-width: 1px;
  }
  .measure-line.top,
  .measure-line.bottom {
    border-left-width: 1px;
  }
  .measure-value {
    position: absolute;
    left: 50%;
    top: 50%;
    padding: 0 0.25rem;
    border-radius: var(--mble-radius-sm);
    background: var(--mble-primary);
    color: var(--mble-primary-text);
    font-size: var(--mble-text-micro);
    line-height: 1.4;
    white-space: nowrap;
    translate: -50% -50%;
    transform-origin: center;
  }
</style>
