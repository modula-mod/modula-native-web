// Form hints only. A manifest cannot assign ownership, verify a repository,
// switch on signing, or substitute for the release job's byte-level checks.
import { BRIDGE_VERSION, CONTRIBUTION_ROOT, NATIVE_RN_MEDIA_TYPE, WEB_RN_MEDIA_TYPE, RUNTIME_PINS, isPlainObject } from "../../../../packages/rn-host/src/contract";
import { MAX_BUNDLE_BYTES, MPS_PRODUCT_STANDARD, MPS_SCHEMA, RN_CONTRACT_VERSION } from "../../../../packages/rn-host/src/artifact-gate";

export const kinds = {
  module: "Module", game: "Game", panel: "Panel", widget: "Widget", addon: "Add-on",
  plugin: "Plugin", function: "Function", tool: "Tool", connector: "Connector",
  theme: "Theme", extension: "Extension", integration: "Integration",
  "backend-service": "Backend service", "backend-engine": "Backend engine",
  "game-module": "Game module", service: "Service", engine: "Engine",
} as const;
export type ProductKind = keyof typeof kinds;
export type SourceRelease = {
  repository: string;
  releaseTag: string;
  name: string | null;
  draft: boolean;
  prerelease: boolean;
  valid: boolean;
  invalidReason: string | null;
  packageAssetName: string | null;
  existingJobId: string | null;
};

export function repositoryName(input: string) {
  const clean = input.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "").replace(/\.git$/i, "");
  if (!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(clean) || /\/\.{1,2}$/.test(clean)) {
    throw new Error("Use a GitHub repository URL or owner/repository, without a branch, query or credentials.");
  }
  return clean;
}

function text(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)) {
    throw new Error("Missing or invalid package details. Check the original modula.product.json.");
  }
  return value.trim();
}

export const platforms = ["ios", "android", "web"] as const;
type RuntimeHint = { mode: "declarative" } | { mode: "engine" } | {
  mode: "react-native";
  surface: "module" | "panel" | "tab";
  sdk: string;
  bytes: Record<typeof platforms[number], number>;
};

function runtimeHint(data: Record<string, unknown>, kind: string): RuntimeHint | undefined {
  const front = isPlainObject(data.frontend) ? data.frontend : {};
  if (data.schema === "modula.product.1.0") {
    if ((data.productStandard !== undefined && data.productStandard !== "1.0") ||
      front.mode === "react-native" || Object.hasOwn(front, "reactNative")) {
      throw new Error("React Native requires a matching MPS 1.1 manifest and bundles.");
    }
    if (kind === "engine" && front.mode === "none") return { mode: "engine" };
    return front.mode === "declarative" ? { mode: "declarative" } : undefined;
  }
  const rn = front.reactNative;
  if (data.productStandard !== MPS_PRODUCT_STANDARD || front.mode !== "react-native" ||
      !isPlainObject(rn) || rn.contractVersion !== RN_CONTRACT_VERSION ||
      !isPlainObject(rn.entry) || rn.entry.rootComponent !== CONTRIBUTION_ROOT ||
      rn.network !== "none" || rn.nativeCode !== "none") {
    throw new Error("Expected an MPS 1.1 React Native frontend with the standard host entry.");
  }
  const surface = rn.kind;
  const embedded = (kind === "addon" || kind === "extension") && (surface === "panel" || surface === "tab")
    && Array.isArray(data.contributions) && data.contributions.some(c => isPlainObject(c) &&
      [c.kind, c.placement].some(value => value === surface || (surface === "tab" && value === "navigation.tab")));
  if ((surface !== "module" && surface !== "panel" && surface !== "tab") || (kind !== surface && !embedded)) {
    throw new Error("Check the React Native surface against the product kind and declared placements.");
  }
  const v = rn.versions;
  if (!isPlainObject(v) || v.bridge !== BRIDGE_VERSION || v.react !== RUNTIME_PINS.react ||
      v.reactNative !== RUNTIME_PINS.reactNative || v.reactNativeWeb !== RUNTIME_PINS.reactNativeWeb ||
      typeof v.moduleSdk !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v.moduleSdk)) {
    throw new Error("Rebuild with the pinned React Native toolchain and a versioned module SDK.");
  }
  const bytes = { ios: 0, android: 0, web: 0 };
  const paths = new Set<string>();
  for (const platform of platforms) {
    const b = isPlainObject(rn.bundles) ? rn.bundles[platform] : null;
    if (!isPlainObject(b) || typeof b.path !== "string" || !/^frontend\/react-native\/bundles\/[\w.-]+\.js$/.test(b.path) ||
        paths.has(b.path) || b.mediaType !== (platform === "web" ? WEB_RN_MEDIA_TYPE : NATIVE_RN_MEDIA_TYPE) ||
        typeof b.sizeBytes !== "number" || !Number.isInteger(b.sizeBytes) || b.sizeBytes < 1 || b.sizeBytes > MAX_BUNDLE_BYTES ||
        typeof b.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(b.sha256)) {
      throw new Error("Missing or invalid " + platform + " bundle details. Build all three platforms first.");
    }
    paths.add(b.path);
    bytes[platform] = b.sizeBytes;
  }
  return { mode: "react-native", surface, sdk: v.moduleSdk, bytes };
}

export function readProductManifest(json: string) {
  if (json.length > 512 * 1024) throw new Error("Manifest is too large.");
  let data;
  try { data = JSON.parse(json); }
  catch { throw new Error("Choose a JSON product manifest."); }
  if (!["modula.product.1.0", MPS_SCHEMA].includes(data?.schema) || data?.source?.provider !== "github") {
    throw new Error("Select a GitHub modula.product.json using MPS 1.0 or React Native 1.1.");
  }
  const id = text(data.identity?.id, 180);
  const publisher = text(data.publisher?.id, 120);
  const kind = text(data.identity?.kind, 32);
  const runtime = runtimeHint(data, kind);
  if (!/^[a-z0-9]+([.-][a-z0-9]+)+$/.test(id) || !/^[a-z0-9][a-z0-9._-]*$/.test(publisher) ||
      (!Object.hasOwn(kinds, kind) && !(kind === "tab" && runtime?.mode === "react-native"))) {
    throw new Error("Unknown product kind or invalid product or publisher ID.");
  }
  return {
    id, publisher, kind: kind as ProductKind | "tab",
    ...(runtime ? { runtime } : {}),
    displayName: text(data.identity?.displayName, 120),
    version: text(data.identity?.version, 64),
    repository: repositoryName(text(data.source.repository, 300)),
  };
}

// A list is an in-tab work queue. Read only the same hints as a single manifest.
// Validate the whole selection before changing the current product or its audience.
export function readProductList(json: string) {
  if (json.length > 512 * 1024) throw new Error("Choose a JSON file up to 512 KB.");
  let data;
  try { data = JSON.parse(json); }
  catch { throw new Error("Choose a product manifest or product list in JSON format."); }
  if (data?.schema !== "modula.product-list.1") return [readProductManifest(json)];
  if (!Array.isArray(data.products) || !data.products.length || data.products.length > 20) {
    throw new Error("Choose a list of 1 to 20 product manifests.");
  }
  const items = (data.products as unknown[]).map(row => readProductManifest(JSON.stringify(row)));
  if (new Set(items.map(item => item.id)).size !== items.length) {
    throw new Error("Each product ID must appear just once. Select a single version per product.");
  }
  return items;
}
