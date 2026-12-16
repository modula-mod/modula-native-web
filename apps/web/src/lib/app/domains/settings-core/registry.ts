// The settings registry (map-4 D3): every setting the core page renders,
// with a stable id, its section, plain synonyms and where it is kept.
// Search returns individual settings, not section theatre, and a result
// deep-links to #settings/<section>/<setting>.
//
// Only settings that exist are registered. Notification switches are added
// from the switches the server actually returned, and a family whose read
// failed is left out by the caller — a broken source is never searchable
// as available. B10's families mount separately and report which of their
// reads answered; their entries below follow exactly that report.
import type { NotificationSwitch } from "../../api";
import type { SettingsSectionId } from "../../workspace";

export type Persistence = "Saved to your account" | "This browser only" | "Read-only";

export interface SettingEntry {
  id: string;
  section: SettingsSectionId;
  label: string;
  keywords: string;
  persistence: Persistence;
}

export interface SettingsAvailability {
  appearance: boolean;
  feed: boolean;
  switches: NotificationSwitch[];
  sessions: boolean;
  /** TOTP status answered at all. */
  authenticator: boolean;
  /** The authenticator is ON — recovery codes only render then, so they are
   *  only registered then. A search result must never promise an anchor
   *  that is not on the page. */
  recoveryCodes: boolean;
  /** B10 families, as their component reports them. Absent until it mounts. */
  families?: FamilyAvailability;
}

/** One flag per family section: true only when a read behind it answered. */
export interface FamilyAvailability {
  feedDigests: boolean;
  privacy: boolean;
  focus: boolean;
  delivery: boolean;
  accessibility: boolean;
  dataState: boolean;
  help: boolean;
}

export function settingEntries(available: SettingsAvailability): SettingEntry[] {
  const entries: SettingEntry[] = [];
  if (available.appearance)
    entries.push({ id: "theme", section: "appearance", label: "Theme", keywords: "appearance colour color dark light dim oled system mode", persistence: "Saved to your account" });
  entries.push(
    { id: "density", section: "browser", label: "Density", keywords: "compact comfortable spacing layout size", persistence: "This browser only" },
    { id: "direction", section: "browser", label: "Text direction", keywords: "rtl ltr right to left layout mirror", persistence: "This browser only" },
  );
  if (available.feed)
    entries.push({ id: "default-feed", section: "home", label: "Default feed", keywords: "home for you following modules opens", persistence: "Saved to your account" });
  for (const item of available.switches)
    entries.push({
      id: `notification-${item.key}`,
      section: "notifications",
      label: `${item.label} notifications`,
      keywords: `notifications alerts ${item.label.toLowerCase()}`,
      persistence: "Saved to your account",
    });
  entries.push(
    { id: "shortcuts", section: "shortcuts", label: "Keyboard shortcuts", keywords: "keys command palette search", persistence: "Read-only" },
    { id: "password", section: "sessions", label: "Change your password", keywords: "password security account sign in", persistence: "Saved to your account" },
  );
  if (available.authenticator)
    entries.push({ id: "authenticator", section: "sessions", label: "Authenticator", keywords: "totp two factor 2fa code security app", persistence: "Saved to your account" });
  if (available.authenticator && available.recoveryCodes)
    entries.push({ id: "recovery-codes", section: "sessions", label: "Recovery codes", keywords: "backup codes recovery authenticator", persistence: "Saved to your account" });
  if (available.sessions)
    entries.push(
      { id: "sessions", section: "sessions", label: "Where you are signed in", keywords: "sessions devices signed in", persistence: "Read-only" },
      { id: "revoke-sessions", section: "sessions", label: "Sign out everywhere else", keywords: "revoke sessions devices log out security", persistence: "Saved to your account" },
    );
  entries.push(
    { id: "your-data", section: "data", label: "Export or delete your data", keywords: "export download delete account data privacy", persistence: "Read-only" },
  );
  const f = available.families;
  if (f?.feedDigests)
    entries.push({ id: "feed-digests", section: "feed-digests", label: "Feed, digests and units", keywords: "media only hide module posts replies digest morning weekly announcements time zone 24 hour relative distance temperature kilometres miles celsius fahrenheit", persistence: "Saved to your account" });
  if (f?.privacy)
    entries.push({ id: "privacy", section: "privacy", label: "Privacy", keywords: "public likes read receipts typing indicators presence message previews notifications", persistence: "Saved to your account" });
  if (f?.focus)
    entries.push({ id: "focus", section: "focus", label: "Focus", keywords: "invisible idle online focus appear offline", persistence: "Saved to your account" });
  if (f?.delivery)
    entries.push({ id: "delivery", section: "delivery", label: "Notification delivery", keywords: "frequency grouping bundle quiet hours do not disturb", persistence: "Saved to your account" });
  if (f?.accessibility)
    entries.push({ id: "accessibility", section: "accessibility", label: "Accessibility", keywords: "reduce motion transparency increase contrast", persistence: "Saved to your account" });
  if (f?.dataState)
    entries.push({ id: "data-state", section: "data-state", label: "Export and deletion state", keywords: "export deletion grace period scheduled state", persistence: "Read-only" });
  if (f?.help)
    entries.push({ id: "help", section: "help", label: "Help, legal and status", keywords: "legal policies terms status support cases", persistence: "Read-only" });
  entries.push(
    { id: "not-yet", section: "not-yet", label: "Not on the web yet", keywords: "missing unavailable app only encrypted chats calls payments", persistence: "Read-only" },
  );
  return entries;
}

const fold = (value: string): string =>
  value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Every word of the query must land somewhere; label hits rank first. */
export function searchSettings(entries: SettingEntry[], query: string): SettingEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return entries
    .map((entry) => {
      const label = fold(entry.label);
      const all = `${label} ${fold(entry.keywords)} ${entry.section}`;
      if (!words.every((w) => all.includes(w))) return null;
      return { entry, rank: words.every((w) => label.includes(w)) ? 0 : 1 };
    })
    .filter((x): x is { entry: SettingEntry; rank: number } => x !== null)
    .sort((a, b) => a.rank - b.rank || a.entry.label.localeCompare(b.entry.label, "en-GB"))
    .map((x) => x.entry);
}

/**
 * What a settings deep link does on each arrival of async data. A cold link
 * lands before appearance, preferences, switches, sessions or TOTP answer,
 * so "not in the DOM yet" is WAIT while any source is still in flight — the
 * effect reruns as each one lands — and only a settled page may fall back
 * to the section. Landing on the section early and never focusing the
 * setting was the bug.
 *
 * A section-only link needs its section, not every source: a section already
 * on the page is honoured at once, and only a section still pending (the
 * lazy families component has neither mounted nor failed to load) waits.
 * Marking a cold #settings/delivery handled before that component mounted,
 * so nothing ever scrolled, was the second bug. Once nothing is pending and
 * the section is still absent — the import failed — the step is the named
 * load error, never a wait for ever and never a silent nothing.
 */
export function deepLinkStep(input: {
  hasSetting: boolean;
  settingFound: boolean;
  sectionFound: boolean;
  /** Every source a setting anchor can arrive with has answered or failed,
   *  the lazy families component included for a family target. */
  sourcesSettled: boolean;
  /** The section itself may still arrive: a family section whose lazy
   *  component has neither mounted nor failed to load. */
  sectionPending: boolean;
}): "setting" | "section" | "fallback" | "wait" {
  if (input.settingFound) return "setting";
  if (input.hasSetting) {
    if (!input.sourcesSettled) return "wait";
    return input.sectionFound ? "section" : "fallback";
  }
  if (input.sectionFound) return "section";
  return input.sectionPending ? "wait" : "fallback";
}

/** The deep link in the URL now, the navigation arrival it came in on, and
 *  whether that arrival was honoured. */
export interface DeepLinkState {
  current: string;
  arrival: number;
  handled: boolean;
}

/**
 * Which deep link an effect run may honour. Settings is not remounted when
 * only its params change, so "already handled" must belong to the link in
 * the URL now, not to the component for ever: opening settings/delivery,
 * going to plain settings through the rail door, then choosing Notification
 * delivery again is a new arrival and must scroll again. Plain settings
 * therefore clears the link, and any different link starts unhandled.
 *
 * The link alone still cannot tell an explicit navigation from a save:
 * choosing the very link already in the URL — Notification choices from
 * search or command at settings/notifications, the same setting from
 * settings search, the same section in the settings nav — changes no param,
 * and the explicit doors scroll to the top on the way, so a handled flag
 * keyed on the link alone left the person at the top with nothing scrolling
 * back. The shell therefore carries an in-memory arrival id, bumped only by
 * an explicit navigation to settings and never written into the shareable
 * hash, so cold deep links stay clean. The same link under a new arrival id
 * is unhandled and scrolls again; the same link under the same id keeps its
 * handled flag, so a later save or async arrival never scrolls the page or
 * steals focus back. While it is still unhandled it is offered again, which
 * is what the cold wait in deepLinkStep depends on. A hashchange carries no
 * new id and needs none: the hash changing means the link changed (or a
 * panel closed over the same link, whose scroll position was never moved).
 */
export function deepLinkArrival(
  state: DeepLinkState,
  target: string | null | undefined,
  setting: string | null | undefined,
  arrival: number,
): { state: DeepLinkState; key: string | null } {
  if (!target && !setting)
    return { state: { current: "", arrival, handled: false }, key: null };
  const key = `${target ?? ""}/${setting ?? ""}`;
  if (state.current === key && state.arrival === arrival)
    return { state, key: state.handled ? null : key };
  return { state: { current: key, arrival, handled: false }, key };
}

/**
 * Whether a queued animation frame may still act for its link. Navigating
 * away — to plain settings or another link — before the frame runs makes
 * it stale: it must neither scroll for a link no longer in the URL nor
 * mark that link handled behind the plain arrival that cleared it. The
 * arrival id is part of the check, so a frame queued before the same link
 * was explicitly chosen again cannot act for, or mark handled, the new
 * arrival — the new arrival queues its own frame with fresh snapshots.
 */
export function deepLinkFrameLive(state: DeepLinkState, key: string, arrival: number): boolean {
  return state.current === key && state.arrival === arrival && !state.handled;
}
