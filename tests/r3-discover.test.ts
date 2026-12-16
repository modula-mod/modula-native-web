import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  capLabel, createDiscoverApi, explorePath, isMosaic, mergeExplore,
  nextCollapsed, normalizeDiscover, normalizeExploreCell, normalizeExplorePage,
  tileSpan,
} from "../apps/web/src/lib/app/domains/discover/discover";
import type { SessionLike } from "../apps/web/src/lib/app/api";

// Fixtures are the deployed fd79f336 DTOs (web-discover-contract-20261215):
// DiscoverResultDto with all five keys, ExploreGridCellDto {kind,id,media,
// post}, attachment content blocks with preview/original kept apart.
const author = (id: string, handle: string) => ({
  id: `pr-${id}`, actorId: `a-${id}`, handle, displayName: handle, kind: "person",
  bio: "", followerCount: 3, followingCount: 1, moduleCount: 0, postCount: 2,
  isFollowing: false, followsViewer: false, identityClaims: [], links: [],
  featuredModuleIds: [], visibility: "public",
});
const imagePost = (id: string, handle = "ada") => ({
  id, author: author(id, handle), createdAt: "2026-12-15T10:00:00.000Z",
  feed: "forYou", text: `post ${id}`, kind: "text", audience: "public",
  liked: false, saved: false, reposted: false, likeCount: 5, replyCount: 1,
  repostCount: 0, quoteCount: 0, glowColour: "#369caa",
  content: [{ id: `c-${id}`, type: "image", caption: `alt ${id}`, attachment: {
    id: `at-${id}`, kind: "image", filename: "a.jpg",
    originalURL: `https://api.modula.digital/v1/attachments/at-${id}/content`,
    previewURL: `https://api.modula.digital/v1/attachments/at-${id}/preview`,
  } }],
});
const cell = (id: string, aspectRatio?: number) => ({
  kind: "post", id,
  media: { id: `at-${id}`, kind: "image", colour: "#369caa", altText: `alt ${id}`,
    url: `https://api.modula.digital/v1/attachments/at-${id}/preview`,
    ...(aspectRatio ? { aspectRatio } : {}) },
  post: imagePost(id),
});
function fake(responses: Record<string, unknown>) {
  const calls: string[] = [];
  const session: SessionLike = {
    async authedJson<T>(path: string): Promise<T> {
      calls.push(path);
      if (!(path in responses)) throw new Error(`unexpected ${path}`);
      return responses[path] as T;
    },
    async authedFetch() { throw new Error("Discover reads only"); },
  };
  return { session, calls };
}

test("explore path is limit + verbatim cursor only, never an invented scope", () => {
  assert.equal(explorePath(), "/v1/discover/explore?limit=24");
  assert.equal(explorePath("a+b/c="), "/v1/discover/explore?limit=24&cursor=a%2Bb%2Fc%3D");
  assert.equal(explorePath(null, 500), "/v1/discover/explore?limit=50"); // route 400s >50
  assert.ok(!explorePath("x").includes("scope"));
});

test("discover is called with no query at all, as the handler parses none", async () => {
  const f = fake({ "/v1/discover": { suggestedProfiles: [], trendingTopics: [],
    featuredModules: [], media: [], reels: [] } });
  await createDiscoverApi(f.session, "mira").discover();
  assert.deepEqual(f.calls, ["/v1/discover"]);
});

test("paging follows the server cursor and hasMore, deduped by post id", async () => {
  const f = fake({
    "/v1/discover/explore?limit=24": { items: [cell("p1"), cell("p2")],
      nextCursor: "cur-2", hasMore: true, ranking: "explore-v1" },
    "/v1/discover/explore?limit=24&cursor=cur-2": { items: [cell("p2"), cell("p3")],
      nextCursor: null, hasMore: false, ranking: "explore-v1" },
  });
  const api = createDiscoverApi(f.session);
  const first = await api.explore();
  assert.equal(first.hasMore, true);
  const second = await api.explore(first.nextCursor);
  assert.deepEqual(mergeExplore(first.items, second.items).map((c) => c.id), ["p1", "p2", "p3"]);
  assert.equal(second.hasMore, false);
  // A cursor the server did not pair with hasMore is not another page.
  assert.equal(normalizeExplorePage({ items: [], nextCursor: "x", hasMore: false }).hasMore, false);
  assert.equal(normalizeExplorePage({ items: [], nextCursor: null, hasMore: true }).hasMore, false);
});

test("a video still is the poster, never the original; no poster is a text tile", () => {
  const video = (preview?: string) => ({
    kind: "post", id: "v1",
    // Cell url may be the original video when no derivative exists.
    media: { id: "at-v", kind: "video", url: "https://api.modula.digital/v1/attachments/at-v/content" },
    post: { ...imagePost("v1"), content: [{ id: "c-v", type: "video", caption: "clip",
      attachment: { id: "at-v", kind: "video",
        originalURL: "https://api.modula.digital/v1/attachments/at-v/content",
        ...(preview ? { previewURL: preview } : {}) } }] },
  });
  const withPoster = normalizeExploreCell(video("https://api.modula.digital/v1/attachments/at-v/preview"));
  assert.equal(withPoster?.stillUrl, "https://api.modula.digital/v1/attachments/at-v/preview");
  assert.equal(withPoster?.mediaKind, "video");
  const bare = normalizeExploreCell(video());
  assert.equal(bare?.stillUrl, undefined);
  assert.equal(bare?.mediaKind, "video");
  assert.equal(tileSpan(bare!, 0), "square"); // text is never the feature tile
});

test("unproven cell kinds and postless cells are dropped, not blank tiles", () => {
  assert.equal(normalizeExploreCell({ kind: "module", id: "m1", post: imagePost("p1") }), null);
  assert.equal(normalizeExploreCell({ kind: "post", id: "p1", media: null, post: {} }), null);
  assert.ok(normalizeExploreCell({ kind: "post", id: "p1", media: null, post: imagePost("p1") }));
});

test("discover: viewer filtered, topics parsed honestly, featured and legacy omitted", () => {
  const d = normalizeDiscover({
    suggestedProfiles: [author("0", "Mira"), author("1", "ada"), author("1", "ada")],
    trendingTopics: [
      { id: "topic-tag-gardens", label: "#gardens", postCount: 12, score: 9, rankBasis: "engagement" },
      { id: "topic-9", label: "Slow trains", postCount: 2, score: 1, rankBasis: "views" },
    ],
    featuredModules: [{ whatever: true }, { id: "guessed", name: "Guessed" }],
    media: [{ id: "legacy-1", kind: "image", url: "/v1/media/x.jpg" }],
    reels: [{ id: "p9", author: author("9", "ada"), caption: "clip", source: "video-post",
      colour: "#111111", liked: false, likeCount: 1, replyCount: 0, post: imagePost("p9") }],
  }, "mira");
  assert.deepEqual(d.people.map((p) => p.handle), ["ada"]);
  assert.equal(d.topics[0].tag, "gardens");
  assert.equal(d.topics[1].tag, undefined); // label only, no invented link
  assert.equal(d.omittedFeatured, 2);
  assert.equal(d.omittedLegacyMedia, 1);
  assert.equal(d.reels[0].id, "p9");
  assert.ok(!("featuredModules" in d) && !("media" in d));
});

test("mosaic rhythm follows real aspect; fewer than three tiles is not a mosaic", () => {
  const cells = [cell("a", 1), cell("b", 0.6), cell("c", 1.8), cell("d", 1)]
    .map((c) => normalizeExploreCell(c)!);
  assert.deepEqual(cells.map((c, i) => tileSpan(c, i)), ["feature", "tall", "wide", "square"]);
  assert.equal(isMosaic(cells.slice(0, 2)), false);
  assert.equal(isMosaic(cells.slice(0, 3)), true);
  assert.equal(capLabel(12, 40, "topics"), "Showing 12 of 40 topics");
  assert.equal(capLabel(4, 4, "topics"), "");
});

test("glass bar collapses with hysteresis, never fluttering at the seam", () => {
  assert.equal(nextCollapsed(false, 96), false);
  assert.equal(nextCollapsed(false, 120), true);
  assert.equal(nextCollapsed(true, 60), true);
  assert.equal(nextCollapsed(true, 10), false);
});

test("surface source: lazy authed stills, no scopes, no fakes, real targets", () => {
  const dir = "apps/web/src/lib/app/domains/discover/";
  const svelte = readFileSync(dir + "Discover.svelte", "utf8");
  const tile = readFileSync(dir + "DiscoverTile.svelte", "utf8");
  const ts = readFileSync(dir + "discover.ts", "utf8");
  for (const src of [svelte, tile, ts]) {
    assert.ok(!src.includes('set("scope"') && !src.includes("scope=${"));
    assert.ok(!/autoplay[= ]|<video[ >]/.test(src), "no player in the grid");
  }
  assert.match(tile, /IntersectionObserver/);
  assert.match(tile, /loading="lazy"/);
  assert.match(tile, /authedBlob/);
  assert.match(tile, /onUnavailable/); // 403/404 tile removes itself
  assert.match(svelte, /Load more posts/);
  assert.match(svelte, /--target/);
  assert.match(svelte, /backdrop-filter: blur\(var\(--glass-blur\)\)/);
  assert.match(svelte, /data-reduce-transparency/);
  assert.match(svelte, /prefers-reduced-motion/);
  assert.ok(!svelte.includes("People you may know"), "no claimed suggestion logic");
  // Tokens only in styles: dark and every other theme come from tokens.css.
  const styles = (svelte + tile).split("<style>").slice(1).join("");
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(styles), "no raw hex outside tokens");
});
