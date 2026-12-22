// Source-level accessibility guard for the app shell chrome only:
// apps/web/src/lib/app/Shell.svelte (rail nav, tab bar, header search
// triggers, context search entry, identity capsule) and the root
// apps/web/src/routes/+layout.svelte header nav. It pins the aria
// contract of those shell files; it does not prove screen-reader
// behaviour in a real browser, and it does not cover page content
// inside the shell, the Studio/signing shell, or CSS focus styling
// (a global :focus-visible rule already lives in shell.css).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const shell = readFileSync(
  new URL("../apps/web/src/lib/app/Shell.svelte", import.meta.url),
  "utf8",
);
const layout = readFileSync(
  new URL("../apps/web/src/routes/+layout.svelte", import.meta.url),
  "utf8",
);

test("rail and tab-bar nav buttons mark the current view with aria-current", () => {
  assert.match(
    shell,
    /aria-current=\{id !== "modules" && view === id && !panel \? "page" : undefined\}/,
  );
});

test("rail Explore and Your things links mark the current view", () => {
  const hits = shell.match(/class="rail-link"[^>]*aria-current=\{view===id && !panel \? "page" : undefined\}/g) ?? [];
  assert.equal(hits.length, 2);
});

test("identity capsule and tab-bar identity button mark the current view", () => {
  const hits = shell.match(/aria-current=\{view === "identity" && viewingHandle === myHandle && !panel \? "page" : undefined\}/g) ?? [];
  assert.equal(hits.length, 2);
});

test("modules nav trigger exposes its dialog panel state", () => {
  assert.match(shell, /aria-haspopup=\{id === "modules" \? "dialog" : undefined\}/);
  assert.match(shell, /aria-expanded=\{id === "modules" \? panel === "modules" : undefined\}/);
});

test("every search trigger exposes its dialog panel state", () => {
  const hits = shell.match(/aria-haspopup="dialog" aria-expanded=\{panel === "search"\}/g) ?? [];
  // Rail nav item, mobile header icon button, and context-rail entry.
  assert.equal(hits.length, 3);
  // The icon-only triggers keep their explicit label.
  const labelled = shell.match(/aria-label="Search" aria-haspopup="dialog"/g) ?? [];
  assert.equal(labelled.length, 2);
});

test("root layout header nav marks the current page", () => {
  assert.match(layout, /import \{ page \} from "\$app\/state";/);
  assert.match(layout, /<a href="\/" aria-current=\{page\.url\.pathname === "\/" \? "page" : undefined\}>Home<\/a>/);
  assert.match(layout, /<a href="\/signing" aria-current=\{page\.url\.pathname === "\/signing" \? "page" : undefined\}>Signing<\/a>/);
  assert.match(layout, /<a href="\/sign-in" aria-current=\{page\.url\.pathname === "\/sign-in" \? "page" : undefined\}>Sign in<\/a>/);
});
