// Discover / Explore — the exact deployed contract, read handler by handler
// at server fd79f336d97bf38c0810b962714933fd6f23fd2d (contract note
// web-discover-contract-20261215): domains/discovery/{repository,explore}.ts,
// domains/posts/repository.ts listExplore, register-routes.ts.
//
// What that contract forbids, and this file therefore never does:
//   - Scopes. GET /v1/discover parses no query at all and
//     GET /v1/discover/explore parses only limit + cursor. People / Trending /
//     Explore below are client sections over those two answers, never an
//     invented ?scope= call (the server would silently ignore it).
//   - featuredModules. featured_modules.payload verbatim, Record<string,
//     unknown>, no proven field shape or id space at that ref — omitted
//     entirely, never a fake featured shelf and never an install implication.
//   - Legacy media tiles as doors. discover.media is legacy post_media with
//     no postId, author or caption link, so a tile cannot honestly open its
//     post. The mosaic is explore cells instead, which carry the post; the
//     legacy array is counted here only so the omission is tested, not lost.
//   - A video original as a still. An explore cell's media.url may be the
//     original video when no derivative exists, so the still comes from the
//     post's normalised media (api.ts keeps a video's displayUrl poster-only).
//     No poster means an honest text tile, never a blank or a 100 MiB fetch.
//   - Claimed suggestion logic. suggestedProfiles is every public identity,
//     joined_at ascending, no limit, no self- or following-exclusion. The
//     viewer is filtered here, rendering is capped with a label, and nothing
//     calls it ranked or personalised.
import {
  normalizeIdentity, normalizePost,
  type Identity, type Page, type Post, type SessionLike,
} from "../../api";
import { bool, num, row, rows, str } from "../contract";

/** Route rejects limit <1 or >50 with 400 (not clamped server-side). */
export const EXPLORE_LIMIT = 24;
export const PEOPLE_PAGE = 6;
export const TOPIC_CAP = 12;
/** A manual Discover refresh (both reads) may not repeat inside this
 *  window; paging keeps its own busy flag and is not held by it. */
export const REFRESH_GUARD_MS = 5_000;
/** The 429 pause when the server names no usable Retry-After. */
export const RATE_LIMIT_GUARD_MS = 30_000;

/** When Discover reads may be offered again after a failure, or 0 when the
 *  failure was not a proven rate limit. Duck-typed ApiError, the
 *  mediaUnavailable precedent: status 429 or the client's two rate-limit
 *  codes only, so a network or 5xx error never becomes a long pause. The
 *  server's own wait is honoured in full (never capped down), with the
 *  refresh window as the floor; a missing or unusable wait takes the
 *  default. This only names a time — nothing retries by itself, the
 *  person asks again once the window has passed. */
export function rateLimitGuardUntil(e: unknown, now: number): number {
  const r = row(e);
  if (r.status !== 429 && r.code !== "RATE_LIMITED" && r.code !== "TOO_MANY_REQUESTS") {
    return 0;
  }
  const wait = typeof r.retryAfterSeconds === "number" &&
    Number.isFinite(r.retryAfterSeconds) && r.retryAfterSeconds > 0
    ? r.retryAfterSeconds * 1000 : RATE_LIMIT_GUARD_MS;
  return now + Math.max(REFRESH_GUARD_MS, wait);
}

export function explorePath(cursor?: string | null, limit = EXPLORE_LIMIT): string {
  const params = new URLSearchParams({
    limit: String(Math.min(50, Math.max(1, Math.floor(limit) || EXPLORE_LIMIT))),
  });
  // Opaque ranked-v2 cursor, passed verbatim; the client never mints one.
  if (cursor) params.set("cursor", cursor);
  return `/v1/discover/explore?${params.toString()}`;
}

/** One mosaic cell: a real post, plus the still that may load for it. */
export interface ExploreCell {
  id: string;
  post: Post;
  mediaKind: "image" | "video" | null;
  /** Image preview or video poster only — absent means a text tile. */
  stillUrl?: string;
  altText: string;
  aspectRatio?: number;
  /** Server glow colour, kept only when it is exactly a hex colour. */
  colour?: string;
}

const safeColour = (v: unknown): string | undefined => {
  const c = str(v);
  return c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : undefined;
};

/** The only media failure that may omit a tile: a proven 403/404 from the
 *  authed loader (the contract's per-tile rule). Duck-typed ApiError, the
 *  v3.ts precedent. Network, 429, 5xx, an unrecovered 401, an invalid or
 *  non-https address and an external <img> error (no status is proven
 *  there) are all transient-or-unknown: the post stays, as a named text
 *  tile, so a media outage can never delete posts or fake an empty. */
export const mediaUnavailable = (e: unknown): boolean =>
  row(e).status === 403 || row(e).status === 404;

/** The still for one tile. When the cell (or the reel) names its kind, only
 *  that kind may supply it: a video with no poster is a text tile, never a
 *  later image under the video's aspect and play mark. Alt is the author's
 *  caption only — api.ts falls altText back to the original filename, then
 *  "Post media", and neither may become a tile's accessible name. */
function stillOf(
  post: Post, kind?: "image" | "video" | null,
): { url?: string; kind: "image" | "video" | null; alt: string } {
  const blocks = post.media.filter(
    (x) => (x.kind === "image" || x.kind === "video") && (!kind || x.kind === kind),
  );
  const m = blocks.find((x) => x.displayUrl);
  if (m) {
    return { url: m.displayUrl, kind: m.kind as "image" | "video", alt: m.caption?.trim() ?? "" };
  }
  const first = blocks[0];
  return {
    kind: kind ?? (first ? (first.kind as "image" | "video") : null),
    alt: first?.caption?.trim() ?? "",
  };
}

/** ExploreGridCellDto {kind:"post", id, media|null, post}. Anything that is
 *  not that one proven kind, or carries no post id, is dropped rather than
 *  rendered as a tile that opens nothing. */
export function normalizeExploreCell(value: unknown): ExploreCell | null {
  const cell = row(value);
  if (cell.kind !== undefined && cell.kind !== "post") return null;
  const post = normalizePost(cell.post);
  if (!post.id) return null;
  const media = row(cell.media);
  const cellKind = media.kind === "video" ? "video" : media.kind === "image" ? "image" : null;
  const still = stillOf(post, cellKind);
  const aspect = typeof media.aspectRatio === "number" && Number.isFinite(media.aspectRatio)
    ? media.aspectRatio : undefined;
  return {
    id: post.id,
    post,
    mediaKind: still.kind,
    stillUrl: still.url,
    // Cell altText is the block caption at this ref (never a filename);
    // without it, the caption-only still alt above, possibly empty.
    altText: str(media.altText)?.trim() ?? still.alt,
    aspectRatio: aspect && aspect > 0 ? aspect : undefined,
    colour: safeColour(media.colour),
  };
}

export function normalizeExplorePage(value: unknown): Page<ExploreCell> {
  const r = row(value);
  // Deduped within the page too, not only on append: a repeated post must
  // never become two tiles or a key clash, first answer wins.
  const seen = new Set<string>();
  const items = (Array.isArray(r.items) ? r.items : [])
    .map(normalizeExploreCell)
    .filter((c): c is ExploreCell => c !== null && !seen.has(c.id) && !!seen.add(c.id));
  const nextCursor = str(r.nextCursor) ?? null;
  // hasMore is the server's word; a cursor without it is not a promise of
  // another page, and hasMore without a cursor cannot be followed.
  return { items, nextCursor, hasMore: bool(r.hasMore) && nextCursor !== null };
}

/** Append a page, deduped by post id. The frozen-time cursor should not
 *  repeat, but a repeat must never become a duplicate tile or a key clash. */
export function mergeExplore(existing: ExploreCell[], page: ExploreCell[]): ExploreCell[] {
  const seen = new Set(existing.map((c) => c.id));
  return [...existing, ...page.filter((c) => !seen.has(c.id) && seen.add(c.id))];
}

export type TileSpan = "feature" | "tall" | "wide" | "square";

/** Mosaic rhythm from the real aspect ratio first. Only the opening tile is
 *  featured, and only when it has a still; a text tile is never stretched
 *  over four cells. Cells with no aspect (the DTO omits it without both
 *  dimensions) take a quiet periodic rhythm so the grid still breathes. */
export function tileSpan(cell: ExploreCell, index: number): TileSpan {
  if (!cell.stillUrl) return "square";
  if (index === 0) return "feature";
  if (cell.aspectRatio !== undefined) {
    if (cell.aspectRatio < 0.82) return "tall";
    if (cell.aspectRatio > 1.35) return "wide";
    return "square";
  }
  if (index % 9 === 5) return "tall";
  if (index % 9 === 8) return "wide";
  return "square";
}

/** Fewer than three real tiles is not a mosaic; those posts read as rows. */
export const isMosaic = (cells: ExploreCell[]): boolean => cells.length >= 3;

export interface DiscoverTopic { label: string; tag?: string; count?: number }
export interface DiscoverReel {
  id: string; post: Post; caption: string; stillUrl?: string; altText: string;
}
export interface DiscoverData {
  people: Identity[];
  topics: DiscoverTopic[];
  reels: DiscoverReel[];
  /** Counted, never rendered: no post id (legacy) / no proven shape. */
  omittedLegacyMedia: number;
  omittedFeatured: number;
}

export function normalizeDiscover(value: unknown, myHandle = ""): DiscoverData {
  const r = row(value);
  const mine = myHandle.trim().toLowerCase();
  const seen = new Set<string>();
  const people = (Array.isArray(r.suggestedProfiles) ? r.suggestedProfiles : [])
    .map(normalizeIdentity)
    .filter((p) => {
      if (!p.id && !p.handle) return false;
      if (mine && p.handle.toLowerCase() === mine) return false;
      const key = p.id || p.handle.toLowerCase();
      return !seen.has(key) && !!seen.add(key);
    });
  // {id:"topic-tag-<tag>", label:"#<tag>", postCount, score, rankBasis} —
  // no tag/slug field exists. A row that does not parse keeps its label and
  // gets no invented link.
  const topics = rows(r.trendingTopics)
    .map((t) => {
      const label = str(t.label) ?? "";
      const id = str(t.id) ?? "";
      const tag =
        (id.startsWith("topic-tag-") ? id.slice("topic-tag-".length) || undefined : undefined) ??
        (label.startsWith("#") ? label.slice(1) || undefined : undefined);
      return {
        label, tag,
        count: typeof t.postCount === "number" && Number.isFinite(t.postCount)
          ? t.postCount : undefined,
      };
    })
    .filter((t) => t.label !== "");
  // ReelItemDto: id is the post id and this handler always sets post. A reel
  // with no poster still opens its real post, as a labelled text card.
  // Deduped by post id, and only the video may supply the still.
  const reelSeen = new Set<string>();
  const reels = rows(r.reels).flatMap((reel) => {
    const post = normalizePost(reel.post);
    if (!post.id || reelSeen.has(post.id)) return [];
    reelSeen.add(post.id);
    const still = stillOf(post, "video");
    return [{
      id: post.id, post,
      caption: typeof reel.caption === "string" ? reel.caption : post.text,
      stillUrl: still.url, altText: still.alt,
    }];
  });
  return {
    people, topics, reels,
    omittedLegacyMedia: Array.isArray(r.media) ? r.media.length : 0,
    omittedFeatured: Array.isArray(r.featuredModules) ? r.featuredModules.length : 0,
  };
}

/** Collapsing glass bar, with hysteresis so it never flutters at the seam:
 *  condense well past the hero, reopen only near the top. */
export function nextCollapsed(collapsed: boolean, scrollY: number): boolean {
  return collapsed ? scrollY > 24 : scrollY > 96;
}

/** "12 of 40 topics" only when something is actually held back. */
export function capLabel(shown: number, total: number, noun: string): string {
  return total > shown ? `Showing ${shown} of ${total} ${noun}` : "";
}

export const postCountLabel = (n: number): string =>
  `${num(n).toLocaleString("en-GB")} post${n === 1 ? "" : "s"}`;

export function createDiscoverApi(session: SessionLike, myHandle = "") {
  return {
    async discover(): Promise<DiscoverData> {
      // No query: the handler parses none. A failure here may be a global
      // 5xx with no envelope — the session throws either way, and the
      // surface shows an error, never empty shelves.
      return normalizeDiscover(await session.authedJson("/v1/discover"), myHandle);
    },
    async explore(cursor?: string | null): Promise<Page<ExploreCell>> {
      return normalizeExplorePage(await session.authedJson(explorePath(cursor)));
    },
  };
}
export type DiscoverApi = ReturnType<typeof createDiscoverApi>;
