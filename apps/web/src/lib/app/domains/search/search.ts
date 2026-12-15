// B3 search + commands, against the deployed fd79f336 handlers only.
//
// Handler citations (modula-latest @ fd79f336):
//   routes      services/greenfield-api/src/app/register-routes.ts
//               GET /v1/search, GET /v1/search/suggestions,
//               GET/DELETE /v1/search/recent, GET/POST /v1/search/saved,
//               DELETE /v1/search/saved/:savedSearchId
//   request     domains/search/query-parser.ts (q, entityTypes, tags,
//               ownerId, accountId, created/updated After/Before, sort
//               relevance|recent|oldest, limit, cursor) and
//               domains/search/advanced-filters.ts (exactPhrase,
//               excludeWords, authorHandles, mentionedHandles, hasMedia,
//               hasLink, minLikes/minReplies/minReposts, postKinds)
//   response    domains/search/service.ts {results, totals, nextCursor,
//               requestId, tookMs}; visibility.ts toSearchResult
//               {entityType, entityId, title?, excerpt?, score,
//               matchedFields, ownerId?, createdAt, updatedAt, metadata}
//               plus page?/affiliations? on profile hits. The metadata
//               allowlist is per type: profile carries handle, post carries
//               handle/authorDisplayName, module publisher/trustState/…
//   suggestions domains/search/repository.ts suggestions()
//               {query, label, entityType?, entityId?, source}
//   recent      repository.ts listRecent() {items:[{recentSearchId,
//               accountId, query, filters, searchedAt}]}
//   saved       repository.ts savedSearch() {savedSearchId, accountId,
//               name, query, filters, createdAt, updatedAt}; filters are
//               query-parser.ts filtersForPersistence() — the parsed
//               request minus query/cursor, round-tripped exactly below.
//   activity    domains/notifications/repository.ts list rows carry
//               resourceType?/resourceId?/actor{handle,…}? (api.ts
//               ActivityItem drops them today; see activityDestination).
//
// Request budget, stated: panel mount = recent + saved (2 reads);
// suggestions = at most one debounced read per pause in typing, never
// while rate-limited; a search = 1 read per page. No hydration at all —
// index cards open the real destination, they never fan out per row.
// Totals are parsed but never shown as a result count: the per-row policy
// backstop in service.ts can drop module/record rows the totals counted.
//
// Cuts, honestly: no hashtag-suggest route exists at fd79f336 (only
// /v1/hashtags/following, /:tag, /:tag/follow), so there is no topics
// scope here; the modules destination takes no object param, so a module
// result cannot deep-link its Hub detail; note/vault-folder/module-record
// have no web surface and are labelled, never fake-opened.
import { affiliationLabels, type SessionLike } from "../../api";
import type { RouteParams, ViewId } from "../../registry";
import type { Command } from "../../workspace";
import { enc, row, rows, str, strings } from "../contract";

export type SearchScope = "all" | "profiles" | "posts" | "modules";
export type SearchSort = "relevance" | "recent" | "oldest";

/** Exactly the persisted filter keys (filtersForPersistence), typed.
 *  Anything else in a stored blob is dropped, never forwarded. */
export interface SearchFilters {
  entityTypes?: string[];
  tags?: string[];
  ownerId?: string;
  accountId?: string;
  createdAfter?: string;
  createdBefore?: string;
  updatedAfter?: string;
  updatedBefore?: string;
  sort?: SearchSort;
  limit?: number;
  exactPhrase?: string;
  excludeWords?: string[];
  authorHandles?: string[];
  mentionedHandles?: string[];
  hasMedia?: boolean;
  hasLink?: boolean;
  minLikes?: number;
  minReplies?: number;
  minReposts?: number;
  postKinds?: string[];
}

const ENTITY_TYPES = ["post", "profile", "module", "module-release", "note", "vault-folder", "module-record"];
const POST_KINDS = ["text", "media", "link", "module", "long", "article"];
const SORTS: SearchSort[] = ["relevance", "recent", "oldest"];

export const SCOPE_ENTITY_TYPES: Record<SearchScope, string[] | undefined> = {
  // Omitted = the server's own all-types default (query-parser.ts).
  all: undefined,
  profiles: ["profile"],
  posts: ["post"],
  modules: ["module", "module-release"],
};

/** The scope a stored entityTypes list means, or null when no scope button
 *  says it exactly (a native notes search, say) — the filters are then
 *  carried as they are instead of being silently widened to Everything. */
export function scopeFor(entityTypes: string[] | undefined): SearchScope | null {
  if (!entityTypes?.length) return "all";
  const set = [...entityTypes].sort().join(",");
  if (set === [...ENTITY_TYPES].sort().join(",")) return "all";
  for (const scope of ["profiles", "posts", "modules"] as const) {
    if (set === [...(SCOPE_ENTITY_TYPES[scope] ?? [])].sort().join(",")) return scope;
  }
  return null;
}

const posInt = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : undefined;
const optBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const some = (v: string[]): string[] | undefined => (v.length ? v : undefined);

export function normalizeFilters(value: unknown): SearchFilters {
  const r = row(value);
  const filters: SearchFilters = {
    entityTypes: some(strings(r.entityTypes).filter((t) => ENTITY_TYPES.includes(t))),
    tags: some(strings(r.tags)),
    ownerId: str(r.ownerId),
    // Kept, not dropped: an account-scoped saved search must stay scoped.
    // The server refuses anyone else's account id (service.ts).
    accountId: str(r.accountId),
    createdAfter: str(r.createdAfter),
    createdBefore: str(r.createdBefore),
    updatedAfter: str(r.updatedAfter),
    updatedBefore: str(r.updatedBefore),
    sort: SORTS.includes(r.sort as SearchSort) ? (r.sort as SearchSort) : undefined,
    limit: posInt(r.limit),
    exactPhrase: str(r.exactPhrase),
    excludeWords: some(strings(r.excludeWords)),
    authorHandles: some(strings(r.authorHandles)),
    mentionedHandles: some(strings(r.mentionedHandles)),
    hasMedia: optBool(r.hasMedia),
    hasLink: optBool(r.hasLink),
    minLikes: posInt(r.minLikes),
    minReplies: posInt(r.minReplies),
    minReposts: posInt(r.minReposts),
    postKinds: some(strings(r.postKinds).filter((k) => POST_KINDS.includes(k))),
  };
  return Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
}

export const PAGE_LIMIT = 20;

export function searchPath(query: string, filters: SearchFilters = {}, cursor?: string | null): string {
  const p = new URLSearchParams({ q: query.trim() });
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined) continue;
    // Arrays travel comma-joined: valuesFromUnknown splits on commas.
    p.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  if (!p.has("limit")) p.set("limit", String(PAGE_LIMIT));
  if (cursor) p.set("cursor", cursor);
  return `/v1/search?${p.toString()}`;
}

export interface SearchResult {
  entityType: string;
  entityId: string;
  title?: string;
  excerpt?: string;
  matchedFields: string[];
  createdAt?: string;
  updatedAt?: string;
  /** Allowlisted index metadata only, as strings the card may show. */
  handle?: string;
  authorDisplayName?: string;
  publisher?: string;
  version?: string;
  kind?: string;
  affiliations: string[];
}

export interface SearchPage {
  results: SearchResult[];
  nextCursor: string | null;
}

export function normalizeResult(value: unknown): SearchResult {
  const r = row(value);
  const m = row(r.metadata);
  return {
    entityType: str(r.entityType) ?? "result",
    entityId: str(r.entityId) ?? "",
    title: str(r.title),
    excerpt: str(r.excerpt),
    matchedFields: strings(r.matchedFields),
    createdAt: str(r.createdAt),
    updatedAt: str(r.updatedAt),
    // A profile handle comes from metadata.handle and nowhere else —
    // never guessed from the title (map-3 headline finding 1).
    handle: str(m.handle),
    authorDisplayName: str(m.authorDisplayName),
    publisher: str(m.publisher),
    version: str(m.version),
    kind: str(m.kind),
    affiliations: affiliationLabels(r.affiliations),
  };
}

export function normalizeSearchPage(value: unknown): SearchPage {
  const r = row(value);
  return {
    results: rows(r.results).map(normalizeResult).filter((x) => x.entityId !== ""),
    nextCursor: str(r.nextCursor) ?? null,
  };
}

/** Where a result really goes on the web, or null. Post detail and
 *  identity are real registry destinations; everything else is not. */
export function resultDestination(
  result: SearchResult,
): { view: ViewId; params: RouteParams } | null {
  if (result.entityType === "post" && result.entityId) {
    return { view: "post", params: { id: result.entityId } };
  }
  if (result.entityType === "profile" && result.handle) {
    return { view: "identity", params: { handle: result.handle } };
  }
  return null;
}

/** Why an unopenable result is unopenable, in product words. */
export function unopenableNote(result: SearchResult): string {
  if (result.entityType === "module" || result.entityType === "module-release") {
    return "The Product Hub has no direct link to a module yet.";
  }
  if (result.entityType === "profile") return "This index entry carries no handle to open.";
  return "Not openable on the web yet.";
}

export interface Suggestion {
  query: string;
  label: string;
  entityType?: string;
  source: string;
}

export interface RecentSearch {
  id: string;
  query: string;
  filters: SearchFilters;
  searchedAt?: string;
}

export interface SavedSearch {
  id: string;
  name: string;
  query: string;
  filters: SearchFilters;
}

export const normalizeRecent = (value: unknown): RecentSearch[] =>
  rows(row(value).items)
    .map((r) => ({
      id: str(r.recentSearchId) ?? "",
      query: str(r.query) ?? "",
      filters: normalizeFilters(r.filters),
      searchedAt: str(r.searchedAt),
    }))
    .filter((x) => x.id && x.query);

export const normalizeSavedRow = (r: Record<string, unknown>): SavedSearch => ({
  id: str(r.savedSearchId) ?? "",
  name: str(r.name) ?? str(r.query) ?? "",
  query: str(r.query) ?? "",
  filters: normalizeFilters(r.filters),
});

export const normalizeSaved = (value: unknown): SavedSearch[] =>
  rows(row(value).items).map(normalizeSavedRow).filter((x) => x.id && x.query);

/** Milliseconds to stay quiet after a 429, from the error's own
 *  Retry-After when it carries one. Duck-typed so this domain never
 *  reaches into the api-client package for a class. */
export function rateLimitBackoffMs(error: unknown): number | null {
  const r = row(error);
  const limited = r.status === 429 || r.code === "RATE_LIMITED" || r.code === "TOO_MANY_REQUESTS";
  if (!limited) return null;
  const wait = typeof r.retryAfterSeconds === "number" && r.retryAfterSeconds > 0
    ? r.retryAfterSeconds * 1000
    : 15_000;
  return Math.min(wait, 5 * 60_000);
}

export function createSearchApi(session: SessionLike) {
  const get = (path: string) => session.authedJson<unknown>(path);
  const send = (path: string, method: string, body?: unknown) =>
    session.authedFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return {
    async search(query: string, filters: SearchFilters = {}, cursor?: string | null): Promise<SearchPage> {
      return normalizeSearchPage(await get(searchPath(query, filters, cursor)));
    },
    async suggestions(query: string): Promise<Suggestion[]> {
      const p = new URLSearchParams({ q: query.trim(), limit: "8" });
      return rows(row(await get(`/v1/search/suggestions?${p.toString()}`)).suggestions)
        .map((r) => ({
          query: str(r.query) ?? "",
          label: str(r.label) ?? str(r.query) ?? "",
          entityType: str(r.entityType),
          source: str(r.source) ?? "",
        }))
        .filter((x) => x.query && x.label);
    },
    async recent(): Promise<RecentSearch[]> {
      return normalizeRecent(await get("/v1/search/recent?limit=10"));
    },
    /** One entry by id, or every recent search when no id is given —
     *  deleteRecent() in repository.ts, the clear the privacy copy needs. */
    deleteRecent(id?: string): Promise<unknown> {
      return send(id ? `/v1/search/recent?recentSearchId=${enc(id)}` : "/v1/search/recent", "DELETE");
    },
    async saved(): Promise<SavedSearch[]> {
      return normalizeSaved(await get("/v1/search/saved"));
    },
    async createSaved(name: string, query: string, filters: SearchFilters): Promise<SavedSearch> {
      // createSaved re-parses the body as a search request, so the filters
      // travel as request fields, exactly as they were searched with.
      return normalizeSavedRow(row(await send("/v1/search/saved", "POST", { name, query, ...filters })));
    },
    deleteSaved(id: string): Promise<unknown> {
      return send(`/v1/search/saved/${enc(id)}`, "DELETE");
    },
  };
}

export type SearchApi = ReturnType<typeof createSearchApi>;

// --- Commands: ranked, diacritic-folded, never a wall ------------------------

export const fold = (value: string): string =>
  value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();

const SHORTLIST = ["post", "home", "discover", "modules", "chats", "settings"];

/** Empty query: a short named list, not every command. Typing: every word
 *  must land somewhere, label prefixes first, then label, then keywords. */
export function rankCommands(query: string, commands: Command[]): Command[] {
  const q = fold(query);
  if (!q) {
    return SHORTLIST.flatMap((id) => commands.filter((c) => c.id === id));
  }
  const words = q.split(/\s+/).filter(Boolean);
  const scored: { command: Command; score: number; index: number }[] = [];
  commands.forEach((command, index) => {
    const label = fold(command.label);
    const rest = fold(`${command.hint} ${command.keywords} ${command.id}`);
    let score = 0;
    for (const word of words) {
      if (label.startsWith(word)) score += 4;
      else if (label.split(/\s+/).some((w) => w.startsWith(word))) score += 3;
      else if (label.includes(word)) score += 2;
      else if (rest.includes(word)) score += 1;
      else return;
    }
    scored.push({ command, score, index });
  });
  return scored.sort((a, b) => b.score - a.score || a.index - b.index).map((x) => x.command);
}

// --- Match highlighting without an HTML sink ----------------------------------

export interface TextPart { text: string; match: boolean }

/** Split user text into plain/matched parts for <mark> text nodes. The
 *  text itself is never interpreted as markup anywhere. */
export function highlightParts(text: string, query: string): TextPart[] {
  const terms = [...new Set(fold(query).replace(/^@/, "").split(/\s+/).filter((t) => t.length >= 2))]
    .sort((a, b) => b.length - a.length);
  if (!text || !terms.length) return text ? [{ text, match: false }] : [];
  // Fold per character so indices still line up with the original text.
  const folded = [...text].map((c) => fold(c) || c.toLowerCase());
  const haystack = folded.join("");
  const marks = new Array<boolean>([...text].length).fill(false);
  // folded chars can change length (rare); only trust the map when it did not.
  if (haystack.length !== marks.length) return [{ text, match: false }];
  for (const term of terms) {
    let at = haystack.indexOf(term);
    while (at !== -1) {
      for (let i = at; i < at + term.length; i++) marks[i] = true;
      at = haystack.indexOf(term, at + term.length);
    }
  }
  const parts: TextPart[] = [];
  [...text].forEach((c, i) => {
    const last = parts[parts.length - 1];
    if (last && last.match === marks[i]) last.text += c;
    else parts.push({ text: c, match: marks[i] });
  });
  return parts;
}

// --- Activity deep links (pure; B1 wires the callback) ------------------------

export interface ActivityResource {
  resourceType?: string;
  resourceId?: string;
  actorHandle?: string;
}

/** The resource fields of one notifications row (repository.ts list):
 *  resourceType/resourceId/actor.handle. api.ts drops them today, so B1's
 *  api.ts hunk keeps exactly these three and calls the mapping below. */
export function activityResource(value: unknown): ActivityResource {
  const r = row(value);
  return {
    resourceType: str(r.resourceType),
    resourceId: str(r.resourceId),
    actorHandle: str(row(r.actor).handle),
  };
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
