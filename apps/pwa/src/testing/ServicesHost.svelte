<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  A host for browser tests, mounted only in test mode with `?test-host=services`: it gives the editor services
  through `setStudioServices` and also passes one of them as a prop, which must win.
-->
<script lang="ts">
  import { LabelEditor, createEditorStore, defaultDocument, setStudioServices } from '@makersbrain/studio-editor';

  const editor = createEditorStore(defaultDocument());
  let chosen = $state('');
  setStudioServices({
    host: {
      onChooseData: () => (chosen = 'context'),
      persistData: false,
    },
  });
</script>

<LabelEditor {editor} initialTab="data" onChooseData={() => (chosen = 'prop')} />
<output aria-label="Data chooser">{chosen}</output>
