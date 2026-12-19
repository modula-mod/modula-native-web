// Web design restart R2 chrome: the pure policies (tabs-away hysteresis,
// 320px joint width, sidebar routes) and source guards for the faults
// Andrei saw — no sidebar button, a wrapping double header, an opaque
// slab bar, teal Open links and chips. Native hide numbers are pinned in
// v4-shell.test.ts beside the policy's other callers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  badgeLabel, headerCapsuleLayout, nextTabsAway, restoreFocus, sidebarSections,
  unreadLabel, waitingPartial,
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

test("320px: one stable logo, feed name below it while away, never wraps", () => {
  assert.equal(headerCapsuleLayout(320, false), "hidden");
  assert.equal(headerCapsuleLayout(320, true), "below-wordmark");
  assert.equal(headerCapsuleLayout(390, true), "below-wordmark"); // screenshot: "F…" is no control
  assert.equal(headerCapsuleLayout(500, true), "beside-wordmark");
  assert.equal(headerCapsuleLayout(1440, true), "beside-wordmark");
  const [css, head] = [read("shell.css"), read("CentreHead.svelte")];
  assert.match(css, /\.centre-head-row \{[^}]*flex-wrap: nowrap/);
  assert.doesNotMatch(head, /flex-wrap:\s*wrap/);
  // The logo is unconditional and singular in this header; the scrolled
  // feed name is out of flow on narrow screens, so it cannot shift it.
  assert.equal(head.match(/<Brand /g)?.length, 1);
  assert.doesNotMatch(head, /replaces-wordmark|\{#if capsule !== [^}]*\}\s*<span class="mobile-wordmark"/);
  assert.match(head, /<span class="mobile-wordmark"><Brand flower=\{0\} label="modula" \/><\/span>/);
  assert.match(css, /\.feed-capsule\.below \{ position: absolute;/);
  assert.match(head, /aria-label="Open sidebar"/); // labelled trigger kept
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
  assert.match(css, /@supports not[\s\S]*--frost-fill: var\(--canvas\)/);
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

test("chrome polish: neutral selection, rail icons, disclosure, mid-width", () => {
  const [css, rail, icon] = [read("shell.css"), read("Rail.svelte"), read("Icon.svelte")];
  assert.doesNotMatch(css + read("CentreHead.svelte"), /feed-capsules/);
  assert.equal(rail.match(/<Icon name=\{d\.icon\}/g)?.length, 2);
  assert.equal(rail.match(/aria-label=\{d\.label\}/g)?.length, 2); // icon-only rail stays named
  assert.doesNotMatch(icon, /a1\.9 2\.4|5\.6 4l4\.2/); // broken paw and cat face both gone
  assert.match(css, /\.chrome-circle \{[\s\S]*?width: var\(--target\); height: var\(--target\)/);
  assert.match(read("CentreHead.svelte"), /chrome-circle sidebar-trigger/);
  // Disclosure is visible again, and 701-900px is icon-only, not clipped.
  assert.match(css, /summary::after\{content:""/);
  assert.match(css, /details\[open\]>summary::after\{transform:rotate\(45deg\)\}/);
  const mid = css.slice(css.indexOf("@media (max-width: 900px)"), css.indexOf("@media (max-width: 700px)"));
  assert.match(mid, /\.rail \.rail-link \{ justify-content: center; width: 54px/);
  assert.match(mid, /\.rail-link > span:not\(\.nav-icon\)/);
  // No two rail doors share a glyph: real registry data, not strings.
  const doors = DESTINATIONS.filter((d) => d.nav || ["chats", "in-mail", "goals", "reports"].includes(d.id));
  const byIcon = new Map<string, string[]>();
  for (const d of doors) byIcon.set(d.icon, [...(byIcon.get(d.icon) ?? []), d.id]);
  assert.deepEqual([...byIcon.values()].filter((ids) => ids.length > 1), []);
});

test("waiting count: partial unless every source ready with no next page", () => {
  const ready = [{ state: "ready" }, { state: "ready" }];
  assert.equal(waitingPartial(ready, [false, false]), false);
  assert.equal(waitingPartial(ready, [true, false]), true); // follow requests
  assert.equal(waitingPartial(ready, [false, true]), true); // activity page: the reviewed hole
  for (const state of ["loading", "idle", "error"]) {
    assert.equal(waitingPartial([{ state }], [false]), true, state);
  }
  const shell = read("Shell.svelte");
  assert.match(shell, /waitingPartial\(waitingSources, \[followRequestsMore, activityMore\]\)/);
  // Visible, not aria-only: plus and qualifier render outside the label.
  assert.match(shell, /class="waiting-loaded" aria-hidden="true">loaded so far</);
  assert.match(shell, /\{waitingCount\}\{waitingIsPartial \? "\+" : ""\}/);
  assert.match(read("shell.css"), /\.waiting-strip \{[^}]*flex-wrap: wrap/); // 320px count+failure
});

test("frost, glass and badges: computed contrast, all themes, black and white media", () => {
  const css = read("shell.css");
  const tokens = read("styles/tokens.css");
  const frost = css.match(/light-dark\(color-mix\(in srgb, var\(--canvas\) (\d+)%, transparent\),\s*color-mix\(in srgb, var\(--canvas\) (\d+)%/)!;
  const glassFloor = Number(css.match(/var\(--surface\) \d+%, transparent\),\s*color-mix\(in srgb, var\(--surface\) (\d+)%/)![1]) / 100;
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c: number[]) => c.map((v) => {
    v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a: number[], b: number[]) =>
    (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const over = (c: number[], alpha: number, behind: number[]) =>
    c.map((v, i) => v * alpha + behind[i] * (1 - alpha));
  // Every theme block that defines a canvas, parsed from the real tokens.
  const themes = [...tokens.matchAll(/--canvas: (#[0-9a-f]{6});\s*--surface: (#[0-9a-f]{6});[^}]*?--text-1: (#[0-9a-f]{6});\s*--text-2: (#[0-9a-f]{6});/g)];
  assert.ok(themes.length >= 8, `${themes.length} themes`);
  for (const [, canvas, surface, t1, t2] of themes) {
    const light = lum(rgb(canvas)) > 0.5;
    const alpha = Number(frost[light ? 1 : 2]) / 100;
    for (const behind of [[0, 0, 0], [255, 255, 255]]) {
      assert.ok(ratio(rgb(t1), over(rgb(canvas), alpha, behind)) >= 4.5, `frost text-1 ${canvas}`);
      assert.ok(ratio(rgb(t2), over(rgb(canvas), alpha, behind)) >= 4.5, `frost text-2 ${canvas}`);
      assert.ok(ratio(rgb(t2), over(rgb(surface), glassFloor, behind)) >= 4.5, `glass text-2 ${surface}`);
    }
    assert.ok(ratio(rgb(canvas), rgb(t1)) >= 7, `neutral badge ${canvas}`);
  }
  assert.doesNotMatch(css, /\.chrome-badge[^{]*\{[^}]*--accent/);
  // Opaque in every preference. Plain-text modes carry no selected glass
  // fill at all, so its old var is gone rather than left to reopen.
  assert.equal(css.match(/--frost-fill: var\(--canvas\);/g)?.length, 5);
  assert.doesNotMatch(css, /--glass-on/);
  for (const at of ["prefers-reduced-transparency", "data-reduce-transparency",
    "prefers-contrast: more", "data-increase-contrast", "@supports not"]) {
    assert.match(css.slice(css.indexOf(at), css.indexOf(at) + 1400), /--glass-filter: none/, at);
  }
});

test("composer: no card or background, real morph, reduced motion instant", () => {
  const [css, shell] = [read("shell.css"), read("Shell.svelte")];
  const pill = css.match(/\.composer-prompt \{([^}]*)\}/)![1];
  assert.match(pill, /background: none/);
  assert.match(pill, /border: 0; border-radius: 0;/);
  assert.doesNotMatch(pill, /box-shadow|border-bottom|backdrop|--elevated|--surface|radius-panel/);
  assert.match(pill, /padding-inline: 10px 14px/); // RTL keeps the avatar edge
  // Same shared name on both rects is what makes it a morph, not a fade.
  assert.match(css, /\.composer-prompt, \.compose-morph \{ view-transition-name: composer; \}/);
  assert.match(shell, /class:compose-morph=\{view === "compose"\}/);
  assert.match(shell, /document\.startViewTransition\(async \(\) => \{\s*go\("compose"\)/);
  assert.match(shell, /data-reduce-motion[\s\S]*?return go\("compose"\)/);
  assert.match(shell, /onpointerenter=\{preloadComposer\} onfocus=\{preloadComposer\}/);
  // In-app reduced motion stops the tab slide and the active scale too.
  assert.match(css, /:root\[data-reduce-motion\] :is\(\.tab-bar,[^{]*\{transition:none\}/);
  assert.match(css, /:root\[data-reduce-motion\] :is\([^)]*\.tab-cell\):active\{transform:none\}/);
});

test("bell badges: partial honesty is visible on every bell", () => {
  assert.equal(badgeLabel(3), "3");
  assert.equal(badgeLabel(3, true), "3+"); // the reviewed bare 3
  assert.equal(badgeLabel(120, true), "99+");
  assert.equal(badgeLabel(9, true, 9), "9+");
  assert.equal(badgeLabel(12, false, 9), "9+");
  assert.match(unreadLabel("Activity", 3, true), /more activity not loaded/);
  assert.doesNotMatch(unreadLabel("Activity", 3), /not loaded/);
  const shell = read("Shell.svelte");
  assert.equal(shell.match(/\{activityMore\}/g)?.length, 4); // rail, header, tabs, sidebar
  for (const f of ["Rail.svelte", "CentreHead.svelte", "TabBar.svelte", "Sidebar.svelte"]) {
    assert.match(read(f), /badgeLabel\(unread, activityMore/, f);
    assert.doesNotMatch(read(f), /unread > (99|9) \?/, f);
  }
});

test("morph: opaque, no crossfade ghost, busy and repeat guard, reverse", () => {
  const [css, shell] = [read("shell.css"), read("Shell.svelte")];
  assert.match(css, /\.compose-morph \{ background: var\(--canvas\); \}/);
  assert.match(css, /::view-transition-old\(root\), ::view-transition-old\(composer\) \{ animation: none; opacity: 0; \}/);
  assert.match(css, /::view-transition-new\(composer\) \{ animation: none; \}/);
  assert.match(shell, /if \(composerBusy\) return;/);
  assert.match(shell, /disabled=\{composerBusy\} aria-busy=\{composerBusy\}/);
  assert.match(shell, /Opening compose…/);
  assert.match(shell, /querySelector\("\.compose-morph \.compose"\)/); // real surface, bounded
  assert.match(shell, /view === "compose" && next === "home" && !morphing && canMorph\(\)/);
  assert.match(css, /composer-prompt\[aria-busy="true"\]/);
});

test("701-900px: thing lists have an in-rail door, not just a wider window", () => {
  const [css, rail] = [read("shell.css"), read("Rail.svelte")];
  assert.match(rail, /things-door" aria-label="Your things"\s*aria-expanded=\{thingsOpen\}/);
  assert.match(rail, /class:things-open=\{thingsOpen\}/);
  assert.match(rail, /void view; thingsOpen = false/); // navigation closes it
  const mid = css.slice(css.indexOf("@media (max-width: 900px)"), css.indexOf("@media (max-width: 700px)"));
  assert.match(mid, /\.rail\.things-open \{ width: min\(300px, 86vw\)/);
  assert.match(mid, /\.rail\.things-open \.thing-section \{ display: block; \}/);
  assert.match(css, /\.rail \.things-door \{ display: none; \}/); // desktop keeps its lists
});

test("Andrei corrections: plain-text modes, one Filters/+ control, filled shade", () => {
  const [css, head] = [read("shell.css"), read("CentreHead.svelte")];
  const names = css.match(/\.feed-names button \{([^}]*)\}/)![1];
  assert.match(names, /height: var\(--target\)/); // 44px, though invisible
  assert.match(names, /border: 0; border-radius: 0; background: none; box-shadow: none;/);
  assert.doesNotMatch(names, /backdrop|chrome-glass/);
  assert.match(css, /\.feed-names button\.on::after \{[\s\S]*?background: var\(--accent\);/);
  assert.doesNotMatch(head, /class="chrome-glass" class:on=\{feedMode/);
  assert.match(head, /aria-current=\{feedMode === mode\.id \? "true" : undefined\}/);
  // One shared glass control: Filters then + as its two equal action-group
  // cells (44px each in shell.css), no separate circles.
  const tools = head.slice(head.indexOf('class="chrome-glass action-group feed-tools"'));
  assert.ok(tools.indexOf("Filters") < tools.indexOf("Add or pin feeds"));
  assert.doesNotMatch(tools, /chrome-circle/);
  assert.match(css, /\.action-group button \{[\s\S]*?width: var\(--target\); height: var\(--target\);/);
  assert.match(css, /\.feed-tools \{ position: relative; z-index: 10; \}/); // menu over composer
  assert.match(read("styles/tokens.css"), /--action-fill: #29757f;/);
  assert.match(read("styles/tokens.css"), /--accent: #369caa;/); // marks untouched
  // Integration: component styles live root-scoped in surfaces.css (#43).
  // IdentityExtra primary stays filled with the shade; #42 redesigned the
  // search toggle to tint + accent border (no white text), so it is not a
  // filled button any more.
  const surfaces = read("styles/surfaces.css");
  assert.match(surfaces, /\.extra \.act\.primary \{ background: var\(--action-fill\)/);
  assert.match(surfaces, /\.search-panel \.toggle\.on \{ background: var\(--tint\);/);
});
