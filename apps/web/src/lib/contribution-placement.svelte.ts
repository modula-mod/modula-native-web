// Placement state and handlers for one mounted RNW contribution
// surface (gap 3). This file owns the placement state
// ContributionHost.svelte renders, and exposes the plain handlers the
// caller (contribution-mount.ts) puts in BridgeHandlers.
//
// The state itself is plain closure state with a subscribe seam, not
// $state: this module must also execute under the repo's node:test
// runner (tsx), which does not compile runes -- $state is not defined
// there (verified empirically against this worktree's toolchain). The
// component mirrors the state into its own runes through subscribe(),
// so the rendered surface stays reactive in the real app.
//
// Every handler is real or honestly answers that it did nothing: close
// closes through the placement host exactly once, resize returns the
// height the placement actually applied (never the request echoed back),
// and share is the shell's own sheet via webShareHandler -- text alone,
// false where no sheet exists, never a clipboard pretend.
import { webShareHandler } from "../../../../packages/rn-host/src/iframe-host";
import type { BridgeHandlers } from "../../../../packages/rn-host/src/bridge";

export interface PlacementHost {
  /** The shell placement (tab / panel / module surface) asks to close
   *  this surface. Supplied by whatever shell surface hosts the mount;
   *  in this slice the only supplier is ContributionHost.svelte's
   *  owner -- there is no route yet. */
  requestClose(): void;
  /** Apply a height to the surface's container; returns the height
   *  actually applied after the placement's own min/max clamping, or
   *  null when this placement does not resize. */
  applyHeight(height: number): number | null;
}

export interface PlacementController {
  handlers: Pick<BridgeHandlers, "onClose" | "onResizeRequest" | "onShare">;
  readonly closed: boolean;
  readonly appliedHeight: number | null;
  /** Notified after closed or appliedHeight changes; returns the
   *  unsubscribe. ContributionHost.svelte mirrors the state into its
   *  own runes through this seam (see the file header). */
  subscribe(listener: () => void): () => void;
}

export function createPlacementController(
  host: PlacementHost,
  /** Injectable seam of webShareHandler, for tests. The handler is
   *  webShareHandler itself, never a re-implementation. */
  share?: Parameters<typeof webShareHandler>[0],
): PlacementController {
  let closed = false;
  let appliedHeight: number | null = null;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const onClose = (): void => {
    // The session builds the close reply before invoking this and the
    // mounter defers teardown, so the reply still reaches the iframe;
    // the controller tears nothing down itself. Repeat calls are no-ops.
    if (closed) return;
    closed = true;
    host.requestClose();
    notify();
  };

  const onResizeRequest = (height: number): number | null => {
    if (typeof height !== "number" || !Number.isFinite(height) || height <= 0) {
      return null;
    }
    const applied = host.applyHeight(height);
    appliedHeight = applied;
    notify();
    return applied;
  };

  return {
    handlers: {
      onClose,
      onResizeRequest,
      onShare: webShareHandler(share),
    },
    get closed() {
      return closed;
    },
    get appliedHeight() {
      return appliedHeight;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
