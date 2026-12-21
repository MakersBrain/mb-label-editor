<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { BrandLockup } from '@makersbrain/ui/svelte';
  import { LabelEditor, createEditorStore, setStudioServices } from '@makersbrain/studio-editor';
  import { tr } from '../../locale.js';
  import type { BrowserSdk } from '@makersbrain/studio-editor/engine';
  import { loadPrinterSdk } from '../../app/printer-sdk.js';
  import { editLabelServices } from './edit-services.js';
  import type { SheetDraft } from './editing.js';
  import { invalidMediaMessage, validMedia } from './preview.js';

  let { draft, onClose }: { draft: SheetDraft; onClose: (result?: SheetDraft) => void } = $props();
  // The standalone editor's recovery and autosave session must never own Sheets data.
  const editor = createEditorStore(untrack(() => structuredClone(draft.document)));
  let sdk = $state.raw<BrowserSdk>();
  setStudioServices(editLabelServices(() => sdk));
  const count = $derived(editor.document.template?.records.length ?? 0);
  const quantity = $derived(editor.document.template?.fields.includes(draft.quantity));
  const problem = $derived(
    !validMedia(editor.document)
      ? invalidMediaMessage()
      : count < 1 || count > 100
        ? tr('Use 1 to 100 data rows.', 'Utilisez de 1 à 100 lignes de données.')
        : '',
  );
  onMount(() => {
    void loadPrinterSdk()
      .then((loaded) => (sdk = loaded))
      .catch(() => {});
  });
</script>

<div class="workspace">
  <LabelEditor
    {editor}
    initialTab="data"
    saveState={tr('Sheets copy · Autosave off', 'Copie Sheets · Sans sauvegarde automatique')}
  >
    {#snippet brand()}<BrandLockup product={'Studio'} />{/snippet}
    {#snippet sidebar()}
      <p>
        {tr('Return to review to print or export the batch.', 'Revenez à l’aperçu pour imprimer ou exporter le lot.')}
      </p>
    {/snippet}
  </LabelEditor>
  <footer>
    <span role="status">
      {problem ||
        (quantity
          ? tr(
              `“${draft.quantity}” sets each row’s quantity. Edits stay in this tab.`,
              `« ${draft.quantity} » indique la quantité par ligne. Modifications limitées à cet onglet.`,
            )
          : tr(
              'One label per row. Edits stay in this tab.',
              'Une étiquette par ligne. Modifications limitées à cet onglet.',
            ))}
    </span>
    <button onclick={() => onClose()}>{tr('Cancel', 'Annuler')}</button>
    <button class="apply" disabled={!!problem} onclick={() => onClose({ ...draft, document: editor.document })}>
      {tr('Review changes', 'Vérifier les modifications')}
    </button>
  </footer>
</div>

<style>
  .workspace {
    display: grid;
    height: 100dvh;
    grid-template-rows: minmax(0, 1fr) auto;
    grid-template-columns: minmax(0, 1fr);
  }
  footer {
    display: flex;
    gap: 0.6rem;
    flex-wrap: wrap;
    align-items: center;
    justify-content: end;
    padding: 0.6rem 1rem;
    border-top: var(--mb-border);
    background: var(--mb-surface);
  }
  span {
    margin-right: auto;
    color: var(--mb-text-muted);
  }
  button {
    font: inherit;
    color: var(--mb-text);
    padding: 0.5rem 0.75rem;
    background: var(--mb-surface);
    border: 1px solid var(--mb-line-strong);
    border-radius: var(--mb-radius-md);
  }
  button:enabled {
    cursor: pointer;
  }
  .apply:enabled {
    color: var(--mb-text-on-accent);
    background: var(--mb-accent);
  }
</style>
