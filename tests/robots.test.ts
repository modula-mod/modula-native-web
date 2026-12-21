import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// robots.txt for the default site: it asks crawlers not to index the
// sign-in and operator surfaces. It is a crawler instruction, not access
// control — these tests only prove the file names real routes and does
// not disallow public content.
//
// /guide is disallowed on purpose: apps/web/src/routes/guide/+page.svelte
// re-exports the signing guide page (../signing/guide/+page.svelte), so
// /guide is the signing guide under a second path, not public content.
const robotsPath = "apps/web/static/robots.txt";
const routesDir = "apps/web/src/routes";

function disallowedPaths() {
  const text = readFileSync(robotsPath, "utf8");
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("Disallow:"))
    .map((line) => line.slice("Disallow:".length).trim())
    .filter((path) => path.length > 0);
}

test("robots.txt addresses every crawler", () => {
  assert.match(readFileSync(robotsPath, "utf8"), /^User-agent: \*$/m);
});

test("every disallowed path is a real route directory", () => {
  const paths = disallowedPaths();
  assert.ok(paths.length > 0, "robots.txt disallows nothing");
  for (const path of paths) {
    const segment = path.replace(/^\//, "").replace(/\/$/, "");
    assert.ok(!segment.includes("/"), "only top-level routes are disallowed: " + path);
    const dir = join(routesDir, segment);
    assert.ok(existsSync(dir) && statSync(dir).isDirectory(), "no route directory for " + path);
    assert.ok(
      existsSync(join(dir, "+page.svelte")),
      "route directory has no page for " + path,
    );
  }
});

test("the expected sign-in and operator surfaces are disallowed", () => {
  const paths = disallowedPaths();
  for (const expected of ["/sign-in", "/forgot-password", "/accounts", "/signing/", "/guide"]) {
    assert.ok(paths.includes(expected), "robots.txt does not disallow " + expected);
  }
});

test("no public content route is disallowed", () => {
  const paths = disallowedPaths();
  // The home page is the public content route; it must stay indexable.
  assert.ok(!paths.includes("/"), "robots.txt disallows the home page");
  // Every top-level route directory in the default site is a sign-in or
  // operator surface (guide re-exports the signing guide), so the
  // disallowed set must match that set exactly — no more, no less. If a
  // public content route is added, this test forces a deliberate choice.
  const routeDirs = readdirSync(routesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const disallowedDirs = paths
    .map((path) => path.replace(/^\//, "").replace(/\/$/, ""))
    .sort();
  assert.deepEqual(disallowedDirs, routeDirs);
});

test("the guide route really is the signing guide", () => {
  const guide = readFileSync(join(routesDir, "guide/+page.svelte"), "utf8");
  assert.match(guide, /signing\/guide\/\+page\.svelte/);
});
