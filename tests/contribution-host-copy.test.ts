// Source-level guard for ContributionHost's failure state.
//
// ContributionHost (apps/web/src/lib/ContributionHost.svelte) renders no
// close control, no retry control, and exposes no close/retry prop, and
// its own header records that no route renders it yet — so there is no
// caller chrome that could supply such a control either. Its failure
// wording must therefore never instruct the user to close or retry:
// the only honest hint is a factual one about what this surface offers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../apps/web/src/lib/ContributionHost.svelte", import.meta.url),
  "utf8",
);

test("failure state keeps the plain could-not-start line", () => {
  assert.match(source, /couldn’t start\./);
  assert.match(
    source,
    /It did not load, and this surface offers no way to close or retry it\./,
  );
});

test("failure state does not instruct an action the surface cannot honour", () => {
  assert.doesNotMatch(source, /Close this/);
  assert.doesNotMatch(source, /try again/i);
});

test("no close or retry control exists that the old wording could have meant", () => {
  assert.doesNotMatch(source, /<button/);
  assert.doesNotMatch(source, /onClose|onRetry|onclose|onretry/);
});

test("header honesty is intact: no route renders this component yet", () => {
  assert.match(source, /no route renders this yet/);
  assert.match(source, /not wired to a/);
  assert.match(source, /real registry, installation, revocation/);
});
