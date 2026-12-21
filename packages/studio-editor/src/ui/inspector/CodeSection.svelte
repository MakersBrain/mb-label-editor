<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- The inspector's barcode and QR code fields, with the warnings about what scanners can read. -->
<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement } from '../../core/commands.js';
  import { DEFAULT_QR_QUIET_ZONE, type LabelElement } from '../../model/model.js';
  import { machineReadableWarnings } from '../../core/codes/machine-readable.js';
  import { sdkColour } from '../../core/colour.js';
  import { defaultInk, number } from './fields.js';
  let { editor, element }: { editor: EditorStore; element: Extract<LabelElement, { type: 'barcode' | 'qr' }> } =
    $props();
  const patch = (id: string, value: Record<string, unknown>) => editor.execute(patchElement(id, value));
</script>

{#if element.type === 'barcode'}<label
    >Data<input value={element.value} onchange={(e) => patch(element.id, { value: e.currentTarget.value })} /></label
  ><label
    >Symbology<select
      value={element.symbology}
      onchange={(e) => patch(element.id, { symbology: e.currentTarget.value })}
      ><option value="code128">Code 128</option><option value="ean13">EAN-13</option><option value="upca">UPC-A</option
      ><option value="code39">Code 39</option></select
    ></label
  ><label class="check"
    ><input
      type="checkbox"
      checked={element.showText}
      onchange={(e) => patch(element.id, { showText: e.currentTarget.checked })}
    /> Human-readable text</label
  ><label
    >Bar color<input
      type="color"
      value={sdkColour(element.color) ?? defaultInk}
      onchange={(e) => patch(element.id, { color: e.currentTarget.value })}
    /></label
  >
  {#each machineReadableWarnings(element) as warning}<p class="mb-notice warn" role="status">{warning}</p>{/each}
{:else if element.type === 'qr'}<label
    >Data<textarea value={element.value} onchange={(e) => patch(element.id, { value: e.currentTarget.value })}
    ></textarea></label
  ><label
    >Module color<input
      type="color"
      value={sdkColour(element.color) ?? defaultInk}
      onchange={(e) => patch(element.id, { color: e.currentTarget.value })}
    /></label
  ><label
    >Error correction<select
      value={element.errorCorrection}
      onchange={(e) => patch(element.id, { errorCorrection: e.currentTarget.value })}
      ><option>L</option><option>M</option><option>Q</option><option>H</option></select
    ></label
  ><label
    >QR size<select
      value={element.fitToBox ? (element.quietZone === 0 ? 'full' : 'fit') : 'standard'}
      onchange={(e) => {
        const mode = e.currentTarget.value;
        patch(element.id, {
          fitToBox: mode !== 'standard',
          quietZone: mode === 'full' ? 0 : mode === 'fit' ? 1 : DEFAULT_QR_QUIET_ZONE,
        });
      }}
    >
      <option value="standard">Standard</option>
      <option value="fit">Fit with margin</option>
      <option value="full">Full size (no margin)</option>
    </select></label
  ><label
    >Quiet zone (modules)<input
      type="number"
      min="0"
      max="16"
      step="1"
      value={element.quietZone ?? DEFAULT_QR_QUIET_ZONE}
      title="Blank modules around the code. The standard asks for 4; below 2 many scanners fail."
      oninput={(e) =>
        patch(element.id, {
          quietZone: Math.max(0, Math.min(16, Math.round(number(e.currentTarget.value)))),
        })}
    /></label
  >
  {#if (element.quietZone ?? DEFAULT_QR_QUIET_ZONE) < 2}<p class="mb-notice warn">
      Leave clear space around the box and test a printed label. The standard quiet zone is 4 modules.
    </p>{/if}
  {#each machineReadableWarnings(element).filter((warning) => !warning.includes('quiet zone')) as warning}<p
      class="mb-notice warn"
      role="status"
    >
      {warning}
    </p>{/each}
{/if}

<style>
  /* The inspector's field layout, repeated from Inspector.svelte at the same specificity: scoped rules do not reach a child component. */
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
  input,
  textarea,
  select {
    max-width: 100%;
    box-sizing: border-box;
  }
</style>
