<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import Panel from './Panel.svelte';
  import TransformSection from '../inspector/TransformSection.svelte';
  import TextSection from '../inspector/TextSection.svelte';
  import ImageSection from '../inspector/ImageSection.svelte';
  import CodeSection from '../inspector/CodeSection.svelte';
  import ShapeSection from '../inspector/ShapeSection.svelte';
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement } from '../../core/commands.js';
  import type { ExternalResourceProvider } from '../../sources/external-resources/types.js';
  import type { LocalFontData } from '../../sources/fonts/fonts.js';
  /** `title` is the panel heading; pass undefined when the host already names the panel. */
  let {
    editor,
    title = 'Inspector',
    resourceProvider,
  }: { editor: EditorStore; title?: string; resourceProvider?: ExternalResourceProvider } = $props();
  const patch = (id: string, value: Record<string, unknown>) => editor.execute(patchElement(id, value));
  // The text and shape sections bind the font and path state, which lives here so that it outlives
  // a section when the selection changes to another kind of element and back.
  /** Installed fonts by family once the person has granted access; undefined until then. */
  let localFonts = $state.raw<Map<string, LocalFontData[]> | undefined>(undefined);
  let fontStatus = $state('');
  /** True when the chosen family could not be embedded and the print will differ from the canvas. */
  let fontWarning = $state(false);
  let fontBusy = $state(false);
  let pathStatus = $state('');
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
      {:else if element.type === 'image' || element.type === 'svg'}
        <ImageSection {editor} {element} />
      {:else if element.type === 'barcode' || element.type === 'qr'}
        <CodeSection {editor} {element} />
      {:else if element.type === 'line' || element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'triangle' || element.type === 'polygon' || element.type === 'star' || element.type === 'path'}
        <ShapeSection {editor} {element} bind:pathStatus />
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
  /* The inspector sections under ui/inspector/ repeat these rules, and the field layout rules they use, at the same specificity: scoped rules do not reach a child component. */
  label {
    display: flex;
    flex-direction: column;
    font-size: var(--mble-text-small);
    margin-bottom: 0.5rem;
  }
  select {
    max-width: 100%;
    box-sizing: border-box;
  }
</style>
