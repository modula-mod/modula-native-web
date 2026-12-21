#!/usr/bin/env node
// Prove an app-only build is exactly the Modula app (2026-12-15 overhaul).
//
// The default src/routes tree also holds a separate site (its routes are
// /signing, /accounts and /guide); the artifact served from
// app.modula.digital must never contain it. MODULA_APP_ONLY=1 builds
// src/routes-app instead, and this script is the gate that says the result
// is true rather than assumed:
//
//   - the expected app entry pages exist (home, sign-in, forgot-password,
//     register, verify, reset-password — the reset mail link landing);
//   - no other-site page or directory exists in the output;
//   - no built JS/HTML contains a route/marker string that only that site
//     produces (a leaked chunk or a route-manifest entry fails here even
//     when no page file was prerendered).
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
  ["register.html", "register/index.html"],
  ["verify.html", "verify/index.html"],
  ["reset-password.html", "reset-password/index.html"],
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
  "Check a React Native package",
  "The React Native inventory differs from the packed files.",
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

const scanned = walk(buildDir).filter((file) => /\.(?:html|js|mjs)$/.test(file));
for (const file of scanned) {
  const text = readFileSync(file, "utf8");
  for (const marker of forbiddenMarkers) {
    if (text.includes(marker)) {
      failures.push(`forbidden marker ${JSON.stringify(marker)} in ${relative(buildDir, file)}`);
    }
  }
}

if (failures.length > 0) {
  console.error(`assert-app-build: FAILED (${buildDir})`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `assert-app-build: ok — home/sign-in/forgot-password/register/verify/reset-password present, ` +
    `no forbidden routes or markers in ${scanned.length} JS/HTML files (${buildDir})`,
);
