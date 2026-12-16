import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  RATE_LIMIT_GUARD_MS, REFRESH_GUARD_MS, capLabel, createDiscoverApi, explorePath,
  isMosaic, mediaUnavailable, mergeExplore, nextCollapsed, normalizeDiscover,
  normalizeExploreCell, normalizeExplorePage, rateLimitGuardUntil, tileSpan,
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

test("only a proven 403/404 omits a tile; transient failures keep the post", () => {
  assert.equal(mediaUnavailable({ status: 403 }), true);
  assert.equal(mediaUnavailable({ status: 404 }), true);
  // Network, rate limit, server, unrecovered session, invalid address and
  // anything statusless (an external image error proves no status) stay.
  for (const e of [{ status: 401 }, { status: 429 }, { status: 500 }, { status: 503 },
    { status: 0, code: "INVALID_URL" }, { code: "NETWORK_ERROR" },
    new Error("offline"), null, undefined, "404"]) {
    assert.equal(mediaUnavailable(e), false, JSON.stringify(e));
  }
});

test("tile alt is the caption only, never the attachment filename", () => {
  const bare = { ...imagePost("p1"), content: [{ id: "c1", type: "image",
    attachment: { id: "at1", kind: "image", filename: "IMG_private.jpg",
      originalURL: "https://api.modula.digital/v1/attachments/at1/content",
      previewURL: "https://api.modula.digital/v1/attachments/at1/preview" } }] };
  // No cell altText and no caption: empty, so the post excerpt names it.
  assert.equal(normalizeExploreCell({ kind: "post", id: "p1",
    media: { id: "at1", kind: "image" }, post: bare })?.altText, "");
  const reelPost = { ...imagePost("v1"), content: [{ id: "cv", type: "video",
    attachment: { id: "atv", kind: "video", filename: "clip-final.mov",
      originalURL: "https://api.modula.digital/v1/attachments/atv/content",
      previewURL: "https://api.modula.digital/v1/attachments/atv/preview" } }] };
  const d = normalizeDiscover({ reels: [{ id: "v1", post: reelPost }] });
  assert.equal(d.reels[0].altText, "");
  assert.ok(d.reels[0].stillUrl?.endsWith("/preview"));
});

test("a video with no poster never borrows a later image still", () => {
  const post = { ...imagePost("v1"), content: [
    { id: "cv", type: "video", caption: "clip", attachment: { id: "atv", kind: "video",
      originalURL: "https://api.modula.digital/v1/attachments/atv/content" } },
    { id: "ci", type: "image", caption: "later", attachment: { id: "ati", kind: "image",
      originalURL: "https://api.modula.digital/v1/attachments/ati/content",
      previewURL: "https://api.modula.digital/v1/attachments/ati/preview" } },
  ] };
  const c = normalizeExploreCell({ kind: "post", id: "v1",
    media: { id: "atv", kind: "video", aspectRatio: 0.6 }, post });
  assert.equal(c?.stillUrl, undefined);
  assert.equal(c?.mediaKind, "video");
  assert.equal(normalizeDiscover({ reels: [{ id: "v1", post }] }).reels[0].stillUrl, undefined);
});

test("first page and reels are deduped within the answer, first wins", () => {
  const page = normalizeExplorePage({ items: [cell("p1"), cell("p1"), cell("p2")],
    nextCursor: null, hasMore: false });
  assert.deepEqual(page.items.map((c) => c.id), ["p1", "p2"]);
  const reel = { id: "p9", post: imagePost("p9") };
  assert.equal(normalizeDiscover({ reels: [reel, reel] }).reels.length, 1);
});

test("surface source: busy token, per-shelf drops, honest empty, glass, focus", () => {
  const dir = "apps/web/src/lib/app/domains/discover/";
  const svelte = readFileSync(dir + "Discover.svelte", "utf8");
  const tile = readFileSync(dir + "DiscoverTile.svelte", "utf8");
  // A stale load-more can neither clear a newer busy flag nor survive load().
  assert.match(svelte, /if \(current\(\)\) moreBusy = false;/);
  assert.match(svelte, /hasMore = false; moreBusy = false;/);
  assert.ok(!/finally \{ moreBusy = false; \}/.test(svelte));
  // Drops are per shelf, and empty is judged on the server answer.
  assert.match(svelte, /exploreUnavailable/);
  assert.match(svelte, /reelsUnavailable/);
  assert.match(svelte, /explorePhase === "ready" && !cells\.length/);
  assert.match(svelte, /no longer available to show/);
  // Transient tile failure is a named text tile, external errors included.
  assert.match(tile, /mediaUnavailable\(e\)/);
  assert.match(tile, /mediaFailed = true/);
  assert.match(tile, /onerror=/);
  assert.match(tile, /did not load/);
  // Shell glass fallbacks and readable dark text in this slice.
  for (const src of [svelte, tile]) {
    assert.match(src, /prefers-reduced-transparency: reduce/);
    assert.match(src, /@supports not \(\(backdrop-filter: blur\(1px\)\)/);
  }
  assert.ok(!svelte.includes("var(--accent-strong)"), "no dark-unreadable accent text");
  // Follow parity with personRow, and jumps move focus too.
  assert.match(svelte, /aria-pressed=\{person\.followState !== "none"\}/);
  assert.match(svelte, /cancel the follow request to/);
  assert.match(svelte, /el\.focus\(\{ preventScroll: true \}\)/);
  assert.equal((svelte.match(/tabindex="-1"/g) ?? []).length, 4);
});

test("tile contrast: failed note is text-1, scrim plateau behind the whole byline", () => {
  const tile = readFileSync(
    "apps/web/src/lib/app/domains/discover/DiscoverTile.svelte", "utf8");
  // The server tile colour is any six-digit hex: text-2 on 26% of it in
  // surface falls to 3.51:1 (dim, white), text-1 worst case is 5.18:1.
  const note = tile.match(/\.tile-note \{([^}]+)\}/)?.[1] ?? "";
  assert.match(note, /color: var\(--text-1\);/);
  assert.ok(!note.includes("--text-2"));
  // The fade must finish above the text band, never inside it: the plateau
  // stop sits before the top padding that starts the line box.
  const onMedia = tile.match(/\.tile-by\.on-media \{([^}]+)\}/)?.[1] ?? "";
  const padTop = Number(onMedia.match(/padding-top: (\d+)px/)?.[1]);
  const stop = onMedia.match(
    /linear-gradient\(transparent, rgb\(0 0 0 \/ (0\.\d+)\) (\d+)px\)/);
  assert.ok(stop, "scrim keeps an explicit plateau stop");
  const alpha = Number(stop[1]);
  assert.ok(alpha >= 0.62, `plateau alpha ${alpha}`);
  assert.ok(Number(stop[2]) < padTop, "plateau starts above the text band");
  // Over a white still the plateau still clears 4.5:1 for the white byline
  // and for the likes at 0.85 opacity composited over that same plateau.
  const lin = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const bg = 1 - alpha;
  const ratio = (fg: number) => (lin(fg) + 0.05) / (lin(bg) + 0.05);
  assert.ok(ratio(1) >= 4.5, `byline ${ratio(1)}`);
  assert.ok(ratio(0.85 + 0.15 * bg) >= 4.5, `likes ${ratio(0.85 + 0.15 * bg)}`);
});

test("429 guard: the server wait in full, a default without one, nothing else pauses", () => {
  const now = 1_000_000;
  assert.equal(rateLimitGuardUntil({ status: 429, retryAfterSeconds: 12 }, now), now + 12_000);
  // Never capped down: a long Retry-After is honoured as written.
  assert.equal(rateLimitGuardUntil({ status: 429, retryAfterSeconds: 3600 }, now), now + 3_600_000);
  assert.equal(rateLimitGuardUntil({ status: 429 }, now), now + RATE_LIMIT_GUARD_MS);
  assert.equal(rateLimitGuardUntil({ code: "TOO_MANY_REQUESTS" }, now), now + RATE_LIMIT_GUARD_MS);
  // A wait shorter than the refresh window still holds for that window.
  assert.equal(rateLimitGuardUntil({ code: "RATE_LIMITED", retryAfterSeconds: 1 }, now),
    now + REFRESH_GUARD_MS);
  // An unusable wait takes the default, never zero and never a guess.
  for (const retryAfterSeconds of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "9"]) {
    assert.equal(rateLimitGuardUntil({ status: 429, retryAfterSeconds }, now),
      now + RATE_LIMIT_GUARD_MS, String(retryAfterSeconds));
  }
  // Only a proven rate limit pauses: server, session, network and anything
  // statusless (or a string status) leave the manual retry offered.
  for (const e of [{ status: 401 }, { status: 404 }, { status: 500 }, { status: "429" },
    { code: "NETWORK_ERROR" }, new Error("offline"), null, undefined, "429"]) {
    assert.equal(rateLimitGuardUntil(e, now), 0, JSON.stringify(e));
  }
});

test("surface source: read guards, follow busy, Explore jump while loading", () => {
  const svelte = readFileSync(
    "apps/web/src/lib/app/domains/discover/Discover.svelte", "utf8");
  // Refresh may not repeat inside its window, a 429 holds paging too, and
  // the controls say so instead of staying inert.
  assert.match(svelte, /if \(Date\.now\(\) < Math\.max\(refreshUntil, rateUntil\)\) return;/);
  assert.match(svelte, /refreshUntil = Date\.now\(\) \+ REFRESH_GUARD_MS;/);
  assert.match(svelte, /moreBusy \|\| Date\.now\(\) < rateUntil/);
  assert.match(svelte, /guardRateLimit\(r\.reason\)/);
  assert.match(svelte, /disabled=\{moreBusy \|\| rateGuarded\}/);
  assert.match(svelte, /disabled=\{refreshGuarded \|\|/);
  assert.equal((svelte.match(/retry=\{refreshGuarded \? undefined : load\}/g) ?? []).length, 3);
  assert.ok(!svelte.includes("retry={load}"), "no unguarded manual retry");
  // The guard timer only re-offers controls: no request hides inside it.
  const timer = svelte.slice(svelte.indexOf("function scheduleGuards"),
    svelte.indexOf("function guardRateLimit"));
  assert.ok(timer.includes("setTimeout"));
  assert.ok(!/\b(load|more)\(\)|disc\./.test(timer), "nothing auto-retries");
  assert.match(svelte, /clearTimeout\(guardTimer\)/);
  // One follow in flight disables every follow button, with the busy one named.
  assert.match(svelte, /disabled=\{followBusy !== "" \|\| rateGuarded\}/);
  // A follow 429 joins the same pause, so its manual retry is guarded too.
  assert.match(svelte, /guardRateLimit\(e\); followError/);
  assert.match(svelte, /followBusy \|\| !data \|\| Date\.now\(\) < rateUntil/);
  assert.match(svelte, /aria-busy=\{followBusy === person\.id\}/);
  assert.ok(!svelte.includes('disabled={followBusy === person.id}'));
  // The Explore-jump condition is correct if the phases ever diverge, but
  // moot today: both reads settle together behind one skeleton. The source
  // must say so rather than claim a reachable loading-alone state.
  assert.match(svelte, /cells\.length \|\| explorePhase !== "ready"/);
  assert.match(svelte, /moot in the present flow/);
});

test("429 pause holds tile stills and new avatars, and a media 429 sets it", () => {
  const svelte = readFileSync(
    "apps/web/src/lib/app/domains/discover/Discover.svelte", "utf8");
  const tile = readFileSync(
    "apps/web/src/lib/app/domains/discover/DiscoverTile.svelte", "utf8");
  // Both tile shelves receive the pause and the callback; none is left out.
  assert.equal((svelte.match(/<DiscoverTile/g) ?? []).length, 2);
  assert.equal(
    (svelte.match(/\{rateUntil\} onRateLimit=\{guardRateLimit\}/g) ?? []).length, 2);
  // No media request starts inside the window: the check sits in load,
  // before resolveMedia, and covers the no-observer fallback too because
  // that path calls the same load.
  const load = tile.slice(tile.indexOf("const load ="), tile.indexOf("IntersectionObserver =="));
  assert.ok(load.indexOf("if (Date.now() < rateUntil) return false;") >= 0);
  assert.ok(load.indexOf("Date.now() < rateUntil") < load.indexOf("resolveMedia"));
  assert.match(tile, /typeof IntersectionObserver === "undefined"\) load\(\);/);
  // A held tile stays observed (disconnect only once a request started), so
  // a later visibility change may ask again — but nothing watches the clock:
  // no timer or effect in the tile can retry when the window ends.
  assert.match(tile, /isIntersecting\) && load\(\)\) io\?\.disconnect\(\);/);
  assert.ok(!/setTimeout|setInterval|\$effect/.test(tile), "no timer-driven media retry");
  // A still failure reaches the surface guard before the alive check, so a
  // media 429 pauses refresh, paging and follow too; rateLimitGuardUntil
  // (tested above) lets only a proven 429 through.
  const caught = tile.slice(tile.indexOf(".catch((e) => {"));
  assert.ok(caught.indexOf("onRateLimit(e);") < caught.indexOf("if (!alive) return;"));
  // Avatar containment in this surface only: every Avatar goes through the
  // helper, and while paused it is mounted with no image address at all.
  assert.equal((svelte.match(/<Avatar /g) ?? []).length, 2);
  assert.equal((svelte.match(/identity=\{avatarIdentity\(/g) ?? []).length, 2);
  assert.match(svelte, /rateGuarded \? \{ \.\.\.identity, avatarUri: undefined \} : identity/);
  // The residual is named, never papered over: a pre-pause avatar 429
  // cannot set the pause until the shared Avatar offers a callback.
  assert.match(svelte, /an avatar request started before/);
  assert.ok(!svelte.includes("holds\n  // every Discover request here (refresh, paging and follow)"));
});
