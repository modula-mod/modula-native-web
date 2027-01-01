// The shell-side mount gate chain for a downloaded RNW contribution,
// in the iOS order named by docs/rnw-contribution-host.md: compatibility
// -> installation -> registry resolution -> revocation -> artifact gate
// (descriptor integrity) -> MPS verdict -> effective grant. The chain is
// sequential and short-circuits: a step runs only if every earlier step
// passed, and a refusal ends the chain with exactly that step's refusals.
//
// This file consumes the merged artifact gate (artifact-gate.ts); it
// copies, re-implements or shadows none of its MPS-RN rules. A pass from
// validateRnwArtifact is never presented here as "reviewed": the MPS
// verdict is a separate step bound to the exact descriptor and bundle
// set, supplied through an injected port (see getMpsVerdict below).
//
// Nothing here fetches, installs or renders. The registry, the
// installation record, the revocation source and the MPS verdict source
// do not exist in this repo yet, so each is an injected port (MountPorts).
// A missing port is a refusal, never a pass: until a later slice wires a
// real verdict port, every real mount attempt refuses at the mps-verdict
// step. That fail-closed behaviour is the honest state of this slice --
// the chain is complete and tested, and it cannot be misread as
// "contributions are installable today".
//
// Gap 6 (versions.host satisfaction against a web host version) is NOT
// in this slice: it is a separate decision-gated change inside
// artifact-gate.ts, and no version mapping is settled or invented here.

import {
  RNW_SURFACE_KINDS,
  validateRnwArtifact,
  type RnwSurfaceKind,
  type ValidatedRnwArtifact,
} from "./artifact-gate";
import { isPlainObject } from "./contract";

/** Re-exported so shell callers take every mount type from this chain
 *  and never import the artifact gate directly -- the gate stays
 *  consumed by the chain alone. */
export type { RnwSurfaceKind } from "./artifact-gate";

export type MountStep =
  | "compatibility"
  | "installation"
  | "registry"
  | "revocation"
  | "artifact"
  | "mps-verdict"
  | "effective-grant";

export interface MountRefusal {
  step: MountStep;
  /** This step's own RNW-MOUNT-* code, or the consumed gate's
   *  RnwArtifactRefusal carried through verbatim. */
  code: string;
  path: string;
  /** Host-written text only; port/backend text never crosses. */
  message: string;
}

export type MountGateResult =
  | { ok: true; mount: ResolvedMount }
  | { ok: false; refusals: MountRefusal[] };

export interface ResolvedMount {
  artifact: ValidatedRnwArtifact;
  /** = artifact.productId */
  moduleID: string;
  kind: RnwSurfaceKind;
  /** Manifest-declared, copied and frozen. */
  collections: readonly string[];
  /** Effective grant, bare action names, sorted and frozen, ready for
   *  BridgeSession. */
  grantedCapabilities: readonly string[];
  /** sha256 of the exact descriptor bytes the resolver fetched; binds
   *  the MPS verdict to this resolution. */
  descriptorSha256: string;
  /** productId + "@" + frontendSha256 */
  releaseKey: string;
  /** The named source that issued the passing MPS verdict, carried so
   *  any later surface can say which source passed this release. */
  mpsVerdictSource: string;
}

export interface RegistryResolution {
  /** Parsed MPS 1.1 manifest, untrusted. */
  descriptor: unknown;
  webBundleBytes: Uint8Array;
  /** Forwarded to RnwArtifactExpectations. */
  servedMediaType?: string;
  /** sha256 of the exact descriptor bytes the resolver fetched, hex,
   *  64 chars. */
  descriptorSha256: string;
}

export interface InstallationRecord {
  productId: string;
  /** The release actually installed. */
  releaseKey: string;
  /** Manifest-form name@major entries granted at install. */
  grantedCapabilities: readonly string[];
}

export interface MpsVerdict {
  verdict: "pass" | "fail";
  /** The descriptor this verdict is about. */
  descriptorSha256: string;
  /** The bundle set it is about. */
  frontendSha256: string;
  /** Named source identifier. */
  source: string;
}

export interface MountPorts {
  resolveRegistry(productId: string): Promise<RegistryResolution | null>;
  getInstallation(
    productId: string,
    accountScope: string,
  ): Promise<InstallationRecord | null>;
  isRevoked(productId: string, releaseKey: string): Promise<boolean>;
  getMpsVerdict(productId: string): Promise<MpsVerdict | null>;
}

/**
 * The capability translation table: the only route from a manifest
 * capability (name@major) to session grant names (bare action names).
 * Keyed by manifest entry; the keys are also the host-supported list --
 * there is no second one. Entries are seeded only where merged
 * code/tests already evidence the pairing (the seven rn-host-v1 S4
 * actions in bridge-v1.ts / contract.ts BRIDGE_V1_ACTIONS, plus
 * identity.userID, which BridgeSessionConfig grants by that exact name).
 * A manifest entry with no table entry is unsupported on this host:
 * records.own@1, for example, appears in the artifact gate's test
 * fixture but no merged source maps it to backend.records.* grants, so
 * it has no entry here and a product requiring it is refused, honestly,
 * until that mapping is settled elsewhere. New pairings are a review
 * point, not a builder choice.
 */
export const HOST_SUPPORTED_CAPABILITIES: Readonly<
  Record<string, readonly string[]>
> = Object.freeze({
  "settings.own@1": Object.freeze(["settings.own"]),
  "share.host@1": Object.freeze(["share.host"]),
  "surface.close@1": Object.freeze(["surface.close"]),
  "surface.resizeRequest@1": Object.freeze(["surface.resizeRequest"]),
  "records.query@1": Object.freeze(["records.query"]),
  "function.invoke@1": Object.freeze(["function.invoke"]),
  "diagnostics.log@1": Object.freeze(["diagnostics.log"]),
  "identity.userID@1": Object.freeze(["identity.userID"]),
});

const SHA256_HEX = /^[a-f0-9]{64}$/;

function refuse(
  step: MountStep,
  code: string,
  path: string,
  message: string,
): MountGateResult {
  return { ok: false, refusals: [{ step, code, path, message }] };
}

/** A port that throws is treated exactly like a port returning null:
 *  the step refuses with its own code, and the thrown value's text never
 *  reaches a refusal message. */
async function portOrNull<T>(
  call: (() => Promise<T | null>) | undefined,
): Promise<T | null> {
  if (!call) return null;
  try {
    return await call();
  } catch {
    return null;
  }
}

/** Revocation is a proof, not a default: the check counts as "not
 *  revoked" only when the port exists and answers exact false. A missing
 *  port, a throw, or a non-false answer leaves the release's revocation
 *  state unproven, and an unproven check refuses like a revoked one. */
async function revocationProven(
  ports: Partial<MountPorts>,
  productId: string,
  releaseKey: string,
): Promise<boolean> {
  if (!ports.isRevoked) return false;
  try {
    return (await ports.isRevoked(productId, releaseKey)) === false;
  } catch {
    return false;
  }
}

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    return null;
  }
  return value as string[];
}

/** The validated descriptor's RN surface facts, read after the artifact
 *  gate has passed on this exact object -- never from the raw descriptor
 *  before it. The gate has already validated these shapes, so an
 *  unreadable list here is a belt-and-braces fail-closed, not a second
 *  validator. */
function readSurfaceFacts(descriptor: unknown): {
  required: string[];
  optional: string[];
  collections: string[];
} | null {
  if (!isPlainObject(descriptor)) return null;
  const frontend = descriptor["frontend"];
  if (!isPlainObject(frontend)) return null;
  const rn = frontend["reactNative"];
  if (!isPlainObject(rn)) return null;
  const capabilities = rn["capabilities"];
  if (!isPlainObject(capabilities)) return null;
  const required = stringList(capabilities["required"]);
  const optional = stringList(capabilities["optional"]);
  const collections = stringList(rn["collections"]);
  if (!required || !optional || !collections) return null;
  return { required, optional, collections };
}

export async function resolveMount(
  request: { productId: string; kind: RnwSurfaceKind; accountScope: string },
  ports: Partial<MountPorts>,
  hostSupportedCapabilities: readonly string[],
): Promise<MountGateResult> {
  const { productId, kind, accountScope } = request;

  // 1. Compatibility: the requested kind and the host's own facts only --
  // no descriptor yet. Version ranges, pins and descriptor shape belong
  // to the artifact gate and are not duplicated here.
  if (
    !(RNW_SURFACE_KINDS as readonly string[]).includes(kind) ||
    hostSupportedCapabilities.length === 0
  ) {
    return refuse(
      "compatibility",
      "RNW-MOUNT-001",
      "kind",
      "This host cannot mount a surface of that kind, or supports no capabilities.",
    );
  }

  // 2. Installation: settings and installation are per-account, so an
  // empty scope refuses here -- an unscoped mount would cross accounts.
  if (typeof accountScope !== "string" || accountScope.length === 0) {
    return refuse(
      "installation",
      "RNW-MOUNT-002",
      "installation",
      "Not installed for this account.",
    );
  }
  const installation = await portOrNull(
    ports.getInstallation
      ? () => ports.getInstallation!(productId, accountScope)
      : undefined,
  );
  if (!installation || installation.productId !== productId) {
    return refuse(
      "installation",
      "RNW-MOUNT-002",
      "installation",
      "Not installed for this account.",
    );
  }

  // 3. Registry resolution. The descriptor hash must be a real sha256:
  // the MPS verdict binding below would be meaningless without it.
  const resolution = await portOrNull(
    ports.resolveRegistry
      ? () => ports.resolveRegistry!(productId)
      : undefined,
  );
  if (!resolution) {
    return refuse(
      "registry",
      "RNW-MOUNT-003",
      "registry",
      "The registry did not resolve this product.",
    );
  }
  if (
    typeof resolution.descriptorSha256 !== "string" ||
    !SHA256_HEX.test(resolution.descriptorSha256)
  ) {
    return refuse(
      "registry",
      "RNW-MOUNT-003",
      "registry.descriptorSha256",
      "The registry did not name the descriptor it served.",
    );
  }

  // 4a. Revocation: the installed release. This step runs at two points;
  // no mount proceeds while either check is unrun or unproven-clear.
  if (!(await revocationProven(ports, productId, installation.releaseKey))) {
    return refuse(
      "revocation",
      "RNW-MOUNT-004",
      "revocation",
      "The installed release is revoked, or its revocation state is unproven.",
    );
  }

  // 5. Artifact gate, consumed as-is. Expectations are always supplied,
  // so a descriptor for something else is refused by the gate itself.
  const gate = await validateRnwArtifact(
    resolution.descriptor,
    resolution.webBundleBytes,
    {
      productId,
      kind,
      ...(resolution.servedMediaType !== undefined
        ? { servedMediaType: resolution.servedMediaType }
        : {}),
    },
  );
  if (!gate.ok) {
    return {
      ok: false,
      refusals: gate.refusals.map((refusal) => ({
        step: "artifact" as const,
        code: refusal.code,
        path: refusal.path,
        message: refusal.message,
      })),
    };
  }
  const artifact = gate.artifact;
  const releaseKey = `${productId}@${artifact.frontendSha256}`;

  // 4b. Revocation: the resolved release.
  if (!(await revocationProven(ports, productId, releaseKey))) {
    return refuse(
      "revocation",
      "RNW-MOUNT-004",
      "revocation",
      "The resolved release is revoked, or its revocation state is unproven.",
    );
  }

  // The shell never silently upgrades an installation.
  if (installation.releaseKey !== releaseKey) {
    return refuse(
      "artifact",
      "RNW-MOUNT-005",
      "installation.releaseKey",
      "The installed release is not the resolved release.",
    );
  }

  // 6. MPS verdict (gap 8): the named source is the getMpsVerdict port,
  // and nothing else. Accepted only when every binding holds; a verdict
  // about any other descriptor bytes or bundle set -- including an
  // earlier release of the same product -- refuses.
  const verdict = await portOrNull(
    ports.getMpsVerdict ? () => ports.getMpsVerdict!(productId) : undefined,
  );
  if (
    !verdict ||
    verdict.verdict !== "pass" ||
    verdict.descriptorSha256 !== resolution.descriptorSha256 ||
    verdict.frontendSha256 !== artifact.frontendSha256 ||
    typeof verdict.source !== "string" ||
    verdict.source.length === 0
  ) {
    return refuse(
      "mps-verdict",
      "RNW-MOUNT-006",
      "mpsVerdict",
      "No passing MPS verdict from a named source covers this exact release.",
    );
  }

  // 7. Effective grant: manifest n host-supported n installation grant,
  // exactly the BridgeSessionConfig definition, translated only through
  // HOST_SUPPORTED_CAPABILITIES.
  const facts = readSurfaceFacts(resolution.descriptor);
  if (!facts) {
    return refuse(
      "effective-grant",
      "RNW-MOUNT-007",
      "frontend.reactNative.capabilities.required",
      "The validated descriptor's capabilities could not be read.",
    );
  }
  const installedGrants = new Set(installation.grantedCapabilities);
  const supported = (entry: string): boolean =>
    hostSupportedCapabilities.includes(entry) &&
    Object.hasOwn(HOST_SUPPORTED_CAPABILITIES, entry);
  const grants = new Set<string>();
  for (const entry of facts.required) {
    if (!supported(entry) || !installedGrants.has(entry)) {
      return refuse(
        "effective-grant",
        "RNW-MOUNT-007",
        "frontend.reactNative.capabilities.required",
        `A required capability is not granted on this host: ${entry}`,
      );
    }
    for (const grant of HOST_SUPPORTED_CAPABILITIES[entry] ?? []) {
      grants.add(grant);
    }
  }
  for (const entry of facts.optional) {
    // Optional capabilities that fall out of the intersection are simply
    // not granted -- never a refusal, never silently widened.
    if (!supported(entry) || !installedGrants.has(entry)) continue;
    for (const grant of HOST_SUPPORTED_CAPABILITIES[entry] ?? []) {
      grants.add(grant);
    }
  }

  return {
    ok: true,
    mount: {
      artifact,
      moduleID: artifact.productId,
      kind: artifact.kind,
      collections: Object.freeze([...facts.collections]),
      grantedCapabilities: Object.freeze([...grants].sort()),
      descriptorSha256: resolution.descriptorSha256,
      releaseKey,
      mpsVerdictSource: verdict.source,
    },
  };
}
