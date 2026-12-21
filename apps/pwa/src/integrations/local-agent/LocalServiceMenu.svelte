<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { LocalAgent } from './local-agent.svelte.js';

  let { agent }: { agent: LocalAgent } = $props();
</script>

<button onclick={agent.openDialog}>Local service…</button>
