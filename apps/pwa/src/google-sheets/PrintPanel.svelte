<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { loadPrinterSdk, type BrowserSdk } from '../sdk.js';
  import {
    createSession,
    interrupted,
    inspectDone,
    printReviewed,
    type Session,
    type Method,
    type Recovery,
  } from './printing.js';
  import type { Preview } from './preview.js';
  import type { PrinterDefinition } from '@makersbrain/label-editor';
  let { jobs, model, onBusy }: { jobs: Preview[]; model: string; onBusy: (busy: boolean) => void } = $props();
  const total = $derived(jobs.reduce((n, j) => n + j.copies, 0));
  const methods = [
    {
      id: 'bluetooth',
      name: 'Bluetooth LE',
      available: 'bluetooth' in navigator && !!Reflect.get(navigator, 'bluetooth'),
    },
    { id: 'serial', name: 'Bluetooth classique (SPP)', available: !!Reflect.get(navigator, 'serial') },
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
      ? 'envoyée'
      : state === 'unsent' || state === 'cancelled-before-send'
        ? 'non envoyée'
        : 'à vérifier';
  function refresh() {
    try {
      recovery = interrupted();
    } catch {
      blocked = true;
      message = 'Historique inaccessible. Vérifiez le stockage du navigateur.';
    }
  }
  onMount(() => {
    refresh();
    if (!navigator.locks || !methods.some((m) => m.available)) {
      blocked = true;
      message = 'Impression directe indisponible. Utilisez Chromium sur ordinateur avec Bluetooth ou USB.';
      return;
    }
    void loadPrinterSdk()
      .then(async (value) => {
        sdk = value;
        printer = (await sdk.printerDefinitions()).find((d) => d.id === model);
      })
      .catch(() => {
        message = 'Imprimante indisponible.';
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
    if (!printer || blocked || busy || session || !jobs.length) return;
    setBusy(true);
    message = 'Sélectionnez l’imprimante dans la fenêtre du navigateur.';
    const next = createSession(sdk, printer, method);
    try {
      await next.route.connect();
      if (stopped) {
        await next.route.disconnect();
        return;
      }
      session = next;
      message = 'Connectée. Vérifiez le rouleau de 30 × 20 mm et le nombre d’étiquettes avant de lancer l’impression.';
    } catch {
      message = 'Connexion annulée ou indisponible. Vérifiez le périphérique et la méthode choisie.';
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    if (!session || busy || blocked || recovery || !jobs.length) return;
    const run = session;
    const list = jobs.slice();
    abort = new AbortController();
    sending = true;
    setBusy(true);
    message = 'Contrôle de toutes les lignes avant envoi…';
    try {
      message = await printReviewed(run, list, abort.signal, (row, done) => {
        message = 'Ligne ' + row + ' · ' + done + ' / ' + total + ' étiquettes envoyées';
      });
    } catch {
      message = 'Envoi interrompu. Vérifiez la sortie et le stockage avant de reprendre.';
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
        ? 'Sélectionnez uniquement les exemplaires restants dans Sheets puis relancez l’import.'
        : 'Envoi en cours dans un autre onglet.';
      refresh();
    } catch {
      message = 'Historique inaccessible.';
    }
  }
</script>

<section class="mb-card" aria-label="Impression">
  <h2 class="mb-panel-title">Impression · Phomemo {model.toUpperCase()}</h2>
  {#if recovery && !sending}
    <p class="mb-notice warn">
      Envoi précédent à contrôler. Vérifiez la sortie papier et les quantités avant toute reprise.
    </p>
    <ul>
      {#each recovery.rows as row}
        <li>Ligne {row.row} · {row.copies} ex. · {inspect(row.state)}</li>
      {/each}
    </ul>
    <button onclick={acknowledge}>J’ai vérifié la sortie papier</button>
  {:else}
    <div class="actions">
      <label
        >Connexion
        <select bind:value={method} disabled={busy || !!session || blocked} onchange={() => (message = '')}>
          {#each methods as item}<option value={item.id} disabled={!item.available}
              >{item.name}{item.available ? '' : ' · indisponible'}</option
            >{/each}
        </select>
      </label>
      {#if sending}
        <button
          onclick={() => {
            abort?.abort();
            message = 'Annulation en cours. Des étiquettes peuvent encore sortir.';
          }}>Annuler l’envoi</button
        >
      {:else if session}
        <button
          onclick={() => {
            void disconnect();
            message = 'Imprimante déconnectée.';
          }}>Déconnecter</button
        >
        <button class="send" disabled={busy || !total} onclick={send}
          >Imprimer {total} {total === 1 ? 'étiquette' : 'étiquettes'}</button
        >
      {:else}
        <button disabled={busy || blocked || !printer || !total} onclick={connect}>Connecter l’imprimante</button>
      {/if}
    </div>
  {/if}
  {#if !total && !blocked}<p>Terminez les aperçus et corrigez les lignes invalides avant d’imprimer.</p>{/if}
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
