<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import Panel from './Panel.svelte';
  import { onMount } from 'svelte';
  import type { CloudPrintClient, CloudPrintJob, CloudPrinter } from '../../output/cloud-print/client.js';
  import type { CloudPrintRoute } from '../../output/print/cloud.js';
  import type { LabelDocument } from '../../model/model.js';
  import type { PrinterDefinition } from '../../engine/sdk-types.js';

  interface Props {
    /** Heading text; pass undefined when the host names the region (a dialog title). */
    title?: string;
    client: CloudPrintClient;
    route: CloudPrintRoute;
    document: LabelDocument;
    printer: PrinterDefinition | undefined;
    selectedId?: string;
    onPrinter?: (printer: CloudPrinter | undefined) => void;
  }
  let {
    title = 'Cloud printers',
    client,
    route,
    document,
    printer,
    selectedId = $bindable(''),
    onPrinter = () => {},
  }: Props = $props();

  let printers: CloudPrinter[] = $state.raw([]);
  let current: CloudPrintJob | undefined = $state.raw();
  let status = $state('');
  let busy = $state(false);
  let printing = $state(false);
  let cancelling = $state(false);
  const selectedPrinter = $derived(printers.find((item) => item.id === selectedId));

  onMount(() => {
    const unsubscribe = route.controller.subscribe((job) => (current = job));
    void refresh();
    return unsubscribe;
  });

  async function refresh() {
    busy = true;
    try {
      printers = await client.listPrinters();
      const item = printers.find((value) => value.id === selectedId);
      if (!item && selectedId) selectedId = '';
      onPrinter(item);
      status = printers.length
        ? `${printers.length} cloud printer(s) available.`
        : 'No printers are published for this tenant.';
    } catch (error) {
      status = message(error);
    } finally {
      busy = false;
    }
  }

  function choose(id: string) {
    selectedId = id;
    onPrinter(printers.find((item) => item.id === id));
  }

  async function print() {
    if (!printer) {
      status = 'The selected cloud printer model is not supported by this editor.';
      return;
    }
    printing = true;
    status = selected()?.online ? 'Submitting cloud print…' : 'Queueing cloud print for an offline printer…';
    try {
      const result = await route.print({ document, printer, copies: 1 });
      status =
        result.outcome === 'completed'
          ? `Printed ${result.bytesSent} bytes.`
          : `${result.outcome}: ${result.error ?? 'Inspect the printer before retrying.'}`;
    } catch (error) {
      status = message(error);
    } finally {
      printing = false;
    }
  }

  async function cancel() {
    if (!current) return;
    cancelling = true;
    try {
      current = await route.controller.cancel(current.id);
      status = `Cancellation requested: ${current.state}.`;
    } catch (error) {
      status = message(error);
    } finally {
      cancelling = false;
    }
  }

  const selected = () => printers.find((item) => item.id === selectedId);
  const terminal = (value: CloudPrintJob | undefined) =>
    !!value &&
    ['completed', 'failed', 'cancelled-before-send', 'cancelled-partial', 'outcome-unknown'].includes(
      value.terminalOutcome ?? value.state,
    );
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
</script>

<Panel {title}>
  <div class="row">
    <label
      >Published printer
      <select bind:value={selectedId} onchange={(event) => choose(event.currentTarget.value)}>
        <option value="">Select a cloud printer</option>
        {#each printers as item}
          <option value={item.id}
            >{item.displayName} · {item.model} · {item.enabled
              ? item.online
                ? 'Online'
                : 'Offline'
              : 'Disabled'}</option
          >
        {/each}
      </select>
    </label>
    <button onclick={refresh} disabled={busy}>Refresh</button>
  </div>
  {#if selectedPrinter}
    <p class="mb-notice" class:warn={!selectedPrinter.online || !selectedPrinter.enabled}>
      <strong>{selectedPrinter.displayName}</strong> · {selectedPrinter.model} · {selectedPrinter.enabled
        ? selectedPrinter.online
          ? 'Online'
          : 'Offline — this label will queue'
        : 'Disabled'}
    </p>
    {#if selectedPrinter.model !== printer?.id}<p class="mb-notice bad">
        Unsupported or mismatched printer model. Select the matching SDK model before printing.
      </p>{/if}
    <button onclick={print} disabled={printing || !selectedPrinter.enabled || selectedPrinter.model !== printer?.id}
      >{selectedPrinter.online ? 'Print current label' : 'Queue current label'}</button
    >
  {/if}
  {#if current}
    {@const state = current.terminalOutcome ?? current.state}
    <dl class="mb-datalist">
      <dt>Job</dt>
      <dd>{current.id}</dd>
      <dt>State</dt>
      <dd>
        <span
          class={`mb-badge ${/fail|error|cancel|reject/i.test(state) ? 'bad' : /done|complete|succe|printed/i.test(state) ? 'good' : 'busy'}`}
          ><span class="mb-dot"></span>{state}</span
        >
      </dd>
      <dt>Progress</dt>
      <dd>{current.bytesSent}/{current.totalBytes} bytes</dd>
    </dl>
    {#if !terminal(current)}<button onclick={cancel} disabled={cancelling}>Cancel job</button>{/if}
    {#if current.writeMayHaveOccurred && ['failed', 'cancelled-partial', 'outcome-unknown'].includes(current.terminalOutcome ?? current.state)}<p
        class="warning"
      >
        The printer may have produced output. Inspect it before printing again.
      </p>{/if}
  {/if}
  <p aria-live="polite">{status}</p>
</Panel>

<style>
  .row {
    display: flex;
    align-items: end;
    gap: 0.5rem;
  }
  .row label {
    flex: 1;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: var(--mble-text-small);
  }
  select {
    box-sizing: border-box;
    max-width: 100%;
    font: inherit;
  }
  p,
  dl {
    font-size: var(--mble-text-small);
  }
  dt {
    color: var(--mble-text-muted);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  @media (max-width: 40rem) {
    .row {
      align-items: stretch;
      flex-direction: column;
    }
  }
</style>
