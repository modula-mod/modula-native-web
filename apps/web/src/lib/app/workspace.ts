// Original modula workspace helpers: commands, honest client-side views of
// pages the deployed API already returned, feed preferences, and the
// settings index. Plain TypeScript so node:test covers every rule; no
// surface here invents a route, a count, or an item.
import type { AccountSession, ActivityItem, AppPreferences, Post } from "./api";

/** The brand is always lowercase in our own system copy. People's names,
 *  handles and post text are never passed through this. */
export function brandCase(value: string): string {
  return value.replace(/\bmodula\b/gi, "modula");
}

export type CommandId =
  | "home" | "discover" | "activity" | "modules" | "moliboo" | "identity"
  | "settings" | "channels" | "communities" | "reels" | "saved" | "drafts" | "feeds" | "topics" | "creator" | "mail" | "post" | "shortcuts" | "sidebar"
  | "settings-appearance" | "settings-notifications" | "settings-data";

export interface Command { id: CommandId; label: string; hint: string; keywords: string }

export const COMMANDS: Command[] = [
  { id: "post", label: "Write a post", hint: "Home composer", keywords: "new compose create" },
  { id: "home", label: "Go to Home", hint: "Your feed", keywords: "feed timeline" },
  { id: "discover", label: "Go to Discover", hint: "People and topics", keywords: "explore trending people" },
  { id: "activity", label: "Go to Activity", hint: "Follows, likes, replies", keywords: "notifications unread mentions" },
  { id: "modules", label: "Open Modules", hint: "Product Hub", keywords: "hub games catalogue gubic" },
  { id: "moliboo", label: "Visit your Moliboo", hint: "Genesis and certificate", keywords: "companion certificate traits" },
  { id: "identity", label: "Your identity", hint: "How you appear", keywords: "account handle focus" },
  { id: "channels", label: "Go to Channels", hint: "Creator announcements", keywords: "broadcast follow polls" },
  { id: "mail", label: "Go to In-Mail", hint: "Your mail, read-only", keywords: "email inbox letters" },
  { id: "communities", label: "Go to Communities", hint: "People together", keywords: "groups members" },
  { id: "reels", label: "Go to Reels", hint: "Video posts", keywords: "video" },
  { id: "saved", label: "Go to Saved", hint: "Saved and collections", keywords: "bookmarks collections" },
  { id: "drafts", label: "Go to Drafts", hint: "Unfinished posts", keywords: "unfinished write" },
  { id: "feeds", label: "My Feeds", hint: "Pinned and custom", keywords: "custom pinned timeline" },
  { id: "topics", label: "Topics", hint: "Curated feeds", keywords: "hashtags trending" },
  { id: "creator", label: "Creator Studio", hint: "Insights", keywords: "analytics insights" },
  { id: "settings", label: "Settings", hint: "Search every setting", keywords: "preferences options" },
  { id: "settings-appearance", label: "Appearance and themes", hint: "Settings", keywords: "dark light oled density direction rtl" },
  { id: "settings-notifications", label: "Notification choices", hint: "Settings", keywords: "alerts email digest" },
  { id: "settings-data", label: "Your data", hint: "Settings", keywords: "export delete account privacy" },
  { id: "sidebar", label: "Collapse or expand the sidebar", hint: "This browser", keywords: "rail navigation narrow" },
  { id: "shortcuts", label: "Keyboard shortcuts", hint: "Help", keywords: "keys help command" },
];

function matches(query: string, haystack: string): boolean {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const text = haystack.toLowerCase();
  return words.every((word) => text.includes(word));
}

export function filterCommands(query: string): Command[] {
  if (!query.trim()) return COMMANDS;
  return COMMANDS.filter((c) => matches(query, `${c.label} ${c.hint} ${c.keywords}`));
}

// --- Activity: filter and search only the pages already loaded -------------
export function activityTypes(items: ActivityItem[]): string[] {
  return [...new Set(items.map((i) => i.type).filter(Boolean))].sort();
}

export function activityTypeLabel(type: string): string {
  const words = type.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Activity";
}

export function viewActivity(
  items: ActivityItem[],
  filter: string,
  query: string,
): ActivityItem[] {
  return items.filter((item) => {
    if (filter === "unread" && item.readAt) return false;
    if (filter !== "all" && filter !== "unread" && item.type !== filter) return false;
    if (!query.trim()) return true;
    return matches(query, [
      item.title ?? "", item.body, item.type,
      item.actor?.displayName ?? "", item.actor?.handle ?? "",
    ].join(" "));
  });
}

// --- Waiting on you: quiet is only ever a checked quiet ---------------------
export type SourceState = "idle" | "loading" | "ready" | "error";
export interface WaitingSource { label: string; state: SourceState; message: string }

export function waitingPending(sources: WaitingSource[]): boolean {
  return sources.some((s) => s.state === "idle" || s.state === "loading");
}

/** Every failed source, named — a check that failed is never folded into a
 *  single vague error, and never read as "nothing there". */
export function waitingFailures(sources: WaitingSource[]): WaitingSource[] {
  return sources.filter((s) => s.state === "error");
}

/** What the waiting card may honestly say. Known items show even while
 *  another source is still in flight (the card says so beside them), but
 *  "nothing needs you" requires every source resolved ready: a source
 *  still loading, or one that failed, can never be a quiet. */
export function waitingPhase(
  sources: WaitingSource[],
  count: number,
): "loading" | "quiet" | "items" | "unavailable" {
  if (count > 0) return "items";
  if (waitingPending(sources)) return "loading";
  return waitingFailures(sources).length ? "unavailable" : "quiet";
}

// --- Feed filters: the real deployed keys this feed can honour ---------------
// Only two. The deployed home feed queries posts only (a parent id exists
// solely in the profile replies projection), so a "show replies" toggle
// here would be a no-op wearing a switch — feed.showReplies stays saved on
// the server for clients that show replies, untouched by the web.
export interface FeedFilters { mediaOnly: boolean; hideModulePosts: boolean }
export const DEFAULT_FEED_FILTERS: FeedFilters = { mediaOnly: false, hideModulePosts: false };

export function feedFiltersFromPreferences(prefs: AppPreferences | null): FeedFilters {
  // Version 0 means no row was ever saved (see savedFeedMode in api.ts):
  // resolved server defaults are not a choice the person made.
  if (!prefs || prefs.version === 0) return { ...DEFAULT_FEED_FILTERS };
  const flag = (key: string, fallback: boolean) =>
    typeof prefs.preferences[key] === "boolean" ? (prefs.preferences[key] as boolean) : fallback;
  return {
    mediaOnly: flag("feed.mediaOnly", false),
    hideModulePosts: flag("feed.hideModulePosts", false),
  };
}

/** Exactly the one key that changed. Patching the rest from local state
 *  would silently overwrite choices this session never read — a failed
 *  preferences read leaves defaults on screen, not the person's saves. */
export function feedFilterPatch(key: keyof FeedFilters, value: boolean): Record<string, boolean> {
  return { [key === "mediaOnly" ? "feed.mediaOnly" : "feed.hideModulePosts"]: value };
}

export function activeFeedFilterCount(filters: FeedFilters): number {
  return Number(filters.mediaOnly) + Number(filters.hideModulePosts);
}

/** Client view of the loaded page: media the DTO carries, the kind it says. */
export function applyFeedFilters(posts: Post[], filters: FeedFilters): Post[] {
  return posts.filter((post) =>
    (!filters.mediaOnly || post.media.length > 0) &&
    (!filters.hideModulePosts || post.kind !== "module"));
}

/** Serialised filter writes. Toggles apply on screen at once, but the
 *  patches reach the server one at a time, in the order they were made, so
 *  two quick toggles can never land backwards. A failed write puts back
 *  only its own key, only to the last value the server confirmed, and only
 *  when no later toggle of that key has superseded it — never a stale
 *  whole-object snapshot over choices made since. */
export function createFeedFilterWriter(options: {
  read: () => FeedFilters;
  write: (filters: FeedFilters) => void;
  patch: (patch: Record<string, boolean>) => Promise<unknown>;
  onError: (error: unknown | null) => void;
}) {
  let confirmed: FeedFilters = { ...options.read() };
  const latest: Record<keyof FeedFilters, number> = { mediaOnly: 0, hideModulePosts: 0 };
  let chain: Promise<void> = Promise.resolve();
  return {
    /** The filters the server is known to hold (the initial read). */
    confirm(filters: FeedFilters) {
      confirmed = { ...filters };
    },
    set(key: keyof FeedFilters, value: boolean): Promise<void> {
      options.write({ ...options.read(), [key]: value });
      options.onError(null);
      const generation = ++latest[key];
      chain = chain.then(async () => {
        try {
          await options.patch(feedFilterPatch(key, value));
          confirmed = { ...confirmed, [key]: value };
          options.onError(null);
        } catch (error) {
          if (latest[key] === generation) {
            options.write({ ...options.read(), [key]: confirmed[key] });
          }
          options.onError(error);
        }
      });
      return chain;
    },
  };
}

// --- Settings index: searchable, deep-linkable sections ---------------------
export const SETTINGS_SECTIONS = [
  { id: "appearance", label: "Appearance", keywords: "theme dark light dim oled system" },
  { id: "browser", label: "This browser", keywords: "density compact comfortable direction rtl ltr sidebar" },
  { id: "home", label: "Home", keywords: "feed default following for you modules" },
  { id: "notifications", label: "Notifications", keywords: "likes mentions email digest alerts" },
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: "keys command search palette" },
  { id: "sessions", label: "Sessions", keywords: "signed in devices security revoke end session password" },
  { id: "data", label: "Your data", keywords: "export delete account privacy download" },
  { id: "not-yet", label: "Not on the web yet", keywords: "chats installing payments moliboo chat" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

export function isSettingsSection(value: string): value is SettingsSectionId {
  return SETTINGS_SECTIONS.some((s) => s.id === value);
}

export function settingsSectionVisible(id: SettingsSectionId, query: string): boolean {
  if (!query.trim()) return true;
  const section = SETTINGS_SECTIONS.find((s) => s.id === id);
  return section ? matches(query, `${section.label} ${section.keywords}`) : false;
}

export const SHORTCUTS: Array<{ keys: string; label: string }> = [
  { keys: "⌘K / Ctrl K", label: "Commands and search" },
  { keys: "/", label: "Search" },
  { keys: "N", label: "Write a post" },
  { keys: "B", label: "Collapse or expand the sidebar" },
  { keys: "?", label: "Keyboard shortcuts" },
  { keys: "Esc", label: "Close a panel" },
];

export type Density = "compact" | "standard" | "comfortable";
export function normalizeDensity(value: unknown): Density {
  return value === "compact" || value === "comfortable" ? value : "standard";
}
export type Direction = "auto" | "ltr" | "rtl";
export function normalizeDirection(value: unknown): Direction {
  return value === "ltr" || value === "rtl" ? value : "auto";
}

// --- Settings completion: honest unavailable actions + session views -------
// No endpoint for any action below is wired in api.ts or v3.ts today (the
// only session calls are the read-only list and your own sign-out), so
// Settings renders these as unavailable with the reason, never as buttons
// that pretend to work. An action leaves this list only when its exact
// endpoint exists in the API layer and round-trips in tests.
export interface SettingsUnavailableAction {
  id: "revoke-session" | "change-password" | "export-data" | "delete-account";
  section: SettingsSectionId;
  label: string;
  reason: string;
}

export const SETTINGS_UNAVAILABLE_ACTIONS: SettingsUnavailableAction[] = [
  {
    id: "revoke-session",
    section: "sessions",
    label: "Ending another session",
    reason: "Not available on the web yet: no session revocation endpoint is wired in this client, so other sessions can only be ended from the app.",
  },
  {
    id: "change-password",
    section: "sessions",
    label: "Changing your password",
    reason: "Not available on the web yet: no password-change endpoint is wired in this client. Use the app to change your password.",
  },
  {
    id: "export-data",
    section: "data",
    label: "Exporting your data",
    reason: "Cannot be started from a browser yet: the request needs a protection the web connection does not allow today. Export is available in the app.",
  },
  {
    id: "delete-account",
    section: "data",
    label: "Deleting your account",
    reason: "Cannot be started from a browser yet: the request needs a protection the web connection does not allow today. Deletion is available in the app.",
  },
];

export function unavailableActionsFor(section: SettingsSectionId): SettingsUnavailableAction[] {
  return SETTINGS_UNAVAILABLE_ACTIONS.filter((a) => a.section === section);
}

// The sessions section's honest phase: an error is never an empty list, and
// a list that has not arrived yet is never shown as "no sessions".
export type SessionsView = "loading" | "error" | "empty" | "ready";
export function sessionsView(
  sessions: AccountSession[] | null,
  error: string,
): SessionsView {
  if (error) return "error";
  if (!sessions) return "loading";
  return sessions.length === 0 ? "empty" : "ready";
}

// Current session first, then most recently seen; rows without any date
// keep their server order at the end. The input array is never mutated.
export function orderedSessions(
  sessions: AccountSession[],
): AccountSession[] {
  const stamp = (s: AccountSession) => {
    const v = Date.parse(s.lastSeenAt ?? s.createdAt ?? "");
    return Number.isFinite(v) ? v : 0;
  };
  return sessions
    .map((s, i) => ({ s, i }))
    .sort((a, b) =>
      Number(b.s.current) - Number(a.s.current) || stamp(b.s) - stamp(a.s) || a.i - b.i)
    .map(({ s }) => s);
}
