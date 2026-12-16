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

// indexOf answers -1 for a missing line, which can make a bare ordering
// comparison pass on code that is not there (review 6364167446). Every
// ordering pin goes through this, so the line must exist before its
// place means anything.
const at = (source: string, needle: string, from = 0) => {
  const index = source.indexOf(needle, from);
  assert.ok(index >= 0, `missing: ${needle}`);
  return index;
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
    assert.ok(reset < at(load, "await api."), `${flag} reset before the first await`);
    assert.ok(at(load, ".begin()") < reset, `${flag} reset after staling the old load`);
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
  assert.ok(at(body, "createBusy = true") < at(body, "await api.create"));
  // One key per name, so a lost answer replays and a new name cannot 409
  // on the old key.
  assert.match(body, /createKeyName !== name/);
  // The shared fallback, never a direct crypto.randomUUID() that could
  // throw outside the try in a context without it.
  assert.match(body, /newIdempotencyKey\(\)/);
  assert.doesNotMatch(surface, /crypto\.randomUUID/);
  // Refresh is page 1 through loadList, after the write, with no cursor
  // stitching and no automatic retry on failure.
  assert.ok(at(body, "await api.create") < at(body, "await loadList()"));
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
  assert.match(body, /heading\?\.focus\(\{ preventScroll: true \}\);/);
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
    "NETWORK_ERROR", "SERVER_ERROR", "FORBIDDEN", "UNAUTHENTICATED",
    "REQUEST_FAILED", "SOME_FUTURE_CODE"])
    assert.equal(createCollectionNameRefused(coded(code)), false, code);
  assert.equal(createCollectionNameRefused(new Error("lost")), false);
  assert.equal(createCollectionNameRefused(null), false);

  const surface = readFileSync("apps/web/src/lib/app/domains/identity/SavedCollections.svelte", "utf8");
  const start = surface.indexOf("async function create(");
  const body = surface.slice(start, surface.indexOf("onMount(", start));
  assert.ok(start >= 0);
  // The local refusal is invalid; the request branch asks the helper.
  assert.ok(at(body, "createErrorInvalid = true") < at(body, "await api.create"));
  assert.match(body, /createErrorInvalid = createCollectionNameRefused\(e\);/);
  // A server error refocuses the input only after the busy flag is
  // cleared (a disabled input cannot take focus), and only while this
  // write is still current with the form open over the list.
  const unbusy = body.indexOf("if (isCurrent()) createBusy = false;");
  const refocus = body.indexOf("if (failed && isCurrent() && createOpen && !selected)");
  assert.ok(unbusy >= 0 && refocus > unbusy);
  assert.match(body.slice(refocus),
    /await tick\(\);\s*const focused = document\.activeElement;\s*if \(isCurrent\(\) && createOpen && !selected &&\s*\(focused === null \|\| focused === document\.body \|\| focused === nameInput\)\)\s*nameInput\?\.focus\(\);/);
  // Typing clears the stale error and its invalid mark together.
  assert.match(surface,
    /oninput=\{\(\) => \{ createError = ""; createErrorInvalid = false; \}\}/);
  // A confirmed make whose reload fails keeps its name for the error
  // state; only a successful reload clears it, and the list's own
  // retry stays the one door.
  assert.match(body, /const made = await api\.create\(name, createKey\);/);
  assert.ok(at(body, "await loadList()") <
    at(body, 'if (isCurrent() && listState === "error") madeName = made.name;'));
  const listStart = at(surface, "async function loadList(");
  const loadList = surface.slice(listStart, surface.indexOf("async function moreList", listStart));
  assert.ok(at(loadList, 'listState = "ready"') < at(loadList, 'madeName = "";'));
  assert.equal((loadList.match(/madeName = "";/g) || []).length, 1);
  assert.match(surface, /\{#if madeName\}[\s\S]*?was made\. Your collections did not reload,/);
  // The markup error branch itself, not the script's first
  // listState error string (review 6364167446).
  const markup = surface.slice(at(surface, "</script>"));
  assert.ok(at(markup, '{:else if listState === "error"}') < at(markup, "{#if madeName}"));
  assert.equal((surface.match(/retry=\{\(\) => void loadList\(true\)\}/g) || []).length, 1);
});

test("a collections retry returns lost focus, never steals moved focus", () => {
  // Reviews 6364167446 and 6364413486: Try again removed itself while
  // loading, so a list retry left focus on the body when it succeeded
  // and still did when it failed again. Review 6364471325 caveat: with
  // no activeElement check, a slow retry settling would also pull
  // focus back from somewhere the person deliberately moved it. Only
  // that retry asks loadList
  // to refocus; the first load and the reload after making a collection
  // do not (making already places focus itself). Source pins only, as
  // this repo allows for components: no behavioural focus race is
  // claimed here.
  const surface = readFileSync("apps/web/src/lib/app/domains/identity/SavedCollections.svelte", "utf8");
  const start = at(surface, "async function loadList(");
  const body = surface.slice(start, at(surface, "async function moreList", start));
  assert.match(body, /async function loadList\(refocusAfterRetry = false\) \{/);
  assert.match(body, /let settled: "ready" \| "error" \| null = null;/);
  assert.doesNotMatch(body, /refocusOnSuccess|loaded = true/);
  // Each settled state is set once, only for a still-current load that
  // reached that state, so a staled retry can never refocus and a
  // failed one settles as the error it is, not as a success.
  assert.ok(at(body, "if (!isCurrent()) return;") < at(body, 'listState = "ready"'));
  assert.ok(at(body, 'listState = "ready"') < at(body, 'settled = "ready";'));
  const failed = at(body, "} catch (e) {");
  assert.ok(at(body, "if (!isCurrent()) return;", failed) <
    at(body, 'listState = "error";', failed));
  assert.ok(at(body, 'listState = "error";', failed) < at(body, 'settled = "error";'));
  assert.equal((body.match(/settled = "ready";/g) || []).length, 1);
  assert.equal((body.match(/settled = "error";/g) || []).length, 1);
  // Focus sits after the try/catch (a tick failure cannot error a list
  // that loaded, or hide an error that did not) and is rechecked after
  // the tick: still current, no collection open over the list, and the
  // list still in the state this load settled in.
  assert.ok(at(body, 'settled = "error";') <
    at(body, "if (settled && refocusAfterRetry && !selected) {"));
  assert.match(body,
    /if \(settled && refocusAfterRetry && !selected\) \{[\s\S]*?await tick\(\);\s*const focused = document\.activeElement;\s*if \(isCurrent\(\) && !selected && listState === settled &&\s*\(focused === null \|\| focused === document\.body \|\| focused === heading\)\)\s*heading\?\.focus\(\{ preventScroll: true \}\);\s*\}/);
  // That exact condition is the whole allowance: no active element,
  // the body, or the Collections heading itself. The !selected
  // recheck short-circuits before heading is compared, so the shared
  // bind cannot mean an open collection's heading here. Any other
  // element -- a link, button, input, iframe or any other focusable
  // node -- fails all three and keeps focus. No broader lost-focus
  // guess (the root element, a contains/closest walk, a tag or
  // tabindex test) widens it, and this is loadList's only
  // activeElement read, so the first load is untouched by it. The
  // create paths carry their own two reads, pinned separately below.
  assert.equal((body.match(/document\.activeElement/g) || []).length, 1);
  assert.doesNotMatch(body, /documentElement|\.contains\(|\.closest\(|tagName|tabIndex/);
  // Read after the tick, restored synchronously: between the
  // activeElement read and the focus there is no await in which
  // focus could move.
  assert.ok(at(body, "await tick();") <
    at(body, "const focused = document.activeElement;"));
  const focusBlock = body.slice(at(body, "const focused = document.activeElement;"),
    at(body, "heading?.focus({ preventScroll: true });"));
  assert.doesNotMatch(focusBlock, /await/);
  // Unmount stales the list sequencer, so the recheck above is what
  // keeps a retry that lands after unmount from focusing anything.
  assert.match(surface,
    /return \(\) => \{ listRequests\.begin\(\); itemRequests\.begin\(\); writeRequests\.begin\(\); \};/);
  // The failed retry keeps its announcement: the list error is still
  // the shared error state, whose error kind is role="alert", and the
  // heading focus lands on sits before it in the markup.
  const section = readFileSync("apps/web/src/lib/app/SectionState.svelte", "utf8");
  assert.ok(section.includes('role={kind === "error" ? "alert" : "status"}'));
  const markup = surface.slice(at(surface, "</script>"));
  assert.ok(at(markup, ">Collections</h3>") <
    at(markup, '{:else if listState === "error"}'));
  assert.match(markup,
    /\{:else if listState === "error"\}[\s\S]*?kind="error" title="Your collections did not load"/);
  // One refocusing caller, the list's own retry; the first load and
  // the post-create reload are the only other calls, with no argument.
  // The heading it names is the existing Collections heading, already
  // focusable, so no new tab stop appears.
  assert.equal((surface.match(/loadList\(true\)/g) || []).length, 1);
  assert.match(surface, /retry=\{\(\) => void loadList\(true\)\}/);
  assert.equal((surface.match(/loadList\(\)/g) || []).length, 2);
  assert.match(surface, /void loadList\(\);/);
  assert.match(surface, /await loadList\(\);/);
  assert.match(surface,
    /<h3 class="section-title" tabindex="-1" bind:this=\{heading\}>Collections<\/h3>/);
});

test("a slow collection create returns lost focus, never steals moved focus", () => {
  // Review 6364537457 caveat: the create paths focused without an
  // activeElement check, so a slow create could pull focus back from
  // somewhere the person deliberately moved it -- to the heading on
  // success, into the name input on failure. Both now use the retry's
  // exact lost-focus allowance, each naming its own target. Source
  // pins only, as this repo allows for components: no behavioural
  // focus race is claimed here.
  const surface = readFileSync("apps/web/src/lib/app/domains/identity/SavedCollections.svelte", "utf8");
  const start = at(surface, "async function create(");
  const body = surface.slice(start, at(surface, "onMount(", start));
  // Success: after the page-1 reload and the made-name keep, the exact
  // three arms -- no active element, the body, or the heading itself --
  // behind the unchanged currency and !selected guards. !selected
  // short-circuits before heading is compared, so the shared bind
  // cannot mean an open collection's heading here, and preventScroll
  // stays. The loading state held no focusable node of its own, so a
  // focus the person moved can only be on some other element, which
  // fails all three arms and keeps it.
  assert.match(body,
    /const focused = document\.activeElement;\s*if \(isCurrent\(\) && !selected &&\s*\(focused === null \|\| focused === document\.body \|\| focused === heading\)\)\s*heading\?\.focus\(\{ preventScroll: true \}\);/);
  const successRead = at(body, "const focused = document.activeElement;");
  assert.ok(at(body, "await loadList();") < successRead);
  assert.ok(at(body, 'if (isCurrent() && listState === "error") madeName = made.name;') <
    successRead);
  // No await between that read and the focus, so focus cannot move
  // between the check and the restoration.
  assert.doesNotMatch(body.slice(successRead,
    at(body, "heading?.focus({ preventScroll: true });", successRead)), /await/);
  // Failure: still only after the busy flag cleared and a tick (a
  // disabled input cannot take focus), behind the unchanged currency,
  // createOpen and !selected guards, with the input itself as the
  // third arm and the input's own plain focus kept.
  const failed = at(body, "if (failed && isCurrent() && createOpen && !selected) {");
  assert.ok(at(body, "if (isCurrent()) createBusy = false;") < failed);
  assert.match(body.slice(failed),
    /await tick\(\);\s*const focused = document\.activeElement;\s*if \(isCurrent\(\) && createOpen && !selected &&\s*\(focused === null \|\| focused === document\.body \|\| focused === nameInput\)\)\s*nameInput\?\.focus\(\);/);
  const failureRead = at(body, "const focused = document.activeElement;", failed);
  assert.ok(at(body, "await tick();", failed) < failureRead);
  assert.doesNotMatch(body.slice(failureRead,
    at(body, "nameInput?.focus();", failureRead)), /await/);
  // Those two reads are create's whole allowance and, with the
  // retry's one, the surface's three: no broader lost-focus guess
  // (the root element, a contains/closest walk, a tag or tabindex
  // test) widens any of them. The immediate local refusal, before
  // anything is sent, still focuses the input it refused.
  assert.equal((body.match(/document\.activeElement/g) || []).length, 2);
  assert.equal((surface.match(/document\.activeElement/g) || []).length, 3);
  assert.doesNotMatch(body, /documentElement|\.contains\(|\.closest\(|tagName|tabIndex/);
  assert.ok(at(body, "createErrorInvalid = true;") < at(body, "nameInput?.focus();"));
  assert.ok(at(body, "nameInput?.focus();") < at(body, "await api.create"));
  // Neither announcement is traded for focus: the form error stays
  // role="alert" beside the input, and a failed reload after a
  // confirmed make stays the shared error state below the heading.
  assert.match(surface, /id="collection-name-error" class="inline-error" role="alert"/);
  const section = readFileSync("apps/web/src/lib/app/SectionState.svelte", "utf8");
  assert.ok(section.includes('role={kind === "error" ? "alert" : "status"}'));
  const markup = surface.slice(at(surface, "</script>"));
  assert.ok(at(markup, ">Collections</h3>") <
    at(markup, '{:else if listState === "error"}'));
});
