<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { LocalAgent } from './local-agent.svelte.js';

  let { agent }: { agent: LocalAgent } = $props();
</script>

<label
  >Local API token<input
    class="token"
    type="password"
    bind:value={agent.token}
    onchange={agent.storeToken}
    placeholder="Token"
    aria-label="Local service token"
  /></label
>

<style>
  .token {
    width: 8rem;
  }
</style>
