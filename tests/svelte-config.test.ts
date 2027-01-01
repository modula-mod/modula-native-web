import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Source-level guard for the app-only build switch in
// apps/web/svelte.config.js. This pins the config's stated contract only:
// it does not prove the built app artifact excludes the other site's
// routes — that remains scripts/assert-app-build.mjs's job on a real
// build (npm run build:app / verify:app-build). The two guards are
// complementary: this one names a config edit directly, at source level,
// instead of leaving it to surface downstream as a build-assertion
// failure (or, for the default build, to go unnamed).
const configSource = readFileSync(
  new URL("../apps/web/svelte.config.js", import.meta.url),
  "utf8",
);

test("app-only switch is gated on MODULA_APP_ONLY being exactly \"1\"", () => {
  assert.match(
    configSource,
    /const appOnly = process\.env\.MODULA_APP_ONLY === "1";/,
  );
  // The flag is read once, from this one environment switch, and nowhere else.
  const envReads = configSource.match(/process\.env\.[A-Z_]+/g) ?? [];
  assert.deepEqual(envReads, ["process.env.MODULA_APP_ONLY"]);
});

test("the routes swap to src/routes-app is the only conditional in the config", () => {
  // When appOnly is set, kit.files.routes points at the app-only routes
  // tree; without the flag the spread contributes nothing and the default
  // src/routes tree is used.
  assert.match(
    configSource,
    /\.\.\.\(appOnly \? \{ files: \{ routes: "src\/routes-app" \} \} : \{\}\)/,
  );
  // No other ternary, if, or logical branch may quietly join the config:
  // the app-only swap is the single conditional that defines both builds.
  const ternaries = configSource.match(/\?/g) ?? [];
  assert.equal(ternaries.length, 1);
  assert.doesNotMatch(configSource, /\bif\s*\(/);
  assert.doesNotMatch(configSource, /&&|\|\|/);
  assert.equal(configSource.match(/appOnly/g)?.length, 2);
});

test("the static adapter values are pinned for both builds", () => {
  assert.match(configSource, /adapter\(\{/);
  assert.match(configSource, /fallback: "200\.html"/);
  assert.match(configSource, /strict: true/);
  assert.match(configSource, /precompress: false/);
  // The adapter is configured once, outside the app-only conditional, so
  // these values cannot drift between the default and app-only builds.
  assert.equal(configSource.match(/adapter\(/g)?.length, 1);
  assert.equal(configSource.match(/fallback:/g)?.length, 1);
  assert.equal(configSource.match(/strict:/g)?.length, 1);
  assert.equal(configSource.match(/precompress:/g)?.length, 1);
});
