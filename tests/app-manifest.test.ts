import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// The web app manifest is what lets the app be installed from the browser.
// These tests pin the honesty rules for it: the name is the lowercase brand,
// every icon it points at is a real file in apps/web/static with the pixel
// size the manifest declares, and it never claims screenshots that do not
// exist.

const manifestUrl = new URL("../apps/web/static/manifest.webmanifest", import.meta.url);
const appHtmlUrl = new URL("../apps/web/src/app.html", import.meta.url);

type ManifestIcon = { src?: unknown; sizes?: unknown; type?: unknown };
type Manifest = {
  name?: unknown;
  short_name?: unknown;
  start_url?: unknown;
  scope?: unknown;
  display?: unknown;
  description?: unknown;
  theme_color?: unknown;
  icons?: unknown;
  screenshots?: unknown;
};

function loadManifest(): Manifest {
  return JSON.parse(readFileSync(manifestUrl, "utf8")) as Manifest;
}

function pngSize(path: URL): { width: number; height: number } {
  const bytes = readFileSync(path);
  // PNG signature, then the IHDR chunk: width and height are big-endian
  // uint32s at byte offsets 16 and 20.
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "not a PNG file");
  assert.equal(bytes.toString("ascii", 12, 16), "IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("manifest parses and names the app with the lowercase brand", () => {
  const manifest = loadManifest();
  assert.equal(manifest.name, "modula");
  assert.equal(manifest.short_name, "modula");
});

test("manifest scope matches the app-only build served from the site root", () => {
  const manifest = loadManifest();
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
});

test("manifest claims no screenshots — none exist to claim", () => {
  const manifest = loadManifest();
  assert.equal(manifest.screenshots, undefined);
});

test("every manifest icon exists in static and matches its declared size", () => {
  const manifest = loadManifest();
  assert.ok(Array.isArray(manifest.icons), "icons must be a list");
  const icons = manifest.icons as ManifestIcon[];
  assert.equal(icons.length, 2);
  const declared = new Set<string>();
  for (const icon of icons) {
    assert.equal(typeof icon.src, "string");
    assert.equal(icon.type, "image/png");
    const src = icon.src as string;
    assert.ok(src.startsWith("/icons/"), `icon src ${src} is not under /icons/`);
    const file = new URL(`../apps/web/static${src}`, import.meta.url);
    assert.ok(existsSync(file), `manifest icon ${src} has no file in apps/web/static`);
    const match = /^(\d+)x(\d+)$/.exec(String(icon.sizes));
    assert.ok(match, `icon ${src} declares no WxH sizes`);
    const { width, height } = pngSize(file);
    assert.equal(width, Number(match[1]), `icon ${src} width differs from its declared size`);
    assert.equal(height, Number(match[2]), `icon ${src} height differs from its declared size`);
    declared.add(String(icon.sizes));
  }
  // Installability needs both a 192 and a 512 icon.
  assert.ok(declared.has("192x192"), "no 192x192 icon declared");
  assert.ok(declared.has("512x512"), "no 512x512 icon declared");
});

test("manifest theme colour matches the app.html theme-color meta", () => {
  const manifest = loadManifest();
  const html = readFileSync(appHtmlUrl, "utf8");
  const meta = /<meta name="theme-color" content="([^"]+)" \/>/.exec(html);
  assert.ok(meta, "app.html has no theme-color meta");
  assert.equal(manifest.theme_color, meta[1]);
});

test("manifest description matches the app.html description meta", () => {
  const manifest = loadManifest();
  const html = readFileSync(appHtmlUrl, "utf8");
  const meta = /<meta name="description" content="([^"]+)" \/>/.exec(html);
  assert.ok(meta, "app.html has no description meta");
  assert.equal(manifest.description, meta[1]);
});

test("app.html links the manifest and both sized icons", () => {
  const html = readFileSync(appHtmlUrl, "utf8");
  assert.match(html, /<link rel="manifest" href="%sveltekit\.assets%\/manifest\.webmanifest" \/>/);
  assert.match(
    html,
    /<link rel="icon" type="image\/png" sizes="192x192" href="%sveltekit\.assets%\/icons\/icon-192\.png" \/>/,
  );
  assert.match(
    html,
    /<link rel="icon" type="image\/png" sizes="512x512" href="%sveltekit\.assets%\/icons\/icon-512\.png" \/>/,
  );
});
