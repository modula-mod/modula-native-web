import { inspectPrepared } from "../apps/web/src/lib/studio-creator";
// Unit tests for the React Native package inspector
// (apps/web/src/lib/rn-package.ts): the browser-side reader for
// .modula / .tgz contribution packages. It hand-rolls a bounded ustar
// parser over gzip, validates paths, header checksums and caps, then
// cross-checks a SHA-256 inventory (hashes.json) and the manifest's
// declared React Native files before the artifact gate runs.
//
// Fixtures are test doubles built in this file: small ustar archives
// gzipped in-test, with real SHA-256 hashes over fixture bytes and a
// manifest copied in shape from the MPS 1.1 fixture in
// tests/rnw-artifact-gate.test.ts. Nothing here is a real contribution,
// and nothing is mounted, fetched, installed or extracted to disk.
//
// Coverage, honestly: the valid-package path IS covered (one minimal
// valid archive passes with its summary fields checked), alongside the
// refusal paths below. Some refusal paths are also exercised from
// tests/rnw-artifact-gate.test.ts (tampered digest, undeclared file,
// development bundle, corrupt header, link, duplicate, traversal,
// trailing data, non-gzip); this file extends that coverage to the
// inspector's own pre-manifest stages (extension / size / inflated
// caps, ustar magic, version, size field, padding, truncation, path
// segments, the 320-file cap, prefix joining) and to its later stages
// (missing manifest / hashes / web bundle, non-React-Native manifest,
// inventory shape, declared-file agreement, native bundle bytes).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { crc32, gzipSync } from "node:zlib";
import { inspectReactNativePackage } from "../apps/web/src/lib/rn-package";
import {
  NATIVE_RN_MEDIA_TYPE,
  WEB_RN_MEDIA_TYPE,
} from "../packages/rn-host/src/contract";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Manifest = Record<string, any>;

const sha = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes as Uint8Array).digest("hex");
const ROOT = "frontend/react-native";
const METRO_PRELUDE =
  "var __BUNDLE_START_TIME__=globalThis.nativePerformanceNow?nativePerformanceNow():Date.now(),__DEV__=false,";
const WEB_JS =
  'AppRegistry.registerComponent("ModulaContributionRoot", () => Notes);\n';
const enc = (s: string) => new TextEncoder().encode(s);

// ---------------------------------------------------------------------------
// ustar + gzip fixture builder
// ---------------------------------------------------------------------------

type Entry = {
  path: string;
  content: Uint8Array;
  /** Split the path across the ustar prefix (345) and name (0) fields. */
  prefix?: string;
  typeflag?: string;
  /** Rewrite the header after its checksum has been computed. */
  corruptHeader?: (h: Buffer) => void;
  /** Write this raw size field instead of the real octal size. */
  sizeField?: string;
  /** Write this raw magic field instead of "ustar\0". */
  magic?: string;
  /** Write this raw version field instead of "00". */
  version?: string;
  /** Set one padding byte after the content to a non-zero value. */
  dirtyPadding?: boolean;
};

function tar(entries: Entry[], opts: { endBlocks?: boolean; trailing?: Buffer } = {}): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const h = Buffer.alloc(512);
    h.write(entry.prefix ? entry.path.slice(entry.prefix.length + 1) : entry.path, 0, 100);
    h.write((entry.sizeField ?? entry.content.length.toString(8).padStart(11, "0")), 124, 12);
    h.fill(32, 148, 156);
    h.write(entry.typeflag ?? "0", 156, 1);
    h.write((entry.magic ?? "ustar\0") + (entry.version ?? "00"), 257, 8);
    if (entry.prefix) h.write(entry.prefix, 345, 155);
    h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0") + "\0 ", 148, 8);
    entry.corruptHeader?.(h);
    const padding = Buffer.alloc((512 - (entry.content.length % 512)) % 512);
    if (entry.dirtyPadding && padding.length) padding[0] = 1;
    blocks.push(h, Buffer.from(entry.content), padding);
  }
  if (opts.endBlocks !== false) blocks.push(Buffer.alloc(1024));
  if (opts.trailing) blocks.push(opts.trailing);
  return Buffer.concat(blocks);
}

function archive(entries: Entry[], name = "example.modula", opts?: Parameters<typeof tar>[1]): File {
  return new File([new Uint8Array(gzipSync(tar(entries, opts)))], name);
}

const entry = (path: string, content: string | Uint8Array, extra: Partial<Entry> = {}): Entry => ({
  path,
  content: typeof content === "string" ? enc(content) : content,
  ...extra,
});

// ---------------------------------------------------------------------------
// A minimal valid package, in the shape of the rnw-artifact-gate fixture
// ---------------------------------------------------------------------------

function fileOf(path: string, content: string | Uint8Array) {
  const bytes = typeof content === "string" ? enc(content) : content;
  return { path, sha256: sha(bytes), sizeBytes: bytes.length };
}

function rebind(m: Manifest): void {
  const rn = m.frontend.reactNative;
  for (const b of Object.values(rn.bundles) as Manifest[]) {
    const member = rn.files.find((f: Manifest) => f.path === b.path);
    if (member) Object.assign(member, { sha256: b.sha256, sizeBytes: b.sizeBytes });
  }
  const preimage =
    (["ios", "android", "web"] as const)
      .map((p) => `${p} ${rn.bundles[p].sha256} ${rn.bundles[p].sizeBytes}`)
      .join("\n") + "\n";
  m.release.provenance.frontendSha256 = sha(preimage);
}

/** Contents of a valid package. `mutate` runs on the raw contents before
 *  the manifest and hashes are derived from them, so a mutation stays
 *  internally consistent unless the test deliberately breaks agreement
 *  afterwards via `after` on the finished entry list. */
function validEntries(
  mutate?: (contents: Record<string, string | Uint8Array>) => void,
  after?: (entries: Entry[], contents: Record<string, string | Uint8Array>, manifest: Manifest) => Entry[],
): Entry[] {
  const contents: Record<string, string | Uint8Array> = {
    [`${ROOT}/assets/icon.png`]: new Uint8Array([137, 80, 78, 71]),
    [`${ROOT}/build.json`]: "{}\n",
    [`${ROOT}/bundles/android.js`]: `${METRO_PRELUDE}android ModulaContributionRoot`,
    [`${ROOT}/bundles/ios.js`]: `${METRO_PRELUDE}ios ModulaContributionRoot`,
    [`${ROOT}/bundles/web.js`]: WEB_JS,
    [`${ROOT}/src/index.tsx`]: "export {};\n",
    [`${ROOT}/src/index.web.tsx`]: "export {};\n",
  };
  mutate?.(contents);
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
    source: { provider: "github", repository: "example/notes" },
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
  contents["modula.product.json"] = JSON.stringify(manifest);
  contents["hashes.json"] = JSON.stringify({
    algorithm: "sha256",
    files: Object.fromEntries(Object.entries(contents).map(([k, v]) => [k, sha(v)])),
  });
  const entries = Object.entries(contents).map(([p, v]) => entry(p, v));
  return after ? after(entries, contents, manifest) : entries;
}

const validFile = (mutate?: Parameters<typeof validEntries>[0], after?: Parameters<typeof validEntries>[1]) =>
  archive(validEntries(mutate, after));

/** Replace one finished entry's content without updating anything else. */
const replaceEntry = (entries: Entry[], path: string, content: string) =>
  entries.map((e) => (e.path === path ? entry(path, content) : e));

// ---------------------------------------------------------------------------
// Archive-level refusals (before any manifest is read)
// ---------------------------------------------------------------------------

test("checks installation tarballs without changing the release digest or mixing roots", async () => {
  const members = validEntries().map(e => ({...e, path: "package/" + e.path}));
  const pack = archive(members, "release.tgz");
  assert.equal((await inspectReactNativePackage(pack)).packageSha256, sha(new Uint8Array(await pack.arrayBuffer())));
  await assert.rejects(inspectReactNativePackage(archive([...members, entry("modula.product.json", "{}")], "mixed.tgz")));
  const corrupted = members.map(e => e.path.endsWith("/src/index.tsx") ? entry(e.path, "changed") : e);
  await assert.rejects(inspectReactNativePackage(archive(corrupted, "corrupt.tgz")));
});

test("refuses a wrong extension, an empty file and an archive over 50 MiB", async () => {
  const good = validEntries();
  await assert.rejects(inspectReactNativePackage(archive(good, "example.zip")), /Choose one \.modula or \.tgz/);
  await assert.rejects(inspectReactNativePackage(archive(good, "example")), /Choose one \.modula or \.tgz/);
  await assert.rejects(inspectReactNativePackage(new File([], "example.modula")), /Choose one \.modula or \.tgz/);
  const oversized = new File([new Uint8Array(50 * 1024 * 1024 + 1)], "example.tgz");
  await assert.rejects(inspectReactNativePackage(oversized), /up to 50 MiB/);
});

test("refuses bytes that are not a readable gzip archive", async () => {
  await assert.rejects(inspectReactNativePackage(new File(["not gzip"], "example.modula")), /Unreadable gzip/);
  const truncated = new File([new Uint8Array(gzipSync(tar([entry("a.txt", "hi")]))).subarray(0, 12)], "example.tgz");
  await assert.rejects(inspectReactNativePackage(truncated), /Unreadable gzip/);
});

test("refuses an archive whose inflated tar exceeds 64 MiB", async () => {
  // One large, highly compressible file: the .modula stays small while
  // the inflated tar passes the inspector's inflated cap.
  const big = entry("big.bin", new Uint8Array(65 * 1024 * 1024));
  await assert.rejects(inspectReactNativePackage(archive([big])), /exceeds 64 MiB/);
});

test("refuses ustar headers with a bad checksum, magic, version, type or size field", async () => {
  const cases: Entry[] = [
    entry("a.txt", "hi", { corruptHeader: (h) => { h[0] = h[0]! ^ 1; } }), // checksum no longer agrees
    entry("a.txt", "hi", { magic: "notustar" }),
    entry("a.txt", "hi", { version: "99" }),
    entry("a.txt", "hi", { typeflag: "5" }), // a directory, not a regular file
    entry("a.txt", "hi", { sizeField: "99999999999" }), // not octal
    entry("a.txt", "hi", { sizeField: "           " }), // not the bounded octal shape
  ];
  for (const bad of cases) {
    await assert.rejects(inspectReactNativePackage(archive([bad])), /regular-file archive/);
  }
});

test("refuses duplicate, traversal, dot, empty and illegal path segments", async () => {
  const cases: Entry[][] = [
    [entry("a.txt", "one"), entry("a.txt", "two")],
    [entry("../escape.txt", "x")],
    [entry("a/../b.txt", "x")],
    [entry("a/./b.txt", "x")],
    [entry("a//b.txt", "x")],
    [entry("bad name.txt", "x")],
    [entry("a/b$c.txt", "x")],
    [entry("/absolute.txt", "x")],
  ];
  for (const entries of cases) {
    await assert.rejects(inspectReactNativePackage(archive(entries)), /regular-file archive/);
  }
});

test("the ustar prefix field is joined before paths are checked", async () => {
  // The same effective path spelled once directly and once through the
  // prefix field (name field holds only "file.txt") is still a duplicate.
  const entries = [
    entry("frontend/file.txt", "one"),
    entry("frontend/file.txt", "two", { prefix: "frontend" }),
  ];
  await assert.rejects(inspectReactNativePackage(archive(entries)), /regular-file archive/);
});

test("refuses non-zero padding, a truncated tar and data after the end blocks", async () => {
  await assert.rejects(
    inspectReactNativePackage(archive([entry("a.txt", "hi", { dirtyPadding: true })])),
    /regular-file archive/,
  );
  await assert.rejects(
    inspectReactNativePackage(archive([entry("a.txt", "hi")], "example.modula", { endBlocks: false })),
    /regular-file archive/,
  );
  await assert.rejects(
    inspectReactNativePackage(archive([entry("a.txt", "hi")], "example.modula", { trailing: Buffer.alloc(512, 1) })),
    /regular-file archive/,
  );
});

test("refuses an archive with more than 320 files", async () => {
  const many = Array.from({ length: 321 }, (_, i) => entry(`f${i}.txt`, "x"));
  await assert.rejects(inspectReactNativePackage(archive(many)), /regular-file archive/);
});

// ---------------------------------------------------------------------------
// The valid path
// ---------------------------------------------------------------------------

test("a minimal valid package passes with its summary bound to the bytes", async () => {
  const file = validFile();
  const result = await inspectReactNativePackage(file);
  assert.equal(result.id, "com.example.notes");
  assert.equal(result.version, "1.0.0");
  assert.equal(result.name, "Notes");
  assert.equal(result.repository, "example/notes");
  assert.equal(result.mode, "react-native");
  assert.equal(result.surface, "module");
  // Every archived file except hashes.json itself is inventoried.
  assert.equal(result.fileCount, 8);
  assert.equal(result.bytes.web, enc(WEB_JS).length);
  assert.equal(result.packageSha256, sha(new Uint8Array(await file.arrayBuffer())));
  assert.match(result.frontendSha256, /^[a-f0-9]{64}$/);
});

// ---------------------------------------------------------------------------
// Manifest and inventory stages
// ---------------------------------------------------------------------------

test("refuses a package missing its product manifest, hashes or web bundle", async () => {
  const noManifest = validFile(undefined, (entries) => entries.filter((e) => e.path !== "modula.product.json"));
  await assert.rejects(inspectReactNativePackage(noManifest), /Missing or oversized modula\.product\.json/);
  const noHashes = validFile(undefined, (entries) => entries.filter((e) => e.path !== "hashes.json"));
  await assert.rejects(inspectReactNativePackage(noHashes), /Missing or oversized hashes\.json/);
  const noWeb = validFile(undefined, (entries) => entries.filter((e) => e.path !== `${ROOT}/bundles/web.js`));
  await assert.rejects(inspectReactNativePackage(noWeb), /web bundle is missing/);
});

test("refuses an oversized product manifest and a non-React-Native manifest", async () => {
  const oversized = validFile(undefined, (entries) =>
    replaceEntry(entries, "modula.product.json", " ".repeat(512 * 1024 + 1)));
  await assert.rejects(inspectReactNativePackage(oversized), /Missing or oversized modula\.product\.json/);

  const legacy = JSON.stringify({
    schema: "modula.product.1.0",
    publisher: { id: "example" },
    identity: { id: "org.example.game", displayName: "Sample", kind: "game", version: "1.0.0" },
    source: { provider: "github", repository: "https://github.com/example/sample.git" },
    frontend: { mode: "declarative" },
  });
  const entries = [
    entry("modula.product.json", legacy),
    entry("hashes.json", JSON.stringify({ algorithm: "sha256", files: { "modula.product.json": sha(legacy) } })),
  ];
  await assert.rejects(inspectReactNativePackage(archive(entries)), /no MPS 1\.1 React Native frontend/);
});

test("refuses an unreadable, wrong-algorithm or incomplete hashes.json", async () => {
  const unreadable = validFile(undefined, (entries) => replaceEntry(entries, "hashes.json", "not json"));
  await assert.rejects(inspectReactNativePackage(unreadable), /Unreadable hashes\.json/);

  const wrongAlgorithm = validFile(undefined, (entries, contents) => {
    const parsed = JSON.parse(contents["hashes.json"] as string);
    parsed.algorithm = "sha512";
    return replaceEntry(entries, "hashes.json", JSON.stringify(parsed));
  });
  await assert.rejects(inspectReactNativePackage(wrongAlgorithm), /inventory is incomplete/);

  const incomplete = validFile(undefined, (entries, contents) => {
    const parsed = JSON.parse(contents["hashes.json"] as string);
    delete parsed.files[`${ROOT}/build.json`];
    return replaceEntry(entries, "hashes.json", JSON.stringify(parsed));
  });
  await assert.rejects(inspectReactNativePackage(incomplete), /inventory is incomplete/);
});

test("refuses a file whose bytes differ from hashes.json", async () => {
  const tampered = validFile(undefined, (entries) =>
    replaceEntry(entries, `${ROOT}/build.json`, "changed\n"));
  await assert.rejects(inspectReactNativePackage(tampered), /differs from hashes\.json/);
});

test("refuses when the manifest's declared React Native files disagree with the pack", async () => {
  // Break only the declared size of a non-bundle file in rn.files, then
  // re-agree hashes.json with the edited manifest: the SHA-256
  // inventory passes, the artifact gate (which is handed only the web
  // bundle bytes) passes, and the inspector's own declared-file
  // agreement check is the one that must refuse.
  const diverged = validFile(undefined, (entries, contents) => {
    const manifest = JSON.parse(contents["modula.product.json"] as string) as Manifest;
    manifest.frontend.reactNative.files.find(
      (f: Manifest) => f.path === `${ROOT}/src/index.tsx`,
    ).sizeBytes += 1;
    const withManifest = replaceEntry(entries, "modula.product.json", JSON.stringify(manifest));
    const files: Record<string, string> = {};
    for (const e of withManifest) if (e.path !== "hashes.json") files[e.path] = sha(e.content);
    return replaceEntry(withManifest, "hashes.json", JSON.stringify({ algorithm: "sha256", files }));
  });
  await assert.rejects(inspectReactNativePackage(diverged), /React Native inventory differs/);
});

test("refuses native bundles without the Metro prelude, the root, or with a NUL", async () => {
  const noPrelude = validFile((contents) => {
    contents[`${ROOT}/bundles/android.js`] = "android ModulaContributionRoot";
  });
  await assert.rejects(inspectReactNativePackage(noPrelude), /Rebuild the android bundle/);

  const noRoot = validFile((contents) => {
    contents[`${ROOT}/bundles/ios.js`] = `${METRO_PRELUDE}ios only`;
  });
  await assert.rejects(inspectReactNativePackage(noRoot), /Rebuild the ios bundle/);

  const withNul = validFile((contents) => {
    const ios = enc(contents[`${ROOT}/bundles/ios.js`] as string);
    contents[`${ROOT}/bundles/ios.js`] = new Uint8Array([...ios, 0]);
  });
  await assert.rejects(inspectReactNativePackage(withNul), /Rebuild the ios bundle/);
});

test("Studio review binds the identity, publisher, platform, version and archive to the submitted recipe", async () => {
  const input = {kind: "module" as const, productId: "com.example.notes", version: "1.0.0", title: "Notes",
    repository: "example/notes", publisherId: "example", items: ["One"], notes: "", contact: ""};
  const data = Buffer.from(await validFile().arrayBuffer());
  const result = {archive: data.toString("base64"), sha256: createHash("sha256").update(data).digest("hex"),
    releaseTag: "com.example.notes-v1.0.0", commit: "a".repeat(40),
    packageSha256: "b".repeat(64), reviewSha256: "c".repeat(64)};
  assert.equal((await inspectPrepared(input, result, true)).file.name, "com.example.notes-1.0.0.modula");
  await assert.rejects(inspectPrepared({...input, publisherId: "other"}, result, true));
  await assert.rejects(inspectPrepared({...input, kind: "panel"}, result, false));
  await assert.rejects(inspectPrepared({...input, version: "2.0.0"}, result, true));
  await assert.rejects(inspectPrepared(input, {...result, sha256: "e".repeat(64)}, true));
  await assert.rejects(inspectPrepared(input, {...result, reviewSha256: ""}, true));
});

// The descriptor is generated from verified bytes, never copied from the package.
function developmentCopy(settings: boolean, mutate: (manifest: Manifest) => void = () => {}) {
  return validEntries(undefined, (_entries, contents, manifest) => {
    Object.assign(manifest.identity, {visibility: "private", status: "development"});
    manifest.release.channel = "development";
    const requires = settings ? ["settings.own@1"] : [];
    manifest.capabilities = {requires, provides: [], requests: []};
    manifest.permissions = [];
    manifest.network = {class: "none"};
    manifest.backend = {mode: "none"};
    manifest.frontend.reactNative.collections = [];
    manifest.frontend.reactNative.capabilities.required = requires;
    mutate(manifest);
    contents["modula.product.json"] = JSON.stringify(manifest);
    const files = Object.entries(contents).filter(([k]) => k !== "hashes.json");
    contents["hashes.json"] = JSON.stringify({
      algorithm: "sha256", files: Object.fromEntries(files.map(([k, v]) => [k, sha(v)])),
    });
    return Object.entries(contents).map(([k, v]) => entry(k, v));
  });
}

test("iPhone ZIP has two fixed regular files and grants only the declared settings permission", async () => {
  for (const settings of [false, true]) {
    const entries = developmentCopy(settings);
    const {device} = await inspectReactNativePackage(archive(entries));
    assert.ok(device.kit);
    assert.equal(device.kit.placement, "Module");
    const zip = Buffer.from(await device.kit.archive().arrayBuffer());
    let offset = 0;
    const offsets: number[] = [];
    const read = (name: string) => {
      offsets.push(offset);
      assert.equal(zip.readUInt32LE(offset), 0x04034b50);
      assert.equal(zip.readUInt16LE(offset + 8), 0);
      assert.equal(zip.readUInt16LE(offset + 26), name.length);
      const crc = zip.readUInt32LE(offset + 14), length = zip.readUInt32LE(offset + 18);
      assert.equal(zip.readUInt32LE(offset + 22), length);
      offset += 30;
      assert.equal(zip.toString("utf8", offset, offset + name.length), name);
      offset += name.length;
      const bytes = zip.subarray(offset, offset + length);
      assert.equal(crc32(bytes), crc);
      offset += length;
      return bytes;
    };
    const bundle = read("ios.jsbundle");
    assert.equal(sha(bundle), sha(entries.find(e => e.path.endsWith("bundles/ios.js"))!.content));
    const descriptor = JSON.parse(read("ios-local-import.json").toString("utf8"));
    assert.deepEqual(descriptor, {
      contract: "modula.rn-local-import", contractVersion: "1", bridgeVersion: "0.1.0", platform: "ios",
      id: "com.example.notes", name: "Notes", version: "1.0.0", bundleSha256: sha(bundle),
      permissions: settings ? ["diagnostics.ready", "settings.own"] : ["diagnostics.ready"], collections: [],
    });
    assert.equal(zip.readUInt32LE(zip.length - 6), offset);
    for (const start of offsets) {
      assert.equal(zip.readUInt32LE(offset), 0x02014b50);
      assert.equal(zip.readUInt32LE(offset + 42), start);
      offset += 46 + zip.readUInt16LE(offset + 28);
    }
    assert.equal(offset, zip.length - 22);
    assert.equal(zip.readUInt32LE(offset), 0x06054b50);
    assert.equal(zip.readUInt16LE(offset + 10), 2);
    assert.ok(device.issues.some(x => x.includes("screenshot")));
    assert.equal(device.issues.some(x => x.includes("frontend-only")), settings);
  }
});

test("no iOS export for a release, a wrapped install or an unsupported capability", async () => {
  for (const alter of [
    (m: Manifest) => { m.source.releaseTag = "release-v1"; },
    (m: Manifest) => { m.release.channel = "beta"; },
    (m: Manifest) => { m.identity.visibility = "public"; },
    (m: Manifest) => { m.identity.version = "1.0.0-beta.1"; },
    (m: Manifest) => { m.permissions = ["records.write"]; },
    (m: Manifest) => { m.jobs = ["background"]; },
    (m: Manifest) => { m.capabilities.requests = ["settings.own@1"]; },
    (m: Manifest) => { m.network.class = "outbound"; },
  ]) {
    const file = archive(developmentCopy(false, alter));
    assert.equal((await inspectReactNativePackage(file)).device.kit, null);
  }
  assert.equal((await inspectReactNativePackage(archive(developmentCopy(false), "product.tgz"))).device.kit, null);
  const wrapped = developmentCopy(false).map(e => ({...e, path: "package/" + e.path}));
  assert.equal((await inspectReactNativePackage(archive(wrapped))).device.kit, null);
});
