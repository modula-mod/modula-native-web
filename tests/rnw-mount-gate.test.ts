// The RNW mount gate chain, from the hostile side: every port is a
// fake, every descriptor is the artifact gate's own fixture (copied
// from tests/rnw-artifact-gate.test.ts, not re-invented), and every
// test is a way the chain could admit something it must refuse -- or
// refuse something honest. Nothing here fetches, installs or mounts.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  HOST_SUPPORTED_CAPABILITIES,
  resolveMount,
  type MountGateResult,
  type MountPorts,
  type RnwSurfaceKind,
} from "../packages/rn-host/src/mount-gate";
import { validateRnwArtifact } from "../packages/rn-host/src/artifact-gate";
import {
  NATIVE_RN_MEDIA_TYPE,
  WEB_RN_MEDIA_TYPE,
} from "../packages/rn-host/src/contract";

// --- The artifact gate's canonical fixture, copied verbatim in shape ---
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

function base(): { manifest: Manifest; webBytes: Uint8Array } {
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
    capabilities: { requires: ["settings.own@1", "records.own@1"], requests: [] },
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
        capabilities: { required: ["settings.own@1", "records.own@1"], optional: [] },
        collections: ["notes"],
        allowedImports: ["react", "react-native", "@modula/module-sdk"],
        network: "none",
        nativeCode: "none",
      },
    },
  };
  rebind(manifest);
  return { manifest, webBytes };
}

const rn = (m: Manifest) => m.frontend.reactNative;

function rebind(m: Manifest): void {
  for (const b of Object.values(rn(m).bundles) as Manifest[]) {
    const member = rn(m).files.find((f: Manifest) => f.path === b.path);
    if (member) Object.assign(member, { sha256: b.sha256, sizeBytes: b.sizeBytes });
  }
  const preimage = (["ios", "android", "web"] as const)
    .map((p) => `${p} ${rn(m).bundles[p].sha256} ${rn(m).bundles[p].sizeBytes}`)
    .join("\n") + "\n";
  m.release.provenance.frontendSha256 = sha(preimage);
}

/** The mountable variant: every required capability has a host table
 *  entry, so an honest descriptor can pass the whole chain. */
function mountable(mutate?: (m: Manifest) => void): { manifest: Manifest; webBytes: Uint8Array } {
  const built = base();
  rn(built.manifest).capabilities = { required: ["settings.own@1"], optional: ["share.host@1"] };
  built.manifest.capabilities = { requires: ["settings.own@1"], requests: ["share.host@1"] };
  mutate?.(built.manifest);
  return built;
}

// --- Fake ports --------------------------------------------------------

const PRODUCT = "com.example.notes";
const HOST_SUPPORTED = Object.keys(HOST_SUPPORTED_CAPABILITIES);
const REQUEST = { productId: PRODUCT, kind: "module" as RnwSurfaceKind, accountScope: "account-acct-1" };

interface Fixture {
  ports: MountPorts;
  calls: { installation: number; registry: number; revokedKeys: string[]; verdict: number };
  manifest: Manifest;
  webBytes: Uint8Array;
  descriptorSha256: string;
  frontendSha256: string;
  releaseKey: string;
}

function makePorts(
  built: { manifest: Manifest; webBytes: Uint8Array } = mountable(),
  installedGrants: string[] = ["settings.own@1", "share.host@1"],
): Fixture {
  const { manifest, webBytes } = built;
  const descriptorSha256 = sha(JSON.stringify(manifest));
  const frontendSha256 = manifest.release.provenance.frontendSha256 as string;
  const releaseKey = `${PRODUCT}@${frontendSha256}`;
  const calls = { installation: 0, registry: 0, revokedKeys: [] as string[], verdict: 0 };
  const ports: MountPorts = {
    getInstallation: async () => {
      calls.installation += 1;
      return { productId: PRODUCT, releaseKey, grantedCapabilities: installedGrants };
    },
    resolveRegistry: async () => {
      calls.registry += 1;
      return { descriptor: manifest, webBundleBytes: webBytes, descriptorSha256 };
    },
    isRevoked: async (_productId, key) => {
      calls.revokedKeys.push(key);
      return false;
    },
    getMpsVerdict: async () => {
      calls.verdict += 1;
      return { verdict: "pass", descriptorSha256, frontendSha256, source: "test-verdict-source" };
    },
  };
  return { ports, calls, manifest, webBytes, descriptorSha256, frontendSha256, releaseKey };
}

function codes(result: MountGateResult): string[] {
  assert.equal(result.ok, false, "expected a refusal");
  return result.ok ? [] : result.refusals.map((r) => r.code);
}

// --- Tests, in the contract's order ------------------------------------

test("1. happy path: bound verdict, release key, sorted frozen grants", async () => {
  const f = makePorts();
  const result = await resolveMount(REQUEST, f.ports, HOST_SUPPORTED);
  assert.equal(result.ok, true, JSON.stringify(result));
  if (!result.ok) return;
  assert.equal(result.mount.releaseKey, f.releaseKey);
  assert.equal(result.mount.moduleID, PRODUCT);
  assert.equal(result.mount.kind, "module");
  assert.equal(result.mount.descriptorSha256, f.descriptorSha256);
  assert.equal(result.mount.mpsVerdictSource, "test-verdict-source");
  assert.deepEqual(result.mount.grantedCapabilities, ["settings.own", "share.host"]);
  assert.deepEqual(result.mount.collections, ["notes"]);
  assert.ok(Object.isFrozen(result.mount.grantedCapabilities));
  assert.ok(Object.isFrozen(result.mount.collections));
});

test("2. compatibility: unknown kind refuses before any port is called", async () => {
  const f = makePorts();
  const result = await resolveMount(
    { ...REQUEST, kind: "game" as unknown as RnwSurfaceKind },
    f.ports,
    HOST_SUPPORTED,
  );
  assert.deepEqual(codes(result), ["RNW-MOUNT-001"]);
  assert.equal(f.calls.installation, 0);
  assert.equal(f.calls.registry, 0);
  assert.equal(f.calls.revokedKeys.length, 0);
  assert.equal(f.calls.verdict, 0);
  const empty = await resolveMount(REQUEST, f.ports, []);
  assert.deepEqual(codes(empty), ["RNW-MOUNT-001"]);
});

test("3. installation: missing port, null, mismatch and empty scope refuse", async () => {
  const f = makePorts();
  const noPort = await resolveMount(REQUEST, {}, HOST_SUPPORTED);
  assert.deepEqual(codes(noPort), ["RNW-MOUNT-002"]);

  const nullRecord = makePorts();
  nullRecord.ports.getInstallation = async () => null;
  assert.deepEqual(codes(await resolveMount(REQUEST, nullRecord.ports, HOST_SUPPORTED)), ["RNW-MOUNT-002"]);
  assert.equal(nullRecord.calls.registry, 0);

  const mismatch = makePorts();
  mismatch.ports.getInstallation = async () => ({
    productId: "com.example.other",
    releaseKey: mismatch.releaseKey,
    grantedCapabilities: [],
  });
  assert.deepEqual(codes(await resolveMount(REQUEST, mismatch.ports, HOST_SUPPORTED)), ["RNW-MOUNT-002"]);
  assert.equal(mismatch.calls.registry, 0);

  const emptyScope = await resolveMount({ ...REQUEST, accountScope: "" }, f.ports, HOST_SUPPORTED);
  assert.deepEqual(codes(emptyScope), ["RNW-MOUNT-002"]);
  assert.equal(f.calls.installation, 0, "empty scope refuses before the port");
  assert.equal(f.calls.registry, 0);
});

test("4. registry: null resolution and malformed descriptor hash refuse", async () => {
  const f = makePorts();
  f.ports.resolveRegistry = async () => null;
  assert.deepEqual(codes(await resolveMount(REQUEST, f.ports, HOST_SUPPORTED)), ["RNW-MOUNT-003"]);
  assert.equal(f.calls.revokedKeys.length, 0);
  assert.equal(f.calls.verdict, 0);

  const badHash = makePorts();
  badHash.ports.resolveRegistry = async () => ({
    descriptor: badHash.manifest,
    webBundleBytes: badHash.webBytes,
    descriptorSha256: "not-a-hash",
  });
  assert.deepEqual(codes(await resolveMount(REQUEST, badHash.ports, HOST_SUPPORTED)), ["RNW-MOUNT-003"]);
  assert.equal(badHash.calls.revokedKeys.length, 0);
  assert.equal(badHash.calls.verdict, 0);
});

test("5. revocation (a): the installed release revoked refuses before the artifact gate", async () => {
  const f = makePorts();
  f.ports.isRevoked = async () => true;
  const result = await resolveMount(REQUEST, f.ports, HOST_SUPPORTED);
  assert.deepEqual(codes(result), ["RNW-MOUNT-004"]);
  assert.equal(f.calls.verdict, 0);
});

test("6. artifact: gate refusals carried through verbatim, verdict never runs", async () => {
  const f = makePorts();
  f.ports.resolveRegistry = async () => ({
    descriptor: f.manifest,
    webBundleBytes: f.webBytes,
    descriptorSha256: f.descriptorSha256,
    servedMediaType: NATIVE_RN_MEDIA_TYPE,
  });
  const direct = await validateRnwArtifact(f.manifest, f.webBytes, {
    productId: PRODUCT,
    kind: "module",
    servedMediaType: NATIVE_RN_MEDIA_TYPE,
  });
  assert.equal(direct.ok, false);
  const result = await resolveMount(REQUEST, f.ports, HOST_SUPPORTED);
  assert.equal(result.ok, false);
  if (result.ok || direct.ok) return;
  assert.deepEqual(
    result.refusals.map((r) => ({ code: r.code, path: r.path, message: r.message })),
    direct.refusals.map((r) => ({ code: r.code, path: r.path, message: r.message })),
  );
  assert.ok(result.refusals.every((r) => r.step === "artifact"));
  assert.equal(f.calls.verdict, 0);
});

test("7. revocation (b) and installed-vs-resolved mismatch", async () => {
  const f = makePorts();
  let checks = 0;
  f.ports.isRevoked = async () => {
    checks += 1;
    return checks === 2; // installed release clear, resolved release revoked
  };
  assert.deepEqual(codes(await resolveMount(REQUEST, f.ports, HOST_SUPPORTED)), ["RNW-MOUNT-004"]);
  assert.equal(f.calls.verdict, 0);

  const stale = makePorts();
  stale.ports.getInstallation = async () => ({
    productId: PRODUCT,
    releaseKey: `${PRODUCT}@${"0".repeat(64)}`,
    grantedCapabilities: ["settings.own@1", "share.host@1"],
  });
  assert.deepEqual(codes(await resolveMount(REQUEST, stale.ports, HOST_SUPPORTED)), ["RNW-MOUNT-005"]);
  assert.equal(stale.calls.verdict, 0);
});

test("8. MPS verdict: every binding failure refuses, including a previous release", async () => {
  const variants: Array<(f: Fixture) => void> = [
    (f) => { delete (f.ports as Partial<MountPorts>).getMpsVerdict; },
    (f) => { f.ports.getMpsVerdict = async () => null; },
    (f) => {
      f.ports.getMpsVerdict = async () => ({
        verdict: "fail", descriptorSha256: f.descriptorSha256, frontendSha256: f.frontendSha256, source: "s",
      });
    },
    (f) => {
      f.ports.getMpsVerdict = async () => ({
        verdict: "pass", descriptorSha256: sha("other descriptor"), frontendSha256: f.frontendSha256, source: "s",
      });
    },
    (f) => {
      f.ports.getMpsVerdict = async () => ({
        verdict: "pass", descriptorSha256: f.descriptorSha256, frontendSha256: sha("other bundle"), source: "s",
      });
    },
    (f) => {
      f.ports.getMpsVerdict = async () => ({
        verdict: "pass", descriptorSha256: f.descriptorSha256, frontendSha256: f.frontendSha256, source: "",
      });
    },
    // A verdict for a previous release of the same product: both hashes differ.
    (f) => {
      f.ports.getMpsVerdict = async () => ({
        verdict: "pass", descriptorSha256: sha("previous descriptor"), frontendSha256: sha("previous bundle"), source: "s",
      });
    },
  ];
  for (const vary of variants) {
    const f = makePorts();
    vary(f);
    assert.deepEqual(codes(await resolveMount(REQUEST, f.ports, HOST_SUPPORTED)), ["RNW-MOUNT-006"]);
  }
});

test("9. effective grant: intersection, translation, and honest refusals", async () => {
  // Required capability missing from the installation grant.
  const notInstalled = makePorts(mountable(), ["share.host@1"]);
  assert.deepEqual(codes(await resolveMount(REQUEST, notInstalled.ports, HOST_SUPPORTED)), ["RNW-MOUNT-007"]);

  // Required capability with no host table entry: the canonical fixture
  // requires records.own@1, which no merged source maps to grants.
  const canonical = makePorts(base(), ["settings.own@1", "records.own@1"]);
  const refused = await resolveMount(REQUEST, canonical.ports, HOST_SUPPORTED);
  assert.deepEqual(codes(refused), ["RNW-MOUNT-007"]);
  assert.equal(refused.ok, false);
  if (!refused.ok) {
    assert.match(refused.refusals[0]!.message, /records\.own@1/);
    assert.equal(refused.refusals[0]!.path, "frontend.reactNative.capabilities.required");
  }

  // Optional capability missing from the installation grant: dropped,
  // chain still ok.
  const optionalDropped = makePorts(mountable(), ["settings.own@1"]);
  const dropped = await resolveMount(REQUEST, optionalDropped.ports, HOST_SUPPORTED);
  assert.equal(dropped.ok, true, JSON.stringify(dropped));
  if (dropped.ok) assert.deepEqual(dropped.mount.grantedCapabilities, ["settings.own"]);

  // An installation grant naming an undeclared capability contributes
  // nothing -- the intersection is not a union.
  const union = makePorts(mountable(), ["settings.own@1", "share.host@1", "function.invoke@1", "identity.userID@1"]);
  const unionResult = await resolveMount(REQUEST, union.ports, HOST_SUPPORTED);
  assert.equal(unionResult.ok, true, JSON.stringify(unionResult));
  if (unionResult.ok) {
    assert.deepEqual(unionResult.mount.grantedCapabilities, ["settings.own", "share.host"]);
  }

  // identity.userID is granted only through its table entry, when the
  // manifest declares it and the installation granted it.
  const withIdentity = makePorts(
    mountable((m) => {
      rn(m).capabilities = { required: ["settings.own@1"], optional: ["identity.userID@1"] };
      m.capabilities = { requires: ["settings.own@1"], requests: ["identity.userID@1"] };
    }),
    ["settings.own@1", "identity.userID@1"],
  );
  const identityResult = await resolveMount(REQUEST, withIdentity.ports, HOST_SUPPORTED);
  assert.equal(identityResult.ok, true, JSON.stringify(identityResult));
  if (identityResult.ok) {
    assert.deepEqual(identityResult.mount.grantedCapabilities, ["identity.userID", "settings.own"]);
  }
});

test("10. a throwing port refuses at its own step, its text never crossing", async () => {
  const secret = "boom-thrown-text";
  const cases: Array<{ vary: (f: Fixture) => void; code: string }> = [
    { vary: (f) => { f.ports.getInstallation = async () => { throw new Error(secret); }; }, code: "RNW-MOUNT-002" },
    { vary: (f) => { f.ports.resolveRegistry = async () => { throw new Error(secret); }; }, code: "RNW-MOUNT-003" },
    { vary: (f) => { f.ports.isRevoked = async () => { throw new Error(secret); }; }, code: "RNW-MOUNT-004" },
    { vary: (f) => { f.ports.getMpsVerdict = async () => { throw new Error(secret); }; }, code: "RNW-MOUNT-006" },
  ];
  for (const { vary, code } of cases) {
    const f = makePorts();
    vary(f);
    const result = await resolveMount(REQUEST, f.ports, HOST_SUPPORTED);
    assert.deepEqual(codes(result), [code]);
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(!result.refusals[0]!.message.includes(secret));
  }
});

test("11. no-duplication guard: an MPS-RN refusal arrives with the gate's identical codes", async () => {
  const built = mountable((m) => {
    rn(m).versions.bridge = "0.2.0"; // the gate refuses: bridge must be 0.1.0
  });
  const f = makePorts(built);
  const direct = await validateRnwArtifact(f.manifest, f.webBytes, {
    productId: PRODUCT,
    kind: "module",
  });
  assert.equal(direct.ok, false);
  const result = await resolveMount(REQUEST, f.ports, HOST_SUPPORTED);
  assert.deepEqual(codes(result), direct.ok ? [] : direct.refusals.map((r) => r.code));
  assert.ok(codes(result).includes("MPS-RN-007"));
});
