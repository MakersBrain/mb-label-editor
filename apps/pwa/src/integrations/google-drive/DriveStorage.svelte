<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { PersonalAssetContext } from '@makersbrain/studio-editor';
  import type { IntegrationHost } from '../../app/integrations.svelte.js';
  import { libraryText } from '../../locale.js';
  import DriveAssets from './DriveAssets.svelte';
  import { settingsDialog } from './DriveDialogs.svelte';

  let { app }: { app: IntegrationHost } = $props();
  const { drive, driveSettings, session, assetLibrary } = $derived(app.studio);
  const routes = $derived(app.routes);
  /** What the My Drive section of Storage and sync shares with This browser. */
  const context = $derived<PersonalAssetContext>({
    active: app.dialog === 'storage',
    saved: assetLibrary.savedResources,
    keep: async (item) => {
      await assetLibrary.importCollection([item]);
    },
    useBrowser: () => app.closeDialog(),
    drag: () => {},
    endDrag: () => {},
  });
</script>

{#if drive?.library}
  <!-- Behind Home, Data or Review the design is hidden, so nothing here may insert into it. -->
  <DriveAssets
    {drive}
    library={drive.library}
    editor={app.editor}
    {context}
    canInsert={!routes.browsing && !routes.reviewing && !(routes.home && !routes.workingCopy)}
  />
  {#if driveSettings}
    <button disabled={drive.busy || !session.ready} onclick={() => (app.dialog = settingsDialog)}
      >{libraryText('Drive settings backup', 'Sauvegarde des paramètres Drive')}</button
    >
  {/if}
{:else}
  <p class="pending">
    {libraryText('Google Drive is disabled in this editor.', 'Google Drive est désactivé dans cet éditeur.')}
  </p>
{/if}

<style>
  /* The same rules as .pending in App.svelte, which styles the app's other notices. */
  .pending {
    margin: 0;
    padding: 0.9rem;
    color: var(--mb-text-muted);
    font-size: 0.8125rem;
  }
</style>
