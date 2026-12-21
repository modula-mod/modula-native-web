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
//     verify, reset-password — the reset mail link landing — and the public
//     draft legal page);
//   - registration does not: modula on the web is sign-in-only for accounts
//     that already exist (2026-12-16 safety cut), so the register route,
//     its quoted route strings and its API path are forbidden here, as are
//     the separate verify console's markers;
//   - no other-site page or directory exists in the output;
//   - no built JS/HTML contains a route/marker string that only that site
//     produces (a leaked chunk or a route-manifest entry fails here even
//     when no page file was prerendered).
//
// This proves artifact contents only, never HTTP status: whether the host
// answers a real 404 for a forbidden path is a deploy-time request check.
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
  ["verify.html", "verify/index.html"],
  ["reset-password.html", "reset-password/index.html"],
  ["legal.html", "legal/index.html"],
];

const forbiddenPaths = [
  "signing.html",
  "signing",
  "accounts.html",
  "accounts",
  "guide.html",
  "guide",
  // Sign-in-only: no registration page in the shipped app.
  "register.html",
  "register",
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
  // Registration, cut 2026-12-16: a stray door, manifest entry or API call
  // fails the build. Quoted route strings, as the manifest and hrefs emit
  // them, plus the registration API path itself.
  '"/register"',
  '"/register/',
  "'/register'",
  "'/register/",
  "/v1/accounts/register",
  // The door's own words and the register-only wire fields too: plain
  // account-creation copy or a rebuilt form in any chunk, not just the
  // auth surfaces the unit test reads, fails the build.
  "Create account",
  "acceptedTerms",
  "inviteCode",
  // The separate verify console is a different app on a different host; the
  // app's own /verify is email-code entry and shares only the word.
  "verification:review",
  "apps/verify",
  "verify.modula.digital",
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
  `assert-app-build: ok — home/sign-in/forgot-password/verify/reset-password/legal present, ` +
    `no forbidden routes or markers in ${scanned.length} JS/HTML files (${buildDir})`,
);
