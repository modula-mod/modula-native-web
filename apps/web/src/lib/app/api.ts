// Typed modula web-app API — plain TypeScript, no Svelte, so node:test covers
// it with an injected fake session and no network.
//
// Every route here is from the deployed Greenfield surface inspected for the
// 2026-12-15 web overhaul (production f6b3c33e, migration 187). Nothing is
// built against undeployed server main, and no endpoint is invented.
//
// Browser limits that shape this file (all verified in that inspection):
//   - CORS allows neither X-Acting-Actor nor Idempotency-Key, so web always
//     acts as the primary identity and idempotency keys travel in bodies.
//   - Comments spread the database row (snake_case); they are normalised here
//     so no component ever sees a raw row.
//   - Search returns an index shape, not hydrated DTOs; it is rendered as
//     honest index cards rather than hammering hydration requests.
//   - There is no unread-count endpoint; unread is derived from a page.
//   - Discover's featuredModules and a few settings DTOs are loose, so
//     rendering data is normalised defensively instead of cast and trusted.
import {
  ApiError,
  GREENFIELD_API_ORIGIN,
  requestJson,
  type FetchFn,
  type GenesisCompanion,
} from "../../../../../packages/api-client/src/client";

export type { GenesisCompanion };
import { brandCase } from "./workspace";

/** The slice of the session store this API needs (session.svelte.ts). */
export interface SessionLike {
  authedJson<T>(path: string): Promise<T>;
  authedFetch(path: string, init?: { method?: string; body?: string }): Promise<unknown>;
}

// --- Small defensive readers ------------------------------------------------

type Row = Record<string, unknown>;

function row(value: unknown): Row {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Row)
    : {};
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(row) : [];
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function optNum(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function bool(value: unknown): boolean {
  return value === true;
}

/** Labels from a loose array (strings, or objects with a name-ish field). */
function labels(value: unknown, fields: string[]): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim()) {
      out.push(entry.trim());
      continue;
    }
    const r = row(entry);
    // An explicitly unverified affiliation is not shown in a byline; the
    // server gates public affiliations, this is only belt and braces.
    if (r.verified === false || r.isVerified === false || r.publiclyDisplayed === false) continue;
    for (const field of fields) {
      const label = str(r[field]);
      if (label) {
        out.push(label);
        break;
      }
    }
  }
  return [...new Set(out)];
}

/** What a failed section says. Capability and rate-limit answers get honest
 *  product words; other server messages are shown as the server wrote them. */
export function appErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "CAPABILITY_DISABLED" || error.code === "CAPABILITY_UNAVAILABLE") {
      return "This part of modula is not available right now.";
    }
    if (error.isRateLimited) {
      const wait = error.retryAfterSeconds;
      return wait
        ? `modula is asking us to slow down. Try again in ${wait} seconds.`
        : "modula is asking us to slow down. Try again in a moment.";
    }
    if (error.code === "NETWORK_ERROR") {
      return "We couldn't reach modula. Check your connection and try again.";
    }
    if (error.code === "REVISION_CONFLICT" || error.code === "CONFLICT") {
      return "This changed somewhere else first. Reload it and try again.";
    }
    return brandCase(error.message || "Something went wrong. Try again.");
  }
  if (error instanceof Error && error.message) return brandCase(error.message);
  return "Something went wrong. Try again.";
}

/** A version mismatch on an optimistic-concurrency route (409). */
export function isVersionConflict(error: unknown): boolean {
  return error instanceof ApiError &&
    (error.status === 409 || error.code === "REVISION_CONFLICT" || error.code === "CONFLICT");
}

/**
 * One refetch-and-retry on a version conflict, with the person's choice
 * preserved. Settings holds two copies of the same versioned stores (the
 * core page's theme and per-type notification switches, the families'
 * accessibility and delivery), so either copy goes stale the moment the
 * other saves; the same is true of a change made in the app. The patch body
 * is an absolute value, never a delta, so replaying it once against the
 * fresh version saves exactly what was chosen. A second conflict, and every
 * other error, is the caller's to show — never a silent loop.
 */
export async function withVersionConflictRetry<T>(
  version: number | null | undefined,
  attempt: (version: number | undefined) => Promise<T>,
  freshVersion: () => Promise<number | null | undefined>,
): Promise<T> {
  try {
    return await attempt(version ?? undefined);
  } catch (e) {
    if (!isVersionConflict(e)) throw e;
    return attempt((await freshVersion()) ?? undefined);
  }
}

// --- Identity -----------------------------------------------------------------
// The API calls this a profile; the product calls it an identity, and so does
// every type the UI touches. Presence is Focus.

/** The deployed follow relationship (domains/profiles/writes.ts): a
 *  non-public identity answers "pending", not "following". */
export type FollowState = "none" | "pending" | "following";

export interface Identity {
  id: string;
  actorId: string;
  handle: string;
  displayName: string;
  kind: string;
  avatarUri?: string;
  coverUri?: string;
  coverColour?: string;
  bio: string;
  pronouns?: string;
  location?: string;
  locationVisibility?: string;
  website?: string;
  websiteVisibility?: string;
  followerCount: number;
  followingCount: number;
  moduleCount: number;
  postCount: number;
  joinedAt?: string;
  focusLabel?: string;
  /** Server focusStatus id: online / idle / invisible / offline. */
  focusId?: string;
  focusMessage?: string;
  visibility?: string;
  /** Server-confirmed only: true exactly when followState is "following".
   *  A pending request must never read as following — followers-only
   *  fields are gated on this. */
  isFollowing: boolean;
  followState: FollowState;
  followsViewer: boolean;
  isVerified: boolean;
  version?: number;
  affiliations: string[];
  badges: string[];
}

/** Deployed affiliations are `{pageActorId, pageHandle, pageDisplayName,
 *  title}` — only rows that already pass the server's display rule (active,
 *  not hidden, page owner organisation-verified). The same rows feed profile,
 *  post/comment bylines and search. Fallback name fields keep older or
 *  partial rows rendering instead of vanishing. */
export function affiliationLabels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim()) {
      out.push(entry.trim());
      continue;
    }
    const r = row(entry);
    if (r.verified === false || r.isVerified === false || r.publiclyDisplayed === false) continue;
    const name =
      str(r.pageDisplayName) ??
      str(r.organisationName) ??
      str(r.organizationName) ??
      str(r.displayName) ??
      str(r.name) ??
      str(r.label) ??
      str(r.pageHandle) ??
      str(r.handle);
    if (!name) continue;
    const title = str(r.title);
    out.push(title ? `${name} · ${title}` : name);
  }
  return [...new Set(out)];
}

/** Whether an identity field may be shown to this viewer. The deployed
 *  profile mapper returns location/website with their visibility whatever
 *  it is, so the client must not display a private field the server
 *  happened to send. The owner always sees their own (the edit form needs
 *  the real value, or saving would clear it). */
export function identityFieldVisible(
  visibility: string | undefined,
  isOwn: boolean,
  isFollowing: boolean,
): boolean {
  if (isOwn) return true;
  if (visibility === undefined || visibility === "public") return true;
  if (visibility === "followers") return isFollowing;
  return false; // teams / private / anything unrecognised
}

export interface FollowResult {
  state: FollowState;
  requestId?: string;
  followerCount?: number;
}

/** The deployed follow/unfollow answer: `{relationship:
 *  "none"|"pending"|"following", following, pending, requestId?,
 *  isFollowing, profile?, followerCount?}`. The profile and count are
 *  sent only for a confirmed follow (and on unfollow), never for a
 *  pending request. An answer with no recognisable relationship throws
 *  rather than letting the UI flip locally and claim a follow the server
 *  did not confirm. */
export function normalizeFollowResult(value: unknown): FollowResult {
  const r = row(value);
  const relationship = str(r.relationship);
  let state: FollowState | null =
    relationship === "none" || relationship === "pending" || relationship === "following"
      ? relationship
      : null;
  if (!state) {
    // Defensive only: the booleans the same answer carries.
    if (r.pending === true) state = "pending";
    else if (r.following === true) state = "following";
    else if (r.following === false && r.pending === false) state = "none";
  }
  if (!state) throw new Error("modula did not confirm that follow. Try again.");
  return {
    state,
    requestId: str(r.requestId),
    followerCount: optNum(r.followerCount) ?? optNum(row(r.profile).followerCount),
  };
}

/** An identity with the server's follow answer applied. Pending keeps
 *  isFollowing false, so followers-only location/website stay withheld,
 *  and the follower count only moves when the server sent one. */
export function withFollowResult(identity: Identity, result: FollowResult): Identity {
  return {
    ...identity,
    followState: result.state,
    isFollowing: result.state === "following",
    ...(result.followerCount === undefined ? {} : { followerCount: result.followerCount }),
  };
}

export function followButtonLabel(state: FollowState): string {
  return state === "following" ? "Following" : state === "pending" ? "Requested" : "Follow";
}

export function normalizeIdentity(value: unknown): Identity {
  const r = row(value);
  const focus = row(r.focusStatus);
  // Location and website are objects on the wire, never strings:
  // location {label, visibility}, website {id, label, url, domain,
  // visibility}. A bare string is still accepted defensively.
  const location = row(r.location);
  const website = row(r.website);
  const handle = str(r.handle) ?? "";
  return {
    id: str(r.id) ?? "",
    actorId: str(r.actorId) ?? "",
    handle,
    displayName: str(r.displayName) ?? (handle ? `@${handle}` : "modula identity"),
    kind: str(r.kind) ?? "person",
    avatarUri: str(r.avatarUri) ?? str(r.avatarUrl),
    coverUri: str(r.coverUri),
    coverColour: str(r.coverColour),
    bio: typeof r.bio === "string" ? r.bio : "",
    pronouns: str(r.pronouns),
    location: str(location.label) ?? str(r.location),
    locationVisibility: str(location.visibility),
    website: str(website.url) ?? str(r.website),
    websiteVisibility: str(website.visibility),
    followerCount: num(r.followerCount),
    followingCount: num(r.followingCount),
    moduleCount: num(r.moduleCount),
    postCount: num(r.postCount),
    joinedAt: str(r.joinedAt),
    focusLabel: str(focus.label),
    focusId: str(focus.id),
    focusMessage: str(focus.message),
    visibility: str(r.visibility),
    // The deployed identity DTO carries only isFollowing, never a pending
    // flag, so a request sent in an earlier visit reads as "none" here.
    // Following again is idempotent server-side and answers "pending",
    // which is where the truth comes from — never a local guess.
    isFollowing: bool(r.isFollowing),
    followState: bool(r.isFollowing) ? "following" : "none",
    followsViewer: bool(r.followsViewer),
    isVerified: bool(r.isVerified),
    version: optNum(r.version),
    affiliations: affiliationLabels(r.affiliations),
    // Deployed badges are {id, label, icon, kind: granted|earned}.
    badges: labels(r.badges, ["label", "name", "title", "type"]),
  };
}

export interface OwnedIdentity {
  actorId: string;
  profileId: string;
  handle: string;
  displayName: string;
  kind: string;
  isPrimary: boolean;
}

export interface IdentityEdit {
  displayName: string;
  bio: string;
  location: string;
  website: string;
}

// --- Posts --------------------------------------------------------------------

export type FeedMode = "following" | "forYou" | "modules";
export type PostAudience = "public" | "followers" | "private";

/** Deployed attachment kinds are image/video/audio/pdf/document/unknown
 *  (domains/attachments/policy.ts); unknown and anything unrecognised is
 *  an opaque file, never an image guess. */
export type PostMediaKind = "image" | "video" | "audio" | "pdf" | "document" | "other";

export interface PostMedia {
  id: string;
  kind: PostMediaKind;
  /** The still that may load with the post: an image's preview, or a
   *  video's JPEG poster. Absent for audio and files, and for a video
   *  whose poster was never made. A video preview is a JPEG frame, not
   *  video (domains/attachments/derivatives.ts), so it must never be
   *  handed to a video element. */
  displayUrl?: string;
  /** The original bytes — up to 100 MiB for video. Fetched only when the
   *  person asks for them (play, load, download), never on mount. */
  originalUrl?: string;
  filename?: string;
  byteSize?: number;
  altText: string;
  caption?: string;
}

export function postMediaKind(value: string | undefined): PostMediaKind {
  switch (value?.toLowerCase()) {
    case "image":
    case "video":
    case "audio":
    case "pdf":
    case "document":
      return value.toLowerCase() as PostMediaKind;
    default:
      return "other";
  }
}

/** "42 MB" for the honest size note before a large download, or "". */
export function byteSizeLabel(byteSize: number | undefined): string {
  if (byteSize === undefined || byteSize <= 0) return "";
  if (byteSize < 1024) return `${byteSize} B`;
  const units = ["KB", "MB", "GB"];
  let size = byteSize;
  let unit = "B";
  for (const next of units) {
    if (size < 1024) break;
    size /= 1024;
    unit = next;
  }
  return `${size >= 10 ? Math.round(size) : size.toFixed(1).replace(/\.0$/, "")} ${unit}`;
}

export interface Post {
  id: string;
  author: Identity;
  createdAt: string;
  text: string;
  kind: string;
  audience?: string;
  liked: boolean;
  saved: boolean;
  reposted: boolean;
  likeCount: number;
  reactionCount: number;
  replyCount: number;
  repostCount: number;
  quoteCount: number;
  edited: boolean;
  media: PostMedia[];
  quoted: Post | null;
  linkUrl?: string;
  linkTitle?: string;
  parentPostId?: string;
}

export interface Engagement {
  liked: boolean;
  saved: boolean;
  reposted: boolean;
  likeCount: number;
  reactionCount: number;
  replyCount: number;
  repostCount: number;
  quoteCount: number;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

function normalizeMedia(r: Row): PostMedia[] {
  const out: PostMedia[] = [];
  // Attachment-pipeline content first, then legacy inline media: the deployed
  // DTO can carry either, and both must render. Poster/preview and original
  // stay separate for every kind: a video preview is a JPEG still, so
  // collapsing them into one URL put a JPEG in a video element (unplayable)
  // and audio/PDF/document bytes in an img.
  for (const entry of rows(r.content)) {
    const a = row(entry.attachment);
    const kind = postMediaKind(str(a.kind) ?? str(entry.type));
    const originalUrl = str(a.originalURL);
    const still = str(a.previewURL) ?? str(a.thumbnailURL);
    // An image may show its original when no preview was made; a video
    // still is only ever the poster, and audio/files have no still here.
    const displayUrl =
      kind === "image" ? (still ?? originalUrl) : kind === "video" ? still : undefined;
    if (!displayUrl && !originalUrl) continue;
    out.push({
      id: str(entry.id) ?? str(a.id) ?? originalUrl ?? displayUrl ?? "",
      kind,
      displayUrl,
      originalUrl,
      filename: str(a.filename),
      byteSize: optNum(a.byteSize),
      altText: str(entry.caption) ?? str(a.filename) ?? "Post media",
      caption: str(entry.caption),
    });
  }
  for (const entry of rows(r.media)) {
    const url = str(entry.url);
    if (!url || out.some((m) => m.displayUrl === url || m.originalUrl === url)) continue;
    // Legacy inline media carries one URL and usually no kind; only a
    // stated kind is trusted, and a non-image URL is the original, to be
    // fetched on request rather than on mount.
    const stated = str(entry.kind);
    const kind = stated ? postMediaKind(stated) : "image";
    out.push({
      id: str(entry.id) ?? url,
      kind,
      displayUrl: kind === "image" ? url : undefined,
      originalUrl: url,
      filename: str(entry.filename),
      byteSize: optNum(entry.byteSize),
      altText: str(entry.altText) ?? "Post image",
    });
  }
  return out;
}

export function normalizePost(value: unknown, depth = 0): Post {
  const r = row(value);
  const link = row(r.link);
  return {
    id: str(r.id) ?? "",
    author: normalizeIdentity(r.author),
    createdAt: str(r.createdAt) ?? "",
    text: typeof r.text === "string" ? r.text : "",
    kind: str(r.kind) ?? "text",
    audience: str(r.audience),
    liked: bool(r.liked),
    saved: bool(r.saved),
    reposted: bool(r.reposted),
    likeCount: num(r.likeCount),
    reactionCount: num(r.reactionCount),
    replyCount: num(r.replyCount),
    repostCount: num(r.repostCount),
    quoteCount: num(r.quoteCount),
    edited: bool(r.edited),
    media: normalizeMedia(r),
    quoted: depth === 0 && r.quotedPost ? normalizePost(r.quotedPost, 1) : null,
    linkUrl: str(link.url),
    linkTitle: str(link.title),
    parentPostId: str(r.parentPostId),
  };
}

function pageOf<T>(value: unknown, map: (entry: unknown) => T): Page<T> {
  const r = row(value);
  const items = Array.isArray(r.items) ? r.items.map(map) : [];
  const nextCursor = str(r.nextCursor) ?? null;
  return { items, nextCursor, hasMore: bool(r.hasMore) || nextCursor !== null };
}

export function feedPath(mode: FeedMode, cursor?: string | null, limit = 20): string {
  const params = new URLSearchParams({ mode, limit: String(Math.min(50, Math.max(1, limit))) });
  if (cursor) params.set("cursor", cursor);
  return `/v1/feed/home?${params.toString()}`;
}

export function newIdempotencyKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `web-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The exact deployed create-post body. The idempotency key is in the body
 *  because the Idempotency-Key header is not in CORS allowed headers. */
export function createPostBody(text: string, audience: PostAudience, idempotencyKey: string) {
  return { text: text.trim(), audience, idempotencyKey };
}

// --- Comments (snake_case on the wire) ----------------------------------------

export interface PostComment {
  id: string;
  postId: string;
  parentCommentId: string | null;
  text: string;
  depth: number;
  replyCount: number;
  createdAt: string;
  pinned: boolean;
  deleted: boolean;
  reactionTotal: number;
  author: Identity | null;
}

export function normalizeComment(value: unknown): PostComment {
  const r = row(value);
  const reactions = rows(r.reactions);
  return {
    id: str(r.comment_id) ?? str(r.id) ?? "",
    postId: str(r.post_id) ?? "",
    parentCommentId: str(r.parent_comment_id) ?? null,
    text: typeof r.text === "string" ? r.text : "",
    depth: num(r.depth),
    replyCount: num(r.reply_count),
    createdAt: str(r.created_at) ?? "",
    pinned: bool(r.pinned),
    deleted: r.deleted_at !== null && r.deleted_at !== undefined,
    reactionTotal: reactions.reduce((sum, entry) => sum + num(entry.count), 0),
    author: r.author ? normalizeIdentity(r.author) : null,
  };
}

// --- Discover and search --------------------------------------------------------

export interface TrendingTopic {
  label: string;
  tag?: string;
  count?: number;
}

export interface Discover {
  suggested: Identity[];
  topics: TrendingTopic[];
}

export interface SearchCard {
  entityType: string;
  entityId: string;
  title: string;
  excerpt?: string;
  createdAt?: string;
  affiliations: string[];
}

export function searchPath(query: string, limit = 20, type = "all"): string {
  const params = new URLSearchParams({
    q: query.trim(),
    type: ["all","posts","profiles","modules"].includes(type) ? type : "all",
    limit: String(Math.min(50, Math.max(1, limit))),
  });
  return `/v1/search?${params.toString()}`;
}

/** Index entity types in product words — never "profile" on screen. */
export function searchTypeLabel(entityType: string): string {
  switch (entityType) {
    case "profile":
      return "Identity";
    case "post":
      return "Post";
    case "module":
    case "module-release":
    case "module-record":
      return "Module";
    case "note":
      return "Note";
    case "vault-folder":
      return "Folder";
    default:
      return "Result";
  }
}

// --- Activity -------------------------------------------------------------------

export interface ActivityItem {
  id: string;
  type: string;
  body: string;
  title?: string;
  actor: Identity | null;
  aggregateCount?: number;
  /** Deployed notifications list row (repository.ts): the only deep-link
   *  facts kept. registry.ts activityDestination maps proven types only;
   *  the native-shaped server deepLink is deliberately not read. */
  resourceType?: string;
  resourceId?: string;
  readAt: string | null;
  createdAt: string;
}

export function normalizeNotification(value: unknown): ActivityItem {
  const r = row(value);
  return {
    id: str(r.id) ?? "",
    type: str(r.type) ?? "activity",
    body: typeof r.body === "string" ? r.body : "",
    title: str(r.title),
    actor: r.actor ? normalizeIdentity(r.actor) : null,
    aggregateCount: optNum(r.aggregateCount),
    resourceType: str(r.resourceType),
    resourceId: str(r.resourceId),
    readAt: str(r.readAt) ?? null,
    createdAt: str(r.createdAt) ?? "",
  };
}

/** No unread-count endpoint exists in the deployed API, so unread is derived
 *  from the page already loaded — and labelled as that page's count. */
export function unreadCount(items: ActivityItem[]): number {
  return items.filter((item) => item.readAt === null).length;
}

/** A follow request waiting on you. The deployed list is a cursor page;
 *  rows are read defensively and a row with no request id is dropped,
 *  because a request we cannot answer must not be shown as actionable. */
export interface FollowRequest {
  id: string;
  requester: Identity | null;
  createdAt: string;
}

export function normalizeFollowRequest(value: unknown): FollowRequest {
  const r = row(value);
  const who = r.requester ?? r.follower ?? r.profile ?? r.actor ?? r.from;
  return {
    id: str(r.requestId) ?? str(r.id) ?? "",
    requester: who && typeof who === "object" ? normalizeIdentity(who) : null,
    createdAt: str(r.createdAt) ?? "",
  };
}

// --- Product Hub ------------------------------------------------------------------

export interface Product {
  moduleId: string;
  productKind: string;
  name: string;
  description: string;
  publisherName: string;
  latestVersion: string | null;
  trustLevel: string;
  status: string;
  installable: boolean;
  platforms: string[];
}

export interface Installed {
  moduleId: string;
  version: string;
  status: string;
  productKind: string;
  permissionReviewRequired: boolean;
}

export function normalizeProduct(value: unknown): Product {
  const r = row(value);
  return {
    moduleId: str(r.moduleId) ?? "",
    productKind: (str(r.productKind) ?? "module").toLowerCase(),
    name: str(r.name) ?? str(r.moduleId) ?? "Unnamed",
    description: typeof r.description === "string" ? r.description : "",
    publisherName: str(r.publisherName) ?? "",
    latestVersion: str(r.latestStableVersion) ?? str(r.latestVersion) ?? null,
    trustLevel: str(r.trustLevel) ?? "",
    status: str(r.status) ?? "",
    installable: bool(r.installable),
    platforms: Array.isArray(r.platforms)
      ? r.platforms.filter((p): p is string => typeof p === "string")
      : [],
  };
}

/** Native trust words for the deployed registry trust levels — exactly
 *  `firstParty | verifiedPublisher | reviewedCommunity | untrustedManifest`
 *  (release rows and catalogue placeholders alike). Exact matches only:
 *  anything else is "Publisher not verified", so trust is never upgraded
 *  by a substring guess. */
export function trustLabel(trustLevel: string): string {
  switch (trustLevel) {
    case "firstParty":
      return "Made by modula";
    case "verifiedPublisher":
      return "Verified publisher";
    case "reviewedCommunity":
      return "Reviewed community publisher";
    default:
      return "Publisher not verified";
  }
}

// Native Product Hub district order; the game district is Gubic. Districts are
// derived from kinds actually present — a small catalogue stays one honest
// list, never a spine of promises.
const DISTRICT_ORDER: Array<[string, string]> = [
  ["module", "Modules"],
  ["game", "Gubic"],
  ["panel", "Panels"],
  ["tool", "Power-Ups"],
  ["plugin", "Plugins"],
  ["extension", "Browser extensions"],
  ["widget", "Widgets"],
  ["connector", "Connectors"],
  ["theme", "Themes"],
  ["addon", "Add-ons"],
];

export interface District {
  kind: string;
  title: string;
  items: Product[];
}

export function deriveDistricts(products: Product[]): District[] {
  const byKind = new Map<string, Product[]>();
  for (const product of products) {
    const list = byKind.get(product.productKind) ?? [];
    list.push(product);
    byKind.set(product.productKind, list);
  }
  const districts: District[] = [];
  for (const [kind, title] of DISTRICT_ORDER) {
    const items = byKind.get(kind);
    if (items?.length) districts.push({ kind, title, items });
    byKind.delete(kind);
  }
  for (const kind of [...byKind.keys()].sort()) {
    const items = byKind.get(kind) ?? [];
    if (items.length) {
      districts.push({ kind, title: kind.charAt(0).toUpperCase() + kind.slice(1) + "s", items });
    }
  }
  return districts;
}

export function productStateLabel(product: Product, installed?: Installed): string {
  if (installed) return `Yours · version ${installed.version}`;
  const status = product.status.toLowerCase();
  if (status.includes("revoked")) return "Revoked";
  if (status.includes("planned") || status.includes("soon")) return "Coming soon";
  if (!product.installable) return "Not available yet";
  return product.latestVersion ? `Version ${product.latestVersion}` : "Available in the app";
}

// --- Settings ---------------------------------------------------------------------

export interface Appearance {
  mode: string;
  variant: string;
  reduceMotion: boolean;
  reduceTransparency: boolean;
  increaseContrast: boolean;
  version?: number;
}

export interface AppPreferences {
  preferences: Record<string, unknown>;
  version?: number;
}

export interface AccountSession {
  id: string;
  label: string;
  createdAt?: string;
  lastSeenAt?: string;
  current: boolean;
}

export interface NotificationPreferences {
  /** The flat deployed DTO, kept whole so a PATCH answer replaces it. */
  values: Record<string, unknown>;
  version?: number;
}

export interface NotificationSwitch {
  key: string;
  label: string;
  value: boolean;
}

// The deployed notification-preferences DTO is flat: per-type booleans plus
// frequency, digestMode, quietHours, channel/category/module records,
// bundleStyle, version, updatedAt. PATCH is partial and flat too (unknown
// or wrong-typed fields are ignored server-side, expectedVersion is
// honoured). Only the switches below are offered, in this order and only
// when the server really returned a boolean for them — never every boolean
// in the payload humanised, and never webPushEnabled, which would pretend
// a browser subscription this client has not made.
const NOTIFICATION_SWITCHES: Array<[string, string]> = [
  ["followEnabled", "New followers"],
  ["likeEnabled", "Likes"],
  ["reactionEnabled", "Reactions"],
  ["repostEnabled", "Reposts"],
  ["quoteEnabled", "Quotes"],
  ["replyEnabled", "Replies"],
  ["commentEnabled", "Comments"],
  ["mentionEnabled", "Mentions"],
  ["moduleEventEnabled", "Module events"],
  ["extensionEnabled", "Extensions"],
  ["adminAnnouncementEnabled", "modula announcements"],
  ["liveEnabled", "Live"],
  ["connectorFailureEnabled", "Connector problems"],
  ["aiCompletionEnabled", "AI finished"],
  ["automationFailureEnabled", "Automation problems"],
  ["inAppEnabled", "In modula"],
  ["emailEnabled", "By email"],
  ["digestMode", "Digest instead of one by one"],
];

export function notificationSwitches(
  preferences: NotificationPreferences | null,
): NotificationSwitch[] {
  if (!preferences) return [];
  return NOTIFICATION_SWITCHES.flatMap(([key, label]) =>
    typeof preferences.values[key] === "boolean"
      ? [{ key, label, value: preferences.values[key] as boolean }]
      : [],
  );
}

/** A sessions row label. Deployed rows are a bare array of `{sessionId,
 *  status, createdAt, lastSeenAt, expiresAt, userAgent?, current,
 *  platform: ios|android|web|unknown, clientName?}` — "unknown" is a real
 *  platform value, so it must never become the label. */
export function sessionLabel(r: Row): string {
  const client = str(r.clientName) ?? str(r.deviceName);
  if (client) return brandCase(client);
  switch (str(r.platform)) {
    case "ios":
      return "modula on iOS";
    case "android":
      return "modula on Android";
    case "web":
      return "modula on the web";
    default:
      return "Signed-in session";
  }
}

/** feed.defaultMode uses "for-you"; the feed API mode is "forYou". */
export function feedModeFromPreference(value: unknown): FeedMode | null {
  if (value === "following") return "following";
  if (value === "for-you" || value === "forYou") return "forYou";
  if (value === "modules") return "modules";
  return null;
}

export function feedModePreference(mode: FeedMode): string {
  return mode === "forYou" ? "for-you" : mode;
}

/** The saved home-feed default, or null when nothing was ever saved. The
 *  deployed GET always resolves every key (feed.defaultMode defaults to
 *  "following") and reports version 0 when no preferences row exists, so
 *  version 0 is the only honest "not chosen yet" signal — without it a
 *  brand-new account would open on an empty Following feed it never chose. */
export function savedFeedMode(preferences: AppPreferences | null): FeedMode | null {
  if (!preferences || preferences.version === 0) return null;
  return feedModeFromPreference(preferences.preferences["feed.defaultMode"]);
}

/** Which design-contract theme an appearance asks for, or null for system
 *  (the browser's own light/dark then decides). */
export function themeFromAppearance(appearance: Appearance): string | null {
  if (appearance.mode === "system") return null;
  if (
    (appearance.mode === "dark" || appearance.mode === "dim") &&
    (appearance.variant === "forest" || appearance.variant === "plum")
  ) {
    return appearance.variant;
  }
  if (["light", "dim", "dark", "oled"].includes(appearance.mode)) return appearance.mode;
  return null;
}

// --- The API ------------------------------------------------------------------------

function defaultFetch(): FetchFn {
  const impl = (globalThis as { fetch?: unknown }).fetch;
  if (typeof impl !== "function") throw new Error("No fetch implementation available");
  return impl as FetchFn;
}

export function createAppApi(session: SessionLike, fetchFn: FetchFn = defaultFetch()) {
  const get = <T>(path: string): Promise<T> => session.authedJson<T>(path);
  const send = (path: string, method: string, body?: unknown): Promise<unknown> =>
    session.authedFetch(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  return {
    // Identity
    async identity(handle: string): Promise<Identity> {
      return normalizeIdentity(await get(`/v1/profiles/${encodeURIComponent(handle)}`));
    },
    async editIdentity(edit: IdentityEdit, expectedVersion?: number): Promise<Identity> {
      // Location/website patch as objects or null, never strings: the
      // deployed write reads location.label / website.url, so a string
      // (even a non-empty one) normalises to null and would wipe the
      // field. Empty means null — an explicit clear. Omitting visibility
      // keeps the stored one server-side; a scheme-less website gets
      // https, because the server only accepts a full http(s) URL.
      const location = edit.location.trim();
      const website = edit.website.trim();
      const body: Row = {
        displayName: edit.displayName.trim(),
        bio: edit.bio.trim(),
        location: location ? { label: location } : null,
        website: website
          ? { url: website.includes("://") ? website : `https://${website}` }
          : null,
      };
      if (expectedVersion !== undefined) body.expectedVersion = expectedVersion;
      return normalizeIdentity(await send("/v1/profiles/me", "PATCH", body));
    },
    async identities(): Promise<OwnedIdentity[]> {
      const value = await get<unknown>("/v1/me/identities");
      const list = Array.isArray(value) ? value : (row(value).items ?? []);
      return rows(list).map((r) => ({
        actorId: str(r.actorId) ?? "",
        profileId: str(r.profileId) ?? "",
        handle: str(r.handle) ?? "",
        displayName: str(r.displayName) ?? str(r.handle) ?? "Identity",
        kind: str(r.kind) ?? "person",
        isPrimary: bool(r.isPrimary),
      }));
    },
    // The server's relationship, never an assumption: following a
    // non-public identity answers "pending". DELETE also cancels a
    // pending request server-side, so one route covers both off states.
    async follow(profileId: string, on: boolean): Promise<FollowResult> {
      return normalizeFollowResult(
        await send(`/v1/profiles/${encodeURIComponent(profileId)}/follow`, on ? "POST" : "DELETE"),
      );
    },

    // Feed and posts
    async feed(mode: FeedMode, cursor?: string | null): Promise<Page<Post>> {
      return pageOf(await get(feedPath(mode, cursor)), (entry) => normalizePost(entry));
    },
    async identityPosts(handle: string, cursor?: string | null): Promise<Page<Post>> {
      const params = new URLSearchParams({ limit: "20" });
      if (cursor) params.set("cursor", cursor);
      return pageOf(
        await get(`/v1/profiles/${encodeURIComponent(handle)}/posts?${params.toString()}`),
        (entry) => normalizePost(entry),
      );
    },
    async createPost(
      text: string,
      audience: PostAudience,
      idempotencyKey: string = newIdempotencyKey(),
    ): Promise<Post> {
      return normalizePost(await send("/v1/posts", "POST", createPostBody(text, audience, idempotencyKey)));
    },
    async deletePost(postId: string): Promise<void> {
      await send(`/v1/posts/${encodeURIComponent(postId)}`, "DELETE");
    },
    async engage(postId: string, action: "like" | "save" | "repost", on: boolean): Promise<Engagement> {
      const r = row(
        await send(`/v1/posts/${encodeURIComponent(postId)}/${action}`, on ? "POST" : "DELETE"),
      );
      return {
        liked: bool(r.liked),
        saved: bool(r.saved),
        reposted: bool(r.reposted),
        likeCount: num(r.likeCount),
        reactionCount: num(r.reactionCount),
        replyCount: num(r.replyCount),
        repostCount: num(r.repostCount),
        quoteCount: num(r.quoteCount),
      };
    },
    async comments(postId: string): Promise<PostComment[]> {
      const value = row(await get(`/v1/posts/${encodeURIComponent(postId)}/comments`));
      return (Array.isArray(value.items) ? value.items : []).map(normalizeComment);
    },
    async addComment(postId: string, text: string): Promise<void> {
      await send(`/v1/posts/${encodeURIComponent(postId)}/comments`, "POST", { text: text.trim() });
    },

    // Discover and search
    async discover(): Promise<Discover> {
      const r = row(await get("/v1/discover"));
      return {
        suggested: (Array.isArray(r.suggestedProfiles) ? r.suggestedProfiles : []).map(
          normalizeIdentity,
        ),
        // Deployed trending topics are {id: "topic-tag-<tag>", label:
        // "#<tag>", postCount, score, rankBasis} — there is no tag/slug
        // field, so the tag comes from the id, then the label.
        topics: rows(r.trendingTopics)
          .map((t) => {
            const label = str(t.label) ?? str(t.title) ?? str(t.name) ?? str(t.tag) ?? "";
            const id = str(t.id) ?? "";
            const tag =
              str(t.tag) ??
              str(t.slug) ??
              (id.startsWith("topic-tag-") ? id.slice("topic-tag-".length) || undefined : undefined) ??
              (label.startsWith("#") ? label.slice(1) || undefined : undefined);
            return {
              label,
              tag,
              count: optNum(t.postCount) ?? optNum(t.count) ?? optNum(t.uses),
            };
          })
          .filter((t) => t.label !== ""),
      };
    },
    async explore(cursor?: string | null): Promise<Page<Post>> {
      const params = new URLSearchParams({ limit: "20" });
      if (cursor) params.set("cursor", cursor);
      // Deployed cells are {kind: "post", id, media: first ready
      // image/video summary | null, post: full post DTO} in a cursor page
      // (plus ranking: "explore-v1"). The post already carries its media,
      // so the cell summary is not needed to render honestly.
      const page = pageOf(await get(`/v1/discover/explore?${params.toString()}`), (entry) => {
        const cell = row(entry);
        return normalizePost(cell.post ?? entry);
      });
      return { ...page, items: page.items.filter((p) => p.id !== "") };
    },
    async search(query: string, type = "all"): Promise<SearchCard[]> {
      const r = row(await get(searchPath(query, 20, type)));
      return rows(r.results).map((entry) => ({
        entityType: str(entry.entityType) ?? "result",
        entityId: str(entry.entityId) ?? "",
        title: str(entry.title) ?? searchTypeLabel(str(entry.entityType) ?? "result"),
        excerpt: str(entry.excerpt),
        createdAt: str(entry.createdAt),
        affiliations: affiliationLabels(entry.affiliations),
      }));
    },

    // Activity
    async notifications(cursor?: string | null): Promise<Page<ActivityItem>> {
      const params = new URLSearchParams({ limit: "30" });
      if (cursor) params.set("cursor", cursor);
      return pageOf(await get(`/v1/notifications?${params.toString()}`), normalizeNotification);
    },
    markRead(id: string): Promise<unknown> {
      return send(`/v1/notifications/${encodeURIComponent(id)}/read`, "POST");
    },
    markAllRead(): Promise<unknown> {
      return send("/v1/notifications/read-all", "POST");
    },
    async followRequests(): Promise<Page<FollowRequest>> {
      // The whole page, hasMore included: 30 loaded with more behind them
      // is "30+", never a total. Unactionable rows are dropped, the cursor
      // truth is not.
      const value = await get<unknown>("/v1/profiles/me/follow-requests?limit=30");
      const page = Array.isArray(value)
        ? { items: value.map(normalizeFollowRequest), nextCursor: null, hasMore: false }
        : pageOf(value, normalizeFollowRequest);
      return { ...page, items: page.items.filter((request) => request.id !== "") };
    },
    answerFollowRequest(id: string, accept: boolean): Promise<unknown> {
      return send(
        `/v1/follow-requests/${encodeURIComponent(id)}/${accept ? "accept" : "reject"}`,
        "POST",
      );
    },

    // Product Hub. Browsing and installed state only: no web host has proved
    // load-use-persist-uninstall, so this API deliberately has no install,
    // open or run call.
    // One page of 50, with the deployed nextCursor kept: callers must be
    // able to say "the first 50" instead of pretending the page is the
    // whole catalogue.
    async products(): Promise<Page<Product>> {
      return pageOf(await get("/v1/registry/products?productKind=all&limit=50"), normalizeProduct);
    },
    async publicProducts(): Promise<Page<Product>> {
      const value = await requestJson<unknown>(
        fetchFn,
        `${GREENFIELD_API_ORIGIN}/v1/registry/products?productKind=all&limit=50`,
        { method: "GET", headers: { Accept: "application/json" } },
      );
      return pageOf(value, normalizeProduct);
    },
    async installed(): Promise<Installed[]> {
      const value = await get<unknown>("/v1/modules/installed");
      const list = Array.isArray(value) ? value : (row(value).items ?? []);
      return rows(list).map((r) => ({
        moduleId: str(r.moduleId) ?? "",
        version: str(r.version) ?? "",
        status: str(r.status) ?? "",
        productKind: (str(r.productKind) ?? "module").toLowerCase(),
        permissionReviewRequired: bool(r.permissionReviewRequired),
      }));
    },

    // Moliboo. Genesis is DNA data with no artwork URL, and there is no
    // Moliboo chat endpoint — the UI says so instead of faking either.
    moliboo(): Promise<GenesisCompanion> {
      return get<GenesisCompanion>("/v1/me/moliboo/genesis");
    },
    async nameMoliboo(name: string): Promise<void> {
      await send("/v1/me/moliboo/genesis/name", "POST", { name: name.trim() });
    },

    // Settings
    async appearance(): Promise<Appearance> {
      const r = row(await get("/v1/accounts/me/appearance"));
      return {
        mode: str(r.mode) ?? "system",
        variant: str(r.variant) ?? "standard",
        reduceMotion: bool(r.reduceMotion),
        reduceTransparency: bool(r.reduceTransparency),
        increaseContrast: bool(r.increaseContrast),
        version: optNum(r.version),
      };
    },
    // Appearance PATCH is flat and partial ({mode, expectedVersion?} is
    // the deployed shape; a version mismatch is a 409).
    async patchAppearance(patch: Row, expectedVersion?: number): Promise<Appearance> {
      const r = row(await withVersionConflictRetry(expectedVersion,
        (version) => send("/v1/accounts/me/appearance", "PATCH",
          version === undefined ? { ...patch } : { ...patch, expectedVersion: version }),
        async () => optNum(row(await get("/v1/accounts/me/appearance")).version)));
      return {
        mode: str(r.mode) ?? "system",
        variant: str(r.variant) ?? "standard",
        reduceMotion: bool(r.reduceMotion),
        reduceTransparency: bool(r.reduceTransparency),
        increaseContrast: bool(r.increaseContrast),
        version: optNum(r.version),
      };
    },
    async appPreferences(): Promise<AppPreferences> {
      const r = row(await get("/v1/accounts/me/app-preferences"));
      return { preferences: row(r.preferences), version: optNum(r.version) };
    },
    async patchAppPreferences(
      preferences: Record<string, unknown>,
    ): Promise<AppPreferences> {
      // Exactly {preferences: {...}} and nothing else: the deployed
      // validator rejects any other wrapper key, so an expectedVersion
      // here would 400 the whole patch. There is no optimistic locking on
      // this route; the answer carries the new version.
      const r = row(await send("/v1/accounts/me/app-preferences", "PATCH", { preferences }));
      return { preferences: row(r.preferences), version: optNum(r.version) };
    },
    async notificationPreferences(): Promise<NotificationPreferences> {
      const values = row(await get("/v1/accounts/me/notification-preferences"));
      return { values, version: optNum(values.version) };
    },
    async patchNotificationPreferences(
      patch: Row,
      expectedVersion?: number,
    ): Promise<NotificationPreferences> {
      const values = row(await withVersionConflictRetry(expectedVersion,
        (version) => send("/v1/accounts/me/notification-preferences", "PATCH",
          version === undefined ? { ...patch } : { ...patch, expectedVersion: version }),
        async () => optNum(row(await get("/v1/accounts/me/notification-preferences")).version)));
      return { values, version: optNum(values.version) };
    },
    async accountSessions(): Promise<AccountSession[]> {
      const value = await get<unknown>("/v1/accounts/me/sessions");
      const list = Array.isArray(value) ? value : (row(value).items ?? row(value).sessions ?? []);
      return rows(list).map((r) => ({
        id: str(r.sessionId) ?? str(r.id) ?? "",
        label: sessionLabel(r),
        createdAt: str(r.createdAt),
        lastSeenAt: str(r.lastSeenAt) ?? str(r.lastUsedAt) ?? str(r.updatedAt),
        current: bool(r.current) || bool(r.isCurrent),
      }));
    },
  };
}

export type AppApi = ReturnType<typeof createAppApi>;

// --- Presentation helpers shared by components and tests ------------------------

export function initials(name: string): string {
  const words = name.replace(/^@/, "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "M";
  return words
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
}

export function relativeTime(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const seconds = Math.round((now - then) / 1000);
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}d`;
  return new Date(then).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(new Date(then).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  });
}

export function longDate(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : "";
}

export function countLabel(n: number): string {
  if (n <= 0) return "";
  if (n < 1000) return String(n);
  if (n < 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1000000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}m`;
}

/** A safe http(s) link, or null. User text is never turned into HTML; the one
 *  place a URL becomes an href is an identity's website, and only http(s). */
export function safeWebUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
