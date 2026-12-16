// Web design restart R2 chrome: the pure policies (tabs-away hysteresis,
// 320px joint width, sidebar routes) and source guards for the faults
// Andrei saw — no sidebar button, a wrapping double header, an opaque
// slab bar, teal Open links and chips. Native hide numbers are pinned in
// v4-shell.test.ts beside the policy's other callers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  headerCapsuleLayout, nextTabsAway, restoreFocus, sidebarSections,
} from "../apps/web/src/lib/app/chrome";
import { DESTINATIONS } from "../apps/web/src/lib/app/registry";
import { normalizeIdentity } from "../apps/web/src/lib/app/api";

const read = (name: string) =>
  readFileSync(new URL(`../apps/web/src/lib/app/${name}`, import.meta.url), "utf8");

test("tabs away: exact 8px hysteresis, never both, no flicker", () => {
  assert.equal(nextTabsAway(false, 52, 44), false);
  assert.equal(nextTabsAway(false, 53, 44), true);
  assert.equal(nextTabsAway(true, 45, 44), true); // inside the band, stays
  assert.equal(nextTabsAway(true, 44, 44), false);
  assert.equal(nextTabsAway(false, 0, 44), false);
});

test("320px: capsule replaces the wordmark only while away, never wraps", () => {
  assert.equal(headerCapsuleLayout(320, false), "hidden");
  assert.equal(headerCapsuleLayout(320, true), "replaces-wordmark");
  assert.equal(headerCapsuleLayout(390, true), "replaces-wordmark"); // screenshot: "F…" is no control
  assert.equal(headerCapsuleLayout(500, true), "beside-wordmark");
  assert.equal(headerCapsuleLayout(1440, true), "beside-wordmark");
  const css = read("shell.css");
  assert.match(css, /\.centre-head-row \{[^}]*flex-wrap: nowrap/);
  assert.doesNotMatch(read("CentreHead.svelte"), /flex-wrap:\s*wrap/);
});

test("sidebar: web-real registry routes only, searchable, no fakes", () => {
  const ids = new Set(DESTINATIONS.map((d) => d.id));
  const all = sidebarSections().flatMap((s) => s.items);
  assert.ok(all.length >= 15);
  assert.ok(all.every((d) => ids.has(d.id)));
  assert.equal(new Set(all.map((d) => d.id)).size, all.length);
  for (const real of ["home", "chats", "activity", "saved", "drafts", "channels", "moliboo"]) {
    assert.ok(all.some((d) => d.id === real), real);
  }
  // Detail views that need an object are never sidebar rows.
  assert.ok(!all.some((d) => d.id === "post" || d.id === "hashtag"));
  assert.deepEqual(sidebarSections("drafts").flatMap((s) => s.items.map((d) => d.id)), ["drafts"]);
  assert.deepEqual(sidebarSections("no-such-thing"), []);
});

test("sidebar dialog: frost, trap, Esc, focus return, no edge swipe", () => {
  const [sidebar, shell, head, css] = [
    read("Sidebar.svelte"), read("Shell.svelte"), read("CentreHead.svelte"), read("shell.css"),
  ];
  assert.match(head, /aria-label="Open sidebar" aria-haspopup="dialog" aria-expanded=\{sidebarOpen\}/);
  assert.match(sidebar, /role="dialog" aria-modal="true" aria-label="Sidebar"/);
  assert.match(sidebar, /event\.key === "Escape"/);
  assert.match(sidebar, /event\.key !== "Tab"/);
  assert.match(sidebar, /closeButton\?\.focus\(\)/);
  assert.match(sidebar, /document\.body\.style\.overflow = "hidden"/);
  assert.match(shell, /inert=\{sidebarOpen\}/);
  assert.match(shell, /if \(restore\) void restoreFocus\(tick, target\)/);
  assert.match(sidebar, /onClose\(false\);/); // row choice: navigation owns focus
  assert.match(css, /@supports not \(\(backdrop-filter/);
  assert.match(css, /\.sidebar-frost, \.panel-head \{ background: var\(--canvas\); \}/);
  // Standard last: standard-first lost the unprefixed declaration in the
  // minifier and Chrome computed backdrop-filter: none (measured).
  assert.doesNotMatch(css, /(?<!-)backdrop-filter: [^;]+;\s*-webkit-backdrop-filter/);
  assert.match(css, /\.sidebar-frost \{[^}]*position: fixed; inset: 0/);
  // The browser owns the edges: no touch strip pretending to be native.
  assert.doesNotMatch(sidebar + head, /touchstart|pointerdown.*clientX|edge-swipe/);
  assert.doesNotMatch(sidebar, /\bModula\b|\{@html\}/);
});

test("header and posts: no slab doors, no Open, chips, share or fake badges", () => {
  const [head, post, tabs, shell, css] = [
    read("CentreHead.svelte"), read("PostRow.svelte"), read("TabBar.svelte"),
    read("Shell.svelte"), read("shell.css"),
  ];
  assert.match(head, /<h1 class="visually-hidden">Home<\/h1>/);
  assert.match(head, /Brand flower=\{0\}/);
  assert.match(head, /not a liquid melt/);
  assert.match(head, /activityLoaded && unread > 0/); // no badge before load
  assert.doesNotMatch(head, /messages.*badge|⌘K/);
  assert.doesNotMatch(post, />Open<\/button>|chip affiliation|name="send"|Share/);
  assert.match(post, /aria-label="Post actions"/);
  assert.ok(post.indexOf('name="heart"') < post.indexOf('name="comment"'));
  assert.ok(post.indexOf('name="comment"') < post.indexOf('name="repost"'));
  assert.ok(post.indexOf('name="repost"') < post.indexOf('name="save"'));
  assert.match(tabs, /tab-capsule/);
  assert.match(tabs, /identity-circle/);
  assert.doesNotMatch(tabs, /<span class="nav-label">Identity<\/span>/);
  assert.match(shell, /view !== "home"[\s\S]*class="context"/);
  assert.doesNotMatch(shell, /void loadDiscover\(\);\n    void api\.appearance/);
  assert.doesNotMatch(css, /\.tab-bar \{[^}]*border-top/);
  assert.match(css, /\.shell-home \{ grid-template-columns: 320px minmax\(0, var\(--readable\)\); \}/);
});

test("focus return waits for the flush: inert trigger cannot take focus", async () => {
  // The reviewed bug, modelled for real: focus() on an inert element is a
  // no-op, and only the framework flush removes inert.
  let inert = true;
  let focused = false;
  const trigger = { isConnected: true, focus() { if (!inert) focused = true; } };
  trigger.focus();
  assert.equal(focused, false); // synchronous close handler: the old code
  await restoreFocus(async () => { inert = false; }, trigger);
  assert.equal(focused, true);
  let gone = false;
  await restoreFocus(async () => {}, { isConnected: false, focus() { gone = true; } });
  assert.equal(gone, false);
  await restoreFocus(async () => {}, null);
});

test("capsule shrinks to its cells; Focus dot is the server state", () => {
  const css = read("shell.css");
  // 4 cells x 76 native cap + 3 x 2 gaps + 8 padding; browser-measured
  // in the fixture QA (560px: capsule 318, cells 76, group centred).
  assert.match(css, /\.tab-capsule \{[^}]*max-width: 318px/);
  const me = normalizeIdentity({ handle: "mira", focusStatus: { id: "idle", label: "Idle" } });
  assert.equal(me.focusId, "idle");
  assert.equal(me.focusLabel, "Idle");
  assert.match(css, /identity-focus\[data-focus="online"\] \{ background: var\(--success\); \}/);
  assert.match(read("TabBar.svelte"), /data-focus=\{me\.focusId\}/);
  // Hub is not on Home: lazy at its door, not in the initial bundle.
  const shell = read("Shell.svelte");
  assert.doesNotMatch(shell, /^  import Hub from/m);
  assert.match(shell, /await import\("\.\/Hub\.svelte"\)/);
  assert.match(shell, /next === "home" && feedStale/);
});

test("chrome polish: neutral selection, frameless prompt, frost, rail icons", () => {
  const [css, shell, rail, icon] = [
    read("shell.css"), read("Shell.svelte"), read("Rail.svelte"), read("Icon.svelte"),
  ];
  // No teal wash on the selected feed; accent remains a mark.
  assert.doesNotMatch(css, /feed-capsules button\.on::before \{[^}]*--accent/);
  assert.match(css, /feed-capsules button\.on::before \{[\s\S]*?--text-1\) 9%/);
  // Waiting: badge, not a sentence; honesty and failures stay.
  assert.doesNotMatch(shell, /things\} counted from what loaded\.`/);
  assert.match(shell, /counted from what loaded/);
  assert.match(shell, /waiting-failed/);
  // Frameless composer: no elevated pill.
  assert.match(css, /\.composer-prompt \{[^}]*background: none/);
  // Frost is no longer a 90% slab; opaque fallbacks remain.
  assert.doesNotMatch(css, /--canvas\) 90%/);
  assert.match(css, /light-dark\(color-mix\(in srgb, var\(--canvas\) 68%/);
  assert.match(css, /prefers-reduced-transparency/);
  // Explore and Your things rows carry their registry glyph.
  assert.equal(rail.match(/<Icon name=\{d\.icon\}/g)?.length, 2);
  assert.doesNotMatch(icon, /a1\.9 2\.4/); // the broken paw
  // The visible sidebar button keeps its 44px target.
  assert.match(css, /\.chrome-circle \{[\s\S]*?width: var\(--target\); height: var\(--target\)/);
  assert.match(read("CentreHead.svelte"), /chrome-circle sidebar-trigger/);
});
