<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { untrack } from 'svelte';
  import type { ExternalResourceSettings } from '@makersbrain/studio-editor';

  /**
   * Storage and sync: where assets come from. The MakersBrain library's catalog server (URL and a token kept
   * for this tab only), the other external sources, and My Drive, which the host renders.
   */
  interface Props {
    settings: Pick<ExternalResourceSettings, 'catalogServer' | 'setCatalogServer'>;
    /** Called after the catalog server changed, so the host can rebuild its sources. */
    onChange: () => void;
    onExternalSources?: () => void;
    driveSection?: Snippet;
  }
  let { settings, onChange, onExternalSources, driveSection }: Props = $props();
  const initial = untrack(() => settings.catalogServer());
  let url = $state(initial?.url ?? '');
  let enabled = $state(initial?.enabled ?? true);
  let token = $state('');
  let hasToken = $state(initial?.hasToken ?? false);
  let status = $state('');
  let failed = $state(false);

  function save(event: SubmitEvent) {
    event.preventDefault();
    failed = false;
    try {
      const address = new URL(url.trim());
      if (address.protocol !== 'https:' && address.protocol !== 'http:') throw new Error('Use an http or https URL.');
      const hadToken = hasToken;
      // A changed URL drops the old token (setCatalogServer), so it is never sent to the new host.
      settings.setCatalogServer({ url: url.trim(), enabled, ...(token ? { token } : {}) });
      token = '';
      hasToken = settings.catalogServer()?.hasToken ?? false;
      url = settings.catalogServer()?.url ?? url.trim();
      status = !enabled
        ? 'MakersBrain library turned off.'
        : hadToken && !hasToken
          ? 'MakersBrain library server saved. The token was cleared because the server changed; enter it again.'
          : 'MakersBrain library server saved.';
      onChange();
    } catch (error) {
      failed = true;
      status = error instanceof TypeError ? 'Enter a valid server URL.' : String((error as Error).message ?? error);
    }
  }
  function forget() {
    settings.setCatalogServer({ url: settings.catalogServer()?.url ?? url.trim(), token: '' });
    hasToken = false;
    status = 'Token forgotten.';
    onChange();
  }
</script>

<div class="storage-sync">
  <section aria-labelledby="storage-library">
    <h3 id="storage-library">MakersBrain library</h3>
    <p class="hint">
      The catalog server behind the MakersBrain library in Assets. The token is kept for this tab only and never saved.
    </p>
    <form onsubmit={save}>
      <label>Server URL<input type="url" required bind:value={url} spellcheck="false" autocomplete="off" /></label>
      <label
        >Access token<input
          type="password"
          bind:value={token}
          autocomplete="off"
          placeholder={hasToken ? 'Set for this tab' : 'Optional'}
        /></label
      >
      <label class="check"><input type="checkbox" bind:checked={enabled} />Search the MakersBrain library</label>
      <div class="row">
        <button type="submit" class="primary">Save server</button>
        {#if hasToken}<button type="button" onclick={forget}>Forget token</button>{/if}
      </div>
    </form>
    {#if status}<p role={failed ? 'alert' : 'status'} class:failed>{status}</p>{/if}
  </section>
  {#if onExternalSources}
    <section aria-labelledby="storage-external">
      <h3 id="storage-external">External sources</h3>
      <p class="hint">Other catalog connections appear in Assets under External sources.</p>
      <div class="row"><button type="button" onclick={onExternalSources}>Manage external sources…</button></div>
    </section>
  {/if}
  {#if driveSection}
    <section aria-labelledby="storage-drive">
      <h3 id="storage-drive">My Drive</h3>
      {@render driveSection()}
    </section>
  {/if}
</div>

<style>
  .storage-sync {
    display: grid;
    gap: 1.25rem;
  }
  section,
  form {
    display: grid;
    gap: 0.5rem;
    min-width: 0;
  }
  h3 {
    margin: 0;
    font-size: var(--mble-text-h4);
  }
  label {
    display: grid;
    gap: 0.25rem;
  }
  label.check {
    display: flex;
    gap: 0.4rem;
    align-items: center;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .hint,
  p {
    margin: 0;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
  }
  p.failed {
    color: var(--mble-danger);
  }
</style>
