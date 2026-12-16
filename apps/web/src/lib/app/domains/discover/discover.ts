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

function stillOf(post: Post): { url?: string; kind: "image" | "video" | null; alt: string } {
  const m = post.media.find(
    (x) => x.displayUrl && (x.kind === "image" || x.kind === "video"),
  );
  if (m) return { url: m.displayUrl, kind: m.kind as "image" | "video", alt: m.altText };
  const video = post.media.find((x) => x.kind === "video");
  return { kind: video ? "video" : null, alt: video?.altText ?? "" };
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
  const still = stillOf(post);
  const aspect = typeof media.aspectRatio === "number" && Number.isFinite(media.aspectRatio)
    ? media.aspectRatio : undefined;
  return {
    id: post.id,
    post,
    mediaKind: still.kind ?? (media.kind === "video" ? "video" : media.kind === "image" ? "image" : null),
    stillUrl: still.url,
    altText: str(media.altText) ?? still.alt,
    aspectRatio: aspect && aspect > 0 ? aspect : undefined,
    colour: safeColour(media.colour),
  };
}

export function normalizeExplorePage(value: unknown): Page<ExploreCell> {
  const r = row(value);
  const items = (Array.isArray(r.items) ? r.items : [])
    .map(normalizeExploreCell)
    .filter((c): c is ExploreCell => c !== null);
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
  const reels = rows(r.reels).flatMap((reel) => {
    const post = normalizePost(reel.post);
    if (!post.id) return [];
    const still = stillOf(post);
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
