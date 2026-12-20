// The one port provider for the first mounted RNW route (gap 1): the
// PR #54 diagnostic, in development only.
//
// The mount gate chain's four external sources -- a registry, an
// installation record, a revocation source and an MPS verdict source --
// do not exist in this repo yet. This module is the honesty boundary of
// the slice:
//
// - Production build: diagnosticMountConfig() returns { unavailable }.
//   No URL is configured, no ports exist, and the route never invokes
//   the caller. There is no production contribution origin to point at
//   (gap 7), so a production mount is not merely unproven -- it is not
//   attempted.
// - Development build only: the module returns the diagnostic origin
//   URL and a set of dev-fixture ports. The registry port fetches the
//   diagnostic's built web bundle bytes from the diagnostic origin and
//   constructs the fixture descriptor at runtime around exactly those
//   bytes; the other ports answer only about that fixture release. The
//   verdict is a pass bound to the runtime descriptor and bundle
//   hashes, with source exactly "dev-fixture (self-attested, not an
//   MPS review)" -- carried through to the page and never relabelled
//   as reviewed, verified or approved.
//
// The fixture is not a shortcut around the chain. Every step still runs
// against the real merged code: the artifact gate validates the real
// fetched bundle bytes, the grant is the real three-way intersection,
// and account scope, settings storage and placement are the real shell
// mechanisms. What the fixture replaces is only the four external
// sources that do not exist yet -- and it says so, in the verdict
// source string itself.
//
// Plain TypeScript, no Svelte runes, so node:test covers it with a fake
// fetch, matching the repo's existing pattern.
import {
  BRIDGE_VERSION,
  CONTRIBUTION_ROOT,
  NATIVE_RN_MEDIA_TYPE,
  RUNTIME_PINS,
  WEB_RN_MEDIA_TYPE,
  type ModuleEnvironment,
} from "../../../../packages/rn-host/src/contract";
import type {
  InstallationRecord,
  MountPorts,
  MpsVerdict,
  RegistryResolution,
} from "../../../../packages/rn-host/src/mount-gate";
import type { PlacementHost } from "./contribution-placement.svelte";

/** The fixture's own product id, chosen here because no registry
 *  exists to read one from. Used consistently by the descriptor, the
 *  installation record and the route's caller input. */
export const DIAGNOSTIC_PRODUCT_ID = "dev.modula.rnw-diagnostic";
export const DIAGNOSTIC_TITLE = "RNW host diagnostic";
/** The diagnostic's own origin in development (its vite preview port).
 *  The shell origin is never a contribution origin: the host refuses a
 *  same-origin mount. */
export const DIAGNOSTIC_DEV_URL = "http://localhost:5174/";
/** The exact verdict source string for the dev fixture. A self-attested
 *  dev verdict must never be relabelled, in code, copy, tests or docs,
 *  as reviewed, verified or approved. */
export const DIAGNOSTIC_VERDICT_SOURCE =
  "dev-fixture (self-attested, not an MPS review)";

const UNAVAILABLE_REASON =
  "The RNW diagnostic mounts only in a development build, against the " +
  "diagnostic contribution served from its own origin. No production " +
  "contribution origin exists yet (gap 7), so this build mounts nothing.";

/** The capabilities the diagnostic actually uses, in manifest
 *  name@major form. settings.own is load-bearing (the diagnostic loads
 *  its settings on mount); the rest are the bridge actions its buttons
 *  exercise. The 0.1.0 actions it also speaks (diagnostics.ready,
 *  backend.records.list, navigation.open) are not manifest
 *  capabilities and are not declared here. */
const REQUIRED_CAPABILITIES: readonly string[] = ["settings.own@1"];
const OPTIONAL_CAPABILITIES: readonly string[] = [
  "diagnostics.log@1",
  "function.invoke@1",
  "records.query@1",
  "share.host@1",
  "surface.close@1",
  "surface.resizeRequest@1",
];
/** The diagnostic's one record collection, named by its records.query
 *  and backend.records.list calls. */
const DIAGNOSTIC_COLLECTIONS: readonly string[] = ["note"];

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  // A copy, so the digest is of exactly these bytes whatever view or
  // backing buffer the caller handed over (the artifact gate's rule).
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

// --- The fixture descriptor ---------------------------------------------
//
// The descriptor is constructed at runtime, in memory, only in dev.
// Its web bundle entry declares the real bytes fetched from the
// diagnostic origin. The native bundles and source files are declared
// metadata only -- exactly the posture the artifact gate documents for
// itself (this host never downloads the native bundles, so it
// validates their declared metadata and the three-bundle provenance
// binding, never their bytes). Their hashes below are computed over
// the fixed in-module strings the canonical test fixture also uses, so
// the declared metadata is at least internally real: every hash in the
// descriptor is the sha256 of named bytes, never a typed-in constant.
const FIXTURE_ROOT = "frontend/react-native";
const METRO_PRELUDE =
  "var __BUNDLE_START_TIME__=globalThis.nativePerformanceNow?nativePerformanceNow():Date.now(),__DEV__=false,";

export interface DiagnosticFixture {
  /** The constructed MPS 1.1 descriptor, as a plain object. */
  descriptor: Record<string, unknown>;
  /** sha256 of the exact serialised descriptor bytes. */
  descriptorSha256: string;
  /** release.provenance.frontendSha256: the three-bundle binding. */
  frontendSha256: string;
  /** productId + "@" + frontendSha256. */
  releaseKey: string;
  /** The real web bundle bytes fetched from the diagnostic origin. */
  webBundleBytes: Uint8Array;
  /** Manifest-form capabilities the descriptor declares (required +
   *  optional); the fixture installation grants exactly this set. */
  declaredCapabilities: readonly string[];
}

export async function buildDiagnosticFixture(
  webBundleBytes: Uint8Array,
): Promise<DiagnosticFixture> {
  const contents: Record<string, Uint8Array> = {
    [`${FIXTURE_ROOT}/build.json`]: encode("{}\n"),
    [`${FIXTURE_ROOT}/bundles/android.js`]: encode(
      `${METRO_PRELUDE}android ${CONTRIBUTION_ROOT}`,
    ),
    [`${FIXTURE_ROOT}/bundles/ios.js`]: encode(
      `${METRO_PRELUDE}ios ${CONTRIBUTION_ROOT}`,
    ),
    [`${FIXTURE_ROOT}/bundles/web.js`]: webBundleBytes,
    [`${FIXTURE_ROOT}/src/index.tsx`]: encode("export {};\n"),
    [`${FIXTURE_ROOT}/src/index.web.tsx`]: encode("export {};\n"),
  };
  const files: Array<{ path: string; sha256: string; sizeBytes: number }> = [];
  for (const path of Object.keys(contents).sort()) {
    const bytes = contents[path]!;
    files.push({ path, sha256: await sha256Hex(bytes), sizeBytes: bytes.length });
  }
  const bundleEntry = (name: string, mediaType: string) => ({
    ...files.find((f) => f.path === `${FIXTURE_ROOT}/bundles/${name}.js`)!,
    mediaType,
  });
  const bundles = {
    ios: bundleEntry("ios", NATIVE_RN_MEDIA_TYPE),
    android: bundleEntry("android", NATIVE_RN_MEDIA_TYPE),
    web: bundleEntry("web", WEB_RN_MEDIA_TYPE),
  };
  // The provenance preimage binds the three-bundle set, in the artifact
  // gate's exact form (reactNativeBundleSetPreimage).
  const preimage =
    (["ios", "android", "web"] as const)
      .map((p) => `${p} ${bundles[p].sha256} ${bundles[p].sizeBytes}`)
      .join("\n") + "\n";
  const frontendSha256 = await sha256Hex(encode(preimage));

  const descriptor: Record<string, unknown> = {
    schema: "modula.product.1.1",
    productStandard: "1.1",
    identity: {
      id: DIAGNOSTIC_PRODUCT_ID,
      kind: "module",
      version: "1.0.0",
      displayName: DIAGNOSTIC_TITLE,
    },
    publisher: { id: "modula" },
    source: {},
    licence: {},
    release: { provenance: { frontendSha256 } },
    security: {},
    presentation: {},
    capabilities: {
      requires: [...REQUIRED_CAPABILITIES],
      requests: [...OPTIONAL_CAPABILITIES],
    },
    backend: { records: DIAGNOSTIC_COLLECTIONS.map((id) => ({ id })) },
    frontend: {
      mode: "react-native",
      reactNative: {
        contractVersion: "1.0.0",
        kind: "module",
        entry: {
          native: `${FIXTURE_ROOT}/src/index.tsx`,
          web: `${FIXTURE_ROOT}/src/index.web.tsx`,
          rootComponent: CONTRIBUTION_ROOT,
        },
        bundles,
        assets: [],
        files,
        versions: {
          host: "^1.0.0",
          bridge: BRIDGE_VERSION,
          react: RUNTIME_PINS.react,
          reactNative: RUNTIME_PINS.reactNative,
          reactNativeWeb: RUNTIME_PINS.reactNativeWeb,
          bundlers: {
            native: { name: "metro", version: "0.83.0" },
            // The workspace's pinned Vite (root package.json), which
            // is what builds and serves the diagnostic.
            web: { name: "vite", version: "8.4.1" },
          },
        },
        capabilities: {
          required: [...REQUIRED_CAPABILITIES],
          optional: [...OPTIONAL_CAPABILITIES],
        },
        collections: [...DIAGNOSTIC_COLLECTIONS],
        allowedImports: ["react", "react-native"],
        network: "none",
        nativeCode: "none",
      },
    },
  };
  const descriptorSha256 = await sha256Hex(encode(JSON.stringify(descriptor)));
  return {
    descriptor,
    descriptorSha256,
    frontendSha256,
    releaseKey: `${DIAGNOSTIC_PRODUCT_ID}@${frontendSha256}`,
    webBundleBytes,
    declaredCapabilities: [...REQUIRED_CAPABILITIES, ...OPTIONAL_CAPABILITIES],
  };
}

// --- Fetching the fixture from the diagnostic origin ---------------------

export type DiagnosticFetch = (url: string) => Promise<Response>;

/** Resolve the fixture from the diagnostic origin: fetch its served
 *  index page, take the built JavaScript asset that page names (a Vite
 *  build serves an index.html plus hashed assets; the module script is
 *  the contribution's web bundle), fetch those bytes, and construct
 *  the descriptor around them. Any failure -- origin down, no bundle
 *  asset named, empty bytes -- resolves null, and every port built on
 *  it refuses: the fixture asserts nothing it could not fetch. */
export async function fetchDiagnosticFixture(
  fetchFn: DiagnosticFetch,
  url: string = DIAGNOSTIC_DEV_URL,
): Promise<DiagnosticFixture | null> {
  try {
    const indexResponse = await fetchFn(url);
    if (!indexResponse.ok) return null;
    const html = await indexResponse.text();
    const assetPath = /<script[^>]*\ssrc="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
    if (!assetPath) return null;
    const assetResponse = await fetchFn(new URL(assetPath, url).href);
    if (!assetResponse.ok) return null;
    const bytes = new Uint8Array(await assetResponse.arrayBuffer());
    if (bytes.length === 0) return null;
    return await buildDiagnosticFixture(bytes);
  } catch {
    return null;
  }
}

// --- The dev-fixture ports ----------------------------------------------

/** The four mount ports, all answering about the one fixture the
 *  loader resolves (memoised by the caller, so installation, registry
 *  and verdict all describe the same resolution). The chain calls
 *  getInstallation before resolveRegistry, and the fixture's release
 *  key depends on the fetched bundle bytes, so the installation record
 *  is derived from the same resolution: if the diagnostic origin
 *  serves nothing, the fixture cannot state what release is installed
 *  and the mount refuses at the installation step. */
export function diagnosticPorts(
  loadFixture: () => Promise<DiagnosticFixture | null>,
): MountPorts {
  return {
    resolveRegistry: async (): Promise<RegistryResolution | null> => {
      const fixture = await loadFixture();
      if (!fixture) return null;
      return {
        descriptor: fixture.descriptor,
        webBundleBytes: fixture.webBundleBytes,
        descriptorSha256: fixture.descriptorSha256,
        // servedMediaType is deliberately not claimed: the dev preview
        // serves the bundle as a static JavaScript asset, not under
        // the RNW media type, and the gate checks the claim only when
        // one is made. Claiming it would be a serving fact that is not
        // true.
      };
    },
    getInstallation: async (): Promise<InstallationRecord | null> => {
      const fixture = await loadFixture();
      if (!fixture) return null;
      return {
        productId: DIAGNOSTIC_PRODUCT_ID,
        releaseKey: fixture.releaseKey,
        // Exactly the descriptor's declared set, no wider.
        grantedCapabilities: [...fixture.declaredCapabilities],
      };
    },
    isRevoked: async (_productId: string, releaseKey: string): Promise<boolean> => {
      const fixture = await loadFixture();
      // False for the fixture release only. Any other key is not
      // proven clear, and an unproven revocation check refuses like a
      // revoked one (the chain's own rule).
      if (!fixture) return true;
      return releaseKey !== fixture.releaseKey;
    },
    getMpsVerdict: async (): Promise<MpsVerdict | null> => {
      const fixture = await loadFixture();
      if (!fixture) return null;
      return {
        verdict: "pass",
        descriptorSha256: fixture.descriptorSha256,
        frontendSha256: fixture.frontendSha256,
        source: DIAGNOSTIC_VERDICT_SOURCE,
      };
    },
  };
}

// --- The config the route consumes ---------------------------------------

export interface DiagnosticMountConfig {
  url: string;
  ports: MountPorts;
  productId: string;
  title: string;
}

export interface DiagnosticMountOptions {
  /** Build-mode override, for tests. The default is the real build
   *  mode: import.meta.env.DEV, which Vite sets and the node:test
   *  runner leaves unset (production-shaped). */
  dev?: boolean;
  /** Fetch override, for tests. Defaults to the global fetch. */
  fetchFn?: DiagnosticFetch;
  /** Diagnostic origin override. Defaults to DIAGNOSTIC_DEV_URL. */
  url?: string;
}

function devBuild(): boolean {
  const env = (import.meta as unknown as { env?: { DEV?: unknown } }).env;
  return env?.DEV === true;
}

export function diagnosticMountConfig(
  options: DiagnosticMountOptions = {},
): DiagnosticMountConfig | { unavailable: string } {
  const dev = options.dev ?? devBuild();
  if (!dev) return { unavailable: UNAVAILABLE_REASON };
  const url = options.url ?? DIAGNOSTIC_DEV_URL;
  const fetchFn: DiagnosticFetch =
    options.fetchFn ?? ((target: string) => fetch(target));
  let pending: Promise<DiagnosticFixture | null> | undefined;
  const loadFixture = (): Promise<DiagnosticFixture | null> =>
    (pending ??= fetchDiagnosticFixture(fetchFn, url));
  return {
    url,
    ports: diagnosticPorts(loadFixture),
    productId: DIAGNOSTIC_PRODUCT_ID,
    title: DIAGNOSTIC_TITLE,
  };
}

// --- The full-page placement host ----------------------------------------

/** The PlacementHost for a full-page route: close leaves the route
 *  (the route supplies what that means -- navigating home), and height
 *  requests answer null. A full-page placement does not resize; null
 *  is the contract's honest "no height was applied", never the
 *  requested height echoed back. */
export function diagnosticPlacementHost(requestClose: () => void): PlacementHost {
  return {
    requestClose,
    applyHeight: () => null,
  };
}

// --- The ModuleEnvironment helper -----------------------------------------

/** The five ModuleEnvironment fields, each behind the reader that
 *  sources it, so a test can prove every field comes from its own
 *  input and no field is a constant dressed as a measurement. */
export interface ModuleEnvironmentSources {
  colorScheme: () => ModuleEnvironment["colorScheme"];
  oled: () => boolean;
  accent: () => string;
  reduceMotion: () => boolean;
  textScale: () => number;
}

export function moduleEnvironmentFrom(
  sources: ModuleEnvironmentSources,
): ModuleEnvironment {
  return {
    colorScheme: sources.colorScheme(),
    oled: sources.oled(),
    accent: sources.accent(),
    reduceMotion: sources.reduceMotion(),
    textScale: sources.textScale(),
  };
}

/** The real shell sources, read from the browser the shell is running
 *  in. Called only client-side, from the route. */
export function browserEnvironmentSources(): ModuleEnvironmentSources {
  const root = document.documentElement;
  return {
    // The shell's stylesheet declares `color-scheme` per theme on
    // :root (shell.css), including the system dark case, so the
    // computed value is the scheme the shell is actually rendering
    // in. The media query is the fallback for a browser that reports
    // the ambiguous "light dark".
    colorScheme: () => {
      const declared = getComputedStyle(root)
        .getPropertyValue("color-scheme")
        .trim();
      if (declared === "dark") return "dark";
      if (declared === "light") return "light";
      return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    },
    // The shell's OLED theme is exactly :root[data-theme="oled"]
    // (shell.css), set from the person's appearance choice.
    oled: () => root.dataset.theme === "oled",
    // The --accent token the shell's stylesheet actually applies
    // (shell.css :root), read back rather than restated here.
    accent: () =>
      getComputedStyle(root).getPropertyValue("--accent").trim(),
    // The person's reduced-motion preference, the same media query
    // the shell's CSS honours.
    reduceMotion: () =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    // shell.css never sets a font size on the root element (body text
    // is sized in rem), so the computed root size is the browser's own
    // text size; the scale is its ratio to the 16px default.
    textScale: () => {
      const px = Number.parseFloat(getComputedStyle(root).fontSize);
      return Number.isFinite(px) && px > 0 ? px / 16 : 1;
    },
  };
}
