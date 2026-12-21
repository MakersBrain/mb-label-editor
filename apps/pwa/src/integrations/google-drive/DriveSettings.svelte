<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { type EditorPreferences } from '@makersbrain/studio-editor';
  import { libraryText as tr } from '../../locale.js';
  import { driveMessage, DriveExpired, type GoogleDriveService } from './index.js';
  import { requireConfirmation } from './folders.js';
  import { settingsStore, type Snapshot, type Verified } from './settings.js';
  import type { DriveSession } from './session.svelte.js';
  import type { Account, StorageFile } from './storage.js';
  let {
    drive,
    service,
    preferences,
    apply,
  }: {
    drive: DriveSession;
    service: GoogleDriveService;
    preferences: () => EditorPreferences;
    apply: (value: EditorPreferences) => Promise<void>;
  } = $props();
  const controller = new AbortController();
  const store = untrack(() => settingsStore(service, drive, controller.signal));
  let account = $state.raw<Account>();
  let list = $state.raw<StorageFile[]>([]);
  let preview = $state.raw<Snapshot>();
  let verified = $state.raw<Verified>();
  let busy = $state(false);
  let error = $state(false);
  let status = $state('');
  let view = $state(true);
  let theme = $state(true);
  let sheet = $state(false);
  let favorites = $state(false);
  let remove = $state<string[]>([]);
  let rollback = $state.raw<EditorPreferences>();
  const describe = (file: StorageFile) => new Date(file.modifiedTime!).toLocaleString() + ' · ' + file.size + ' B';
  const unsubscribe = untrack(() =>
    service.onExpired?.(() => {
      account = undefined;
      list = [];
      preview = undefined;
      verified = undefined;
      remove = [];
      error = true;
      status = driveMessage(new DriveExpired());
    }),
  );
  onDestroy(() => {
    unsubscribe?.();
    controller.abort();
    service.disconnect();
  });
  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    status = '';
    error = false;
    try {
      await work();
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      error = true;
      status = driveMessage(reason);
    } finally {
      busy = false;
    }
  }
  function connect() {
    return run(async () => {
      account = await store.connect();
      list = await store.list();
    });
  }
  function backup() {
    return run(async () => {
      verified = undefined;
      remove = [];
      preview = undefined;
      verified = await store.backup(preferences());
      status = tr('Backup verified.', 'Sauvegarde vérifiée.');
      list = await store.list();
    });
  }
  function cleanup() {
    return run(async () => {
      if (!verified || !remove.length) return;
      const chosen = verified.older.filter((item) => remove.includes(item.id));
      requireConfirmation(
        tr(
          'Permanently delete these settings backups? This cannot be undone.',
          'Supprimer définitivement ces sauvegardes ? Cette action est irréversible.',
        ) +
          '\n' +
          chosen.map((item) => describe(item) + ' · ' + item.id).join('\n'),
      );
      const proof = verified;
      verified = undefined;
      await store.remove(proof, remove);
      list = await store.list();
      status = tr('Selected backups deleted.', 'Sauvegardes sélectionnées supprimées.');
    });
  }
  function read(file: StorageFile) {
    return run(async () => {
      preview = undefined;
      preview = await store.read(file);
      theme = view = true;
      sheet = favorites = false;
    });
  }
  function restore() {
    return run(async () => {
      const snapshot = preview;
      if (!snapshot) return;
      const user = await store.check();
      const p = snapshot.preferences;
      const before = preferences();
      const next = { ...before };
      if (theme) next.theme = p.theme;
      if (view)
        Object.assign(next, {
          gridSize: p.gridSize,
          showGrid: p.showGrid,
          showRulers: p.showRulers,
          snapping: p.snapping,
        });
      if (sheet && p.sheet) next.sheet = p.sheet;
      rollback = before;
      await apply(next);
      controller.signal.throwIfAborted();
      status = tr('Settings restored.', 'Paramètres restaurés.');
      if (favorites && snapshot.favorites) {
        const skipped = drive.library?.restoreFavorites(user, snapshot.favorites.libraryId, snapshot.favorites.files);
        status +=
          skipped === undefined
            ? tr(
                ' Favorites will be merged when you reconnect this library.',
                ' Les favoris seront fusionnés à la reconnexion de cette bibliothèque.',
              )
            : tr(' Unavailable favorites skipped: ', ' Favoris indisponibles ignorés : ') + skipped;
      }
      preview = undefined;
    });
  }
</script>

<p>
  {tr(
    'Back up the theme, grid, rulers, snapping, sheet layout and current Drive favorites. Printer settings, labels and records stay on this device.',
    'Sauvegardez le thème, la grille, les règles, le magnétisme, la mise en page et les favoris Drive. Les réglages de l’imprimante, étiquettes et données restent sur cet appareil.',
  )}
</p>
<p>
  {tr(
    'This uses a separate permission for private app data. Clearing app data in Drive removes backups.',
    'Une autorisation distincte est requise pour les données privées de l’application. Les effacer dans Drive supprime les sauvegardes.',
  )}
</p>
{#if busy}<p role="status">{tr('Working…', 'En cours…')}</p>{/if}
{#if status}<p role={error ? 'alert' : 'status'}>{status}</p>{/if}
<fieldset disabled={busy}>
  {#if !account}
    <button class="primary" onclick={connect}>{tr('Connect settings backup', 'Connecter la sauvegarde')}</button>
  {:else}
    <strong>{account.emailAddress || account.displayName || 'Google Drive'}</strong>
    <div class="row">
      <button class="primary" onclick={backup}>{tr('Back up settings', 'Sauvegarder les paramètres')}</button>
      <button
        onclick={() =>
          run(async () => {
            list = await store.list();
          })}>{tr('Refresh', 'Actualiser')}</button
      >
    </div>
    {#if verified?.older.length}
      <h3>{tr('More than ten backups', 'Plus de dix sauvegardes')}</h3>
      <p>
        {tr(
          'Select older backups for permanent deletion, or keep them all.',
          'Sélectionnez les anciennes sauvegardes à supprimer définitivement ou conservez-les toutes.',
        )}
      </p>
      {#each verified.older as file (file.id)}
        <label><input type="checkbox" value={file.id} bind:group={remove} />{describe(file)} · {file.id}</label>
      {/each}
      <div class="row">
        <button disabled={!remove.length} onclick={cleanup}
          >{tr('Delete selected backups', 'Supprimer les sauvegardes sélectionnées')}</button
        >
        <button onclick={() => (verified = undefined)}>{tr('Keep all', 'Tout conserver')}</button>
      </div>
    {/if}
    <h3>{tr('Restore settings', 'Restaurer les paramètres')}</h3>
    {#if preview}
      {@const prefs = preview.preferences}
      <strong>{new Date(preview.createdAt).toLocaleString()}</strong>
      <label><input type="checkbox" bind:checked={theme} />{tr('Theme', 'Thème')} · {prefs.theme}</label>
      <label
        ><input type="checkbox" bind:checked={view} />{tr('Grid', 'Grille')} · {prefs.gridSize} mm · {prefs.showGrid
          ? tr('visible', 'visible')
          : tr('hidden', 'masquée')} ·
        {tr('Rulers', 'Règles')}
        {prefs.showRulers ? tr('on', 'oui') : tr('off', 'non')} · {tr('Snapping', 'Magnétisme')}
        {prefs.snapping ? tr('on', 'oui') : tr('off', 'non')}</label
      >
      {#if prefs.sheet}<label
          ><input type="checkbox" bind:checked={sheet} />{tr('Sheet', 'Feuille')} · {prefs.sheet.layoutId} · {prefs
            .sheet.fillOrder}</label
        >{/if}
      {#if preview.favorites}<label
          ><input type="checkbox" bind:checked={favorites} />{tr(
            'Merge Drive favorites',
            'Fusionner les favoris Drive',
          )} · {preview.favorites.files.length}</label
        >{/if}
      <div class="row">
        <button disabled={!view && !theme && !sheet && !favorites} onclick={restore}
          >{tr('Apply selected settings', 'Appliquer la sélection')}</button
        >
        <button onclick={() => (preview = undefined)}>{tr('Cancel', 'Annuler')}</button>
      </div>
    {:else}
      {#each list as file (file.id)}
        <button onclick={() => read(file)}>{tr('Preview', 'Aperçu')} · {describe(file)}</button>
      {:else}<p>{tr('No backups yet.', 'Aucune sauvegarde.')}</p>{/each}
    {/if}
    {#if rollback}<button
        onclick={() =>
          run(async () => {
            await apply(rollback!);
            rollback = undefined;
            status = tr('Local preferences restored.', 'Préférences locales rétablies.');
          })}>{tr('Undo preference changes', 'Annuler les modifications des préférences')}</button
      >{/if}
  {/if}
</fieldset>

<style>
  fieldset {
    display: grid;
    gap: 0.6rem;
    min-width: 0;
    padding: 0;
    border: 0;
  }
  label,
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  p {
    line-height: 1.45;
  }
  h3 {
    margin: 0.5rem 0 0;
  }
  label,
  button {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  [role='alert'] {
    color: var(--mble-danger);
  }
</style>
