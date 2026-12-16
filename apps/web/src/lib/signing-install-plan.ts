import type { inspectPair } from "./signing-packages";

export type LocalPair = Awaited<ReturnType<typeof inspectPair>>;
export const platforms = { ios: "iOS", android: "Android", web: "Web" } as const;

type Target = { id: string; version: string; platform: string; hostVersion: string };
type Api = { authedFetch(path: string, init?: { method?: string; body?: string }): Promise<unknown> };
type Component = {
  schemaVersion: string; packageId: string; releaseId: string; version: string; category: string;
  artifact: { sha256: string; compressedSizeBytes: number };
  signature: { algorithm: string; keyId: string; signature: string };
  trust: { verified: boolean; publisherVerified: boolean; revoked: boolean };
  platforms: string[]; dependencies: { packageId: string }[];
};
type Response = {
  lockSha256: string;
  lock: { schemaVersion: string; packages: Component[]; requested: string[];
    aggregateCompressedBytes: number; aggregateInstalledEstimateBytes: number };
};
type Descriptor = {
  releaseId: string; moduleId: string; version: string; packageDigest: string; revoked: boolean;
  provenance: { repository: string; commit: string; releaseTag: string };
  signature: Component["signature"];
  trust: { verified: boolean; publisherVerified: boolean; signerRevoked: boolean; signatureState: string };
  artifacts: { digest: string; immutable: boolean; size: number }[];
};

const sha = (s: unknown) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const semver = (s: unknown) => typeof s === "string" && s.length <= 64 &&
  /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/.test(s);
const product = (s: unknown) => typeof s === "string" && /^[a-z0-9][a-z0-9._-]{0,179}$/.test(s);
const size = (n: number) => Number.isSafeInteger(n) && n > 0;
const invalid = () => new Error("The registry plan is incomplete or inconsistent. Check the release before installing.");

// GreenField hashes JSON with sorted object keys and preserves array order.
async function planDigest(value: Response["lock"]) {
  const json = JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

/** Ask the registry to resolve a target. Never follow returned URLs or start an install. */
export async function inspectInstallPlan(api: Api, target: Target, pair?: LocalPair | null) {
  const { id, version, hostVersion, platform } = target;
  if (!product(id) || !semver(version) || !semver(hostVersion) || !Object.hasOwn(platforms, platform))
    throw new Error("Enter the product ID and exact product and Modula versions, such as 1.1.0.");
  if (pair && (pair.id !== id || pair.version !== version)) throw new Error("Check the same product and version as your files.");

  const result = await api.authedFetch("/v1/modules/" + encodeURIComponent(id) + "/package-install-plan", {
    method: "POST", body: JSON.stringify({ version, platform, hostVersion }),
  }) as Response;
  const lock = result?.lock;
  if (lock?.schemaVersion !== "modula.package-lock.1" || !Array.isArray(lock.requested) ||
      lock.requested.length !== 1 || lock.requested[0] !== id || !Array.isArray(lock.packages) ||
      !size(lock.aggregateCompressedBytes) || !size(lock.aggregateInstalledEstimateBytes) ||
      !sha(result.lockSha256) || await planDigest(lock) !== result.lockSha256) throw invalid();

  const ids = new Set(lock.packages.map(p => p?.packageId));
  if (ids.size !== lock.packages.length) throw invalid();
  const packages = lock.packages.map(p => {
    if (p?.schemaVersion !== "modula.package.1" || !product(p.packageId) || !semver(p.version) ||
        typeof p.releaseId !== "string" ||
        (p.releaseId !== `module-release:${p.packageId}:${p.version}` && !/^[a-zA-Z0-9_-]+$/.test(p.releaseId)) ||
        !Array.isArray(p.platforms) || !p.platforms.includes(platform) ||
        !Array.isArray(p.dependencies) || p.dependencies.some(d => !ids.has(d?.packageId)) ||
        !sha(p.artifact?.sha256) || !size(p.artifact.compressedSizeBytes) ||
        p.signature?.algorithm !== "Ed25519" || !p.signature.keyId || !p.signature.signature ||
        p.trust?.verified !== true || p.trust.publisherVerified !== true || p.trust.revoked !== false) throw invalid();
    return { id: p.packageId, version: p.version, bytes: p.artifact.compressedSizeBytes, hash: p.artifact.sha256 };
  });
  const root = lock.packages.find(p => p.packageId === id);
  if (!root || root.version !== version) throw invalid();
  if (pair) {
    const path = "/v1/registry/releases/" + encodeURIComponent(root.releaseId) + "/descriptor?";
    const r = await api.authedFetch(path + new URLSearchParams({ platform, hostVersion })) as Descriptor;
    if (r?.releaseId !== root.releaseId || r.moduleId !== id || r.version !== version || r.revoked !== false ||
        r.trust?.verified !== true || r.trust.publisherVerified !== true || r.trust.signatureState !== "verified" ||
        r.trust.signerRevoked !== false || r.signature?.algorithm !== "Ed25519" || r.signature.keyId !== root.signature.keyId ||
        r.signature.signature !== root.signature.signature || !Array.isArray(r.artifacts) ||
        !r.artifacts.some(a => a?.immutable && a.digest === root.artifact.sha256 && a.size === root.artifact.compressedSizeBytes))
      throw invalid();
    if (r.packageDigest !== pair.checksum || r.provenance?.commit !== pair.commit ||
        r.provenance?.repository?.toLowerCase() !== pair.repository.toLowerCase() || r.provenance?.releaseTag !== pair.tag)
      throw new Error("The published archive or its source differs from your local files. Stop and compare the tag, commit and SHA-256.");
  }
  return { packages, bytes: lock.aggregateCompressedBytes, installedBytes: lock.aggregateInstalledEstimateBytes,
    hash: result.lockSha256, compared: !!pair };
}
