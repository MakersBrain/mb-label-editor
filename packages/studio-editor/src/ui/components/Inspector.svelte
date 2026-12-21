<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import Panel from './Panel.svelte';
  import TransformSection from '../inspector/TransformSection.svelte';
  import TextSection from '../inspector/TextSection.svelte';
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement } from '../../core/commands.js';
  import { DEFAULT_QR_QUIET_ZONE, type LabelElement } from '../../model/model.js';
  import type { ExternalResourceProvider } from '../../sources/external-resources/types.js';
  import type { LocalFontData } from '../../sources/fonts/fonts.js';
  import { parseSvgPathData } from '../../formats/imports.js';
  import { machineReadableWarnings } from '../../core/codes/machine-readable.js';
  import { sdkColour } from '../../core/colour.js';
  import { defaultInk, millimetres, number } from '../inspector/fields.js';
  /** `title` is the panel heading; pass undefined when the host already names the panel. */
  let {
    editor,
    title = 'Inspector',
    resourceProvider,
  }: { editor: EditorStore; title?: string; resourceProvider?: ExternalResourceProvider } = $props();
  const patch = (id: string, value: Record<string, unknown>) => editor.execute(patchElement(id, value));
  function updateGradientStop(
    element: Extract<
      LabelElement,
      { type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'path' }
    >,
    index: number,
    color: string,
  ) {
    if (!element.fillGradient) return;
    patch(element.id, {
      fillGradient: {
        ...element.fillGradient,
        stops: element.fillGradient.stops.map((stop, stopIndex) => (stopIndex === index ? { ...stop, color } : stop)),
      },
    });
  }
  // The text section binds the font state, which lives here so that it outlives the section when
  // the selection changes to another kind of element and back.
  /** Installed fonts by family once the person has granted access; undefined until then. */
  let localFonts = $state.raw<Map<string, LocalFontData[]> | undefined>(undefined);
  let fontStatus = $state('');
  /** True when the chosen family could not be embedded and the print will differ from the canvas. */
  let fontWarning = $state(false);
  let fontBusy = $state(false);
  let pathStatus = $state('');
  const pathData = (element: Extract<LabelElement, { type: 'path' }>) =>
    element.commands.map((command) => `${command.kind}${command.values.join(' ')}`).join(' ');
  function editPath(element: Extract<LabelElement, { type: 'path' }>, value: string) {
    try {
      patch(element.id, { commands: parseSvgPathData(value) });
      pathStatus = 'Path updated.';
    } catch (error) {
      pathStatus = error instanceof Error ? error.message : String(error);
    }
  }
</script>

<Panel {title} id="inspector">
  {#if editor.selectedElements.length === 1}{#each editor.selectedElements as element}
      <TransformSection {editor} {element} />
      {#if element.type === 'text'}
        <TextSection
          {editor}
          {element}
          {resourceProvider}
          bind:localFonts
          bind:fontStatus
          bind:fontWarning
          bind:fontBusy
        />
      {:else if element.type === 'image'}
        <label
          >Resource<select
            value={element.resourceId}
            onchange={(e) => patch(element.id, { resourceId: e.currentTarget.value })}
            >{#each editor.document.resources as resource (resource.id)}<option value={resource.id}
                >{resource.name}</option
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
                  value={element.crop?.[key as keyof typeof element.crop] ??
                    (key === 'width' || key === 'height' ? 1 : 0)}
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
      {:else if element.type === 'barcode'}<label
          >Data<input
            value={element.value}
            onchange={(e) => patch(element.id, { value: e.currentTarget.value })}
          /></label
        ><label
          >Symbology<select
            value={element.symbology}
            onchange={(e) => patch(element.id, { symbology: e.currentTarget.value })}
            ><option value="code128">Code 128</option><option value="ean13">EAN-13</option><option value="upca"
              >UPC-A</option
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
      {:else if element.type === 'line' || element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'triangle' || element.type === 'polygon' || element.type === 'star' || element.type === 'path'}<div
          class="grid"
        >
          <label
            >Opacity<input
              type="number"
              min="0"
              max="1"
              step=".05"
              value={element.opacity ?? 1}
              onchange={(e) => patch(element.id, { opacity: Math.max(0, Math.min(1, number(e.currentTarget.value))) })}
            /></label
          >
          <label
            >Stroke color<input
              type="color"
              value={element.strokeColor ?? 'black'}
              onchange={(e) => patch(element.id, { strokeColor: e.currentTarget.value })}
            /></label
          >
          <label
            >Stroke (mm)<input
              type="number"
              min="0"
              step=".01"
              value={millimetres(element.strokeWidth)}
              onchange={(e) => patch(element.id, { strokeWidth: millimetres(number(e.currentTarget.value)) })}
            /></label
          ><label
            >Stroke style<select
              value={element.strokeDash ?? 'solid'}
              onchange={(e) => patch(element.id, { strokeDash: e.currentTarget.value })}
              ><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted"
                >Dotted</option
              ></select
            ></label
          ><label
            >Line cap<select
              value={element.strokeCap ?? 'butt'}
              onchange={(e) => patch(element.id, { strokeCap: e.currentTarget.value })}
              ><option value="butt">Butt</option><option value="round">Round</option><option value="square"
                >Square</option
              ></select
            ></label
          ><label
            >Line join<select
              value={element.strokeJoin ?? 'miter'}
              onchange={(e) => patch(element.id, { strokeJoin: e.currentTarget.value })}
              ><option value="miter">Miter</option><option value="round">Round</option><option value="bevel"
                >Bevel</option
              ></select
            ></label
          >{#if element.type !== 'line'}{#if element.type === 'polygon' || element.type === 'star'}<label
                >Sides<input
                  type="number"
                  min="3"
                  max="24"
                  step="1"
                  value={element.sides ?? (element.type === 'star' ? 5 : 6)}
                  onchange={(e) =>
                    patch(element.id, { sides: Math.max(3, Math.min(24, Math.round(number(e.currentTarget.value)))) })}
                /></label
              >{/if}{#if element.type === 'star'}<label
                >Inner radius<input
                  type="number"
                  min="0.1"
                  max="0.9"
                  step=".05"
                  value={element.innerRadius ?? 0.45}
                  onchange={(e) =>
                    patch(element.id, { innerRadius: Math.max(0.1, Math.min(0.9, number(e.currentTarget.value))) })}
                /></label
              >{/if}<label
              >Fill color<input
                type="color"
                value={element.fillColor ?? 'black'}
                onchange={(e) => patch(element.id, { fillColor: e.currentTarget.value })}
              /></label
            ><label class="check"
              ><input
                type="checkbox"
                checked={element.filled}
                onchange={(e) => patch(element.id, { filled: e.currentTarget.checked })}
              /> Filled</label
            ><label class="check"
              ><input
                type="checkbox"
                checked={!!element.fillGradient}
                onchange={(e) =>
                  patch(element.id, {
                    fillGradient: e.currentTarget.checked
                      ? {
                          type: 'linear',
                          angle: 0,
                          stops: [
                            { offset: 0, color: element.fillColor ?? 'black' },
                            { offset: 1, color: 'white' },
                          ],
                        }
                      : undefined,
                    fillPattern: undefined,
                  })}
              /> Gradient</label
            >{#if element.fillGradient}<label
                >Gradient type<select
                  value={element.fillGradient.type}
                  onchange={(e) =>
                    patch(element.id, { fillGradient: { ...element.fillGradient, type: e.currentTarget.value } })}
                  ><option value="linear">Linear</option><option value="radial">Radial</option></select
                ></label
              ><label
                >Gradient angle<input
                  type="number"
                  step="1"
                  value={element.fillGradient.angle}
                  onchange={(e) =>
                    patch(element.id, {
                      fillGradient: { ...element.fillGradient, angle: number(e.currentTarget.value) },
                    })}
                /></label
              >
              <div class="gradient-stops">
                {#each element.fillGradient.stops as stop, index}<label
                    >Stop {index + 1}<input
                      type="color"
                      value={stop.color}
                      onchange={(e) => updateGradientStop(element, index, e.currentTarget.value)}
                    /></label
                  >{/each}
              </div>{/if}<label class="check"
              ><input
                type="checkbox"
                checked={!!element.fillPattern}
                onchange={(e) =>
                  patch(element.id, {
                    fillPattern: e.currentTarget.checked
                      ? { type: 'dots', foreground: element.fillColor ?? 'black', background: 'white', scale: 2 }
                      : undefined,
                    fillGradient: undefined,
                  })}
              /> Pattern</label
            >{#if element.fillPattern}<label
                >Pattern type<select
                  value={element.fillPattern.type}
                  onchange={(e) =>
                    patch(element.id, { fillPattern: { ...element.fillPattern!, type: e.currentTarget.value } })}
                  ><option value="dots">Dots</option><option value="diagonal">Diagonal</option><option value="grid"
                    >Grid</option
                  ></select
                ></label
              ><label
                >Pattern scale (mm)<input
                  type="number"
                  min=".5"
                  max="20"
                  step=".5"
                  value={element.fillPattern.scale}
                  onchange={(e) =>
                    patch(element.id, {
                      fillPattern: {
                        ...element.fillPattern!,
                        scale: Math.max(0.5, Math.min(20, number(e.currentTarget.value))),
                      },
                    })}
                /></label
              >
              <div class="gradient-stops">
                <label
                  >Pattern foreground<input
                    type="color"
                    value={element.fillPattern.foreground}
                    onchange={(e) =>
                      patch(element.id, {
                        fillPattern: { ...element.fillPattern!, foreground: e.currentTarget.value },
                      })}
                  /></label
                ><label
                  >Pattern background<input
                    type="color"
                    value={element.fillPattern.background}
                    onchange={(e) =>
                      patch(element.id, {
                        fillPattern: { ...element.fillPattern!, background: e.currentTarget.value },
                      })}
                  /></label
                >
              </div>{/if}
            >{#if element.type === 'rectangle'}<label
                >Corner radius (mm)<input
                  type="number"
                  min="0"
                  step=".1"
                  value={element.cornerRadius ?? 0}
                  onchange={(e) => patch(element.id, { cornerRadius: Math.max(0, number(e.currentTarget.value)) })}
                /></label
              >{/if}{#if element.type === 'path'}<label
                >Path data<textarea
                  aria-label="Path data"
                  value={pathData(element)}
                  onchange={(e) => editPath(element, e.currentTarget.value)}></textarea></label
              >
              <p class="mb-notice" aria-live="polite">
                Normalized SVG commands; coordinates stay inside the path bounds. {pathStatus}
              </p>{/if}{/if}
        </div>
      {:else if element.type === 'group'}<p>{element.childIds.length} child elements</p>{/if}
      <label
        >Assigned zone<select
          value={String(element.constraints?.find((item) => item.kind === 'zone')?.value ?? '')}
          onchange={(e) =>
            patch(element.id, {
              constraints: [
                ...(element.constraints ?? []).filter((item) => item.kind !== 'zone'),
                ...(e.currentTarget.value ? [{ kind: 'zone', value: e.currentTarget.value }] : []),
              ],
            })}
          ><option value="">None</option>{#each editor.document.media.zones ?? [] as zone}<option value={zone.id}
              >{zone.name}</option
            >{/each}</select
        ></label
      >
    {/each}{:else}<p>
      {editor.selectedElements.length
        ? `${editor.selectedElements.length} elements selected`
        : 'Select an element to inspect it.'}
    </p>{/if}
</Panel>

<style>
  /* The field layout below (.grid, label, .check and the field rules) is repeated at the same specificity in each section under ui/inspector/ that uses it: scoped rules do not reach a child component. */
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
  textarea,
  select {
    max-width: 100%;
    box-sizing: border-box;
  }
</style>
