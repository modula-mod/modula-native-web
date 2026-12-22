// Web v3 surfaces, verified read-only against the deployed Greenfield
// fd79f336d97bf38c0810b962714933fd6f23fd2d *source handlers* (migration
// 187) on 2026-12-15 — feeds/service.ts, discovery/topic-feeds.ts,
// audio-rooms, settings-v2 insights, stories, channels, modules/
// registry-service.ts, module-reviews, handle-rarity, gubic,
// starter-packs and app/register-collections-drafts-routes.ts. Every
// normaliser below reads the DTO those handlers actually return;
// tests/v3.test.ts pins each shape. Only registered
// routes appear here. No chat/E2EE, payments, contribution running,
// Moliboo chat or signing call exists in this file. The In-Mail
// namespace below is read-only (GET only) against the live
// /v1/in-mail routes verified 2026-12-22 — no compose, reply, move,
// read-state or draft-send call exists here either.
import {
  normalizeIdentity,
  normalizePost,
  normalizeProduct,
  type Identity,
  type Page,
  type Post,
  type Product,
  type SessionLike,
} from "./api";

type Row = Record<string, unknown>;
const row = (v: unknown): Row =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : {};
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(row) : []);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const opt = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown) => v === true;
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : [];
const enc = encodeURIComponent;

/** A cursor page whose rows live under `items` (or a bare array). Surfaces
 *  whose rows live elsewhere ({rooms}, {reviews}) never use this. */
function page<T>(v: unknown, m: (x: unknown) => T): Page<T> {
  const r = row(v);
  const items = (Array.isArray(v) ? v : Array.isArray(r.items) ? r.items : []).map(m);
  const nextCursor = str(r.nextCursor) ?? null;
  return { items, nextCursor, hasMore: bool(r.hasMore) || nextCursor !== null };
}
const qs = (o: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o))
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

/** ApiError carries status/code; duck-typed so tests need no client import. */
export const isNotFound = (e: unknown) =>
  row(e).status === 404 || row(e).code === "NOT_FOUND";

// --- Feed items (feeds/service.ts FeedPage, topic-feeds.ts) -----------------
// A page of FeedItem wrappers {kind, id, rankScore, rankedAt, payload},
// never bare posts. Only kind "post" (payload is the post DTO) and kind
// "reel" with its real payload.post render as posts here; every other kind
// (trending-topic, featured-module, suggested-profile, media, news, live)
// is counted and said plainly, never turned into a blank post.
export interface FeedItemsPage extends Page<Post> {
  skippedKinds: string[];
  unavailableReason: string | null;
}
export function normalizeFeedItems(v: unknown): FeedItemsPage {
  const r = row(v);
  const items: Post[] = [];
  const skippedKinds: string[] = [];
  for (const item of rows(r.items)) {
    const kind = str(item.kind) ?? "unknown";
    const payload = row(item.payload);
    const post =
      kind === "post" ? payload : kind === "reel" && item.payload ? row(payload.post) : null;
    if (post && str(post.id)) items.push(normalizePost(post));
    else skippedKinds.push(kind);
  }
  const nextCursor = str(r.nextCursor) ?? null;
  return {
    items,
    nextCursor,
    hasMore: bool(r.hasMore) || nextCursor !== null,
    skippedKinds,
    // Topic Local with no identity location: "no-location", not an empty list.
    unavailableReason: str(r.unavailableReason) ?? null,
  };
}

// --- Channels -----------------------------------------------------------------
export interface Channel {
  id: string; title: string; description: string; icon: string | null;
  ownerHandle: string | null; followerCount: number; messageCount: number;
  followed: boolean; owned: boolean; version: number; createdAt: string;
}
export interface PollOption { id: string; text: string; voteCount: number | null }
export interface ChannelPoll {
  id: string; question: string | null; options: PollOption[]; closesAt: string;
  closed: boolean; viewerOptionId: string | null; totalVotes: number | null;
  allowVoteChanges: boolean;
}
export interface ChannelMessage {
  id: string; kind: string; text: string | null;
  media: { kind: string; url: string } | null; poll: ChannelPoll | null;
  reactionTotal: number; viewerReaction: string | null; createdAt: string;
}
export function normalizeChannel(v: unknown): Channel {
  const r = row(v);
  return {
    id: str(r.id) ?? "", title: str(r.title) ?? "Channel",
    description: typeof r.description === "string" ? r.description : "",
    icon: str(r.icon) ?? null, ownerHandle: str(r.ownerHandle) ?? null,
    followerCount: num(r.followerCount), messageCount: num(r.messageCount),
    followed: bool(r.followed), owned: bool(r.owned),
    version: num(r.version), createdAt: str(r.createdAt) ?? "",
  };
}
export function normalizePoll(v: unknown): ChannelPoll | null {
  if (!v || typeof v !== "object") return null;
  const r = row(v);
  return {
    id: str(r.id) ?? "", question: str(r.question) ?? null,
    options: rows(r.options)
      .map((o) => ({ id: str(o.id) ?? "", text: str(o.text) ?? "", voteCount: opt(o.voteCount) }))
      .filter((o) => o.id && o.text),
    closesAt: str(r.closesAt) ?? "",
    closed: bool(r.closed) || r.status === "cancelled",
    viewerOptionId: str(r.viewerOptionId) ?? null,
    totalVotes: opt(r.totalVotes), allowVoteChanges: bool(r.allowVoteChanges),
  };
}
export function normalizeChannelMessage(v: unknown): ChannelMessage {
  const r = row(v), m = row(r.media), x = row(r.reactions);
  return {
    id: str(r.id) ?? "", kind: str(r.kind) ?? "text",
    text: typeof r.text === "string" ? r.text : null,
    media: str(m.url) ? { kind: str(m.kind) ?? "photo", url: str(m.url)! } : null,
    poll: normalizePoll(r.poll),
    reactionTotal: num(x.total), viewerReaction: str(x.viewerReaction) ?? null,
    createdAt: str(r.createdAt) ?? "",
  };
}
export const pollPercent = (o: PollOption, total: number | null) =>
  o.voteCount === null || !total ? null : Math.round((o.voteCount / total) * 100);

// --- Communities / simple lists ------------------------------------------------
export interface Community {
  id: string; name: string; description: string; category: string;
  visibility: string; memberCount: number; membership: string;
  viewerRole: string | null; version: number;
}
export const normalizeCommunity = (v: unknown): Community => {
  const r = row(row(v).community ?? v);
  return {
    id: str(r.id) ?? "", name: str(r.name) ?? "Community",
    description: typeof r.description === "string" ? r.description : "",
    category: str(r.category) ?? "", visibility: str(r.visibility) ?? "public",
    memberCount: num(r.memberCount), membership: str(r.membership) ?? "none",
    viewerRole: str(r.viewerRole) ?? null, version: num(r.version),
  };
};
/** Feeds, topics, own starter packs and collections only — every surface
 *  with its own DTO (rooms, games, reviews…) has its own normaliser. */
export interface Simple {
  id: string; title: string; description: string; meta: string;
  count: number | null; pinned: boolean; followed: boolean;
  version: number; createdAt: string;
}
const simple = (v: unknown): Simple => {
  const r = row(v);
  return {
    id: str(r.id) ?? str(r.slug) ?? "",
    title: str(r.title) ?? str(r.name) ?? str(r.slug) ?? "Untitled",
    description: typeof r.description === "string" ? r.description : "",
    meta: [
      str(r.author),
      str(r.ownerHandle) ? `@${str(r.ownerHandle)}` : undefined,
      str(r.kind),
      bool(r.requiresLocation) ? "needs your identity location" : undefined,
    ].filter(Boolean).join(" · "),
    count: opt(r.memberCount) ?? opt(r.itemCount),
    pinned: bool(r.pinned), followed: bool(r.followed),
    version: num(r.version), createdAt: str(r.createdAt) ?? str(r.updatedAt) ?? "",
  };
};
export interface Draft {
  id: string; text: string; audience: string; state: string;
  version: number; updatedAt: string;
}
/** A collection-items cursor page. The deployed item DTO
 *  (domains/collections/service.ts itemDto) carries `available` and a
 *  nullable `post` — a deleted save or a post the viewer can no longer
 *  see — so unavailable items are counted and said plainly, never
 *  dropped into a false empty collection. */
export interface CollectionItemsPage extends Page<Post> {
  unavailableItems: number;
}
export interface Reel {
  id: string; caption: string; author: Identity; post: Post | null;
  likeCount: number; replyCount: number;
}

// --- Audio rooms (audio-rooms/service.ts) --------------------------------------
// GET /v1/audio-rooms returns {rooms, nextCursor} for ONE status (default
// live); capabilities are {capabilities: {enabled, …}} and the list handler
// itself does not refuse when disabled, so the gate is the client's job.
/** One person the room DTO lists (host, a co-host or a speaker). The wire
 *  shape is the participant object the host also uses — never an identity
 *  DTO — so only the fields it actually carries are read. */
export interface AudioRoomParticipant {
  id: string; handle: string; displayName: string; role: string;
  state: string; handRaised: boolean; mutedByHost: boolean;
  joinedAt: string | null; leftAt: string | null;
}
export function normalizeAudioRoomParticipant(v: unknown): AudioRoomParticipant {
  const r = row(v);
  return {
    id: str(r.id) ?? "", handle: str(r.handle) ?? "",
    displayName: str(r.displayName) ?? "",
    role: str(r.role) ?? "", state: str(r.state) ?? "",
    handRaised: bool(r.handRaised), mutedByHost: bool(r.mutedByHost),
    joinedAt: str(r.joinedAt) ?? null, leftAt: str(r.leftAt) ?? null,
  };
}
export interface AudioRoom {
  id: string; title: string; description: string; status: string;
  hostHandle: string; hostName: string; speakerCount: number;
  listenerCount: number; scheduledAt: string | null; startedAt: string | null;
  endedAt: string | null; createdAt: string | null; updatedAt: string | null;
  recordingEnabled: boolean; viewerRole: string | null;
  host: AudioRoomParticipant | null;
  coHosts: AudioRoomParticipant[]; speakers: AudioRoomParticipant[];
}
export function normalizeAudioRoom(v: unknown): AudioRoom {
  const r = row(v), host = row(r.host);
  const hasHost = Object.keys(host).length > 0;
  return {
    id: str(r.id) ?? "", title: str(r.title) ?? "Audio room",
    description: typeof r.description === "string" ? r.description : "",
    status: str(r.status) ?? "",
    hostHandle: str(host.handle) ?? "", hostName: str(host.displayName) ?? "",
    speakerCount: num(r.speakerCount), listenerCount: num(r.listenerCount),
    scheduledAt: str(r.scheduledAt) ?? null, startedAt: str(r.startedAt) ?? null,
    endedAt: str(r.endedAt) ?? null, createdAt: str(r.createdAt) ?? null,
    updatedAt: str(r.updatedAt) ?? null,
    recordingEnabled: bool(r.recordingEnabled),
    viewerRole: str(r.viewerRole) ?? null,
    host: hasHost ? normalizeAudioRoomParticipant(r.host) : null,
    coHosts: rows(r.coHosts).map(normalizeAudioRoomParticipant),
    speakers: rows(r.speakers).map(normalizeAudioRoomParticipant),
  };
}
/** The people a room actually lists, host first, each person once. The
 *  server counts (speakerCount/listenerCount) can cover people the DTO
 *  does not list, so a short list is never presented as everyone. */
export function roomListedParticipants(room: AudioRoom): AudioRoomParticipant[] {
  const seen = new Set<string>(); const out: AudioRoomParticipant[] = [];
  for (const p of [room.host, ...room.coHosts, ...room.speakers]) {
    if (!p) continue;
    const key = p.id || p.handle;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(p);
  }
  return out;
}
/** GET /v1/audio-rooms/capabilities answers {capabilities: {enabled,
 *  maxSpeakers, maxCoHosts, recording}}. Those are the ONLY capability
 *  fields the server returns: none of them enables joining from the web,
 *  and no join route is wired in this file. */
export interface AudioRoomCapabilities {
  enabled: boolean; maxSpeakers: number; maxCoHosts: number; recording: boolean;
}
export function normalizeAudioRoomCapabilities(v: unknown): AudioRoomCapabilities {
  const caps = row(row(v).capabilities);
  return {
    enabled: bool(caps.enabled), maxSpeakers: num(caps.maxSpeakers),
    maxCoHosts: num(caps.maxCoHosts), recording: bool(caps.recording),
  };
}
export interface AudioRoomJoinState {
  canJoin: false; label: string; message: string;
}
/** Join state is derived only from the room status and the capabilities
 *  above. Because no capability enables a web join and there is no wired
 *  join endpoint, canJoin is always false here — the label says which
 *  honest reason applies instead of offering an inert join button. */
export function audioRoomJoinState(room: AudioRoom, caps: AudioRoomCapabilities): AudioRoomJoinState {
  if (!caps.enabled) return { canJoin: false, label: "Joining is unavailable", message: "The server says audio rooms are switched off right now, so this room cannot be joined." };
  if (room.status === "scheduled") return { canJoin: false, label: "This room has not started yet", message: "It is scheduled, not live. Joining audio is not available in the browser, so there is nothing to join from the web yet." };
  if (room.status !== "live") return { canJoin: false, label: "This room is not live", message: "Only a live room could be joined, and joining audio is not available in the browser." };
  return { canJoin: false, label: "Joining is not available in the browser", message: "You can read this room's details here, but modula on the web cannot join its audio — there is no speaking or listening in the browser. The app is where live audio rooms happen." };
}
export function normalizeAudioRoomsPage(v: unknown): Page<AudioRoom> {
  const r = row(v);
  const nextCursor = str(r.nextCursor) ?? null;
  return {
    items: rows(r.rooms).map(normalizeAudioRoom).filter((x) => x.id),
    nextCursor, hasMore: nextCursor !== null,
  };
}
export interface AudioRooms {
  enabled: boolean; capabilities: AudioRoomCapabilities;
  live: Page<AudioRoom>; scheduled: Page<AudioRoom>;
  liveError: unknown; scheduledError: unknown;
}
const emptyPage = <T,>(): Page<T> => ({ items: [], nextCursor: null, hasMore: false });

// --- Stories rail (stories/service.ts StoryRailEntry) --------------------------
// No `seen` field exists: ringState is the truth, and the rail prepends an
// `add:<actor>` owner entry with itemCount 0. Story creation is not on the
// web, so that entry is excluded rather than labelled "New".
export interface StoryRailEntry {
  id: string; title: string; handle: string; ringState: string;
  itemCount: number; unviewedCount: number; isOwner: boolean;
}
export function storyRingLabel(s: StoryRailEntry): string {
  switch (s.ringState) {
    case "unviewed": return "New";
    case "partial": return `${s.unviewedCount} still to see`;
    case "viewed": return "Seen";
    case "owner": return "Your story";
    case "uploading": return "Your story is uploading";
    case "failed": return "Your story failed to upload";
    default: return s.ringState;
  }
}
export function normalizeStoriesRail(v: unknown): StoryRailEntry[] {
  return rows(row(v).items)
    .filter((r) => !(str(r.groupId) ?? "").startsWith("add:"))
    .map((r) => ({
      id: str(r.groupId) ?? "",
      title: str(r.displayName) ?? str(r.handle) ?? "Story",
      handle: str(r.handle) ?? "",
      ringState: str(r.ringState) ?? "",
      itemCount: num(r.itemCount), unviewedCount: num(r.unviewedCount),
      isOwner: bool(r.isOwner),
    }))
    .filter((x) => x.id);
}

// --- Creator insights (settings-v2/service.ts insights) ------------------------
// Figures are nested under totals; impressions are notTracked; view days
// before viewTrackingSince (or all of them, while it is null) were never
// recorded, so they are null here — never real zeroes.
export interface CreatorInsights {
  days: number; generatedAt: string;
  totals: Record<string, number>;
  viewTrackingSince: string | null;
  series: Array<Record<string, number | string | null>>;
  topPosts: Array<{
    postId: string; kind: string; excerpt: string; createdAt: string;
    likes: number; reactions: number; replies: number; reposts: number;
    shares: number; saves: number; views: number;
  }>;
  notTracked: string[];
}
export const CREATOR_VIEW_KEYS = ["postViews", "profileViews", "reach"] as const;
export function normalizeCreatorInsights(v: unknown): CreatorInsights {
  const r = row(v), totals = row(r.totals);
  const viewTrackingSince = str(r.viewTrackingSince) ?? null;
  const totalKeys = [
    "likes", "reactions", "comments", "shares", "saves", "newFollowers",
    "posts", "storyViews", "postViews", "profileViews", "reach", "followers",
  ];
  return {
    days: num(r.days), generatedAt: str(r.generatedAt) ?? "",
    totals: Object.fromEntries(totalKeys.map((k) => [k, num(totals[k])])),
    viewTrackingSince,
    series: rows(r.series).map((p) => {
      const date = str(p.date) ?? "";
      const tracked = viewTrackingSince !== null && date >= viewTrackingSince;
      const out: Record<string, number | string | null> = { date };
      for (const k of totalKeys) {
        if (k === "followers") continue;
        out[k] = (CREATOR_VIEW_KEYS as readonly string[]).includes(k) && !tracked
          ? null
          : num(p[k]);
      }
      return out;
    }),
    topPosts: rows(r.topPosts).map((p) => ({
      postId: str(p.postId) ?? "", kind: str(p.kind) ?? "",
      excerpt: typeof p.excerpt === "string" ? p.excerpt : "",
      createdAt: str(p.createdAt) ?? "",
      likes: num(p.likes), reactions: num(p.reactions), replies: num(p.replies),
      reposts: num(p.reposts), shares: num(p.shares), saves: num(p.saves),
      views: num(p.views),
    })),
    notTracked: strings(r.notTracked),
  };
}

// --- Product detail (modules/registry-service.ts getModule) -------------------
// The top level IS the module detail; its `product` field is only an MPS
// projection or null and is never normalised as the catalogue summary.
// Detail carries trust (not trustLevel), publisher {publisherId,
// displayName}, permissions [{permission, reason, risk?}], compatibility
// {platforms, …} and installability {status, reason} — no summary
// platforms/installable/publisherId/publisherName. Placeholders have
// compatibility {} and no permissions. The catalogue summary the person
// clicked is kept only as a fallback for facts the detail omits.
export interface ProductPermission { permission: string; reason: string; risk: string | null }
export interface ProductVersion {
  releaseId: string; version: string; releaseChannel: string;
  releaseState: string; publishedAt: string | null;
}
export interface ProductReview {
  reviewId: string; version: string; rating: number;
  reviewText: string | null; authorHandle: string | null;
  isOwnReview: boolean; createdAt: string;
}
export interface PublisherRow {
  publisherId: string; displayName: string; website: string | null;
  status: string; trustLevel: string;
}
export interface ProductDetail {
  product: Product; publisherId: string; platforms: string[];
  permissions: ProductPermission[];
  installabilityStatus: string; installabilityReason: string;
  versions: ProductVersion[]; versionsError: unknown;
  reviews: ProductReview[];
  reviewAggregates: { count: number; average: number | null } | null;
  reviewsNextCursor: string | null; reviewsError: unknown;
  reviewsUnavailable: boolean;
  publisher: PublisherRow | null; publisherError: unknown;
}
export function normalizeProductDetail(v: unknown, summary?: Product) {
  const r = row(v), publisher = row(r.publisher), compatibility = row(r.compatibility);
  const installability = row(r.installability);
  const platforms = strings(compatibility.platforms);
  const product: Product = {
    moduleId: str(r.moduleId) ?? summary?.moduleId ?? "",
    productKind: (str(r.productKind) ?? summary?.productKind ?? "module").toLowerCase(),
    name: str(r.name) ?? summary?.name ?? "Unnamed",
    description: typeof r.description === "string" ? r.description : summary?.description ?? "",
    publisherName: str(publisher.displayName) ?? summary?.publisherName ?? "",
    latestVersion: str(r.latestVersion) ?? null,
    trustLevel: str(r.trust) ?? summary?.trustLevel ?? "",
    status: str(r.status) ?? summary?.status ?? "",
    installable: installability.status === "available",
    platforms: platforms.length ? platforms : summary?.platforms ?? [],
  };
  return {
    product,
    publisherId: str(publisher.publisherId) ?? "",
    platforms: product.platforms,
    permissions: rows(r.permissions)
      .map((p) => ({
        permission: str(p.permission) ?? "",
        reason: typeof p.reason === "string" ? p.reason : "",
        risk: str(p.risk) ?? null,
      }))
      .filter((p) => p.permission),
    installabilityStatus: str(installability.status) ?? "",
    installabilityReason: str(installability.reason) ?? "",
    newestPublishedVersion: str(r.newestPublishedVersion) ?? null,
  };
}
/** Versions are a bare array of release records: releaseChannel /
 *  releaseState, and no release notes in list records. */
export const normalizeProductVersions = (v: unknown): ProductVersion[] =>
  (Array.isArray(v) ? v : []).map(row).map((r) => ({
    releaseId: str(r.releaseId) ?? "", version: str(r.version) ?? "",
    releaseChannel: str(r.releaseChannel) ?? "",
    releaseState: str(r.releaseState) ?? "",
    publishedAt: str(r.publishedAt) ?? null,
  })).filter((x) => x.version);
/** Reviews are {reviews, aggregates, nextCursor} with reviewText. */
export function normalizeProductReviews(v: unknown) {
  const r = row(v), aggregates = row(r.aggregates);
  return {
    reviews: rows(r.reviews).map((x) => ({
      reviewId: str(x.reviewId) ?? "", version: str(x.version) ?? "",
      rating: num(x.rating),
      reviewText: typeof x.reviewText === "string" && x.reviewText ? x.reviewText : null,
      authorHandle: str(x.authorHandle) ?? null,
      isOwnReview: bool(x.isOwnReview), createdAt: str(x.createdAt) ?? "",
    })) as ProductReview[],
    aggregates: { count: num(aggregates.count), average: opt(aggregates.average) },
    nextCursor: str(r.nextCursor) ?? null,
  };
}
/** The publisher endpoint returns the database row, snake_case. The
 *  website is only kept when it is a real http(s) URL: the Hub renders it
 *  as a link, so anything else (including script schemes) is dropped to
 *  null rather than linked or shown as a site. */
export function normalizePublisher(v: unknown): PublisherRow {
  const r = row(v);
  const rawWebsite = str(r.website) ?? null;
  let website: string | null = null;
  if (rawWebsite) {
    try {
      const parsed = new URL(rawWebsite);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") website = rawWebsite;
    } catch { website = null; }
  }
  return {
    publisherId: str(r.publisher_id) ?? "",
    displayName: str(r.display_name) ?? "",
    website,
    status: str(r.status) ?? "", trustLevel: str(r.trust_level) ?? "",
  };
}

// --- Handles (accounts/handle-rarity.ts) ---------------------------------------
// rarity is {tier, score, rarityVersion, factors:[{code, points}]} or null
// (only available handles are graded) — never a string.
export interface HandleRarity {
  tier: string; score: number; rarityVersion: number;
  factors: Array<{ code: string; points: number }>;
}
export interface HandleCheck {
  handle: string; status: string; rarity: HandleRarity | null; watching: boolean;
}
export function normalizeHandleCheck(v: unknown, fallback = ""): HandleCheck {
  const r = row(v), rarity = row(r.rarity);
  return {
    handle: str(r.handle) ?? fallback,
    status: str(r.status) ?? "unknown",
    rarity: str(rarity.tier)
      ? {
          tier: str(rarity.tier)!, score: num(rarity.score),
          rarityVersion: num(rarity.rarityVersion),
          factors: rows(rarity.factors).map((f) => ({
            code: str(f.code) ?? "", points: num(f.points),
          })).filter((f) => f.code),
        }
      : null,
    watching: bool(r.watching),
  };
}
export const rarityLabel = (r: HandleRarity) =>
  `${r.tier} · score ${r.score} (rarity v${r.rarityVersion})`;

// --- Gubic (modules/gubic-service.ts, gubic/play-service.ts) -------------------
// Games use gameId/title/publisher{displayName}/categories[]/availability;
// categories are {category, gameCount}. Capabilities routes are only
// registered while play is enabled (a 404 means off), and the answer is
// per-capability {id, available} — the district exists only while
// gubic_play is available AND real games are listed.
export interface GubicGame {
  gameId: string; title: string; description: string; publisherName: string;
  genre: string; categories: string[]; availability: string; version: string;
}
export interface GubicCategory { category: string; gameCount: number }
export interface Gubic {
  enabled: boolean; games: GubicGame[]; categories: GubicCategory[];
  gamesNextCursor: string | null;
  capabilitiesError: unknown; gamesError: unknown; categoriesError: unknown;
}
export const normalizeGubicGame = (v: unknown): GubicGame => {
  const r = row(v);
  return {
    gameId: str(r.gameId) ?? "", title: str(r.title) ?? "Untitled game",
    description: typeof r.description === "string" ? r.description : "",
    publisherName: str(row(r.publisher).displayName) ?? "",
    genre: str(r.genre) ?? "", categories: strings(r.categories),
    availability: str(r.availability) ?? "",
    version: str(row(r.release).version) ?? "",
  };
};
export const normalizeGubicCategories = (v: unknown): GubicCategory[] =>
  rows(row(v).items)
    .map((r) => ({ category: str(r.category) ?? "", gameCount: num(r.gameCount) }))
    .filter((c) => c.category);
export const gubicPlayAvailable = (v: unknown) =>
  rows(row(v).capabilities).some((c) => c.id === "gubic_play" && c.available === true);

// --- Starter packs (starter-packs/service.ts) ----------------------------------
// GET /v1/starter-packs is listMyStarterPacks — the caller's OWN packs, a
// bare array, not Discover. Following answers a per-member/feed summary.
export interface StarterPackFollow {
  followed: boolean; followerCount: number;
  summary: {
    followed: number; pending: number; alreadyFollowing: number;
    skipped: number; feedsFollowed: number; feedsAlreadyFollowing: number;
  };
}
export function normalizeStarterPackFollow(v: unknown): StarterPackFollow {
  const r = row(v), s = row(r.summary);
  return {
    followed: bool(r.followed), followerCount: num(r.followerCount),
    summary: {
      followed: num(s.followed), pending: num(s.pending),
      alreadyFollowing: num(s.alreadyFollowing), skipped: num(s.skipped),
      feedsFollowed: num(s.feedsFollowed),
      feedsAlreadyFollowing: num(s.feedsAlreadyFollowing),
    },
  };
}


// --- In-Mail (messaging/service.ts InMailThreadDto / MessageDto, -----------
// inmail-folders.ts, drafts/inmail-drafts.ts) --------------------------------
// GET /v1/in-mail answers {items, hasMore, nextCursor}; participants are
// ParticipantDto {id, handle, displayName, avatarUrl} and externalSender is
// {address, displayName} or null. Folder-family params (folder/category/
// important/unread) and GET /v1/in-mail/folders are gated by the
// messaging-features inMailFolders switch: when it is off the server
// answers CAPABILITY_DISABLED, which callers must surface as an honest
// unavailable state — never invented folder counts. The plain list and
// ?q= search are not gated. Opening a thread marks it read on the server.
export interface InMailParticipant { id: string | null; handle: string; displayName: string }
export interface InMailThread {
  id: string; subject: string; preview: string;
  participants: InMailParticipant[];
  externalSender: { address: string; displayName: string | null } | null;
  folder: string; category: string | null; important: boolean;
  unread: boolean; markedUnread: boolean; hasAttachments: boolean;
  hasFullBody: boolean; broadcast: boolean; trashedAt: string | null;
  updatedAt: string;
}
export function normalizeInMailThread(v: unknown): InMailThread {
  const r = row(v), ext = row(r.externalSender);
  return {
    id: str(r.id) ?? "", subject: str(r.subject) ?? "(No subject)",
    preview: typeof r.preview === "string" ? r.preview : "",
    participants: rows(r.participants).map((p) => ({
      id: str(p.id) ?? null, handle: str(p.handle) ?? "",
      displayName: str(p.displayName) ?? str(p.handle) ?? "Someone",
    })),
    externalSender: str(ext.address)
      ? { address: str(ext.address)!, displayName: str(ext.displayName) ?? null } : null,
    folder: str(r.folder) ?? "inbox", category: str(r.category) ?? null,
    important: bool(r.important), unread: bool(r.unread),
    markedUnread: bool(r.markedUnread), hasAttachments: bool(r.hasAttachments),
    hasFullBody: bool(r.hasFullBody), broadcast: bool(r.broadcast),
    trashedAt: str(r.trashedAt) ?? null, updatedAt: str(r.updatedAt) ?? "",
  };
}
/** Who a thread is shown as being with: the external address when the
 *  thread is with someone outside modula, else the other participants. */
export function inMailThreadParty(t: InMailThread): string {
  if (t.externalSender)
    return t.externalSender.displayName
      ? `${t.externalSender.displayName} <${t.externalSender.address}>`
      : t.externalSender.address;
  return t.participants.map((p) => p.displayName).filter(Boolean).join(", ") || "modula mail";
}
export interface InMailMessage {
  id: string; senderName: string; body: string; hasFullBody: boolean;
  sentAt: string; isOwn: boolean;
  attachments: Array<{ filename: string; kind: string }>;
}
export function normalizeInMailMessage(v: unknown): InMailMessage {
  const r = row(v), sender = row(r.sender), ext = row(r.externalSender);
  return {
    id: str(r.id) ?? "",
    senderName: str(sender.displayName) ?? str(sender.handle)
      ?? (str(ext.address) ? (str(ext.displayName) ?? str(ext.address)!) : "Someone"),
    // fullBody is only present because the thread read asked for it;
    // the bounded excerpt is the honest fallback, never a guess.
    body: typeof r.fullBody === "string" && r.fullBody ? r.fullBody
      : typeof r.body === "string" ? r.body : "",
    hasFullBody: bool(r.hasFullBody),
    sentAt: str(r.sentAt) ?? str(r.createdAt) ?? "",
    isOwn: bool(r.isOwn),
    attachments: rows(r.attachments)
      .map((a) => ({ filename: str(a.filename) ?? "Attachment", kind: str(a.kind) ?? "file" }))
      .filter((a) => a.filename),
  };
}
export interface InMailFolders {
  system: Array<{ id: string; total: number; unread: number }>;
  custom: Array<{ id: string; name: string; total: number; unread: number }>;
}
/** GET /v1/in-mail/folders answers {folders, system} — custom folders
 *  carry counts {total, unread}; system folders carry total/unread flat. */
export function normalizeInMailFolders(v: unknown): InMailFolders {
  const r = row(v);
  return {
    system: rows(r.system)
      .map((f) => ({ id: str(f.id) ?? "", total: num(f.total), unread: num(f.unread) }))
      .filter((f) => f.id),
    custom: rows(r.folders)
      .map((f) => {
        const counts = row(f.counts);
        return {
          id: str(f.id) ?? "", name: str(f.name) ?? "Folder",
          total: num(counts.total), unread: num(counts.unread),
        };
      })
      .filter((f) => f.id),
  };
}
/** The capabilities answer carries inMailFolders {enabled, …} at the top
 *  level (messagingFeaturesCapabilities) — {enabled:false} when off. */
export const inMailFoldersEnabled = (v: unknown) =>
  bool(row(row(v).inMailFolders).enabled);
export const isCapabilityDisabled = (e: unknown) =>
  row(e).code === "CAPABILITY_DISABLED" || row(e).code === "CAPABILITY_UNAVAILABLE";
export interface InMailDraft {
  id: string; subject: string | null; body: string; recipients: string[];
  state: string; version: number; updatedAt: string;
}
export function normalizeInMailDraft(v: unknown): InMailDraft {
  const r = row(v);
  return {
    id: str(r.id) ?? "",
    subject: typeof r.subject === "string" && r.subject ? r.subject : null,
    body: typeof r.body === "string" ? r.body : "",
    recipients: (Array.isArray(r.recipients) ? r.recipients : []).map((x) =>
      typeof x === "string" ? x
        : str(row(x).address) ?? str(row(x).handle) ?? str(row(x).displayName) ?? "",
    ).filter(Boolean),
    state: str(r.state) ?? "editing", version: num(r.version),
    updatedAt: str(r.updatedAt) ?? "",
  };
}

export function createV3Api(session: SessionLike) {
  const get = <T>(p: string) => session.authedJson<T>(p);
  const send = (p: string, method: string, body?: unknown) =>
    session.authedFetch(p, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const audioRoomsPage = (status: "live" | "scheduled", cursor?: string | null) =>
    get(`/v1/audio-rooms${qs({ status, limit: 30, cursor })}`).then(normalizeAudioRoomsPage);
  return {
    channels: (filter = "all", cursor?: string | null) =>
      get(`/v1/channels${qs({ filter, limit: 20, cursor })}`).then((v) => page(v, normalizeChannel)),
    channel: async (id: string) => normalizeChannel(await get(`/v1/channels/${enc(id)}`)),
    channelMessages: (id: string, cursor?: string | null) =>
      get(`/v1/channels/${enc(id)}/messages${qs({ limit: 20, cursor })}`).then((v) => page(v, normalizeChannelMessage)),
    followChannel: async (id: string, on: boolean) => {
      const r = row(await send(`/v1/channels/${enc(id)}/follow`, on ? "POST" : "DELETE"));
      return { followed: bool(r.followed), followerCount: num(r.followerCount) };
    },
    createChannel: async (title: string, description: string) =>
      normalizeChannel(await send("/v1/channels", "POST", { title: title.trim(), description: description.trim() })),
    postChannel: async (id: string, text: string) =>
      normalizeChannelMessage(await send(`/v1/channels/${enc(id)}/messages`, "POST", { kind: "text", text: text.trim() })),
    // POST react answers the FULL message DTO, reactions nested inside it.
    reactChannel: async (id: string, mid: string, type: string | null) =>
      normalizeChannelMessage(await send(`/v1/channels/${enc(id)}/messages/${enc(mid)}/react`, "POST", { type })),
    voteChannel: async (id: string, mid: string, optionId: string) =>
      normalizePoll(await send(`/v1/channels/${enc(id)}/messages/${enc(mid)}/poll/vote`, "POST", { optionId })),
    createChannelPoll: async (id: string, mid: string, options: string[]) =>
      normalizePoll(await send(`/v1/channels/${enc(id)}/messages/${enc(mid)}/poll`, "POST", {
        options, closesAt: new Date(Date.now() + 864e5).toISOString(),
        allowVoteChanges: true, resultsVisibility: "afterVote",
      })),

    communities: (cursor?: string | null) =>
      get(`/v1/communities${qs({ limit: 20, cursor })}`).then((v) => page(v, normalizeCommunity)),
    community: async (id: string) => normalizeCommunity(await get(`/v1/communities/${enc(id)}`)),
    communityPosts: (id: string, cursor?: string | null) =>
      get(`/v1/communities/${enc(id)}/posts${qs({ limit: 20, cursor })}`)
        .then((v) => page(v, (x) => normalizePost(row(x).post ?? x))),
    joinCommunity: (id: string, on: boolean) =>
      send(`/v1/communities/${enc(id)}/${on ? "join" : "leave"}`, "POST"),
    createCommunity: async (name: string, category: string, description: string) =>
      normalizeCommunity(await send("/v1/communities", "POST", {
        name: name.trim(), category: category.trim(), description: description.trim(),
        visibility: "public", discoverable: true, membershipPolicy: "open", postingPolicy: "members",
      })),

    reels: async (scope = "forYou"): Promise<Reel[]> => {
      const v = await get<unknown>(`/v1/reels${qs({ scope })}`);
      return (Array.isArray(v) ? v : rows(row(v).items)).map((x) => {
        const r = row(x);
        return {
          id: str(r.id) ?? "", caption: typeof r.caption === "string" ? r.caption : "",
          author: normalizeIdentity(r.author),
          post: r.post ? normalizePost(r.post) : null,
          likeCount: num(r.likeCount), replyCount: num(r.replyCount),
        };
      }).filter((r) => r.id);
    },
    saves: (cursor?: string | null) =>
      get(`/v1/saves${qs({ limit: 20, cursor })}`).then((v) => page(v, normalizePost)),
    collections: () => get(`/v1/me/collections${qs({ limit: 50 })}`).then((v) => page(v, simple)),
    // Both lists are real cursor pages on the deployed server
    // (app/register-collections-drafts-routes.ts: pageQuery limit 1–50 +
    // cursor, transport/pagination.ts toCursorPage {items, nextCursor,
    // hasMore}). Collection items page by `${position}|${id}`
    // (domains/collections/service.ts listItems), drafts by
    // `${updatedAt}|${id}` (domains/drafts/service.ts list); the cursor
    // is opaque here and passed back exactly as returned. A failed page
    // rejects — it is never turned into an empty list.
    collectionItems: (id: string, cursor?: string | null): Promise<CollectionItemsPage> =>
      get(`/v1/me/collections/${enc(id)}/items${qs({ limit: 50, cursor })}`)
        .then((v) => {
          const p = page(v, (x) => (row(x).post ? normalizePost(row(x).post) : null));
          const items = p.items.filter((x): x is Post => !!x);
          return { ...p, items, unavailableItems: p.items.length - items.length };
        }),
    drafts: (cursor?: string | null) =>
      get(`/v1/me/drafts${qs({ limit: 50, cursor })}`).then((v) => page(v, (x) => {
        const r = row(x);
        return {
          id: str(r.id) ?? "", text: typeof r.text === "string" ? r.text : "",
          audience: str(r.audience) ?? "public", state: str(r.state) ?? "editing",
          version: num(r.version), updatedAt: str(r.updatedAt) ?? "",
        } as Draft;
      })),
    publishDraft: (d: Draft) => send(`/v1/me/drafts/${enc(d.id)}/publish`, "POST", { expectedVersion: d.version }),
    deleteDraft: (d: Draft) => send(`/v1/me/drafts/${enc(d.id)}${qs({ expectedVersion: d.version })}`, "DELETE"),
    saveDraft: (text: string) => send("/v1/me/drafts", "POST", { text: text.trim() }),
    feeds: async () => {
      const v = await get<unknown>("/v1/feeds");
      return (Array.isArray(v) ? v : rows(row(v).items)).map(simple);
    },
    feedItems: (id: string, cursor?: string | null) =>
      get(`/v1/feeds/${enc(id)}/items${qs({ limit: 20, cursor })}`).then(normalizeFeedItems),
    pinFeed: (id: string, on: boolean) => send(`/v1/feeds/${enc(id)}/pin`, on ? "POST" : "DELETE"),
    // Own packs only, bare array, no pagination on the server.
    starterPacks: async () => {
      const v = await get<unknown>("/v1/starter-packs");
      return (Array.isArray(v) ? v : []).map(simple);
    },
    starterPack: async (id: string) => {
      const r = row(await get(`/v1/starter-packs/${enc(id)}`));
      return {
        pack: simple(r),
        members: rows(r.members)
          .map((m) => (m.profile ? normalizeIdentity(m.profile) : null))
          .filter((x): x is Identity => !!x),
        unavailableMembers: rows(r.members).filter((m) => !m.profile).length,
      };
    },
    followStarterPack: async (id: string) =>
      normalizeStarterPackFollow(await send(`/v1/starter-packs/${enc(id)}/follow`, "POST")),
    topics: async () => page(await get<unknown>("/v1/topics"), simple).items,
    topicItems: (slug: string, cursor?: string | null) =>
      get(`/v1/topics/${enc(slug)}/items${qs({ limit: 20, cursor })}`).then(normalizeFeedItems),
    audioRoomsPage,
    audioRooms: async (): Promise<AudioRooms> => {
      const capabilities = normalizeAudioRoomCapabilities(await get("/v1/audio-rooms/capabilities"));
      if (!capabilities.enabled) {
        return { enabled: false, capabilities, live: emptyPage(), scheduled: emptyPage(), liveError: null, scheduledError: null };
      }
      // Each status is its own request; a failure is said, never an empty list.
      const [live, scheduled] = await Promise.allSettled([
        audioRoomsPage("live"), audioRoomsPage("scheduled"),
      ]);
      return {
        enabled: true, capabilities,
        live: live.status === "fulfilled" ? live.value : emptyPage(),
        scheduled: scheduled.status === "fulfilled" ? scheduled.value : emptyPage(),
        liveError: live.status === "rejected" ? live.reason : null,
        scheduledError: scheduled.status === "rejected" ? scheduled.reason : null,
      };
    },
    stories: async () => normalizeStoriesRail(await get("/v1/stories/rail")),
    creator: async (days = 28) =>
      normalizeCreatorInsights(await get(`/v1/creator/insights${qs({ days })}`)),
    identityPage: (handle: string, kind: string, cursor?: string | null, view?: string, sort?: string) =>
      get(kind === "saved"
        ? `/v1/saves${qs({ limit: 20, cursor })}`
        : `/v1/profiles/${enc(handle)}/${kind}${qs({ limit: 20, cursor, view, sort })}`)
        .then((v) => page(v, normalizePost)),
    people: (handle: string, kind: string, cursor?: string | null) =>
      get(`/v1/profiles/${enc(handle)}/${kind}${qs({ limit: 20, cursor })}`)
        .then((v) => page(v, normalizeIdentity)),

    productsPage: (cursor?: string | null) =>
      get(`/v1/registry/products${qs({ productKind: "all", limit: 50, cursor })}`)
        .then((v) => page(v, normalizeProduct)),
    gubic: async (): Promise<Gubic> => {
      const off: Gubic = {
        enabled: false, games: [], categories: [], gamesNextCursor: null,
        capabilitiesError: null, gamesError: null, categoriesError: null,
      };
      let caps: unknown;
      try {
        caps = await get("/v1/gubic/capabilities");
      } catch (e) {
        // Play routes are unregistered while Gubic play is off: 404 is
        // "disabled", anything else is a real failure to say out loud.
        return isNotFound(e) ? off : { ...off, capabilitiesError: e };
      }
      if (!gubicPlayAvailable(caps)) return off;
      const [games, cats] = await Promise.allSettled([
        get<unknown>(`/v1/gubic/games${qs({ limit: 50 })}`),
        get<unknown>("/v1/gubic/categories"),
      ]);
      return {
        enabled: true,
        games: games.status === "fulfilled"
          ? rows(row(games.value).items).map(normalizeGubicGame).filter((g) => g.gameId) : [],
        gamesNextCursor: games.status === "fulfilled" ? str(row(games.value).nextCursor) ?? null : null,
        categories: cats.status === "fulfilled" ? normalizeGubicCategories(cats.value) : [],
        capabilitiesError: null,
        gamesError: games.status === "rejected" ? games.reason : null,
        categoriesError: cats.status === "rejected" ? cats.reason : null,
      };
    },
    productDetail: async (summary: Product): Promise<ProductDetail> => {
      const id = summary.moduleId;
      const detail = normalizeProductDetail(
        await get(`/v1/registry/products/${enc(id)}`), summary,
      );
      // Reviews require a published release server-side; a planned
      // placeholder would only 404, so that state is named, not fetched.
      const reviewsUnavailable =
        !detail.product.latestVersion && !detail.newestPublishedVersion;
      const [versions, reviews, publisher] = await Promise.allSettled([
        get<unknown>(`/v1/registry/modules/${enc(id)}/versions`),
        reviewsUnavailable
          ? Promise.resolve(null)
          : get<unknown>(`/v1/registry/modules/${enc(id)}/reviews${qs({ limit: 20 })}`),
        detail.publisherId
          ? get<unknown>(`/v1/registry/publishers/${enc(detail.publisherId)}`)
          : Promise.resolve(null),
      ]);
      const parsedReviews =
        reviews.status === "fulfilled" && reviews.value
          ? normalizeProductReviews(reviews.value) : null;
      // Partial failures travel with the detail: an error is never an empty.
      return {
        product: detail.product, publisherId: detail.publisherId,
        platforms: detail.platforms, permissions: detail.permissions,
        installabilityStatus: detail.installabilityStatus,
        installabilityReason: detail.installabilityReason,
        versions: versions.status === "fulfilled" ? normalizeProductVersions(versions.value) : [],
        versionsError: versions.status === "rejected" ? versions.reason : null,
        reviews: parsedReviews?.reviews ?? [],
        reviewAggregates: parsedReviews?.aggregates ?? null,
        reviewsNextCursor: parsedReviews?.nextCursor ?? null,
        reviewsError: reviews.status === "rejected" ? reviews.reason : null,
        reviewsUnavailable,
        publisher: publisher.status === "fulfilled" && publisher.value
          ? normalizePublisher(publisher.value) : null,
        publisherError: publisher.status === "rejected" ? publisher.reason : null,
      };
    },
    // The next page of reviews for an open product detail, on the same
    // endpoint and cursor the first page returned. Aggregates travel with
    // the page exactly as the server returns them; the Hub keeps the first
    // page's aggregates, which already cover every review.
    productReviewsPage: async (moduleId: string, cursor: string) => {
      return normalizeProductReviews(
        await get<unknown>(`/v1/registry/modules/${enc(moduleId)}/reviews${qs({ limit: 20, cursor })}`),
      );
    },
    checkHandle: async (handle: string): Promise<HandleCheck> => {
      const clean = handle.trim().replace(/^@/, "");
      return normalizeHandleCheck(await send("/v1/handles/check", "POST", { handle: clean }), clean);
    },
    watchlist: async () =>
      rows(row(await get<unknown>("/v1/me/handle-watchlist")).items)
        .map((x) => ({ ...normalizeHandleCheck(x), watching: true }))
        .filter((x) => x.handle),

    // In-Mail, read-only: every method here is a GET. Folder views are
    // capability-gated server-side; a CAPABILITY_DISABLED answer rejects
    // so the surface can say folders are unavailable instead of faking
    // counts. No compose/reply/move/read-state/draft-send call exists.
    inMailList: (cursor?: string | null, q?: string) =>
      get(`/v1/in-mail${qs({ limit: 30, cursor, q: q?.trim() || undefined })}`)
        .then((v) => page(v, normalizeInMailThread)),
    inMailFolderList: (folder: string, cursor?: string | null) =>
      get(`/v1/in-mail${qs({ limit: 30, cursor, folder })}`)
        .then((v) => page(v, normalizeInMailThread)),
    inMailThread: async (id: string) => {
      const v = row(await get(`/v1/in-mail/${enc(id)}?fullBody=true`));
      return {
        thread: normalizeInMailThread(v.thread),
        messages: rows(v.messages).map(normalizeInMailMessage).filter((m) => m.id),
      };
    },
    inMailFolders: async (): Promise<InMailFolders> =>
      normalizeInMailFolders(await get("/v1/in-mail/folders")),
    inMailFoldersEnabled: async (): Promise<boolean> =>
      inMailFoldersEnabled(await get("/v1/messaging/capabilities")),
    inMailDrafts: (cursor?: string | null) =>
      get(`/v1/me/inmail/drafts${qs({ limit: 30, cursor })}`)
        .then((v) => page(v, normalizeInMailDraft)),
    watchHandle: (h: string, on: boolean) =>
      send(`/v1/me/handle-watchlist/${enc(h)}`, on ? "PUT" : "DELETE"),
  };
}
export type V3Api = ReturnType<typeof createV3Api>;

/** What a feed/topic page must say instead of a generic empty list. */
export function feedPageNotice(p: FeedItemsPage): string {
  if (p.unavailableReason === "no-location")
    return "This topic needs a location on your identity. Add one in the app or your identity, and local posts will appear here.";
  if (p.unavailableReason) return `This feed is unavailable right now (${p.unavailableReason}).`;
  if (!p.skippedKinds.length) return "";
  const kinds = [...new Set(p.skippedKinds)].join(", ");
  return `${p.skippedKinds.length} item${p.skippedKinds.length === 1 ? "" : "s"} on this page ${p.skippedKinds.length === 1 ? "is" : "are"} not posts (${kinds}) and ${p.skippedKinds.length === 1 ? "is" : "are"} not shown on the web yet.`;
}
/** Server rule (channels/service.ts): reacting and voting require
 *  FOLLOWING. An owner cannot follow their own channel, so an owner can
 *  never react or vote — enabling them guaranteed FORBIDDEN. */
export const channelCanEngage = (c: Channel) => c.followed;
