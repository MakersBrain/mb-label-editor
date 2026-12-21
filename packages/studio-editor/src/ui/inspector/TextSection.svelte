<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The inspector's text fields: the text, its character settings (applied to the selected characters
  while the text is edited on the canvas), fonts and their embedding, outlines, overflow and alignment.
-->
<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement, replaceElement } from '../../core/commands.js';
  import type { FontResource, TextElement } from '../../model/model.js';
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
  import { sdkColour } from '../../core/colour.js';
  import { defaultInk, number } from './fields.js';
  /**
   * The font state is bound to the Inspector's, so the installed fonts and the last font message
   * outlive this section when the selection changes to another kind of element and back.
   */
  let {
    editor,
    element,
    resourceProvider,
    localFonts = $bindable(),
    fontStatus = $bindable(),
    fontWarning = $bindable(),
    fontBusy = $bindable(),
  }: {
    editor: EditorStore;
    element: TextElement;
    resourceProvider?: ExternalResourceProvider;
    /** Installed fonts by family once the person has granted access; undefined until then. */
    localFonts: Map<string, LocalFontData[]> | undefined;
    fontStatus: string;
    /** True when the chosen family could not be embedded and the print will differ from the canvas. */
    fontWarning: boolean;
    fontBusy: boolean;
  } = $props();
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
  /** The character settings the controls show. */
  const chars = $derived(characters(element));
</script>

<label
  >Text<textarea value={element.text} onchange={(e) => patch(element.id, withText(element, e.currentTarget.value))}
  ></textarea></label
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
          >{#each editor.document.fonts as font (font.id)}<option value={font.id}>{font.family} {font.weight}</option
            >{/each}</optgroup
        >{/if}{#each FONT_GROUPS as group (group.label)}<optgroup label={group.label}
          >{#each group.families as choice (choice.name)}<option value={`family:${choice.name}`}>{choice.name}</option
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
    onclick={() => character(element.id, { underline: chars.underline === true ? undefined : true })}>Underline</button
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
  >Overflow<select value={element.overflow} onchange={(e) => patch(element.id, { overflow: e.currentTarget.value })}
    ><option>no-wrap</option><option>word-wrap</option><option>clip</option><option>shrink-to-fit</option><option
      >auto-height</option
    ></select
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
  input,
  textarea,
  select {
    max-width: 100%;
    box-sizing: border-box;
  }
</style>
