// The gap 1 route's non-visual logic, exercised through
// apps/web/src/lib/contribution-diagnostic.ts and the merged caller and
// gate chain: the dev fixture is built by a fake fetch serving known
// bundle bytes, and every test is a way the fixture could claim more
// than it proved -- a production mount, a relabelled verdict, a widened
// grant -- or refuse something honest. Nothing here fetches for real,
// installs, or mounts an iframe.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  DIAGNOSTIC_PRODUCT_ID,
  DIAGNOSTIC_VERDICT_SOURCE,
  buildDiagnosticFixture,
  diagnosticMountConfig,
  diagnosticPlacementHost,
  diagnosticPorts,
  fetchDiagnosticFixture,
  moduleEnvironmentFrom,
  type DiagnosticFixture,
} from "../apps/web/src/lib/contribution-diagnostic";
import {
  prepareContributionMount,
  type SessionLike,
} from "../apps/web/src/lib/contribution-mount";
import { createPlacementController } from "../apps/web/src/lib/contribution-placement.svelte";
import {
  HOST_SUPPORTED_CAPABILITIES,
  resolveMount,
  type MountGateResult,
  type MountPorts,
} from "../packages/rn-host/src/mount-gate";
import { validateRnwArtifact } from "../packages/rn-host/src/artifact-gate";
import type { BridgeSession, SettingsStorage } from "../packages/rn-host/src/bridge";
import type { ModuleEnvironment } from "../packages/rn-host/src/contract";

// --- Fakes ---------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Manifest = Record<string, any>;

const sha = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const BUNDLE_JS =
  'AppRegistry.registerComponent("ModulaContributionRoot", () => Diagnostic);\n';
const INDEX_HTML =
  '<!doctype html><html><head><meta charset="utf-8">' +
  '<script type="module" crossorigin src="/assets/index-test.js"></script>' +
  '</head><body><div id="root"></div></body></html>';

function fakeFetch(bundle: string = BUNDLE_JS) {
  const calls: string[] = [];
  const fetchFn = async (url: string): Promise<Response> => {
    calls.push(url);
    if (url === "http://localhost:5174/") {
      return new Response(INDEX_HTML, { status: 200 });
    }
    if (url === "http://localhost:5174/assets/index-test.js") {
      return new Response(bundle, { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchFn, calls };
}

const HOST_SUPPORTED = Object.keys(HOST_SUPPORTED_CAPABILITIES);
const REQUEST = {
  productId: DIAGNOSTIC_PRODUCT_ID,
  kind: "module" as const,
  accountScope: "account-acct-1",
};
const ENVIRONMENT: ModuleEnvironment = {
  colorScheme: "light",
  oled: false,
  accent: "#369caa",
  reduceMotion: false,
  textScale: 1,
};

function codes(result: MountGateResult): string[] {
  assert.equal(result.ok, false, "expected a refusal");
  return result.ok ? [] : result.refusals.map((r) => r.code);
}

interface FakeSessionState {
  status: "signed-out" | "restoring" | "signed-in";
  account: { accountId: string } | null;
}

function fakeSession(
  state: FakeSessionState,
  extra: Partial<SessionLike> = {},
): SessionLike {
  return {
    get snapshot() {
      return state;
    },
    authedFetch: async () => ({}),
    ...extra,
  };
}

function fakePlacementHost() {
  const host = {
    closes: 0,
    requestClose() {
      host.closes += 1;
    },
    applyHeight: (_height: number): number | null => null,
  };
  return host;
}

function memorySettings(): SettingsStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    read: (k) => map.get(k) ?? null,
    write: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
  };
}

const wire = (session: BridgeSession, action: string, params: unknown = {}) =>
  JSON.stringify({
    version: "0.1.0",
    moduleID: DIAGNOSTIC_PRODUCT_ID,
    surfaceToken: session.surfaceToken,
    action,
    params,
  });

async function devConfig(bundle?: string) {
  const { fetchFn } = fakeFetch(bundle);
  const config = diagnosticMountConfig({ dev: true, fetchFn });
  assert.ok(!("unavailable" in config), "dev config must be available");
  if ("unavailable" in config) throw new Error("unreachable");
  return config;
}

async function prepareOk(
  config: Awaited<ReturnType<typeof devConfig>>,
  overrides: {
    session?: SessionLike;
    settingsStorage?: SettingsStorage;
  } = {},
) {
  const outcome = await prepareContributionMount({
    productId: config.productId,
    kind: "module",
    title: config.title,
    url: config.url,
    ports: config.ports,
    placementHost: fakePlacementHost(),
    environment: ENVIRONMENT,
    session:
      overrides.session ??
      fakeSession({ status: "signed-in", account: { accountId: "acct-1" } }),
    settingsStorage: overrides.settingsStorage ?? memorySettings(),
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  if (!outcome.ok) throw new Error("unreachable");
  return outcome.ready;
}

// --- The ten tests, in the spec's order -----------------------------------

test("1. production mode is unavailable: no URL, no ports, the caller is never invoked", () => {
  const off = diagnosticMountConfig({ dev: false });
  assert.ok("unavailable" in off);
  if ("unavailable" in off) {
    assert.match(off.unavailable, /development build/);
    assert.ok(!("url" in off), "no URL in the unavailable outcome");
    assert.ok(!("ports" in off), "no ports in the unavailable outcome");
  }
  // The test runner is not a Vite dev build either: with no override,
  // import.meta.env.DEV is unset and the config takes the production
  // shape. The route's only input in that mode is this outcome, so the
  // caller cannot be invoked from it.
  const byDefault = diagnosticMountConfig();
  assert.ok("unavailable" in byDefault);
});

test("2. dev fixture passes the real chain: release key, collections, frozen grants", async () => {
  const config = await devConfig();
  assert.equal(config.productId, DIAGNOSTIC_PRODUCT_ID);
  assert.equal(config.url, "http://localhost:5174/");

  const resolved = await resolveMount(REQUEST, config.ports, HOST_SUPPORTED);
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  if (!resolved.ok) return;
  assert.deepEqual(resolved.mount.collections, ["note"]);
  assert.deepEqual(resolved.mount.grantedCapabilities, [
    "diagnostics.log",
    "function.invoke",
    "records.query",
    "settings.own",
    "share.host",
    "surface.close",
    "surface.resizeRequest",
  ]);
  assert.ok(Object.isFrozen(resolved.mount.grantedCapabilities));
  assert.ok(Object.isFrozen(resolved.mount.collections));
  const expectedReleaseKey = `${DIAGNOSTIC_PRODUCT_ID}@${resolved.mount.artifact.frontendSha256}`;
  assert.equal(resolved.mount.releaseKey, expectedReleaseKey);

  const ready = await prepareOk(config);
  assert.equal(ready.releaseKey, expectedReleaseKey);
  assert.equal(ready.session.context().moduleID, DIAGNOSTIC_PRODUCT_ID);
  // The built session carries the grants behaviourally: settings.own is
  // granted and wired to the caller's storage.
  const set = JSON.parse(
    await ready.session.handle(
      wire(ready.session, "settings.own", { operation: "set", values: { count: 2 } }),
    ),
  );
  assert.deepEqual(set.data, { count: 2 });
  const get = JSON.parse(
    await ready.session.handle(wire(ready.session, "settings.own", { operation: "get" })),
  );
  assert.deepEqual(get.data, { count: 2 });
});

test("3. verdict honesty: the dev source string, bound to the descriptor and bundle bytes", async () => {
  const { fetchFn } = fakeFetch();
  const fixture = await fetchDiagnosticFixture(fetchFn);
  assert.ok(fixture);
  const ports = diagnosticPorts(async () => fixture);

  const resolved = await resolveMount(REQUEST, ports, HOST_SUPPORTED);
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  if (!resolved.ok) return;
  assert.equal(resolved.mount.mpsVerdictSource, DIAGNOSTIC_VERDICT_SOURCE);
  assert.equal(
    DIAGNOSTIC_VERDICT_SOURCE,
    "dev-fixture (self-attested, not an MPS review)",
  );

  // The source string reaches the page unchanged, through the caller.
  const config = await devConfig();
  const ready = await prepareOk(config);
  assert.equal(ready.mpsVerdictSource, DIAGNOSTIC_VERDICT_SOURCE);

  // Descriptor bytes mutated after the verdict: the same verdict no
  // longer covers this resolution and the chain refuses at mps-verdict.
  const mutated = structuredClone(fixture.descriptor) as Manifest;
  mutated.identity = { ...mutated.identity, displayName: "Changed after the verdict" };
  const mutatedPorts: MountPorts = {
    ...ports,
    resolveRegistry: async () => ({
      descriptor: mutated,
      webBundleBytes: fixture.webBundleBytes,
      descriptorSha256: sha(JSON.stringify(mutated)),
    }),
  };
  assert.deepEqual(codes(await resolveMount(REQUEST, mutatedPorts, HOST_SUPPORTED)), [
    "RNW-MOUNT-006",
  ]);

  // Bundle bytes mutated: a self-consistent second fixture passes its
  // own gate, but the first fixture's verdict is not about its bytes.
  const other = await buildDiagnosticFixture(bytes(`${BUNDLE_JS}// changed\n`));
  const otherPorts: MountPorts = {
    ...diagnosticPorts(async () => other),
    getMpsVerdict: ports.getMpsVerdict,
  };
  assert.deepEqual(codes(await resolveMount(REQUEST, otherPorts, HOST_SUPPORTED)), [
    "RNW-MOUNT-006",
  ]);
});

test("4. grant is the real intersection: unmapped refuses, uninstalled is not granted", async () => {
  const fixture = await buildDiagnosticFixture(bytes(BUNDLE_JS));

  // A fixture variant requiring records.own@1: declared and installed,
  // but no host table entry maps it, so it refuses -- even for the
  // fixture, unmapped stays unmapped.
  const variant = structuredClone(fixture.descriptor) as Manifest;
  variant.frontend.reactNative.capabilities = {
    required: ["settings.own@1", "records.own@1"],
    optional: [],
  };
  variant.capabilities = { requires: ["settings.own@1", "records.own@1"], requests: [] };
  const variantSha = sha(JSON.stringify(variant));
  const variantPorts: MountPorts = {
    getInstallation: async () => ({
      productId: DIAGNOSTIC_PRODUCT_ID,
      releaseKey: fixture.releaseKey,
      grantedCapabilities: ["settings.own@1", "records.own@1"],
    }),
    resolveRegistry: async () => ({
      descriptor: variant,
      webBundleBytes: fixture.webBundleBytes,
      descriptorSha256: variantSha,
    }),
    isRevoked: async () => false,
    getMpsVerdict: async () => ({
      verdict: "pass",
      descriptorSha256: variantSha,
      frontendSha256: fixture.frontendSha256,
      source: DIAGNOSTIC_VERDICT_SOURCE,
    }),
  };
  const refused = await resolveMount(REQUEST, variantPorts, HOST_SUPPORTED);
  assert.deepEqual(codes(refused), ["RNW-MOUNT-007"]);
  if (!refused.ok) {
    assert.match(refused.refusals[0]!.message, /records\.own@1/);
  }

  // Declared by the fixture but not granted by the installation record:
  // the optional capabilities fall out of the intersection, and only
  // settings.own -- granted through its table entry -- remains.
  const stingyPorts: MountPorts = {
    ...diagnosticPorts(async () => fixture),
    getInstallation: async () => ({
      productId: DIAGNOSTIC_PRODUCT_ID,
      releaseKey: fixture.releaseKey,
      grantedCapabilities: ["settings.own@1"],
    }),
  };
  const resolved = await resolveMount(REQUEST, stingyPorts, HOST_SUPPORTED);
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  if (resolved.ok) {
    assert.deepEqual(resolved.mount.grantedCapabilities, ["settings.own"]);
  }
});

test("5. tampered bundle refuses through the real artifact gate, gate codes verbatim", async () => {
  const fixture = await buildDiagnosticFixture(bytes(BUNDLE_JS));
  const tampered = bytes(`${BUNDLE_JS}// tampered after review\n`);
  const ports: MountPorts = {
    ...diagnosticPorts(async () => fixture),
    resolveRegistry: async () => ({
      descriptor: fixture.descriptor,
      webBundleBytes: tampered,
      descriptorSha256: fixture.descriptorSha256,
    }),
  };
  const direct = await validateRnwArtifact(fixture.descriptor, tampered, {
    productId: DIAGNOSTIC_PRODUCT_ID,
    kind: "module",
  });
  assert.equal(direct.ok, false);
  const result = await resolveMount(REQUEST, ports, HOST_SUPPORTED);
  assert.equal(result.ok, false);
  if (result.ok || direct.ok) return;
  assert.deepEqual(
    result.refusals.map((r) => ({ code: r.code, path: r.path, message: r.message })),
    direct.refusals.map((r) => ({ code: r.code, path: r.path, message: r.message })),
  );
  assert.ok(result.refusals.every((r) => r.step === "artifact"));
  assert.ok(codes(result).includes("MPS-RN-014"));
});

test("6. revocation and mismatch still bite the fixture", async () => {
  const fixture: DiagnosticFixture = await buildDiagnosticFixture(bytes(BUNDLE_JS));
  const base = diagnosticPorts(async () => fixture);

  // An installation record naming a different release: with revocation
  // answered clear, the mismatch itself refuses -- the shell never
  // silently upgrades an installation.
  const mismatched: MountPorts = {
    ...base,
    isRevoked: async () => false,
    getInstallation: async () => ({
      productId: DIAGNOSTIC_PRODUCT_ID,
      releaseKey: `${DIAGNOSTIC_PRODUCT_ID}@${"0".repeat(64)}`,
      grantedCapabilities: [...fixture.declaredCapabilities],
    }),
  };
  assert.deepEqual(codes(await resolveMount(REQUEST, mismatched, HOST_SUPPORTED)), [
    "RNW-MOUNT-005",
  ]);

  const revoked: MountPorts = { ...base, isRevoked: async () => true };
  assert.deepEqual(codes(await resolveMount(REQUEST, revoked, HOST_SUPPORTED)), [
    "RNW-MOUNT-004",
  ]);
});

test("7. scope rules through the route's inputs", async () => {
  const config = await devConfig();

  // Signed out: the fixed "signed-out" scope, and a mount that can
  // proceed -- proven by the settings namespace the session writes to.
  const storage = memorySettings();
  const signedOut = await prepareOk(config, {
    session: fakeSession({ status: "signed-out", account: null }),
    settingsStorage: storage,
  });
  assert.equal(signedOut.session.context().signedIn, false);
  await signedOut.session.handle(
    wire(signedOut.session, "settings.own", { operation: "set", values: { a: 1 } }),
  );
  assert.ok(
    [...storage.map.keys()].some((k) => k.includes("signed-out")),
    "settings are namespaced under the fixed signed-out scope",
  );

  // Signed in with no account identity: the caller refuses at the
  // installation step and builds no session.
  const unscoped = await prepareContributionMount({
    productId: config.productId,
    kind: "module",
    title: config.title,
    url: config.url,
    ports: config.ports,
    placementHost: fakePlacementHost(),
    environment: ENVIRONMENT,
    session: fakeSession({ status: "signed-in", account: null }),
    settingsStorage: memorySettings(),
  });
  assert.equal(unscoped.ok, false);
  if (!unscoped.ok) {
    assert.equal(unscoped.refusals[0]!.code, "RNW-MOUNT-002");
    assert.equal(unscoped.refusals[0]!.step, "installation");
  }

  // isAccountCurrent follows the shell session's account, not the
  // object the mount was built with.
  const state: FakeSessionState = {
    status: "signed-in",
    account: { accountId: "acct-1" },
  };
  const ready = await prepareOk(config, { session: fakeSession(state) });
  assert.equal(ready.session.isLive(), true);
  state.account = { accountId: "acct-2" };
  assert.equal(ready.session.isLive(), false);
  state.account = { accountId: "acct-1" };
  assert.equal(ready.session.isLive(), true);
});

test("8. placement for a page: close exactly once, height never echoed", () => {
  const host = fakePlacementHost();
  const controller = createPlacementController(
    diagnosticPlacementHost(() => host.requestClose()),
  );
  controller.handlers.onClose?.();
  controller.handlers.onClose?.();
  assert.equal(host.closes, 1, "requestClose is invoked exactly once");
  assert.equal(controller.closed, true);

  // The page's host applies no height: the answer is null, the applied
  // height stays null, and the request is never echoed back.
  assert.equal(controller.handlers.onResizeRequest?.(320), null);
  assert.equal(controller.appliedHeight, null);
});

test("9. environment honesty: all five fields, each from its injected source", () => {
  const baseInputs = {
    scheme: "light" as ModuleEnvironment["colorScheme"],
    oled: false,
    accent: "#369caa",
    motion: false,
    scale: 1,
  };
  const envFrom = (overrides: Partial<typeof baseInputs>): ModuleEnvironment => {
    const merged = { ...baseInputs, ...overrides };
    return moduleEnvironmentFrom({
      colorScheme: () => merged.scheme,
      oled: () => merged.oled,
      accent: () => merged.accent,
      reduceMotion: () => merged.motion,
      textScale: () => merged.scale,
    });
  };
  const baseline = envFrom({});
  assert.deepEqual(baseline, {
    colorScheme: "light",
    oled: false,
    accent: "#369caa",
    reduceMotion: false,
    textScale: 1,
  });

  // Changing one input changes exactly the field it sources -- no
  // field is a constant dressed as a measurement.
  const flips: Array<{
    overrides: Partial<typeof baseInputs>;
    field: keyof ModuleEnvironment;
  }> = [
    { overrides: { scheme: "dark" }, field: "colorScheme" },
    { overrides: { oled: true }, field: "oled" },
    { overrides: { accent: "#000000" }, field: "accent" },
    { overrides: { motion: true }, field: "reduceMotion" },
    { overrides: { scale: 1.5 }, field: "textScale" },
  ];
  for (const flip of flips) {
    const changed = envFrom(flip.overrides);
    for (const field of Object.keys(baseline) as Array<keyof ModuleEnvironment>) {
      if (field === flip.field) {
        assert.notDeepEqual(
          changed[field],
          baseline[field],
          `${flip.field} follows its source`,
        );
      } else {
        assert.deepEqual(
          changed[field],
          baseline[field],
          `${field} is untouched by another field's input`,
        );
      }
    }
  }
});

test("10. no backend without a token source: records refuse in-session", async () => {
  const config = await devConfig();
  // The shell-shaped fake session has no getAccessToken, exactly like
  // the real session store today, so the caller builds no backend
  // handler -- and records.query, though granted, refuses in-session
  // rather than being answered by an echo or a stub.
  const ready = await prepareOk(config);
  const reply = JSON.parse(
    await ready.session.handle(
      wire(ready.session, "records.query", { collection: "note" }),
    ),
  );
  assert.equal(reply.ok, false, "records.query is granted but has no backend to answer it");
});
