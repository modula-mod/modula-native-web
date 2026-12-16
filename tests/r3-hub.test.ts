// R3 Hub rules: earned sections, no invented shelves, honest Gubic library.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Installed, Product } from "../apps/web/src/lib/app/api";
import {
  createGubicApi, discoverSections, hubRail, isVerified, libraryStats,
  normalizeGubicLibrary, productInitial, sortProducts,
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
