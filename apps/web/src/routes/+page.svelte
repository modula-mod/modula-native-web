<script lang="ts">
  import PlatformHome from "../lib/PlatformHome.svelte";
  import Workbench from "./signing/+page.svelte";
  import { signingSite } from "../lib/studio.svelte";
</script>

{#if signingSite}
  <Workbench />
{:else}
  <PlatformHome />
{/if}
