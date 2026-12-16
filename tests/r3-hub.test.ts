// R3 Hub rules: earned sections, no invented shelves, honest Gubic library.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Installed, Product } from "../apps/web/src/lib/app/api";
import {
  achievementWhen, catalogueEmpty, createGubicApi, createHubDetailApi, discoverSections,
  gameAchievementLine, gameAvailability, gameRelease, gubicDoorNote, gubicFilterEmpty,
  hubRail, isVerified, libraryDetailGameId, libraryRowTitle, libraryStats,
  normalizeGubicAchievements, normalizeGubicGameAchievements, normalizeGubicGameDetail,
  normalizeGubicLibrary,
  normalizeRelationships,
  productInitial, sortProducts,
} from "../apps/web/src/lib/app/domains/library/hub";

const p = (moduleId: string, productKind = "module", installable = true, extra: Partial<Product> = {}): Product => ({
  moduleId, productKind, name: moduleId, description: "", publisherName: "",
  latestVersion: "1.0.0", trustLevel: "", status: "published", installable, platforms: [], ...extra,
});
const mine = new Map<string, Installed>();

test("rail keeps empty named kinds, drops games, appends real extras", () => {
  const rail = hubRail([p("a"), p("g", "game"), p("e", "engine")]);
  assert.deepEqual(rail.map((k) => k.kind),
    ["module", "panel", "tool", "plugin", "extension", "widget", "connector", "theme", "addon", "engine"]);
  assert.equal(rail[1].count, 0);
  assert.match(rail[1].empty, /No panels are published yet/);
});

test("small catalogue is one honest list; not-available last, each once, no games", () => {
  const s = discoverSections([p("b"), p("a"), p("soon", "theme", false), p("g", "game")], mine, "name");
  assert.deepEqual(s.map((x) => x.title), ["In the Hub", "Not available yet"]);
  assert.deepEqual(s[0].items.map((x) => x.moduleId), ["a", "b"]);
  assert.equal(new Set(s.flatMap((x) => x.items.map((i) => i.moduleId))).size, 3);
  assert.ok(!JSON.stringify(s).match(/Featured|Recommended|Trending/));
});

test("shelves only at the threshold, in rail order; yours is browsable even unlisted-installable", () => {
  const many = [...Array(8)].map((_, i) => p(`m${i}`)).concat(p("t", "theme"));
  assert.deepEqual(discoverSections(many, mine, "name").map((x) => x.title), ["Modules", "Themes"]);
  const owned = new Map([["old", { moduleId: "old", version: "1", status: "", productKind: "module", permissionReviewRequired: false }]]);
  assert.equal(discoverSections([p("old", "module", false)], owned, "name")[0].title, "In the Hub");
});

test("sorts are name, yours first, publisher — never a ranking", () => {
  const owned = new Map([["z", { moduleId: "z", version: "1", status: "", productKind: "module", permissionReviewRequired: false }]]);
  assert.equal(sortProducts([p("a"), p("z")], "yours", owned)[0].moduleId, "z");
  assert.equal(sortProducts([p("a", "module", true, { publisherName: "Zed" }), p("b", "module", true, { publisherName: "Ana" })], "publisher", mine)[0].moduleId, "b");
});

test("initial tile and seal never invent trust", () => {
  assert.equal(productInitial("  vault Notes"), "V");
  assert.equal(productInitial(""), "?");
  assert.ok(isVerified("firstParty") && isVerified("verifiedPublisher"));
  assert.ok(!isVerified("reviewedCommunity") && !isVerified("verifiedPublisherish"));
});

test("Gubic library keeps an unlisted game and labels app history", () => {
  const rows = normalizeGubicLibrary({ items: [
    { gameId: "g1", favourite: true, playCount: 3, achievementsUnlocked: 2,
      game: { gameId: "g1", title: "Lantern", genre: "Puzzle", publisher: { displayName: "Ana" } } },
    { gameId: "g2", game: null, playCount: 0 },
    { game: null },
  ] });
  assert.equal(rows.length, 2);
  assert.equal(rows[1].game, null);
  assert.match(libraryStats(rows[0]), /Played 3 times in the app · 2 achievements/);
  assert.equal(libraryStats(rows[1]), "In your library");
});

test("Gubic library API is read + boolean patch + remove, no play route", async () => {
  const calls: string[] = [];
  const api = createGubicApi({
    authedJson: async <T>(path: string) => { calls.push(`GET ${path}`); return { items: [] } as T; },
    authedFetch: async (path: string, init?: { method?: string; body?: string }) => {
      calls.push(`${init?.method} ${path} ${init?.body ?? ""}`); return {};
    },
  });
  await api.library();
  await api.setLibrary("g 1", { favourite: true });
  await api.removeFromLibrary("g1");
  assert.deepEqual(calls, [
    "GET /v1/gubic/library",
    'PUT /v1/gubic/library/g%201 {"favourite":true}',
    "DELETE /v1/gubic/library/g1 ",
  ]);
});

test("Hub surfaces carry no fake install, play, featured or commerce", () => {
  const files = ["apps/web/src/lib/app/Hub.svelte",
    "apps/web/src/lib/app/domains/library/GubicPlace.svelte",
    "apps/web/src/lib/app/domains/library/ProductCell.svelte"];
  const src = files.map((f) => readFileSync(f, "utf8")).join("\n")
    .replace(/<!--[\s\S]*?-->/g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(src, />\s*(Install|Play|Get|Run|Buy|Update now)\s*</);
  assert.doesNotMatch(src, /Featured|Recommended for you|Trending/);
  assert.match(src, /Vault Notes is the only genuinely downloadable/);
  assert.match(src, /Handles can't be bought or sold/);
  assert.match(src, /no downloaded contribution runs on the web yet/);
  assert.doesNotMatch(src, /Modula|MODULA/);
});

test("review 6362810245: a next cursor never allows an absolute empty claim", () => {
  assert.equal(catalogueEmpty("Panels", "No panels are published yet.", false).title, "No panels yet");
  const t = catalogueEmpty("Panels", "No panels are published yet.", true);
  assert.equal(t.title, "No panels in the pages loaded yet");
  assert.match(t.message, /more pages.*may be listed further on/);
  assert.doesNotMatch(t.title + t.message, /are published yet/);
  assert.equal(catalogueEmpty(null, "x", true).title, "Nothing in the pages loaded yet");
  assert.equal(catalogueEmpty(null, "x", false).title, "The Hub is empty");
  const g = gubicFilterEmpty(20, "c1");
  assert.match(g.title, /games loaded here/);
  assert.match(g.message, /first 20 games.*more pages/);
  assert.equal(gubicFilterEmpty(3, null).title, "Nothing matches this search or filter");
});

test("review 6362810245: Gubic door names failure, page length is never a total", () => {
  assert.equal(gubicDoorNote(0, null, "500"), "Gubic games did not load (500).");
  assert.equal(gubicDoorNote(20, "c1"), "20 games loaded here; Gubic has more pages.");
  assert.doesNotMatch(gubicDoorNote(20, "c1"), /listed/);
  assert.equal(gubicDoorNote(1, null), "1 game listed.");
  assert.equal(gubicDoorNote(0, null), "No games are published yet.");
  assert.match(gubicDoorNote(0, "c1"), /more pages/);
});

test("review 6362810245: 320 places shrink, dimmed words keep contrast, real aria", () => {
  const hub = readFileSync("apps/web/src/lib/app/Hub.svelte", "utf8");
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  const cell = readFileSync("apps/web/src/lib/app/domains/library/ProductCell.svelte", "utf8");
  assert.match(hub, /@media \(max-width: 480px\) \{\s*\.places \{ width: 100%; \}\s*\.places button \{ flex: 1 1 0; min-width: 0;/);
  assert.doesNotMatch(cell, /\.cell\.shut \{ opacity/);
  assert.match(cell, /\.cell\.shut \.art \{ opacity: 0\.55; \}/);
  assert.doesNotMatch(cell, /aria-label=/);
  assert.match(cell, /visually-hidden">\{trustLabel/);
  for (const s of [hub, gubic]) {
    assert.doesNotMatch(s, /role="tab(list)?"/);
    assert.match(s, /aria-pressed=/);
  }
  assert.match(gubic, /Yes, remove/);
  assert.match(gubic, /play count and app\s+history are deleted; achievements are kept/);
  // Truncation note sits outside the matched branch.
  assert.ok(gubic.indexOf("Showing the first") > gubic.indexOf("Clear search and filter"));
});

test("relationships: unknown is empty, duplicates group, degraded stays unlisted", () => {
  assert.deepEqual(normalizeRelationships({ productId: "x", targets: [], extensions: [] }),
    { targets: [], extensions: [] });
  const r = normalizeRelationships({ productId: "notes", targets: [
    { productId: "gone", productKind: "module", version: "", versionRange: "^1",
      requiredCapabilities: ["storage"], name: "gone", description: "" },
  ], extensions: [
    { productId: "clip", productKind: "extension", version: "2.0.0", versionRange: "^2",
      requiredCapabilities: ["ui"], name: "Clip", description: "Clips." },
    { productId: "clip", productKind: "extension", version: "1.0.0", versionRange: "^1",
      requiredCapabilities: [], name: "Clip", description: "Clips." },
    { productId: "clip", productKind: "extension", version: "2.0.0", versionRange: "^2",
      requiredCapabilities: [], name: "Clip", description: "Clips." },
    { version: "1" },
  ] });
  assert.equal(r.targets[0].unlisted, true);
  assert.deepEqual(r.targets[0].releases, []);
  assert.equal(r.extensions.length, 1);
  // Disagreeing rows are all kept, exact duplicates collapse, machinery drops.
  assert.deepEqual(r.extensions[0].releases, [
    { version: "1.0.0", versionRange: "^1" }, { version: "2.0.0", versionRange: "^2" }]);
  assert.ok(!JSON.stringify(r).includes("requiredCapabilities"));
  assert.ok(!JSON.stringify(r).includes("storage"));
});

test("relationships API is one encoded read of the canonical id, nothing else", async () => {
  const calls: string[] = [];
  const api = createHubDetailApi({
    authedJson: async <T>(path: string) => { calls.push(`GET ${path}`);
      return { productId: "a b", targets: [], extensions: [] } as T; },
    authedFetch: async () => { throw new Error("no write in this slice"); },
  });
  assert.deepEqual(await api.relationships("a b"), { targets: [], extensions: [] });
  assert.deepEqual(calls, ["GET /v1/registry/products/a%20b/relationships"]);
  const hub = readFileSync("apps/web/src/lib/app/Hub.svelte", "utf8");
  // Own loading/error state, empty omits the section, text only, no promise.
  assert.match(hub, /Extensions did not load: \{relationshipsError\} The product above is still real/);
  assert.match(hub, /relationships\.value\.targets\.length \|\| relationships\.value\.extensions\.length/);
  assert.match(hub, /not a promise it will work on the web, and nothing installs or runs here/);
  assert.match(hub, /No published release is listed for this now/);
  assert.doesNotMatch(hub, /relatedRows[\s\S]{0,600}<a /);
});

test("my achievements: server order and total kept, never recomputed", () => {
  const a = normalizeGubicAchievements({ totalPoints: 500, items: [
    { gameId: "gone", key: "first", title: "First light", points: 10,
      unlockedAt: "2026-12-02T12:00:00Z" },
    { gameId: "lantern", key: "keeper", title: "Keeper", points: 1,
      unlockedAt: "2026-12-01T12:00:00Z" },
    { gameId: "x", key: "", title: "Dropped", points: 5, unlockedAt: "2026-12-01T12:00:00Z" },
  ] });
  // Most recent first exactly as sent; 500 is not the 11 points listed,
  // because the total covers unlocks beyond the 200 rows the server sends.
  assert.equal(a.totalPoints, 500);
  assert.deepEqual(a.items.map((x) => x.key), ["first", "keeper"]);
  assert.deepEqual(normalizeGubicAchievements({ totalPoints: 0, items: [] }),
    { totalPoints: 0, items: [] });
  assert.match(achievementWhen("2026-12-01T12:00:00Z"), /2026/);
  assert.equal(achievementWhen("not a date"), "");
});

test("my achievements API is one account read; surface stays honest", async () => {
  const calls: string[] = [];
  const api = createGubicApi({
    authedJson: async <T>(path: string) => { calls.push(`GET ${path}`);
      return { totalPoints: 0, items: [] } as T; },
    authedFetch: async () => { throw new Error("no write in this slice"); },
  });
  assert.deepEqual(await api.achievements(), { totalPoints: 0, items: [] });
  assert.deepEqual(calls, ["GET /v1/gubic/me/achievements"]);
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  assert.match(gubic, /Your most recent achievements/);
  assert.match(gubic, /at most 200; the total covers every achievement/);
  assert.match(gubic, /Achievement points are not money or a balance/);
  assert.match(gubic, /gameTitles\.get\(a\.gameId\) \?\? `Game \$\{a\.gameId\}`/);
  assert.match(gubic, /Your achievements did not load/);
  // Own sequencer, loaded on open beside the library, never polled.
  assert.match(gubic, /const achievementRequests = createRequestSequencer\(\);/);
  assert.doesNotMatch(gubic, /setInterval|setTimeout/);
});

test("game detail: bare listing kept, machinery and guesses dropped", () => {
  const d = normalizeGubicGameDetail({
    gameId: "lantern", title: "Lantern", description: "A quiet fixture game.",
    publisher: { publisherId: "works", displayName: "Lantern Works", verified: true },
    origin: "independent-publisher", genre: "Puzzle",
    categories: ["Calm", "Puzzle"],
    runtime: { category: "html5-javascript", engine: null, streamed: false },
    bridge: { version: 1, capabilities: ["lifecycle"] },
    release: { releaseId: "r1", version: "1.2.0", channel: "stable",
      publishedAt: "2026-12-01T12:00:00Z" },
    compatibility: { platforms: ["ios"] },
    sizes: { downloadBytes: 1234, installedSizeEstimateBytes: 5678, nativeCacheBytes: null },
    ageClassification: { rating: "12+" }, availability: "coming-soon",
    publicationStatus: "published", featured: true, featuredRank: 1,
    presentation: { screenshots: [{ url: "/fixture.png" }] },
    trust: { verified: true, releaseSha256: "deadbeef", signatureState: "signed" },
  });
  assert.deepEqual(d, { gameId: "lantern", title: "Lantern",
    description: "A quiet fixture game.", publisherName: "Lantern Works",
    publisherVerified: true, genre: "Puzzle", categories: ["Calm", "Puzzle"],
    availability: "coming-soon", version: "1.2.0",
    publishedAt: "2026-12-01T12:00:00Z" });
  // No Featured, bridge, sizes, age guess, art or trust machinery survives.
  assert.ok(!JSON.stringify(d).match(/featured|bridge|downloadBytes|12\+|deadbeef|screenshots|ios/));
  assert.equal(normalizeGubicGameDetail({ title: "No id" }), null);
  assert.equal(normalizeGubicGameDetail({ gameId: "x" }), null);
  assert.equal(gameAvailability("available"), "Listed as available");
  assert.equal(gameAvailability("region-restricted"), "Region restricted");
  assert.equal(gameAvailability("something-new"), "");
  // Prototype keys in a malformed record are unknowns too: an object lookup
  // would return functions or an object for these, all truthy.
  for (const key of ["toString", "constructor", "hasOwnProperty", "__proto__",
    "valueOf", "toLocaleString", ""])
    assert.equal(gameAvailability(key), "", key);
  assert.equal(gameAvailability("coming-soon"), "Coming soon");
  assert.equal(gameAvailability("unavailable"), "Listed, but not available right now");
});

test("game detail Release row: gated on readable text, never empty", () => {
  const at = "2026-12-01T12:00:00Z";
  assert.ok(achievementWhen(at));
  // Unparseable date alone (and nothing at all) shows no row.
  assert.equal(gameRelease({ version: "", publishedAt: "not-a-date" }), "");
  assert.equal(gameRelease({ version: "", publishedAt: null }), "");
  assert.equal(gameRelease({ version: "", publishedAt: "" }), "");
  // Version alone, parseable date alone, and both still read correctly;
  // an unparseable date beside a version drops only the date.
  assert.equal(gameRelease({ version: "1.2.0", publishedAt: null }), "Version 1.2.0");
  assert.equal(gameRelease({ version: "", publishedAt: at }),
    `Published ${achievementWhen(at)}`);
  assert.equal(gameRelease({ version: "1.2.0", publishedAt: at }),
    `Version 1.2.0 · Published ${achievementWhen(at)}`);
  assert.equal(gameRelease({ version: "1.2.0", publishedAt: "not-a-date" }), "Version 1.2.0");
  // The surface gates the row on that joined text, not on the raw fields.
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  assert.match(gubic, /\{#if gameRelease\(detail\)\}/);
  assert.doesNotMatch(gubic, /detail\.version \|\| detail\.publishedAt/);
  assert.match(gubic, /\{#if gameAvailability\(detail\.availability\)\}/);
});

test("game detail API is one encoded read; surface never promises play", async () => {
  const calls: string[] = [];
  const api = createGubicApi({
    authedJson: async <T>(path: string) => { calls.push(`GET ${path}`);
      return { gameId: "a b", title: "A B" } as T; },
    authedFetch: async () => { throw new Error("no write in this slice"); },
  });
  assert.equal((await api.game("a b")).title, "A B");
  assert.deepEqual(calls, ["GET /v1/gubic/games/a%20b"]);
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  assert.match(gubic, /const detailRequests = createRequestSequencer\(\);/);
  assert.match(gubic, /This game did not load/);
  assert.match(gubic, /carries\s+no account or identity state/);
  assert.match(gubic, /never means a game can be\s+played here/);
  assert.match(gubic, /has not written a description/);
  // Doors only where a listed game already loaded; no play-shaped door.
  assert.match(gubic, /aria-label="Details for \{g\.title\}"/);
  assert.match(gubic, /aria-label="Details for \{r\.game\.title\}"/);
  assert.doesNotMatch(gubic, />\s*(Play|Continue|Resume|Install|Download|Join|Open game)\s*</);
  assert.doesNotMatch(gubic, /setInterval|setTimeout/);
});

test("game achievements: server order, totals and concealment kept exactly", () => {
  const a = normalizeGubicGameAchievements({
    gameId: "lantern", totalPoints: 99, earnedPoints: 7, items: [
      { key: "first", title: "First light", description: "Light it once.",
        points: 7, hidden: false, unlockedAt: "2026-12-01T12:00:00Z" },
      { key: "hidden:2", title: "Hidden achievement", description: "",
        points: 20, hidden: true, unlockedAt: null },
      // Prototype keys are ordinary server strings, never lookups.
      { key: "toString", title: "__proto__", description: "",
        points: 1, hidden: false, unlockedAt: null, constructor: "dropped" },
    ] });
  // 99 is not the 28 points listed here: totals are the server's, verbatim.
  assert.equal(a?.totalPoints, 99);
  assert.equal(a?.earnedPoints, 7);
  assert.deepEqual(a?.items.map((x) => x.key), ["first", "hidden:2", "toString"]);
  assert.deepEqual(a?.items[1], { key: "hidden:2", title: "Hidden achievement",
    description: "", points: 20, hidden: true, unlockedAt: null });
  assert.ok(!JSON.stringify(a).includes("dropped"));
  assert.deepEqual(normalizeGubicGameAchievements(
    { gameId: "x", totalPoints: 0, earnedPoints: 0, items: [] }),
    { gameId: "x", totalPoints: 0, earnedPoints: 0, items: [] });
  assert.match(gameAchievementLine(a!.items[0]), /^7 achievement points · Unlocked /);
  assert.equal(gameAchievementLine(a!.items[1]),
    "20 achievement points · Not unlocked yet");
  assert.equal(gameAchievementLine({ ...a!.items[2], unlockedAt: "not-a-date" }),
    "1 achievement point · Unlocked");
});

test("game achievements: malformed is unreadable, never an empty list", () => {
  const good = { key: "k", title: "K", description: "", points: 1,
    hidden: false, unlockedAt: null };
  const base = { gameId: "x", totalPoints: 1, earnedPoints: 0, items: [good] };
  assert.ok(normalizeGubicGameAchievements(base));
  for (const bad of [null, [], "x", {}, { ...base, gameId: "" },
    { ...base, totalPoints: "1" }, { ...base, earnedPoints: -1 },
    { ...base, totalPoints: Number.NaN }, { ...base, items: {} },
    { ...base, items: [null] }, { ...base, items: [{ ...good, key: "" }] },
    { ...base, items: [{ ...good, title: 3 }] },
    { ...base, items: [{ ...good, description: null }] },
    { ...base, items: [{ ...good, points: "1" }] },
    { ...base, items: [{ ...good, hidden: "yes" }] },
    { ...base, items: [{ ...good, unlockedAt: 0 }] },
    { ...base, items: [good, { ...good, key: "" }] }])
    assert.equal(normalizeGubicGameAchievements(bad), null, JSON.stringify(bad));
});

test("game achievements API: mismatched gameId is an error, never empty", async () => {
  const make = (record: unknown) => createGubicApi({
    authedJson: async <T>() => record as T,
    authedFetch: async () => { throw new Error("no write in this slice"); },
  });
  // An exact match keeps the record verbatim, and only a matching
  // record with no items is the honest empty state.
  assert.deepEqual(
    await make({ gameId: "a b", totalPoints: 0, earnedPoints: 0, items: [] })
      .gameAchievements("a b"),
    { gameId: "a b", totalPoints: 0, earnedPoints: 0, items: [] });
  const row = { key: "k", title: "K", description: "", points: 1.5,
    hidden: false, unlockedAt: null };
  assert.deepEqual(
    (await make({ gameId: "a b", totalPoints: 99, earnedPoints: 0, items: [row] })
      .gameAchievements("a b")).items, [row]);
  // Another game's record is unreadable whether it carries rows or is
  // empty, and the check is exact, so a case difference is a mismatch:
  // it must reject into the isolated error, never resolve as this
  // game's achievements or as no achievements.
  for (const record of [
    { gameId: "other", totalPoints: 99, earnedPoints: 0, items: [row] },
    { gameId: "other", totalPoints: 0, earnedPoints: 0, items: [] },
    { gameId: "A b", totalPoints: 0, earnedPoints: 0, items: [] },
  ])
    await assert.rejects(() => make(record).gameAchievements("a b"),
      /achievements record this page could not read/);
});

test("game achievements API is one encoded read; surface stays honest", async () => {
  const calls: string[] = [];
  const api = createGubicApi({
    authedJson: async <T>(path: string) => { calls.push(`GET ${path}`);
      return { gameId: "a b", totalPoints: 0, earnedPoints: 0, items: [] } as T; },
    authedFetch: async () => { throw new Error("no write in this slice"); },
  });
  assert.deepEqual((await api.gameAchievements("a b")).items, []);
  assert.deepEqual(calls, ["GET /v1/gubic/games/a%20b/achievements"]);
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  assert.match(gubic, /const detailAchievementRequests = createRequestSequencer\(\);/);
  assert.match(gubic, /This game's achievements did not load/);
  assert.match(gubic, /No current achievements/);
  assert.match(gubic, /Achievement points are not\s+money or a balance/);
  assert.match(gubic, /retired achievements are not listed here/);
  // The synthetic hidden key is a row key only, never rendered words.
  assert.doesNotMatch(gubic, />\{a\.key\}</);
  assert.doesNotMatch(gubic, />\s*(Play|Continue|Resume|Install|Download|Join|Open game)\s*</);
  assert.doesNotMatch(gubic, /setInterval|setTimeout/);
});

test("game detail API: mismatched gameId is an isolated error, never the opened game", async () => {
  const calls: string[] = [];
  const make = (record: unknown) => createGubicApi({
    authedJson: async <T>(path: string) => { calls.push(path); return record as T; },
    authedFetch: async () => { throw new Error("no write in this slice"); },
  });
  // The listing that opened the door, as the place holds it.
  const listing = [{ gameId: "a b", title: "A B" }, { gameId: "other", title: "Other" }];
  // An exact raw match resolves verbatim; only the path is encoded.
  const detail = await make({ gameId: "a b", title: "A B", genre: "Puzzle" }).game("a b");
  assert.equal(detail.gameId, "a b");
  assert.equal(detail.title, "A B");
  assert.deepEqual(calls, ["/v1/gubic/games/a%20b"]);
  // Another game, a case-only difference, a padded id either way, the
  // encoded form instead of the raw id, and an empty, blank, missing or
  // non-string id are all unreadable here: each must reject into the
  // isolated detail error, never resolve as the opened game or as empty.
  for (const record of [
    { gameId: "other", title: "Other" },
    { gameId: "A b", title: "A B" },
    { gameId: " a b ", title: "A B" },
    { gameId: "a b ", title: "A B" },
    { gameId: "a%20b", title: "A B" },
    { gameId: "", title: "A B" },
    { gameId: "   ", title: "A B" },
    { title: "A B" },
    { gameId: 7, title: "A B" },
    null, [], "a b",
  ])
    await assert.rejects(() => make(record).game("a b"),
      /game record this page could not read/, JSON.stringify(record));
  // A padded id opened is not trimmed into a match either.
  await assert.rejects(() => make({ gameId: "a b", title: "A B" }).game(" a b "),
    /game record this page could not read/);
  // Nothing was refetched or written, and the listing is untouched.
  assert.ok(calls.every((c) => c.startsWith("/v1/gubic/games/")));
  assert.deepEqual(listing,
    [{ gameId: "a b", title: "A B" }, { gameId: "other", title: "Other" }]);
  // No DOM harness exists in this repo, so the place transition is pinned
  // in source: a failed detail sets only its own error, assigns neither
  // the games nor the library nor the achievements behind it, and the
  // error branch (with retry) comes before loading or any rendered game.
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  const load = gubic.slice(gubic.indexOf("async function loadDetail(gameId"),
    gubic.indexOf("function closeDetail()"));
  assert.match(load, /detailAchievementRequests\.begin\(\);/);
  assert.match(load, /const current = detailRequests\.begin\(\);/);
  assert.match(load, /catch \(e\) \{ if \(current\(\)\) detailError = appErrorMessage\(e\); \}/);
  assert.doesNotMatch(load, /\b(gubic|library|achievements|tab|category|query)\s*=[^=]/);
  const close = gubic.slice(gubic.indexOf("function closeDetail()"),
    gubic.indexOf("onMount("));
  assert.match(close, /detailRequests\.begin\(\); detailAchievementRequests\.begin\(\);/);
  assert.match(gubic,
    /onMount\(\(\) => \(\) => \{[^}]*detailRequests\.begin\(\); detailAchievementRequests\.begin\(\);/);
  assert.ok(gubic.indexOf("This game did not load")
    < gubic.indexOf('loadingLabel="Loading this game"'));
  assert.match(gubic, /retry=\{\(\) => loadDetail\(detailId\)\}/);
});

test("library detail door is the embedded summary id, never the row id", () => {
  const rows = normalizeGubicLibrary({ items: [
    // A legacy or alias row: the contract does not prove the row id and
    // the embedded summary id identical, and detail returns the same
    // bare summary the library embeds, so only the embedded id opens.
    { gameId: "legacy-alias", game: { gameId: "lantern", title: "Lantern" } },
    { gameId: "same", game: { gameId: "same", title: "Same" } },
    { gameId: "unlisted", game: null },
    // A malformed embedded id offers no door, never a row-id fallback.
    { gameId: "blank", game: { gameId: "   ", title: "Blank" } },
    { gameId: "missing", game: { title: "Missing" } },
    { gameId: "numeric", game: { gameId: 7, title: "Numeric" } },
    { gameId: "array", game: [] },
  ] });
  assert.deepEqual(rows.map(libraryDetailGameId),
    ["lantern", "same", "", "", "", "", ""]);
  // The row id remains the library identity, untouched by the door.
  assert.equal(rows[0].gameId, "legacy-alias");
  // No DOM harness exists in this repo, so the door wiring is pinned in
  // source: the button is gated on the helper and opens only its id,
  // while favourite, hide and remove keep acting on the row.
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  assert.match(gubic, /\{@const detailGameId = libraryDetailGameId\(r\)\}/);
  assert.match(gubic,
    /\{#if detailGameId\}\s*<button[^>]*aria-label="Details for \{r\.game\.title\}"\s*onclick=\{\(\) => loadDetail\(detailGameId\)\}>Details<\/button>\s*\{\/if\}/);
  assert.doesNotMatch(gubic, /loadDetail\(r\.gameId\)/);
  assert.match(gubic, /api\.setLibrary\(row\.gameId, p\)/);
  assert.match(gubic, /api\.removeFromLibrary\(r\.gameId\)/);
});

test("library row identity pins: each key and hide stay on the row id, padded embedded id verbatim", () => {
  // The padded, differently cased embedded id drives the real
  // normaliser: it comes back exactly as sent, never trimmed or
  // case-folded, so the detail cross-check compares raw against raw
  // and a mismatch stays an isolated error rather than a silent match.
  const rows = normalizeGubicLibrary({ items: [
    { gameId: "padded-row", game: { gameId: "  LaNtErN ", title: "Lantern" } },
  ] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].game?.gameId, "  LaNtErN ");
  assert.equal(libraryDetailGameId(rows[0]), "  LaNtErN ");
  assert.equal(rows[0].gameId, "padded-row");
  // No DOM harness exists in this repo, so the two wiring halves are
  // exact source pins, not mounted proof. The library list is keyed
  // once, by the row id alone — never the embedded summary id, so two
  // rows embedding one summary keep distinct keys.
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  assert.equal(gubic.split("{#each library as r").length - 1, 1);
  assert.ok(gubic.includes("{#each library as r (r.gameId)}"));
  // Hide (and unhide) patches the whole row, and patch sends that
  // row's own gameId to the library endpoint and updates only the
  // row with that gameId — the embedded detail id plays no part.
  assert.ok(gubic.includes(
    'onclick={() => patch(r, { hidden: !r.hidden })}>{r.hidden ? "Unhide" : "Hide"}</button>'));
  assert.ok(gubic.includes("act(row, () => api.setLibrary(row.gameId, p),"));
  assert.ok(gubic.includes(
    "(library ?? []).map((x) => x.gameId === row.gameId ? { ...x, ...p } : x)"));
  assert.doesNotMatch(gubic, /patch\([^)]*detailGameId/);
  assert.doesNotMatch(gubic, /setLibrary\(detailGameId/);
});

test("malformed embedded game is unreadable, never truthy, delisted or dropped", () => {
  // The library embeds the exact summary detail returns bare, so the
  // embedded game is held to the detail gate: a non-blank string id
  // and title. A real game actually titled "Untitled game" is kept,
  // so the gate reads the record, never the fallback words, and a
  // padded title stays verbatim like a padded id.
  const rows = normalizeGubicLibrary({ items: [
    { gameId: "ok", game: { gameId: "lantern", title: " Lantern " } },
    { gameId: "untitled", game: { gameId: "untitled", title: "Untitled game" } },
    { gameId: "gone", game: null },
    { gameId: "empty", game: {}, playCount: 4 },
    { gameId: "id-only", game: { gameId: "id-only" } },
    { gameId: "title-only", game: { title: "Title only" } },
    { gameId: "blank-id", game: { gameId: "   ", title: "Blank" } },
    { gameId: "blank-title", game: { gameId: "blank-title", title: "   " } },
    { gameId: "numeric-id", game: { gameId: 7, title: "Numeric" } },
    { gameId: "numeric-title", game: { gameId: "numeric-title", title: 7 } },
    { gameId: "array", game: [] },
    { gameId: "text", game: "lantern" },
    { gameId: "missing" },
  ] });
  // Every row is kept, with its own history; only the game is judged.
  assert.equal(rows.length, 13);
  assert.equal(rows[3].playCount, 4);
  assert.deepEqual(rows.map((r) => r.game?.title ?? null),
    [" Lantern ", "Untitled game", ...Array(11).fill(null)]);
  // Only an explicit null is no longer listed. Everything else
  // unreadable says so, and none of it offers a detail door.
  assert.deepEqual(rows.map((r) => r.gameUnreadable),
    [false, false, false, ...Array(10).fill(true)]);
  assert.deepEqual(rows.map(libraryRowTitle), [
    " Lantern ", "Untitled game", "A game no longer listed",
    ...Array(10).fill("A game this page could not read")]);
  assert.deepEqual(rows.map(libraryDetailGameId),
    ["lantern", "untitled", ...Array(11).fill("")]);
  // No DOM harness exists in this repo, so the wiring is a source pin,
  // not mounted proof: the row prints the helper, favourite and hide
  // sit inside the one readable-game gate, remove stays outside it on
  // the row id, and an unreadable game joins no achievement title.
  const gubic = readFileSync("apps/web/src/lib/app/domains/library/GubicPlace.svelte", "utf8");
  assert.ok(gubic.includes("{libraryRowTitle(r)}"));
  assert.equal(gubic.split("{#if r.game}").length - 1, 1);
  const gate = gubic.indexOf("{#if r.game}");
  const favourite = gubic.indexOf("patch(r, { favourite: !r.favourite })", gate);
  const hide = gubic.indexOf("patch(r, { hidden: !r.hidden })", gate);
  const remove = gubic.indexOf("{#if confirming !== r.gameId}", gate);
  assert.ok(gate < favourite && favourite < hide && hide < remove);
  assert.ok(gubic.slice(hide, remove).includes("{/if}"));
  assert.ok(gubic.includes(
    "r.game ? [[r.gameId, r.game.title] as const] : []"));
});
