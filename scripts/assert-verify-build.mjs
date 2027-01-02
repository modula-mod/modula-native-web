#!/usr/bin/env node
// Prove a verify build is exactly the verification review console.
//
// verify.modula.digital shows applicant statements to whoever the server
// says may review them. The artifact therefore has to be small enough to
// name in full, and this script is the gate that says so rather than
// assuming it:
//
//   - the output is one page, the three real brand files, and hashed
//     assets — nothing else, so no consumer, app or other-site route, and
//     no future static asset, can ride along;
//   - the page carries the console's Content-Security-Policy (API origin
//     only), noindex and no-referrer;
//   - no built JS/HTML/CSS contains a storage API, a service worker, a
//     cookie, history manipulation, or a route/marker/endpoint that only
//     another surface produces;
//   - the review endpoints and the statement-only warning are present, so
//     an empty or wrong bundle cannot pass by containing nothing bad.
//
// The storage check is the reason this target has no router: SvelteKit's
// client keeps scroll positions in browser session storage, so a
// routes-verify tree could not pass it honestly.
//
// Markers are route/endpoint specific. The bare word "signing" is not one,
// and /v1/accounts/me must not trip an /accounts check — hence quoted route
// strings and full API paths.
//
// Usage: node scripts/assert-verify-build.mjs [build-dir]
//        (default: apps/verify/build, relative to the repo root)

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = resolve(process.argv[2] ?? join(repoRoot, "apps/verify/build"));

const failures = [];

const allowedTopLevel = new Set([
  "index.html",
  "assets",
  "modula-flower.png",
  "modula-wordmark.svg",
  "modula-wordmark-dark.svg",
]);

const forbiddenMarkers = [
  // Nothing persists in this browser, and nothing runs after the tab.
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "serviceWorker",
  "document.cookie",
  "caches.",
  "history.pushState",
  "history.replaceState",
  // The other site in this repo and the consumer shell.
  "data-signing-home",
  "VITE_SIGNING_SITE",
  "SigningOverview",
  "SigningWelcome",
  "SigningArt",
  "StudioShell",
  "routes-app",
  '"/signing"',
  '"/signing/',
  "'/signing'",
  "'/signing/",
  '"/accounts"',
  '"/guide"',
  '"/forgot-password"',
  '"/sign-in"',
  // Consumer endpoints: the console talks to sessions, its own account,
  // the TOTP step-up and the three review routes, and to nothing else.
  "/v1/me/moliboo",
  "/v1/registry/modules",
  "/v1/modules/installed",
  "/v1/accounts/forgot-password",
  "/v1/admin/qa/",
  // A source map would hand out the console's source with the artifact.
  "sourceMappingURL",
];

const requiredMarkers = [
  "/v1/admin/verification/applications",
  "/v1/auth/step-up/totp",
  "/v1/sessions",
  "/v1/accounts/me",
  "Statement review only",
  "No documents or evidence are collected",
  "https://api.modula.digital",
];

const requiredPageMarkers = ["noindex, nofollow", "no-referrer", 'lang="en-GB"'];

// The exact policy, not substrings of it: a substring check passes a
// connect-src that has quietly grown a second origin. This must match
// VERIFY_CONTENT_SECURITY_POLICY in apps/verify/vite.config.ts character
// for character, so widening the policy means changing this gate in the
// same diff, in the open.
const expectedContentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src https://api.modula.digital",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
  "manifest-src 'none'",
  "worker-src 'none'",
].join("; ");

if (!existsSync(buildDir) || !statSync(buildDir).isDirectory()) {
  console.error(`assert-verify-build: no build directory at ${buildDir}`);
  console.error("Run `npm run build:verify` first.");
  process.exit(1);
}

for (const entry of readdirSync(buildDir)) {
  if (!allowedTopLevel.has(entry)) {
    failures.push(`unexpected path in verify build: ${entry}`);
  }
}
for (const entry of allowedTopLevel) {
  if (!existsSync(join(buildDir, entry))) failures.push(`missing expected verify path: ${entry}`);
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

const files = walk(buildDir);
for (const file of files) {
  const name = relative(buildDir, file);
  if (name.startsWith("assets/") && !/\.(?:js|css)$/.test(name)) {
    failures.push(`unexpected asset in verify build: ${name}`);
  }
  if (/\.map$/.test(name)) failures.push(`source map in verify build: ${name}`);
}

const scanned = files.filter((file) => /\.(?:html|js|mjs|css)$/.test(file));
const texts = new Map(scanned.map((file) => [file, readFileSync(file, "utf8")]));
for (const [file, text] of texts) {
  for (const marker of forbiddenMarkers) {
    if (text.includes(marker)) {
      failures.push(`forbidden marker ${JSON.stringify(marker)} in ${relative(buildDir, file)}`);
    }
  }
  // The brand is always lowercase modula. Asset file names and the API
  // origin are already lowercase, so a capitalised brand is copy drift.
  if (/\bModula\b|\bMODULA\b/.test(text)) {
    failures.push(`capitalised brand in ${relative(buildDir, file)}`);
  }
}

const everything = [...texts.values()].join("\n");
for (const marker of requiredMarkers) {
  if (!everything.includes(marker)) failures.push(`missing required marker: ${marker}`);
}

// Vite escapes the quotes inside the CSP attribute (&#39;); a browser
// decodes them before applying the policy, so the assertion does too.
const page = (existsSync(join(buildDir, "index.html")) ? readFileSync(join(buildDir, "index.html"), "utf8") : "").replaceAll(
  "&#39;",
  "'",
);
for (const marker of requiredPageMarkers) {
  if (!page.includes(marker)) failures.push(`index.html is missing: ${marker}`);
}

// Exactly one CSP meta tag, carrying exactly the expected policy. A
// second tag, a reordered or widened directive, or an extra connect-src
// origin all fail here.
const cspTags = [...page.matchAll(/<meta\b[^>]*http-equiv\s*=\s*"Content-Security-Policy"[^>]*>/gi)];
if (cspTags.length !== 1) {
  failures.push(`index.html carries ${cspTags.length} Content-Security-Policy meta tags, expected exactly 1`);
} else {
  const content = cspTags[0][0].match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1];
  if (content !== expectedContentSecurityPolicy) {
    failures.push(
      `index.html Content-Security-Policy is not the exact expected policy: ${JSON.stringify(content ?? null)}`,
    );
  }
}

if (failures.length > 0) {
  console.error(`assert-verify-build: FAILED (${buildDir})`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `assert-verify-build: ok — one page, three brand files and hashed assets only, ` +
    `no storage/service-worker/history APIs and no other surface in ${scanned.length} JS/HTML/CSS files (${buildDir})`,
);
