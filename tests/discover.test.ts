// Discover surface: the mosaic grouping is a pure view of the explore page
// the server already returned (server order kept, no invented ranking), and
// the dedicated surface component is wired to the real endpoints only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { discoverMosaic, normalizePost, type Post } from "../apps/web/src/lib/app/api";

const post = (id: string, mediaCount: number): Post =>
  normalizePost({
    id,
    author: { id: "a-" + id, handle: "h-" + id, displayName: "Person " + id },
    createdAt: "2026-12-15T12:00:00.000Z",
    text: "post " + id,
    kind: mediaCount ? "media" : "text",
    content: Array.from({ length: mediaCount }, (_, i) => ({
      id: id + "-c" + i,
      type: "image",
      attachment: {
        id: id + "-m" + i,
        kind: "image",
        status: "ready",
        previewURL: "https://api.modula.digital/v1/attachments/" + id + "-m" + i + "/preview",
      },
    })),
  });

test("discover mosaic keeps server order within media and text groups", () => {
  const mosaic = discoverMosaic([post("p1", 1), post("p2", 0), post("p3", 2), post("p4", 0)]);
  assert.deepEqual(mosaic.media.map((p) => p.id), ["p1", "p3"]);
  assert.deepEqual(mosaic.posts.map((p) => p.id), ["p2", "p4"]);
});

test("discover mosaic drops id-less posts and dedupes repeated pages", () => {
  const mosaic = discoverMosaic([post("p1", 1), post("p1", 1), post("", 1), post("p2", 0), post("p2", 0)]);
  assert.deepEqual(mosaic.media.map((p) => p.id), ["p1"]);
  assert.deepEqual(mosaic.posts.map((p) => p.id), ["p2"]);
});

test("discover mosaic of nothing is honestly empty", () => {
  assert.deepEqual(discoverMosaic([]), { media: [], posts: [] });
});

const surface = readFileSync(
  new URL("../apps/web/src/lib/app/Discover.svelte", import.meta.url),
  "utf8",
);
const shell = readFileSync(
  new URL("../apps/web/src/lib/app/Shell.svelte", import.meta.url),
  "utf8",
);

test("discover surface reuses the real discover, explore and search calls", () => {
  assert.match(surface, /api\.search\(/);
  assert.match(surface, /discoverMosaic\(explorePosts\)/);
  assert.match(surface, /createRequestSequencer\(\)/);
  // No new endpoint is invented in the component: every path it could call
  // already lives behind api.ts normalisers, so the file names none.
  assert.doesNotMatch(surface, /\/v1\//);
  assert.doesNotMatch(surface, /personalised|personalized/i);
  assert.doesNotMatch(surface, /\bprofile\b/i);
});

test("discover surface keeps honest loading, error and empty states", () => {
  assert.match(surface, /SectionState kind="loading"/);
  assert.match(surface, /SectionState kind="error" title="Discover did not load"/);
  assert.match(surface, /title="Nothing to discover yet"/);
  assert.match(surface, /Load more/);
});

test("shell renders the dedicated discover surface for the discover view", () => {
  assert.match(shell, /import DiscoverSurface from "\.\/Discover\.svelte";/);
  assert.match(shell, /\{:else if view === "discover"\}\s*<DiscoverSurface/);
});
