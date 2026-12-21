import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  channelCanEngage,
  communityCanPost,
  communityCanTakePart,
  createV3Api,
  feedPageNotice,
  isNotFound,
  normalizeChannel,
  normalizeChannelMessage,
  pollPercent,
  rarityLabel,
  storyRingLabel,
} from "../apps/web/src/lib/app/v3";
import type { Product, SessionLike } from "../apps/web/src/lib/app/api";
import { createRequestSequencer, runLatest } from "../apps/web/src/lib/app/requests";

// Every fixture below is the fd79f336 source-handler DTO, field for field
// (feeds FeedItem, audio {rooms}, creator totals, stories ringState,
// channel message, registry detail/versions/reviews/publisher row, handle
// rarity object, Gubic gameId/categories, own starter packs). Invented
// shapes are what let PR #17 pass its gates while rendering blank.

function fake(responses: Record<string, unknown>) {
  const calls: Array<{ path: string; method?: string; body?: string }> = [];
  const answer = (key: string) => {
    if (!(key in responses)) throw new Error(`unexpected ${key}`);
    const v = responses[key];
    if (v instanceof Error) throw v;
    return v;
  };
  const session: SessionLike = {
    async authedJson<T>(path: string): Promise<T> {
      calls.push({ path });
      return answer(path) as T;
    },
    async authedFetch(path, init) {
      calls.push({ path, method: init?.method, body: init?.body });
      return answer(`${init?.method} ${path}`);
    },
  };
  return { session, calls };
}
const apiError = (status: number, code: string, message: string) =>
  Object.assign(new Error(message), { status, code });

const post = (id: string, text: string) => ({
  id, kind: "text", text, audience: "public",
  author: { id: "pr1", actorId: "a1", handle: "ada", displayName: "Ada", kind: "person" },
  createdAt: "2026-12-15T10:00:00.000Z", liked: false, saved: false, reposted: false,
  likeCount: 7, reactionCount: 2, replyCount: 3, repostCount: 1, quoteCount: 0,
  edited: false, media: [], content: [],
});

test("channels use deployed list, follow, message and poll vote routes", async () => {
  const f = fake({
    "/v1/channels?filter=followed&limit=20": { items: [{ id: "c1", title: "Notes", description: "", icon: null, ownerHandle: "ada", followerCount: 3, messageCount: 2, followed: true, owned: false, version: 1, createdAt: "2026-12-15T00:00:00Z" }], nextCursor: null, hasMore: false },
    "DELETE /v1/channels/c1/follow": { channelId: "c1", followed: false, followerCount: 2 },
    "POST /v1/channels/c1/messages/m1/poll/vote": { id: "p1", messageId: "m1", question: null, options: [{ id: "a", text: "Yes", voteCount: 3 }, { id: "b", text: "No", voteCount: 1 }], closesAt: "2026-12-16T00:00:00Z", closed: false, viewerOptionId: "a", totalVotes: 4, allowVoteChanges: true },
  });
  const api = createV3Api(f.session);
  assert.equal((await api.channels("followed")).items[0].title, "Notes");
  assert.deepEqual(await api.followChannel("c1", false), { followed: false, followerCount: 2 });
  const poll = await api.voteChannel("c1", "m1", "a");
  assert.equal(pollPercent(poll!.options[0], poll!.totalVotes), 75);
  assert.equal(JSON.parse(f.calls.at(-1)!.body!).optionId, "a");
});

test("channel react reads the full message DTO, reactions nested; only followers engage", async () => {
  const f = fake({
    "POST /v1/channels/c1/messages/m1/react": {
      id: "m1", channelId: "c1", authorActorId: "a1", kind: "text", text: "Hello",
      media: null, poll: null,
      reactions: { total: 5, viewerReaction: "like", byType: { like: 5 } },
      version: 1, createdAt: "2026-12-15T10:00:00Z", updatedAt: "2026-12-15T10:00:00Z",
    },
  });
  const m = await createV3Api(f.session).reactChannel("c1", "m1", "like");
  assert.equal(m.reactionTotal, 5);
  assert.equal(m.viewerReaction, "like");
  assert.equal(m.text, "Hello");
  // Server: reacting/voting require following, and owners cannot follow
  // their own channel — an enabled owner always got FORBIDDEN.
  assert.equal(channelCanEngage(normalizeChannel({ id: "c", owned: true, followed: false })), false);
  assert.equal(channelCanEngage(normalizeChannel({ id: "c", owned: false, followed: true })), true);
  assert.equal(channelCanEngage(normalizeChannel({ id: "c", owned: false, followed: false })), false);
});

test("hidden poll counts stay hidden, never zero", () => {
  const m = normalizeChannelMessage({ id: "m", kind: "poll", text: "Q", poll: { id: "p", options: [{ id: "a", text: "A", voteCount: null }], totalVotes: null, closesAt: "x" }, reactions: { total: 0, viewerReaction: null, byType: {} } });
  assert.equal(m.poll!.options[0].voteCount, null);
  assert.equal(pollPercent(m.poll!.options[0], null), null);
});

test("feed items unwrap FeedItem payload; non-post kinds are said, not blank posts", async () => {
  const f = fake({
    "/v1/feeds/discover/items?limit=20": {
      feedId: "discover", ranking: "chrono", nextCursor: "n2", hasMore: true,
      items: [
        { kind: "post", id: "p1", rankScore: 1.5, rankedAt: "2026-12-15T10:00:00Z", payload: post("p1", "Real text") },
        { kind: "reel", id: "r1", rankScore: null, rankedAt: "2026-12-15T10:00:00Z", payload: { id: "r1", caption: "", post: post("p2", "Reel post") } },
        { kind: "news", id: "n1", rankScore: null, rankedAt: "2026-12-15T10:00:00Z", payload: { id: "n1", title: "Headline", url: "https://example.com" } },
        { kind: "live", id: "l1", rankScore: null, rankedAt: "2026-12-15T10:00:00Z", payload: { id: "l1", startedAt: "2026-12-15T10:00:00Z" } },
        { kind: "suggested-profile", id: "a9", rankScore: null, rankedAt: "2026-12-15T10:00:00Z", payload: { id: "a9", handle: "sam" } },
      ],
    },
  });
  const p = await createV3Api(f.session).feedItems("discover");
  assert.deepEqual(p.items.map((x) => [x.id, x.text, x.author.handle, x.likeCount]),
    [["p1", "Real text", "ada", 7], ["p2", "Reel post", "ada", 7]]);
  assert.deepEqual(p.skippedKinds, ["news", "live", "suggested-profile"]);
  assert.equal(p.nextCursor, "n2");
  assert.match(feedPageNotice(p), /3 items.*not posts \(news, live, suggested-profile\)/);
});

test("topic Local without a location says no-location, not an empty list", async () => {
  const f = fake({
    "/v1/topics/local/items?limit=20": {
      items: [], nextCursor: null, hasMore: false, feedId: "topic:local", ranking: "chrono",
      topicFeed: { slug: "local", title: "Local", description: "", icon: null, kind: "local", tags: [], requiresLocation: true, sortOrder: 2 },
      unavailableReason: "no-location",
    },
  });
  const p = await createV3Api(f.session).topicItems("local");
  assert.equal(p.unavailableReason, "no-location");
  assert.match(feedPageNotice(p), /needs a location/);
});

const room = (id: string, status: string) => ({
  id, title: `Room ${id}`, description: "", status,
  host: { id: "a1", handle: "ada", displayName: "Ada", avatarUrl: null, role: "host", state: "joined", handRaised: false, mutedByHost: false, joinedAt: null, leftAt: null },
  coHosts: [], speakers: [], speakerCount: 1, listenerCount: 4,
  scheduledAt: status === "scheduled" ? "2026-12-16T18:00:00Z" : null,
  startedAt: status === "live" ? "2026-12-15T18:00:00Z" : null, endedAt: null,
  recordingEnabled: false, viewerRole: null, version: 1,
  createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
});

test("audio rooms read {rooms} per status, gated on capabilities", async () => {
  const off = fake({ "/v1/audio-rooms/capabilities": { capabilities: { enabled: false, maxSpeakers: 13, maxCoHosts: 2, recording: true } } });
  const disabled = await createV3Api(off.session).audioRooms();
  assert.equal(disabled.enabled, false);
  assert.equal(off.calls.length, 1, "no list call while disabled");

  const f = fake({
    "/v1/audio-rooms/capabilities": { capabilities: { enabled: true, maxSpeakers: 13, maxCoHosts: 2, recording: true } },
    "/v1/audio-rooms?status=live&limit=30": { rooms: [room("r1", "live")], nextCursor: "c2" },
    "/v1/audio-rooms?status=scheduled&limit=30": apiError(500, "SERVER_ERROR", "boom"),
  });
  const r = await createV3Api(f.session).audioRooms();
  assert.equal(r.live.items[0].hostHandle, "ada");
  assert.equal(r.live.items[0].listenerCount, 4);
  assert.equal(r.live.nextCursor, "c2");
  assert.ok(r.scheduledError instanceof Error, "a failure is not an empty scheduled list");
});

test("creator insights render totals; untracked view days are null, impressions not tracked", async () => {
  const day = (date: string, views: number) => ({
    date, likes: 1, reactions: 0, comments: 0, shares: 0, saves: 0, newFollowers: 0,
    posts: 0, storyViews: 0, postViews: views, profileViews: views, reach: views,
  });
  const f = fake({
    "/v1/creator/insights?days=28": {
      days: 28, generatedAt: "2026-12-15T20:00:00Z",
      totals: { likes: 12, reactions: 3, comments: 4, shares: 1, saves: 2, newFollowers: 5, posts: 6, storyViews: 7, postViews: 9, profileViews: 9, reach: 9, followers: 40 },
      viewTrackingSince: "2026-12-14",
      series: [day("2026-12-13", 0), day("2026-12-14", 9)],
      topPosts: [{ postId: "p1", kind: "text", excerpt: "Best", createdAt: "2026-12-14T00:00:00Z", likes: 12, reactions: 3, replies: 4, reposts: 1, shares: 1, saves: 2, views: 9 }],
      notTracked: ["impressions"],
    },
  });
  const c = await createV3Api(f.session).creator();
  assert.equal(c.totals.likes, 12);
  assert.equal(c.totals.followers, 40);
  assert.equal(c.series[0].postViews, null, "before tracking: untracked, not zero");
  assert.equal(c.series[0].likes, 1);
  assert.equal(c.series[1].postViews, 9);
  assert.deepEqual(c.notTracked, ["impressions"]);
  assert.equal(c.topPosts[0].excerpt, "Best");
});

test("stories map ringState exactly and drop the add: owner entry", async () => {
  const entry = (groupId: string, ringState: string, itemCount: number, unviewedCount: number, isOwner = false) => ({
    groupId, ownerActorId: "a1", ownerProfileId: "pr1", displayName: "Ada", handle: "ada",
    avatarUrl: null, ringState, itemCount, unviewedCount,
    expiresAt: "2026-12-16T00:00:00Z", isOwner,
  });
  const f = fake({
    "/v1/stories/rail": { items: [
      entry("add:me", "owner", 0, 0, true),
      entry("g1", "viewed", 2, 0),
      entry("g2", "partial", 3, 1),
      entry("g3", "unviewed", 1, 1),
    ] },
  });
  const s = await createV3Api(f.session).stories();
  assert.deepEqual(s.map((x) => x.id), ["g1", "g2", "g3"]);
  assert.deepEqual(s.map(storyRingLabel), ["Seen", "1 still to see", "New"]);
});

const summary: Product = {
  moduleId: "vault-notes", productKind: "module", name: "Vault Notes",
  description: "Notes", publisherName: "modula", latestVersion: "2.1.0",
  trustLevel: "firstParty", status: "published", installable: true, platforms: ["ios"],
};
const detailDto = {
  registryReleaseId: "rel1",
  // MPS projection only — deliberately not a catalogue summary.
  product: { productStandard: "1.0", identity: { id: "vault-notes" } },
  presentation: null, registryTrust: {},
  moduleId: "vault-notes", productKind: "module", name: "Vault Notes",
  description: "Notes, in detail",
  publisher: { publisherId: "modula-pub", displayName: "modula" },
  latestVersion: "2.1.0", latestStableVersion: "2.1.0",
  newestPublishedVersion: "2.1.0", newestPublishedChannel: "stable",
  releaseChannel: "stable", status: "published", trust: "firstParty",
  license: "firstParty",
  compatibility: { minimumGreenfieldVersion: "1.0.0", minimumModulaHostVersion: "1.0.0", protocolVersions: ["1"], platforms: ["ios", "web"] },
  contributions: {},
  permissions: [{ permission: "storage:own", reason: "Keep your notes", risk: "low" }],
  installability: { moduleId: "vault-notes", release: { version: "2.1.0", releaseId: "rel1" }, status: "available", reasonCode: "module.available", reason: "Available" },
  dependencies: [],
};

test("product detail is the top level, never the MPS projection; exact versions/reviews/publisher", async () => {
  const f = fake({
    "/v1/registry/products/vault-notes": detailDto,
    "/v1/registry/modules/vault-notes/versions": [
      { releaseId: "rel1", extensionId: null, moduleId: "vault-notes", version: "2.1.0", publisherId: "modula-pub", releaseState: "published", releaseChannel: "stable", manifest: {}, licenseStatus: "firstParty", trustLevel: "firstParty", publishedAt: "2026-12-01T00:00:00Z" },
    ],
    "/v1/registry/modules/vault-notes/reviews?limit=20": {
      reviews: [{ reviewId: "rv1", moduleId: "vault-notes", version: "2.1.0", rating: 5, reviewText: "Lovely", authorHandle: "sam", isOwnReview: false, createdAt: "2026-12-02T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z" }],
      aggregates: { count: 1, average: 5, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 } },
      nextCursor: null,
    },
    "/v1/registry/publishers/modula-pub": {
      publisher_id: "modula-pub", display_name: "modula", website: null,
      status: "verified", trust_level: "firstParty",
      created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      verified_at: "2026-01-01T00:00:00Z", suspended_at: null, revoked_at: null,
    },
  });
  const d = await createV3Api(f.session).productDetail(summary);
  assert.equal(d.product.name, "Vault Notes");
  assert.equal(d.product.trustLevel, "firstParty", "trust, not a downgrade");
  assert.equal(d.product.installable, true, "installability available");
  assert.equal(d.product.publisherName, "modula");
  assert.deepEqual(d.platforms, ["ios", "web"]);
  assert.deepEqual(d.permissions, [{ permission: "storage:own", reason: "Keep your notes", risk: "low" }]);
  assert.deepEqual(d.versions.map((v) => [v.version, v.releaseChannel, v.releaseState]),
    [["2.1.0", "stable", "published"]]);
  assert.equal(d.reviews[0].reviewText, "Lovely");
  assert.deepEqual(d.reviewAggregates, { count: 1, average: 5 });
  assert.equal(d.publisher?.displayName, "modula");
  assert.equal(d.publisher?.trustLevel, "firstParty");
});

test("product detail partial failures are errors, never false empties; planned has no reviews call", async () => {
  const f = fake({
    "/v1/registry/products/vault-notes": detailDto,
    "/v1/registry/modules/vault-notes/versions": apiError(500, "SERVER_ERROR", "versions down"),
    "/v1/registry/modules/vault-notes/reviews?limit=20": apiError(500, "SERVER_ERROR", "reviews down"),
    "/v1/registry/publishers/modula-pub": apiError(404, "NOT_FOUND", "Publisher not found"),
  });
  const d = await createV3Api(f.session).productDetail(summary);
  assert.ok(d.versionsError instanceof Error);
  assert.ok(d.reviewsError instanceof Error);
  assert.ok(d.publisherError instanceof Error);
  assert.equal(d.product.name, "Vault Notes", "the detail itself still renders");

  const planned = fake({
    "/v1/registry/products/soon": {
      moduleId: "soon", productKind: "module", name: "Soon", description: "",
      publisher: { publisherId: "modula", displayName: "modula" },
      latestVersion: null, status: "planned", trust: "firstParty", license: "unknown",
      compatibility: {}, contributions: {}, dependencies: [],
      installability: { moduleId: "soon", release: null, status: "coming_soon", reasonCode: "module.coming_soon", reason: "Coming Soon" },
    },
    "/v1/registry/modules/soon/versions": [],
    "/v1/registry/publishers/modula": apiError(404, "NOT_FOUND", "Publisher not found"),
  });
  const p = await createV3Api(planned.session).productDetail({ ...summary, moduleId: "soon", name: "Soon", latestVersion: null, status: "planned", installable: false, platforms: [] });
  assert.equal(p.reviewsUnavailable, true);
  assert.equal(p.installabilityStatus, "coming_soon");
  assert.ok(!planned.calls.some((c) => c.path.includes("/reviews")));
});

test("handle rarity is the tier/score/factors object; check stays a POST", async () => {
  const rarity = {
    tier: "rare", score: 54, rarityVersion: 1,
    factors: [{ code: "length", points: 46 }, { code: "letters_only", points: 8 }],
  };
  const f = fake({
    "POST /v1/handles/check": { handle: "adaaaa", status: "available", rarity, watching: false },
    "/v1/me/handle-watchlist": { items: [{ handle: "adaaaa", status: "available", rarity, watching: true, addedAt: "2026-12-15T00:00:00Z" }, { handle: "taken", status: "claimed", rarity: null, watching: true, addedAt: "2026-12-15T00:00:00Z" }] },
  });
  const api = createV3Api(f.session);
  const r = await api.checkHandle("@adaaaa");
  assert.deepEqual(r.rarity, rarity);
  assert.equal(rarityLabel(r.rarity!), "rare · score 54 (rarity v1)");
  assert.ok(!f.calls[0].path.includes("adaaaa"));
  const w = await api.watchlist();
  assert.equal(w[0].rarity?.tier, "rare");
  assert.equal(w[1].rarity, null, "other people's names are not graded");
});

test("Gubic: capability-gated, gameId games and {category, gameCount} categories", async () => {
  const unregistered = fake({ "/v1/gubic/capabilities": apiError(404, "NOT_FOUND", "not found") });
  assert.equal((await createV3Api(unregistered.session).gubic()).enabled, false);
  assert.equal(unregistered.calls.length, 1);

  const caps = (available: boolean) => ({
    schemaVersion: 1, tier: "core", purchase: { enabled: false, reason: "premium_purchase_disabled" },
    capabilities: [{ id: "gubic_play", available, value: null, minimumRank: 0, reason: available ? "free_feature" : "future_feature_disabled" }],
  });
  const off = fake({ "/v1/gubic/capabilities": caps(false) });
  assert.equal((await createV3Api(off.session).gubic()).enabled, false);
  assert.equal(off.calls.length, 1, "no catalogue call while gubic_play is off");

  const f = fake({
    "/v1/gubic/capabilities": caps(true),
    "/v1/gubic/games?limit=50": {
      items: [{
        gameId: "reed", title: "Reed", description: "A game",
        publisher: { publisherId: "p1", displayName: "Maker", verified: true },
        origin: "independent-publisher", genre: "puzzle", categories: ["cosy"],
        runtime: { category: "native", engine: null, engineVersion: null, runtimePackageId: null, streamed: false },
        release: { releaseId: "r1", version: "1.0.0", channel: "stable", publishedAt: null },
        availability: "available", publicationStatus: "published", featured: false,
      }],
      nextCursor: null,
    },
    "/v1/gubic/categories": { items: [{ category: "cosy", gameCount: 1 }] },
  });
  const g = await createV3Api(f.session).gubic();
  assert.equal(g.enabled, true);
  assert.deepEqual(g.games.map((x) => [x.gameId, x.title, x.publisherName]), [["reed", "Reed", "Maker"]]);
  assert.deepEqual(g.categories, [{ category: "cosy", gameCount: 1 }]);
});

test("starter packs are the caller's own bare array; follow answers its summary", async () => {
  const f = fake({
    "/v1/starter-packs": [{
      id: "pack1", title: "Makers", description: "", icon: null,
      ownerAccountId: "me", ownerHandle: "ada", memberCount: 2, feedCount: 1,
      followerCount: 0, followed: false, shareUrl: "https://api.modula.digital/v1/starter-packs/pack1",
      createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
    }],
    "POST /v1/starter-packs/pack1/follow": {
      packId: "pack1", followed: true, followerCount: 1,
      members: [{ actorId: "a2", handle: "sam", status: "followed" }],
      feeds: [],
      summary: { followed: 1, pending: 0, alreadyFollowing: 1, skipped: 0, feedsFollowed: 1, feedsAlreadyFollowing: 0 },
    },
  });
  const api = createV3Api(f.session);
  const packs = await api.starterPacks();
  assert.equal(packs[0].title, "Makers");
  assert.equal(packs[0].count, 2);
  const r = await api.followStarterPack("pack1");
  assert.equal(r.followed, true);
  assert.equal(r.summary.alreadyFollowing, 1);
  assert.equal(r.summary.feedsFollowed, 1);
});

test("identity views and saved use server routes; private likes 404 is recognisable", async () => {
  const f = fake({ "/v1/profiles/ada/posts?limit=20&view=photos&sort=most-liked": { items: [], nextCursor: null, hasMore: false, applied: { view: "photos", sort: "most-liked" } }, "/v1/saves?limit=20": { items: [], nextCursor: null, hasMore: false } });
  const api = createV3Api(f.session);
  await api.identityPage("ada", "posts", null, "photos", "most-liked");
  await api.identityPage("ada", "saved");
  assert.equal(f.calls.length, 2);
  assert.equal(isNotFound(apiError(404, "NOT_FOUND", "Profile not found")), true);
  assert.equal(isNotFound(apiError(500, "SERVER_ERROR", "x")), false);
});

const src = (x: string) =>
  readFileSync(new URL(`../apps/web/src/lib/app/${x}`, import.meta.url), "utf8");

test("no Board console, no fake chat/payment/install-run or html sink", () => {
  const all = ["v3.ts", "Surfaces.svelte", "Hub.svelte", "Shell.svelte", "workspace.ts"].map(src).join("\n");
  assert.ok(!all.includes("{@html"));
  assert.ok(!/\/v1\/(conversations|e2ee|commerce|creator\/payouts|board)/.test(all));
  assert.ok(!/"board"/.test(all), "Board is queued until widgets can run on web");
  assert.ok(!/\/install["'`]/.test(all));
});

test("identity tabs have their own generation and load more; pending community is labelled", () => {
  const shell = src("Shell.svelte");
  assert.match(shell, /identityTabRequests\.begin\(\)/);
  assert.match(shell, /loadMoreIdentityTab/);
  assert.match(shell, /private or unavailable/);
  const surfaces = src("Surfaces.svelte");
  assert.match(surfaces, /Withdraw request/);
  assert.match(surfaces, /My Starter Packs/);
  assert.ok(!/view==="rooms"\?undefined/.test(surfaces), "no inert room button");
});

test("liquid picker and theme-matched blur are present", () => {
  const shell = src("Shell.svelte");
  const css = src("shell.css");
  // B1 mount: the picker moved into CentreHead; Shell must mount it.
  assert.match(shell, /<CentreHead/);
  assert.match(src("CentreHead.svelte"), /liquid-picker/);
  assert.match(css, /var\(--chrome\)/);
  assert.match(css, /overscroll-behavior:contain/);
});

// --- Collection items / drafts cursor pages (PR #17 re-review residuals) ---
// Deployed fd79f336: app/register-collections-drafts-routes.ts pageQuery
// (limit 1-50, cursor) + transport/pagination.ts toCursorPage
// {items, nextCursor, hasMore}. Items page by `${position}|${id}`
// (domains/collections/service.ts listItems/itemDto, post nullable with
// `available`), drafts by `${updatedAt}|${id}` (domains/drafts/service.ts
// list/toDto). The first 50 must never pass as the whole list.

test("collection items keep the cursor, count unavailable items, and page on", async () => {
  const item = (id: string, position: number, p: unknown) => ({
    id, collectionId: "col1", postId: `post-${id}`, position,
    available: p !== null, post: p, version: 1,
    addedAt: "2026-12-15T09:00:00.000Z", updatedAt: "2026-12-15T09:00:00.000Z",
  });
  const f = fake({
    "/v1/me/collections/col1/items?limit=50": {
      items: [item("i49", 48, null), item("i50", 49, { ...post("p50", "Fiftieth"), saved: true })],
      nextCursor: "49|i50", hasMore: true,
    },
    "/v1/me/collections/col1/items?limit=50&cursor=49%7Ci50": {
      items: [item("i51", 50, { ...post("p51", "Fifty-first"), saved: true })],
      nextCursor: null, hasMore: false,
    },
  });
  const api = createV3Api(f.session);
  const first = await api.collectionItems("col1");
  assert.deepEqual(first.items.map((x) => [x.id, x.text]), [["p50", "Fiftieth"]]);
  assert.equal(first.unavailableItems, 1, "an unavailable item is counted, not dropped silently");
  assert.equal(first.nextCursor, "49|i50");
  assert.equal(first.hasMore, true);
  const second = await api.collectionItems("col1", first.nextCursor);
  assert.deepEqual(second.items.map((x) => x.id), ["p51"]);
  assert.equal(second.unavailableItems, 0);
  assert.equal(second.nextCursor, null);
  assert.equal(second.hasMore, false);
  assert.equal(f.calls.at(-1)!.path, "/v1/me/collections/col1/items?limit=50&cursor=49%7Ci50");
});

test("drafts keep the cursor and page on with the server cursor exactly", async () => {
  const draft = (id: string, text: string, updatedAt: string) => ({
    id, idempotencyKey: null, text, feed: "following", audience: "public",
    replyPermission: "everyone", content: [], publishToAtproto: false,
    state: "editing", publishedPostId: null, version: 2,
    createdAt: "2026-12-14T09:00:00.000Z", updatedAt,
  });
  const f = fake({
    "/v1/me/drafts?limit=50": {
      items: [draft("d50", "Fiftieth draft", "2026-12-15T10:00:00.000Z")],
      nextCursor: "2026-12-15T10:00:00.000Z|d50", hasMore: true,
    },
    "/v1/me/drafts?limit=50&cursor=2026-12-15T10%3A00%3A00.000Z%7Cd50": {
      items: [draft("d51", "Older draft", "2026-12-15T09:00:00.000Z")],
      nextCursor: null, hasMore: false,
    },
  });
  const api = createV3Api(f.session);
  const first = await api.drafts();
  assert.deepEqual(first.items.map((x) => [x.id, x.text, x.state, x.version]),
    [["d50", "Fiftieth draft", "editing", 2]]);
  assert.equal(first.nextCursor, "2026-12-15T10:00:00.000Z|d50");
  assert.equal(first.hasMore, true);
  const second = await api.drafts(first.nextCursor);
  assert.deepEqual(second.items.map((x) => x.id), ["d51"]);
  assert.equal(second.nextCursor, null);
  assert.equal(second.hasMore, false);
});

test("a failed collection or draft page rejects, never an empty list", async () => {
  const f = fake({
    "/v1/me/collections/col1/items?limit=50&cursor=49%7Ci50":
      apiError(500, "SERVER_ERROR", "Unable to list collection items"),
    "/v1/me/drafts?limit=50": apiError(500, "SERVER_ERROR", "Unable to list drafts"),
  });
  const api = createV3Api(f.session);
  await assert.rejects(() => api.collectionItems("col1", "49|i50"), /Unable to list collection items/);
  await assert.rejects(() => api.drafts(), /Unable to list drafts/);
});

test("topic location wording says identity, not profile", async () => {
  // domains/discovery/topic-feeds.ts toDto; GET /v1/topics answers {items}.
  const f = fake({
    "/v1/topics": { items: [{
      slug: "local", title: "Local", description: "", icon: null, kind: "local",
      tags: [], requiresLocation: true, sortOrder: 2,
    }] },
  });
  const topics = await createV3Api(f.session).topics();
  assert.match(topics[0].meta, /needs your identity location/);
  assert.ok(!/profile/.test(topics[0].meta));
});

test("surfaces sequence requests and continue collection and draft cursors", () => {
  const surfaces = src("Surfaces.svelte");
  assert.match(surfaces, /createRequestSequencer\(\)/);
  assert.match(surfaces, /surfaceRequests\.begin\(\)/);
  assert.match(surfaces, /surfaceRequests\.capture\(\)/);
  assert.match(surfaces, /v3\.collectionItems\(selected\.id,cur\)/);
  assert.match(surfaces, /v3\.drafts\(cur\)/);
  assert.match(surfaces, /Load more drafts/);
  assert.match(surfaces, /detailError/, "a failed detail load is an error, not an empty list");
  assert.match(surfaces, /unavailableCollectionItems/);
});

// --- Sequencing races (PR #17 review 6360308925) ---
// 1. Create channel/community called the busy-guarded opener inside act(),
//    which had already set busy, so a successful create silently no-oped.
// 2. Hub detail had no generation at all: a slow product A could land
//    after B and overwrite it (and clear busy early); checkHandle had no
//    busy guard on submit.

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test("runLatest: a slow earlier response never overwrites the later pick", async () => {
  const sequencer = createRequestSequencer();
  const slowA = deferred<string>();
  // The Hub detail pattern end to end: pick A, then B while A is in flight.
  let detail: string | null = null;
  let detailBusy = false;
  const open = async (work: () => Promise<string>) => {
    detail = null; detailBusy = true;
    let stale = false;
    try {
      const result = await runLatest(sequencer, work);
      stale = result.stale;
      if (!result.stale) detail = result.value;
    } finally { if (!stale) detailBusy = false; }
  };
  const a = open(() => slowA.promise);
  await open(async () => "B");
  assert.equal(detail, "B");
  assert.equal(detailBusy, false);
  slowA.resolve("A");
  await a;
  assert.equal(detail, "B", "slow A landing last must not overwrite B");
});

test("runLatest: a staled failure is swallowed, a current one throws", async () => {
  const sequencer = createRequestSequencer();
  const slowA = deferred<string>();
  const a = runLatest(sequencer, () => slowA.promise);
  assert.deepEqual(await runLatest(sequencer, async () => "B"), { stale: false, value: "B" });
  slowA.reject(new Error("A failed late"));
  assert.deepEqual(await a, { stale: true }, "a staled error never reports over the current view");
  await assert.rejects(
    runLatest(sequencer, async () => { throw new Error("current failure"); }),
    /current failure/,
  );
});

test("create opens only after act clears busy; Hub detail and handle check are guarded", () => {
  const surfaces = src("Surfaces.svelte");
  // act() hands the created record back instead of swallowing it.
  assert.match(surfaces, /async function act<T>\(/);
  assert.match(surfaces, /return await fn\(\)/);
  // No create callback may call a busy-guarded opener from inside act().
  for (const line of surfaces.split("\n")) {
    if (line.includes('act("create"')) {
      assert.ok(!/openChannel|openCommunity/.test(line), `opener inside act: ${line}`);
    }
  }
  // B13: opening names the object in the hash, still after act() cleared busy.
  assert.equal(surfaces.match(/if\(created\)openHash\(created\.id\)/g)?.length, 2);
  assert.match(surfaces, /onsubmit=\{createChannelAndOpen\}/);
  assert.match(surfaces, /onsubmit=\{createCommunityAndOpen\}/);
  assert.equal(surfaces.match(/disabled=\{!!busy\}>Create<\/button>/g)?.length, 2);

  const hub = src("Hub.svelte");
  assert.match(hub, /runLatest\(detailRequests, \(\) => v3\.productDetail\(product\)\)/);
  assert.match(hub, /if \(!result\.stale\) detail = result\.value/);
  assert.match(hub, /if \(!stale\) detailBusy = false/, "a staled detail never clears the loading state");
  assert.match(hub, /\{#if detailBusy && !detail\}/);
  assert.match(hub, /async function checkHandle[\s\S]*?if \(busy\) return;/);
  assert.ok(!/catch\(e\)\{detailError/.test(hub), "catalogue paging keeps its own error");
});

// --- B13 social depth, contract-shaped from fd79f336 handlers --------------
// register-communities-routes.ts + communities/service.ts, channels/
// service.ts, register-native-endpoint-routes.ts (reel detail),
// stories/service.ts StoryGroupDto, audio-rooms roomDto/{room},
// feeds/service.ts like/follow states, topic-feeds.ts, starter-packs DTO.

test("community members, events and polls read the deployed DTOs; hidden stays hidden", async () => {
  const event = { id: "e1", communityId: "k1", creatorActorId: "a1", title: "Walk", description: "",
    startsAt: "2026-12-20T10:00:00.000Z", endsAt: "2026-12-20T12:00:00.000Z", timezone: "Europe/London",
    location: { type: "inPerson", name: null, onlineUrl: null }, coverAttachmentId: null, coverUrl: null,
    capacity: null, status: "scheduled", goingCount: 2, interestedCount: 5, viewerResponse: null,
    version: 1, createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z" };
  const poll = { id: "p1", communityId: "k1", creatorActorId: "a1", question: "When?",
    options: [{ id: "o1", position: 0, text: "Sat", voteCount: null }, { id: "o2", position: 1, text: "Sun", voteCount: null }],
    closesAt: "2026-12-18T00:00:00Z", allowVoteChanges: false, resultsVisibility: "afterVote",
    status: "open", closed: false, viewerOptionId: null, totalVotes: null, version: 1,
    createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z" };
  const f = fake({
    "/v1/communities/k1/members?limit=20": { items: [{ communityId: "k1", actorId: "a1", role: "owner", status: "active", joinedAt: "2026-12-01T00:00:00Z", profile: { id: "pr1", actorId: "a1", handle: "ada", displayName: "Ada", kind: "person" } }], nextCursor: "c2", hasMore: true },
    "/v1/communities/k1/events?limit=20": { items: [event], nextCursor: null, hasMore: false },
    "PUT /v1/communities/k1/events/e1/response": { event: { ...event, viewerResponse: "going", goingCount: 3 } },
    "/v1/communities/k1/polls?limit=20": { items: [poll], nextCursor: null, hasMore: false },
    "PUT /v1/communities/k1/polls/p1/vote": { poll: { ...poll, viewerOptionId: "o1", totalVotes: 4, options: poll.options.map((o, i) => ({ ...o, voteCount: i ? 1 : 3 })) } },
    "POST /v1/communities/k1/posts": { item: { communityId: "k1", moderationState: "visible", featuredAt: null, post: post("x1", "Hello") } },
  });
  const api = createV3Api(f.session);
  const members = await api.communityMembers("k1");
  assert.equal(members.items[0].identity.handle, "ada");
  assert.equal(members.items[0].role, "owner");
  assert.equal(members.nextCursor, "c2");
  const events = await api.communityEvents("k1");
  assert.equal(events.items[0].locationName, null, "non-member location stays withheld");
  assert.equal(events.items[0].timezone, "Europe/London");
  assert.equal((await api.respondCommunityEvent("k1", "e1", "going")).viewerResponse, "going");
  assert.deepEqual(JSON.parse(f.calls.at(-1)!.body!), { response: "going" });
  const polls = await api.communityPolls("k1");
  assert.equal(polls.items[0].totalVotes, null, "hidden counts are never zero");
  const voted = await api.voteCommunityPoll("k1", "p1", "o1");
  assert.equal(voted!.viewerOptionId, "o1");
  assert.equal((await api.postCommunity("k1", " Hello ", "key-1")).id, "x1");
  assert.deepEqual(JSON.parse(f.calls.at(-1)!.body!), { text: "Hello", idempotencyKey: "key-1" });
});

test("community taking part mirrors requireActiveMembership and postingPolicy", () => {
  const base = { id: "k", name: "K", description: "", category: "", visibility: "public",
    memberCount: 1, membership: "active", viewerRole: "member", version: 1,
    membershipPolicy: "open", postingPolicy: "members" };
  assert.equal(communityCanTakePart(base), true);
  assert.equal(communityCanTakePart({ ...base, viewerRole: "restricted" }), false);
  assert.equal(communityCanTakePart({ ...base, membership: "pending", viewerRole: null }), false);
  assert.equal(communityCanPost({ ...base, postingPolicy: "moderators" }), false);
  assert.equal(communityCanPost({ ...base, postingPolicy: "moderators", viewerRole: "moderator" }), true);
});

test("community create sends the chosen policies, private is not discoverable", async () => {
  const f = fake({ "POST /v1/communities": { community: { id: "k9", slug: "k", name: "K", description: "", category: "General", visibility: "private", discoverable: false, featured: false, memberCount: 1, membership: "active", viewerRole: "owner", recentActivityAt: "2026-12-15T00:00:00Z", artwork: {}, version: 1, membershipPolicy: "approval", postingPolicy: "moderators" } } });
  const c = await createV3Api(f.session).createCommunity("K", "General", "", { visibility: "private", membershipPolicy: "approval", postingPolicy: "moderators" });
  assert.equal(c.postingPolicy, "moderators");
  const body = JSON.parse(f.calls.at(-1)!.body!);
  assert.equal(body.discoverable, false);
  assert.equal(body.visibility, "private");
});

test("channel edit carries expectedVersion; message delete is the deployed route", async () => {
  const chan = { id: "c1", title: "New", description: "D", icon: null, ownerHandle: "ada", followerCount: 1, messageCount: 1, followed: false, owned: true, version: 3, createdAt: "2026-12-15T00:00:00Z" };
  const f = fake({
    "PATCH /v1/channels/c1": chan,
    "DELETE /v1/channels/c1/messages/m1": { messageId: "m1", deleted: true },
  });
  const api = createV3Api(f.session);
  assert.equal((await api.updateChannel({ ...chan, version: 2 }, " New ", "D")).version, 3);
  assert.deepEqual(JSON.parse(f.calls.at(-1)!.body!), { title: "New", description: "D", expectedVersion: 2 });
  await api.deleteChannelMessage("c1", "m1");
});

test("reel scope and detail, story group, room detail read deployed shapes", async () => {
  const reel = { id: "r1", caption: "Clip", author: { id: "pr1", actorId: "a1", handle: "ada", displayName: "Ada", kind: "person" }, post: post("x2", "Clip"), likeCount: 4, replyCount: 1 };
  const roomDto = { id: "rm1", title: "Tea", description: "", status: "live",
    host: { id: "a1", handle: "ada", displayName: "Ada", avatarUrl: null, role: "host", state: "joined" },
    coHosts: [], speakers: [{ id: "a2", handle: "bo", displayName: "Bo", avatarUrl: null, role: "speaker", state: "joined", handRaised: false, mutedByHost: false, joinedAt: null, leftAt: null }],
    speakerCount: 2, listenerCount: 7, scheduledAt: null, startedAt: "2026-12-15T20:00:00Z", endedAt: null,
    recordingEnabled: false, viewerRole: null, version: 1, createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z" };
  const f = fake({
    "/v1/reels?scope=following": [reel],
    "/v1/reels/r1": reel,
    "/v1/stories/g1": { groupId: "g1", ownerActorId: "a1", ownerProfileId: "pr1", displayName: "Ada", handle: "ada", avatarUrl: null, visibility: "public", expiresAt: "2026-12-16T00:00:00Z", isOwner: false,
      items: [{ itemId: "i1", groupId: "g1", mediaKind: "image", mediaUrl: "https://api.modula.digital/v1/media/stories/x.jpg", caption: "Hi", effectId: null, status: "ready", durationMs: null, viewed: false, createdAt: "2026-12-15T20:00:00Z", stickers: [], music: null, editedAt: null, viewerReaction: null }] },
    "POST /v1/stories/items/i1/viewed": { ok: true },
    "/v1/audio-rooms/rm1": { room: roomDto },
  });
  const api = createV3Api(f.session);
  assert.equal((await api.reels("following"))[0].id, "r1");
  assert.equal((await api.reel("r1")).post!.id, "x2");
  const g = await api.storyGroup("g1");
  assert.equal(g.items[0].status, "ready");
  assert.equal(g.items[0].viewed, false);
  await api.markStoryViewed("i1");
  const room = await api.audioRoom("rm1");
  assert.deepEqual(room.speakers.map((x) => x.handle), ["bo"]);
  assert.equal(room.viewerRole, null);
});

test("feed like/follow states, topic tags and pack feeds are real", async () => {
  const feed = { id: "f1", title: "Custom", description: "", icon: null, kind: "custom", author: "ada", likeCount: 3, liked: true, installCount: null, followerCount: 9, followed: false, pinned: false, installed: true };
  const f = fake({
    "/v1/feeds/f1": { ...feed, ranking: "chrono", definition: {}, ownerAccountId: "x", ownerHandle: "ada", createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z" },
    "DELETE /v1/feeds/f1/like": { feedId: "f1", liked: false, likeCount: 2 },
    "POST /v1/feeds/f1/follow": { feedId: "f1", followed: true, followerCount: 10 },
    "/v1/topics/stem": { slug: "stem", title: "STEM", description: "", icon: null, kind: "hashtag", tags: ["science"], requiresLocation: false, sortOrder: 1 },
    "/v1/starter-packs/pk1": { id: "pk1", title: "Pack", description: "", icon: null, ownerAccountId: "x", ownerHandle: "ada", members: [], feeds: [feed], memberCount: 0, feedCount: 1, followerCount: 0, followed: false, shareUrl: "https://api.modula.digital/v1/starter-packs/pk1", createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z" },
  });
  const api = createV3Api(f.session);
  const detail = await api.feed("f1");
  assert.equal(detail.followerCount, 9);
  assert.deepEqual(await api.likeFeed("f1", false), { liked: false, likeCount: 2 });
  assert.deepEqual(await api.followFeed("f1", true), { followed: true, followerCount: 10 });
  assert.deepEqual((await api.topic("stem")).tags, ["science"]);
  assert.equal((await api.starterPack("pk1")).feeds[0].id, "f1");
});

test("Surfaces honour hash ids, open posts, and invent no join or view", () => {
  const s = src("Surfaces.svelte");
  assert.match(s, /params\.id/);
  assert.match(s, /hashFor\(view,\{id\}\)/);
  assert.ok((s.match(/onOpen=\{onPost\}/g)?.length ?? 0) >= 3);
  assert.ok(!/recordView|watchMs|audio-rooms\/.*join|Join room/.test(s));
  assert.match(s, /markStoryViewed/, "viewed only from the shown-media callback");
  assert.ok(!/\{@html\}|innerHTML|localStorage|sessionStorage/.test(s));
});
