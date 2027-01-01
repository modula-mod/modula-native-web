// The MPS 1.1 RNW artifact gate, from the hostile side: a descriptor is
// untrusted input and the bundle bytes arrived over a network, so every
// test here is a way the two might disagree with the merged MPS 1.1
// standard (modula-product-standard main 03b99eaf) or with each other,
// plus the honest shapes that must pass. Fixtures are test doubles built
// in this file -- real hashes over fixture bytes, nothing claimed to be
// a real contribution, and nothing here mounts, fetches or installs.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { inspectReactNativePackage } from "../apps/web/src/lib/rn-package";
import { readProductManifest } from "../apps/web/src/lib/package-intake";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_BUNDLE_BYTES,
  isHostVersionRange,
  validateRnwArtifact,
  type RnwArtifactGateResult,
} from "../packages/rn-host/src/artifact-gate";
import {
  BRIDGE_VERSION,
  LIMITS,
  NATIVE_RN_MEDIA_TYPE,
  RUNTIME_PINS,
  WEB_RN_MEDIA_TYPE,
} from "../packages/rn-host/src/contract";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Manifest = Record<string, any>;

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const ROOT = "frontend/react-native";
// The native fixture bundles carry the exact Metro production prelude at
// byte zero, as MPS requires of them; the web bundle deliberately does
// not -- it is separately built, and this gate must never refuse RNW for
// lacking a Metro prelude.
const METRO_PRELUDE =
  "var __BUNDLE_START_TIME__=globalThis.nativePerformanceNow?nativePerformanceNow():Date.now(),__DEV__=false,";
const WEB_JS =
  'AppRegistry.registerComponent("ModulaContributionRoot", () => Notes);\n';

function fileOf(path: string, content: string | Uint8Array) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return { path, sha256: sha(bytes), sizeBytes: bytes.length };
}

function base() {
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
  return { manifest, webBytes, contents };
}

const rn = (m: Manifest) => m.frontend.reactNative;

/** Re-agree the inventory with the declared bundles and re-bind the
 *  three-bundle provenance, the way an honest rebuild would -- so a test
 *  can break exactly one rule at a time. */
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

function setWebBytes(m: Manifest, bytes: Uint8Array): Uint8Array {
  Object.assign(rn(m).bundles.web, { sha256: sha(bytes), sizeBytes: bytes.length });
  rebind(m);
  return bytes;
}

function codes(result: RnwArtifactGateResult): string[] {
  assert.equal(result.ok, false, "expected a refusal");
  return result.ok ? [] : result.refusals.map((r) => r.code);
}

test("an honest MPS 1.1 module descriptor and its web bytes pass, bound", async () => {
  const { manifest, webBytes } = base();
  const result = await validateRnwArtifact(manifest, webBytes, {
    productId: "com.example.notes",
    kind: "module",
    servedMediaType: `${WEB_RN_MEDIA_TYPE}; charset=utf-8`,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  if (!result.ok) return;
  assert.equal(result.artifact.productId, "com.example.notes");
  assert.equal(result.artifact.kind, "module");
  assert.equal(result.artifact.webBundle.sha256, sha(webBytes));
  assert.equal(result.artifact.webBundle.mediaType, WEB_RN_MEDIA_TYPE);
  assert.equal(result.artifact.frontendSha256, manifest.release.provenance.frontendSha256);
});

test("the web bundle needs no Metro prelude; that rule is native-only", async () => {
  const { manifest, webBytes } = base();
  assert.ok(!WEB_JS.startsWith(METRO_PRELUDE));
  assert.equal((await validateRnwArtifact(manifest, webBytes)).ok, true);
});

test("standalone panel and tab products pass; so do declared extension surfaces", async () => {
  for (const kind of ["panel", "tab"] as const) {
    const { manifest, webBytes } = base();
    manifest.identity.kind = kind;
    rn(manifest).kind = kind;
    assert.equal((await validateRnwArtifact(manifest, webBytes)).ok, true, kind);
  }
  const panel = base();
  panel.manifest.identity.kind = "addon";
  rn(panel.manifest).kind = "panel";
  panel.manifest.contributions = [{ placement: "panel" }];
  assert.equal((await validateRnwArtifact(panel.manifest, panel.webBytes)).ok, true);
  const tab = base();
  tab.manifest.identity.kind = "addon";
  rn(tab.manifest).kind = "tab";
  tab.manifest.contributions = [{ placement: "navigation.tab" }];
  assert.equal((await validateRnwArtifact(tab.manifest, tab.webBytes)).ok, true);
});

test("surface must match: no third shape", async () => {
  const cases: Array<(m: Manifest) => void> = [
    (m) => { m.identity.kind = "addon"; }, // module surface, not a module
    (m) => { m.identity.kind = "panel"; rn(m).kind = "tab"; }, // standalone panel shipping a tab
    (m) => { m.identity.kind = "tab"; rn(m).kind = "module"; },
    (m) => { m.identity.kind = "addon"; rn(m).kind = "panel"; }, // undeclared extension surface
    (m) => { m.identity.kind = "addon"; rn(m).kind = "tab"; m.contributions = [{ placement: "panel" }]; },
  ];
  for (const mutate of cases) {
    const { manifest, webBytes } = base();
    mutate(manifest);
    assert.ok(codes(await validateRnwArtifact(manifest, webBytes)).includes("MPS-RN-006"));
  }
});

test("a declared extension surface is named by a string, never coerced", async () => {
  // String(["panel"]) is "panel", so a coercing check would let an array
  // declare where review saw a surface mount. The descriptor is untrusted
  // parsed JSON, where that array is a real shape: placement and kind name
  // a surface only as the exact string, anything else declares nothing.
  for (const contributions of [[{ placement: ["panel"] }], [{ kind: ["panel"] }]]) {
    const { manifest, webBytes } = base();
    manifest.identity.kind = "addon";
    rn(manifest).kind = "panel";
    manifest.contributions = contributions;
    assert.ok(codes(await validateRnwArtifact(manifest, webBytes)).includes("MPS-RN-006"));
  }
});

test("MPS 1.0, a wrong schema, a missing block and non-RN modes refuse", async () => {
  const cases: Array<(m: Manifest) => void> = [
    (m) => { m.productStandard = "1.0"; m.schema = "modula.product.1.0"; },
    (m) => { m.schema = "modula.product.1.0"; },
    (m) => { delete m.security; },
    (m) => { m.frontend.mode = "none"; },
    (m) => { m.identity.kind = "panel"; m.frontend.mode = "none"; },
    (m) => { delete m.frontend; },
  ];
  for (const mutate of cases) {
    const { manifest, webBytes } = base();
    mutate(manifest);
    assert.ok(codes(await validateRnwArtifact(manifest, webBytes)).includes("MPS-RN-022"));
  }
  const { webBytes } = base();
  assert.ok(codes(await validateRnwArtifact("not a manifest", webBytes)).includes("MPS-RN-022"));
  assert.ok(codes(await validateRnwArtifact(null, webBytes)).includes("MPS-RN-022"));
});

test("the reactNative block is required, closed, and alone", async () => {
  const missing = base();
  delete missing.manifest.frontend.reactNative;
  assert.ok(codes(await validateRnwArtifact(missing.manifest, missing.webBytes)).includes("MPS-RN-001"));

  const extra = base();
  rn(extra.manifest).surprise = true;
  assert.ok(codes(await validateRnwArtifact(extra.manifest, extra.webBytes)).includes("MPS-RN-001"));

  const beside = base();
  beside.manifest.frontend.artifact = { path: "frontend/x.json" };
  assert.ok(codes(await validateRnwArtifact(beside.manifest, beside.webBytes)).includes("MPS-RN-002"));

  const contract = base();
  rn(contract.manifest).contractVersion = "1.1.0";
  assert.ok(codes(await validateRnwArtifact(contract.manifest, contract.webBytes)).includes("MPS-RN-003"));

  const kind = base();
  rn(kind.manifest).kind = "widget";
  assert.ok(codes(await validateRnwArtifact(kind.manifest, kind.webBytes)).includes("MPS-RN-004"));

  const network = base();
  rn(network.manifest).network = "declared";
  assert.ok(codes(await validateRnwArtifact(network.manifest, network.webBytes)).includes("MPS-RN-005"));
});

test("pins are exact: React, React Native, RNW, bridge, bundlers, SDK", async () => {
  const cases: Array<(m: Manifest) => void> = [
    (m) => { rn(m).versions.react = "19.2.4"; },
    (m) => { rn(m).versions.reactNative = "0.87.0"; },
    (m) => { rn(m).versions.reactNativeWeb = "0.21.0"; },
    (m) => { rn(m).versions.bridge = "0.2.0"; },
    (m) => { rn(m).versions.bundlers.native.name = "vite"; },
    (m) => { rn(m).versions.bundlers.web.version = "latest"; },
    (m) => { delete rn(m).versions.moduleSdk; }, // SDK imported, unpinned
    (m) => { rn(m).versions.host = "latest"; },
    (m) => { rn(m).versions.host = ">=2.0.0<1.0.0"; },
  ];
  for (const mutate of cases) {
    const { manifest, webBytes } = base();
    mutate(manifest);
    assert.ok(codes(await validateRnwArtifact(manifest, webBytes)).includes("MPS-RN-007"));
  }
});

test("host ranges keep the MPS validator's semantics", () => {
  for (const good of ["^1.0.0", "~1.2.0", ">=1.1.0", "=1.0.0", "1.0.0", ">=1.2.0<2.0.0", "^0.2.0", "<=0.0.0", "<0.0.1"]) {
    assert.equal(isHostVersionRange(good), true, good);
  }
  for (const badRange of ["", "latest", "*", ">=1.2.0 <2.0.0", "1.0.0<2.0.0", ">=2.0.0<1.0.0", ">1.0.0<=1.0.0", "^1.0", "v1.0.0", "<0.0.0", ">=0.0.0<0.0.0"]) {
    assert.equal(isHostVersionRange(badRange), false, badRange);
  }
});

test("a host range between neighbouring versions can satisfy nothing", () => {
  // Versions in this gate are whole triples, so an exclusive pair with no
  // triple between them is as unsatisfiable as an empty interval, however
  // well ordered its bounds look. The neighbours that do hold a version
  // (including a patch past 9) stay accepted.
  for (const badRange of [">1.0.0<1.0.1", ">0.0.0<0.0.1"]) {
    assert.equal(isHostVersionRange(badRange), false, badRange);
  }
  for (const good of [">1.0.0<1.0.2", ">1.0.0<=1.0.1", ">1.0.9<1.1.0", ">=1.0.0<1.0.1"]) {
    assert.equal(isHostVersionRange(good), true, good);
  }
});

test("host range components beyond safe integers are refused", () => {
  // 9007199254740992 is 2^53, where patch + 1 equals patch in a JS
  // number, so the unsatisfiable equal-bounds range there collapsed to
  // its own lower bound and passed. Caret and tilde increment a
  // component the same way, and a component past 2^53 is not even read
  // back as the digits written. All of them refuse outright.
  for (const badRange of [
    ">1.0.9007199254740992<=1.0.9007199254740992",
    "^9007199254740992.0.0",
    "~1.9007199254740992.0",
    "^0.0.9007199254740992",
    ">=1.0.9007199254740993",
    ">1.0.9007199254740991<=1.0.9007199254740991",
  ]) {
    assert.equal(isHostVersionRange(badRange), false, badRange);
  }
  // The largest safe component stays exact, its increments included.
  for (const good of [
    ">1.0.9007199254740990<=1.0.9007199254740991",
    "^9007199254740991.0.0",
    "~1.9007199254740991.0",
    "^0.0.9007199254740991",
  ]) {
    assert.equal(isHostVersionRange(good), true, good);
  }
});

test("imports, capabilities and collections stay inside what review approved", async () => {
  const thirdParty = base();
  rn(thirdParty.manifest).allowedImports = ["react", "lodash"];
  assert.ok(codes(await validateRnwArtifact(thirdParty.manifest, thirdParty.webBytes)).includes("MPS-RN-008"));

  const undeclared = base();
  rn(undeclared.manifest).capabilities.required = ["settings.own@1", "share.host@1"];
  assert.ok(codes(await validateRnwArtifact(undeclared.manifest, undeclared.webBytes)).includes("MPS-RN-009"));

  const malformed = base();
  rn(malformed.manifest).capabilities.required = ["settings.own"];
  malformed.manifest.capabilities.requires = ["settings.own"];
  assert.ok(codes(await validateRnwArtifact(malformed.manifest, malformed.webBytes)).includes("MPS-RN-009"));

  const foreign = base();
  rn(foreign.manifest).collections = ["someone-elses"];
  assert.ok(codes(await validateRnwArtifact(foreign.manifest, foreign.webBytes)).includes("MPS-RN-010"));
});

test("the inventory is exact: sorted, unique, safe, and only the package", async () => {
  const unsorted = base();
  rn(unsorted.manifest).files.reverse();
  assert.ok(codes(await validateRnwArtifact(unsorted.manifest, unsorted.webBytes)).includes("MPS-RN-011"));

  const stray = base();
  rn(stray.manifest).files.push(fileOf(`${ROOT}/bundles/extra.js`, "extra"));
  rn(stray.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.ok(codes(await validateRnwArtifact(stray.manifest, stray.webBytes)).includes("MPS-RN-012"));

  const traversal = base();
  rn(traversal.manifest).files[0].path = `${ROOT}/../escape.js`;
  assert.ok(codes(await validateRnwArtifact(traversal.manifest, traversal.webBytes)).includes("MPS-RN-011"));

  const native = base();
  rn(native.manifest).files.push(fileOf(`${ROOT}/src/Helper.swift`, "swift"));
  rn(native.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.ok(codes(await validateRnwArtifact(native.manifest, native.webBytes)).includes("MPS-RN-013"));
});

test("bundles: one per platform, own media type, distinct, bounded, inventoried", async () => {
  const cases: Array<(m: Manifest) => void> = [
    (m) => { rn(m).bundles.web.mediaType = NATIVE_RN_MEDIA_TYPE; },
    (m) => { rn(m).bundles.ios.mediaType = WEB_RN_MEDIA_TYPE; },
    (m) => { delete rn(m).bundles.android; },
    (m) => { rn(m).bundles.web.path = rn(m).bundles.ios.path; },
    (m) => { rn(m).bundles.web.sizeBytes = MAX_BUNDLE_BYTES + 1; rebind(m); },
    (m) => { rn(m).bundles.web.sizeBytes = 0; rebind(m); },
    (m) => { rn(m).bundles.web.sha256 = "0".repeat(64); }, // inventory disagrees
    (m) => { rn(m).bundles.web.path = `${ROOT}/src/web.js`; },
  ];
  for (const mutate of cases) {
    const { manifest, webBytes } = base();
    mutate(manifest);
    assert.ok(codes(await validateRnwArtifact(manifest, webBytes)).includes("MPS-RN-015"));
  }
});

test("provenance binds the three-bundle set, not just the web bundle", async () => {
  const { manifest, webBytes } = base();
  // The ios bundle changes under the reviewed descriptor, inventory
  // re-agreed, provenance left as reviewed: the set no longer binds.
  rn(manifest).bundles.ios.sha256 = sha("a different ios bundle");
  const member = rn(manifest).files.find((f: Manifest) => f.path === rn(manifest).bundles.ios.path);
  member.sha256 = rn(manifest).bundles.ios.sha256;
  assert.ok(codes(await validateRnwArtifact(manifest, webBytes)).includes("MPS-RN-015"));

  const absent = base();
  delete absent.manifest.release.provenance.frontendSha256;
  assert.ok(codes(await validateRnwArtifact(absent.manifest, absent.webBytes)).includes("MPS-RN-015"));
});

test("the root is host-owned and the entries are inventoried source", async () => {
  const renamed = base();
  rn(renamed.manifest).entry.rootComponent = "NotesRoot";
  assert.ok(codes(await validateRnwArtifact(renamed.manifest, renamed.webBytes)).includes("MPS-RN-016"));

  const ghost = base();
  rn(ghost.manifest).entry.web = `${ROOT}/src/ghost.tsx`;
  assert.ok(codes(await validateRnwArtifact(ghost.manifest, ghost.webBytes)).includes("MPS-RN-016"));

  const asset = base();
  rn(asset.manifest).assets[0].sizeBytes = 5_242_881;
  assert.ok(codes(await validateRnwArtifact(asset.manifest, asset.webBytes)).includes("MPS-RN-017"));
});

test("oversized collections refuse by length alone: contents unexamined, refusals bounded", async () => {
  // A descriptor is untrusted: a collection over its declared bound must
  // cost one length check, not a scan of however much arrived, and never
  // a refusal per entry. The throwing first element proves the contents
  // are not examined at all -- a scan would refuse whole with
  // RNW-ARTIFACT-001 instead of naming the collection that is too big.
  const unexamined = (length: number): unknown[] => {
    const oversized: unknown[] = [];
    oversized.length = length;
    Object.defineProperty(oversized, "0", {
      enumerable: true,
      get() {
        throw new Error("oversized contents examined");
      },
    });
    return oversized;
  };
  const count = (found: string[], code: string) => found.filter((c) => c === code).length;

  const imports = base();
  rn(imports.manifest).allowedImports = unexamined(10_000);
  assert.deepEqual(codes(await validateRnwArtifact(imports.manifest, imports.webBytes)), ["MPS-RN-008"]);

  const caps = base();
  rn(caps.manifest).capabilities.required = unexamined(10_000);
  assert.deepEqual(codes(await validateRnwArtifact(caps.manifest, caps.webBytes)), ["MPS-RN-009"]);

  const collections = base();
  rn(collections.manifest).collections = unexamined(10_000);
  assert.deepEqual(codes(await validateRnwArtifact(collections.manifest, collections.webBytes)), ["MPS-RN-010"]);

  // Files and assets also strand the members that pointed at them, so
  // those refusals follow -- bounded by the contract (three bundles, one
  // entry, the declared assets), never by how much input arrived.
  const files = base();
  rn(files.manifest).files = unexamined(10_000);
  const fileCodes = codes(await validateRnwArtifact(files.manifest, files.webBytes));
  assert.equal(count(fileCodes, "MPS-RN-011"), 1);
  assert.ok(!fileCodes.includes("RNW-ARTIFACT-001"), fileCodes.join(","));
  assert.ok(fileCodes.length <= 6, fileCodes.join(","));

  const assets = base();
  rn(assets.manifest).assets = unexamined(10_000);
  const assetCodes = codes(await validateRnwArtifact(assets.manifest, assets.webBytes));
  assert.equal(count(assetCodes, "MPS-RN-017"), 1);
  assert.ok(!assetCodes.includes("RNW-ARTIFACT-001"), assetCodes.join(","));
  assert.ok(assetCodes.length <= 2, assetCodes.join(","));
});

test("duplicate asset declarations refuse, like every other exact inventory", async () => {
  const same = base();
  rn(same.manifest).assets.push({ ...rn(same.manifest).assets[0] });
  assert.ok(codes(await validateRnwArtifact(same.manifest, same.webBytes)).includes("MPS-RN-017"));

  // The path is what must be unique, not the whole declaration: the same
  // inventoried file declared again under another media type is still a
  // duplicate, never two assets.
  const retyped = base();
  rn(retyped.manifest).assets.push({ ...rn(retyped.manifest).assets[0], mediaType: "image/jpeg" });
  assert.ok(codes(await validateRnwArtifact(retyped.manifest, retyped.webBytes)).includes("MPS-RN-017"));
});

test("a dot segment cannot declare one file twice or share a bundle", async () => {
  // The schema path pattern admits a "." segment, but bundles/./ios.js
  // and bundles/ios.js name one file. As different strings they passed
  // the unique-inventory and distinct-bundle checks, so one file could
  // carry conflicting hashes and serve two platforms at once.
  const shared = base();
  const webPath = `${ROOT}/bundles/./ios.js`;
  const webFile = rn(shared.manifest).files.find(
    (f: Manifest) => f.path === rn(shared.manifest).bundles.web.path,
  );
  webFile.path = webPath;
  rn(shared.manifest).bundles.web.path = webPath;
  rn(shared.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.ok(codes(await validateRnwArtifact(shared.manifest, shared.webBytes)).includes("MPS-RN-011"));

  const twice = base();
  rn(twice.manifest).files.push(fileOf(`${ROOT}/src/./index.tsx`, "different source\n"));
  rn(twice.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.ok(codes(await validateRnwArtifact(twice.manifest, twice.webBytes)).includes("MPS-RN-011"));
});

test("case alone cannot declare one file twice or share a bundle", async () => {
  // Inventory paths must be unique, and uniqueness has to mean file
  // uniqueness: bundles/IOS.js and bundles/ios.js are two strings but
  // one file on a case-insensitive filesystem, so one file could carry
  // conflicting hashes and serve two platforms at once. Paths here are
  // ASCII only, so case folding is exact, and an honestly cased name
  // that collides with nothing still passes.
  const shared = base();
  const webPath = `${ROOT}/bundles/IOS.js`;
  const webFile = rn(shared.manifest).files.find(
    (f: Manifest) => f.path === rn(shared.manifest).bundles.web.path,
  );
  webFile.path = webPath;
  rn(shared.manifest).bundles.web.path = webPath;
  rn(shared.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.ok(codes(await validateRnwArtifact(shared.manifest, shared.webBytes)).includes("MPS-RN-011"));

  const twice = base();
  rn(twice.manifest).files.push(fileOf(`${ROOT}/src/Index.tsx`, "different source\n"));
  rn(twice.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.ok(codes(await validateRnwArtifact(twice.manifest, twice.webBytes)).includes("MPS-RN-011"));

  const cased = base();
  rn(cased.manifest).files.push(fileOf(`${ROOT}/src/Notes.tsx`, "export {};\n"));
  rn(cased.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.equal((await validateRnwArtifact(cased.manifest, cased.webBytes)).ok, true);
});

test("one inventoried path cannot be both a file and a directory", async () => {
  // The exact inventory names every file in the package, so its paths
  // have to be able to coexist: src/index.tsx is a file, and
  // src/index.tsx/extra.ts needs that same path to be a directory. No
  // such package exists on any filesystem, yet string uniqueness,
  // sorting and the source rules each passed on their own. Case folding
  // applies here too, for the same reason it applies to uniqueness.
  const nested = base();
  rn(nested.manifest).files.push(fileOf(`${ROOT}/src/index.tsx/extra.ts`, "export {};\n"));
  rn(nested.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.ok(codes(await validateRnwArtifact(nested.manifest, nested.webBytes)).includes("MPS-RN-011"));

  const cased = base();
  rn(cased.manifest).files.push(fileOf(`${ROOT}/src/Index.tsx/extra.ts`, "export {};\n"));
  rn(cased.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.ok(codes(await validateRnwArtifact(cased.manifest, cased.webBytes)).includes("MPS-RN-011"));

  // A real subdirectory, and a sibling whose name merely starts with a
  // file's name, are both honest shapes and still pass.
  const honest = base();
  rn(honest.manifest).files.push(fileOf(`${ROOT}/src/notes/list.ts`, "export {};\n"));
  rn(honest.manifest).files.push(fileOf(`${ROOT}/src/index.tsx-extra.ts`, "export {};\n"));
  rn(honest.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.equal((await validateRnwArtifact(honest.manifest, honest.webBytes)).ok, true);
});

test("case cannot smuggle a native project or vendored dependency", async () => {
  // Native extensions were already folded, and inventory uniqueness is
  // case-insensitive, but the forbidden directory names were matched as
  // written: src/NODE_MODULES/dependency.ts is the same directory as
  // node_modules on a case-insensitive filesystem, yet passed as honest
  // source. The same spelling trick hid ios, android and Pods.
  for (const segment of ["IOS", "Android", "pods", "NODE_MODULES"]) {
    const smuggled = base();
    rn(smuggled.manifest).files.push(
      fileOf(`${ROOT}/src/${segment}/dependency.ts`, "export {};\n"),
    );
    rn(smuggled.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
    assert.ok(
      codes(await validateRnwArtifact(smuggled.manifest, smuggled.webBytes)).includes("MPS-RN-013"),
      segment,
    );
  }

  // Whole segments only: a directory whose name merely contains a
  // forbidden name is honest source and still passes.
  const honest = base();
  rn(honest.manifest).files.push(fileOf(`${ROOT}/src/ios-notes/list.ts`, "export {};\n"));
  rn(honest.manifest).files.sort((a: Manifest, b: Manifest) => (a.path < b.path ? -1 : 1));
  assert.equal((await validateRnwArtifact(honest.manifest, honest.webBytes)).ok, true);
});

test("the bytes in hand are recomputed: tampered, truncated and swapped refuse", async () => {
  const { manifest, webBytes } = base();
  const tampered = new Uint8Array(webBytes);
  tampered[0] = tampered[0]! ^ 1;
  assert.ok(codes(await validateRnwArtifact(manifest, tampered)).includes("MPS-RN-014"));
  assert.ok(codes(await validateRnwArtifact(manifest, webBytes.slice(0, -1))).includes("MPS-RN-014"));
  assert.ok(codes(await validateRnwArtifact(manifest, new Uint8Array())).includes("MPS-RN-014"));
});

test("plain JavaScript registering the one root, and nothing else", async () => {
  const hermes = base();
  const hermesBytes = setWebBytes(
    hermes.manifest,
    new Uint8Array([0xc6, 0x1f, 0xbc, 0x03, 0xc1, 0x03, 0x19, 0x1f, ...new TextEncoder().encode(WEB_JS)]),
  );
  assert.ok(codes(await validateRnwArtifact(hermes.manifest, hermesBytes)).includes("MPS-RN-015"));

  const nul = base();
  const nulBytes = setWebBytes(nul.manifest, new Uint8Array([...nul.webBytes, 0]));
  assert.ok(codes(await validateRnwArtifact(nul.manifest, nulBytes)).includes("MPS-RN-015"));

  const rootless = base();
  const rootlessBytes = setWebBytes(rootless.manifest, new TextEncoder().encode("export {};\n"));
  assert.ok(codes(await validateRnwArtifact(rootless.manifest, rootlessBytes)).includes("MPS-RN-015"));

  const notText = base();
  const notTextBytes = setWebBytes(notText.manifest, new Uint8Array([...notText.webBytes, 0xff, 0xfe]));
  assert.ok(codes(await validateRnwArtifact(notText.manifest, notTextBytes)).includes("MPS-RN-015"));
});

test("the shell's own bindings: resolved product, placement kind, served type", async () => {
  const { manifest, webBytes } = base();
  assert.ok(codes(await validateRnwArtifact(manifest, webBytes, { productId: "com.example.other" })).includes("RNW-ARTIFACT-002"));
  assert.ok(codes(await validateRnwArtifact(manifest, webBytes, { kind: "panel" })).includes("RNW-ARTIFACT-002"));
  assert.ok(codes(await validateRnwArtifact(manifest, webBytes, { servedMediaType: NATIVE_RN_MEDIA_TYPE })).includes("RNW-ARTIFACT-003"));
  assert.ok(codes(await validateRnwArtifact(manifest, webBytes, { servedMediaType: "text/javascript" })).includes("RNW-ARTIFACT-003"));
});

test("a descriptor that throws while being read refuses whole", async () => {
  const { webBytes } = base();
  const hostile = {};
  Object.defineProperty(hostile, "schema", {
    enumerable: true,
    get() {
      throw new Error("boom");
    },
  });
  assert.ok(codes(await validateRnwArtifact(hostile, webBytes)).includes("RNW-ARTIFACT-001"));
});

test("every refusal found is reported, not just the first", async () => {
  const { manifest, webBytes } = base();
  rn(manifest).versions.react = "18.0.0";
  rn(manifest).network = "declared";
  const found = codes(await validateRnwArtifact(manifest, webBytes));
  assert.ok(found.includes("MPS-RN-007") && found.includes("MPS-RN-005"));
});

test("contract.ts still holds the MPS 1.1 pins this gate consumes", () => {
  assert.deepEqual(RUNTIME_PINS, { react: "19.2.3", reactNative: "0.87.1", reactNativeWeb: "0.22.0" });
  assert.equal(BRIDGE_VERSION, "0.1.0");
  assert.equal(MAX_BUNDLE_BYTES, 12_000_000);
  // settings.own caps live in the bridge, not re-decided here; held so a
  // drift in either place is a failing test, not a silent second rule.
  assert.equal(LIMITS.maxSettingsBytes, 65_536);
  assert.equal(LIMITS.maxSettingsKeys, 64);
});

test("the gate stays unmounted and only the signing site's local checker reads package bytes", () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
    );
  const importers = walk("apps/web/src").filter(path => readFileSync(path, "utf8").includes("artifact-gate"));
  assert.deepEqual(importers.sort(), ["apps/web/src/lib/package-intake.ts", "apps/web/src/lib/rn-package.ts"]);
  const hints = readFileSync(importers[0]!, "utf8");
  assert.doesNotMatch(hints, /validateRnwArtifact/);
  for (const path of importers) {
    assert.doesNotMatch(readFileSync(path, "utf8"),
      /mountContribution|BridgeSession|iframe-host|\bfetch\(|\.authed|\bimport\(|\beval\(|createObjectURL|createElement/);
  }
});

// Exercise the signing site's local checker with the same RN host fixture.
// No external module source, registry metadata or real signatures are used.
function testArchive(change = "") {
  const { manifest, contents } = base();
  manifest.source = { provider: "github", repository: "example/notes" };
  const path = rn(manifest).bundles.ios.path;
  if (change === "development") {
    const dev = String(contents[path]).replace("__DEV__=false", "__DEV__=true");
    contents[path] = dev;
    Object.assign(rn(manifest).bundles.ios, fileOf(path, dev));
    rebind(manifest);
  }
  contents["modula.product.json"] = JSON.stringify(manifest);
  if (change === "extra") contents[ROOT + "/src/unlisted.ts"] = "export {};";
  if (change === "inventory") contents[path] = "changed";
  contents["hashes.json"] = JSON.stringify({
    algorithm: "sha256", files: Object.fromEntries(Object.entries(contents).map(([k, v]) => [k, sha(v)])),
  });
  if (change === "tamper") contents[path] = "changed";
  const blocks: Buffer[] = [];
  for (const [file, value] of Object.entries(contents)) {
    const bytes = Buffer.from(value as Uint8Array);
    const h = Buffer.alloc(512);
    h.write(file === path && change === "traversal" ? "../x" : file === path && change === "duplicate" ? "hashes.json" : file);
    h.write(bytes.length.toString(8).padStart(11, "0"), 124);
    h.fill(32, 148, 156);
    h.write(change === "link" ? "2" : "0", 156);
    h.write("ustar\0"+"00", 257);
    h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0") + "\0 ", 148);
    if (change === "header") h[90] = 50;
    blocks.push(h, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  if (change === "trailing") blocks.push(Buffer.alloc(512, 1));
  return new File([new Uint8Array(gzipSync(Buffer.concat(blocks)))], "example.modula");
}

test("package check compares all three bundles and each archived digest", async () => {
  const archive = testArchive();
  const result = await inspectReactNativePackage(archive);
  assert.equal(result.packageSha256, sha(new Uint8Array(await archive.arrayBuffer())));
  assert.equal(result.id, "com.example.notes");
  assert.equal(result.surface, "module");
  assert.equal(result.fileCount, 8);
  assert.equal(result.bytes.web, Buffer.byteLength(WEB_JS));
  await assert.rejects(inspectReactNativePackage(testArchive("tamper")), /hashes.json/);
  await assert.rejects(inspectReactNativePackage(testArchive("inventory")), /inventory differs/);
  await assert.rejects(inspectReactNativePackage(testArchive("extra")), /undeclared/);
  await assert.rejects(inspectReactNativePackage(testArchive("development")), /production Metro/);
});

test("local archive check rejects corrupt headers, links, duplicate names, traversal and trailing data", async () => {
  for (const what of ["header", "link", "duplicate", "traversal", "trailing"]) {
    await assert.rejects(inspectReactNativePackage(testArchive(what)), /regular-file archive/, what);
  }
  await assert.rejects(inspectReactNativePackage(new File(["x"], "example.tgz")), /gzip/);
});

test("RN intake requires matched 1.1 metadata, placement, platform declarations and toolchain", () => {
  const product = (surface = "module") => {
    const { manifest } = base();
    manifest.source = { provider: "github", repository: "example/notes" };
    manifest.identity.kind = rn(manifest).kind = surface;
    return manifest;
  };
  const read = (m: Manifest) => readProductManifest(JSON.stringify(m));
  for (const surface of ["module", "tab", "panel"]) {
    const manifest = product(surface);
    manifest.identity.visibility = "PUBLIC";
    manifest.signingKey = "ignored";
    const hint = read(manifest);
    assert.equal(hint.runtime?.mode, "react-native");
    assert.equal(hint.kind, surface);
    assert.equal("visibility" in hint || "signingKey" in hint, false);
  }
  const embedded = product("panel");
  embedded.identity.kind = "addon";
  assert.throws(() => read(embedded));
  embedded.contributions = [{ placement: "panel" }];
  assert.equal(read(embedded).kind, "addon");
  for (const corrupt of [
    (m: Manifest) => { m.schema = "modula.product.1.0"; m.productStandard = "1.0"; },
    (m: Manifest) => { m.productStandard = "1.0"; },
    (m: Manifest) => { m.identity.kind = "game"; },
    (m: Manifest) => { rn(m).versions.reactNative = "latest"; },
    (m: Manifest) => { rn(m).versions.bridge = "2.0.0"; },
    (m: Manifest) => { delete rn(m).bundles.ios; },
    (m: Manifest) => { rn(m).bundles.web.mediaType = NATIVE_RN_MEDIA_TYPE; },
    (m: Manifest) => { rn(m).bundles.android.path = rn(m).bundles.ios.path; },
  ]) {
    const m = product();
    corrupt(m);
    assert.throws(() => read(m));
  }
});
