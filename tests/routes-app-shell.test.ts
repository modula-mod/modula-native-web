// Source-level guard for the app build's static door:
// apps/web/src/routes-app/+layout.js and the door page it governs,
// apps/web/src/routes-app/+page.svelte. This pins the static-shell
// contract of those two files only: it does not prove the built
// artifact is app-only (that remains scripts/assert-app-build.mjs on a
// real build, npm run build:app) and it does not touch session
// persistence, which remains memory-only by design. The default site's
// routes/+layout.js is a different file with its own guard; this one
// covers the app build's layout, which no other test references.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const layoutSource = readFileSync(
  new URL("../apps/web/src/routes-app/+layout.js", import.meta.url),
  "utf8",
);
const pageSource = readFileSync(
  new URL("../apps/web/src/routes-app/+page.svelte", import.meta.url),
  "utf8",
);

test("routes-app layout exports prerender = true, and only that", () => {
  assert.match(layoutSource, /export const prerender = true;/);
  assert.doesNotMatch(layoutSource, /prerender\s*=\s*false/);
  const prerenderExports = layoutSource.match(/export const prerender/g) ?? [];
  assert.equal(prerenderExports.length, 1);
});

test("routes-app layout states the static-shell, memory-only session contract", () => {
  assert.match(layoutSource, /static shell/);
  assert.match(layoutSource, /memory-only session/);
});

test("door page branches on restoring, signed-in and signed-out states", () => {
  // Restoring: the first branch, while the memory-only session is read.
  assert.match(
    pageSource,
    /\{#if session\.status === "restoring"\}/,
  );
  // Signed in: the else-if branch, and it also requires an account.
  assert.match(
    pageSource,
    /\{:else if session\.status === "signed-in" && session\.account\}/,
  );
  // Signed out: the plain else fallback — no third named status check.
  assert.match(pageSource, /\{:else\}/);
  assert.match(pageSource, /\{\/if\}/);
  const statusChecks = pageSource.match(/session\.status ===/g) ?? [];
  assert.equal(statusChecks.length, 2);
});

test("each door branch renders its own surface", () => {
  const restoringAt = pageSource.indexOf('session.status === "restoring"');
  const signedInAt = pageSource.indexOf('session.status === "signed-in"');
  const elseAt = pageSource.indexOf("{:else}", signedInAt);
  const shellAt = pageSource.indexOf("<Shell />");
  const entryAt = pageSource.indexOf("<Entry />");
  assert.ok(restoringAt >= 0 && signedInAt > restoringAt);
  // The signed-in branch renders the shell, between its check and the else.
  assert.ok(shellAt > signedInAt && shellAt < elseAt);
  // The signed-out fallback renders the entry door, after the else.
  assert.ok(entryAt > elseAt);
  // The restoring branch shows the brand while it waits.
  const brandAt = pageSource.indexOf("<Brand");
  assert.ok(brandAt > restoringAt && brandAt < signedInAt);
});
