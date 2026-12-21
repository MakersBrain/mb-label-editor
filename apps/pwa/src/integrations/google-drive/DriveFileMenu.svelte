<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { IntegrationHost } from '../../app/integrations.svelte.js';
  import { libraryText } from '../../locale.js';
  import { settingsDialog } from './DriveDialogs.svelte';

  let { app }: { app: IntegrationHost } = $props();
  const { drive, driveService, driveSettings, session } = $derived(app.studio);
</script>

{#if drive}
  <hr />
  {#if drive.connected}
    <button disabled={drive.busy} onclick={() => drive.open()}>Ouvrir depuis Drive</button>
    <button disabled={drive.busy || drive.readOnly || !!app.outputError} onclick={() => drive.save('save')}
      >Enregistrer dans Drive</button
    >
    <button disabled={drive.busy || !!app.outputError} onclick={() => drive.save('copy')}
      >Enregistrer une copie Drive</button
    >
    <button disabled={drive.busy || !!app.outputError} onclick={() => drive.save('template')}
      >Créer un modèle Drive sans données</button
    >
    {#if drive.library?.current}
      {#if !drive.linked}
        <button disabled={drive.busy || !!app.outputError} onclick={() => drive.save('save', true)}
          >{libraryText('Save label in another folder', 'Enregistrer l’étiquette dans un autre dossier')}</button
        >
      {/if}
      <button disabled={drive.busy || !!app.outputError} onclick={() => drive.save('copy', true)}
        >{libraryText('Save a copy in another folder', 'Enregistrer une copie dans un autre dossier')}</button
      >
      <button disabled={drive.busy || !!app.outputError} onclick={() => drive.save('template', true)}
        >{libraryText('Save template in another folder', 'Enregistrer un modèle dans un autre dossier')}</button
      >
    {/if}
    <button disabled={drive.busy} onclick={drive.logo}>Importer un logo Drive</button>
  {:else if !drive.busy}
    <button disabled={!session.ready} onclick={() => drive.connect()}>Connecter Google Drive</button>
  {/if}
  {#if drive.connected || drive.busy}
    <button
      onclick={() => {
        drive.disconnect();
        app.status('Drive déconnecté.');
      }}>Déconnecter Drive</button
    >
  {/if}
  {#if driveService?.install}
    <button disabled={drive.busy || !session.ready} onclick={drive.install}
      >{libraryText('Add Studio to Google Drive', 'Ajouter Studio à Google Drive')}</button
    >
  {/if}
  {#if driveSettings}
    <button disabled={drive.busy || !session.ready} onclick={() => (app.dialog = settingsDialog)}
      >{libraryText('Drive settings backup', 'Sauvegarde des paramètres Drive')}</button
    >
  {/if}
{/if}
