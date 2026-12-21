// Source-level wiring guard for the two error boundaries the merge train
// added: apps/web/src/routes/+error.svelte (the default site) and
// apps/web/src/routes-app/+error.svelte (the app-only build). Their copy
// helpers are unit-tested (tests/studio-error-page.test.ts for
// lib/error-page, tests/app-error-page.test.ts for lib/app/error-page),
// but no test referenced the components themselves, so nothing pinned the
// wiring those helpers' honesty depends on: each boundary derives its
// copy from page.status, renders copy.title and copy.message, and offers
// the way back as a plain <a href={copy.homePath}> — plain, not scripted,
// because scripted navigation may be exactly what the failure took down.
// This guard also pins the segregation between the two helpers: the
// default site's boundary deliberately does NOT reuse lib/app/error-page,
// because lib/app/* belongs to the app-only build and
// scripts/assert-app-build.mjs proves that code stays out of the default
// site's artifact. This is a wiring guard only: it changes no UI, no copy
// and no behaviour, and it does not prove the built artifacts stay
// segregated (that remains assert-app-build.mjs on a real build).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const siteSource = readFileSync(
  new URL("../apps/web/src/routes/+error.svelte", import.meta.url),
  "utf8",
);
const appSource = readFileSync(
  new URL("../apps/web/src/routes-app/+error.svelte", import.meta.url),
  "utf8",
);

test("default site boundary imports errorPageCopy from its own helper only", () => {
  assert.match(
    siteSource,
    /import \{ errorPageCopy \} from "\.\.\/lib\/error-page";/,
  );
  // The segregation: no lib/app import of any kind in the default site's
  // boundary — not the app helper, not the app Brand component, nothing.
  assert.doesNotMatch(siteSource, /lib\/app\//);
  assert.doesNotMatch(siteSource, /lib\/app\/error-page/);
});

test("app boundary imports errorPageCopy from the app helper only", () => {
  assert.match(
    appSource,
    /import \{ errorPageCopy \} from "\.\.\/lib\/app\/error-page";/,
  );
  // It must not reach for the default site's helper instead.
  assert.doesNotMatch(appSource, /from "\.\.\/lib\/error-page"/);
});

test("both boundaries derive their copy from page.status", () => {
  for (const source of [siteSource, appSource]) {
    assert.match(source, /import \{ page \} from "\$app\/state";/);
    assert.match(source, /errorPageCopy\(page\.status\)/);
    assert.match(source, /\$derived\(errorPageCopy\(page\.status\)\)/);
  }
});

test("both boundaries render copy.title in the head and an h1, and copy.message", () => {
  for (const source of [siteSource, appSource]) {
    assert.match(
      source,
      /<svelte:head><title>\{copy\.title\} — modula<\/title><\/svelte:head>/,
    );
    assert.match(source, /<h1>\{copy\.title\}<\/h1>/);
    assert.match(source, /\{copy\.message\}/);
  }
});

test("both boundaries offer the way back as a plain link rendering copy.homeLabel", () => {
  for (const source of [siteSource, appSource]) {
    // The home action: an anchor bound to copy.homePath whose text is
    // copy.homeLabel.
    assert.match(
      source,
      /<a [^>]*href=\{copy\.homePath\}[^>]*>\{copy\.homeLabel\}<\/a>/,
    );
    // No scripted navigation standing in for the plain link, and no
    // button pretending to be it.
    assert.doesNotMatch(source, /\bgoto\b/);
    assert.doesNotMatch(source, /window\.location/);
    assert.doesNotMatch(source, /<button/);
  }
});

test("app boundary renders the real Brand component; the default site's does not", () => {
  assert.match(appSource, /import Brand from "\.\.\/lib\/app\/Brand\.svelte";/);
  assert.match(appSource, /<Brand flower=\{40\} \/>/);
  assert.doesNotMatch(siteSource, /<Brand/);
});
