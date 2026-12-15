<script lang="ts">
  // Shell chrome for one downloaded RNW contribution surface. The caller
  // resolves the manifest, the effective grant and the account scope, and
  // builds the BridgeSession; this component only mounts the sandboxed
  // iframe and owns the states the contribution cannot be trusted to show
  // about itself. Nothing mounts a contribution that has not been through
  // the shell's installation and integrity gates — those are not in this
  // slice, so no route renders this yet.
  import { onMount } from "svelte";
  import { mountContribution } from "../../../../packages/rn-host/src/iframe-host";
  import type { BridgeSession } from "../../../../packages/rn-host/src/bridge";

  let {
    url,
    title,
    session,
  }: { url: string; title: string; session: BridgeSession } = $props();

  let container = $state<HTMLDivElement | undefined>(undefined);
  let failed = $state(false);

  onMount(() => {
    let mounted: ReturnType<typeof mountContribution> | null = null;
    if (!container) return;
    try {
      mounted = mountContribution(container, {
        url,
        title,
        session,
        onWatchdog: () => (failed = true),
      });
    } catch {
      // A same-origin or otherwise untrustworthy URL never mounts.
      failed = true;
    }
    return () => mounted?.teardown();
  });
</script>

{#if failed}
  <div class="contribution-failed" role="alert">
    <p>{title} couldn’t start.</p>
    <p class="hint">Your data is untouched. Close this and try again.</p>
  </div>
{:else}
  <div class="contribution-surface" bind:this={container}></div>
{/if}

<style>
  .contribution-surface {
    width: 100%;
    height: 100%;
    min-height: 320px;
  }
  .contribution-failed {
    padding: 24px;
  }
  .hint {
    opacity: 0.7;
  }
</style>
