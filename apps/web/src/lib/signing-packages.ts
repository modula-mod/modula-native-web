import { repositoryName } from "./package-intake";

const maxPackageBytes = 50 * 1024 * 1024;
const digest = /^[a-f0-9]{64}$/;
export type Installation = {
  moduleId: string; version: string; installationId: string; productKind?: string;
  status: string; permissionReviewRequired?: boolean;
};

async function sha256(file: Blob) {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** A local consistency check. No extraction, code execution, upload or trust decision. */
export async function inspectPair(pack: File, sidecar: File) {
  if (!pack.name.endsWith(".tgz") || pack.size < 1 || pack.size > maxPackageBytes)
    throw new Error("Choose a .tgz package up to 50 MiB.");
  if (!sidecar.name.endsWith(".provenance.json") || !sidecar.size || sidecar.size > 256 * 1024)
    throw new Error("Choose a .provenance.json file up to 256 KiB.");
  let data;
  try { data = JSON.parse(await sidecar.text()); }
  catch { throw new Error("The provenance file is not valid JSON."); }
  const id = data?.productId ?? data?.moduleId;
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,179}$/.test(id) ||
      typeof data.version !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9.+-]{0,63}$/.test(data.version) ||
      typeof data.releaseTag !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(data.releaseTag) ||
      typeof data.releaseCommit !== "string" || !/^[a-f0-9]{40}$/.test(data.releaseCommit) ||
      typeof data.packageChecksum !== "string" || !digest.test(data.packageChecksum) || typeof data.repository !== "string")
    throw new Error("Check the product ID, version, tag, repository, commit and SHA-256 in the provenance file.");
  const repository = repositoryName(data.repository);
  if (sidecar.name !== data.releaseTag + ".provenance.json" || pack.name !== data.packageFile)
    throw new Error("Choose the original package and sidecar filenames from the same release.");
  const checksum = await sha256(pack);
  if (checksum !== data.packageChecksum) throw new Error("Package SHA-256 mismatch. Stop and check the release files.");
  return { id, version: String(data.version), repository, tag: String(data.releaseTag), commit: String(data.releaseCommit), checksum };
}

type Descriptor = {
  moduleId: string; installationId: string; enabled: boolean; launchEligible: boolean;
  permissionReview: { releaseId: string; status: string };
  currentRelease: {
    releaseId: string; moduleId: string; version: string; packageDigest: string; revoked: boolean;
    trust: { verified: boolean; signerRevoked: boolean; signatureState: string };
    signature: { algorithm: string };
    artifacts: { kind: string; access: string; size: number; digest: string; digestAlgorithm: string; immutable: boolean }[];
  };
};

export function downloadPlan(item: Installation, input: unknown) {
  const info = input as Descriptor;
  const release = info?.currentRelease;
  const hash = release?.packageDigest;
  if (!item.installationId || !/^[a-z0-9][a-z0-9._-]{0,179}$/.test(item.moduleId) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9.+-]{0,63}$/.test(item.version) ||
      item.status !== "enabled" || item.permissionReviewRequired !== false ||
      info?.enabled !== true || info.launchEligible !== true || info.installationId !== item.installationId ||
      info.moduleId !== item.moduleId || !release?.releaseId || release.moduleId !== item.moduleId ||
      release.version !== item.version || info.permissionReview?.releaseId !== release.releaseId ||
      info.permissionReview.status !== "approved" || release.revoked !== false || release.trust?.verified !== true ||
      release.trust.signatureState !== "verified" || release.trust.signerRevoked !== false ||
      release.signature?.algorithm !== "Ed25519" || typeof hash !== "string" || !digest.test(hash) ||
      !Array.isArray(release.artifacts))
    throw new Error("Download unavailable. Check your installation, permissions and verified version in Product Hub.");
  const packages = release.artifacts.filter(a => a?.kind === "module-package");
  const artifact = packages[0];
  if (packages.length !== 1 || !artifact || artifact.immutable !== true || artifact.digestAlgorithm !== "sha256" ||
      artifact.access !== "installation" || artifact.digest !== hash || !Number.isSafeInteger(artifact.size) ||
      artifact.size < 1 || artifact.size > maxPackageBytes)
    throw new Error("No matching immutable package is available.");
  return { hash, size: artifact.size, releaseId: release.releaseId, filename: item.moduleId + "-" + item.version + ".tgz" };
}

/** Resolve only the authenticated registry path, never a URL supplied by a package. */
export async function verifiedDownload(item: Installation, api: {
  authedJson(path: string): Promise<unknown>;
  authedBlob(path: string): Promise<Blob>;
}) {
  const path = "/v1/modules/" + encodeURIComponent(item.moduleId) + "/installation-descriptor";
  const plan = downloadPlan(item, await api.authedJson(path));
  const blob = await api.authedBlob("/v1/registry/artifacts/" + plan.hash);
  if (blob.size !== plan.size || await sha256(blob) !== plan.hash)
    throw new Error("Downloaded bytes failed verification. No file was saved.");
  const fresh = downloadPlan(item, await api.authedJson(path));
  if (fresh.releaseId !== plan.releaseId || fresh.hash !== plan.hash || fresh.size !== plan.size)
    throw new Error("The release changed during download. Refresh your installations.");
  return { ...plan, blob: blob.slice(0, blob.size, "application/octet-stream") };
}
