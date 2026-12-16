// Saved collections. Fixtures follow the contract read from
// Greenfield fd79f336: SavedCollectionDto and SavedCollectionItemDto in
// {items, nextCursor, hasMore}, acting-identity scoped, saved posts only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  collectionName, createCollectionErrorMessage, createCollectionNameRefused,
  createCollectionsApi,
  normalizeSavedCollectionItems, normalizeSavedCollections,
} from "../apps/web/src/lib/app/domains/identity/collections";

const collection = {
  id: "11111111-1111-4111-8111-111111111111", name: "Quiet games",
  itemCount: 2, version: 3,
  createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-02T00:00:00.000Z",
};
const post = {
  id: "22222222-2222-4222-8222-222222222222",
  author: { id: "a1", handle: "ana", displayName: "Ana Field" },
  createdAt: "2026-12-01T00:00:00.000Z", feed: "following", kind: "text",
  text: "A quiet shelf.", liked: false, saved: true, reposted: false,
  likeCount: 3, replyCount: 1, repostCount: 0, quoteCount: 0,
};
const item = {
  id: "33333333-3333-4333-8333-333333333333", collectionId: collection.id,
  postId: post.id, position: 1, available: true, post, version: 1,
  addedAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
};

test("collections keep the server count, version and opaque cursor", () => {
  const page = normalizeSavedCollections({
    items: [collection], nextCursor: "2026-12-02T00:00:00.000Z|abc", hasMore: true,
  });
  assert.equal(page.items[0].itemCount, 2);
  assert.equal(page.items[0].version, 3);
  assert.equal(page.nextCursor, "2026-12-02T00:00:00.000Z|abc");
  assert.equal(normalizeSavedCollections({ items: [], nextCursor: "stale", hasMore: false }).nextCursor, null);
  // A failed or malformed read is never an empty list.
  assert.throws(() => normalizeSavedCollections({ collections: [collection] }), /could not read/);
  assert.throws(() => normalizeSavedCollections({ items: [], nextCursor: null, hasMore: true }), /could not read/);
  assert.throws(() => normalizeSavedCollections({
    items: [{ ...collection, itemCount: -1 }], nextCursor: null, hasMore: false,
  }), /could not read/);
});

test("collection items reuse the post normaliser and keep unavailable rows", () => {
  const page = normalizeSavedCollectionItems({
    items: [item, { ...item, id: "44444444-4444-4444-8444-444444444444",
      postId: "55555555-5555-4555-8555-555555555555", position: 2,
      available: false, post: null }],
    nextCursor: null, hasMore: false,
  });
  assert.equal(page.items[0].post?.text, "A quiet shelf.");
  assert.equal(page.items[0].post?.saved, true);
  assert.deepEqual(
    { available: page.items[1].available, post: page.items[1].post },
    { available: false, post: null },
  );
  assert.throws(() => normalizeSavedCollectionItems({
    items: [{ ...item, post: { ...post, id: "other" } }], nextCursor: null, hasMore: false,
  }), /could not read/);
  assert.throws(() => normalizeSavedCollectionItems({
    items: [{ ...item, available: "yes" }], nextCursor: null, hasMore: false,
  }), /could not read/);
});

test("reads go to the proven routes only, cursors encoded, no writes", async () => {
  const calls: string[] = [];
  const api = createCollectionsApi({
    authedJson: async (path: string) => {
      calls.push(path);
      return (path.includes("/items")
        ? { items: [item], nextCursor: null, hasMore: false }
        : { items: [collection], nextCursor: null, hasMore: false }) as never;
    },
    authedFetch: async () => { throw new Error("a read must not write"); },
  });
  await api.list();
  await api.list("2026-12-02T00:00:00.000Z|a/b");
  await api.items(collection.id, "1|abc");
  assert.deepEqual(calls, [
    "/v1/me/collections?limit=20",
    "/v1/me/collections?limit=20&cursor=2026-12-02T00%3A00%3A00.000Z%7Ca%2Fb",
    `/v1/me/collections/${collection.id}/items?limit=20&cursor=1%7Cabc`,
  ]);
});

test("collections live once, owner-only, inside Saved, with honest states", () => {
  const page = readFileSync("apps/web/src/lib/app/domains/identity/IdentityPage.svelte", "utf8");
  const surface = readFileSync("apps/web/src/lib/app/domains/identity/SavedCollections.svelte", "utf8");
  const api = readFileSync("apps/web/src/lib/app/domains/identity/collections.ts", "utf8");
  assert.match(page, /\{#if own && tab === "saved"\}[\s\S]*SavedCollections/);
  assert.equal((page.match(/SavedCollections\.svelte/g) || []).length, 1);
  assert.match(page, /All saved posts/);
  for (const words of [
    "Your collections did not load", "No collections yet",
    "A saved post is no longer available", "including any no longer available",
    "Loading your collections", "This collection did not load",
  ]) assert.ok(surface.includes(words), words);
  // Making a collection is the one write; no rename, delete, item write,
  // links tab, reorder or second save store in this slice.
  assert.doesNotMatch(api, /PATCH|DELETE|saved-items|expectedVersion/);
  assert.equal((api.match(/authedFetch/g) || []).length, 1);
  assert.doesNotMatch(surface, /Rename|Delete collection|links/i);
  assert.doesNotMatch(surface + api, /\bModula\b|\bProfile\b/);
});

test("a staled load-more cannot leave Load more stuck busy", () => {
  // The race: open a collection with a cursor, tap Load more on a slow
  // connection, go back before it lands (back stales the token, so the
  // load-more finally rightly does not clear the busy flag), then open a
  // collection again. The fresh load must clear the flag itself, before
  // its first await, or the button renders disabled for the rest of the
  // component life. The list path carries the same reset for symmetry.
  const surface = readFileSync("apps/web/src/lib/app/domains/identity/SavedCollections.svelte", "utf8");
  const body = (name: string, next: string) => {
    const start = surface.indexOf(`async function ${name}`);
    const end = surface.indexOf(next, start);
    assert.ok(start >= 0 && end > start, name);
    return surface.slice(start, end);
  };
  const loadItems = body("loadItems", "async function moreItems");
  const loadList = body("loadList", "async function moreList");
  const moreItems = body("moreItems", "async function open");
  const moreList = body("moreList", "async function loadItems");
  const back = body("back", "function removed");
  // Back stales the in-flight load-more, and its finally only clears the
  // flag while current -- exactly why the fresh load owes the reset.
  assert.match(back, /itemRequests\.begin\(\)/);
  assert.match(moreItems, /itemMoreBusy = true/);
  assert.match(moreItems, /finally \{\s*if \(isCurrent\(\)\) itemMoreBusy = false;/);
  assert.match(moreList, /finally \{\s*if \(isCurrent\(\)\) listMoreBusy = false;/);
  for (const [load, flag] of [[loadItems, "itemMoreBusy"], [loadList, "listMoreBusy"]] as const) {
    const reset = load.indexOf(`${flag} = false`);
    assert.ok(reset >= 0, `${flag} reset on fresh load`);
    assert.ok(reset < load.indexOf("await api."), `${flag} reset before the first await`);
    assert.ok(load.indexOf(".begin()") < reset, `${flag} reset after staling the old load`);
  }
});

test("making a collection sends only the proven strict body", async () => {
  const calls: unknown[] = [];
  const api = createCollectionsApi({
    authedJson: async () => { throw new Error("the write must not read"); },
    authedFetch: async (path: string, init?: { method?: string; body?: string }) => {
      calls.push([path, init?.method, JSON.parse(init?.body ?? "{}")]);
      // 201 fresh and 200 replay both answer data {collection} through the
      // seam, so either is the same success here.
      return { collection: { ...collection, name: "Winter shelves", itemCount: 0, version: 1 } };
    },
  });
  const made = await api.create("  Winter   shelves ", "key-1");
  assert.equal(made.name, "Winter shelves");
  assert.deepEqual(calls, [
    ["/v1/me/collections", "POST", { name: "Winter shelves", idempotencyKey: "key-1" }],
  ]);
  // The web never sends a body the strict schema would refuse.
  assert.equal(collectionName("  a   b "), "a b");
  assert.throws(() => collectionName("   "), /between 1 and 120/);
  assert.throws(() => collectionName("x".repeat(121)), /between 1 and 120/);
  await assert.rejects(() => api.create("   ", "k"), /between 1 and 120/);
  await assert.rejects(() => api.create("Fine", "  "), /safely/);
  await assert.rejects(() => api.create("Fine", "k".repeat(201)), /safely/);
  assert.equal(calls.length, 1);
});

test("a malformed make is an error, and proven errors keep honest words", async () => {
  const broken = createCollectionsApi({
    authedJson: async () => ({} as never),
    authedFetch: async () => ({ collection: { ...collection, version: 0 } }),
  });
  await assert.rejects(() => broken.create("Fine", "k"), /could not read/);
  const bare = createCollectionsApi({
    authedJson: async () => ({} as never),
    authedFetch: async () => ({ ok: true }),
  });
  await assert.rejects(() => bare.create("Fine", "k"), /could not read/);
  // Proven domain answers only: the duplicate-name 409 keeps the server's
  // words instead of the shared changed-elsewhere line.
  const conflict = Object.assign(
    new Error("A collection with that name already exists"), { code: "CONFLICT" });
  assert.equal(createCollectionErrorMessage(conflict),
    "A collection with that name already exists");
  assert.match(createCollectionErrorMessage(new Error("lost")), /lost/);
});

test("the make form guards double submits and re-fetches page 1", () => {
  const surface = readFileSync("apps/web/src/lib/app/domains/identity/SavedCollections.svelte", "utf8");
  const start = surface.indexOf("async function create(");
  const body = surface.slice(start, surface.indexOf("onMount(", start));
  assert.ok(start >= 0);
  assert.match(body, /if \(createBusy\) return;/);
  assert.ok(body.indexOf("createBusy = true") < body.indexOf("await api.create"));
  // One key per name, so a lost answer replays and a new name cannot 409
  // on the old key.
  assert.match(body, /createKeyName !== name/);
  // The shared fallback, never a direct crypto.randomUUID() that could
  // throw outside the try in a context without it.
  assert.match(body, /newIdempotencyKey\(\)/);
  assert.doesNotMatch(surface, /crypto\.randomUUID/);
  // Refresh is page 1 through loadList, after the write, with no cursor
  // stitching and no automatic retry on failure.
  assert.ok(body.indexOf("await api.create") < body.indexOf("await loadList()"));
  assert.doesNotMatch(body, /listCursor|setTimeout|moreList/);
  assert.match(body, /writeRequests\.begin\(\)/);
  assert.match(surface, /writeRequests\.begin\(\); \};/);
  for (const words of ["New collection", "Collection name", "Make collection", "Making…"])
    assert.ok(surface.includes(words), words);
  // No raw maxlength anywhere on the form: the 120 limit is on the
  // normalised name, so a raw cap would silently shorten a valid name
  // typed with leading or repeated spaces (review 6363989913).
  assert.doesNotMatch(surface, /maxlength\s*=/i);
  // aria-controls only while the form exists (review 6364065679): a
  // closed toggle must not name an absent element.
  assert.match(surface, /aria-controls=\{createOpen \? "collection-create-form" : undefined\}/);
  assert.match(surface, /id="collection-create-form"/);
  assert.match(surface, /aria-invalid=\{createErrorInvalid \? "true" : undefined\}/);
  assert.match(surface, /id="collection-name-error" class="inline-error" role="alert"/);
  // Focus lands in the opened form, back in the input on a refusal, and
  // on the list heading when success replaces the form.
  assert.match(surface, /async function toggleCreate\(\)[\s\S]*?nameInput\?\.focus\(\);/);
  assert.ok((body.match(/nameInput\?\.focus\(\)/g) || []).length >= 1);
  assert.match(body, /if \(isCurrent\(\) && !selected\) heading\?\.focus/);
  assert.match(surface, /disabled=\{createBusy\}/);
});

test("a raw input cap can never shorten a valid collection name", async () => {
  // Review 6363989913: maxlength="120" capped the raw text before
  // normalisation, so two leading spaces plus a 120-character name
  // submitted 118 characters, a different name, saying nothing. The
  // limit is on the normalised name only, and these are all valid.
  const full = "x".repeat(120);
  assert.equal(collectionName("  " + full), full);
  assert.equal(collectionName(full + "  "), full);
  // Repeated internal spaces near the limit collapse to one.
  const joined = "a".repeat(59) + " " + "b".repeat(60);
  assert.equal(joined.length, 120);
  assert.equal(collectionName("a".repeat(59) + "   " + "b".repeat(60)), joined);
  assert.equal(collectionName("x".repeat(60) + " ".repeat(50) + "y".repeat(59)),
    "x".repeat(60) + " " + "y".repeat(59));
  assert.equal(collectionName("\t\n  a \t b \n "), "a b");
  // Over-long after normalisation is refused out loud, never shortened,
  // however much spare whitespace the raw text carried.
  assert.throws(() => collectionName("  " + "x".repeat(121)), /between 1 and 120/);
  assert.throws(() => collectionName("a".repeat(60) + "   " + "b".repeat(60)),
    /between 1 and 120/);
  // Client counting only: String.length is UTF-16 code units, so an
  // emoji counts 2 here. The contract note does not state the server
  // counting, and this test claims nothing about it.
  assert.equal("\u{1F600}".length, 2);
  assert.equal(collectionName("\u{1F600}".repeat(60)).length, 120);
  assert.throws(() => collectionName("\u{1F600}".repeat(60) + "x"), /between 1 and 120/);
  assert.throws(() => collectionName("\u{1F600}".repeat(61)), /between 1 and 120/);
  // Behaviour, not just the helper: the exact normalised name is what
  // the one POST carries, and a refused name sends nothing at all.
  const calls: unknown[] = [];
  const api = createCollectionsApi({
    authedJson: async () => { throw new Error("the write must not read"); },
    authedFetch: async (path: string, init?: { method?: string; body?: string }) => {
      calls.push([path, init?.method, JSON.parse(init?.body ?? "{}")]);
      return { collection: { ...collection, name: full, itemCount: 0, version: 1 } };
    },
  });
  await api.create("  " + full, "key-120");
  assert.deepEqual(calls, [
    ["/v1/me/collections", "POST", { name: full, idempotencyKey: "key-120" }],
  ]);
  await assert.rejects(() => api.create("  " + "x".repeat(121), "k"), /between 1 and 120/);
  assert.equal(calls.length, 1);
});

test("the make form tells a refused name from a failed request", () => {
  // Review 6364065679 caveats, proven codes only: VALIDATION_FAILED is
  // the contract's 400 for a refused name; a duplicate 409, a disabled
  // gate, a 429 and a lost connection mark nothing invalid.
  const coded = (code: string) => Object.assign(new Error(code), { code });
  assert.equal(createCollectionNameRefused(coded("VALIDATION_FAILED")), true);
  for (const code of ["CONFLICT", "CAPABILITY_DISABLED", "RATE_LIMITED",
    "NETWORK_ERROR", "SERVER_ERROR", "FORBIDDEN"])
    assert.equal(createCollectionNameRefused(coded(code)), false, code);
  assert.equal(createCollectionNameRefused(new Error("lost")), false);
  assert.equal(createCollectionNameRefused(null), false);

  const surface = readFileSync("apps/web/src/lib/app/domains/identity/SavedCollections.svelte", "utf8");
  const start = surface.indexOf("async function create(");
  const body = surface.slice(start, surface.indexOf("onMount(", start));
  assert.ok(start >= 0);
  // The local refusal is invalid; the request branch asks the helper.
  assert.ok(body.indexOf("createErrorInvalid = true") < body.indexOf("await api.create"));
  assert.match(body, /createErrorInvalid = createCollectionNameRefused\(e\);/);
  // A server error refocuses the input only after the busy flag is
  // cleared (a disabled input cannot take focus), and only while this
  // write is still current with the form open over the list.
  const unbusy = body.indexOf("if (isCurrent()) createBusy = false;");
  const refocus = body.indexOf("if (failed && isCurrent() && createOpen && !selected)");
  assert.ok(unbusy >= 0 && refocus > unbusy);
  assert.match(body.slice(refocus),
    /await tick\(\);\s*if \(isCurrent\(\) && createOpen && !selected\) nameInput\?\.focus\(\);/);
  // Typing clears the stale error and its invalid mark together.
  assert.match(surface,
    /oninput=\{\(\) => \{ createError = ""; createErrorInvalid = false; \}\}/);
  // A confirmed make whose reload fails keeps its name for the error
  // state; only a successful reload clears it, and the list's own
  // retry stays the one door.
  assert.match(body, /const made = await api\.create\(name, createKey\);/);
  assert.ok(body.indexOf("await loadList()") <
    body.indexOf('if (isCurrent() && listState === "error") madeName = made.name;'));
  const listStart = surface.indexOf("async function loadList()");
  const loadList = surface.slice(listStart, surface.indexOf("async function moreList", listStart));
  assert.ok(loadList.indexOf('listState = "ready"') < loadList.indexOf('madeName = "";'));
  assert.equal((loadList.match(/madeName = "";/g) || []).length, 1);
  assert.match(surface, /\{#if madeName\}[\s\S]*?was made\. Your collections did not reload,/);
  assert.ok(surface.indexOf('listState === "error"') < surface.indexOf("{#if madeName}"));
  assert.equal((surface.match(/retry=\{loadList\}/g) || []).length, 1);
});
