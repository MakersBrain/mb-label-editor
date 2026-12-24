<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import Panel from './Panel.svelte';
  import QuantityReview from './QuantityReview.svelte';
  import { onDestroy, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { downloadBytes } from '../../formats/browser-files.js';
  import type { DocumentMaterializer, ZoneBatchPlacement } from '../../engine/materialization.js';
  import type { LabelDocument } from '../../model/model.js';
  import { executeHeldBatch } from '../../output/print/batch.js';
  import { materializeBatchPages, type BatchPage } from '../../output/print/batch-documents.js';
  import { reviewQuantities } from '../../output/print/quantities.js';
  import { exportBatchPdf } from '../../output/print/batch-pdf.js';
  import type { ContinuousPrintOptions, PrinterDefinition, PrinterSdk } from '../../engine/sdk-types.js';
  import type { PrintRoute } from '../../output/print-types.js';
  import {
    continuousSettings,
    documentLayoutFingerprint,
    resolveContinuousBatch,
    resolveContinuousDocument,
    type DocumentMeasurement,
  } from '../../output/continuous-media.js';
  import { continuousLimitsForPrinter } from '../../output/continuous-media.js';
  interface Props {
    /** Heading text; pass undefined when the host names the region (a dialog title). */
    title?: string;
    document: LabelDocument;
    sdk: PrinterSdk;
    materializer: DocumentMaterializer;
    route?: PrintRoute;
    printer?: PrinterDefinition;
    continuous?: ContinuousPrintOptions;
    /** The editable copies column of a Data view batch. */
    quantityField?: string;
    onQuantityChange?: (row: number, value: string) => void;
  }
  let {
    title = 'Batch',
    document,
    sdk,
    materializer,
    route,
    printer,
    quantityField,
    onQuantityChange,
    continuous = $bindable({ cutMode: 'after-each', extraFeedBeforeMm: 0, extraFeedAfterMm: 0, chainCopies: false }),
  }: Props = $props();
  let copies = $state(1);
  const quantities = $derived(
    quantityField === undefined ? undefined : reviewQuantities(document.template?.records ?? [], quantityField),
  );
  let prepared = $state.raw<BatchPage[]>([]);
  const pendingReview = $derived(!!quantities && (!prepared.length || !!quantities.error));
  let zone = $state('all');
  let status = $state('');
  let busy = $state(false);
  let calculating = $state(false);
  let controller: AbortController | undefined = $state.raw();
  let calculationController: AbortController | undefined;
  let calculationTimer: ReturnType<typeof setTimeout> | undefined;
  let placements: ZoneBatchPlacement[] = $state.raw([]);
  let planVersion = 0;
  let lengthRows: { record: number; copies: number; length?: number; status: string; valid: boolean }[] = $state.raw(
    [],
  );
  const measurementCache = new SvelteMap<string, Promise<DocumentMeasurement>>();
  let lengthGeneration = 0;
  const zones = $derived(
    zone === 'all' ? (document.media.zones ?? []) : (document.media.zones ?? []).filter((item) => item.id === zone),
  );
  const planKey = $derived(
    `${document.id}:${document.modifiedAt}:${quantities?.counts.join(',') ?? document.template?.records.length ?? 0}:${zones.map((item) => item.id).join(',')}`,
  );
  const requiredFeedPerLabel = $derived(
    (printer?.continuousMedia?.requiredFeedBeforeMm ?? 0) + (printer?.continuousMedia?.requiredFeedAfterMm ?? 0),
  );
  const operatorFeedPerLabel = $derived(continuous.extraFeedBeforeMm + continuous.extraFeedAfterMm);
  const invalidLengths = $derived(lengthRows.some((row) => !row.valid));
  const continuousPrinterUnsupported = $derived(
    document.media.shape === 'continuous' && !printer?.continuousMedia?.supported,
  );
  $effect(() => {
    const key = planKey;
    untrack(() => refreshPlan(key)).catch(() => {});
  });
  $effect(() => {
    const source = { document, zones, printer, quantities };
    const run =
      !!source.document.template?.records.length &&
      !source.quantities?.error &&
      (!!source.quantities || source.document.media.shape === 'continuous');
    untrack(() => {
      prepared = [];
      lengthRows = [];
      status = '';
      cancelCalculation();
      if (run) calculationTimer = setTimeout(() => calculate().catch((error) => (status = message(error))), 150);
    });
  });
  onDestroy(() => {
    if (calculationTimer) clearTimeout(calculationTimer);
    calculationController?.abort();
    controller?.abort();
    lengthGeneration++;
  });
  async function refreshPlan(key: string) {
    const version = ++planVersion;
    if (!zones.length || !document.template?.records.length || quantities?.error) {
      placements = [];
      return;
    }
    try {
      const sample = quantities?.counts.flatMap((count, row) => Array<number>(count).fill(row)).slice(0, 8);
      const plan = await materializer.planZoneBatch(document, {
        recordCount: sample?.length ?? document.template.records.length,
        zoneIds: zones.map((item) => item.id),
      });
      if (version === planVersion && key === planKey)
        placements = plan.placements.map((item) => ({
          ...item,
          record: sample?.[item.record] ?? item.record,
        }));
    } catch (error) {
      if (version === planVersion) {
        placements = [];
        status = message(error);
      }
    }
  }
  async function resolvedDocuments(signal?: AbortSignal) {
    const pages = await materializeBatchPages(
      document,
      materializer,
      zones.map((item) => item.id),
      quantityField,
      { signal },
    );
    signal?.throwIfAborted();
    if (document.media.shape !== 'continuous') {
      lengthRows = [];
      return pages;
    }
    const docs = pages.map((page) => page.document);
    const settings = continuousSettings(document);
    if (settings.lengthMode === 'fit-content' && !sdk.measure)
      throw new Error('Fit-content batch output requires authoritative SDK measurement.');
    const generation = ++lengthGeneration;
    const measurements: Array<DocumentMeasurement | undefined> = await Promise.all(
      docs.map((doc) => (settings.lengthMode === 'fit-content' ? measure(doc) : Promise.resolve(undefined))),
    );
    signal?.throwIfAborted();
    if (generation !== lengthGeneration) throw new DOMException('Stale batch length calculation.', 'AbortError');
    const limits = continuousLimitsForPrinter(printer);
    const preliminary = docs.map((doc, index) => {
      const { record, copies } = pages[index];
      try {
        const result = resolveContinuousDocument(doc, measurements[index], limits, index);
        return { result, row: { record, copies, length: result.resolvedLengthMm, status: 'Ready', valid: true } };
      } catch (error) {
        return { row: { record, copies, status: message(error), valid: false } };
      }
    });
    lengthRows = preliminary.map((item) => item.row);
    if (preliminary.some((item) => !item.result))
      throw new Error(
        `${preliminary.filter((item) => !item.result).length} batch record(s) exceed continuous-media limits.`,
      );
    const resolved = resolveContinuousBatch(docs, measurements, settings.batchLengthMode, limits);
    lengthRows = resolved.map((item, index) => ({
      record: pages[index].record,
      copies: pages[index].copies,
      length: item.resolvedLengthMm,
      status: 'Ready',
      valid: true,
    }));
    return resolved.map((item, index) => ({ ...pages[index], document: item.document }));
  }
  async function measure(doc: LabelDocument) {
    const key = documentLayoutFingerprint(doc);
    let pending = measurementCache.get(key);
    if (!pending) {
      pending = sdk.measure!(doc);
      measurementCache.set(key, pending);
      if (measurementCache.size > 64) measurementCache.delete(measurementCache.keys().next().value!);
      pending.catch(() => measurementCache.delete(key));
    }
    return await pending;
  }
  function cancelCalculation() {
    if (calculationTimer) clearTimeout(calculationTimer);
    calculationTimer = undefined;
    calculationController?.abort();
    calculationController = undefined;
    calculating = false;
  }
  async function calculate() {
    if (busy) return;
    cancelCalculation();
    const active = new AbortController();
    calculationController = active;
    prepared = [];
    calculating = true;
    try {
      const pages = await resolvedDocuments(active.signal);
      if (active.signal.aborted) return;
      if (quantities) prepared = pages;
      status = document.media.shape === 'continuous' ? `Calculated ${pages.length} batch label length(s).` : '';
    } catch (error) {
      if (!active.signal.aborted) status = message(error);
    } finally {
      if (calculationController === active) {
        calculationController = undefined;
        calculating = false;
      }
    }
  }
  async function pdf() {
    if (busy || pendingReview) return;
    cancelCalculation();
    busy = true;
    try {
      const jobs = quantities ? prepared : (await resolvedDocuments()).map(({ document }) => ({ document, copies }));
      const data = await exportBatchPdf(sdk, jobs);
      downloadBytes(data, { filename: 'label-batch.pdf', mimeType: 'application/pdf' });
      status = `Exported ${jobs.reduce((sum, item) => sum + item.copies, 0)} labels.`;
    } catch (error) {
      status = message(error);
    } finally {
      busy = false;
    }
  }
  async function print() {
    if (!route || !printer || busy || invalidLengths || pendingReview) return;
    cancelCalculation();
    busy = true;
    controller = new AbortController();
    try {
      const pages = quantities ? prepared : await resolvedDocuments(controller.signal);
      // The engine keeps the batch's resources until the last job (story E2-47).
      const batch = await executeHeldBatch(sdk, {
        documents: pages.map((page) => page.document),
        route,
        printer,
        ...(quantities ? { copies: pages.map((page) => page.copies) } : { copies }),
        continuous: document.media.shape === 'continuous' ? continuous : undefined,
        signal: controller.signal,
        onProgress: (value) =>
          (status = `Printing ${value.item + 1}/${value.items}, copy ${value.copy + 1}/${value.copies}: ${value.current.phase}`),
      });
      status =
        batch.result.outcome === 'completed'
          ? quantities
            ? `Printed ${quantities.total} labels.`
            : `Printed ${batch.completed} records.`
          : `Stopped after ${batch.completed} records. ${batch.result.error || batch.result.outcome}. Inspect printer before retrying.`;
    } catch (error) {
      status = message(error);
    } finally {
      busy = false;
      controller = undefined;
    }
  }
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
</script>

<Panel {title}>
  {#if quantities && document.template && quantityField !== undefined}
    <QuantityReview
      template={document.template}
      field={quantityField}
      {quantities}
      pages={prepared}
      {sdk}
      {busy}
      {onQuantityChange}
    />
    {#if calculating}<p role="status">Preparing labels…</p>{/if}
    {#if printer && route}<p>{printer.displayName} · {route.label}</p>{/if}
  {:else}
    <p>{document.template?.records.length ?? 0} records</p>
  {/if}
  {#if !quantities || document.media.zones?.length}
    <label
      >Batch zone layout<select bind:value={zone} disabled={busy}
        ><option value="all">Fill all zones by page</option>{#each document.media.zones ?? [] as item (item.id)}<option
            value={item.id}>Only {item.name}</option
          >{/each}</select
      ></label
    >{#if placements.length}<p class="placements">
        {placements
          .slice(0, 8)
          .map((item) => `#${item.record + 1}→page ${item.page + 1}/${item.zone}`)
          .join(' · ')}
      </p>{:else if !quantities && document.template?.records.length}<p>
        Add a media zone to define batch placement.
      </p>{/if}
  {/if}
  {#if !quantities}<label
      >Copies per record<input type="number" min="1" max="100" bind:value={copies} disabled={busy} /></label
    >{/if}
  {#if document.media.shape === 'continuous'}{#if continuousPrinterUnsupported}<p class="summary invalid">
        The selected printer is not qualified for continuous-media printing.
      </p>{/if}{#if printer?.continuousMedia?.automaticCutter}<label
        >Batch cutting<select bind:value={continuous.cutMode} disabled={busy}
          >{#each printer.continuousMedia.cutModes.filter((mode) => mode !== 'after-job' || (!!route?.printBatch && route.supportsNativeBatch !== false)) as mode (mode)}<option
              value={mode}
              >{mode === 'after-each'
                ? 'After each label'
                : mode === 'after-job'
                  ? 'After complete batch'
                  : 'Do not cut'}</option
            >{/each}</select
        ></label
      >{/if}<button
      onclick={calculate}
      disabled={busy || calculating || !!quantities?.error || !document.template?.records.length}
      >{calculating ? 'Calculating…' : 'Calculate roll lengths'}</button
    >{#if lengthRows.length}<div class="mb-table-wrap">
        <table>
          <thead><tr><th>Record</th><th>Length</th><th>Status</th></tr></thead><tbody
            >{#each lengthRows as row (row)}<tr class:invalid={!row.valid}
                ><td>{row.record + 1}</td><td>{row.length === undefined ? '—' : `${row.length.toFixed(1)} mm`}</td><td
                  >{row.status}</td
                ></tr
              >{/each}</tbody
          >
        </table>
      </div>
      {@const valid = lengthRows.filter((row) => row.length !== undefined)}{#if valid.length}
        {@const total = valid.reduce((sum, row) => sum + (quantities ? row.copies : copies), 0)}
        {@const mediaLength = valid.reduce((sum, row) => sum + row.length! * (quantities ? row.copies : copies), 0)}
        {@const requiredFeedLength = requiredFeedPerLabel * total}
        {@const operatorFeedLength = operatorFeedPerLabel * total}
        <p class="summary">
          Min {Math.min(...valid.map((row) => row.length!)).toFixed(1)} mm · max {Math.max(
            ...valid.map((row) => row.length!),
          ).toFixed(1)} mm · average {(mediaLength / total).toFixed(1)} mm · media
          {mediaLength.toFixed(1)} mm + required SDK feed {requiredFeedLength.toFixed(1)} mm + extra operator feed {operatorFeedLength.toFixed(
            1,
          )} mm = estimated consumption {(mediaLength + requiredFeedLength + operatorFeedLength).toFixed(1)} mm
        </p>{/if}{/if}{/if}<button onclick={pdf} disabled={busy || pendingReview || invalidLengths}
    >Export batch PDF</button
  ><button
    onclick={print}
    disabled={busy ||
      pendingReview ||
      invalidLengths ||
      continuousPrinterUnsupported ||
      !route ||
      !printer ||
      !document.template?.records.length}
    title={continuousPrinterUnsupported ? 'The selected printer is not qualified for continuous media.' : undefined}
    >Print batch</button
  >{#if busy && controller}<button onclick={() => controller?.abort()}>Stop batch</button>{/if}
  <p aria-live="polite">{status}</p>
</Panel>

<style>
  label {
    display: flex;
    flex-direction: column;
    font-size: var(--mble-text-small);
  }
  .placements,
  .summary {
    font-size: var(--mble-text-micro);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--mble-text-micro);
    margin: 0.5rem 0;
  }
  th,
  td {
    text-align: left;
    padding: 0.25rem;
    border-bottom: 1px solid var(--mble-border);
  }
  tr.invalid {
    color: var(--mble-danger);
  }
</style>
