#!/usr/bin/env node
// Prove an app-only build is exactly the Modula app (2026-12-15 overhaul).
//
// The default src/routes tree also holds a separate site (its routes are
// /signing, /accounts and /guide); the artifact served from
// app.modula.digital must never contain it. MODULA_APP_ONLY=1 builds
// src/routes-app instead, and this script is the gate that says the result
// is true rather than assumed:
//
//   - the expected app entry pages exist (home, sign-in, forgot-password);
//   - no other-site page or directory exists in the output;
//   - no built JS/HTML contains a route/marker string that only that site
//     produces (a leaked chunk or a route-manifest entry fails here even
//     when no page file was prerendered).
//   - every built backdrop-filter carries the -webkit- and standard
//     names with the same value, glass, edge and preference rules
//     included, because the CSS minifier once dropped the standard
//     name from all of them (the long note at that check says how).
//
// Markers are deliberately route/marker specific. The bare word "signing"
// is NOT one: honest app copy may mention it, and the API path
// /v1/accounts/me must not trip the /accounts check — hence the quoted
// route strings exactly as SvelteKit's manifest and hrefs emit them.
//
// Usage: node scripts/assert-app-build.mjs [build-dir]
//        (default: apps/web/build, relative to the repo root)

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = resolve(process.argv[2] ?? join(repoRoot, "apps/web/build"));

const failures = [];

// Each expected page may be emitted flat (sign-in.html, what adapter-static
// does today) or as a directory index; either proves the route shipped.
const expectedPages = [
  ["index.html"],
  ["sign-in.html", "sign-in/index.html"],
  ["forgot-password.html", "forgot-password/index.html"],
];

const forbiddenPaths = [
  "signing.html",
  "signing",
  "accounts.html",
  "accounts",
  "guide.html",
  "guide",
];

const forbiddenMarkers = [
  // The other site's home marker (its own CI greps for this string).
  "data-signing-home",
  // Its build flag and component names, should any chunk ever carry them.
  "VITE_SIGNING_SITE",
  "SigningOverview",
  "SigningWelcome",
  "SigningArt",
  "StudioShell",
  // Route ids/paths as the SvelteKit manifest and hrefs emit them.
  '"/signing"',
  '"/signing/',
  "'/signing'",
  "'/signing/",
  '"/accounts"',
  '"/guide"',
  "routes/signing",
  "signing/accounts",
  "signing/guide",
];

if (!existsSync(buildDir) || !statSync(buildDir).isDirectory()) {
  console.error(`assert-app-build: no build directory at ${buildDir}`);
  console.error("Run `npm run build:app` first.");
  process.exit(1);
}

for (const alternatives of expectedPages) {
  if (!alternatives.some((page) => existsSync(join(buildDir, page)))) {
    failures.push(`missing expected app page: ${alternatives.join(" or ")}`);
  }
}

for (const path of forbiddenPaths) {
  if (existsSync(join(buildDir, path))) {
    failures.push(`forbidden path present in app build: ${path}`);
  }
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

const builtFiles = walk(buildDir);
const scanned = builtFiles.filter((file) => /\.(?:html|js|mjs)$/.test(file));
for (const file of scanned) {
  const text = readFileSync(file, "utf8");
  for (const marker of forbiddenMarkers) {
    if (text.includes(marker)) {
      failures.push(`forbidden marker ${JSON.stringify(marker)} in ${relative(buildDir, file)}`);
    }
  }
}

// Backdrop blur, pinned in the built stylesheet rather than the source.
// Vite 8 minifies CSS with Lightning CSS, which treats a prefixed and a
// standard backdrop-filter as one property: authored standard first, the
// build kept only -webkit-backdrop-filter, in every glass, edge, shell
// chrome and preference rule (verified on lightningcss 1.33.0; changing
// targets, dropping targets and excluding vendor prefixes all still drop
// the standard name, so no minifier setting rescues that order). Chromium
// supports the standard name and not the prefixed one, so the @supports
// opaque fallback never fires and glass sits translucent with no blur.
// The canonical order, prefixed first and standard last, builds both
// names; this check proves the artifact build:app and CI actually produce
// still carries them, because a source test cannot see the minifier.
//
// Every declaration block that mentions either name must carry both, with
// the same values, and the glass, edge and preference restatements must
// be present by name, so deleting a rule cannot pass vacuously. The
// @supports condition itself is a prelude, not a declaration block, so it
// can never satisfy any of this.

function maskCss(css) {
  // Blank comment and string contents, preserving length, so braces and
  // semicolons inside them cannot confuse the block scan below.
  const out = css.split("");
  const blank = (from, to) => {
    for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " ";
  };
  let i = 0;
  while (i < css.length) {
    if (css.startsWith("/*", i)) {
      const end = css.indexOf("*/", i + 2);
      const stop = end === -1 ? css.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (css[i] === '"' || css[i] === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== css[i]) j += css[j] === "\\" ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join("");
}

function declarationBlocks(css) {
  const masked = maskCss(css);
  const blocks = [];
  const stack = [];
  let segment = 0;
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] === "{") {
      stack.push({ prelude: css.slice(segment, i).trim(), start: i });
      segment = i + 1;
    } else if (masked[i] === "}") {
      const frame = stack.pop();
      if (frame && !masked.slice(frame.start + 1, i).includes("{")) {
        blocks.push({
          context: stack.map((entry) => entry.prelude),
          selector: frame.prelude,
          body: css.slice(frame.start + 1, i),
        });
      }
      segment = i + 1;
    } else if (masked[i] === ";" && stack.length === 0) {
      segment = i + 1;
    }
  }
  return blocks;
}

function declarations(body) {
  const masked = maskCss(body);
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] === "(" || masked[i] === "[") depth++;
    else if (masked[i] === ")" || masked[i] === "]") depth--;
    else if (masked[i] === ";" && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts.flatMap((part) => {
    const colon = part.indexOf(":");
    if (colon === -1) return [];
    return [{
      property: part.slice(0, colon).trim().toLowerCase(),
      value: part.slice(colon + 1).trim().replace(/\s+/g, " "),
    }];
  });
}

const cssFiles = builtFiles.filter((file) => file.endsWith(".css"));
if (cssFiles.length === 0) failures.push("no built CSS stylesheet in app build");
const backdropBlocks = [];
for (const file of cssFiles) {
  for (const block of declarationBlocks(readFileSync(file, "utf8"))) {
    const declared = declarations(block.body);
    const standard = declared
      .filter((entry) => entry.property === "backdrop-filter")
      .map((entry) => entry.value);
    const prefixed = declared
      .filter((entry) => entry.property === "-webkit-backdrop-filter")
      .map((entry) => entry.value);
    if (standard.length === 0 && prefixed.length === 0) continue;
    backdropBlocks.push({ ...block, standard, prefixed });
    if (standard.length !== prefixed.length ||
        standard.some((value, index) => value !== prefixed[index])) {
      const where = [...block.context, block.selector].join(" ");
      failures.push(
        `built backdrop-filter must carry the -webkit- and standard names ` +
          `with the same value: ${relative(buildDir, file)} ${where} ` +
          `(standard ${JSON.stringify(standard)}, prefixed ${JSON.stringify(prefixed)})`,
      );
    }
  }
}

const hasClass = (block, name) =>
  new RegExp("\\." + name + "(?![-\\w])").test(block.selector);
const inContext = (block, text) => block.context.some((entry) => entry.includes(text));
const requiredBackdrop = [
  ["glass blur", (b) => hasClass(b, "glass") &&
    b.standard.some((v) => v.includes("blur(var(--glass-blur))") && v.includes("saturate"))],
  ["edge blur", (b) => hasClass(b, "edge-blur") &&
    b.standard.includes("blur(var(--glass-blur))")],
  ["increased-contrast edge, device", (b) => inContext(b, "prefers-contrast") &&
    hasClass(b, "edge-blur") && b.standard.some((v) => v.includes("calc(var(--glass-blur)"))],
  ["increased-contrast edge, in-app", (b) => b.selector.includes("data-increase-contrast") &&
    hasClass(b, "edge-blur") && b.standard.some((v) => v.includes("calc(var(--glass-blur)"))],
  ["reduced-transparency glass, device", (b) => inContext(b, "prefers-reduced-transparency") &&
    hasClass(b, "glass") && b.standard.includes("none")],
  ["reduced-transparency edge, device", (b) => inContext(b, "prefers-reduced-transparency") &&
    hasClass(b, "edge-blur") && b.standard.includes("none")],
  ["reduced-transparency glass, in-app", (b) => b.selector.includes("data-reduce-transparency") &&
    hasClass(b, "glass") && b.standard.includes("none")],
  ["reduced-transparency edge, in-app", (b) => b.selector.includes("data-reduce-transparency") &&
    hasClass(b, "edge-blur") && b.standard.includes("none")],
  ["forced-colours glass", (b) => inContext(b, "forced-colors") &&
    hasClass(b, "glass") && b.standard.includes("none")],
];
for (const [name, matches] of requiredBackdrop) {
  if (!backdropBlocks.some(matches)) {
    failures.push(`built CSS is missing a standard backdrop-filter for ${name}`);
  }
}

if (failures.length > 0) {
  console.error(`assert-app-build: FAILED (${buildDir})`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `assert-app-build: ok — home/sign-in/forgot-password present, ` +
    `no forbidden routes or markers in ${scanned.length} JS/HTML files, ` +
    `${backdropBlocks.length} backdrop-filter rules carrying both names ` +
    `in ${cssFiles.length} CSS files (${buildDir})`,
);
