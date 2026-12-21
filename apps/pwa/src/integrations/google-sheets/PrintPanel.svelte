<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { tr } from '../../locale.js';
  import { labels, copies } from './counts.js';
  import { onMount, onDestroy } from 'svelte';
  import type { BrowserSdk } from '@makersbrain/studio-editor/engine';
  import { loadPrinterSdk } from '../../app/printer-sdk.js';
  import {
    createSession,
    interrupted,
    inspectDone,
    printReviewed,
    type Session,
    type Method,
    type Recovery,
  } from './printing.js';
  import { mediaSize, type Preview } from './preview.js';
  import type { PrinterDefinition } from '@makersbrain/studio-editor';
  let { jobs, model, onBusy }: { jobs: Preview[]; model: string; onBusy: (busy: boolean) => void } = $props();
  const total = $derived(jobs.reduce((n, j) => n + j.copies, 0));
  const printIssue = $derived(jobs.find((job) => job.printIssue)?.printIssue);
  const methods = [
    {
      id: 'bluetooth',
      name: 'Bluetooth LE',
      available: 'bluetooth' in navigator && !!Reflect.get(navigator, 'bluetooth'),
    },
    {
      id: 'serial',
      name: tr('Classic Bluetooth (SPP)', 'Bluetooth classique (SPP)'),
      available: !!Reflect.get(navigator, 'serial'),
    },
    { id: 'usb', name: 'USB', available: !!Reflect.get(navigator, 'usb') },
  ] as const;
  let method = $state<Method>(methods.find((m) => m.available)?.id ?? 'bluetooth');
  let session = $state.raw<Session>();
  let recovery = $state.raw<Recovery>();
  let sdk: BrowserSdk;
  let printer = $state.raw<PrinterDefinition>();
  let busy = $state(false);
  let sending = $state(false);
  let message = $state('');
  let blocked = $state(false);
  let stopped = false;
  let abort: AbortController | undefined;
  const inspect = (state: string) =>
    state === 'completed'
      ? tr('sent', 'envoyée')
      : state === 'unsent' || state === 'cancelled-before-send'
        ? tr('unsent', 'non envoyée')
        : tr('check output', 'à vérifier');
  function refresh() {
    try {
      recovery = interrupted();
    } catch {
      blocked = true;
      message = tr(
        'Cannot access print history. Check browser storage.',
        'Historique inaccessible. Vérifiez le stockage du navigateur.',
      );
    }
  }
  onMount(() => {
    refresh();
    if (!navigator.locks || !methods.some((m) => m.available)) {
      blocked = true;
      message = tr(
        'Direct printing unavailable. Use desktop Chromium with Bluetooth or USB.',
        'Impression directe indisponible. Utilisez Chromium sur ordinateur avec Bluetooth ou USB.',
      );
      return;
    }
    void loadPrinterSdk()
      .then(async (value) => {
        sdk = value;
        printer = (await sdk.printerDefinitions()).find((d) => d.id === model);
      })
      .catch(() => {
        message = tr('Printer unavailable.', 'Imprimante indisponible.');
      });
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  });
  function setBusy(value: boolean) {
    busy = value;
    onBusy(value);
  }
  async function disconnect() {
    const active = session;
    session = undefined;
    await active?.route.disconnect().catch(() => {});
  }
  onDestroy(() => {
    stopped = true;
    abort?.abort();
    void disconnect();
  });
  async function connect() {
    if (!printer || blocked || printIssue || busy || session || !jobs.length) return;
    setBusy(true);
    message = tr(
      'Select the printer in the browser window.',
      'Sélectionnez l’imprimante dans la fenêtre du navigateur.',
    );
    const next = createSession(sdk, printer, method);
    try {
      await next.route.connect();
      if (stopped) {
        await next.route.disconnect();
        return;
      }
      session = next;
      const size = mediaSize(jobs[0].document);
      message = tr(
        `Connected. Check the ${size} roll and label count before printing.`,
        `Connectée. Vérifiez le rouleau de ${size} et le nombre d’étiquettes avant de lancer l’impression.`,
      );
    } catch {
      message = tr(
        'Connection cancelled or unavailable. Check the device and connection method.',
        'Connexion annulée ou indisponible. Vérifiez le périphérique et la méthode choisie.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    if (!session || busy || blocked || printIssue || recovery || !jobs.length) return;
    const run = session;
    const list = jobs.slice();
    abort = new AbortController();
    sending = true;
    setBusy(true);
    message = tr('Checking all rows before sending…', 'Contrôle de toutes les lignes avant envoi…');
    try {
      message = await printReviewed(run, list, abort.signal, (row, done) => {
        message = tr(
          `Row ${row} · ${done} / ${labels(total)} sent`,
          `Ligne ${row} · ${done} / ${labels(total)} ${total === 1 ? 'envoyée' : 'envoyées'}`,
        );
      });
    } catch {
      message = tr(
        'Printing interrupted. Check the printed labels and browser storage before resuming.',
        'Envoi interrompu. Vérifiez la sortie et le stockage avant de reprendre.',
      );
    } finally {
      await disconnect();
      refresh();
      sending = false;
      setBusy(false);
    }
  }
  async function acknowledge() {
    if (!recovery) return;
    try {
      message = (await inspectDone(recovery.id))
        ? tr(
            'Select only the remaining copies in Sheets, then import again.',
            'Sélectionnez uniquement les exemplaires restants dans Sheets puis relancez l’import.',
          )
        : tr('Printing in another tab.', 'Envoi en cours dans un autre onglet.');
      refresh();
    } catch {
      message = tr('Cannot access print history.', 'Historique inaccessible.');
    }
  }
</script>

<section class="mb-card" aria-label={tr('Printing', 'Impression')}>
  <h2 class="mb-panel-title">{tr('Printing', 'Impression')} · Phomemo {model.toUpperCase()}</h2>
  {#if recovery && !sending}
    <p class="mb-notice warn">
      {tr(
        'Check the previous print job. Verify the printed labels and quantities before resuming.',
        'Envoi précédent à contrôler. Vérifiez la sortie papier et les quantités avant toute reprise.',
      )}
    </p>
    <ul>
      {#each recovery.rows as row (row.row)}
        <li>{tr('Row', 'Ligne')} {row.row} · {tr(copies(row.copies), row.copies + ' ex.')} · {inspect(row.state)}</li>
      {/each}
    </ul>
    <button onclick={acknowledge}>{tr('I checked the printed labels', 'J’ai vérifié la sortie papier')}</button>
  {:else}
    <div class="actions">
      <label
        >{tr('Connection', 'Connexion')}
        <select bind:value={method} disabled={busy || !!session || blocked} onchange={() => (message = '')}>
          {#each methods as item (item.id)}<option value={item.id} disabled={!item.available}
              >{item.name}{item.available ? '' : tr(' · unavailable', ' · indisponible')}</option
            >{/each}
        </select>
      </label>
      {#if sending}
        <button
          onclick={() => {
            abort?.abort();
            message = tr(
              'Cancelling. Some labels may still print.',
              'Annulation en cours. Des étiquettes peuvent encore sortir.',
            );
          }}>{tr('Cancel print job', 'Annuler l’envoi')}</button
        >
      {:else if session}
        <button
          onclick={() => {
            void disconnect();
            message = tr('Printer disconnected.', 'Imprimante déconnectée.');
          }}>{tr('Disconnect', 'Déconnecter')}</button
        >
        <button class="send" disabled={busy || !!printIssue || !total} onclick={send}
          >{tr('Print', 'Imprimer')} {labels(total)}</button
        >
      {:else}
        <button disabled={busy || blocked || !!printIssue || !printer || !total} onclick={connect}
          >{tr('Connect printer', 'Connecter l’imprimante')}</button
        >
      {/if}
    </div>
  {/if}
  {#if !total && !blocked}<p>
      {tr(
        'Wait for the previews and fix any invalid rows before printing.',
        'Terminez les aperçus et corrigez les lignes invalides avant d’imprimer.',
      )}
    </p>{/if}
  {#if printIssue}<p class="mb-notice warn" role="alert">{printIssue}</p>{/if}
  <p role="status">{message}</p>
</section>

<style>
  .actions {
    display: flex;
    align-items: end;
    gap: 0.75rem;
    flex-wrap: wrap;
    margin-top: 0.75rem;
  }
  label {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
  }
  section button.send:enabled {
    color: var(--mb-text-on-accent);
    background: var(--mb-accent);
  }
  section button.send:enabled:hover {
    background: var(--mb-accent-hover);
  }
  p {
    margin: 0.65rem 0 0;
  }
</style>
