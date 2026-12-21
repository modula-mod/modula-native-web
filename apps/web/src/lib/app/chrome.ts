// Shell chrome logic (web v4, B2) — pure, so node:test covers it and the
// three leaf components (Rail / CentreHead / TabBar) stay markup + state.
//
// Data truth, verified against the deployed Greenfield fd79f336 handlers:
// - GET /v1/feeds rows are MyFeedDto {id, title, pinned, followed, …}
//   (domains/feeds/service.ts); the built-ins are discover / following /
//   for-you / video / modules / week-summary (domains/feeds/built-ins.ts).
//   Home itself only has the three /v1/feed/home modes in Shell today, so
//   the picker offers those three as modes and every other pinned feed as
//   a real door to that feed — never a fourth invented home mode.
// - GET /v1/channels?filter=followed (domains/channels/service.ts) is the
//   followed list; rows carry followed/owned.
// - Communities carry membership "active" | "pending" | "banned" | "none"
//   (domains/communities/service.ts); only "active" is one of your things.
// - Drafts are the cursor page v3.ts already normalises. Installed modules
//   are deliberately NOT a rail section: the deployed installed DTO has
//   only moduleId/version/status (no name) and nothing runs on the web, so
//   a section could only show ids pretending to be apps.
// Nothing here fetches. Loaders are props, called on first open only.
import type { FeedMode, Page } from "./api";
import { DESTINATIONS, destinationFor, type Destination, type RouteParams, type ViewId } from "./registry";
import type { Channel, Community, Draft, Simple } from "./v3";

export const HOME_MODES: readonly { id: FeedMode; label: string }[] = [
  { id: "forYou", label: "For You" },
  { id: "following", label: "Following" },
  { id: "modules", label: "Modules" },
];
export const feedModeLabel = (mode: FeedMode) =>
  HOME_MODES.find((m) => m.id === mode)?.label ?? "For You";

/** Built-in feed ids that are already a Home mode button in the picker. */
const MODE_FEED_IDS = new Set(["for-you", "following", "modules"]);

export interface Thing {
  key: string;
  label: string;
  view: ViewId;
  params: RouteParams;
}
export interface ThingPage { items: Thing[]; hasMore: boolean }

const thing = (view: ViewId, id: string, label: string): Thing =>
  ({ key: `${view}:${id}`, label, view, params: { id } });

/** Pinned feeds for the Home picker: pinned, real id, not already a mode. */
export function pickerFeeds(feeds: Simple[]): Thing[] {
  return feeds
    .filter((f) => f.id && f.pinned && !MODE_FEED_IDS.has(f.id))
    .map((f) => thing("feeds", f.id, f.title));
}
/** Pinned feeds for the rail — all of them, modes included. */
export function pinnedFeedThings(feeds: Simple[]): ThingPage {
  return {
    items: feeds.filter((f) => f.id && f.pinned).map((f) => thing("feeds", f.id, f.title)),
    hasMore: false, // GET /v1/feeds is the whole list, not a page.
  };
}
export function channelThings(page: Page<Channel>): ThingPage {
  return {
    items: page.items.filter((c) => c.id && (c.followed || c.owned))
      .map((c) => thing("channels", c.id, c.title)),
    hasMore: page.hasMore,
  };
}
export function communityThings(page: Page<Community>): ThingPage {
  return {
    items: page.items.filter((c) => c.id && c.membership === "active")
      .map((c) => thing("communities", c.id, c.name)),
    hasMore: page.hasMore,
  };
}
export function draftThings(page: Page<Draft>): ThingPage {
  return {
    items: page.items.filter((d) => d.id).map((d) => {
      const text = d.text.replace(/\s+/g, " ").trim();
      // The drafts list takes no id (Surfaces excludes it), so a recent
      // draft opens in the mounted compose surface, which loads
      // params.draftId and never replaces a failed read with a blank editor.
      return {
        key: `drafts:${d.id}`,
        label: text ? (text.length > 42 ? `${text.slice(0, 41)}…` : text) : "Untitled draft",
        view: "compose" as const,
        params: { draftId: d.id },
      };
    }),
    hasMore: page.hasMore,
  };
}

/** Said whenever a rail section is only the first page — never a count lie. */
export const firstPageNote = (hasMore: boolean) =>
  hasMore ? "First page only — open the section for the rest." : "";

/**
 * Destinations by id, skipping any the registry no longer declares. A cut
 * slice loses its registry entry (B1's call); the rail then loses the door
 * instead of failing to compile or linking nowhere.
 */
export function chromeDestinations(ids: readonly string[]): Destination[] {
  const byId = new Map(DESTINATIONS.map((d) => [d.id as string, d]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
export const exploreDestinations = () => DESTINATIONS.filter((d) => d.nav === "explore");

/** One title per view. The Moliboo's own name wins when they have one. */
export function viewTitle(view: ViewId, companionName?: string | null): string {
  if (view === "moliboo" && companionName?.trim()) return companionName.trim();
  return destinationFor(view).label;
}
export const documentTitle = (view: ViewId, companionName?: string | null) =>
  `${viewTitle(view, companionName)} · modula`;

/**
 * Tab bar hides scrolling down past the header, returns scrolling up, and
 * never hides while focus is inside it (an invisible focus stop is the
 * defect this replaces). Small jitters change nothing.
 */
export function nextTabBarHidden(
  hidden: boolean, y: number, lastY: number, focusInside = false,
): boolean {
  if (focusInside || y <= 170) return false;
  if (y > lastY + 4) return true;
  if (y < lastY - 4) return false;
  return hidden;
}

/** The loaders B1 wires from the existing v3 client — no new routes. */
export interface ChromeLoaders {
  /** v3.feeds */
  feeds: () => Promise<Simple[]>;
  /** () => v3.channels("followed") */
  channels: () => Promise<Page<Channel>>;
  /** v3.communities (first page; membership filtered here, said plainly) */
  communities: () => Promise<Page<Community>>;
  /** v3.drafts */
  drafts: () => Promise<Page<Draft>>;
}
export type Go = (view: ViewId, params?: RouteParams) => void;
export type OpenPanel = (panel: "search" | "modules", event?: Event) => unknown;
