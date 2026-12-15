import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { downloadPlan, inspectPair, verifiedDownload } from "../apps/web/src/lib/signing-packages";

const file = new File(["sample"], "test.panel-1.0.0.tgz");
const hash = createHash("sha256").update("sample").digest("hex");
const item = {
  moduleId: "test.panel", installationId: "i1", version: "1.0.0", status: "enabled",
  permissionReviewRequired: false,
};
function descriptor() {
  return {
    ...item, enabled: true, launchEligible: true,
    permissionReview: { releaseId: "rel", status: "approved" },
    currentRelease: {
      ...item, releaseId: "rel", revoked: false, packageDigest: hash,
      signature: { algorithm: "Ed25519" },
      trust: { verified: true, signatureState: "verified", signerRevoked: false },
      artifacts: [{
        kind: "module-package", digest: hash, digestAlgorithm: "sha256", immutable: true,
        access: "installation", size: 6, download: { pathOrUrl: "https://other.invalid/file" },
      }],
    },
  };
}

test("local preflight checks the pair without unpacking it", async () => {
  const proof = new File([JSON.stringify({
    productId: "test.panel", version: "1.0.0", repository: "test/panel", releaseTag: "v1",
    releaseCommit: "a".repeat(40), packageFile: file.name, packageChecksum: hash,
  })], "v1.provenance.json");
  assert.equal((await inspectPair(file, proof)).checksum, hash);
  await assert.rejects(inspectPair(new File(["wrong"], file.name), proof), /mismatch/);
  await assert.rejects(inspectPair(new File(["sample"], "renamed.tgz"), proof), /filenames/);
  await assert.rejects(inspectPair(file, new File(["{}"], proof.name)), /product ID/);
});

test("downloads the installed version only from the content-addressed registry", async () => {
  const calls: string[] = [];
  const result = await verifiedDownload(item, {
    async authedJson(path) { calls.push(path); return descriptor(); },
    async authedBlob(path) { calls.push(path); return file; },
  });
  const path = "/v1/modules/test.panel/installation-descriptor";
  assert.deepEqual(calls, [path, "/v1/registry/artifacts/" + hash, path]);
  assert.equal(result.filename, file.name);
  assert.equal(await result.blob.text(), "sample");
});

test("rejects mismatched, revoked, unpublished or inaccessible packages", () => {
  const failures: ((data: ReturnType<typeof descriptor>) => void)[] = [
    d => d.installationId = "other", d => d.enabled = false, d => d.launchEligible = false,
    d => d.permissionReview.status = "denied", d => d.permissionReview.releaseId = "other",
    d => d.currentRelease.moduleId = "other", d => d.currentRelease.version = "1.1.0",
    d => d.currentRelease.revoked = true, d => d.currentRelease.trust.verified = false,
    d => d.currentRelease.trust.signerRevoked = true, d => d.currentRelease.trust.signatureState = "unsigned",
    d => d.currentRelease.artifacts[0]!.digest = "0".repeat(64),
    d => d.currentRelease.artifacts[0]!.size = 52_428_801, d => d.currentRelease.artifacts[0]!.access = "public",
    d => d.currentRelease.artifacts.push(d.currentRelease.artifacts[0]!),
  ];
  for (const change of failures) {
    const data = descriptor();
    change(data);
    assert.throws(() => downloadPlan(item, data));
  }
  assert.throws(() => downloadPlan({ ...item, permissionReviewRequired: true }, descriptor()));
});

test("refuses corrupt bytes and discards a download after revocation", async () => {
  await assert.rejects(verifiedDownload(item, {
    async authedJson() { return descriptor(); },
    async authedBlob() { return new Blob(["broken"]); },
  }), /failed verification/);
  const data = descriptor();
  await assert.rejects(verifiedDownload(item, {
    async authedJson() { return data; },
    async authedBlob() { data.currentRelease.revoked = true; return file; },
  }), /unavailable/);
});
