import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DESTINATIONS, DISPATCH_VIEWS, SURFACE_VIEWS, destinationFor, hashFor, parseHash,
} from "../apps/web/src/lib/app/registry";
import { bool, num, page, qs, row, str } from "../apps/web/src/lib/app/domains/contract";

test("destination ids are unique and every one has a command decision", () => {
  assert.equal(new Set(DESTINATIONS.map((d) => d.id)).size, DESTINATIONS.length);
  for (const d of DESTINATIONS) {
    assert.ok("command" in d, d.id);
    assert.ok(d.label && d.keywords && d.owner, d.id);
    assert.ok(d.required <= d.params.length, d.id);
    if (d.command) assert.ok(d.command.label && d.command.hint, d.id);
  }
  // The existing "post" command means "Write a post"; the detail view must
  // never steal that id, and a detail view needs its object anyway.
  assert.equal(destinationFor("post").command, null);
  assert.equal(destinationFor("hashtag").command, null);
});

test("the views that worked before v4 stay on their working mounts", () => {
  assert.deepEqual([...SURFACE_VIEWS].sort(), [
    "channels", "communities", "creator", "drafts", "feeds", "packs",
    "reels", "rooms", "saved", "stories", "topics",
  ]);
  assert.deepEqual([...DISPATCH_VIEWS].sort(), [
    "chats", "compose", "goals", "hashtag", "in-mail", "post", "reports",
  ]);
  assert.equal(destinationFor("modules").mount, "panel");
});

test("hashes round-trip, including objects and deep settings", () => {
  for (const [hash, view, params] of [
    ["#home", "home", {}],
    ["#modules", "modules", {}],
    ["#identity", "identity", {}],
    ["#identity/modula.digital", "identity", { handle: "modula.digital" }],
    ["#settings/appearance", "settings", { section: "appearance" }],
    ["#settings/appearance/theme", "settings", { section: "appearance", setting: "theme" }],
    ["#post/abc-123", "post", { id: "abc-123" }],
    ["#chats", "chats", {}],
    ["#chats/abc", "chats", { id: "abc" }],
    ["#in-mail/abc", "in-mail", { id: "abc" }],
    ["#channels/abc", "channels", { id: "abc" }],
  ] as const) {
    assert.deepEqual(parseHash(hash), { view, params }, hash);
    assert.equal(hashFor(view, params), hash);
  }
});

test("segments are encoded once, so a tag with a slash stays one tag", () => {
  const hash = hashFor("hashtag", { tag: "a/b c" });
  assert.equal(hash, "#hashtag/a%2Fb%20c");
  assert.deepEqual(parseHash(hash), { view: "hashtag", params: { tag: "a/b c" } });
});

test("unknown or malformed hashes are ignored, never a crash or a guess", () => {
  for (const hash of [
    "", "#", "#teleport", "#home/extra", "#post", "#hashtag", "#post/",
    "#/post/abc", "#settings/a/b/c", "#post/%E0%A4%A", "#chats/a/b",
  ]) assert.equal(parseHash(hash), null, hash);
});

test("building a hash without its object is a programming error, said so", () => {
  assert.throws(() => hashFor("post"), /needs id/);
  assert.throws(() => hashFor("settings", { setting: "theme" }), /without the segment/);
});

test("contract readers stay defensive and page only reads items", () => {
  assert.deepEqual(row([1, 2]), {});
  assert.equal(str("  "), undefined);
  assert.equal(num(Number.NaN), 0);
  assert.equal(bool("true"), false);
  assert.deepEqual(page({ rooms: [{ id: "1" }] }, (x) => x), {
    items: [], nextCursor: null, hasMore: false,
  });
  assert.deepEqual(page({ items: [1], nextCursor: "n" }, (x) => x), {
    items: [1], nextCursor: "n", hasMore: true,
  });
  assert.equal(qs({ a: 1, b: null, c: "", d: undefined }), "?a=1");
});

// Review 6360647846 blockers. No Svelte component harness exists here, so
// the wiring is pinned at source level, as workspace.test.ts pins assets.

function awaitBlock(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, marker);
  const end = source.indexOf("{/await}", start);
  assert.notEqual(end, -1, marker);
  return source.slice(start, end);
}

test("lazy extras on working pages fail contained and honest, never uncaught", () => {
  // Svelte rethrows a rejected await with no catch branch, so a stale or
  // unfetchable chunk would take down the working page around the extra.
  const shell = readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8");
  const settings = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  // R3 moved the identity surface into its own lazy page; the extra section
  // stays a contained lazy import inside it, with the same honest catch.
  const identity = readFileSync(
    "apps/web/src/lib/app/domains/identity/IdentityPage.svelte", "utf8");
  for (const [source, marker] of [
    [identity, "IdentityExtra.svelte"],
    [settings, "SettingsFamilies.svelte"],
    [shell, "./Surfaces.svelte"],
  ] as const) {
    const block = awaitBlock(source, marker);
    assert.match(block, /\{:catch\}/, marker);
    // Honest error state, not silent pretence the section is absent.
    assert.match(block.slice(block.indexOf("{:catch}")), /SectionState[\s\S]*kind="error"/, marker);
  }
});

test("go validates the hash before mutating state or starting a load", () => {
  // The throws go() relies on: missing object, orphan later segment.
  assert.throws(() => hashFor("post", {}), /needs id/);
  assert.throws(() => hashFor("hashtag", {}), /needs tag/);
  assert.throws(() => hashFor("settings", { setting: "theme" }), /without the segment/);
  const shell = readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8");
  const start = shell.indexOf("function go(next: ViewId");
  assert.notEqual(start, -1);
  const body = shell.slice(start, shell.indexOf("\n  }", start));
  const validated = body.indexOf("const hash = hashFor(next, nextParams);");
  assert.notEqual(validated, -1);
  for (const mutation of [
    "openPanel(", "panel = null", "view = next", "params = nextParams",
    "settingsTarget =", "loadIdentity(", "ensure(next)", "pushState(",
  ]) {
    const at = body.indexOf(mutation);
    assert.notEqual(at, -1, mutation);
    assert.ok(validated < at, `hashFor must run before ${mutation}`);
  }
});

test("Surfaces remounts on a same-view params change, like Dispatch", () => {
  const shell = readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8");
  assert.match(shell, /\{#key `\$\{view\}\/\$\{JSON\.stringify\(params\)\}`\}/);
});
