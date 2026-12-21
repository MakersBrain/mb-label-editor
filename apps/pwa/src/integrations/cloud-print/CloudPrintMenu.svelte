<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { CloudPrint } from './cloud-print.svelte.js';

  let { cloud }: { cloud: CloudPrint } = $props();
</script>

<button onclick={cloud.openDialog}>Cloud printers…</button>
{#if cloud.route}<button onclick={cloud.end}>End cloud session</button>{/if}
