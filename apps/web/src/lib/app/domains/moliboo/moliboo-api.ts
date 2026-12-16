// B12 Moliboo reads and bonding care, copied from the deployed
// fd79f336d97bf38c0810b962714933fd6f23fd2d handlers (migration 187):
//   domains/moliboo-bonding/service.ts  (care, bonding, history)
//   domains/moliboo-game/service.ts     (quests, inventory, saved outfits)
//   app/register-moliboo-bonding-routes.ts / register-moliboo-game-routes.ts
//
// Two different systems, never merged. Bonding care is the Genesis
// Personal, keyed by instanceId, one action per UTC day. Quests and the
// wardrobe shelf are the account game system: this file only READS them.
// No claim, equip, skill, activity or game-care call exists here, because
// those are character-scoped and Genesis characterId may be null — and
// bonding care does not record quest events server-side, so nothing here
// may imply web care advances a quest. No chat call of any kind: the
// server accepts a "chat" care action, but no conversation exists on the
// web, so the UI offers feed, play and groom only (history may still show
// an app-recorded chat row, verbatim).
import type { SessionLike } from "../../api";
import { bool, enc, num, qs, row, rows, str, strings } from "../contract";

// --- Bonding care (domains/moliboo-bonding/service.ts) ----------------------

export type WebCareAction = "feed" | "play" | "groom";
export const WEB_CARE_ACTIONS: WebCareAction[] = ["feed", "play", "groom"];

/** The contract set (file header): the three web actions plus the
 *  app-recorded "chat" the server also accepts. A whitespace-padded known
 *  action canonicalises to itself; an unknown one is returned verbatim,
 *  because trimming " feedx " or " dance " must not manufacture a match. */
function canonicalCareAction(action: string): string {
  const trimmed = action.trim();
  switch (trimmed) {
    case "feed":
    case "play":
    case "groom":
    case "chat":
      return trimmed;
    default:
      return action;
  }
}

export interface Bonding {
  currentStreak: number;
  longestStreak: number;
  totalCareDays: number;
  totalCareActions: number;
  /** UTC calendar date (YYYY-MM-DD), or null when no care was ever recorded. */
  lastCareDate: string | null;
  bondLevel: number;
}

export interface CareEntry {
  /** Verbatim server action, including app-recorded "chat" rows. */
  action: string;
  /** Strictly valid UTC calendar date (not a timestamp), or null when the
   *  row's date arrived empty, non-string, garbage or impossible. Never a
   *  date Date parsing rolled over into a different real day. */
  performedAt: string | null;
  createdAt: string;
  /** True when the row proved nothing readable: not an object at all, or
   *  neither an action nor a valid date. The row is still kept, because
   *  dropping it could empty a cursor page that still has more and would
   *  silently make the visible history understate the server totals. */
  unreadable: boolean;
}

export interface CarePage {
  actions: CareEntry[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface CareResult {
  /** Canonicalised at the POST boundary only for a known contract action
   *  (feed, play, groom, chat): surrounding whitespace is removed, and
   *  trimming can do no more than that. Anything else is kept as sent, so
   *  an unknown string can never be turned into a web button. */
  action: string;
  /** Canonicalised once at the POST boundary (validCareDate): a strictly
   *  valid UTC calendar date with any surrounding whitespace removed, or
   *  null when the answer's date arrived empty, non-string, garbage or
   *  impossible. This one value is what confirmed, the duplicate check
   *  and any inserted history row all use — never the raw string. */
  performedAt: string | null;
  /** false = already recorded today (UTC). That is an answer, not an error. */
  created: boolean;
  bonding: Bonding;
}

export function normalizeBonding(v: unknown): Bonding {
  const r = row(v);
  return {
    currentStreak: num(r.currentStreak),
    longestStreak: num(r.longestStreak),
    totalCareDays: num(r.totalCareDays),
    totalCareActions: num(r.totalCareActions),
    lastCareDate: str(r.lastCareDate) ?? null,
    bondLevel: num(r.bondLevel),
  };
}

/** The server's day is the UTC calendar day; the client guess at "today"
 *  is only used to mark buttons done, and the POST answer always wins. */
export const utcToday = (now = new Date()): string => now.toISOString().slice(0, 10);

/** Milliseconds from `now` until the next UTC midnight, so a page left
 *  open across the server's day boundary can roll its own day over
 *  instead of refusing the new day until a reload (review 6364376388).
 *  Always in (0, 86_400_000]: at midnight exactly the next boundary is
 *  a full day away, and a timer that fires a hair early simply
 *  reschedules for the remainder. setUTCHours rather than Date.UTC,
 *  which would map years 0-99 onto the 1900s. */
export function msUntilUtcMidnight(now = new Date()): number {
  const next = new Date(now);
  next.setUTCHours(24, 0, 0, 0);
  return next.getTime() - now.getTime();
}

/** Which web care actions the loaded history already shows for a UTC date. */
export function careDoneOn(actions: CareEntry[], date: string): Set<string> {
  return new Set(actions.filter((a) => a.performedAt === date).map((a) => a.action));
}

// Explicit switches, never plain-object lookups: server strings such as
// "toString" or "__proto__" would otherwise reach Object.prototype and
// escape the unknown-value fallback with a non-string.
export function careLabel(action: string): string {
  switch (action) {
    case "feed": return "Fed";
    case "play": return "Played";
    case "groom": return "Groomed";
    case "chat": return "Chatted";
    // A dated history row whose action arrived empty, whitespace or
    // non-string (str() folds all three to "") stays in the list: the
    // server counted that care, so filtering it would silently understate
    // the history against the bonding totals and could empty a cursor
    // page that still has more. Name only what the row proves.
    default: return action.trim() ? action : "Care recorded";
  }
}

// Review 6364112261 residual: performedAt was trusted as sent, so an empty
// or non-string date rendered blank, garbage rendered verbatim, and an
// impossible calendar date could roll over in Date parsing (2026-02-31
// becoming a real March day nobody recorded care on). Validate the exact
// contract shape against the real calendar instead: leap years included,
// no rollover, no timestamp or locale form quietly accepted. Surrounding
// whitespace is the one kindness, canonicalised away.
export function validCareDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const date = v.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= days ? date : null;
}

/** A valid UTC date in words, or honest unreadable copy — never blank,
 *  never the garbage string, never a rolled-over day. Revalidates, so no
 *  call site can render a malformed string by forgetting the normaliser. */
export function careDateLabel(date: string | null): string {
  const valid = validCareDate(date);
  if (!valid) return "Date unreadable";
  // Day and month from Intl, the year as the contract's own four digits
  // (review 6364376388): Intl renders the strictly valid 0000-02-29 as
  // "29 February 1", indistinguishable from year 1, and drops the
  // leading zeros below 1000. No plausibility range is invented and no
  // era is claimed -- 0000, 0099 and 9999 all read as the server sent
  // them, and every ordinary date is unchanged.
  const dayMonth = new Date(`${valid}T00:00:00.000Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  return `${dayMonth} ${valid.slice(0, 4)}`;
}

/** An unreadable row claims no care at all; every other row keeps the
 *  known, unknown-verbatim or dated "Care recorded" label it already had. */
export function careEntryLabel(entry: CareEntry): string {
  return entry.unreadable ? "Care record could not be read" : careLabel(entry.action);
}

export function normalizeCareEntry(v: unknown): CareEntry {
  // rows() would fold a non-object to {}, indistinguishable from a real
  // empty record, so the shape is judged here before any reader runs.
  if (typeof v !== "object" || v === null || Array.isArray(v))
    return { action: "", performedAt: null, createdAt: "", unreadable: true };
  const a = row(v);
  const action = canonicalCareAction(str(a.action) ?? "");
  const performedAt = validCareDate(a.performedAt);
  return {
    action,
    performedAt,
    createdAt: str(a.createdAt) ?? "",
    // Neither a name nor a real date proves nothing displayable. A dated
    // blank row stays "Care recorded" and a named undated row keeps its
    // name beside "Date unreadable" — only the empty shell is unreadable.
    unreadable: !action && performedAt === null,
  };
}

/** What a successful care POST does to the surface state. Extracted from
 *  the component so the POST path itself is testable, not only its helpers
 *  (review 6364188587: the inserted row was canonicalised while confirmed
 *  and the duplicate check kept the raw string, so an empty or garbage
 *  POST date appended another synthetic "Date unreadable" row on every
 *  re-tap, and a whitespace-padded date never matched its own row).
 *
 *  `today` is the very UTC day the component derives its done buttons
 *  from, passed in rather than re-read here, so the notice and the button
 *  can never disagree about which day this page is showing.
 *
 *  The null choice, deliberate: a date that cannot be read proves no day,
 *  so nothing is marked done, no history row is invented, and the notice
 *  says so instead of claiming today is looked after. The button stays
 *  available and a re-tap repeats the server's once-a-day POST, which can
 *  accumulate nothing here; the bonding totals the server sent are shown
 *  as sent either way, and a reload shows what the server actually holds.
 *
 *  A strictly valid date that is not that day (review 6364281752 caveat:
 *  9999-12-31 was inserted while the notice still said today) gets the
 *  same restraint, with no invented plausibility range or timezone rule
 *  the contract does not state — yesterday, tomorrow and 9999-12-31 are
 *  all simply not the day on screen. No local row is invented for it: the
 *  loaded history is one cursor page of a server read, so a synthetic
 *  non-today row at the front would invent its position and page
 *  membership and could duplicate the real row when an earlier page
 *  loads, whereas a reload re-reads exactly what the server holds. The
 *  notice names the server's own date and claims no day on screen.
 *
 *  An action outside the three web buttons — unknown, or an app-only
 *  one answering here — likewise marks and adds nothing, however often
 *  it is re-tapped. */
export function applyCareResult(
  history: CareEntry[],
  confirmed: Record<string, string>,
  result: CareResult,
  today: string,
): { history: CareEntry[]; confirmed: Record<string, string>; notice: string } {
  const performedAt = result.performedAt;
  if (performedAt === null)
    return {
      history,
      confirmed,
      notice:
        "The care date modula sent back could not be read, so nothing is marked done here and no history row was added. Reload to see what the server holds.",
    };
  if (!WEB_CARE_ACTIONS.includes(result.action as WebCareAction))
    return {
      history,
      confirmed,
      notice:
        "modula sent back a care action this page cannot match to Feed, Play or Groom, so nothing is marked done here and no history row was added. Reload to see what the server holds.",
    };
  if (performedAt !== today)
    return {
      history,
      confirmed,
      notice: result.created
        ? `modula recorded this care for ${careDateLabel(performedAt)}, not the day this page is showing, so nothing is marked done here and no history row was added. Reload to see what the server holds.`
        : `modula says this care was already recorded for ${careDateLabel(performedAt)}, not the day this page is showing, so nothing is marked done here and no history row was added. Reload to see what the server holds.`,
    };
  return {
    confirmed: { ...confirmed, [result.action]: performedAt },
    history: history.some((h) => h.action === result.action && h.performedAt === performedAt)
      ? history
      : [{ action: result.action, performedAt, createdAt: "", unreadable: false }, ...history],
    notice: result.created
      ? `${careLabel(result.action)}. That is today looked after.`
      : `Already ${careLabel(result.action).toLowerCase()} today — once a day is enough.`,
  };
}

/** Append one earlier care page without repeating a row already loaded
 *  (review 6364478849: more() appended pages without dedupe, so an
 *  overlapping cursor page, or the real row behind an optimistic today
 *  row, could show the same care twice).
 *
 *  The identity is exactly the one applyCareResult already dedupes on --
 *  action plus performedAt -- and it is provable only where the contract
 *  makes it unique: bonding care is one of each contract action (feed,
 *  play, groom, and the app-recorded chat) per UTC day, on a strictly
 *  valid date. A row outside that -- unknown or blank action, no readable
 *  date, or unreadable -- has no identity this page can prove, so it is
 *  always kept, however often an identical-looking shell arrives:
 *  collapsing those could drop real server rows and understate the
 *  history against the totals. Duplicates inside the incoming page
 *  itself fall out the same way, so called with an empty history this
 *  is also the first loaded page (review 6364570518: load() kept that
 *  page as sent, so a duplicate already inside it showed twice), on
 *  the same provable-only rule. The cursor is not this helper's to
 *  touch; the caller advances it from the page as sent, so a page that
 *  dedupes to nothing still cannot strand the history. */
export function appendCarePage(history: CareEntry[], page: CareEntry[]): CareEntry[] {
  const identity = (entry: CareEntry): string | null => {
    if (
      entry.unreadable ||
      entry.performedAt === null ||
      validCareDate(entry.performedAt) !== entry.performedAt
    )
      return null;
    switch (entry.action) {
      case "feed":
      case "play":
      case "groom":
      case "chat":
        return `${entry.action} ${entry.performedAt}`;
      default:
        return null;
    }
  };
  const seen = new Set(history.map(identity).filter((id) => id !== null));
  const kept: CareEntry[] = [];
  for (const entry of page) {
    const id = identity(entry);
    if (id !== null) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    kept.push(entry);
  }
  return kept.length ? [...history, ...kept] : history;
}

/** Where a care-history page leaves the cursor (review 6364684069: a
 *  first page sent genuinely empty with hasMore and a cursor hid the
 *  Earlier care button behind the history length, stranding the rest).
 *
 *  The cursor is kept exactly as sent -- padding included, since only
 *  the server knows what its cursor means -- and a further page is
 *  offered only when the page says hasMore AND that cursor is present
 *  and not blank, so the button can never be dead. requested is every
 *  cursor already sent successfully this visit: a page handing back
 *  one of them (the cursor just used, or an earlier one in a cycle)
 *  cannot advance, so it is reported stalled instead of offering the
 *  same request again. Review 6364755560: hasMore with no usable
 *  cursor is stalled too, under its own reason -- the page says
 *  earlier care exists but sent no way to reach it, so calling that
 *  the end would hide an incomplete history (with zero rows, the
 *  whole section) and offer no reload. No cursor is invented for
 *  it. hasMore false is the end whatever cursor came with it.
 *  Nothing here fetches: repeated empty pages with an advancing
 *  cursor stay one manual click each, never a loop. */
export type CareHistoryStall = "missing-cursor" | "repeated-cursor";

export function careHistoryCursor(
  requested: readonly string[],
  page: Pick<CarePage, "nextCursor" | "hasMore">,
): { nextCursor: string | null; hasMore: boolean; stalled: CareHistoryStall | null } {
  const nextCursor = page.nextCursor && page.nextCursor.trim() ? page.nextCursor : null;
  if (!page.hasMore) return { nextCursor, hasMore: false, stalled: null };
  if (!nextCursor) return { nextCursor, hasMore: false, stalled: "missing-cursor" };
  if (requested.includes(nextCursor))
    return { nextCursor, hasMore: false, stalled: "repeated-cursor" };
  return { nextCursor, hasMore: true, stalled: null };
}

// --- Wardrobe items (domains/moliboo-game/service.ts itemDto) ----------------
// Items carry iconKey and palette, never an artwork URL. The palette is the
// item's own colours and may be shown as colour; no artwork is invented.

export interface WardrobeItem {
  itemId: string;
  name: string;
  slot: string;
  access: string;
  family: string | null;
  setId: string | null;
  palette: string[];
}

export function normalizeItem(v: unknown): WardrobeItem {
  const r = row(v);
  return {
    itemId: str(r.itemId) ?? "",
    name: str(r.name) ?? "",
    slot: str(r.slot) ?? "",
    access: str(r.access) ?? "",
    family: str(r.family) ?? null,
    setId: str(r.setId) ?? null,
    // Only plain hex colours reach a style attribute.
    palette: strings(r.palette).filter((c) => /^#[0-9a-fA-F]{3,8}$/.test(c.trim())),
  };
}

export type InventoryStatus = "owned" | "free" | "earnable_locked" | "premium_locked";

export interface InventoryEntry {
  item: WardrobeItem;
  status: string;
  source: string | null;
  acquiredAt: string | null;
  unlockQuestId: string | null;
}

export interface Inventory {
  /** Server counts, shown as sent — never recomputed from a filtered view. */
  counts: { owned: number; free: number; locked: number };
  entries: InventoryEntry[];
}

/** Exact status words. A premium piece never becomes a price or a purchase door:
 *  there is no web checkout, and the server sends no price. */
export function inventoryStatusLabel(status: string): string {
  switch (status) {
    case "owned": return "Yours";
    case "free": return "Free for everyone";
    case "earnable_locked": return "Earnable";
    case "premium_locked": return "Premium piece — not sold on the web";
    default: return "On the shelf";
  }
}

export interface SavedOutfit {
  outfitId: string;
  name: string;
  itemIds: string[];
  revision: number;
  updatedAt: string;
}

// --- Quests (domains/moliboo-game/service.ts quests()) -----------------------
// Reward is polymorphic: item (with item or null), surprise_item (a choice
// from poolItems) or friendship_xp (amount). Unknown reward detail is
// dropped rather than invented.

export type QuestReward =
  | { type: "item"; item: WardrobeItem | null }
  | { type: "surprise_item"; poolItems: WardrobeItem[] }
  | { type: "friendship_xp"; amount: number }
  | null;

export interface Quest {
  questId: string;
  kind: string;
  title: string;
  description: string;
  familyFilter: string | null;
  target: number;
  progress: number;
  completed: boolean;
  claimed: boolean;
  resetsAt: string | null;
  reward: QuestReward;
}

export interface Quests {
  quests: Quest[];
  rules: { streaksRequired: boolean; missedDaysPenalty: boolean; rewardsDisclosed: boolean };
}

export function normalizeReward(v: unknown): QuestReward {
  const r = row(v);
  if (r.type === "item")
    return { type: "item", item: r.item ? normalizeItem(r.item) : null };
  if (r.type === "surprise_item")
    return { type: "surprise_item", poolItems: rows(r.poolItems).map(normalizeItem).filter((i) => i.itemId) };
  if (r.type === "friendship_xp") return { type: "friendship_xp", amount: num(r.amount) };
  return null;
}

export function normalizeQuest(v: unknown): Quest {
  const r = row(v);
  return {
    questId: str(r.questId) ?? "",
    kind: str(r.kind) ?? "",
    title: str(r.title) ?? "",
    description: str(r.description) ?? "",
    familyFilter: str(r.familyFilter) ?? null,
    target: num(r.target),
    progress: num(r.progress),
    completed: bool(r.completed),
    claimed: bool(r.claimed),
    resetsAt: str(r.resetsAt) ?? null,
    reward: normalizeReward(r.reward),
  };
}

/** Disclosed reward, in words. Null when the server sent nothing we know. */
export function rewardLabel(reward: QuestReward): string | null {
  if (!reward) return null;
  if (reward.type === "item")
    return reward.item?.name ? `Reward: ${reward.item.name}` : "Reward: a wardrobe piece";
  if (reward.type === "surprise_item")
    return reward.poolItems.length
      ? `Reward: your choice of ${reward.poolItems.map((i) => i.name).filter(Boolean).join(", ")}`
      : "Reward: your choice of wardrobe piece";
  return reward.amount > 0 ? `Reward: ${reward.amount} friendship XP in the app` : null;
}

/** Progress as the server sent it, clamped only for the bar width. */
export const questPercent = (q: Quest): number =>
  q.target > 0 ? Math.max(0, Math.min(100, Math.round((q.progress / q.target) * 100))) : 0;

export function createMolibooApi(session: SessionLike) {
  const get = <T>(path: string): Promise<T> => session.authedJson<T>(path);
  return {
    async bonding(instanceId: string): Promise<Bonding> {
      return normalizeBonding(await get(`/v1/me/moliboos/${enc(instanceId)}/bonding`));
    },
    async careHistory(instanceId: string, cursor?: string | null): Promise<CarePage> {
      const r = row(
        await get(`/v1/me/moliboos/${enc(instanceId)}/care${qs({ cursor, limit: 20 })}`),
      );
      return {
        // Every sent row is kept, malformed ones included (see CareEntry):
        // filtering here could strand the cursor behind an empty page.
        actions: (Array.isArray(r.actions) ? r.actions : []).map(normalizeCareEntry),
        nextCursor: str(r.nextCursor) ?? null,
        hasMore: bool(r.hasMore),
      };
    },
    async recordCare(instanceId: string, action: WebCareAction): Promise<CareResult> {
      const r = row(
        await session.authedFetch(`/v1/me/moliboos/${enc(instanceId)}/care`, {
          method: "POST",
          body: JSON.stringify({ action }),
        }),
      );
      return {
        action: canonicalCareAction(str(r.action) ?? action),
        // The one canonicalisation of the POST date (see CareResult).
        performedAt: validCareDate(r.performedAt),
        created: bool(r.created),
        bonding: normalizeBonding(r.bonding),
      };
    },
    async quests(): Promise<Quests> {
      const r = row(await get("/v1/moliboo/quests"));
      const rules = row(r.rules);
      return {
        quests: rows(r.quests).map(normalizeQuest).filter((q) => q.questId),
        rules: {
          streaksRequired: bool(rules.streaksRequired),
          missedDaysPenalty: bool(rules.missedDaysPenalty),
          rewardsDisclosed: bool(rules.rewardsDisclosed),
        },
      };
    },
    async inventory(): Promise<Inventory> {
      const r = row(await get("/v1/moliboo/inventory"));
      const counts = row(r.counts);
      return {
        counts: { owned: num(counts.owned), free: num(counts.free), locked: num(counts.locked) },
        entries: rows(r.entries)
          .map((e) => ({
            item: normalizeItem(e.item),
            status: str(e.status) ?? "",
            source: str(e.source) ?? null,
            acquiredAt: str(e.acquiredAt) ?? null,
            unlockQuestId: str(e.unlockQuestId) ?? null,
          }))
          .filter((e) => e.item.itemId),
      };
    },
    async savedOutfits(): Promise<{ outfits: SavedOutfit[]; limit: number }> {
      const r = row(await get("/v1/moliboo/outfits"));
      return {
        outfits: rows(r.outfits)
          .map((o) => ({
            outfitId: str(o.outfitId) ?? "",
            name: str(o.name) ?? "",
            itemIds: strings(o.itemIds),
            revision: num(o.revision),
            updatedAt: str(o.updatedAt) ?? "",
          }))
          .filter((o) => o.outfitId),
        limit: num(r.limit),
      };
    },
  };
}

export type MolibooApi = ReturnType<typeof createMolibooApi>;
