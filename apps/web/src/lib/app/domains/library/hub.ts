// R3 Product Hub geometry rules + the Gubic library read, from the native
// map (ProductHubView / ProductHubSections / GubicHubView) and the deployed
// fd79f336 handlers. Nothing here installs, runs, plays or buys: Vault Notes
// is the only genuinely downloadable product today, no downloaded React
// Native contribution runs on the web yet (contributions are React Native
// with react-native-web by doctrine — that host is not proven here), and
// Gubic has no web runtime. No Featured, Recommended, trending or paid
// shelf is ever derived: the catalogue has no ranking signal, so sections
// are earned by count alone and every product appears exactly once.
import type { Installed, Product, SessionLike } from "../../api";
import { normalizeGubicGame, type GubicGame } from "../../v3";
import { bool, enc, num, row, rows, str, strings } from "../contract";

/** Native kind rail, stable and complete. Games are Gubic (its own place,
 *  under the existing capability gate), so "game" is not a chip. Empty
 *  kinds stay in the rail and say so honestly; a kind the server actually
 *  sent that is not named here joins at the end, alphabetical. */
export const HUB_RAIL: Array<{ kind: string; title: string; empty: string }> = [
  { kind: "module", title: "Modules", empty: "No modules are published yet." },
  { kind: "panel", title: "Panels", empty: "No panels are published yet." },
  { kind: "tool", title: "Power-Ups", empty: "No power-ups are published yet." },
  { kind: "plugin", title: "Plugins", empty: "No plugins are published yet." },
  { kind: "extension", title: "Browser extensions", empty: "No browser extensions are published yet." },
  { kind: "widget", title: "Widgets", empty: "No widgets are published yet." },
  { kind: "connector", title: "Connectors", empty: "No connectors are published yet." },
  { kind: "theme", title: "Themes", empty: "No themes are published yet." },
  { kind: "addon", title: "Add-ons", empty: "No add-ons are published yet." },
];

const SINGULAR: Record<string, string> = {
  module: "Module", panel: "Panel", tool: "Power-Up", plugin: "Plugin",
  extension: "Browser extension", widget: "Widget", connector: "Connector",
  theme: "Theme", addon: "Add-on", game: "Game", function: "Function",
  service: "Service", engine: "Engine", integration: "Integration",
};
export const kindLabel = (kind: string) =>
  SINGULAR[kind] ?? (kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Product");
export const kindPlural = (kind: string) =>
  HUB_RAIL.find((k) => k.kind === kind)?.title ?? `${kindLabel(kind)}s`;

/** Rail for the loaded catalogue: the named kinds always, plus any other
 *  non-game kind the server really sent. Counts come from the same list
 *  the sections render, and zero is never printed by the caller. */
export function hubRail(products: Product[]) {
  const counts = new Map<string, number>();
  for (const p of products) if (p.productKind !== "game")
    counts.set(p.productKind, (counts.get(p.productKind) ?? 0) + 1);
  const named = HUB_RAIL.map((k) => ({ ...k, count: counts.get(k.kind) ?? 0 }));
  const extra = [...counts.keys()]
    .filter((k) => !HUB_RAIL.some((n) => n.kind === k)).sort()
    .map((kind) => ({ kind, title: kindPlural(kind),
      empty: `No ${kindPlural(kind).toLowerCase()} are published yet.`,
      count: counts.get(kind) ?? 0 }));
  return [...named, ...extra];
}

export type HubSort = "name" | "yours" | "publisher";
export const HUB_SORTS: Array<{ id: HubSort; title: string }> = [
  { id: "name", title: "Name" },
  { id: "yours", title: "Yours first" },
  { id: "publisher", title: "Publisher" },
];
/** No "best" or "trending": no ranking signal exists to sort by. */
export function sortProducts(list: Product[], sort: HubSort, mine: Map<string, Installed>) {
  const byName = (a: Product, b: Product) => a.name.localeCompare(b.name, "en-GB");
  return [...list].sort((a, b) =>
    sort === "yours"
      ? Number(mine.has(b.moduleId)) - Number(mine.has(a.moduleId)) || byName(a, b)
      : sort === "publisher"
        ? (a.publisherName || "￿").localeCompare(b.publisherName || "￿", "en-GB") || byName(a, b)
        : byName(a, b));
}

export interface HubSection { id: string; title: string; note?: string; items: Product[] }
export const SHELF_THRESHOLD = 9;
/** Browsable = the registry says installable (in the app), or it is already
 *  yours. Everything else is a real record you cannot install yet, kept
 *  last and labelled, never dressed up and never dropped. */
export const isBrowsable = (p: Product, mine: Map<string, Installed>) =>
  p.installable || mine.has(p.moduleId);

/** Discover sections. Under the threshold one honest list; at or over it,
 *  kind shelves in rail order, non-empty only. "Not available yet" always
 *  last. Games never appear here — Gubic is their place. */
export function discoverSections(
  products: Product[], mine: Map<string, Installed>, sort: HubSort, kind = "all",
): HubSection[] {
  const pool = products.filter((p) => p.productKind !== "game"
    && (kind === "all" || p.productKind === kind));
  const open = sortProducts(pool.filter((p) => isBrowsable(p, mine)), sort, mine);
  const shut = sortProducts(pool.filter((p) => !isBrowsable(p, mine)), sort, mine);
  const sections: HubSection[] = [];
  if (kind !== "all") {
    if (open.length) sections.push({ id: kind, title: kindPlural(kind), items: open });
  } else if (open.length < SHELF_THRESHOLD) {
    if (open.length) sections.push({ id: "hub", title: "In the Hub", items: open });
  } else {
    for (const rail of hubRail(open)) {
      const items = open.filter((p) => p.productKind === rail.kind);
      if (items.length) sections.push({ id: rail.kind, title: rail.title, items });
    }
  }
  if (shut.length) sections.push({ id: "not-yet", title: "Not available yet",
    note: "Real records you cannot install yet — labelled, not dressed up.", items: shut });
  return sections;
}

/** Empty catalogue words. A next cursor means the loaded pages prove
 *  nothing about the rest, so a truncated empty kind (or empty Hub) is
 *  qualified in the headline itself — a note below does not undo an
 *  absolute claim above it. */
export function catalogueEmpty(kindTitle: string | null, empty: string, truncated: boolean) {
  if (!truncated) return {
    title: kindTitle ? `No ${kindTitle.toLowerCase()} yet` : "The Hub is empty", message: empty };
  return kindTitle ? {
    title: `No ${kindTitle.toLowerCase()} in the pages loaded yet`,
    message: `The catalogue has more pages, so ${kindTitle.toLowerCase()} may be listed further on. Load more below, or search — search covers the whole listed catalogue.`,
  } : {
    title: "Nothing in the pages loaded yet",
    message: "The catalogue has more pages, so real products may be listed further on. Load more below, or search — search covers the whole listed catalogue.",
  };
}

/** The Gubic door in words: a failed games source is named at the door
 *  (never read as an empty catalogue), and a first page with a next
 *  cursor is never printed as the number listed. */
export function gubicDoorNote(games: number, nextCursor: string | null, error = ""): string {
  if (error) return `Gubic games did not load (${error}).`;
  if (!games) return nextCursor
    ? "No games in the page loaded here; Gubic has more pages."
    : "No games are published yet.";
  const n = `${games} ${games === 1 ? "game" : "games"}`;
  return nextCursor ? `${n} loaded here; Gubic has more pages.` : `${n} listed.`;
}

/** Gubic filter empty words, qualified while more game pages exist:
 *  search and categories here only ever cover the loaded page. */
export function gubicFilterEmpty(games: number, nextCursor: string | null) {
  return nextCursor ? {
    title: "Nothing matches in the games loaded here",
    message: `Search and categories here cover the first ${games} games the server sent; Gubic has more pages, so a match may be listed further on.`,
  } : {
    title: "Nothing matches this search or filter",
    message: "Only games really listed in Gubic are shown here.",
  };
}

/** The neutral initial tile native uses when the registry sends no icon.
 *  The web catalogue DTO carries no artwork field at all, so this is the
 *  honest art for every product here — never invented product art. */
export const productInitial = (name: string) =>
  ([...name.trim()][0] ?? "?").toLocaleUpperCase("en-GB");

/** Verified seal only for firstParty / verifiedPublisher, as native. */
export const isVerified = (trustLevel: string) =>
  trustLevel === "firstParty" || trustLevel === "verifiedPublisher";

// --- Gubic library (gubic/play-service.ts, fd79f336) --------------------------
// {items:[{gameId,addedAt,hidden,favourite,lastPlayedAt|null,playCount,
// totalPlaySeconds,achievementsUnlocked,game|null}]} — game is null when no
// longer published; the row is kept honestly, never dropped. PUT body is
// {favourite?,hidden?} booleans only and requires a published game, so the
// web only favourites/hides rows already in the library; DELETE keeps
// achievements. Play counts are app history, labelled as such.
export interface GubicLibraryRow {
  gameId: string; addedAt: string; hidden: boolean; favourite: boolean;
  lastPlayedAt: string | null; playCount: number; totalPlaySeconds: number;
  achievementsUnlocked: number; game: GubicGame | null; gameUnreadable: boolean;
}
/** The embedded summary, or null when it cannot be read as one. The
 *  library embeds the exact summary detail returns bare
 *  (web-gubic-contract-20261216, shared summary DTO, whose gameId and
 *  title are strings), so it is held to the same gate
 *  normalizeGubicGameDetail uses below — a non-blank string id and
 *  title, both kept verbatim — rather than the shared summary
 *  normaliser alone, which turns any object, even {}, into a truthy
 *  "Untitled game". Only an explicit null means no longer published;
 *  anything else unreadable is flagged as such below, never folded
 *  into that claim, and offers no detail, favourite or hide control,
 *  since none of those is proven for a game this page cannot read.
 *  Fields the library does not render stay defensively read, exactly
 *  as the detail normaliser reads them. */
const embeddedLibraryGame = (v: unknown): GubicGame | null => {
  const g = row(v);
  return str(g.gameId) && str(g.title) ? normalizeGubicGame(v) : null;
};
export const normalizeGubicLibrary = (v: unknown): GubicLibraryRow[] =>
  rows(row(v).items).map((r) => {
    const game = embeddedLibraryGame(r.game);
    return {
      gameId: str(r.gameId) ?? "", addedAt: str(r.addedAt) ?? "",
      hidden: bool(r.hidden), favourite: bool(r.favourite),
      lastPlayedAt: str(r.lastPlayedAt) ?? null, playCount: num(r.playCount),
      totalPlaySeconds: num(r.totalPlaySeconds),
      achievementsUnlocked: num(r.achievementsUnlocked),
      game, gameUnreadable: r.game !== null && game === null,
    };
  }).filter((x) => x.gameId);

/** The library row's detail door, or "" when there is none. The contract
 *  (web-gubic-contract-20261216, shared summary DTO) has district, detail
 *  and library all embedding the exact same summary, whose gameId is a
 *  string, and detail returns that bare summary — so the embedded
 *  summary id, like the catalogue row's, is the detail door. The row's
 *  own gameId is not proven identical for a legacy or alias row, so it
 *  stays the library identity (key, favourite, hide, remove) and is
 *  never opened as a listing. An embedded summary this page cannot
 *  read is null here, and a readable id is kept verbatim, exactly as
 *  the detail normaliser reads it, so a malformed embedded game offers
 *  no door instead of falling back to the unproven row id. */
export const libraryDetailGameId = (r: GubicLibraryRow): string =>
  r.game?.gameId ?? "";

/** The row in words: the game's own title, or which of the two ways
 *  there is no game to name. An unreadable embedded game is never
 *  printed as no longer listed — the server said no such thing. */
export const libraryRowTitle = (r: GubicLibraryRow): string =>
  r.game?.title ?? (r.gameUnreadable
    ? "A game this page could not read" : "A game no longer listed");

/** App history in words, only the facts the server sent. */
export function libraryStats(r: GubicLibraryRow): string {
  const parts: string[] = [];
  if (r.playCount > 0) parts.push(`Played ${r.playCount} ${r.playCount === 1 ? "time" : "times"} in the app`);
  if (r.achievementsUnlocked > 0)
    parts.push(`${r.achievementsUnlocked} ${r.achievementsUnlocked === 1 ? "achievement" : "achievements"}`);
  if (r.hidden) parts.push("Hidden");
  return parts.join(" · ") || "In your library";
}

// --- My achievements (gubic/play-service.ts, fd79f336) -----------------------
// GET /v1/gubic/me/achievements, bearer required, no query: account-level,
// at most the 200 most recent unlocks in server order, no cursor and no
// truncation flag. totalPoints covers every unlock, retired definitions
// included, so it is kept exactly as sent and never recomputed from the
// rows. Rows carry no game title, description or hidden flag: the surface
// joins titles only from games already loaded and otherwise shows the
// gameId, which proves nothing about whether the game is still listed.
// Points are achievement points only, never money or a spendable balance.
export interface GubicAchievement {
  gameId: string; key: string; title: string; points: number; unlockedAt: string;
}
export interface GubicAchievements { totalPoints: number; items: GubicAchievement[] }
export const normalizeGubicAchievements = (v: unknown): GubicAchievements => {
  const r = row(v);
  return {
    totalPoints: num(r.totalPoints),
    items: rows(r.items).map((a) => ({
      gameId: str(a.gameId) ?? "", key: str(a.key) ?? "", title: str(a.title) ?? "",
      points: num(a.points), unlockedAt: str(a.unlockedAt) ?? "",
    })).filter((a) => a.gameId && a.key && a.title && a.unlockedAt),
  };
};
/** A real unlock date in words, or nothing for a date that does not parse. */
export function achievementWhen(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? ""
    : new Intl.DateTimeFormat("en-GB",
        { day: "numeric", month: "short", year: "numeric" }).format(at);
}

// --- Game detail (modules/gubic-service.ts, fd79f336) ------------------------
// GET /v1/gubic/games/:gameId, no query: the bare published summary and
// nothing more — no ratings, reviews, player counts or release notes exist
// in this read, and not in the published/verified set is a 404, so there is
// no empty detail. Registry off is a 403 first. The listing carries no
// account or identity state. Dropped unread here: featured and its rank (no
// Featured shelf is derived on the web), bridge machinery, raw compatibility
// and age records (no keys are guaranteed, so no age rating or platform list
// is guessed), sizes (never a web download or install), presentation art (no
// proven media seam in this place) and the trust block beyond the publisher's
// own verified flag. Availability is the server's listing label only: an
// available game still does not install or run in this browser.
export interface GubicGameDetail {
  gameId: string; title: string; description: string;
  publisherName: string; publisherVerified: boolean;
  genre: string; categories: string[]; availability: string;
  version: string; publishedAt: string | null;
}
export const normalizeGubicGameDetail = (v: unknown): GubicGameDetail | null => {
  const r = row(v), publisher = row(r.publisher), release = row(r.release);
  const gameId = str(r.gameId) ?? "", title = str(r.title) ?? "";
  if (!gameId || !title) return null;
  return {
    gameId, title,
    description: typeof r.description === "string" ? r.description : "",
    publisherName: str(publisher.displayName) ?? "",
    publisherVerified: bool(publisher.verified),
    genre: str(r.genre) ?? "", categories: strings(r.categories),
    availability: str(r.availability) ?? "",
    version: str(release.version) ?? "",
    publishedAt: str(release.publishedAt) ?? null,
  };
};
/** The four listing labels the handler sends, in words; anything else is
 *  omitted rather than printed raw or guessed at. A switch, not an object
 *  lookup, so prototype keys ("toString", "__proto__", ...) in a malformed
 *  record are omitted too instead of escaping as truthy non-labels. */
export const gameAvailability = (availability: string): string => {
  switch (availability) {
    case "available": return "Listed as available";
    case "coming-soon": return "Coming soon";
    case "unavailable": return "Listed, but not available right now";
    case "region-restricted": return "Region restricted";
    default: return "";
  }
};
/** The Release row's whole text, or "" when there is nothing readable to
 *  show: the row is gated on this, so an unparseable published date with no
 *  version never renders an empty row. */
export const gameRelease = (d: Pick<GubicGameDetail, "version" | "publishedAt">): string => {
  const when = d.publishedAt ? achievementWhen(d.publishedAt) : "";
  return [d.version ? `Version ${d.version}` : "", when ? `Published ${when}` : ""]
    .filter(Boolean).join(" · ");
};

// --- One game's achievements (gubic/play-service.ts, fd79f336) --------------
// GET /v1/gubic/games/:gameId/achievements, no query, no pagination. The
// route is auth-optional, so the signed-in session is sent or earned state
// is lost; earned state is account-level, with no acting-identity input.
// Only a currently published/verified game answers (404 otherwise, and the
// play routes can be absent altogether), so a failure is its own state,
// never an empty list or proof the game is gone. Non-retired definitions
// only, in server order; totalPoints is over those definitions and
// earnedPoints over unlocks among them, both kept exactly as sent and
// never recomputed. A hidden unearned row arrives already concealed by
// the server (synthetic key, "Hidden achievement", no description, real
// points) and is rendered verbatim; its key is never shown or treated as
// a real key. Points are achievement points only, never money.
export interface GubicGameAchievement {
  key: string; title: string; description: string; points: number;
  hidden: boolean; unlockedAt: string | null;
}
export interface GubicGameAchievements {
  gameId: string; totalPoints: number; earnedPoints: number;
  items: GubicGameAchievement[];
}
const pointsOf = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
/** Strict, explicit fields only: a malformed record is unreadable as a
 *  whole rather than silently dropping rows the totals still count, and
 *  no object lookup is keyed by server text, so prototype keys such as
 *  "toString" or "__proto__" stay ordinary strings or are dropped. */
export const normalizeGubicGameAchievements = (v: unknown): GubicGameAchievements | null => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const r = row(v), gameId = str(r.gameId) ?? "";
  const totalPoints = pointsOf(r.totalPoints), earnedPoints = pointsOf(r.earnedPoints);
  if (!gameId || totalPoints === null || earnedPoints === null || !Array.isArray(r.items))
    return null;
  const items: GubicGameAchievement[] = [];
  for (const raw of r.items) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const a = row(raw), key = str(a.key) ?? "", title = str(a.title) ?? "";
    const points = pointsOf(a.points);
    if (!key || !title || typeof a.description !== "string" || points === null
      || typeof a.hidden !== "boolean"
      || !(a.unlockedAt === null || (typeof a.unlockedAt === "string" && a.unlockedAt)))
      return null;
    items.push({ key, title, description: a.description, points,
      hidden: a.hidden, unlockedAt: a.unlockedAt });
  }
  return { gameId, totalPoints, earnedPoints, items };
};
/** Points and earned state in words; an unparseable unlock date drops
 *  only the date, never the fact it was unlocked. */
export const gameAchievementLine = (a: GubicGameAchievement): string => {
  const when = a.unlockedAt ? achievementWhen(a.unlockedAt) : "";
  return `${a.points} achievement ${a.points === 1 ? "point" : "points"} · `
    + (a.unlockedAt ? (when ? `Unlocked ${when}` : "Unlocked") : "Not unlocked yet");
};

export function createGubicApi(session: SessionLike) {
  const send = (p: string, method: string, body?: unknown) =>
    session.authedFetch(p, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return {
    library: async () => normalizeGubicLibrary(await session.authedJson<unknown>("/v1/gubic/library")),
    achievements: async () => normalizeGubicAchievements(
      await session.authedJson<unknown>("/v1/gubic/me/achievements")),
    // Read fresh on open, never polled; a record this page cannot read is
    // an error, never an empty game. The response gameId must be exactly
    // the id opened, raw against raw: the path alone is encoded, and the
    // contract str helper rejects blanks but returns the value untrimmed,
    // so a case or whitespace difference is a mismatch, never silently
    // made equal. Both doors open a summary DTO id the server itself
    // listed — the catalogue row's, and the library row's embedded
    // summary id rather than its unproven row id (libraryDetailGameId) —
    // and detail returns that same bare summary. A record
    // for another game is unreadable here, so it lands in the isolated
    // detail error with retry rather than rendering as the opened game or
    // as an empty one, and the listing behind it stays intact. The
    // sequencer in the place still guards races between requests.
    game: async (gameId: string): Promise<GubicGameDetail> => {
      const detail = normalizeGubicGameDetail(
        await session.authedJson<unknown>(`/v1/gubic/games/${enc(gameId)}`));
      if (!detail || detail.gameId !== gameId)
        throw new Error("modula sent a game record this page could not read.");
      return detail;
    },
    // Load on open beside a loaded listing, never polled; a record this
    // page cannot read is an error, never no achievements. The response
    // gameId must be exactly the gameId requested: a record for another
    // game is unreadable here, so it lands in the isolated achievements
    // error rather than rendering, empty or otherwise, under this game.
    // The sequencer in the place still guards races between requests.
    gameAchievements: async (gameId: string): Promise<GubicGameAchievements> => {
      const list = normalizeGubicGameAchievements(
        await session.authedJson<unknown>(`/v1/gubic/games/${enc(gameId)}/achievements`));
      if (!list || list.gameId !== gameId)
        throw new Error("modula sent an achievements record this page could not read.");
      return list;
    },
    setLibrary: (gameId: string, patch: { favourite?: boolean; hidden?: boolean }) =>
      send(`/v1/gubic/library/${enc(gameId)}`, "PUT", patch),
    removeFromLibrary: (gameId: string) => send(`/v1/gubic/library/${enc(gameId)}`, "DELETE"),
  };
}
export type GubicApi = ReturnType<typeof createGubicApi>;

// --- Product relationships (modules/extension-fabric-service.ts, fd79f336) ---
// GET /v1/registry/products/:productId/relationships — registry gate only,
// no query, no pagination, and the id is NOT canonicalised server-side, so
// callers send the canonical moduleId the catalogue returned. An unknown
// product is 200 with two empty arrays, never 404: empty only means no
// published extension-target rows matched, so the section is omitted.
// Duplicates are real (one row per published release/target row), so rows
// group by product and keep every distinct version/range pair rather than
// silently picking one requirement. A target with no currently published
// release degrades to a guessed kind, empty version, its id as the name and
// no description — marked unlisted here, never linked as a live product.
// requiredCapabilities is machinery and is dropped; no art, publisher,
// trust, installability or installed state exists in this read.
export interface RelatedProduct {
  productId: string; productKind: string; name: string; description: string;
  unlisted: boolean; releases: Array<{ version: string; versionRange: string }>;
}
export interface ProductRelationships { targets: RelatedProduct[]; extensions: RelatedProduct[] }

function related(v: unknown): RelatedProduct[] {
  const groups = new Map<string, RelatedProduct>();
  for (const r of rows(v)) {
    const productId = str(r.productId) ?? "";
    if (!productId) continue;
    const version = typeof r.version === "string" ? r.version : "";
    let g = groups.get(productId);
    if (!g) {
      g = { productId, productKind: str(r.productKind) ?? "",
        name: str(r.name) ?? productId,
        description: typeof r.description === "string" ? r.description : "",
        unlisted: !version, releases: [] };
      groups.set(productId, g);
    }
    if (version) {
      g.unlisted = false;
      const versionRange = typeof r.versionRange === "string" ? r.versionRange : "";
      if (!g.releases.some((x) => x.version === version && x.versionRange === versionRange))
        g.releases.push({ version, versionRange });
    }
  }
  // Deterministic: targets have no server order at all.
  for (const g of groups.values())
    g.releases.sort((a, b) => a.version.localeCompare(b.version, "en-GB")
      || a.versionRange.localeCompare(b.versionRange, "en-GB"));
  return [...groups.values()].sort((a, b) => a.productId.localeCompare(b.productId, "en-GB"));
}
export const normalizeRelationships = (v: unknown): ProductRelationships => {
  const r = row(v);
  return { targets: related(r.targets), extensions: related(r.extensions) };
};

/** Read-only, load on open, never polled. A 403 here (registry off) is its
 *  own state and must never blank a detail that already loaded. */
export function createHubDetailApi(session: SessionLike) {
  return {
    relationships: async (moduleId: string) => normalizeRelationships(
      await session.authedJson<unknown>(
        `/v1/registry/products/${enc(moduleId)}/relationships`)),
  };
}
