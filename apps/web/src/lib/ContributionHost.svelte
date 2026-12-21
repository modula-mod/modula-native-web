<script lang="ts">
  // Shell chrome for one downloaded RNW contribution surface. The caller
  // (apps/web/src/lib/contribution-mount.ts) resolves the manifest, the
  // effective grant and the account scope through the mount gate chain,
  // and builds the BridgeSession; this component only mounts the
  // sandboxed iframe and owns the states the contribution cannot be
  // trusted to show about itself. The chain's ports are not wired to a
  // real registry, installation, revocation or MPS-verdict source yet,
  // so no route renders this yet.
  import { onMount } from "svelte";
  import { mountContribution } from "../../../../packages/rn-host/src/iframe-host";
  import type { BridgeSession } from "../../../../packages/rn-host/src/bridge";
  import type { PlacementController } from "./contribution-placement.svelte";

  let {
    url,
    title,
    session,
    placement,
  }: {
    url: string;
    title: string;
    session: BridgeSession;
    placement?: PlacementController;
  } = $props();

  let container = $state<HTMLDivElement | undefined>(undefined);
  let failed = $state(false);
  let mounted: ReturnType<typeof mountContribution> | null = null;

  // The placement controller's state is plain (it must also run under
  // node:test); it is mirrored into runes here through its subscribe
  // seam so the surface below stays reactive.
  let placementClosed = $state(false);
  let placementHeight = $state<number | null>(null);

  onMount(() => {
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
    return () => {
      mounted?.teardown();
      mounted = null;
    };
  });

  $effect(() => {
    if (!placement) return;
    const sync = () => {
      placementClosed = placement.closed;
      placementHeight = placement.appliedHeight;
    };
    sync();
    return placement.subscribe(sync);
  });

  // A placement close tears the surface down through the same teardown
  // path as unmount; the session has already built the close reply and
  // the mounter defers teardown so the reply still reaches the iframe.
  $effect(() => {
    if (placementClosed && mounted) {
      mounted.teardown();
      mounted = null;
    }
  });
</script>

{#if failed}
  <div class="contribution-failed" role="alert">
    <p>{title} couldn’t start.</p>
    <p class="hint">It did not load, and this surface offers no way to close or retry it.</p>
  </div>
{:else}
  <div
    class="contribution-surface"
    bind:this={container}
    style:height={placementHeight != null ? `${placementHeight}px` : undefined}
  ></div>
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
