// R3 identity surface: native-mapped rules pinned as behaviour where they
// are pure, and as source contracts where they are geometry. Native #823 is
// PR-only and not phone-approved; these pin Andrei's named asks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeIdentity } from "../apps/web/src/lib/app/api";
import {
  focusText, identityHue, identityMetrics, identityShelves, isPerson,
  safeCoverColour,
} from "../apps/web/src/lib/app/domains/identity/identity-surface";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const page = read("../apps/web/src/lib/app/domains/identity/IdentityPage.svelte");
const shell = read("../apps/web/src/lib/app/Shell.svelte");
const extra = read("../apps/web/src/lib/app/domains/identity/IdentityExtra.svelte");

const mira = normalizeIdentity({
  id: "u0", handle: "mira", displayName: "Mira Lane", kind: "person",
  postCount: 42, followerCount: 1200, followingCount: 80, moduleCount: 3,
  focusStatus: { id: "online", label: "Online Focus", message: "building" },
  affiliations: [
    { pageDisplayName: "Lantern Works", title: "Designer" },
    { pageDisplayName: "Hidden Co", publiclyDisplayed: false },
    { pageDisplayName: "Unverified Co", isVerified: false },
  ],
});

test("one quiet row in policy order, Saved once and owner-only", () => {
  const own = identityShelves(true, "all");
  assert.deepEqual(own.map((s) => s.label),
    ["Posts", "Replies", "Followers", "Following", "Saved", "Likes"]);
  assert.equal(own.filter((s) => s.label === "Saved").length, 1);
  assert.ok(!identityShelves(false, "all").some((s) => s.id === "saved"));
  // The tab renames itself to the standing view, never a second tab.
  assert.equal(identityShelves(true, "photos")[0].label, "Photos");
  assert.equal(identityShelves(true, "nonsense")[0].label, "Posts");
});

test("metric grid: real counts, doors where a shelf exists", () => {
  assert.deepEqual(identityMetrics(mira).map((m) => [m.label, m.value, m.tab]), [
    ["Posts", 42, "posts"], ["Followers", 1200, "followers"],
    ["Following", 80, "following"], ["Modules", 3, null],
  ]);
  const none = normalizeIdentity({ handle: "a", moduleCount: 0 });
  assert.ok(!identityMetrics(none).some((m) => m.id === "modules"));
});

test("cover colour is checked, hue is the identity's own, Focus has text", () => {
  assert.equal(safeCoverColour("#369CAA"), "#369CAA");
  assert.equal(safeCoverColour("red; background:url(x)"), null);
  assert.equal(safeCoverColour(undefined), null);
  assert.notEqual(identityHue(mira),
    identityHue(normalizeIdentity({ handle: "jules-park" })));
  assert.equal(focusText(mira), "Online Focus — building");
  assert.equal(focusText(normalizeIdentity({ handle: "a" })), null);
  assert.equal(isPerson(mira), true);
  assert.equal(isPerson(normalizeIdentity({ handle: "c", kind: "company" })), false);
});

test("affiliations stay gated: hidden and unverified rows never render", () => {
  assert.deepEqual(mira.affiliations, ["Lantern Works · Designer"]);
  assert.match(page, /Affiliated with/);
  assert.match(page, /\{#if identity\.affiliations\.length\}/);
});

test("native geometry: cover, pocket, tabs, capsules, sheet, blur edge", () => {
  assert.match(page, /block-size: 256px/);
  assert.match(page, /\.cover\.masthead \{ block-size: 104px; \}/);
  assert.match(page, /block-size: 300px/);
  assert.match(page, /wide \? 112 : 104/);
  assert.match(page, /gap: 18px/); // tab spacing, natural word widths
  assert.match(page, /block-size: 3\.5px/); // full-word underline
  assert.match(page, /min-block-size: 44px/);
  assert.match(page, /<dialog/);
  assert.match(page, /overflow-y: auto/); // rows scroll inside the sheet
  assert.match(page, /inset: 0 0 -56px/); // 56px progressive fade
  assert.match(page, /backdrop-filter: blur\(14px\)/);
  assert.match(page, /prefers-reduced-transparency/);
  assert.match(page, /Acting as/);
  assert.match(page, /aria-haspopup="dialog"/);
  // Real buttons in the row, no selects, no second control row.
  assert.ok(!page.includes("<select"));
  assert.ok(!shell.includes("identity-view-row"));
  assert.ok(!shell.includes("identity-cover"));
  assert.match(shell, /domains\/identity\/IdentityPage\.svelte/);
});

test("no fakes, lowercase modula, identity not profile on screen", () => {
  for (const src of [page, extra]) {
    assert.ok(!/\bProfile Tabs\b/.test(src));
    assert.ok(!/>Profile</.test(src));
  }
  assert.match(page, /Asked of the server, never re-sorted here/);
  assert.match(page, /will not pretend otherwise/);
  assert.match(page, /resolveMedia\(uri/); // real cover, authed loader
  assert.ok(!extra.includes("border: 1px solid var(--separator);\n    border-radius: var(--radius-m)"));
});
