// The MPS 1.1 React Native Web artifact gate: the shell-side check a
// downloaded RNW bundle must pass before any host may mount it.
//
// Unmounted, and deliberately so. No route imports this file, nothing
// here fetches, installs or renders a contribution, and a pass is not a
// claim that anything is downloadable or installable today: installation,
// registry resolution, revocation and the effective grant are separate
// gates this slice does not provide (docs/rnw-contribution-host.md).
// Hashes here are consumption integrity metadata a consumer checks,
// exactly as MPS frames them -- they are not a signature, and this file
// defines no issuance, grant, key or enrolment field of any kind.
//
// There is no second, invented contract. Every rule below is the merged
// MPS 1.1 standard (modula-product-standard main
// 03b99eaf3fba2950c62e4a279776532e9d9087cd, MPS #21):
// schemas/1.1/product.schema.json for shape (closed objects, patterns,
// bounds), packages/product-contracts/src/react-native.ts for the RN
// sub-contract 1.0.0 constants, and
// packages/product-validator/src/react-native.ts plus rules.ts for the
// semantics, refusal code for refusal code (MPS-RN-001..022 where the
// rule is theirs). MPS 1.0 is unchanged and has no react-native mode, so
// a 1.0 descriptor is refused here, never upgraded by guessing.
//
// What this gate can and cannot prove, honestly:
// - It checks the artifact-relevant descriptor rules and the actual web
//   bundle bytes in hand (bound, sha256, plain JavaScript registering
//   the one root). Full manifest schema validation, the reviewed-source
//   scan and the native bundle byte checks stay with the MPS validator
//   and the native hosts: this host never downloads the ios/android
//   bundles, so it validates their declared metadata and the
//   three-bundle provenance binding, and never pretends it read their
//   bytes. In particular the exact Metro production prelude at byte zero
//   is a native-bundle rule; a react-native-web bundle is separately
//   built and is not refused for lacking a Metro prelude it should
//   never have had.
// - The only content check a bundle gets is the MPS one: plain JS (no
//   NUL, no Hermes bytecode) naming ModulaContributionRoot. A full
//   bundle necessarily contains the runtime's own machinery, so a word
//   scan would refuse every real bundle and prove nothing; runtime
//   isolation is the sandboxed origin and the bridge, not this file.
//   Naming the root proves shape, not authenticity.
// - versions.host is checked as a real, non-empty MPS range, not
//   satisfied against a web host version: no mapping from this host's
//   version to the MPS host range is settled yet, and inventing one
//   here would refuse or admit packages on a number nobody agreed.

import {
  BRIDGE_VERSION,
  CONTRIBUTION_ROOT,
  NATIVE_RN_MEDIA_TYPE,
  RUNTIME_PINS,
  WEB_RN_MEDIA_TYPE,
  exactKeys,
  isPlainObject,
} from "./contract";

/** MPS 1.1, and only 1.1: RN mode is not a 1.0 amendment. */
export const MPS_PRODUCT_STANDARD = "1.1" as const;
export const MPS_SCHEMA = "modula.product.1.1" as const;
/** The RN sub-contract inside MPS 1.1. A separate version number from
 *  both the MPS version and bridge 0.1.0. */
export const RN_CONTRACT_VERSION = "1.0.0" as const;
/** Per bundle, plain JS: MPS REACT_NATIVE_LIMITS.maxBundleBytes, equal
 *  to the iOS host bound so a package that validates is never refused
 *  for size by a host. */
export const MAX_BUNDLE_BYTES = 12_000_000;
export const MAX_ASSET_BYTES = 5_242_880;
export const MAX_PACKAGE_FILES = 256;

export const RNW_SURFACE_KINDS = ["module", "tab", "panel"] as const;
export type RnwSurfaceKind = (typeof RNW_SURFACE_KINDS)[number];

const RN_ROOT = "frontend/react-native";
const PLATFORMS = ["ios", "android", "web"] as const;
type Platform = (typeof PLATFORMS)[number];
const BUNDLE_MEDIA_TYPES: Record<Platform, string> = {
  ios: NATIVE_RN_MEDIA_TYPE,
  android: NATIVE_RN_MEDIA_TYPE,
  web: WEB_RN_MEDIA_TYPE,
};
/** schemas/1.1 identity kinds. Panel and tab exist in 1.1 only, and an
 *  unknown kind is never treated as a module. */
const IDENTITY_KINDS = [
  "module", "addon", "plugin", "function", "tool", "widget", "connector",
  "service", "engine", "game", "integration", "theme", "panel", "tab",
] as const;
const ALLOWED_IMPORTS = [
  "react", "react/jsx-runtime", "react-native", "@modula/module-sdk",
] as const;
const ASSET_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".json", ".ttf", ".otf",
  ".woff2",
]);
const NATIVE_EXTENSIONS = new Set([
  ".a", ".app", ".c", ".cc", ".cpp", ".dll", ".dylib", ".exe", ".framework",
  ".h", ".ipa", ".jar", ".java", ".kt", ".m", ".mm", ".node", ".o", ".so",
  ".swift", ".wasm",
]);

// schemas/1.1 $defs, verbatim.
const SAFE_PATH = /^(?!.*\.\.)(?!\/)(?!\\)[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const PRODUCT_ID = /^(?=.{3,128}$)[a-z][a-z0-9]*(\.[a-z0-9]+(?:-[a-z0-9]+)*)+$/;
/** Capability wire form: name@major, fail-closed. */
const CAPABILITY = /^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9-]*)+@[1-9][0-9]*$/;

export interface RnwArtifactRefusal {
  /** The MPS validator's code where the rule is MPS's; RNW-ARTIFACT-*
   *  only for the two shell-side bindings MPS cannot know about. */
  code: string;
  path: string;
  message: string;
}

/** What the shell already resolved before it went looking for bytes.
 *  Optional because the resolver does not exist yet; when a caller does
 *  know, a descriptor for something else is refused, never mounted on
 *  the strength of being internally consistent. */
export interface RnwArtifactExpectations {
  productId?: string;
  kind?: RnwSurfaceKind;
  /** The media type the web bundle was actually served as, if the
   *  caller saw one. One type per artifact: the native type in its
   *  place is refused, however good the bytes look. */
  servedMediaType?: string;
}

export interface ValidatedRnwArtifact {
  productId: string;
  kind: RnwSurfaceKind;
  contractVersion: typeof RN_CONTRACT_VERSION;
  webBundle: {
    path: string;
    sha256: string;
    sizeBytes: number;
    mediaType: typeof WEB_RN_MEDIA_TYPE;
  };
  /** release.provenance.frontendSha256, verified to bind the declared
   *  three-bundle set. */
  frontendSha256: string;
}

export type RnwArtifactGateResult =
  | { ok: true; artifact: ValidatedRnwArtifact }
  | { ok: false; refusals: RnwArtifactRefusal[] };

type Obj = Record<string, unknown>;

function isString(value: unknown): value is string {
  return typeof value === "string";
}
function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}
/** Length first where the contract declares a bound: a collection over
 *  it is refused without its contents being examined, so an untrusted
 *  descriptor cannot buy an unbounded scan -- or a refusal per entry --
 *  by arriving bigger. Lists with no declared bound in this gate (the
 *  root capability lists) are read as they are; the surface lists
 *  checked against them are bounded, so refusals stay bounded too. */
function stringArray(value: unknown, maxLength?: number): string[] | undefined {
  if (!Array.isArray(value) || (maxLength !== undefined && value.length > maxLength)) {
    return undefined;
  }
  return value.every(isString) ? value : undefined;
}
function safePath(value: unknown): value is string {
  // The schema pattern alone admits a "." segment, and bundles/./ios.js
  // names the same file as bundles/ios.js under a different string: one
  // file could be inventoried twice with conflicting hashes, or serve
  // two platforms while the distinct-bundle check saw two paths. Paths
  // in this gate are canonical, so uniqueness means what it says.
  return (
    isString(value) && value.length >= 1 && value.length <= 240 &&
    SAFE_PATH.test(value) && !value.split("/").includes(".")
  );
}
function extension(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}
/** Closed object: every required key, no key outside required+optional.
 *  schemas/1.1 sets additionalProperties: false on each of these. */
function closedKeys(value: Obj, required: readonly string[], optional: readonly string[] = []): boolean {
  const allowed = new Set([...required, ...optional]);
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowed.has(key))
  );
}

/**
 * Host range semantics, not just shape -- the MPS validator's
 * isHostVersionRange, rule for rule, so this gate is never looser than
 * the standard it consumes. One term (^1.0.0, ~1.2.0, >=1.1.0, =1.0.0,
 * bare 1.0.0) or two written together (>=1.2.0<2.0.0; MPS ranges
 * contain no spaces). A bare version only stands alone, and a range no
 * version can satisfy is refused too.
 */
type Version = [number, number, number];
type Bound = { version: Version; inclusive: boolean };
const RANGE_TERM = /(\^|~|>=|<=|>|<|=)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)/y;

function compareVersions(a: Version, b: Version): number {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return (a[index] ?? 0) - (b[index] ?? 0);
  }
  return 0;
}
function rangeInterval(operator: string, version: Version): { lower?: Bound; upper?: Bound } {
  const [major, minor, patch] = version;
  switch (operator) {
    case "^": {
      const upper: Version =
        major > 0 ? [major + 1, 0, 0] : minor > 0 ? [0, minor + 1, 0] : [0, 0, patch + 1];
      return { lower: { version, inclusive: true }, upper: { version: upper, inclusive: false } };
    }
    case "~":
      return { lower: { version, inclusive: true }, upper: { version: [major, minor + 1, 0], inclusive: false } };
    case ">=":
      return { lower: { version, inclusive: true } };
    case ">":
      return { lower: { version, inclusive: false } };
    case "<=":
      return { upper: { version, inclusive: true } };
    case "<":
      return { upper: { version, inclusive: false } };
    default:
      return { lower: { version, inclusive: true }, upper: { version, inclusive: true } };
  }
}
function tighterLower(a: Bound | undefined, b: Bound | undefined): Bound | undefined {
  if (!a) return b;
  if (!b) return a;
  const order = compareVersions(a.version, b.version);
  if (order !== 0) return order > 0 ? a : b;
  return a.inclusive ? b : a;
}
function tighterUpper(a: Bound | undefined, b: Bound | undefined): Bound | undefined {
  if (!a) return b;
  if (!b) return a;
  const order = compareVersions(a.version, b.version);
  if (order !== 0) return order < 0 ? a : b;
  return a.inclusive ? b : a;
}
export function isHostVersionRange(value: string): boolean {
  if (!value || value.length > 64) return false;
  const terms: Array<{ operator: string; version: Version }> = [];
  let at = 0;
  while (at < value.length) {
    RANGE_TERM.lastIndex = at;
    const match = RANGE_TERM.exec(value);
    if (!match) return false;
    const version: Version = [Number(match[2]), Number(match[3]), Number(match[4])];
    // A component past the safe integers need not be the digits written,
    // and at 2^53 an increment equals the component itself: the patch + 1
    // below would collapse onto its own lower bound and admit a range no
    // version can satisfy, and the caret and tilde uppers collapse the
    // same way. Refuse outright; the largest safe component and its
    // increments stay exact.
    if (!version.every((component) => Number.isSafeInteger(component))) return false;
    terms.push({ operator: match[1] ?? "", version });
    at = RANGE_TERM.lastIndex;
  }
  if (terms.length > 2 || (terms.length === 2 && terms.some((term) => term.operator === ""))) {
    return false;
  }
  let lower: Bound | undefined;
  let upper: Bound | undefined;
  for (const term of terms) {
    const allowed = rangeInterval(term.operator, term.version);
    lower = tighterLower(lower, allowed.lower);
    upper = tighterUpper(upper, allowed.upper);
  }
  // Versions start at 0.0.0, so an exclusive upper bound there (<0.0.0)
  // leaves nothing to satisfy the range, lower bound or not.
  if (upper && !upper.inclusive && compareVersions(upper.version, [0, 0, 0]) === 0) {
    return false;
  }
  if (lower && upper) {
    // Versions are whole triples, so ordered bounds are not enough:
    // >1.0.0<1.0.1 holds no version at all. The smallest version the
    // lower bound admits must itself satisfy the upper bound.
    const [major, minor, patch] = lower.version;
    const smallest: Version = lower.inclusive ? lower.version : [major, minor, patch + 1];
    const order = compareVersions(smallest, upper.version);
    if (order > 0 || (order === 0 && !upper.inclusive)) return false;
  }
  return true;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  // A copy, so the digest is of exactly these bytes whatever view or
  // backing buffer the caller handed over.
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Hermes bytecode magic (little-endian on disk), the MPS/iOS rule.
 *  Bytecode is tied to one host binary; plain JS only, every platform. */
function isHermesBytecode(bytes: Uint8Array): boolean {
  const magic = [0xc6, 0x1f, 0xbc, 0x03, 0xc1, 0x03, 0x19, 0x1f];
  return bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);
}

interface DeclaredFile {
  path: string;
  sha256: string;
  sizeBytes: number;
}

/**
 * Validate one MPS 1.1 descriptor and the web bundle bytes fetched for
 * it, fail-closed: every refusal found is reported, and anything this
 * gate cannot read as exactly the contract is a refusal, never a guess.
 * A collection over its declared bound is refused by its length alone,
 * contents unexamined, so untrusted input cannot buy unbounded work or
 * unbounded refusals by arriving bigger.
 * The descriptor is untrusted input (parsed JSON in the real flow); a
 * value that throws while being read refuses whole rather than escaping.
 */
export async function validateRnwArtifact(
  manifest: unknown,
  webBundleBytes: Uint8Array,
  expectations: RnwArtifactExpectations = {},
): Promise<RnwArtifactGateResult> {
  const refusals: RnwArtifactRefusal[] = [];
  const bad = (code: string, path: string, message: string) =>
    refusals.push({ code, path, message });
  try {
    return await gate(manifest, webBundleBytes, expectations, refusals, bad);
  } catch {
    return {
      ok: false,
      refusals: [
        ...refusals,
        {
          code: "RNW-ARTIFACT-001",
          path: "",
          message: "The descriptor could not be read as plain data; nothing unexamined mounts.",
        },
      ],
    };
  }
}

async function gate(
  manifest: unknown,
  webBundleBytes: Uint8Array,
  expectations: RnwArtifactExpectations,
  refusals: RnwArtifactRefusal[],
  bad: (code: string, path: string, message: string) => void,
): Promise<RnwArtifactGateResult> {
  const done = (): RnwArtifactGateResult => ({ ok: false, refusals });
  if (!isPlainObject(manifest)) {
    bad("MPS-RN-022", "", "An RNW artifact is described by an MPS 1.1 manifest object; this is not one.");
    return done();
  }
  // The schema's required top level. This gate judges the artifact, not
  // the whole manifest, but a descriptor missing whole required blocks
  // is not an MPS 1.1 manifest with an artifact in it either.
  for (const key of [
    "schema", "productStandard", "identity", "publisher", "source", "licence",
    "release", "security", "presentation",
  ]) {
    if (!Object.hasOwn(manifest, key)) {
      bad("MPS-RN-022", key, "MPS 1.1 requires this block; a partial descriptor is refused whole.");
    }
  }
  if (manifest.schema !== MPS_SCHEMA || manifest.productStandard !== MPS_PRODUCT_STANDARD) {
    bad(
      "MPS-RN-022",
      "productStandard",
      "The React Native frontend mode is MPS 1.1 only (schema modula.product.1.1); MPS 1.0 is unchanged and has no react-native mode.",
    );
  }

  const identity = isPlainObject(manifest.identity) ? manifest.identity : {};
  const productId = isString(identity.id) && PRODUCT_ID.test(identity.id) ? identity.id : undefined;
  if (!productId) {
    bad("MPS-IDENTITY-003", "identity.id", "Product ID does not match the MPS grammar.");
  }
  const identityKind =
    isString(identity.kind) && (IDENTITY_KINDS as readonly string[]).includes(identity.kind)
      ? identity.kind
      : undefined;
  if (!identityKind) {
    bad("MPS-PROFILE-002", "identity.kind", "Unsupported product kind. Unknown kinds are never treated as modules.");
  }
  if (expectations.productId !== undefined && productId !== expectations.productId) {
    bad("RNW-ARTIFACT-002", "identity.id", "This descriptor is not the product the shell resolved.");
  }

  const frontend = isPlainObject(manifest.frontend) ? manifest.frontend : undefined;
  if (!frontend || frontend.mode !== "react-native") {
    // rules.ts, both directions: 1.1 is the RN mode only until non-RN
    // 1.1 semantics are decided, and a standalone panel/tab product has
    // no other mode. Either way there is no RNW artifact to admit.
    bad(
      "MPS-RN-022",
      "frontend.mode",
      "MPS 1.1 in this contract is the React Native frontend mode only; standalone panel/tab products are React Native only.",
    );
    return done();
  }
  if (frontend.artifact !== undefined) {
    bad("MPS-RN-002", "frontend.artifact", "A React Native frontend ships no other frontend artifact beside its bundles.");
  }
  const rn = isPlainObject(frontend.reactNative) ? frontend.reactNative : undefined;
  if (!rn) {
    bad("MPS-RN-001", "frontend.reactNative", "frontend.mode = react-native requires the reactNative packaging block.");
    return done();
  }
  const at = "frontend.reactNative";
  if (!closedKeys(rn, [
    "contractVersion", "kind", "entry", "bundles", "assets", "files", "versions",
    "capabilities", "collections", "allowedImports", "network", "nativeCode",
  ])) {
    bad("MPS-RN-001", at, "The reactNative block is a closed MPS 1.1 object: every required field, no field the standard does not name.");
  }
  if (rn.contractVersion !== RN_CONTRACT_VERSION) {
    bad("MPS-RN-003", `${at}.contractVersion`, `Unsupported RN contract; this gate knows ${RN_CONTRACT_VERSION}.`);
  }
  const kind =
    isString(rn.kind) && (RNW_SURFACE_KINDS as readonly string[]).includes(rn.kind)
      ? (rn.kind as RnwSurfaceKind)
      : undefined;
  if (!kind) bad("MPS-RN-004", `${at}.kind`, "RN kind must be module, tab or panel.");
  if (rn.network !== "none" || rn.nativeCode !== "none") {
    bad("MPS-RN-005", at, "RN contributions declare network and nativeCode as none; the host bridge is the only data plane.");
  }
  if (expectations.kind !== undefined && kind !== expectations.kind) {
    bad("RNW-ARTIFACT-002", `${at}.kind`, "This surface is not the kind the shell resolved a placement for.");
  }

  // Surface must match, exactly the validator's two legal shapes and no
  // third: a module surface belongs to a module product; a tab/panel is
  // a standalone MPS 1.1 product of that kind, or a surface an extension
  // product declares in contributions[] so review saw where it mounts.
  if (kind === "module" && identityKind !== "module") {
    bad("MPS-RN-006", `${at}.kind`, "An RN module surface belongs to a module product.");
  }
  if (kind === "tab" || kind === "panel") {
    const standalone = identityKind === kind;
    const want = kind === "tab" ? ["tab", "navigation.tab"] : ["panel"];
    const contributions = Array.isArray(manifest.contributions) ? manifest.contributions : [];
    // Named by the exact string only: String(["panel"]) is "panel", so a
    // coercing check would let an array in untrusted parsed JSON declare
    // a surface review never saw named that way.
    const declared = contributions.some(
      (c) =>
        isPlainObject(c) &&
        ((isString(c.placement) && want.includes(c.placement)) ||
          (isString(c.kind) && want.includes(c.kind))),
    );
    if (!standalone && !declared) {
      bad("MPS-RN-006", "contributions", `An RN ${kind} must be a standalone ${kind} product or be declared in contributions[] so review sees where the host mounts it.`);
    }
  }
  if ((identityKind === "panel" || identityKind === "tab") && kind !== identityKind) {
    bad("MPS-RN-006", `${at}.kind`, `A standalone ${identityKind} product ships exactly a ${identityKind} surface.`);
  }

  // Versions: the contract pins, exactly. A bundle built against another
  // React, React Native or react-native-web is a different contract, not
  // a close enough one. The pins are contract.ts's, held to MPS by test.
  const versions = isPlainObject(rn.versions) ? rn.versions : {};
  if (!closedKeys(versions, ["host", "bridge", "react", "reactNative", "reactNativeWeb", "bundlers"], ["moduleSdk"])) {
    bad("MPS-RN-007", `${at}.versions`, "Versions are a closed MPS 1.1 object.");
  }
  for (const key of ["react", "reactNative", "reactNativeWeb"] as const) {
    if (versions[key] !== RUNTIME_PINS[key]) {
      bad("MPS-RN-007", `${at}.versions.${key}`, `${key} must be ${RUNTIME_PINS[key]} for contract ${RN_CONTRACT_VERSION}.`);
    }
  }
  if (versions.bridge !== BRIDGE_VERSION) {
    bad("MPS-RN-007", `${at}.versions.bridge`, `bridge must be ${BRIDGE_VERSION}: bridge v1 is additive on that wire, and no host speaks another.`);
  }
  if (!isString(versions.host) || !isHostVersionRange(versions.host)) {
    bad("MPS-RN-007", `${at}.versions.host`, "Host version must be a non-empty MPS version range such as ^1.0.0 or >=1.2.0<2.0.0, a bare version only standing alone, never latest, * or a word.");
  }
  const bundlers = isPlainObject(versions.bundlers) ? versions.bundlers : {};
  const nativeBundler = isPlainObject(bundlers.native) ? bundlers.native : {};
  const webBundler = isPlainObject(bundlers.web) ? bundlers.web : {};
  if (
    !exactKeys(bundlers, ["native", "web"]) ||
    !exactKeys(nativeBundler, ["name", "version"]) ||
    !exactKeys(webBundler, ["name", "version"]) ||
    nativeBundler.name !== "metro" ||
    !isString(nativeBundler.version) || !SEMVER.test(nativeBundler.version) ||
    !isString(webBundler.name) || webBundler.name.length < 1 || webBundler.name.length > 64 ||
    !isString(webBundler.version) || !SEMVER.test(webBundler.version)
  ) {
    bad("MPS-RN-007", `${at}.versions.bundlers`, "Native bundles are full Metro bundles; record Metro and the web bundler at exact versions.");
  }
  const declaredImports = stringArray(rn.allowedImports, ALLOWED_IMPORTS.length);
  if (!declaredImports || new Set(declaredImports).size !== declaredImports.length) {
    bad("MPS-RN-008", `${at}.allowedImports`, "Allowed imports are the closed RN allowlist, each at most once.");
  }
  for (const name of declaredImports ?? []) {
    if (!(ALLOWED_IMPORTS as readonly string[]).includes(name)) {
      bad("MPS-RN-008", `${at}.allowedImports`, "An import outside the closed RN allowlist ships no dependency, native or otherwise, in a contribution.");
    }
  }
  if (
    (declaredImports?.includes("@modula/module-sdk") || versions.moduleSdk !== undefined) &&
    !(isString(versions.moduleSdk) && SEMVER.test(versions.moduleSdk))
  ) {
    bad("MPS-RN-007", `${at}.versions.moduleSdk`, "Importing the SDK requires its exact pinned version.");
  }

  // Capabilities: name@major, and the root manifest is what review
  // approves -- a surface cannot use one the product never declared.
  const capabilities = isPlainObject(rn.capabilities) ? rn.capabilities : {};
  if (!exactKeys(capabilities, ["required", "optional"])) {
    bad("MPS-RN-009", `${at}.capabilities`, "Capabilities are exactly required and optional.");
  }
  const rootCapabilities = isPlainObject(manifest.capabilities) ? manifest.capabilities : {};
  const rootLists = {
    required: new Set(stringArray(rootCapabilities.requires) ?? []),
    optional: new Set(stringArray(rootCapabilities.requests) ?? []),
  };
  for (const list of ["required", "optional"] as const) {
    const caps = stringArray(capabilities[list], 64);
    if (!caps || new Set(caps).size !== caps.length) {
      bad("MPS-RN-009", `${at}.capabilities.${list}`, "Capabilities are at most 64 name@major strings, each once.");
      continue;
    }
    for (const cap of caps) {
      if (!CAPABILITY.test(cap)) bad("MPS-RN-009", `${at}.capabilities.${list}`, "A capability is not name@major.");
      else if (!rootLists[list].has(cap)) {
        bad("MPS-RN-009", `${at}.capabilities.${list}`, "A capability is used by the RN surface but never declared in root capabilities.");
      }
    }
  }
  const collections = stringArray(rn.collections, 64);
  if (!collections || new Set(collections).size !== collections.length ||
      collections.some((id) => id.length < 1 || id.length > 128)) {
    bad("MPS-RN-010", `${at}.collections`, "Collections are at most 64 own record collection ids, each once.");
  } else {
    const backend = isPlainObject(manifest.backend) ? manifest.backend : {};
    const records = Array.isArray(backend.records) ? backend.records : [];
    const own = new Set(records.flatMap((r) => (isPlainObject(r) && isString(r.id) ? [r.id] : [])));
    for (const id of collections) {
      if (!own.has(id)) bad("MPS-RN-010", `${at}.collections`, "A collection is not an own declared record collection.");
    }
  }

  // Exact inventory. The descriptor names every file under
  // frontend/react-native/, sorted, each with its own hash and size;
  // bundles, entries and assets must be members with agreeing metadata.
  const files: DeclaredFile[] = [];
  // Length first: an oversized inventory is refused whole, never
  // validated entry by entry, sorted or scanned, so every lookup below
  // works on at most MAX_PACKAGE_FILES files whatever arrived.
  const declaredFiles =
    Array.isArray(rn.files) && rn.files.length >= 1 && rn.files.length <= MAX_PACKAGE_FILES
      ? rn.files
      : undefined;
  if (!declaredFiles) {
    bad("MPS-RN-011", `${at}.files`, `Inventory must name 1-${MAX_PACKAGE_FILES} files.`);
  }
  for (const entry of declaredFiles ?? []) {
    if (
      !isPlainObject(entry) || !exactKeys(entry, ["path", "sha256", "sizeBytes"]) ||
      !safePath(entry.path) || !isString(entry.sha256) || !SHA256.test(entry.sha256) ||
      !isInteger(entry.sizeBytes) || entry.sizeBytes < 0 || entry.sizeBytes > MAX_BUNDLE_BYTES
    ) {
      bad("MPS-RN-011", `${at}.files`, "Every inventoried file is a safe path, a sha256 and a bounded size, nothing else.");
      continue;
    }
    files.push({ path: entry.path, sha256: entry.sha256, sizeBytes: entry.sizeBytes });
  }
  const paths = files.map((f) => f.path);
  // Unique ignoring case, not just as strings: bundles/IOS.js and
  // bundles/ios.js are one file on a case-insensitive filesystem (the
  // default on macOS and Windows), so string uniqueness alone would let
  // one file be inventoried twice with conflicting hashes, or serve two
  // platforms while the distinct-bundle check saw two paths. Safe paths
  // are ASCII only, so lowercasing is exact case folding, and bundles,
  // assets and entries must all be members, so this one check covers them.
  const foldedPaths = paths.map((path) => path.toLowerCase());
  if (new Set(foldedPaths).size !== paths.length) {
    bad("MPS-RN-011", `${at}.files`, "Inventory paths must be unique ignoring case; case alone never makes one file into two.");
  }
  // The paths must also be able to coexist: src/index.tsx as a file and
  // src/index.tsx/extra.ts under it need one path to be a file and a
  // directory at once, which no filesystem holds, so that exact
  // inventory names a package that cannot exist. Folded, as above, and
  // only whole segments count -- a sibling whose name merely starts
  // with a file's name is honest.
  const folded = new Set(foldedPaths);
  const fileAsDirectory = foldedPaths.some((path) => {
    const parts = path.split("/");
    return parts.some((_, index) => index > 0 && folded.has(parts.slice(0, index).join("/")));
  });
  if (fileAsDirectory) {
    bad("MPS-RN-011", `${at}.files`, "Inventory paths must be able to coexist; one path is never both a file and a directory.");
  }
  if (JSON.stringify(paths) !== JSON.stringify([...paths].sort())) {
    bad("MPS-RN-011", `${at}.files`, "Inventory must be sorted by path so builds are reproducible.");
  }
  for (const file of files) {
    if (!file.path.startsWith(`${RN_ROOT}/`)) {
      bad("MPS-RN-012", file.path, `RN files live under ${RN_ROOT}/ with safe relative paths.`);
    }
    // Folded, like the extension and the uniqueness check above: the
    // forbidden directory names matched as written would let
    // src/NODE_MODULES/dependency.ts pass as honest source, though it
    // is node_modules on a case-insensitive filesystem. Whole segments
    // only, so a name merely containing one of these stays honest.
    if (
      NATIVE_EXTENSIONS.has(extension(file.path).toLowerCase()) ||
      /(^|\/)(ios|android|pods|node_modules)(\/|$)/i.test(file.path)
    ) {
      bad("MPS-RN-013", file.path, "Native code, native projects and vendored dependencies are forbidden.");
    }
  }
  const member = (path: string) => files.find((f) => f.path === path);

  const bundles = isPlainObject(rn.bundles) ? rn.bundles : {};
  if (!exactKeys(bundles, [...PLATFORMS])) {
    bad("MPS-RN-015", `${at}.bundles`, "One full bundle per platform, all three required, no fourth.");
  }
  const declaredBundles = new Map<Platform, DeclaredFile>();
  const bundlePaths = new Set<string>();
  for (const platform of PLATFORMS) {
    const b = bundles[platform];
    if (
      !isPlainObject(b) || !exactKeys(b, ["path", "sha256", "sizeBytes", "mediaType"]) ||
      b.mediaType !== BUNDLE_MEDIA_TYPES[platform] ||
      !safePath(b.path) || !b.path.startsWith(`${RN_ROOT}/bundles/`) || bundlePaths.has(b.path) ||
      !isString(b.sha256) || !SHA256.test(b.sha256) ||
      !isInteger(b.sizeBytes) || b.sizeBytes < 1 || b.sizeBytes > MAX_BUNDLE_BYTES ||
      member(b.path)?.sha256 !== b.sha256 || member(b.path)?.sizeBytes !== b.sizeBytes
    ) {
      bad(
        "MPS-RN-015",
        `${at}.bundles.${platform}`,
        `The ${platform} bundle must be a distinct inventoried ${BUNDLE_MEDIA_TYPES[platform]} file under bundles/, 1-${MAX_BUNDLE_BYTES} bytes, hashes agreeing. Native bundles are full Metro bundles, plain JS; the web bundle never carries the native type.`,
      );
      continue;
    }
    bundlePaths.add(b.path);
    declaredBundles.set(platform, { path: b.path, sha256: b.sha256, sizeBytes: b.sizeBytes });
  }

  // Provenance binds the set: three bundles have no single bundle hash,
  // so one platform changing under a reviewed descriptor changes this.
  let frontendSha256: string | undefined;
  if (declaredBundles.size === PLATFORMS.length) {
    const preimage =
      PLATFORMS.map((p) => `${p} ${declaredBundles.get(p)!.sha256} ${declaredBundles.get(p)!.sizeBytes}`).join("\n") + "\n";
    const expected = await sha256Hex(new TextEncoder().encode(preimage));
    const release = isPlainObject(manifest.release) ? manifest.release : {};
    const provenance = isPlainObject(release.provenance) ? release.provenance : {};
    if (provenance.frontendSha256 !== expected) {
      bad("MPS-RN-015", "release.provenance.frontendSha256", "Release provenance must bind the three-bundle set (reactNativeBundleSetPreimage).");
    } else {
      frontendSha256 = expected;
    }
  }

  const entry = isPlainObject(rn.entry) ? rn.entry : {};
  if (
    !exactKeys(entry, ["native", "web", "rootComponent"]) ||
    entry.rootComponent !== CONTRIBUTION_ROOT ||
    !safePath(entry.native) || !entry.native.startsWith(`${RN_ROOT}/src/`) || !member(entry.native) ||
    !safePath(entry.web) || !entry.web.startsWith(`${RN_ROOT}/src/`) || !member(entry.web)
  ) {
    bad("MPS-RN-016", `${at}.entry`, `Native and web entries must be inventoried files under src/, rootComponent exactly ${CONTRIBUTION_ROOT}. The root is host-owned; a package never supplies a component name.`);
  }

  const assetPaths = new Set<string>();
  // Length first, as the inventory: at most 128 assets are ever looked
  // up in at most MAX_PACKAGE_FILES files, so the pair can never be
  // made quadratic by a bigger descriptor.
  const declaredAssets =
    Array.isArray(rn.assets) && rn.assets.length <= 128 ? rn.assets : undefined;
  if (!declaredAssets) {
    bad("MPS-RN-017", `${at}.assets`, "Assets are at most 128 inventoried files.");
  }
  for (const asset of declaredAssets ?? []) {
    if (
      !isPlainObject(asset) || !exactKeys(asset, ["path", "sha256", "sizeBytes", "mediaType"]) ||
      !safePath(asset.path) || !asset.path.startsWith(`${RN_ROOT}/assets/`) ||
      !ASSET_EXTENSIONS.has(extension(asset.path).toLowerCase()) ||
      !isString(asset.sha256) || !SHA256.test(asset.sha256) ||
      !isInteger(asset.sizeBytes) || asset.sizeBytes < 0 || asset.sizeBytes > MAX_ASSET_BYTES ||
      !isString(asset.mediaType) || asset.mediaType.length < 3 || asset.mediaType.length > 128 ||
      member(asset.path)?.sha256 !== asset.sha256 || member(asset.path)?.sizeBytes !== asset.sizeBytes
    ) {
      bad("MPS-RN-017", `${at}.assets`, "Assets are inventoried files under assets/ with a media type, within the size limit, hashes agreeing.");
      continue;
    }
    if (assetPaths.has(asset.path)) {
      bad("MPS-RN-017", `${at}.assets`, "Asset paths must be unique; the same inventoried file declared twice is not two assets.");
      continue;
    }
    assetPaths.add(asset.path);
  }
  for (const path of paths) {
    const isSource = path.startsWith(`${RN_ROOT}/src/`);
    if (!bundlePaths.has(path) && path !== `${RN_ROOT}/build.json` && !assetPaths.has(path) && !isSource) {
      bad("MPS-RN-012", path, "RN package holds only src/, assets/, bundles/ and build.json.");
    }
    if (isSource && extension(path) !== ".ts" && extension(path) !== ".tsx") {
      bad("MPS-RN-013", path, "RN source is .ts/.tsx only.");
    }
  }

  // The bytes in hand. Declared metadata admitting a bundle is not the
  // bundle: size and sha256 are recomputed over exactly what arrived,
  // before anything is asked of its contents.
  const web = declaredBundles.get("web");
  if (expectations.servedMediaType !== undefined) {
    const served = expectations.servedMediaType.split(";")[0]!.trim().toLowerCase();
    if (served !== WEB_RN_MEDIA_TYPE) {
      bad("RNW-ARTIFACT-003", `${at}.bundles.web.mediaType`, "The web bundle was not served under its own media type; a bundle is never guessed from its bytes, and the native type is refused here.");
    }
  }
  if (!(webBundleBytes instanceof Uint8Array)) {
    bad("MPS-RN-015", `${at}.bundles.web`, "The web bundle bytes are missing; a descriptor alone mounts nothing.");
  } else if (web) {
    if (webBundleBytes.length !== web.sizeBytes || (await sha256Hex(webBundleBytes)) !== web.sha256) {
      bad("MPS-RN-014", web.path, "Web bundle size or sha256 does not match the manifest inventory.");
    } else {
      // The one content check a bundle gets, the MPS one. Invalid UTF-8
      // is refused rather than replacement-decoded into a pass: plain
      // JavaScript served to a browser is text, and bytes that are not
      // text are not the bundle that was reviewed.
      let text: string | undefined;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(webBundleBytes);
      } catch {
        text = undefined;
      }
      if (
        webBundleBytes.includes(0) || isHermesBytecode(webBundleBytes) ||
        text === undefined || !text.includes(CONTRIBUTION_ROOT)
      ) {
        bad("MPS-RN-015", web.path, `Bundle must be plain JavaScript (no Hermes bytecode) registering ${CONTRIBUTION_ROOT}.`);
      }
    }
  }

  if (refusals.length > 0 || !productId || !kind || !web || !frontendSha256) return done();
  return {
    ok: true,
    artifact: {
      productId,
      kind,
      contractVersion: RN_CONTRACT_VERSION,
      webBundle: { ...web, mediaType: WEB_RN_MEDIA_TYPE },
      frontendSha256,
    },
  };
}
