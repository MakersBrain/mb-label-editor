<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The proof preview: prepares the document for output (materialised records, the measured length of a
  continuous label, the printer's limits) on a short debounce, and in thermal mode shows the printer
  SDK's raster of it through ThermalPreview. The prepared document, its error and its warning are bound
  back to the canvas, which sizes the page from the prepared length and shows the messages in its chrome.
-->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { DocumentMaterializer } from '../../engine/materialization.js';
  import type { PrinterDefinition, PrinterSdk } from '../../engine/sdk-types.js';
  import type { LabelDocument } from '../../model/model.js';
  import { continuousSettings } from '../../output/continuous-media.js';
  import { prepareDocumentForOutput } from '../../output/output-preparation.js';
  import type { EditorStore } from '../store.svelte.js';
  import ThermalPreview from '../components/ThermalPreview.svelte';
  interface Props {
    editor: EditorStore;
    sdk?: PrinterSdk;
    printer?: PrinterDefinition;
    materializer?: Pick<DocumentMaterializer, 'materializeRecord'>;
    previewMode?: 'svg' | 'thermal';
    /** The document as prepared for output, or undefined without an SDK or after a failure. */
    previewDocument?: LabelDocument;
    /** Why the last preparation failed, or empty. */
    previewError?: string;
    /** The preparation's warnings, joined, or empty. */
    previewWarning?: string;
  }
  let {
    editor,
    sdk,
    printer,
    materializer,
    previewMode = 'svg',
    previewDocument = $bindable(),
    previewError = $bindable(''),
    previewWarning = $bindable(''),
  }: Props = $props();
  let previewGeneration = $state(0);
  const rollSettings = $derived(continuousSettings(editor.document));
  // The SDK preview depends on the document, printer and SDK only; selection, pan and zoom must not re-run it.
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let previewInputs: [LabelDocument, string | undefined, PrinterSdk | undefined] | undefined;
  $effect(() => {
    const document = editor.document;
    const printerId = printer?.id;
    const currentSdk = sdk;
    untrack(() => schedulePreview(document, printerId, currentSdk));
  });
  function schedulePreview(document: LabelDocument, printerId: string | undefined, currentSdk: PrinterSdk | undefined) {
    if (
      previewInputs &&
      previewInputs[0] === document &&
      previewInputs[1] === printerId &&
      previewInputs[2] === currentSdk
    )
      return;
    previewInputs = [document, printerId, currentSdk];
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewTimer = undefined;
      void preparePreview();
    }, 120);
  }
  onDestroy(() => {
    if (previewTimer) clearTimeout(previewTimer);
  });
  async function preparePreview() {
    const generation = ++previewGeneration;
    if (!sdk) {
      previewDocument = undefined;
      previewError = '';
      previewWarning = '';
      return;
    }
    try {
      const continuous = printer?.continuousMedia;
      const prepared = await prepareDocumentForOutput(
        editor.document,
        {
          materializer,
          measurer: sdk.measure ? (sdk as import('../../output/continuous-media.js').DocumentMeasurer) : undefined,
        },
        {
          limits: printer
            ? {
                minimumLengthMm: continuous?.minimumLengthMm ?? printer.media.minHeight,
                maximumLengthMm: continuous?.maximumLengthMm ?? printer.media.maxHeight,
                source: 'printer',
                printerModel: printer.id,
              }
            : undefined,
        },
      );
      if (generation === previewGeneration) {
        previewDocument = prepared.document;
        previewError = '';
        const warnings = prepared.warnings.filter((item) => item.severity === 'warning').map((item) => item.message);
        if (
          rollSettings.lengthMode === 'fixed' &&
          prepared.contentBounds &&
          prepared.contentBounds.y + prepared.contentBounds.height > prepared.resolvedLengthMm &&
          !warnings.some((item) => item.includes('fixed cut line'))
        )
          warnings.push('Visible content extends past the fixed cut line.');
        previewWarning = warnings.join(' ');
      }
    } catch (error) {
      if (generation === previewGeneration) {
        previewDocument = undefined;
        previewWarning = '';
        previewError = error instanceof Error ? error.message : String(error);
        console.error('Label preview failed', error);
      }
    }
  }
</script>

{#if previewMode === 'thermal' && sdk && previewDocument}<ThermalPreview
    {sdk}
    document={previewDocument}
    zoom={editor.view.zoom}
  />{/if}
{#if previewMode === 'thermal' && !sdk}<div class="thermal-empty">
    Select a printer to load its thermal preview.
  </div>{/if}

<style>
  .thermal-empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 1rem;
    color: var(--mble-text-muted);
    text-align: center;
    pointer-events: none;
  }
</style>
