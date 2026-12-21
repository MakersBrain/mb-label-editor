<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script module lang="ts">
  /** The dialogs cloud printing opens, as the app's `dialog` names them. */
  export const connectDialog = 'cloud-connect';
  export const printersDialog = 'cloud';
</script>

<script lang="ts">
  import { CloudPrintPanel, Modal } from '@makersbrain/studio-editor';
  import type { IntegrationHost } from '../../app/integrations.svelte.js';
  import type { CloudPrint } from './cloud-print.svelte.js';

  let { app, cloud }: { app: IntegrationHost; cloud: CloudPrint } = $props();
</script>

<Modal open={app.dialog === connectDialog} title="Connect cloud printing" onClose={() => (app.dialog = '')}
  ><section class="cloud-connect">
    <label>Cloud service URL<input type="url" bind:value={cloud.url} placeholder="https://print.example.com" /></label
    ><label>Tenant ID<input bind:value={cloud.tenant} spellcheck="false" /></label><label
      >Print-only token<input type="password" bind:value={cloud.token} autocomplete="off" /></label
    ><button onclick={cloud.connect} disabled={!cloud.url.trim() || !cloud.tenant.trim() || !cloud.token.trim()}
      >Connect for this session</button
    >
    <p>The service URL and tenant are remembered. The token stays only in memory and is forgotten on reload.</p>
  </section></Modal
>
<Modal open={app.dialog === printersDialog} title="Cloud printers" onClose={() => (app.dialog = '')}
  >{#if cloud.client && cloud.route}<CloudPrintPanel
      title=""
      client={cloud.client}
      route={cloud.route}
      document={app.editor.document}
      printer={app.printer}
      selectedId={cloud.printerId}
      onPrinter={cloud.acceptPrinter}
    />{:else}<p class="pending">Connect a cloud print session first.</p>{/if}</Modal
>

<style>
  /* The same rules as .pending in App.svelte, which styles the app's other notices. */
  .pending {
    margin: 0;
    padding: 0.9rem;
    color: var(--mb-text-muted);
    font-size: 0.8125rem;
  }
  /* The same rules as .cloud-connect in google-drive/DriveDialogs.svelte, whose dialogs share this layout. */
  .cloud-connect {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.8rem;
  }
  .cloud-connect label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: 0.75rem;
  }
  .cloud-connect p {
    font-size: 0.75rem;
    color: var(--mb-text-muted);
  }
</style>
