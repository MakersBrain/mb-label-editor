<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script module lang="ts">
  /** The Local service dialog, as the app's `dialog` names it. */
  export const serviceDialog = 'service';
</script>

<script lang="ts">
  import { LocalServicePanel, Modal } from '@makersbrain/studio-editor';
  import type { IntegrationHost } from '../../app/integrations.svelte.js';
  import type { LocalAgent } from './local-agent.svelte.js';

  let { app, agent }: { app: IntegrationHost; agent: LocalAgent } = $props();
</script>

<Modal open={app.dialog === serviceDialog} title="Local service" onClose={() => (app.dialog = '')}
  ><LocalServicePanel
    title=""
    route={agent.route}
    onToken={agent.acceptToken}
    onConnection={agent.acceptConnection}
    selectedId={agent.connectionId}
    paired={!!agent.token}
    active={app.dialog === serviceDialog}
  /></Modal
>
