// Drift guard for the root typecheck programme in tsconfig.json.
//
// The root tsconfig.json is the programme the repo's typecheck script
// actually runs (root package.json: "typecheck": "tsc --noEmit -p
// tsconfig.json"). Its include list is hand-maintained: apps/*/src,
// packages/*/src and tests. The silent failure mode is that list
// shrinking: an edit that dropped tests or packages/*/src from it
// would not fail anything — typecheck would simply check less and
// still pass, and the repo would believe its test and package sources
// are type-gated when they no longer are. This test fails then.
//
// The exclude entry and strict are pinned here too. Dropping the
// exclude would fail loudly on the Svelte 5 runes files plain tsc
// cannot parse (svelte-check via check:web is their gate), so the
// guard's real value is the include and strict side; the exclude is
// pinned for completeness, not oversold.
//
// There is no current drift: the values asserted below were verified
// at main when this test was written. This is a future-drift guard,
// not the fix for a live typecheck hole.
//
// This complements the app-only tsconfig guard (apps/web/
// tsconfig.app.json, a different file with a different contract and
// programme): this one guards the root programme, that one guards
// the app-only programme. They are not duplicates.
//
// Read-the-source only: nothing here runs tsc, proves what the
// built artifact contains, or claims coverage it does not run.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

function parseRootTsconfig(): {
  include?: unknown;
  exclude?: unknown;
  compilerOptions?: { strict?: unknown };
} {
  const raw = readFileSync(join(ROOT, "tsconfig.json"), "utf8");
  // The config carries // comments; strip them before JSON.parse. No
  // string in this file contains "//", so a line-wise strip is safe.
  const json = raw
    .split("\n")
    .map((line) => {
      const at = line.indexOf("//");
      return at === -1 ? line : line.slice(0, at);
    })
    .join("\n");
  return JSON.parse(json) as {
    include?: unknown;
    exclude?: unknown;
    compilerOptions?: { strict?: unknown };
  };
}

const config = parseRootTsconfig();

test("root tsconfig include is exactly the three hand-maintained entries", () => {
  assert.deepEqual(config.include, ["apps/*/src", "packages/*/src", "tests"]);
});

test("root tsconfig exclude is exactly the svelte runes entry", () => {
  assert.deepEqual(config.exclude, ["apps/web/src/**/*.svelte.ts"]);
});

test("root tsconfig strict is true", () => {
  assert.equal(config.compilerOptions?.strict, true);
});
