// B3 search + commands. Shapes copied from the deployed fd79f336 handlers
// (modula-latest): domains/search/service.ts + visibility.ts (results),
// repository.ts (suggestions, listRecent, savedSearch), query-parser.ts
// filtersForPersistence, advanced-filters.ts, and
// domains/notifications/repository.ts list rows. No network: the session
// seam is a stub that records every path and body.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  activityDestination, activityResource, createSearchApi, highlightParts,
  normalizeFilters, normalizeSearchPage, rankCommands, rateLimitBackoffMs,
  resultDestination, scopeFor, searchPath, unopenableNote,
} from "../apps/web/src/lib/app/domains/search/search";
import { COMMANDS } from "../apps/web/src/lib/app/workspace";

function stubSession(answers: Record<string, unknown>) {
  const calls: { path: string; method?: string; body?: string }[] = [];
  const answer = (path: string) => {
    const key = Object.keys(answers).find((k) => path.startsWith(k));
    assert.ok(key, `unexpected request ${path}`);
    return answers[key];
  };
  return {
    calls,
    session: {
      async authedJson<T>(path: string): Promise<T> {
        calls.push({ path });
        return answer(path) as T;
      },
      async authedFetch(path: string, init?: { method?: string; body?: string }) {
        calls.push({ path, method: init?.method, body: init?.body });
        return answer(path);
      },
    },
  };
}

// service.ts search(): {results, totals, nextCursor, requestId, tookMs};
// visibility.ts toSearchResult + affiliations on profile hits.
const PAGE = {
  results: [
    {
      entityType: "profile", entityId: "prof-1", title: "Andrei Milea",
      excerpt: "Building modula", score: 9.5, matchedFields: ["title"],
      ownerId: "actor-1", createdAt: "2026-11-27T10:00:00.000Z",
      updatedAt: "2026-12-15T10:00:00.000Z",
      metadata: { handle: "andrei.modula", kind: "person", moduleCount: 3 },
      affiliations: [{ pageActorId: "p1", pageHandle: "modula", pageDisplayName: "modula", title: "Founder" }],
    },
    {
      entityType: "post", entityId: "post-1", excerpt: "A post about liquid headers",
      score: 4, matchedFields: ["body"], ownerId: "actor-1",
      createdAt: "2026-12-15T19:00:00.000Z", updatedAt: "2026-12-15T19:00:00.000Z",
      metadata: { handle: "andrei.modula", authorDisplayName: "Andrei Milea", kind: "text", mediaCount: 0 },
    },
    {
      entityType: "module", entityId: "vault-notes", title: "Vault Notes",
      score: 3, matchedFields: ["title"],
      createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z",
      metadata: { publisher: "modula", trustState: "first-party", version: "2.1.0" },
    },
    {
      entityType: "note", entityId: "note-1", title: "Private note",
      score: 1, matchedFields: ["title"],
      createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z",
      metadata: { moduleId: "vault-notes" },
    },
    { entityType: "post", matchedFields: [], metadata: {} },
  ],
  totals: { post: 40, profile: 1, module: 1, "module-release": 0, note: 1, "vault-folder": 0, "module-record": 0 },
  nextCursor: "eyJzb3J0IjoicmVjZW50Iiwib2Zmc2V0IjoyMH0",
  requestId: "req-1",
  tookMs: 12,
};

test("a deployed search page normalises, id-less rows dropped, cursor kept", () => {
  const page = normalizeSearchPage(PAGE);
  assert.equal(page.results.length, 4);
  assert.equal(page.nextCursor, PAGE.nextCursor);
  const [profile, post, module_] = page.results;
  assert.equal(profile.handle, "andrei.modula");
  assert.deepEqual(profile.affiliations, ["modula · Founder"]);
  assert.equal(post.authorDisplayName, "Andrei Milea");
  assert.equal(module_.publisher, "modula");
  assert.equal(normalizeSearchPage({ results: [] }).nextCursor, null);
});

test("results go only where the web really goes", () => {
  const [profile, post, module_, note] = normalizeSearchPage(PAGE).results;
  assert.deepEqual(resultDestination(post), { view: "post", params: { id: "post-1" } });
  assert.deepEqual(resultDestination(profile), { view: "identity", params: { handle: "andrei.modula" } });
  // No modules object param exists; notes have no web surface. Neither is
  // fake-opened, and a handle is never guessed from a title.
  assert.equal(resultDestination(module_), null);
  assert.equal(resultDestination(note), null);
  assert.match(unopenableNote(module_), /no direct link/);
  assert.equal(resultDestination({ ...profile, handle: undefined }), null);
});

test("the request is the deployed parser's, arrays comma-joined", () => {
  const path = searchPath(" liquid headers ", {
    entityTypes: ["post"], sort: "recent", hasMedia: true,
    authorHandles: ["andrei.modula", "muse"], minLikes: 5,
  }, "cursor-1234");
  const params = new URLSearchParams(path.split("?")[1]);
  assert.ok(path.startsWith("/v1/search?"));
  assert.equal(params.get("q"), "liquid headers");
  assert.equal(params.get("entityTypes"), "post");
  assert.equal(params.get("sort"), "recent");
  assert.equal(params.get("hasMedia"), "true");
  assert.equal(params.get("authorHandles"), "andrei.modula,muse");
  assert.equal(params.get("minLikes"), "5");
  assert.equal(params.get("limit"), "20");
  assert.equal(params.get("cursor"), "cursor-1234");
  assert.equal(new URLSearchParams(searchPath("x", { limit: 50 }).split("?")[1]).get("limit"), "50");
});

test("persisted filters round-trip exactly and unknown keys never forward", () => {
  // filtersForPersistence(): undefined keys vanish in JSON, arrays stay.
  const stored = JSON.parse(JSON.stringify({
    entityTypes: ["note", "vault-folder"], tags: ["modula"], accountId: "acct-1",
    sort: "oldest", limit: 30, excludeWords: ["spam"], postKinds: ["long"],
    exactPhrase: "liquid header", minReplies: 2, cursor: "nope", evil: "nope",
  }));
  const filters = normalizeFilters(stored);
  assert.deepEqual(filters, {
    entityTypes: ["note", "vault-folder"], tags: ["modula"], accountId: "acct-1",
    sort: "oldest", limit: 30, excludeWords: ["spam"], postKinds: ["long"],
    exactPhrase: "liquid header", minReplies: 2,
  });
  // No scope button says notes: carried whole, never widened to Everything.
  assert.equal(scopeFor(filters.entityTypes), null);
  assert.equal(scopeFor(["profile"]), "profiles");
  assert.equal(scopeFor(["module-release", "module"]), "modules");
  assert.equal(scopeFor(undefined), "all");
  assert.deepEqual(normalizeFilters({ entityTypes: ["topic"], sort: "hot", limit: -1 }), {});
});

test("suggestions, recent and saved read the deployed wrappers", async () => {
  const { calls, session } = stubSession({
    "/v1/search/suggestions": {
      suggestions: [
        { query: "@andrei.modula", label: "Andrei Milea", entityType: "profile", entityId: "prof-1", source: "profile-handle" },
        { query: "liquid", label: "liquid", source: "recent-search" },
        { query: "", label: "", source: "recent-search" },
      ],
      requestId: "req-2",
    },
    "/v1/search/recent": {
      items: [{
        recentSearchId: "recent-1", accountId: "acct-1", query: "liquid",
        filters: { entityTypes: ["post"], sort: "recent", limit: 20 },
        searchedAt: "2026-12-15T20:00:00.000Z",
      }],
    },
    "/v1/search/saved": {
      items: [{
        savedSearchId: "saved-search-1", accountId: "acct-1", name: "Headers",
        query: "liquid", filters: { entityTypes: ["post"], hasMedia: true },
        createdAt: "2026-12-15T20:00:00.000Z", updatedAt: "2026-12-15T20:00:00.000Z",
      }],
    },
  });
  const api = createSearchApi(session);
  assert.equal((await api.suggestions("an")).length, 2);
  assert.deepEqual((await api.recent())[0].filters, { entityTypes: ["post"], sort: "recent", limit: 20 });
  assert.equal((await api.saved())[0].name, "Headers");
  assert.match(calls[0].path, /^\/v1\/search\/suggestions\?q=an&limit=8$/);
});

test("writes: saved create re-sends the searched filters, deletes name their row", async () => {
  const { calls, session } = stubSession({
    "/v1/search/saved": {
      savedSearchId: "saved-search-2", accountId: "acct-1", name: "Headers",
      query: "liquid", filters: { entityTypes: ["post"], sort: "recent", limit: 20 },
      createdAt: "2026-12-15T21:00:00.000Z", updatedAt: "2026-12-15T21:00:00.000Z",
    },
    "/v1/search/recent": { deleted: 3 },
  });
  const api = createSearchApi(session);
  const created = await api.createSaved("Headers", "liquid", { entityTypes: ["post"], sort: "recent" });
  assert.equal(created.id, "saved-search-2");
  assert.deepEqual(JSON.parse(calls[0].body ?? "{}"), {
    name: "Headers", query: "liquid", entityTypes: ["post"], sort: "recent",
  });
  await api.deleteRecent("recent 1");
  await api.deleteRecent();
  await api.deleteSaved("saved-search-2");
  assert.deepEqual(calls.slice(1).map((c) => `${c.method} ${c.path}`), [
    "DELETE /v1/search/recent?recentSearchId=recent%201",
    "DELETE /v1/search/recent",
    "DELETE /v1/search/saved/saved-search-2",
  ]);
});

test("429 backoff honours Retry-After and caps it", () => {
  assert.equal(rateLimitBackoffMs({ status: 429, retryAfterSeconds: 30 }), 30_000);
  assert.equal(rateLimitBackoffMs({ code: "RATE_LIMITED" }), 15_000);
  assert.equal(rateLimitBackoffMs({ status: 429, retryAfterSeconds: 99_999 }), 300_000);
  assert.equal(rateLimitBackoffMs({ status: 500 }), null);
  assert.equal(rateLimitBackoffMs(new Error("boom")), null);
});

test("commands: short list empty, ranked and diacritic-folded typing", () => {
  const empty = rankCommands("", COMMANDS);
  assert.ok(empty.length > 0 && empty.length <= 6);
  assert.equal(empty[0].id, "post");
  assert.equal(rankCommands("chats", COMMANDS)[0].id, "chats");
  assert.ok(rankCommands("séttings", COMMANDS).some((c) => c.id === "settings"));
  assert.deepEqual(rankCommands("teleport nowhere", COMMANDS), []);
  // Every word must land.
  assert.deepEqual(rankCommands("chats teleport", COMMANDS), []);
});

test("highlighting splits text nodes and never interprets markup", () => {
  const parts = highlightParts("Líquid <b>headers</b> liquid", "liquid");
  assert.equal(parts.map((p) => p.text).join(""), "Líquid <b>headers</b> liquid");
  assert.deepEqual(parts.filter((p) => p.match).map((p) => p.text), ["Líquid", "liquid"]);
  assert.deepEqual(highlightParts("plain", ""), [{ text: "plain", match: false }]);
  assert.deepEqual(highlightParts("", "x"), []);
});

test("activity resources map only to routes the writers prove", () => {
  const row_ = (resourceType: string, resourceId: string) => ({
    id: "n1", type: "like", category: "social", body: "liked your post",
    actor: { id: "prof-2", actorId: "actor-2", handle: "muse", displayName: "Matei" },
    resourceType, resourceId, deepLink: "modula://post/post-1",
    readAt: null, createdAt: "2026-12-15T20:00:00.000Z",
  });
  assert.deepEqual(activityDestination(activityResource(row_("post", "post-1"))),
    { view: "post", params: { id: "post-1" } });
  assert.deepEqual(activityDestination(activityResource(row_("conversation", "conv-1"))),
    { view: "chats", params: { id: "conv-1" } });
  // Follow: resourceId is your own profile id, so the door is the actor.
  assert.deepEqual(activityDestination(activityResource(row_("profile", "prof-me"))),
    { view: "identity", params: { handle: "muse" } });
  // A comment mention's id is a comment, not its post; stories and admin
  // sends have no object route. The native deepLink is never read.
  for (const type of ["comment", "story", "admin_send", "moduleRecord"]) {
    assert.equal(activityDestination(activityResource(row_(type, "x-1"))), null, type);
  }
  assert.equal(activityDestination({ resourceType: "profile" }), null);
  assert.equal(activityDestination({}), null);
});

test("no HTML sink, token storage or forbidden header in the slice", () => {
  for (const file of [
    "../apps/web/src/lib/app/domains/search/search.ts",
    "../apps/web/src/lib/app/domains/search/SearchPanel.svelte",
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /\{@html|innerHTML|localStorage|sessionStorage|Idempotency-Key|X-Acting-Actor/);
  }
});
