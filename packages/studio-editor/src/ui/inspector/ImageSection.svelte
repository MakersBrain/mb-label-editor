<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- The inspector's image fields (resource, fit, crop, thermal rendering, inversion) and SVG resource. -->
<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement } from '../../core/commands.js';
  import type { LabelElement } from '../../model/model.js';
  import { number } from './fields.js';
  let { editor, element }: { editor: EditorStore; element: Extract<LabelElement, { type: 'image' | 'svg' }> } =
    $props();
  const patch = (id: string, value: Record<string, unknown>) => editor.execute(patchElement(id, value));
</script>

{#if element.type === 'image'}
  <label
    >Resource<select
      value={element.resourceId}
      onchange={(e) => patch(element.id, { resourceId: e.currentTarget.value })}
      >{#each editor.document.resources as resource (resource.id)}<option value={resource.id}>{resource.name}</option
        >{/each}</select
    ></label
  ><label
    >Fit / aspect<select value={element.fit} onchange={(e) => patch(element.id, { fit: e.currentTarget.value })}
      ><option>contain</option><option>cover</option><option>stretch</option></select
    ></label
  >
  <fieldset>
    <legend>Crop (source-relative)</legend>
    <div class="grid">
      {#each ['x', 'y', 'width', 'height'] as key (key)}<label
          >{key}<input
            type="number"
            step=".01"
            min={key === 'width' || key === 'height' ? 0.01 : 0}
            value={element.crop?.[key as keyof typeof element.crop] ?? (key === 'width' || key === 'height' ? 1 : 0)}
            onchange={(e) =>
              patch(element.id, {
                crop: {
                  x: element.crop?.x ?? 0,
                  y: element.crop?.y ?? 0,
                  width: element.crop?.width ?? 1,
                  height: element.crop?.height ?? 1,
                  [key]: number(e.currentTarget.value),
                },
              })}
          /></label
        >{/each}
    </div>
  </fieldset>
  <label
    >Thermal rendering<select
      value={element.dither?.algorithm ?? 'auto'}
      onchange={(e) =>
        patch(element.id, {
          dither: { algorithm: e.currentTarget.value, threshold: element.dither?.threshold ?? 128 },
        })}
      ><option value="auto">Auto · balanced graphics</option><option value="floyd-steinberg"
        >Photo · smooth tones</option
      ><option value="atkinson">Photo · lighter detail</option><option value="bayer">Logo · crisp pattern</option
      ><option value="threshold">Line art · solid black/white</option></select
    ></label
  >
  {#if (element.dither?.algorithm ?? 'auto') === 'threshold'}<label
      >Black/white threshold<input
        type="range"
        min="0"
        max="255"
        value={element.dither?.threshold ?? 128}
        oninput={(e) =>
          patch(element.id, { dither: { algorithm: 'threshold', threshold: number(e.currentTarget.value) } })}
      /><span>{element.dither?.threshold ?? 128}</span></label
    >{/if}
  <label class="check"
    ><input
      type="checkbox"
      checked={element.invert === true}
      onchange={(e) => patch(element.id, { invert: e.currentTarget.checked })}
    /> Invert picture colors</label
  >
  <p class="render-help">
    Applied non-destructively at the selected printer's {editor.document.media.dpi} dpi. The original image is preserved.
  </p>
{:else if element.type === 'svg'}<label
    >SVG resource<select
      value={element.resourceId}
      onchange={(e) => patch(element.id, { resourceId: e.currentTarget.value })}
      >{#each editor.document.resources.filter((r) => r.mimeType === 'image/svg+xml') as resource (resource.id)}<option
          value={resource.id}>{resource.name}</option
        >{/each}</select
    ></label
  >
{/if}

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
  .check {
    flex-direction: row;
    align-items: center;
    gap: 0.3rem;
  }
  .render-help {
    margin: -0.2rem 0 0.55rem;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
    line-height: 1.35;
  }
  input,
  select {
    max-width: 100%;
    box-sizing: border-box;
  }
</style>
