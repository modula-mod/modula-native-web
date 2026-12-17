// B2 shell chrome. Shapes copied from the deployed Greenfield fd79f336
// handlers, not invented: MyFeedDto (domains/feeds/service.ts, built-in ids
// in domains/feeds/built-ins.ts) as v3.ts `simple` normalises it; channel
// rows with followed/owned (domains/channels/service.ts, filter=followed);
// community membership "active"|"pending"|"banned"|"none"
// (domains/communities/service.ts); drafts cursor page (v3.ts). Component
// guards read the leaf files: no boot fetch, no floating pill, inert hidden
// tab bar, lowercase modula.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  channelThings, chromeDestinations, communityThings, documentTitle,
  draftThings, firstPageNote, initialChromeHide, nextChromeHide, pickerFeeds,
  pinnedFeedThings, viewTitle,
} from "../apps/web/src/lib/app/chrome";
import { normalizeChannel, normalizeCommunity, type Simple } from "../apps/web/src/lib/app/v3";
import { activityDestination, hashFor, parseHash } from "../apps/web/src/lib/app/registry";
import { normalizeNotification } from "../apps/web/src/lib/app/api";

const feed = (id: string, title: string, pinned: boolean): Simple => ({
  id, title, description: "", meta: "modula", count: null, pinned,
  followed: false, version: 0, createdAt: "",
  liked: false, likeCount: 0, followerCount: null, tags: [],
});
const feeds = [
  feed("for-you", "For You", true), feed("following", "Following", true),
  feed("video", "Video", true), feed("week-summary", "Week Summary", false),
  feed("f-1", "Trains", true), feed("", "Broken", true),
];

test("picker: pinned feeds beyond the three real Home modes, as doors", () => {
  assert.deepEqual(pickerFeeds(feeds).map((f) => [f.label, f.view, f.params.id]),
    [["Video", "feeds", "video"], ["Trains", "feeds", "f-1"]]);
  // The rail keeps every pinned feed; /v1/feeds is a whole list, not a page.
  assert.equal(pinnedFeedThings(feeds).items.length, 4);
  assert.equal(pinnedFeedThings(feeds).hasMore, false);
});

test("your things: followed/owned channels, active communities only", () => {
  const channels = channelThings({ hasMore: true, nextCursor: "c", items: [
    normalizeChannel({ id: "1", title: "News", followed: true }),
    normalizeChannel({ id: "2", title: "Mine", owned: true }),
    normalizeChannel({ id: "3", title: "Stranger" }),
  ] });
  assert.deepEqual(channels.items.map((c) => c.label), ["News", "Mine"]);
  assert.match(firstPageNote(channels.hasMore), /First page only/);
  assert.equal(firstPageNote(false), "");
  const communities = communityThings({ hasMore: false, nextCursor: null, items: [
    normalizeCommunity({ id: "1", name: "Joined", membership: "active" }),
    normalizeCommunity({ id: "2", name: "Waiting", membership: "pending" }),
    normalizeCommunity({ id: "3", name: "Out", membership: "banned" }),
    normalizeCommunity({ id: "4", name: "Open", membership: "none" }),
  ] });
  assert.deepEqual(communities.items.map((c) => [c.label, c.params.id]), [["Joined", "1"]]);
});

test("drafts: real text, tidied and bounded, never a fake title", () => {
  const page = draftThings({ hasMore: false, nextCursor: null, items: [
    { id: "d1", text: "  hello\n world ", audience: "public", state: "editing", version: 1, updatedAt: "" },
    { id: "d2", text: "", audience: "public", state: "editing", version: 1, updatedAt: "" },
    { id: "d3", text: "x".repeat(80), audience: "public", state: "editing", version: 1, updatedAt: "" },
  ] });
  assert.equal(page.items[0].label, "hello world");
  assert.equal(page.items[1].label, "Untitled draft");
  assert.equal(page.items[2].label.length, 42);
  // The door opens that draft, not the list (review 6361203404): compose
  // with draftId, round-tripping through the real hash registry, and the
  // drafts list itself carries no id segment to land on spuriously.
  assert.deepEqual(page.items.map((d) => [d.view, d.params]),
    [["compose", { draftId: "d1" }], ["compose", { draftId: "d2" }], ["compose", { draftId: "d3" }]]);
  assert.deepEqual(parseHash(hashFor(page.items[0].view, page.items[0].params)),
    { view: "compose", params: { draftId: "d1" } });
  assert.equal(parseHash("#drafts/d1"), null);
  const compose = readFileSync("apps/web/src/lib/app/domains/compose/Compose.svelte", "utf8");
  assert.match(compose, /params\.draftId/); // the mounted surface really loads it
  const surfaces = readFileSync("apps/web/src/lib/app/Surfaces.svelte", "utf8");
  assert.match(surfaces, /go\("compose",\{draftId:d\.id\}\)/); // the list has the same door
});

test("titles and doors derive from the registry; a cut slice loses its door", () => {
  assert.equal(documentTitle("home"), "Home · modula");
  assert.equal(viewTitle("moliboo", "Nebbi"), "Nebbi");
  assert.equal(viewTitle("moliboo", "  "), "Moliboo");
  assert.deepEqual(chromeDestinations(["home", "no-such-view", "chats"]).map((d) => d.id),
    ["home", "chats"]);
});

test("chrome hide: native 32/140/64/36, seeded, never under focus", () => {
  let state = initialChromeHide();
  state = nextChromeHide(state, 500); // first sample only seeds
  assert.equal(state.hidden, false);
  state = nextChromeHide(state, 563);
  assert.equal(state.hidden, false); // 63 down is not 64
  state = nextChromeHide(state, 564);
  assert.equal(state.hidden, true);
  state = nextChromeHide(state, 529);
  assert.equal(state.hidden, true); // 35 up is not 36
  state = nextChromeHide(state, 528);
  assert.equal(state.hidden, false);
  assert.equal(nextChromeHide({ hidden: true, lastY: 500, travel: 80 }, 32).hidden, false);
  assert.equal(nextChromeHide({ hidden: false, lastY: 60, travel: 0 }, 139).hidden, false);
  assert.equal(nextChromeHide({ hidden: false, lastY: 300, travel: 0 }, 400, { focusInside: true }).hidden, false);
  assert.equal(nextChromeHide({ hidden: false, lastY: 300, travel: 0 }, 400, { keepVisible: true }).hidden, false);
  // A direction change resets travel: down 50, up 10, down 60 never hides.
  let turn = nextChromeHide(initialChromeHide(), 200);
  turn = nextChromeHide(turn, 250); turn = nextChromeHide(turn, 240);
  turn = nextChromeHide(turn, 300);
  assert.equal(turn.hidden, false);
});

test("leaf components: lazy loads, no pill, inert hidden bar, honest errors", () => {
  const read = (name: string) =>
    readFileSync(new URL(`../apps/web/src/lib/app/${name}`, import.meta.url), "utf8");
  const [rail, head, tabs] = [read("Rail.svelte"), read("CentreHead.svelte"), read("TabBar.svelte")];
  for (const source of [rail, head, tabs]) {
    assert.doesNotMatch(source, /\{@html\}|innerHTML|Idempotency-Key|X-Acting-Actor/);
    assert.doesNotMatch(source, /\bModula\b/); // lowercase modula in copy and comments
  }
  assert.match(rail, /ontoggle/); // first open loads, boot does not
  assert.match(rail, /Skip to content/);
  assert.match(rail, /could not be loaded/);
  assert.match(head, /document\.title = documentTitle/);
  assert.match(head, /aria-expanded=\{pickerOpen\}/);
  assert.doesNotMatch(head, /class="feed-tabs"|role="tablist"/);
  assert.match(head, /Open sidebar/);
  assert.match(head, /feed-capsules/);
  assert.match(tabs, /inert=\{effectiveHidden\}/);
  assert.match(tabs, /aria-hidden=\{effectiveHidden/);
});

test("domain cards never reuse the shell full-body panel class", () => {
  // shell.css .panel is position:fixed inset:0 (Modules/Search). A scoped
  // .panel in a leaf still matches that global rule, which turned compose
  // into a blank full-screen card in the fixture screenshots.
  for (const f of ["domains/compose/Compose.svelte", "domains/identity/IdentityExtra.svelte",
    "domains/settings-core/Security.svelte"]) {
    const src = readFileSync(`apps/web/src/lib/app/${f}`, "utf8");
    assert.ok(!src.includes('class="panel"'), f);
    assert.ok(src.includes("domain-card"), f);
  }
});

test("Standard chats are mounted for real: rail door, lazy dispatch, no stub", () => {
  const read = (name: string) => readFileSync("apps/web/src/lib/app/" + name, "utf8");
  const [rail, dispatch, shell, chats] = [
    read("Rail.svelte"), read("Dispatch.svelte"), read("Shell.svelte"),
    read("domains/chats/Chats.svelte"),
  ];
  assert.match(rail, /chromeDestinations\(\["home", "discover", "modules", "activity", "chats", "in-mail"\]\)/);
  assert.match(dispatch, /chats: \(\) => import\("\.\/domains\/chats\/Chats\.svelte"\)/);
  assert.ok(!chats.includes("V4-STUB") && !chats.includes("not in this build yet"));
  // params.id deep links open one conversation; Dispatch keys by params.
  assert.match(chats, /params\.id/);
  assert.deepEqual(parseHash("#chats/conv-1"), { view: "chats", params: { id: "conv-1" } });
  // Honesty copy follows the mount: Standard real, encrypted phone-only.
  assert.match(shell, /Standard chats, Hub and Moliboo are real here\. Encrypted/);
  assert.ok(!shell.includes("Chats, installing modules"));
  // Global shell classes must not restyle the leaf (.panel is full-body,
  // .composer strips the textarea border and focus outline).
  assert.ok(!chats.includes('class="panel"') && !chats.includes('class="composer"'));
  assert.ok(chats.includes('class="chat-composer"'));
});

test("activity rows keep their resource and open only proven doors", () => {
  const item = normalizeNotification({ id: "n1", type: "story-reply", body: "replied",
    resourceType: "conversation", resourceId: "conv-1", deepLink: "modula://native-only",
    actor: { handle: "ana", displayName: "Ana" }, readAt: null, createdAt: "2026-12-15T20:00:00.000Z" });
  assert.equal(item.resourceType, "conversation");
  assert.equal(item.resourceId, "conv-1");
  assert.ok(!JSON.stringify(item).includes("native-only"));
  assert.deepEqual(activityDestination({ resourceType: item.resourceType,
    resourceId: item.resourceId, actorHandle: item.actor?.handle }),
    { view: "chats", params: { id: "conv-1" } });
  const shell = readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8");
  assert.match(shell, /function openActivity\(item: ActivityItem\) \{\s+void markRead\(item\);/);
  assert.ok(shell.includes("onclick={() => openActivity(item)}"));
});
