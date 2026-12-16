// Form hints only. A manifest cannot assign ownership, verify a repository,
// switch on signing, or substitute for the release job's byte-level checks.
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

export function readProductManifest(json: string) {
  if (json.length > 512 * 1024) throw new Error("Manifest is too large.");
  let data;
  try { data = JSON.parse(json); }
  catch { throw new Error("Choose a JSON product manifest."); }
  if (data?.schema !== "modula.product.1.0" || data?.source?.provider !== "github") {
    throw new Error("Select modula.product.json for a GitHub product using the 1.0 standard.");
  }
  const id = text(data.identity?.id, 180);
  const publisher = text(data.publisher?.id, 120);
  const kind = text(data.identity?.kind, 32);
  if (!/^[a-z0-9]+([.-][a-z0-9]+)+$/.test(id) || !/^[a-z0-9][a-z0-9._-]*$/.test(publisher) || !Object.hasOwn(kinds, kind)) {
    throw new Error("Unknown product kind or invalid product or publisher ID.");
  }
  return {
    id, publisher, kind: kind as ProductKind,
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
