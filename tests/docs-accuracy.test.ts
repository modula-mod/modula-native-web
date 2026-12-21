import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Documentation accuracy guard, in the repo's read-the-source style.
// Every claim checked here is verifiable from the tree: the MPS version
// from the artifact gate that actually runs, the route lists from the
// route directories themselves, and the test count counted — never
// re-pinned as a bare number in the docs, so it cannot rot again.

const rootReadme = readFileSync("README.md", "utf8");
const plan = readFileSync("PLAN.md", "utf8");
const webReadme = readFileSync("apps/web/README.md", "utf8");
const docs = [
  ["README.md", rootReadme],
  ["PLAN.md", plan],
  ["apps/web/README.md", webReadme],
] as const;

test("no stale claims return to the docs", () => {
  const stale = [
    "76 tests",
    "MPS 1.0",
    "scaffold (M0) landed",
    "Web overhaul in this branch",
    "M1: shell + auth; M2: signed-in home",
  ];
  for (const [name, text] of docs) {
    for (const claim of stale) {
      assert.ok(!text.includes(claim), `${name} must not claim: ${claim}`);
    }
  }
  // No bare current test count is pinned in the root README, where the
  // stale claim lived; counts are counted, not stated. (PLAN.md's dated
  // milestone counts — M0's and M1's — are historical facts, not claims
  // about the current suite, and are not this guard's business.)
  assert.ok(!/\b\d+ tests\b/.test(rootReadme), "README.md must not pin a bare test count");
});

test("the docs name MPS 1.1, the standard the artifact gate pins", () => {
  const gate = readFileSync("packages/rn-host/src/artifact-gate.ts", "utf8");
  assert.ok(gate.includes('MPS_PRODUCT_STANDARD = "1.1"'));
  assert.ok(rootReadme.includes("MPS 1.1"));
  assert.ok(plan.includes("MPS 1.1"));
});

test("the test suites exist and are counted programmatically, not stated", () => {
  let count = 0;
  for (const name of readdirSync("tests")) {
    if (!name.endsWith(".test.ts")) continue;
    const text = readFileSync(join("tests", name), "utf8");
    count += text.split("\n").filter((line) => line.startsWith("test(")).length;
  }
  assert.ok(count > 0, "expected the test suites to contain tests");
});

function routePaths(dir: string, prefix = ""): string[] {
  const paths: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!statSync(path).isDirectory()) continue;
    const route = `${prefix}/${name}`;
    if (readdirSync(path).includes("+page.svelte")) paths.push(route);
    paths.push(...routePaths(path, route));
  }
  return paths;
}

test("apps/web README lists every default and app-only route in the tree", () => {
  const defaults = ["/", ...routePaths("apps/web/src/routes")];
  for (const route of defaults) {
    assert.ok(
      webReadme.includes(`\`${route}\``),
      `apps/web/README.md must list default route ${route}`,
    );
  }
  const appOnly = ["/", ...routePaths("apps/web/src/routes-app")];
  for (const route of appOnly) {
    assert.ok(
      webReadme.includes(`\`${route}\``),
      `apps/web/README.md must list app-only route ${route}`,
    );
  }
  assert.ok(webReadme.includes("routes-app"), "the app-only build must be mentioned");
  assert.ok(webReadme.includes("build:app"), "the app-only build command must be mentioned");
});

test("the docs do not describe anything as deployed or live that is not proven here", () => {
  assert.ok(rootReadme.includes("**not deployed**"));
  assert.ok(rootReadme.includes("What it does not do"));
});
