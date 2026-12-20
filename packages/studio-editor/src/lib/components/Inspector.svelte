<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import Panel from './Panel.svelte';
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement, replaceElement } from '../../core/commands.js';
  import { executeSelectionRequest } from '../../core/selection-operations.js';
  import { DEFAULT_QR_QUIET_ZONE, type FontResource, type LabelElement, type TextElement } from '../../model/model.js';
  import {
    MIXED,
    boxStylePatch,
    faceToggle,
    rangeStyle,
    resolveRun,
    styleRange,
    withText,
    type CharacterChange,
    type CharacterStyle,
  } from '../../core/text/text-runs.js';
  import { elementRootBounds } from '../../core/geometry/zones.js';
  import type { ExternalResourceProvider } from '../../sources/external-resources/types.js';
  import {
    FONT_GROUPS,
    embedLocalFont,
    embedProviderFont,
    embeddedFont,
    faceMetrics,
    genericFor,
    pickFace,
    queryLocalFontFamilies,
    supportsLocalFonts,
    type LocalFontData,
  } from '../../sources/fonts/fonts.js';
  import { bundledFace, embedBundledFont } from '../../sources/fonts/bundled-fonts.js';
  import { outlineTextElement } from '../../core/text/text-outline.js';
  import { parseSvgPathData } from '../../formats/imports.js';
  import { machineReadableWarnings } from '../../core/codes/machine-readable.js';
  import { sdkColour } from '../../core/colour.js';
  /** A colour input needs a hex value; text without a colour prints black. */
  const defaultInk = '#000000';
  /** `title` is the panel heading; pass undefined when the host already names the panel. */
  let {
    editor,
    title = 'Inspector',
    resourceProvider,
  }: { editor: EditorStore; title?: string; resourceProvider?: ExternalResourceProvider } = $props();
  const number = (value: string) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  const millimetres = (value: number) => Math.round(value * 100) / 100;
  const patch = (id: string, value: Record<string, unknown>) => editor.execute(patchElement(id, value));
  /** The in-place editing session of this element, if it is being edited on the canvas. */
  const editing = (element: TextElement) => (editor.textEdit?.id === element.id ? editor.textEdit : undefined);
  /** What the character controls show: the selected characters while editing, else the whole text. */
  function characters(element: TextElement) {
    const session = editing(element);
    return session ? rangeStyle(session.element, session.start, session.end) : rangeStyle(element);
  }
  /**
   * Character settings go to the selected characters while the text is edited on the canvas, and
   * otherwise to the whole box, whose runs then forget them (InDesign and Figma do the same).
   */
  function character(id: string, change: CharacterChange) {
    const element = editor.document.elements.find((item) => item.id === id);
    if (element?.type !== 'text') return;
    const session = editing(element);
    if (session) session.apply(change);
    else if (typeof change !== 'function') patch(id, boxStylePatch(element, change));
    // Worked out per run, so each keeps what the change is not about.
    else if (element.runs?.length) patch(id, { runs: styleRange(element, 0, element.text.length, change) });
    else patch(id, boxStylePatch(element, change(resolveRun(element, {}))));
  }
  /**
   * Bold or Italic. A selection that agrees on family, weight and style can embed the face it
   * needs; a mixed one changes run by run, among the faces the label already has.
   */
  function toggleFace(element: TextElement, kind: 'bold' | 'italic') {
    const chars = characters(element);
    const on =
      kind === 'bold' ? !(chars.fontWeight !== MIXED && chars.fontWeight >= 600) : chars.fontStyle !== 'italic';
    if (chars.fontFamily === MIXED || chars.fontWeight === MIXED || chars.fontStyle === MIXED) {
      character(element.id, faceToggle(kind, on, editor.document.fonts));
      return;
    }
    void setFace(
      element.id,
      chars.fontFamily,
      kind === 'bold' ? (on ? 700 : 400) : chars.fontWeight,
      kind === 'italic' ? (on ? 'italic' : 'normal') : chars.fontStyle,
    );
  }
  const faceOf = (font: FontResource): CharacterStyle => ({
    fontResourceId: font.id,
    fontFamily: font.family,
    fontWeight: font.weight,
    fontStyle: font.style === 'italic' ? 'italic' : undefined,
  });
  /** Keeps the canvas selection while a style button is pressed. */
  const keepFocus = (event: MouseEvent) => event.preventDefault();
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
  async function convertToOutline(element: TextElement) {
    const font = element.fontResourceId
      ? editor.document.fonts.find((item) => item.id === element.fontResourceId)
      : undefined;
    if (!font) {
      fontStatus = 'Embed a font in this label before converting text to outlines.';
      fontWarning = true;
      return;
    }
    try {
      editor.execute(
        replaceElement(
          element.id,
          outlineTextElement(element, font, (id) => editor.document.fonts.find((item) => item.id === id)),
        ),
      );
      editor.select([element.id]);
      fontStatus = 'Text converted to editable vector outlines.';
      fontWarning = false;
    } catch (error) {
      fontStatus = error instanceof Error ? error.message : String(error);
      fontWarning = true;
    }
  }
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
  async function loadLocalFonts() {
    try {
      fontStatus = 'Reading installed fonts…';
      localFonts = await queryLocalFontFamilies();
      fontStatus = localFonts.size
        ? `${localFonts.size} installed font families available.`
        : 'No installed fonts were shared.';
    } catch (error) {
      fontStatus = error instanceof Error ? error.message : String(error);
    }
  }
  /**
   * The select value is a font resource id, a curated `family:Name`, or an installed `local:Family`.
   * Embedding wins over naming: a face whose bytes travel with the label prints the same everywhere.
   */
  async function chooseFont(id: string, value: string) {
    fontWarning = false;
    if (value === 'sans-serif') {
      character(id, { fontResourceId: undefined, fontFamily: 'sans-serif', fontWeight: 400 });
      fontStatus = '';
      return;
    }
    const existing = editor.document.fonts.find((item) => item.id === value);
    if (existing) {
      character(id, faceOf(existing));
      fontStatus = '';
      return;
    }
    const family = value.replace(/^(family|local):/, '');
    const already = embeddedFont(editor, family);
    if (already) {
      character(id, faceOf(already));
      fontStatus = `${family} is embedded in this label.`;
      return;
    }
    fontBusy = true;
    try {
      const bundled = bundledFace(family);
      if (bundled) {
        fontStatus = `Embedding ${family}…`;
        character(id, faceOf(await embedBundledFont(editor, bundled)));
        fontStatus = `${family} embedded; it prints exactly.`;
        return;
      }
      const installed = (localFonts ?? (value.startsWith('local:') ? await queryLocalFontFamilies() : undefined))?.get(
        family,
      );
      if (installed?.length) {
        fontStatus = `Embedding ${family} from this device…`;
        character(id, faceOf(await embedLocalFont(editor, pickFace(installed))));
        fontStatus = `${family} embedded from this device; it prints exactly.`;
        return;
      }
      if (resourceProvider) {
        fontStatus = `Looking for ${family} in ${resourceProvider.displayName}…`;
        const font = await embedProviderFont(editor, resourceProvider, family);
        if (font) {
          character(id, faceOf(font));
          fontStatus = `${family} embedded from ${resourceProvider.displayName}; it prints exactly.`;
          return;
        }
      }
      character(id, { fontResourceId: undefined, fontFamily: family, fontWeight: 400 });
      fontStatus = `${family} is not embedded, so the printer will use its default ${genericFor(family)} face. ${supportsLocalFonts() ? 'Load system fonts to embed the installed copy.' : 'Import the font file from the Assets tab to embed it.'}`;
      fontWarning = true;
    } catch (error) {
      fontStatus = error instanceof Error ? error.message : String(error);
    } finally {
      fontBusy = false;
    }
  }
  /** Type is set in points like every layout tool; the label stores millimetres for the printer. */
  const MM_PER_POINT = 25.4 / 72;
  const toPoints = (mm: number) => Math.round((mm / MM_PER_POINT) * 10) / 10;
  const fromPoints = (pt: number) => Math.round(pt * MM_PER_POINT * 1000) / 1000;
  /**
   * Bold, italic and back: switch to the family's face of that weight and style, embedding it when
   * the editor can. Without one, the canvas and the printer slant or embolden the face they have.
   */
  async function setFace(id: string, family: string, weight: number, style: 'normal' | 'italic' = 'normal') {
    fontWarning = false;
    const fontStyle = style === 'italic' ? ('italic' as const) : undefined;
    if (family === 'sans-serif') {
      character(id, { fontWeight: weight, fontStyle });
      fontStatus = '';
      return;
    }
    const lower = family.toLowerCase();
    const exact = editor.document.fonts.find(
      (font) => font.family.toLowerCase() === lower && font.weight === weight && font.style === style,
    );
    if (exact) {
      character(id, faceOf(exact));
      fontStatus = '';
      return;
    }
    fontBusy = true;
    try {
      const bundled = bundledFace(family, weight);
      if (bundled && bundled.weight === weight && bundled.style === style) {
        character(id, faceOf(await embedBundledFont(editor, bundled)));
        fontStatus = `${family} ${weight === 700 ? 'Bold' : 'Regular'} embedded; it prints exactly.`;
        return;
      }
      const installed = localFonts?.get(family);
      const face = installed?.length ? pickFace(installed, weight, style) : undefined;
      if (face && faceMetrics(face.style).weight === weight && faceMetrics(face.style).style === style) {
        character(id, faceOf(await embedLocalFont(editor, face)));
        fontStatus = `${family} ${face.style} embedded from this device; it prints exactly.`;
        return;
      }
      character(id, { fontWeight: weight, fontStyle });
      const missing = `${weight === 700 ? 'bold' : 'regular'}${style === 'italic' ? ' italic' : ''}`;
      fontStatus =
        style === 'italic'
          ? `${family} has no ${missing} face in this label; the canvas and the printer slant the upright one.`
          : `${family} has no ${missing} face in this label; the canvas fakes it and the printer keeps the embedded face.`;
      fontWarning = true;
    } catch (error) {
      fontStatus = error instanceof Error ? error.message : String(error);
    } finally {
      fontBusy = false;
    }
  }
  /** What the select shows for the element: its embedded face, or its named family. */
  const fontValue = (element: { fontResourceId?: string; fontFamily: string }) =>
    element.fontResourceId ??
    (element.fontFamily === 'sans-serif'
      ? 'sans-serif'
      : localFonts?.has(element.fontFamily) &&
          !FONT_GROUPS.some((group) => group.families.some((f) => f.name === element.fontFamily))
        ? `local:${element.fontFamily}`
        : `family:${element.fontFamily}`);
</script>

<Panel {title} id="inspector">
  {#if editor.selectedElements.length === 1}{#each editor.selectedElements as element}
      <label
        >Name <input value={element.name} onchange={(e) => patch(element.id, { name: e.currentTarget.value })} /></label
      >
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
      {#if element.type === 'text'}
        {@const chars = characters(element)}
        <label
          >Text<textarea
            value={element.text}
            onchange={(e) => patch(element.id, withText(element, e.currentTarget.value))}></textarea></label
        >
        {#if editing(element)}<p class="hint character-scope">Character settings apply to the selected text.</p>{/if}
        <div class="grid">
          <label
            >Font<select
              value={chars.fontFamily === MIXED || chars.fontResourceId === MIXED
                ? ''
                : fontValue({ fontResourceId: chars.fontResourceId, fontFamily: chars.fontFamily })}
              disabled={fontBusy}
              onchange={(e) => void chooseFont(element.id, e.currentTarget.value)}
              >{#if chars.fontFamily === MIXED || chars.fontResourceId === MIXED}<option value="" disabled>Mixed</option
                >{/if}<option value="sans-serif">System sans</option>{#if editor.document.fonts.length}<optgroup
                  label="In this label"
                  >{#each editor.document.fonts as font (font.id)}<option value={font.id}
                      >{font.family} {font.weight}</option
                    >{/each}</optgroup
                >{/if}{#each FONT_GROUPS as group (group.label)}<optgroup label={group.label}
                  >{#each group.families as choice (choice.name)}<option value={`family:${choice.name}`}
                      >{choice.name}</option
                    >{/each}</optgroup
                >{/each}{#if localFonts?.size}<optgroup label="System fonts"
                  >{#each [...localFonts.keys()] as family (family)}<option value={`local:${family}`}>{family}</option
                    >{/each}</optgroup
                >{/if}{#if element.fontFamily !== 'sans-serif' && !element.fontResourceId && !FONT_GROUPS.some( (g) => g.families.some((f) => f.name === element.fontFamily) ) && !localFonts?.has(element.fontFamily)}<option
                  value={`family:${element.fontFamily}`}>{element.fontFamily}</option
                >{/if}</select
            ></label
          ><label
            >Size (pt)<input
              type="number"
              min="1"
              step="0.5"
              value={chars.fontSize === MIXED ? '' : toPoints(chars.fontSize)}
              placeholder={chars.fontSize === MIXED ? 'Mixed' : undefined}
              title={chars.fontSize === MIXED ? 'Mixed sizes' : `${chars.fontSize} mm on the label`}
              onchange={(e) => character(element.id, { fontSize: fromPoints(number(e.currentTarget.value)) })}
            /></label
          ><label
            >Text color{#if chars.color === MIXED}<span class="hint"> (mixed)</span>{/if}<input
              type="color"
              value={chars.color === MIXED ? defaultInk : (sdkColour(chars.color) ?? defaultInk)}
              onchange={(e) => character(element.id, { color: e.currentTarget.value })}
            /></label
          ><label
            >Letter spacing (mm)<input
              type="number"
              step=".01"
              value={chars.letterSpacing === MIXED ? '' : chars.letterSpacing}
              placeholder={chars.letterSpacing === MIXED ? 'Mixed' : undefined}
              onchange={(e) => character(element.id, { letterSpacing: number(e.currentTarget.value) })}
            /></label
          ><label
            >Line height<input
              type="number"
              min="0.5"
              step=".05"
              value={element.lineHeight ?? 1.2}
              onchange={(e) => patch(element.id, { lineHeight: Math.max(0.5, number(e.currentTarget.value)) })}
            /></label
          ><label
            >Text on path<select
              value={element.textPathId ?? ''}
              onchange={(e) => patch(element.id, { textPathId: e.currentTarget.value || undefined })}
              ><option value="">None</option
              >{#each editor.document.elements.filter((item) => item.type === 'path' && item.id !== element.id) as path (path.id)}<option
                  value={path.id}>{path.name}</option
                >{/each}</select
            ></label
          >{#if element.textPathId}<label
              >Path offset (%)<input
                type="number"
                min="0"
                max="100"
                step="1"
                value={element.textPathOffset ?? 0}
                onchange={(e) =>
                  patch(element.id, { textPathOffset: Math.max(0, Math.min(100, number(e.currentTarget.value))) })}
              /></label
            >{/if}
          >
        </div>
        <div class="font-tools">
          <button
            type="button"
            onclick={() => void convertToOutline(element)}
            disabled={!element.fontResourceId || fontBusy}
            title="Convert this text using its embedded font to editable vector outlines">Convert to outlines</button
          >
          <button
            type="button"
            class="weight"
            aria-pressed={chars.fontWeight === MIXED ? 'mixed' : chars.fontWeight >= 600}
            disabled={fontBusy}
            title="Bold uses the family's bold face when the label has or can embed one"
            onmousedown={keepFocus}
            onclick={() => toggleFace(element, 'bold')}>Bold</button
          >
          <button
            type="button"
            class="weight italic"
            aria-pressed={chars.fontStyle === MIXED ? 'mixed' : chars.fontStyle === 'italic'}
            disabled={fontBusy}
            title="Italic uses the family's italic face when the label has or can embed one, and slants it otherwise"
            onmousedown={keepFocus}
            onclick={() => toggleFace(element, 'italic')}>Italic</button
          >
          <button
            type="button"
            class="weight underline"
            aria-pressed={chars.underline === MIXED ? 'mixed' : chars.underline}
            title="Underline the text"
            onmousedown={keepFocus}
            onclick={() => character(element.id, { underline: chars.underline === true ? undefined : true })}
            >Underline</button
          >
          {#if supportsLocalFonts()}<button
              type="button"
              onclick={loadLocalFonts}
              disabled={fontBusy}
              title="Read the fonts installed on this device so a label can embed one"
              >{localFonts ? 'Reload system fonts' : 'Load system fonts…'}</button
            >{/if}
          {#if fontStatus}<p
              class="font-status"
              class:hint={!fontWarning}
              class:mb-notice={fontWarning}
              class:warn={fontWarning}
              role="status"
            >
              {fontStatus}
            </p>{/if}
        </div>
        <label
          >Overflow<select
            value={element.overflow}
            onchange={(e) => patch(element.id, { overflow: e.currentTarget.value })}
            ><option>no-wrap</option><option>word-wrap</option><option>clip</option><option>shrink-to-fit</option
            ><option>auto-height</option></select
          ></label
        >
        <div class="grid">
          <label
            >Horizontal<select
              value={element.horizontalAlign}
              onchange={(e) => patch(element.id, { horizontalAlign: e.currentTarget.value })}
              ><option>left</option><option>center</option><option>right</option></select
            ></label
          ><label
            >Vertical<select
              value={element.verticalAlign}
              onchange={(e) => patch(element.id, { verticalAlign: e.currentTarget.value })}
              ><option>top</option><option>middle</option><option>bottom</option></select
            ></label
          >
        </div>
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
  .font-tools {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
    margin-bottom: 0.4rem;
  }
  .font-status {
    flex-basis: 100%;
    margin: 0;
  }
  .weight {
    font-weight: 700;
  }
  .weight.italic {
    font-style: italic;
  }
  .weight.underline {
    text-decoration: underline;
  }
  .weight[aria-pressed='true'] {
    border-color: var(--mble-primary);
    background: var(--mble-primary-tint);
    color: var(--mble-primary);
  }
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
