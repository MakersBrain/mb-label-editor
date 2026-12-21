<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script module lang="ts">
  /** The settings backup dialog, as the app's `dialog` names it. */
  export const settingsDialog = 'drive-settings';
</script>

<script lang="ts">
  import { Modal } from '@makersbrain/studio-editor';
  import type { IntegrationHost } from '../../app/integrations.svelte.js';
  import { libraryText } from '../../locale.js';
  import DriveSettings from './DriveSettings.svelte';

  let { app }: { app: IntegrationHost } = $props();
  const { drive, driveSettings, session } = $derived(app.studio);
  const routes = $derived(app.routes);
</script>

{#if routes.launch}
  <Modal
    open
    title={libraryText('Open from Google Drive', 'Ouvrir depuis Google Drive')}
    onClose={routes.cancelDriveLaunch}
  >
    <section class="cloud-connect">
      {#if routes.launch === 'invalid'}
        <p role="alert">
          {libraryText(
            'Select a single .mbs.json file in Drive and try again.',
            'Sélectionnez un seul fichier .mbs.json dans Drive et réessayez.',
          )}
        </p>
      {:else if !drive}
        <p role="alert">
          {libraryText('Google Drive is disabled in this editor.', 'Google Drive est désactivé dans cet éditeur.')}
        </p>
      {:else}
        <p>
          {libraryText(
            'Open the selected Studio file in this tab? Changes are saved to Drive only when you choose Save to Drive.',
            'Ouvrir le fichier Studio sélectionné dans cet onglet ? Utilisez « Enregistrer dans Drive » pour y enregistrer les modifications.',
          )}
        </p>
        {#if routes.launchError}<p role="alert">{routes.launchError}</p>{/if}
        <button disabled={!session.ready || drive.busy} onclick={routes.openDriveLaunch}>
          {drive.busy
            ? libraryText('Opening…', 'Ouverture…')
            : libraryText('Open Studio file', 'Ouvrir le fichier Studio')}
        </button>
      {/if}
      <button onclick={routes.cancelDriveLaunch}>{libraryText('Cancel', 'Annuler')}</button>
    </section>
  </Modal>
{/if}
{#if drive}
  {#if driveSettings && app.dialog === settingsDialog}
    <Modal
      open
      title={libraryText('Drive settings backup', 'Sauvegarde des paramètres Drive')}
      onClose={() => (app.dialog = '')}
    >
      <DriveSettings
        {drive}
        service={driveSettings}
        preferences={app.preferences.read}
        apply={app.preferences.restore}
      />
    </Modal>
  {/if}
  <Modal open={drive.conflict} title="Fichier modifié dans Drive" onClose={drive.dismiss}>
    <section class="cloud-connect">
      <p>La version dans Drive a changé. Recharger remplacera vos modifications locales.</p>
      <button onclick={drive.reload}>Confirmer le rechargement</button>
      <button
        onclick={() => {
          drive.dismiss();
          return drive.save('copy');
        }}>Enregistrer une copie Drive</button
      >
      <button onclick={drive.dismiss}>Garder les modifications locales</button>
    </section>
  </Modal>
{/if}

<style>
  /* The same rules as .cloud-connect in cloud-print/CloudPrintDialogs.svelte, whose dialogs share this layout. */
  .cloud-connect {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.8rem;
  }
  .cloud-connect p {
    font-size: 0.75rem;
    color: var(--mb-text-muted);
  }
</style>
