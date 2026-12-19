import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createLibraryApi, normalizeRecap, recapCard, reportStatusLabel,
} from "../apps/web/src/lib/app/domains/library/library";
import type { SessionLike } from "../apps/web/src/lib/app/api";

// Fixtures are the deployed fd79f336 DTOs: registry summary, module
// update feed entry, module review, hashtag FeedPage + metadata, GoalDto,
// DailyDigest, YearRecapDto and mapReport. Invented shapes are what let
// PR #17 pass while rendering blank.
function fake(responses: Record<string, unknown>) {
  const calls: Array<{ path: string; method?: string; body?: string }> = [];
  const answer = (key: string) => {
    if (!(key in responses)) throw new Error(`unexpected ${key}`);
    const v = responses[key];
    if (v instanceof Error) throw v;
    return v;
  };
  const session: SessionLike = {
    async authedJson<T>(path: string): Promise<T> { calls.push({ path }); return answer(path) as T; },
    async authedFetch(path, init) {
      calls.push({ path, method: init?.method, body: init?.body });
      return answer(`${init?.method} ${path}`);
    },
  };
  return { session, calls };
}
const product = {
  moduleId: "vault-notes", productKind: "module", name: "Vault Notes",
  description: "Notes", publisherId: "modula", publisherName: "modula",
  latestVersion: "2.1.0", trustLevel: "firstParty", status: "published",
  installable: true, platforms: ["ios"], monetisation: { mode: "free" },
};
const post = {
  id: "p1", kind: "text", text: "#photo walk", audience: "public",
  author: { id: "pr1", actorId: "a1", handle: "ada", displayName: "Ada", kind: "person" },
  createdAt: "2026-12-15T10:00:00.000Z", liked: false, saved: false, reposted: false,
  likeCount: 1, reactionCount: 0, replyCount: 0, repostCount: 0, quoteCount: 0,
  edited: false, media: [], content: [],
};
const goal = {
  id: "g1", idempotencyKey: null, title: "Walk", unit: "km", targetAmount: 100,
  currentAmount: 25, progressPercent: 25, progressUpdatedAt: "2026-12-15T10:00:00Z",
  deadlineAt: null, status: "active", completedAt: null, streakCurrentDays: 2,
  progressDays: 9, streakLongestDays: 4, version: 3,
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-15T10:00:00Z",
};

test("Hub search is server q + kind with cursor, never a loaded-page filter", async () => {
  const f = fake({
    "/v1/registry/products?productKind=module&q=vault+notes&limit=50":
      { items: [product], nextCursor: "c2" },
    "/v1/registry/products?productKind=module&q=vault+notes&limit=50&cursor=c2":
      { items: [], nextCursor: null },
  });
  const lib = createLibraryApi(f.session);
  const p = await lib.hubSearch(" vault notes ", "module");
  assert.equal(p.items[0].name, "Vault Notes");
  assert.equal(p.nextCursor, "c2");
  assert.equal((await lib.hubSearch("vault notes", "module", p.nextCursor)).items.length, 0);
  // No trust/platform filter is sent: the handler does not apply either
  // to catalogue placeholders.
  assert.ok(f.calls.every((c) => !/trust=|platform=/.test(c.path)));
});

test("update feed keeps releaseNotes array, unread count and read writes", async () => {
  const f = fake({
    "/v1/modules/updates/feed?sort=unread&limit=20": {
      items: [{ releaseId: "r2", moduleId: "vault-notes", moduleName: "Vault Notes",
        version: "2.2.0", previousVersion: "2.1.0", releaseChannel: "stable",
        releaseNotes: ["Faster search"], publishedAt: "2026-12-15T00:00:00Z",
        read: false, readAt: null }],
      nextCursor: null, hasMore: false, unreadCount: 1,
    },
    "POST /v1/modules/updates/feed/read": { releaseId: "r2", read: true, readAt: "2026-12-15T11:00:00Z" },
    "POST /v1/modules/updates/feed/read-all": { markedCount: 1, unreadCount: 0 },
  });
  const lib = createLibraryApi(f.session);
  const p = await lib.updateFeed("unread");
  assert.deepEqual(p.items[0].releaseNotes, ["Faster search"]);
  assert.equal(p.unreadCount, 1);
  await lib.markUpdateRead("r2");
  assert.deepEqual(JSON.parse(f.calls.at(-1)!.body!), { releaseId: "r2" });
  assert.deepEqual(await lib.markAllUpdatesRead(), { markedCount: 1, unreadCount: 0 });
});

test("review write body is exact and cursor pages use {reviews}", async () => {
  const review = { reviewId: "11111111-2222-4333-8444-555555555555", moduleId: "vault-notes",
    version: "2.1.0", rating: 5, reviewText: "Good", authorHandle: "ada",
    isOwnReview: true, createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z" };
  const f = fake({
    "POST /v1/registry/modules/vault-notes/reviews": review,
    "/v1/registry/modules/vault-notes/reviews?limit=20&cursor=abc":
      { reviews: [review], aggregates: { count: 1, average: 5, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 } }, nextCursor: null },
    "DELETE /v1/registry/modules/vault-notes/reviews/11111111-2222-4333-8444-555555555555": { deleted: true },
  });
  const lib = createLibraryApi(f.session);
  assert.equal((await lib.createReview("vault-notes", "2.1.0", 5, " Good ")).isOwnReview, true);
  assert.deepEqual(JSON.parse(f.calls[0].body!), { version: "2.1.0", rating: 5, reviewText: "Good" });
  assert.equal((await lib.reviews("vault-notes", "abc")).aggregates.count, 1);
  await lib.deleteReview("vault-notes", review.reviewId);
});

test("hashtag timeline is a FeedPage wrapper plus metadata; follow is server state", async () => {
  const f = fake({
    "/v1/hashtags/photo?limit=20&ranking=chrono": {
      items: [{ kind: "post", id: "p1", rankScore: null, rankedAt: post.createdAt, payload: post }],
      nextCursor: null, hasMore: false, feedId: "hashtag:photo", ranking: "chrono",
      hashtag: { tag: "photo", postCount: 1, followerCount: 2, followed: false,
        relatedTags: [{ tag: "walk", uses: 3 }] },
    },
    "POST /v1/hashtags/photo/follow": { tag: "photo", followed: true, followerCount: 3 },
    "/v1/hashtags/following": { items: [{ tag: "photo", followerCount: 3, followedAt: "2026-12-15T00:00:00Z" }] },
  });
  const lib = createLibraryApi(f.session);
  const p = await lib.hashtag("photo", "chrono");
  assert.equal(p.items[0].text, "#photo walk");
  assert.equal(p.hashtag.relatedTags[0].tag, "walk");
  assert.deepEqual(await lib.followHashtag("photo", true), { tag: "photo", followed: true, followerCount: 3 });
  assert.equal((await lib.followedHashtags())[0].tag, "photo");
});

test("goals: server progress, body idempotency, expectedVersion archive", async () => {
  const f = fake({
    "/v1/me/goals?status=active&limit=50": { items: [goal], nextCursor: null, hasMore: false },
    "POST /v1/me/goals": { goal },
    "POST /v1/me/goals/g1/progress": {
      goal: { ...goal, currentAmount: 30, progressPercent: 30, version: 4 },
      entry: { id: "e1", goalId: "g1", amountDelta: 5, note: null, recordedAt: "2026-12-15T12:00:00Z" },
      created: true,
    },
    "POST /v1/me/goals/g1/archive": { goal: { ...goal, status: "archived", version: 4 } },
  });
  const lib = createLibraryApi(f.session);
  const g = (await lib.goals("active")).items[0];
  assert.equal(g.progressDays, 9);
  await lib.createGoal({ title: " Walk ", unit: "km", targetAmount: 100 }, "key-1");
  assert.deepEqual(JSON.parse(f.calls.at(-1)!.body!),
    { idempotencyKey: "key-1", title: "Walk", unit: "km", targetAmount: 100 });
  assert.equal((await lib.recordProgress("g1", 5, "", "key-2")).goal.currentAmount, 30);
  assert.deepEqual(JSON.parse(f.calls.at(-1)!.body!), { amountDelta: 5, idempotencyKey: "key-2" });
  await lib.archiveGoal(g);
  assert.deepEqual(JSON.parse(f.calls.at(-1)!.body!), { expectedVersion: 3 });
});

test("digest drops registry identifiers; recap drops account and share token", async () => {
  const f = fake({
    "/v1/me/digest/daily": {
      date: "2026-12-15", generatedAt: "2026-12-15T12:00:00Z",
      windowStart: "2026-12-15T00:00:00Z", windowEnd: "2026-12-15T12:00:00Z",
      counts: { mentions: 0, replies: 1, moduleUpdates: 0, molibooEvents: 1 },
      mentions: [],
      replies: [{ kind: "reply", commentId: "c1", postId: "p1", replyTo: "post",
        authorHandle: "ada", excerpt: "Nice", createdAt: "2026-12-15T10:00:00Z" }],
      moduleUpdates: [],
      molibooEvents: [{ kind: "molibooEvent", type: "revealed", registryId: "secret-ish",
        companionName: "Pip", certificateRegistryId: "cert", signatureState: "x",
        occurredAt: "2026-12-15T09:00:00Z" }],
    },
    "/v1/me/recap": [{ year: 2026, complete: false, hasRecap: true, generatedAt: null, cardCount: 2 }],
  });
  const lib = createLibraryApi(f.session);
  const d = await lib.digest();
  assert.equal(d.replies[0].postId, "p1");
  assert.ok(!JSON.stringify(d).includes("secret-ish"));
  assert.equal((await lib.recapYears())[0].year, 2026);
  const recap = normalizeRecap({ accountId: "a1", year: 2026, complete: false,
    windowStart: "", windowEnd: "", generatedAt: "", cardCount: 1,
    cards: [{ kind: "streaks", longestPostingStreakDays: 3, longestCareStreakDays: 5 }],
    shareToken: "never-show", shareCreatedAt: null });
  assert.ok(!JSON.stringify(recap).includes("never-show"));
  assert.equal(recapCard(recap.cards[0])!.title, "Streaks");
  assert.equal(recapCard({ kind: "fromTheFuture" }), null);
  // Fans without a handle are not shown by actor id.
  assert.deepEqual(recapCard({ kind: "biggestFans", topFanBadge: false,
    fans: [{ handle: null, actorId: "actor-1", reactions: 1, comments: 0, total: 1 }] })!.lines, []);
});

test("my reports: limit only, reviewer identifiers dropped, error is not empty", async () => {
  const f = fake({
    "/v1/reports/me?limit=50": { items: [{ id: "rep1", targetType: "post", targetId: "p1",
      category: "spam", details: "Repeated", status: "reviewing",
      evidenceRefs: [{ kind: "record", reference: "p1" }],
      reviewedByActorId: "admin-1", reviewedAt: null, resolution: null, version: 1,
      createdAt: "2026-12-15T00:00:00Z", onBehalfOfActorId: null }] },
  });
  const reports = await createLibraryApi(f.session).myReports();
  assert.equal(reportStatusLabel(reports[0].status), "Being reviewed");
  assert.ok(!JSON.stringify(reports).includes("admin-1"));
  const bad = fake({ "/v1/reports/me?limit=50": new Error("down") });
  await assert.rejects(() => createLibraryApi(bad.session).myReports());
});

test("B14 sources: no install/run/play/commerce/signing call, no stub, no HTML sink", () => {
  const files = [
    "apps/web/src/lib/app/Hub.svelte",
    ...["library.ts", "Hashtag.svelte", "Goals.svelte", "MyReports.svelte",
      "HubUpdates.svelte", "HubReviews.svelte"]
      .map((n) => `apps/web/src/lib/app/domains/library/${n}`),
  ];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    assert.ok(!src.includes("V4-STUB-INTEGRATION-ONLY"), file);
    assert.ok(!src.includes("{@html"), file);
    assert.ok(!/\/install|\/uninstall|\/rollback|\/enable|install-plan|\/sessions|\/lobbies|shareToken\s*[:=]\s*str|localStorage|sessionStorage/.test(src), file);
    assert.ok(!/>\s*(Install|Run|Play|Buy|Update now)\s*</.test(src), file);
  }
  const reviews = readFileSync(files.at(-1)!, "utf8");
  assert.match(reviews, /\{#if mine\}/); // writing is yours-only
});
