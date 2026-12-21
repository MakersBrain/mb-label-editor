<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { createAssetPlacement } from '../../sources/asset-placement.js';
  import type { createAssetLibrary } from '../assets/asset-library.svelte.js';
  import { downloadBytes } from '../../formats/browser-files.js';
  import type { CatalogueAsset } from '../../sources/catalogue.js';
  import type { EditorStore } from '../store.svelte.js';
  import type { PrinterSdk } from '../../engine/sdk-types.js';

  /** Imports a file from the device into the label and into This browser, beside the Assets chooser. */
  interface Props {
    editor: EditorStore;
    sdk?: PrinterSdk;
    library: Pick<
      ReturnType<typeof createAssetLibrary>,
      'remember' | 'saveResource' | 'importCollection' | 'privateAssets'
    >;
    /** Called after an import changed what This browser holds. */
    onImported?: () => void;
  }
  let { editor, sdk, library, onImported }: Props = $props();
  let status = $state('');
  let open = $state(false);
  let imageProfile = $state<'photo' | 'logo' | 'line-art'>('photo');
  const placement = createAssetPlacement({
    get editor() {
      return editor;
    },
    get sdk() {
      return sdk;
    },
    provider: undefined,
    get profile() {
      return imageProfile;
    },
    get library() {
      return library;
    },
    status: (value) => {
      status = value;
    },
    refresh: async () => {},
  });
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
  async function take(event: Event, work: (file: File) => Promise<void>) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      await work(file);
      onImported?.();
    } catch (error) {
      status = message(error);
    }
  }
  const asset = (event: Event) => take(event, (file) => placement.asset(file));
  const font = (event: Event) =>
    take(event, async (file) => {
      await placement.font(file);
      status = `Added ${file.name}`;
    });
  const collection = (event: Event) =>
    take(event, async (file) => {
      const value = JSON.parse(await file.text()) as CatalogueAsset[] | { assets: CatalogueAsset[] };
      const imported = await library.importCollection(value);
      status = `Persisted ${imported.length} private assets locally.`;
    });
  function exportCollection() {
    downloadBytes(new TextEncoder().encode(JSON.stringify({ version: 1, assets: library.privateAssets }, null, 2)), {
      filename: 'private-assets.mb-assets',
      mimeType: 'application/json',
    });
  }
</script>

<div class="asset-import">
  <details bind:open>
    <summary>Import files</summary>
    <div class="actions">
      <label class="upload"
        >Image/SVG/PDF<input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/svg+xml,.svg,.webp,application/pdf"
          onchange={asset}
        /></label
      >
      <label class="upload">Font<input type="file" accept=".woff,.woff2,.ttf,.otf,.ttc" onchange={font} /></label>
      <label class="upload"
        >Private .mb-assets<input type="file" accept=".mb-assets,application/json" onchange={collection} /></label
      >
      <button type="button" onclick={exportCollection} disabled={!library.privateAssets.length}
        >Export private collection</button
      >
    </div>
    <label class="render-profile"
      >Image rendering for imports<select bind:value={imageProfile}
        ><option value="photo">Photo · smooth tones</option><option value="logo">Logo · crisp ordered dots</option
        ><option value="line-art">Line art · solid black/white</option></select
      ><small
        >The original stays intact. Rendering happens at the selected printer's {editor.document.media.dpi} dpi and can be
        changed later in Properties.</small
      ></label
    >
  </details>
  {#if status}<p class="import-status" role="status">{status}</p>{/if}
</div>

<style>
  .asset-import {
    padding-top: 0.5rem;
    border-top: 1px solid var(--mble-border);
    font-size: var(--mble-text-small);
  }
  summary {
    font-weight: 600;
    cursor: pointer;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin: 0.5rem 0;
  }
  .upload {
    position: relative;
    padding: 0.3rem 0.6rem;
    border: 1px solid var(--mble-border-strong);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface);
    cursor: pointer;
  }
  .upload input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .render-profile {
    display: grid;
    gap: 0.25rem;
  }
  .render-profile small,
  .import-status {
    margin: 0;
    color: var(--mble-text-muted);
  }
</style>
