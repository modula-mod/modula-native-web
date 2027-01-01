// The caller for one RNW contribution mount: it resolves the manifest,
// the effective grant and the account scope through the gate chain
// (packages/rn-host/src/mount-gate.ts), builds the BridgeSession, and
// returns a ready-to-render mount. It renders nothing and navigates
// nowhere -- no route mounts ContributionHost yet (gap 1 is a later
// slice), and until a real MPS-verdict port is wired, every real mount
// attempt refuses at the chain's mps-verdict step.
//
// Plain TypeScript, no Svelte, so node:test covers it with fake ports,
// matching the repo's existing pattern.
import {
  BridgeSession,
  type BridgeHandlers,
  type SettingsStorage,
} from "../../../../packages/rn-host/src/bridge";
import {
  createShellBackend,
  type ShellBackendOptions,
} from "../../../../packages/rn-host/src/backend";
import { localSettingsStorage } from "../../../../packages/rn-host/src/iframe-host";
import type { ModuleEnvironment } from "../../../../packages/rn-host/src/contract";
import {
  HOST_SUPPORTED_CAPABILITIES,
  resolveMount,
  type MountPorts,
  type MountRefusal,
  type RnwSurfaceKind,
} from "../../../../packages/rn-host/src/mount-gate";
import {
  createPlacementController,
  type PlacementController,
  type PlacementHost,
} from "./contribution-placement.svelte";

/** The slice of the shell session store (session.svelte.ts) the caller
 *  needs. The caller builds no second session mechanism. */
export interface SessionLike {
  snapshot: {
    status: "signed-out" | "restoring" | "signed-in";
    account: { accountId: string } | null;
  };
  authedFetch(
    path: string,
    init?: { method?: string; body?: string },
  ): Promise<unknown>;
  /** Current shell access token source, asked per request. The shell
   *  store does not expose one today, so a real mount passes no backend
   *  handler and records refuse honestly in the session -- never a stub
   *  that echoes. */
  getAccessToken?: () => string | null | Promise<string | null>;
  /** Raw fetch for the shell backend; defaults to the global fetch. */
  fetchFn?: ShellBackendOptions["fetchFn"];
}

export interface ContributionMountReady {
  url: string;
  title: string;
  session: BridgeSession;
  releaseKey: string;
  /** The named MPS-verdict source that passed this release, for honest
   *  labelling. */
  mpsVerdictSource: string;
  placement: PlacementController;
  /** Set when the contribution reports failure through the bridge
   *  (diagnostics.fail). ContributionHost.svelte's watchdog state is
   *  component-internal, so the caller keeps the same fact here for
   *  whoever owns the mount. */
  readonly failed: boolean;
}

export type ContributionMountOutcome =
  | { ok: true; ready: ContributionMountReady }
  | { ok: false; refusals: MountRefusal[] };

/** The opaque per-account scope for this session, or null when the
 *  status claims signed-in but no account identity is available -- an
 *  unscoped signed-in mount is a cross-account risk and refuses. The
 *  scope is derived from the signed-in account, stays host-side, and is
 *  never placed in the ModuleContext. Signed-out mounts use the fixed
 *  scope "signed-out", which can never alias a real account's scope. */
function scopeFor(session: SessionLike): string | null {
  const { status, account } = session.snapshot;
  if (status !== "signed-in") return "signed-out";
  if (!account || typeof account.accountId !== "string" || account.accountId.length === 0) {
    return null;
  }
  return `account-${account.accountId}`;
}

const defaultFetch: ShellBackendOptions["fetchFn"] = (input, init) =>
  fetch(input, init);

export async function prepareContributionMount(input: {
  productId: string;
  kind: RnwSurfaceKind;
  title: string;
  url: string;
  initialPath?: string | null;
  ports: Partial<MountPorts>;
  placementHost: PlacementHost;
  environment: ModuleEnvironment;
  session: SessionLike;
  /** Tests stand a fake storage in for the real one; production takes
   *  the merged localSettingsStorage() from iframe-host.ts. */
  settingsStorage?: SettingsStorage;
}): Promise<ContributionMountOutcome> {
  const accountScope = scopeFor(input.session);
  if (accountScope === null) {
    return {
      ok: false,
      refusals: [
        {
          step: "installation",
          code: "RNW-MOUNT-002",
          path: "installation",
          message: "The signed-in account could not be scoped for a mount.",
        },
      ],
    };
  }
  const signedIn = input.session.snapshot.status === "signed-in";

  const resolved = await resolveMount(
    { productId: input.productId, kind: input.kind, accountScope },
    input.ports,
    Object.keys(HOST_SUPPORTED_CAPABILITIES),
  );
  if (!resolved.ok) {
    // The caller adds no codes and swallows none.
    return { ok: false, refusals: resolved.refusals };
  }
  const mount = resolved.mount;

  const placement = createPlacementController(input.placementHost);
  let failed = false;
  const handlers: BridgeHandlers = {
    ...placement.handlers,
    // No route wiring is in scope: a destination the shell cannot show
    // answers false, never true-and-nowhere.
    onNavigate: () => false,
    onFail: () => {
      failed = true;
    },
    onLog: (level, code) => {
      if (level === "error") console.error(code);
      else if (level === "warning") console.warn(code);
      else console.info(code);
    },
    settingsStorage: input.settingsStorage ?? localSettingsStorage(),
    // True only while the shell session's account still equals the
    // account this mount was resolved for (scope compared, not object
    // identity).
    isAccountCurrent: () => scopeFor(input.session) === accountScope,
  };
  // The backend exists only when the shell can supply a token source.
  if (input.session.getAccessToken) {
    handlers.backend = createShellBackend({
      fetchFn: input.session.fetchFn ?? defaultFetch,
      getAccessToken: input.session.getAccessToken,
    });
  }

  let session: BridgeSession;
  try {
    session = new BridgeSession({
      moduleID: mount.moduleID,
      collections: mount.collections,
      grantedCapabilities: mount.grantedCapabilities,
      accountScope,
      signedIn,
      environment: input.environment,
      // Passed only when the effective grant contains identity.userID;
      // the session itself nulls it unless granted.
      userID: mount.grantedCapabilities.includes("identity.userID")
        ? (input.session.snapshot.account?.accountId ?? null)
        : null,
      initialPath: input.initialPath ?? null,
      handlers,
    });
  } catch {
    return {
      ok: false,
      refusals: [
        {
          step: "effective-grant",
          code: "RNW-MOUNT-008",
          path: "session",
          message: "The shell could not build a session for this mount.",
        },
      ],
    };
  }

  return {
    ok: true,
    ready: {
      url: input.url,
      title: input.title,
      session,
      releaseKey: mount.releaseKey,
      mpsVerdictSource: mount.mpsVerdictSource,
      placement,
      get failed() {
        return failed;
      },
    },
  };
}
