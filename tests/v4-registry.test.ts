import test from "node:test";
import assert from "node:assert/strict";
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
