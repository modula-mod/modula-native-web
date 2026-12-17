// The one destination registry for the modula web shell (v4 scaffold).
//
// Pure TypeScript, no Svelte and no API import, so node:test covers it and
// nothing here can create an import cycle: Shell's view union and hash
// allowlist, workspace.ts commands, and Dispatch.svelte all derive from
// this list. Every v4 view id is pre-declared here by the integrator, so a
// slice builder never edits routing, the hash allowlist, or commands.
//
// A destination is a routing decision, not a claim that a surface is
// finished: `mount: "dispatch"` views on the integration branch may still
// be honest integration-only stubs (see Dispatch.svelte). Nothing with a
// stub marker may reach main; a cut slice loses its entry here instead.
//
// The session is memory-only, so these hashes work in-session only. A
// reload signs the person out; no token is ever stored to change that.

export type IconName =
  | "home" | "discover" | "modules" | "activity" | "search" | "settings"
  | "moliboo" | "identity" | "heart" | "comment" | "repost" | "save"
  | "close" | "check" | "eye" | "eye-off" | "arrow-right" | "trash"
  | "spark" | "shield" | "clock" | "link" | "place" | "send"
  // v4 scaffold additions, drawn in Icon.svelte in the same outline set.
  | "chat" | "mail" | "compose" | "back" | "more" | "pin" | "calendar"
  | "image" | "poll" | "flag" | "hashtag" | "target"
  // Chrome glyphs so no two rail doors share a mark (review 6362694884).
  | "people" | "play" | "audio" | "pack";

export type ViewId =
  // Already working in Shell.svelte / Surfaces.svelte before v4.
  | "home" | "discover" | "activity" | "modules" | "moliboo" | "identity"
  | "channels" | "communities" | "reels" | "saved" | "drafts" | "feeds"
  | "topics" | "creator" | "settings" | "packs" | "rooms" | "stories"
  // Pre-declared for v4 slices; mounted only through Dispatch.svelte.
  | "post" | "compose" | "chats" | "in-mail" | "hashtag" | "goals" | "reports";

/** Every view Shell can hold in its centre column. `modules` is a panel. */
export type ShellView = Exclude<ViewId, "modules">;

export type RouteParams = Record<string, string>;

export interface Destination {
  id: ViewId;
  /** Centre-column title and default door label. */
  label: string;
  icon: IconName;
  keywords: string;
  /** Ordered hash segments after the view id, e.g. ["section", "setting"]. */
  params: readonly string[];
  /** How many of `params` must be present for the hash to be routable. */
  required: number;
  /** Builder slice that owns the surface. B1 owns this file regardless. */
  owner: string;
  mount: "shell" | "panel" | "surfaces" | "dispatch";
  /**
   * The command decision, made once here: a command, or null on purpose
   * (a detail view that needs an object, or a door that already lives in
   * the rail). `post` is null also because the existing "post" command id
   * means "Write a post" and must keep meaning that.
   */
  command: { label: string; hint: string } | null;
  nav: "main" | "explore" | "yours" | "foot" | null;
}

const d = (destination: Destination): Destination => destination;

export const DESTINATIONS: readonly Destination[] = [
  d({ id: "home", label: "Home", icon: "home", keywords: "feed timeline", params: [], required: 0, owner: "B1", mount: "shell", command: { label: "Go to Home", hint: "Your feed" }, nav: "main" }),
  d({ id: "discover", label: "Discover", icon: "discover", keywords: "explore trending people", params: [], required: 0, owner: "B1", mount: "shell", command: { label: "Go to Discover", hint: "People and topics" }, nav: "main" }),
  d({ id: "activity", label: "Activity", icon: "activity", keywords: "notifications unread mentions", params: [], required: 0, owner: "B1", mount: "shell", command: { label: "Go to Activity", hint: "Follows, likes, replies" }, nav: "main" }),
  d({ id: "modules", label: "Modules", icon: "modules", keywords: "hub games catalogue gubic", params: [], required: 0, owner: "B14", mount: "panel", command: { label: "Open Modules", hint: "Product Hub" }, nav: "main" }),
  d({ id: "moliboo", label: "Moliboo", icon: "moliboo", keywords: "companion certificate traits", params: [], required: 0, owner: "B12", mount: "shell", command: { label: "Visit your Moliboo", hint: "Genesis and certificate" }, nav: "foot" }),
  d({ id: "identity", label: "Identity", icon: "identity", keywords: "account handle focus", params: ["handle"], required: 0, owner: "B11", mount: "shell", command: { label: "Your identity", hint: "How you appear" }, nav: "foot" }),
  d({ id: "channels", label: "Channels", icon: "send", keywords: "broadcast follow polls", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: { label: "Go to Channels", hint: "Creator announcements" }, nav: "explore" }),
  d({ id: "communities", label: "Communities", icon: "people", keywords: "groups members", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: { label: "Go to Communities", hint: "People together" }, nav: "explore" }),
  d({ id: "reels", label: "Reels", icon: "play", keywords: "video", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: { label: "Go to Reels", hint: "Video posts" }, nav: "explore" }),
  d({ id: "saved", label: "Saved", icon: "save", keywords: "bookmarks collections", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: { label: "Go to Saved", hint: "Saved and collections" }, nav: "yours" }),
  d({ id: "drafts", label: "Drafts", icon: "compose", keywords: "unfinished write", params: [], required: 0, owner: "B13", mount: "surfaces", command: { label: "Go to Drafts", hint: "Unfinished posts" }, nav: "yours" }),
  d({ id: "feeds", label: "My Feeds", icon: "pin", keywords: "custom pinned timeline", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: { label: "My Feeds", hint: "Pinned and custom" }, nav: "yours" }),
  d({ id: "topics", label: "Topics", icon: "hashtag", keywords: "hashtags trending", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: { label: "Topics", hint: "Curated feeds" }, nav: "explore" }),
  d({ id: "creator", label: "Creator Studio", icon: "spark", keywords: "analytics insights", params: [], required: 0, owner: "B13", mount: "surfaces", command: { label: "Creator Studio", hint: "Insights" }, nav: "yours" }),
  d({ id: "settings", label: "Settings", icon: "settings", keywords: "preferences options", params: ["section", "setting"], required: 0, owner: "B9", mount: "shell", command: { label: "Settings", hint: "Search every setting" }, nav: "foot" }),
  // Rail doors before v4, with no command before v4. The scaffold keeps
  // that behaviour instead of quietly growing the command list.
  d({ id: "packs", label: "My Starter Packs", icon: "pack", keywords: "starter packs people", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: null, nav: "explore" }),
  d({ id: "rooms", label: "Audio Rooms", icon: "audio", keywords: "audio rooms listening", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: null, nav: "explore" }),
  d({ id: "stories", label: "Stories", icon: "clock", keywords: "stories today", params: ["id"], required: 0, owner: "B13", mount: "surfaces", command: null, nav: "explore" }),
  // v4 dispatch views.
  d({ id: "post", label: "Post", icon: "comment", keywords: "post comments replies", params: ["id"], required: 1, owner: "B4", mount: "dispatch", command: null, nav: null }),
  d({ id: "compose", label: "Compose", icon: "compose", keywords: "attachments photo poll schedule", params: ["draftId"], required: 0, owner: "B5", mount: "dispatch", command: { label: "Compose with attachments", hint: "Photos, polls and scheduling" }, nav: null }),
  d({ id: "chats", label: "Chats", icon: "chat", keywords: "messages conversations", params: ["id"], required: 0, owner: "B6", mount: "dispatch", command: { label: "Go to Chats", hint: "Standard conversations" }, nav: null }),
  d({ id: "in-mail", label: "In-Mail", icon: "mail", keywords: "mail letters folders", params: ["id"], required: 0, owner: "B7", mount: "dispatch", command: { label: "Go to In-Mail", hint: "Your modula mail" }, nav: null }),
  d({ id: "hashtag", label: "Hashtag", icon: "hashtag", keywords: "hashtag tag timeline", params: ["tag"], required: 1, owner: "B14", mount: "dispatch", command: null, nav: null }),
  d({ id: "goals", label: "Goals", icon: "target", keywords: "goals digest recap", params: [], required: 0, owner: "B14", mount: "dispatch", command: { label: "Go to Goals", hint: "Goals, digest and recap" }, nav: null }),
  d({ id: "reports", label: "My reports", icon: "flag", keywords: "reports safety submitted", params: [], required: 0, owner: "B14", mount: "dispatch", command: { label: "My reports", hint: "What you submitted" }, nav: null }),
];

const BY_ID = new Map<ViewId, Destination>(DESTINATIONS.map((x) => [x.id, x]));

export function isViewId(value: string): value is ViewId {
  return BY_ID.has(value as ViewId);
}

export function destinationFor(id: ViewId): Destination {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown destination: ${id}`);
  return found;
}

export const SURFACE_VIEWS: readonly ViewId[] =
  DESTINATIONS.filter((x) => x.mount === "surfaces").map((x) => x.id);

export const DISPATCH_VIEWS: readonly ViewId[] =
  DESTINATIONS.filter((x) => x.mount === "dispatch").map((x) => x.id);

export interface Route { view: ViewId; params: RouteParams }

/**
 * Parse a location hash. Unknown, malformed, over-long or under-filled
 * hashes return null and are ignored by the shell, never a crash and
 * never a guessed destination. Segments are percent-decoded once.
 */
export function parseHash(hash: string): Route | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const segments = raw.split("/");
  if (segments.some((segment) => segment === "")) return null;
  let decoded: string[];
  try {
    decoded = segments.map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
  const [id, ...rest] = decoded;
  if (!isViewId(id)) return null;
  const destination = destinationFor(id);
  if (rest.length < destination.required || rest.length > destination.params.length) return null;
  const params: RouteParams = {};
  rest.forEach((value, index) => { params[destination.params[index]] = value; });
  return { view: id, params };
}

/**
 * Build the hash for a destination. Throws on a programming error (a
 * required object missing, or a later segment without the earlier one)
 * rather than emitting a hash parseHash would then ignore.
 */
export function hashFor(view: ViewId, params: RouteParams = {}): string {
  const destination = destinationFor(view);
  const segments: string[] = [view];
  let ended = false;
  destination.params.forEach((name, index) => {
    const value = params[name];
    if (value === undefined || value === "") {
      if (index < destination.required) throw new Error(`#${view} needs ${name}`);
      ended = true;
      return;
    }
    if (ended) throw new Error(`#${view} cannot carry ${name} without the segment before it`);
    segments.push(encodeURIComponent(value));
  });
  return `#${segments.join("/")}`;
}

/** The deep-link facts of one notifications row (search.ts
 *  activityResource / api.ts ActivityItem). */
export interface ActivityResource {
  resourceType?: string;
  resourceId?: string;
  actorHandle?: string;
}

/**
 * Only mappings the deployed writers prove:
 *   post         comments/service.ts, posts/writes.ts, quotes, reactions
 *                and post mentions all carry the post id → #post/<id>
 *   conversation stories/service.ts story reply carries the conversation
 *                id → #chats/<id>
 *   profile      profiles/writes.ts follow/follow-request: resourceId is
 *                the *target* profile id (you), so the door is the actor's
 *                handle, never the id → #identity/<handle>
 *   comment (mentions/service.ts: the id is a comment, not its post),
 *   story, admin_send and anything unknown → null, no invented route.
 * The server deepLink is native-shaped and deliberately not read.
 */
export function activityDestination(
  resource: ActivityResource,
): { view: ViewId; params: RouteParams } | null {
  if (resource.resourceType === "post" && resource.resourceId) {
    return { view: "post", params: { id: resource.resourceId } };
  }
  if (resource.resourceType === "conversation" && resource.resourceId) {
    return { view: "chats", params: { id: resource.resourceId } };
  }
  if (resource.resourceType === "profile" && resource.actorHandle) {
    return { view: "identity", params: { handle: resource.actorHandle } };
  }
  return null;
}
