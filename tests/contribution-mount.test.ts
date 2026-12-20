// The contribution mount caller and placement handlers, with fake
// ports and a fake shell session throughout: nothing here fetches for
// real, installs, or mounts an iframe. The descriptor fixture is the
// artifact gate's canonical one (copied from
// tests/rnw-artifact-gate.test.ts), adjusted so every required
// capability is host-supported.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  prepareContributionMount,
  type SessionLike,
} from "../apps/web/src/lib/contribution-mount";
import { createPlacementController } from "../apps/web/src/lib/contribution-placement.svelte";
import {
  resolveMount,
  HOST_SUPPORTED_CAPABILITIES,
  type MountPorts,
} from "../packages/rn-host/src/mount-gate";
import type { BridgeSession, SettingsStorage } from "../packages/rn-host/src/bridge";
import {
  NATIVE_RN_MEDIA_TYPE,
  WEB_RN_MEDIA_TYPE,
} from "../packages/rn-host/src/contract";

// --- Fixture (see tests/rnw-mount-gate.test.ts for the canonical form) --
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Manifest = Record<string, any>;

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const ROOT = "frontend/react-native";
const METRO_PRELUDE =
  "var __BUNDLE_START_TIME__=globalThis.nativePerformanceNow?nativePerformanceNow():Date.now(),__DEV__=false,";
const WEB_JS =
  'AppRegistry.registerComponent("ModulaContributionRoot", () => Notes);\n';

function fileOf(path: string, content: string | Uint8Array) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return { path, sha256: sha(bytes), sizeBytes: bytes.length };
}

function rebind(m: Manifest): void {
  const rn = m.frontend.reactNative;
  for (const b of Object.values(rn.bundles) as Manifest[]) {
    const member = rn.files.find((f: Manifest) => f.path === b.path);
    if (member) Object.assign(member, { sha256: b.sha256, sizeBytes: b.sizeBytes });
  }
  const preimage = (["ios", "android", "web"] as const)
    .map((p) => `${p} ${rn.bundles[p].sha256} ${rn.bundles[p].sizeBytes}`)
    .join("\n") + "\n";
  m.release.provenance.frontendSha256 = sha(preimage);
}

function fixture(mutate?: (m: Manifest) => void): { manifest: Manifest; webBytes: Uint8Array } {
  const webBytes = new TextEncoder().encode(WEB_JS);
  const contents: Record<string, string | Uint8Array> = {
    [`${ROOT}/assets/icon.png`]: new Uint8Array([137, 80, 78, 71]),
    [`${ROOT}/build.json`]: "{}\n",
    [`${ROOT}/bundles/android.js`]: `${METRO_PRELUDE}android ModulaContributionRoot`,
    [`${ROOT}/bundles/ios.js`]: `${METRO_PRELUDE}ios ModulaContributionRoot`,
    [`${ROOT}/bundles/web.js`]: webBytes,
    [`${ROOT}/src/index.tsx`]: "export {};\n",
    [`${ROOT}/src/index.web.tsx`]: "export {};\n",
  };
  const files = Object.keys(contents).sort().map((p) => fileOf(p, contents[p]!));
  const bundle = (name: string, mediaType: string) => ({
    ...files.find((f) => f.path === `${ROOT}/bundles/${name}.js`)!,
    mediaType,
  });
  const manifest: Manifest = {
    schema: "modula.product.1.1",
    productStandard: "1.1",
    identity: { id: "com.example.notes", kind: "module", version: "1.0.0", displayName: "Notes" },
    publisher: { id: "example" },
    source: {},
    licence: {},
    release: { provenance: {} },
    security: {},
    presentation: {},
    capabilities: { requires: ["settings.own@1"], requests: ["share.host@1"] },
    backend: { records: [{ id: "notes" }] },
    frontend: {
      mode: "react-native",
      reactNative: {
        contractVersion: "1.0.0",
        kind: "module",
        entry: {
          native: `${ROOT}/src/index.tsx`,
          web: `${ROOT}/src/index.web.tsx`,
          rootComponent: "ModulaContributionRoot",
        },
        bundles: {
          ios: bundle("ios", NATIVE_RN_MEDIA_TYPE),
          android: bundle("android", NATIVE_RN_MEDIA_TYPE),
          web: bundle("web", WEB_RN_MEDIA_TYPE),
        },
        assets: [{ ...files.find((f) => f.path === `${ROOT}/assets/icon.png`)!, mediaType: "image/png" }],
        files,
        versions: {
          host: "^1.0.0",
          bridge: "0.1.0",
          react: "19.2.3",
          reactNative: "0.87.1",
          reactNativeWeb: "0.22.0",
          moduleSdk: "0.1.0",
          bundlers: {
            native: { name: "metro", version: "0.83.0" },
            web: { name: "vite", version: "8.4.1" },
          },
        },
        capabilities: { required: ["settings.own@1"], optional: ["share.host@1"] },
        collections: ["notes"],
        allowedImports: ["react", "react-native", "@modula/module-sdk"],
        network: "none",
        nativeCode: "none",
      },
    },
  };
  rebind(manifest);
  mutate?.(manifest);
  return { manifest, webBytes };
}

// --- Fakes ---------------------------------------------------------------

const PRODUCT = "com.example.notes";
const ENVIRONMENT = {
  colorScheme: "light",
  oled: false,
  accent: "#369CAA",
  reduceMotion: false,
  textScale: 1,
} as const;

function makePorts(
  built = fixture(),
  installedGrants: string[] = ["settings.own@1", "share.host@1"],
): { ports: MountPorts; descriptorSha256: string; frontendSha256: string } {
  const { manifest, webBytes } = built;
  const descriptorSha256 = sha(JSON.stringify(manifest));
  const frontendSha256 = manifest.release.provenance.frontendSha256 as string;
  const ports: MountPorts = {
    getInstallation: async () => ({
      productId: PRODUCT,
      releaseKey: `${PRODUCT}@${frontendSha256}`,
      grantedCapabilities: installedGrants,
    }),
    resolveRegistry: async () => ({ descriptor: manifest, webBundleBytes: webBytes, descriptorSha256 }),
    isRevoked: async () => false,
    getMpsVerdict: async () => ({
      verdict: "pass",
      descriptorSha256,
      frontendSha256,
      source: "test-verdict-source",
    }),
  };
  return { ports, descriptorSha256, frontendSha256 };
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

function fakePlacementHost(applyHeight: (h: number) => number | null = (h) => h) {
  const host = {
    closes: 0,
    heightCalls: 0,
    requestClose() {
      host.closes += 1;
    },
    applyHeight(h: number) {
      host.heightCalls += 1;
      return applyHeight(h);
    },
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
    moduleID: PRODUCT,
    surfaceToken: session.surfaceToken,
    action,
    params,
  });

async function prepareOk(overrides: {
  ports?: MountPorts;
  session?: SessionLike;
  placementHost?: ReturnType<typeof fakePlacementHost>;
  settingsStorage?: SettingsStorage;
} = {}) {
  const outcome = await prepareContributionMount({
    productId: PRODUCT,
    kind: "module",
    title: "Notes",
    url: "https://notes.example.com/bundle.js",
    ports: overrides.ports ?? makePorts().ports,
    placementHost: overrides.placementHost ?? fakePlacementHost(),
    environment: ENVIRONMENT,
    session:
      overrides.session ??
      fakeSession({ status: "signed-in", account: { accountId: "acct-1" } }),
    ...(overrides.settingsStorage ? { settingsStorage: overrides.settingsStorage } : {}),
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  if (!outcome.ok) throw new Error("unreachable");
  return outcome.ready;
}

// --- Tests, in the contract's order --------------------------------------

test("12. caller happy path: session built from the resolved mount, verdict source carried", async () => {
  const ready = await prepareOk({ settingsStorage: memorySettings() });
  const context = ready.session.context();
  assert.equal(context.moduleID, PRODUCT);
  assert.equal(context.signedIn, true);
  assert.equal(context.userID, null, "identity.userID was not granted");
  assert.match(ready.releaseKey, new RegExp(`^${PRODUCT.replaceAll(".", "\\.")}@[a-f0-9]{64}$`));
  assert.equal(ready.mpsVerdictSource, "test-verdict-source");
  assert.equal(ready.url, "https://notes.example.com/bundle.js");
  assert.equal(ready.title, "Notes");
  assert.equal(ready.failed, false);
  // The grants are exactly the resolved ones, proven behaviourally:
  // settings.own is granted and wired to storage...
  assert.deepEqual(
    JSON.parse(await ready.session.handle(wire(ready.session, "settings.own", { operation: "set", values: { count: 2 } }))).data,
    { count: 2 },
  );
  // ...while an ungranted action refuses.
  const denied = JSON.parse(await ready.session.handle(wire(ready.session, "records.query", { collection: "notes" })));
  assert.equal(denied.ok, false);
});

test("13. signed-out scope and userID withholding", async () => {
  const storage = memorySettings();
  const ready = await prepareOk({
    session: fakeSession({ status: "signed-out", account: null }),
    settingsStorage: storage,
  });
  const context = ready.session.context();
  assert.equal(context.signedIn, false);
  assert.equal(context.userID, null);
  await ready.session.handle(wire(ready.session, "settings.own", { operation: "set", values: { a: 1 } }));
  assert.ok(
    [...storage.map.keys()].some((k) => k.includes("signed-out")),
    "settings are namespaced under the fixed signed-out scope",
  );

  const signedIn = await prepareOk({ settingsStorage: memorySettings() });
  assert.equal(signedIn.session.context().userID, null, "no identity.userID grant, no userID");
});

test("14. a chain refusal passes through unchanged; no session is built", async () => {
  const { ports } = makePorts();
  ports.getMpsVerdict = async () => null;
  const direct = await resolveMount(
    { productId: PRODUCT, kind: "module", accountScope: "account-acct-1" },
    ports,
    Object.keys(HOST_SUPPORTED_CAPABILITIES),
  );
  const outcome = await prepareContributionMount({
    productId: PRODUCT,
    kind: "module",
    title: "Notes",
    url: "https://notes.example.com/bundle.js",
    ports,
    placementHost: fakePlacementHost(),
    environment: ENVIRONMENT,
    session: fakeSession({ status: "signed-in", account: { accountId: "acct-1" } }),
  });
  assert.equal(outcome.ok, false);
  assert.equal(direct.ok, false);
  if (!outcome.ok && !direct.ok) {
    assert.deepEqual(outcome.refusals, direct.refusals);
  }
});

test("15. isAccountCurrent flips when the shell account changes", async () => {
  const state: FakeSessionState = { status: "signed-in", account: { accountId: "acct-1" } };
  const ready = await prepareOk({ session: fakeSession(state) });
  assert.equal(ready.session.isLive(), true);
  state.account = { accountId: "acct-2" };
  assert.equal(ready.session.isLive(), false);
  state.account = { accountId: "acct-1" };
  assert.equal(ready.session.isLive(), true);
  state.status = "signed-out";
  state.account = null;
  assert.equal(ready.session.isLive(), false);
});

test("16. placement: close once, resize returns the applied height, share is the shell sheet", async () => {
  const host = fakePlacementHost((h) => Math.min(h, 400));
  const placement = createPlacementController(host);
  placement.handlers.onClose?.();
  placement.handlers.onClose?.();
  assert.equal(host.closes, 1);
  assert.equal(placement.closed, true);

  assert.equal(placement.handlers.onResizeRequest?.(600), 400);
  assert.equal(placement.appliedHeight, 400);
  assert.equal(placement.handlers.onResizeRequest?.(250), 250);
  assert.equal(placement.appliedHeight, 250);
  const callsBefore = host.heightCalls;
  assert.equal(placement.handlers.onResizeRequest?.(0), null);
  assert.equal(placement.handlers.onResizeRequest?.(-5), null);
  assert.equal(placement.handlers.onResizeRequest?.(Number.NaN), null);
  assert.equal(host.heightCalls, callsBefore, "invalid heights never reach the placement");

  const noResize = createPlacementController(fakePlacementHost(() => null));
  assert.equal(noResize.handlers.onResizeRequest?.(300), null);
  assert.equal(noResize.appliedHeight, null);

  const shared = createPlacementController(fakePlacementHost(), async () => {});
  assert.equal(await shared.handlers.onShare?.("hello"), true);
  const refused = createPlacementController(fakePlacementHost(), async () => {
    throw new Error("nope");
  });
  assert.equal(await refused.handlers.onShare?.("hello"), false);
  const cancelled = createPlacementController(fakePlacementHost(), async () => {
    throw new DOMException("cancelled", "AbortError");
  });
  assert.equal(await cancelled.handlers.onShare?.("hello"), true);
  const absent = createPlacementController(fakePlacementHost(), undefined);
  assert.equal(await absent.handlers.onShare?.("hello"), false);
});

test("17. settings round-trip through the built session, per account scope", async () => {
  const storage = memorySettings();
  const first = await prepareOk({
    session: fakeSession({ status: "signed-in", account: { accountId: "acct-1" } }),
    settingsStorage: storage,
  });
  await first.session.handle(wire(first.session, "settings.own", { operation: "set", values: { theme: "dark" } }));
  assert.deepEqual(
    JSON.parse(await first.session.handle(wire(first.session, "settings.own", { operation: "get" }))).data,
    { theme: "dark" },
  );

  const second = await prepareOk({
    session: fakeSession({ status: "signed-in", account: { accountId: "acct-2" } }),
    settingsStorage: storage,
  });
  assert.deepEqual(
    JSON.parse(await second.session.handle(wire(second.session, "settings.own", { operation: "get" }))).data,
    {},
    "a different account scope does not read the first account's values",
  );
});

test("18. no token source, no backend handler: records refuse in-session", async () => {
  const built = fixture((m) => {
    m.frontend.reactNative.capabilities = {
      required: ["settings.own@1"],
      optional: ["share.host@1", "records.query@1"],
    };
    m.capabilities = { requires: ["settings.own@1"], requests: ["share.host@1", "records.query@1"] };
  });
  const { ports } = makePorts(built, ["settings.own@1", "share.host@1", "records.query@1"]);
  const ready = await prepareOk({ ports, settingsStorage: memorySettings() });
  const reply = JSON.parse(
    await ready.session.handle(wire(ready.session, "records.query", { collection: "notes" })),
  );
  assert.equal(reply.ok, false, "records.query is granted but has no backend to answer it");
});
