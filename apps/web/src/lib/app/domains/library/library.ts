// B14 Hub + library API, copied from the deployed fd79f336 handlers:
// modules/registry-service.ts listModules, domains/module-update-feed,
// app/register-module-reviews-routes.ts, domains/discovery/hashtags.ts
// (+ feed-page.ts FeedPage), app/register-goals-routes.ts (+ contracts
// goals.ts), domains/daily-digest, domains/recap (+ contracts recap.ts)
// and domains/moderation/repository.ts mapReport. Nothing here installs,
// runs, plays, buys or sells anything: no web contribution host is proven,
// Gubic has no web runtime, and handles have no commerce route.
import { normalizeProduct, type Page, type Product, type SessionLike } from "../../api";
import { normalizeFeedItems, normalizeProductReviews, type FeedItemsPage, type ProductReview } from "../../v3";
import { bool, enc, num, optNum, page, qs, row, rows, str, strings, type Row } from "../contract";

/** Registry kinds the deployed handler accepts
 *  (GREENFIELD_REGISTRY_PRODUCT_KINDS). Search uses q + productKind only:
 *  the handler applies trust/platform/publisher to release rows but NOT
 *  to catalogue placeholders, so offering those filters would leak rows
 *  that do not match. q and productKind are applied to both sources. */
export const HUB_KINDS = [
  "module", "addon", "plugin", "function", "tool", "widget", "connector",
  "service", "engine", "game", "integration", "theme", "panel", "extension",
] as const;

export interface UpdateEntry {
  releaseId: string; moduleId: string; moduleName: string | null;
  version: string; previousVersion: string; releaseChannel: string;
  releaseNotes: string[]; publishedAt: string | null; read: boolean;
}
export interface UpdateFeed extends Page<UpdateEntry> { unreadCount: number }
export const normalizeUpdate = (v: unknown): UpdateEntry => {
  const r = row(v);
  return {
    releaseId: str(r.releaseId) ?? "", moduleId: str(r.moduleId) ?? "",
    moduleName: str(r.moduleName) ?? null, version: str(r.version) ?? "",
    previousVersion: str(r.previousVersion) ?? "",
    releaseChannel: str(r.releaseChannel) ?? "",
    // releaseNotes is an array server-side, never a string.
    releaseNotes: strings(r.releaseNotes),
    publishedAt: str(r.publishedAt) ?? null, read: bool(r.read),
  };
};

export interface HashtagMeta {
  tag: string; postCount: number; followerCount: number; followed: boolean;
  relatedTags: Array<{ tag: string; uses: number }>;
}
export interface HashtagTimeline extends FeedItemsPage { hashtag: HashtagMeta }
export function normalizeHashtag(v: unknown, fallback = ""): HashtagMeta {
  const r = row(v);
  return {
    tag: str(r.tag) ?? fallback, postCount: num(r.postCount),
    followerCount: num(r.followerCount), followed: bool(r.followed),
    relatedTags: rows(r.relatedTags)
      .map((x) => ({ tag: str(x.tag) ?? "", uses: num(x.uses) })).filter((x) => x.tag),
  };
}

export interface Goal {
  id: string; title: string; unit: string; targetAmount: number;
  currentAmount: number; progressPercent: number; deadlineAt: string | null;
  status: string; completedAt: string | null; streakCurrentDays: number;
  progressDays: number; streakLongestDays: number; version: number;
  updatedAt: string;
}
export const normalizeGoal = (v: unknown): Goal => {
  const r = row(v);
  return {
    id: str(r.id) ?? "", title: str(r.title) ?? "Goal", unit: str(r.unit) ?? "times",
    targetAmount: num(r.targetAmount), currentAmount: num(r.currentAmount),
    progressPercent: num(r.progressPercent), deadlineAt: str(r.deadlineAt) ?? null,
    status: str(r.status) ?? "active", completedAt: str(r.completedAt) ?? null,
    streakCurrentDays: num(r.streakCurrentDays), progressDays: num(r.progressDays),
    streakLongestDays: num(r.streakLongestDays), version: num(r.version),
    updatedAt: str(r.updatedAt) ?? "",
  };
};
export interface GoalEntry { id: string; amountDelta: number; note: string | null; recordedAt: string }
export const normalizeGoalEntry = (v: unknown): GoalEntry => {
  const r = row(v);
  return { id: str(r.id) ?? "", amountDelta: num(r.amountDelta),
    note: str(r.note) ?? null, recordedAt: str(r.recordedAt) ?? "" };
};

export interface Digest {
  date: string;
  counts: { mentions: number; replies: number; moduleUpdates: number; molibooEvents: number };
  mentions: Array<{ sourceType: string; sourceId: string; authorHandle: string | null; excerpt: string | null; createdAt: string }>;
  replies: Array<{ postId: string; authorHandle: string | null; excerpt: string; createdAt: string }>;
  moduleUpdates: Array<{ moduleId: string; installedVersion: string; version: string; publishedAt: string }>;
  // Registry/certificate ids and signature state are deliberately dropped:
  // the digest says what happened, it is not an identifier dump.
  molibooEvents: Array<{ type: string; companionName: string | null; occurredAt: string }>;
}
export function normalizeDigest(v: unknown): Digest {
  const r = row(v), c = row(r.counts);
  return {
    date: str(r.date) ?? "",
    counts: { mentions: num(c.mentions), replies: num(c.replies),
      moduleUpdates: num(c.moduleUpdates), molibooEvents: num(c.molibooEvents) },
    mentions: rows(r.mentions).map((x) => ({
      sourceType: str(x.sourceType) ?? "", sourceId: str(x.sourceId) ?? "",
      authorHandle: str(x.authorHandle) ?? null, excerpt: str(x.excerpt) ?? null,
      createdAt: str(x.createdAt) ?? "",
    })),
    replies: rows(r.replies).map((x) => ({
      postId: str(x.postId) ?? "", authorHandle: str(x.authorHandle) ?? null,
      excerpt: typeof x.excerpt === "string" ? x.excerpt : "", createdAt: str(x.createdAt) ?? "",
    })),
    moduleUpdates: rows(r.moduleUpdates).map((x) => ({
      moduleId: str(x.moduleId) ?? "", installedVersion: str(x.installedVersion) ?? "",
      version: str(x.version) ?? "", publishedAt: str(x.publishedAt) ?? "",
    })),
    molibooEvents: rows(r.molibooEvents).map((x) => ({
      type: str(x.type) ?? "", companionName: str(x.companionName) ?? null,
      occurredAt: str(x.occurredAt) ?? "",
    })),
  };
}

export interface RecapYear { year: number; complete: boolean; hasRecap: boolean; cardCount: number | null }
export interface Recap { year: number; complete: boolean; cardCount: number; cards: Row[] }
/** The owner DTO carries accountId and a share token; both are dropped
 *  here. Sharing is not in this slice, so the token never reaches UI. */
export function normalizeRecap(v: unknown): Recap {
  const r = row(v);
  return { year: num(r.year), complete: bool(r.complete),
    cardCount: num(r.cardCount), cards: rows(r.cards) };
}

const postLine = (v: unknown) => {
  const p = row(v);
  return `${str(p.excerpt) ?? "A post"} — ${num(p.likeCount)} likes, ${num(p.replyCount)} replies`;
};
/** One honest text summary per deployed recap card kind. Unknown kinds
 *  return null and are counted by the caller, never guessed at. Actor
 *  and game ids are not shown; a game with no catalogue title here is
 *  named by its genre only. */
export function recapCard(card: Row): { title: string; lines: string[] } | null {
  switch (card.kind) {
    case "yearInNumbers": return { title: "Your year in numbers", lines: [
      `${num(card.posts)} posts · ${num(card.commentsWritten)} comments written · ${num(card.reactionsGiven)} reactions given`,
      `${num(card.reactionsReceived)} reactions received · ${num(card.commentsReceived)} comments received`,
      `${num(card.followersGained)} followers gained · ${num(card.followsMade)} follows made`,
      `${num(card.postViews)} post views · reach ${num(card.postReach)} · ${num(card.storiesPosted)} stories · ${num(card.reelsPosted)} reels`,
      `${num(card.gamesPlayed)} games played in the app · ${num(card.molibooCareDays)} Moliboo care days`,
    ] };
    case "topPosts": return { title: "Your top posts", lines: rows(card.posts).map(postLine) };
    case "topMolibooMoments": return { title: "Moliboo moments", lines: [
      ...(str(card.molibooName) ? [str(card.molibooName)!] : []),
      ...(bool(card.bornThisYear) ? ["Born this year"] : []),
      ...(bool(card.revealedThisYear) ? ["Revealed this year"] : []),
      `Longest care streak: ${num(card.longestCareStreakDays)} days`,
      ...rows(card.careByAction).map((x) => `${str(x.action) ?? "care"}: ${num(x.days)} days`),
    ] };
    case "mostPlayed": return { title: "Most played in the app",
      lines: rows(card.games).map((g) => `${str(g.genre) ?? "A game"} — ${num(g.sessions)} sessions`) };
    case "topReel": return { title: "Your top reel",
      lines: [`${str(card.caption) ?? "A reel"} — ${num(card.likeCount)} likes`] };
    case "topReaction": return { title: "Reactions", lines: [
      ...(str(row(card.mostGiven).reactionType) ? [`Most given: ${str(row(card.mostGiven).reactionType)} (${num(row(card.mostGiven).count)})`] : []),
      ...(str(row(card.mostReceived).reactionType) ? [`Most received: ${str(row(card.mostReceived).reactionType)} (${num(row(card.mostReceived).count)})`] : []),
    ] };
    case "biggestFans": return { title: "Biggest fans", lines: rows(card.fans)
      .filter((f) => str(f.handle)).map((f) => `@${str(f.handle)} — ${num(f.total)} reactions and comments`) };
    case "firsts": return { title: "Firsts", lines: [
      ...(card.firstPost ? [`First post: ${postLine(card.firstPost)}`] : []),
      ...(str(card.firstFollowerHandle) ? [`First follower: @${str(card.firstFollowerHandle)}`] : []),
    ] };
    case "monthlyRhythm": return { title: "Monthly rhythm", lines: rows(card.months)
      .map((m) => `Month ${num(m.month)}: ${num(m.posts)} posts`) };
    case "topHashtags": return { title: "Your hashtags",
      lines: rows(card.hashtags).map((h) => `#${str(h.tag) ?? ""} — ${num(h.count)}`) };
    case "milestones": return { title: "Milestones",
      lines: rows(card.milestones).map((m) => `${num(m.followers)} followers`) };
    case "streaks": return { title: "Streaks", lines: [
      `Longest posting streak: ${num(card.longestPostingStreakDays)} days`,
      `Longest Moliboo care streak: ${num(card.longestCareStreakDays)} days`,
    ] };
    case "mostViewed": return { title: "Most viewed", lines: [
      `${num(card.totalViews)} views · reach ${num(card.reach)}${str(card.viewTrackingSince) ? ` · views tracked since ${str(card.viewTrackingSince)!.slice(0, 10)}` : ""}`,
      ...(card.topPost ? [postLine(card.topPost)] : []),
    ] };
    default: return null;
  }
}

export interface MyReport {
  id: string; targetType: string; targetId: string; category: string;
  details: string; status: string; reviewedAt: string | null;
  resolution: string | null; createdAt: string; evidenceCount: number;
}
/** mapReport also returns reviewedByActorId and onBehalfOfActorId; a
 *  person's own report list never needs either identifier. */
export const normalizeReport = (v: unknown): MyReport => {
  const r = row(v);
  return {
    id: str(r.id) ?? "", targetType: str(r.targetType) ?? "other",
    targetId: str(r.targetId) ?? "", category: str(r.category) ?? "other",
    details: typeof r.details === "string" ? r.details : "",
    status: str(r.status) ?? "open", reviewedAt: str(r.reviewedAt) ?? null,
    resolution: str(r.resolution) ?? null, createdAt: str(r.createdAt) ?? "",
    evidenceCount: Array.isArray(r.evidenceRefs) ? r.evidenceRefs.length : 0,
  };
};
export const reportStatusLabel = (s: string) =>
  ({ open: "Open", reviewing: "Being reviewed", resolved: "Resolved", dismissed: "Dismissed" } as Record<string, string>)[s] ?? s;

export function createLibraryApi(session: SessionLike) {
  const get = <T>(p: string) => session.authedJson<T>(p);
  const send = (p: string, method: string, body?: unknown) =>
    session.authedFetch(p, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return {
    /** Whole-catalogue server search. Cursor is bound to this query by
     *  the caller: changing q or kind must start again with no cursor. */
    hubSearch: (q: string, kind = "all", cursor?: string | null): Promise<Page<Product>> =>
      get(`/v1/registry/products${qs({ productKind: kind, q: q.trim() || undefined, limit: 50, cursor })}`)
        .then((v) => page(v, normalizeProduct)),
    updateFeed: async (sort: "unread" | "newest", cursor?: string | null): Promise<UpdateFeed> => {
      const v = await get<unknown>(`/v1/modules/updates/feed${qs({ sort, limit: 20, cursor })}`);
      return { ...page(v, normalizeUpdate), unreadCount: num(row(v).unreadCount) };
    },
    markUpdateRead: (releaseId: string) => send("/v1/modules/updates/feed/read", "POST", { releaseId }),
    markAllUpdatesRead: async () => {
      const r = row(await send("/v1/modules/updates/feed/read-all", "POST"));
      return { markedCount: num(r.markedCount), unreadCount: num(r.unreadCount) };
    },
    reviews: (moduleId: string, cursor?: string | null) =>
      get(`/v1/registry/modules/${enc(moduleId)}/reviews${qs({ limit: 20, cursor })}`).then(normalizeProductReviews),
    // POST body is exactly {version, rating, reviewText?},
    // additionalProperties:false; one review per account per version.
    createReview: async (moduleId: string, version: string, rating: number, reviewText: string): Promise<ProductReview> => {
      const text = reviewText.trim();
      const v = await send(`/v1/registry/modules/${enc(moduleId)}/reviews`, "POST",
        { version, rating, ...(text ? { reviewText: text } : {}) });
      return normalizeProductReviews({ reviews: [v] }).reviews[0];
    },
    updateReview: async (moduleId: string, reviewId: string, rating: number, reviewText: string): Promise<ProductReview> => {
      const v = await send(`/v1/registry/modules/${enc(moduleId)}/reviews/${enc(reviewId)}`, "PUT",
        { rating, reviewText: reviewText.trim() || null });
      return normalizeProductReviews({ reviews: [v] }).reviews[0];
    },
    deleteReview: (moduleId: string, reviewId: string) =>
      send(`/v1/registry/modules/${enc(moduleId)}/reviews/${enc(reviewId)}`, "DELETE"),

    hashtag: async (tag: string, ranking: "chrono" | "ranking-v1", cursor?: string | null): Promise<HashtagTimeline> => {
      const v = await get<unknown>(`/v1/hashtags/${enc(tag)}${qs({ limit: 20, ranking, cursor })}`);
      return { ...normalizeFeedItems(v), hashtag: normalizeHashtag(row(v).hashtag, tag) };
    },
    followHashtag: async (tag: string, on: boolean) => {
      const r = row(await send(`/v1/hashtags/${enc(tag)}/follow`, on ? "POST" : "DELETE"));
      return { tag: str(r.tag) ?? tag, followed: bool(r.followed), followerCount: num(r.followerCount) };
    },
    followedHashtags: async () =>
      rows(row(await get<unknown>("/v1/hashtags/following")).items)
        .map((x) => ({ tag: str(x.tag) ?? "", followerCount: num(x.followerCount) }))
        .filter((x) => x.tag),

    goals: (status: "active" | "completed" | "archived" | "all", cursor?: string | null) =>
      get(`/v1/me/goals${qs({ status, limit: 50, cursor })}`).then((v) => page(v, normalizeGoal)),
    goal: async (id: string) => {
      const r = row(await get<unknown>(`/v1/me/goals/${enc(id)}`));
      return { goal: normalizeGoal(r.goal), recentProgress: rows(r.recentProgress).map(normalizeGoalEntry) };
    },
    createGoal: async (input: { title: string; unit: string; targetAmount: number; deadlineAt?: string | null }, idempotencyKey: string) =>
      normalizeGoal(row(await send("/v1/me/goals", "POST", {
        idempotencyKey, title: input.title.trim(), unit: input.unit.trim() || "times",
        targetAmount: input.targetAmount,
        ...(input.deadlineAt ? { deadlineAt: input.deadlineAt } : {}),
      })).goal),
    recordProgress: async (id: string, amountDelta: number, note: string, idempotencyKey: string) => {
      const r = row(await send(`/v1/me/goals/${enc(id)}/progress`, "POST",
        { amountDelta, ...(note.trim() ? { note: note.trim() } : {}), idempotencyKey }));
      return { goal: normalizeGoal(r.goal), entry: normalizeGoalEntry(r.entry), created: bool(r.created) };
    },
    archiveGoal: async (goal: Goal) =>
      normalizeGoal(row(await send(`/v1/me/goals/${enc(goal.id)}/archive`, "POST", { expectedVersion: goal.version })).goal),
    digest: async () => normalizeDigest(await get("/v1/me/digest/daily")),
    recapYears: async (): Promise<RecapYear[]> => {
      const v = await get<unknown>("/v1/me/recap");
      return (Array.isArray(v) ? v : []).map(row).map((r) => ({
        year: num(r.year), complete: bool(r.complete), hasRecap: bool(r.hasRecap),
        cardCount: optNum(r.cardCount),
      })).filter((x) => x.year);
    },
    recap: async (year: number) => normalizeRecap(await get(`/v1/me/recap/${year}`)),
    // No cursor exists on this route: limit only, newest first.
    myReports: async (limit = 50) =>
      rows(row(await get<unknown>(`/v1/reports/me${qs({ limit })}`)).items).map(normalizeReport),
  };
}
export type LibraryApi = ReturnType<typeof createLibraryApi>;
