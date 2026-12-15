// Original modula workspace helpers: commands, honest client-side views of
// pages the deployed API already returned, feed preferences, and the
// settings index. Plain TypeScript so node:test covers every rule; no
// surface here invents a route, a count, or an item.
import type { ActivityItem, AppPreferences, Post } from "./api";

/** The brand is always lowercase in our own system copy. People's names,
 *  handles and post text are never passed through this. */
export function brandCase(value: string): string {
  return value.replace(/\bmodula\b/gi, "modula");
}

export type CommandId =
  | "home" | "discover" | "activity" | "modules" | "moliboo" | "identity"
  | "settings" | "post" | "shortcuts" | "sidebar"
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

// --- Feed filters: the three real deployed app-preference keys -------------
export interface FeedFilters { mediaOnly: boolean; hideModulePosts: boolean; showReplies: boolean }
export const DEFAULT_FEED_FILTERS: FeedFilters = {
  mediaOnly: false, hideModulePosts: false, showReplies: true,
};

export function feedFiltersFromPreferences(prefs: AppPreferences | null): FeedFilters {
  // Version 0 means no row was ever saved (see savedFeedMode in api.ts):
  // resolved server defaults are not a choice the person made.
  if (!prefs || prefs.version === 0) return { ...DEFAULT_FEED_FILTERS };
  const flag = (key: string, fallback: boolean) =>
    typeof prefs.preferences[key] === "boolean" ? (prefs.preferences[key] as boolean) : fallback;
  return {
    mediaOnly: flag("feed.mediaOnly", false),
    hideModulePosts: flag("feed.hideModulePosts", false),
    showReplies: flag("feed.showReplies", true),
  };
}

export function feedFilterPatch(filters: FeedFilters): Record<string, boolean> {
  return {
    "feed.mediaOnly": filters.mediaOnly,
    "feed.hideModulePosts": filters.hideModulePosts,
    "feed.showReplies": filters.showReplies,
  };
}

export function activeFeedFilterCount(filters: FeedFilters): number {
  return Number(filters.mediaOnly) + Number(filters.hideModulePosts) + Number(!filters.showReplies);
}

/** Client view of the loaded page. A reply is only a reply when the deployed
 *  DTO says it has a parent; nothing is guessed from text. */
export function applyFeedFilters(posts: Post[], filters: FeedFilters): Post[] {
  return posts.filter((post) =>
    (!filters.mediaOnly || post.media.length > 0) &&
    (!filters.hideModulePosts || post.kind !== "module") &&
    (filters.showReplies || !post.parentPostId));
}

// --- Settings index: searchable, deep-linkable sections ---------------------
export const SETTINGS_SECTIONS = [
  { id: "appearance", label: "Appearance", keywords: "theme dark light dim oled system" },
  { id: "browser", label: "This browser", keywords: "density compact comfortable direction rtl ltr sidebar" },
  { id: "home", label: "Home", keywords: "feed default following for you modules" },
  { id: "notifications", label: "Notifications", keywords: "likes mentions email digest alerts" },
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: "keys command search palette" },
  { id: "sessions", label: "Sessions", keywords: "signed in devices security" },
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
