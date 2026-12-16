import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inspectInstallPlan } from "../apps/web/src/lib/signing-install-plan";

const target = {id: "test.game", version: "2.0.1", hostVersion: "1.1.0", platform: "ios"};
const pair = {id: target.id, version: target.version, checksum: "a".repeat(64), repository: "team/game",
  commit: "b".repeat(40), tag: "v2.0.1"};
const signature = {algorithm: "Ed25519", keyId: "test", signature: "example"};
function component(packageId: string, version: string, hash: string) {
  return {
    packageId, version, schemaVersion: "modula.package.1", category: "web-runtime",
    releaseId: packageId === target.id ? "r1" : "r2", signature: {...signature},
    artifact: {compressedSizeBytes: 123, sha256: hash.repeat(64), download: {pathOrUrl: "https://other.invalid"}},
    platforms: ["ios"], dependencies: [] as {packageId: string}[],
    trust: {verified: true, publisherVerified: true, revoked: false},
  };
}
function fixture() {
  const root = component(target.id, target.version, "c");
  root.category = "game-content";
  root.dependencies.push({packageId: "test.engine"});
  const engine = component("test.engine", "4.2.1", "d");
  const lock = {requested: [target.id], schemaVersion: "modula.package-lock.1",
    packages: [engine, root], aggregateCompressedBytes: 246, aggregateInstalledEstimateBytes: 660};
  const release = {
    moduleId: target.id, version: target.version, releaseId: "r1", packageDigest: pair.checksum, revoked: false,
    trust: {publisherVerified: true, verified: true, signerRevoked: false, signatureState: "verified"},
    signature: {...signature}, artifacts: [{immutable: true, digest: root.artifact.sha256, size: 123}],
    provenance: {repository: pair.repository, releaseTag: pair.tag, commit: pair.commit},
  };
  const calls: string[] = [];
  const api = {async authedFetch(path: string, init?: {method?: string; body?: string}) {
    calls.push(path);
    if (init?.method === "POST") {
      assert.deepEqual(JSON.parse(init.body!), {version: target.version, platform: "ios", hostVersion: "1.1.0"});
      const canonical = JSON.stringify(lock, (_, v) => v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
      return {lock, lockSha256: createHash("sha256").update(canonical).digest("hex")};
    }
    return release;
  }};
  return {api, calls, lock, engine, root, release};
}

test("a device check sends no files, validates the outer archive separately and displays dependencies", async () => {
  const {api, calls} = fixture();
  const result = await inspectInstallPlan(api, target, pair);
  assert.deepEqual(result.packages.map(p => p.id), ["test.engine", target.id]);
  assert.equal(result.compared, true);
  assert.deepEqual(calls, [
    "/v1/modules/test.game/package-install-plan",
    "/v1/registry/releases/r1/descriptor?platform=ios&hostVersion=1.1.0",
  ]);
  assert.equal((await inspectInstallPlan(api, target)).compared, false);
  assert.equal(calls.length, 3);
});

test("inconsistent plans, missing dependencies and revoked packages never pass", async () => {
  const invalid = [
    (f: ReturnType<typeof fixture>) => { f.root.releaseId = "../foreign"; },
    (f: ReturnType<typeof fixture>) => { f.root.version = "2.0.0"; },
    (f: ReturnType<typeof fixture>) => { f.engine.trust.verified = false; },
    (f: ReturnType<typeof fixture>) => { f.engine.signature.algorithm = "other"; },
    (f: ReturnType<typeof fixture>) => { f.engine.trust.publisherVerified = false; },
    (f: ReturnType<typeof fixture>) => { f.engine.trust.revoked = true; },
    (f: ReturnType<typeof fixture>) => { f.lock.packages.shift(); },
    (f: ReturnType<typeof fixture>) => { f.lock.packages.push(f.root); },
    (f: ReturnType<typeof fixture>) => { f.release.provenance.commit = "d".repeat(40); },
    (f: ReturnType<typeof fixture>) => { f.release.provenance.releaseTag = "moved"; },
    (f: ReturnType<typeof fixture>) => { f.release.trust.signerRevoked = true; },
    (f: ReturnType<typeof fixture>) => { f.release.signature.signature = "changed"; },
    (f: ReturnType<typeof fixture>) => { f.release.packageDigest = f.root.artifact.sha256; },
    (f: ReturnType<typeof fixture>) => { f.release.artifacts.pop(); },
  ];
  for (const change of invalid) {
    const f = fixture();
    change(f);
    await assert.rejects(inspectInstallPlan(f.api, target, pair), /inconsistent|differs/);
  }
  await assert.rejects(inspectInstallPlan({authedFetch: async () => ({
    lock: fixture().lock, lockSha256: "f".repeat(64),
  })}, target), /inconsistent/);
});

test("invalid paths, versions, platforms and mismatched local files stop before lookup", async () => {
  const {api, calls} = fixture();
  for (const changes of [{id: "../other"}, {version: "latest"}, {hostVersion: ""}, {platform: "__proto__"}]) {
    await assert.rejects(inspectInstallPlan(api, {...target, ...changes}));
  }
  await assert.rejects(inspectInstallPlan(api, target, {...pair, id: "another.game"}));
  assert.deepEqual(calls, []);
});
