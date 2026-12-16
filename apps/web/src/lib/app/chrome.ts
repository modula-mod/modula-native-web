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
 * Hide-on-scroll, native FeedChromeHidePolicy numbers exactly (PR-only
 * native direction, not phone-approved): visible within 32 of the top;
 * hide only at offset >= 140 after 64 of sustained downward travel; show
 * after 36 up; a direction change resets travel; the first sample only
 * seeds, so a restored-deep page never starts stranded. Focus inside the
 * chrome, or a caller that knows keyboard/screen-reader navigation is in
 * use, keeps it visible — an invisible focus stop is never acceptable.
 */
export interface ChromeHideState { hidden: boolean; lastY: number | null; travel: number }
export const initialChromeHide = (): ChromeHideState => ({ hidden: false, lastY: null, travel: 0 });

export function nextChromeHide(
  state: ChromeHideState, y: number,
  options: { focusInside?: boolean; keepVisible?: boolean } = {},
): ChromeHideState {
  if (options.focusInside || options.keepVisible || y <= 32) {
    return { hidden: false, lastY: y, travel: 0 };
  }
  if (state.lastY === null) return { hidden: false, lastY: y, travel: 0 };
  const delta = y - state.lastY;
  if (delta === 0) return state;
  const travel = Math.sign(delta) === Math.sign(state.travel) ? state.travel + delta : delta;
  let hidden = state.hidden;
  if (!hidden && y >= 140 && travel >= 64) hidden = true;
  else if (hidden && travel <= -36) hidden = false;
  return { hidden, lastY: y, travel };
}

/**
 * Tabs-away hysteresis, native exactly: the feed name appears when
 * offset > tabsHeight + 8 and leaves at offset <= tabsHeight, so the
 * in-scroll plain-text modes and the bar feed name are never both the
 * control and the boundary cannot flicker.
 */
export function nextTabsAway(away: boolean, offset: number, tabsHeight: number): boolean {
  if (offset > tabsHeight + 8) return true;
  if (offset <= tabsHeight) return false;
  return away;
}

/**
 * The 320px joint-width rule (web adaptation): one header row always, never
 * a wrap and never a dropped action. Screenshot-measured: beside the
 * wordmark at 390px the feed name read "F…", which is no control at all.
 * Andrei's stable-logo correction (2026-12-16) rules out the old answer of
 * replacing the wordmark: the one logo never unmounts, doubles or shifts
 * on scroll. So at <= 430px the feed name floats below the bar, out of
 * flow, while the sidebar button, logo and action group never move; wider
 * screens keep it beside the wordmark.
 */
export function headerCapsuleLayout(
  width: number, away: boolean,
): "hidden" | "beside-wordmark" | "below-wordmark" {
  if (!away) return "hidden";
  return width <= 430 ? "below-wordmark" : "beside-wordmark";
}

/**
 * Mobile sidebar contents: native order, web-real routes only. Every id is
 * a registry destination mounted for real in this build (Shell, Surfaces,
 * Dispatch or the Modules panel); native-only rows are absent, not greyed
 * fakes, and a cut registry entry loses its row with it. Settings and the
 * identity live in the footer, as native has them, so they are searchable
 * through the footer doors rather than duplicated here.
 */
export const SIDEBAR_SECTIONS: readonly { label: string | null; ids: readonly string[] }[] = [
  { label: null, ids: ["home", "chats", "activity", "discover", "modules", "moliboo", "in-mail"] },
  { label: "Library", ids: ["saved", "drafts", "feeds", "channels", "communities", "stories", "reels"] },
  { label: "Explore", ids: ["topics", "packs", "rooms", "creator", "goals", "reports"] },
];

export function sidebarSections(query = ""): { label: string | null; items: Destination[] }[] {
  const needle = query.trim().toLowerCase();
  return SIDEBAR_SECTIONS.map((section) => ({
    label: section.label,
    items: chromeDestinations(section.ids).filter((d) =>
      !needle || `${d.label} ${d.keywords}`.toLowerCase().includes(needle)),
  })).filter((section) => section.items.length > 0);
}

/**
 * Return focus only after the framework has flushed the close. A dialog
 * trigger still inside an inert shell cannot take focus, so focusing in
 * the same synchronous handler is a no-op and focus falls to the body
 * when the dialog unmounts.
 */
export async function restoreFocus(
  flush: () => Promise<unknown>,
  target: { isConnected: boolean; focus(): void } | null | undefined,
): Promise<void> {
  await flush();
  if (target?.isConnected) target.focus();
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

/** Is the waiting count only what loaded so far? True when any counted
 *  source has another page behind it (follow requests OR the activity
 *  page the unread came from) or has not finished ready — loading, idle
 *  or failed. Only all-ready with no next page is a proven total, so only
 *  then may the row show a bare number. */
export function waitingPartial(
  sources: readonly { state: string }[],
  hasMore: readonly boolean[],
): boolean {
  return hasMore.some(Boolean) || sources.some((s) => s.state !== "ready");
}

/** Visible badge honesty (review 6362850021): a count from a loaded page
 *  with another page behind it carries its plus everywhere it is seen,
 *  not only in the waiting row and not only for screen readers. */
export function badgeLabel(count: number, partial = false, cap = 99): string {
  return count > cap ? `${cap}+` : `${count}${partial ? "+" : ""}`;
}
export const unreadLabel = (label: string, count: number, partial = false) =>
  `${label}, ${count} unread on the loaded page${partial ? ", with more activity not loaded" : ""}`;
