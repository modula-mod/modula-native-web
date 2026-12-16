import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import {
  WEB_CARE_ACTIONS,
  appendCarePage,
  applyCareResult,
  careDateLabel,
  careDoneOn,
  careEntryLabel,
  careHistoryCursor,
  careLabel,
  createMolibooApi,
  inventoryStatusLabel,
  msUntilUtcMidnight,
  normalizeReward,
  questPercent,
  rewardLabel,
  utcToday,
  validCareDate,
  type CareEntry,
} from "../apps/web/src/lib/app/domains/moliboo/moliboo-api";
import type { SessionLike } from "../apps/web/src/lib/app/api";
import { MOLIBOO_SCENES, sceneById, sceneSrcset } from "../apps/web/src/lib/app/domains/moliboo/scenes";
import { brandCase } from "../apps/web/src/lib/app/workspace";

// Fixtures are the deployed fd79f336 DTOs field for field:
// domains/moliboo-bonding/service.ts (recordCare/getBonding/listCare) and
// domains/moliboo-game/service.ts (quests/inventory/listSavedOutfits,
// itemDto). Invented shapes are what let PR #17 render blank.

function fake(responses: Record<string, unknown>) {
  const calls: Array<{ path: string; method?: string; body?: string }> = [];
  const answer = (key: string) => {
    if (!(key in responses)) throw new Error(`unexpected ${key}`);
    const v = responses[key];
    if (v instanceof Error) throw v;
    return v;
  };
  const session: SessionLike = {
    async authedJson<T>(path: string): Promise<T> {
      calls.push({ path });
      return answer(path) as T;
    },
    async authedFetch(path, init) {
      calls.push({ path, method: init?.method, body: init?.body });
      return answer(`${init?.method} ${path}`);
    },
  };
  return { session, calls };
}

const ID = "11111111-2222-3333-4444-555555555555";
const bonding = {
  instanceId: ID, currentStreak: 3, longestStreak: 9, totalCareDays: 12,
  totalCareActions: 27, lastCareDate: "2026-12-15", bondLevel: 2,
};
const item = (id: string, name: string, access = "earnable") => ({
  itemId: id, name, slot: "hat", rarity: "common", access, family: "meadow",
  setId: null, iconKey: "hat.meadow", palette: ["#8B78E6", "#C8BBF6"],
});

test("bonding and care history read the Genesis instance, UTC dates verbatim", async () => {
  const f = fake({
    [`/v1/me/moliboos/${ID}/bonding`]: bonding,
    [`/v1/me/moliboos/${ID}/care?limit=20`]: {
      instanceId: ID,
      actions: [
        { action: "chat", performedAt: "2026-12-15", createdAt: "2026-12-15T09:00:00.000Z" },
        { action: "feed", performedAt: "2026-12-15", createdAt: "2026-12-15T08:00:00.000Z" },
        { action: "play", performedAt: "2026-12-14", createdAt: "2026-12-14T08:00:00.000Z" },
      ],
      nextCursor: "cursor-1", hasMore: true,
    },
    [`/v1/me/moliboos/${ID}/care?cursor=cursor-1&limit=20`]: {
      instanceId: ID, actions: [], nextCursor: null, hasMore: false,
    },
  });
  const api = createMolibooApi(f.session);
  assert.deepEqual(await api.bonding(ID), {
    currentStreak: 3, longestStreak: 9, totalCareDays: 12,
    totalCareActions: 27, lastCareDate: "2026-12-15", bondLevel: 2,
  });
  const page = await api.careHistory(ID);
  assert.equal(page.hasMore, true);
  // An app-recorded chat row is shown verbatim in history...
  assert.equal(careLabel(page.actions[0].action), "Chatted");
  assert.deepEqual([...careDoneOn(page.actions, "2026-12-15")].sort(), ["chat", "feed"]);
  assert.equal((await api.careHistory(ID, page.nextCursor)).hasMore, false);
  // ...but the web never offers chat care.
  assert.deepEqual(WEB_CARE_ACTIONS, ["feed", "play", "groom"]);
  assert.equal(utcToday(new Date("2026-12-15T23:30:00.000Z")), "2026-12-15");
});

test("care POST sends only the action; created:false is an answer, not an error", async () => {
  const f = fake({
    [`POST /v1/me/moliboos/${ID}/care`]: {
      instanceId: ID, action: "groom", performedAt: "2026-12-15", created: false,
      bonding: { currentStreak: 3, longestStreak: 9, totalCareDays: 12, totalCareActions: 27, lastCareDate: "2026-12-15", bondLevel: 2 },
    },
  });
  const result = await createMolibooApi(f.session).recordCare(ID, "groom");
  assert.equal(result.created, false);
  assert.equal(result.bonding.bondLevel, 2);
  assert.deepEqual(JSON.parse(f.calls[0].body!), { action: "groom" });
});

test("a failed bonding read throws — never zeroed stats", async () => {
  const f = fake({ [`/v1/me/moliboos/${ID}/bonding`]: new Error("CAPABILITY_DISABLED") });
  await assert.rejects(createMolibooApi(f.session).bonding(ID));
});

test("quests: polymorphic rewards disclosed, unknown detail dropped, rules read", async () => {
  const quest = (over: Record<string, unknown>) => ({
    questId: "moliboo.quest.x", kind: "daily", title: "Care trio",
    description: "Do any 3 care actions with any Moliboo.", eventType: "care",
    familyFilter: null, target: 3, progress: 2, completed: false, claimed: false,
    rewardGrant: null, periodKey: "2026-12-15", resetsAt: "2026-12-16T00:00:00.000Z",
    reward: { type: "friendship_xp", amount: 30 }, ...over,
  });
  const f = fake({
    "/v1/moliboo/quests": {
      quests: [
        quest({}),
        quest({ questId: "q2", kind: "achievement", resetsAt: null, progress: 5, target: 5, completed: true,
          reward: { type: "item", itemId: "i1", item: item("i1", "Meadow hat") } }),
        quest({ questId: "q3", reward: { type: "item", itemId: "gone", item: null } }),
        quest({ questId: "q4", reward: { type: "surprise_item", pool: ["i1"], requiresChoice: true, poolItems: [item("i1", "Meadow hat")] } }),
        quest({ questId: "q5", reward: { type: "something_new", amount: 999 } }),
      ],
      rules: { streaksRequired: false, missedDaysPenalty: false, rewardsDisclosed: true, careCountWindowSeconds: 3600, activityDailyCountLimit: 5 },
    },
  });
  const { quests, rules } = await createMolibooApi(f.session).quests();
  assert.deepEqual(rules, { streaksRequired: false, missedDaysPenalty: false, rewardsDisclosed: true });
  assert.equal(rewardLabel(quests[0].reward), "Reward: 30 friendship XP in the app");
  assert.equal(rewardLabel(quests[1].reward), "Reward: Meadow hat");
  assert.equal(rewardLabel(quests[2].reward), "Reward: a wardrobe piece");
  assert.match(rewardLabel(quests[3].reward)!, /your choice of Meadow hat/);
  assert.equal(quests[4].reward, null);
  assert.equal(rewardLabel(quests[4].reward), null);
  assert.equal(questPercent(quests[0]), 67);
  assert.equal(questPercent({ ...quests[0], progress: 99 }), 100);
  assert.equal(normalizeReward(null), null);
});

test("inventory keeps server counts and exact statuses; premium is never a price", async () => {
  const f = fake({
    "/v1/moliboo/inventory": {
      counts: { owned: 1, free: 1, locked: 2 },
      entries: [
        { item: item("i1", "Meadow hat"), status: "owned", source: "quest", acquiredAt: "2026-12-01T00:00:00.000Z", unlockQuestId: null },
        { item: item("i2", "Plain scarf", "free"), status: "free", source: "free_access", acquiredAt: null, unlockQuestId: null },
        { item: item("i3", "Star cap"), status: "earnable_locked", source: null, acquiredAt: null, unlockQuestId: "q2" },
        { item: { ...item("i4", "Gilded cap", "premium"), palette: ["#FFD700", "url(evil)", "red"] }, status: "premium_locked", source: null, acquiredAt: null, unlockQuestId: null },
      ],
    },
    "/v1/moliboo/outfits": {
      outfits: [{ outfitId: "o1", name: "Meadow day", characterId: "moliboo.x", itemIds: ["i1", "i2"], revision: 2, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" }],
      limit: 12,
    },
  });
  const api = createMolibooApi(f.session);
  const inv = await api.inventory();
  assert.deepEqual(inv.counts, { owned: 1, free: 1, locked: 2 });
  assert.equal(inv.entries[2].unlockQuestId, "q2");
  assert.deepEqual(inv.entries[3].item.palette, ["#FFD700"]); // only hex reaches a style
  assert.equal(inventoryStatusLabel("premium_locked"), "Premium piece — not sold on the web");
  assert.doesNotMatch(inventoryStatusLabel("premium_locked"), /[£$€]|buy/i);
  const outfits = await api.savedOutfits();
  assert.equal(outfits.outfits[0].name, "Meadow day");
  assert.deepEqual(outfits.outfits[0].itemIds, ["i1", "i2"]);
});

test("B12 hard lines: no chat/claim/equip/price/Nebbi/artwork in the domain", () => {
  const files = [
    "apps/web/src/lib/app/domains/moliboo/moliboo-api.ts",
    "apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte",
    "apps/web/src/lib/app/domains/moliboo/MolibooShelf.svelte",
    "apps/web/src/lib/app/Moliboo.svelte",
  ];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /Nebbi|claimQuest|quests\/[^"']*claim|\/equip|activities\/complete|skills\/|characters\//, file);
    assert.doesNotMatch(src, /\{@html|innerHTML|localStorage|sessionStorage|Idempotency-Key|X-Acting-Actor/, file);
    assert.doesNotMatch(src, /[£$€]\d|\bBuy\b|checkout button/i, file);
  }
  const api = readFileSync(files[0], "utf8");
  assert.doesNotMatch(api, /"chat"\s*\||chat.*POST|companion.*message/i);
});

test("R3 home: seven real native paintings, measured ground, visit-only choice", () => {
  assert.deepEqual(
    MOLIBOO_SCENES.map((scene) => [scene.id, scene.standing]),
    [
      ["meadow", 0.7], ["studio", 0.82], ["library", 0.79], ["seaside", 0.68],
      ["woodland", 0.7], ["cosy-home", 0.8], ["starlit-hill", 0.72],
    ],
  );
  for (const scene of MOLIBOO_SCENES) {
    assert.match(scene.src, /^\/moliboo-home-[a-z-]+\.r3\.jpg$/);
    const file = `apps/web/static${scene.src}`;
    // The native paintings are 370-526 KB progressive JPEGs; a placeholder,
    // a truncated copy or a renamed stock image does not pass as the art.
    assert.ok(statSync(file).size > 300_000, file);
    assert.deepEqual([...readFileSync(file).subarray(0, 3)], [0xff, 0xd8, 0xff], file);
    // Labelled resize-only derivatives exist and are genuinely smaller.
    for (const w of [560, 800]) {
      const small = file.replace(".r3.jpg", `.r3w${w}.jpg`);
      assert.ok(statSync(small).size < statSync(file).size, small);
      assert.deepEqual([...readFileSync(small).subarray(0, 3)], [0xff, 0xd8, 0xff], small);
    }
    assert.match(sceneSrcset(scene), /560w, .*800w, .*1120w$/);
  }
  assert.equal(sceneById("starlit-hill").title, "Starlit hill");
  assert.equal(sceneById("nowhere").id, "meadow");
  const home = readFileSync("apps/web/src/lib/app/Moliboo.svelte", "utf8");
  // DNA colours, not a likeness; visit-only scene; no fake chat, Studio
  // marketplace, balance or QR to an invented page.
  assert.match(home, /not their likeness/);
  assert.match(home, /for this visit only/);
  assert.match(home, /Certificate of Origin/);
  assert.match(home, /Birth certificate not issued yet/);
  assert.doesNotMatch(home, /localStorage|sessionStorage|composer|marketplace|balance|qr|adopt/i);
  assert.match(home, /prefers-reduced-motion/);
  assert.match(home, /data-reduce-motion/);
  assert.match(home, /min-height: var\(--target\)/);
  // Review 6362761966: no hidden scroll or cut scene, no blank flash (the
  // shown painting swaps only after decode), orb contact, account flags,
  // exact certificate wording, two columns on a phone, real sections.
  assert.match(home, /flex-wrap: wrap/);
  assert.doesNotMatch(home, /overflow-x: auto|scene-line|Not signed yet|nobody else has this one/);
  assert.match(home, /img\.decode\(\)/);
  assert.match(home, /shownId = option\.id/);
  assert.match(home, /align-items: end/);
  assert.match(home, /transform-origin: 50% 100%/);
  assert.match(home, /data-reduce-transparency\]\) \.scenes/);
  assert.match(home, /"Unsigned"/);
  assert.match(home, /repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(home, />Inventory</);
  // Review 6362914280 caveats: no shared slab behind the scenes (each pill
  // carries its own glass, opaque when transparency is reduced, the chosen
  // one still white), and no floating orb (no orbit rings or halo, no drop
  // shadow of its own, a dark contact core that survives Starlit).
  assert.doesNotMatch(home, /\.scenes \{[^}]*background/);
  assert.match(home, /\.scenes button \{[^}]*backdrop-filter: blur/);
  assert.match(home, /button:not\(\.on\) \{ background: rgb\(18 23 41\)/);
  assert.doesNotMatch(home, /moliboo-(halo|ring)/);
  assert.match(home, /box-shadow: inset -18px -22px 38px/);
  assert.match(home, /rgb\(8 8 28 \/ 0\.62\)/);
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  assert.match(care, /data-reduce-motion\]\) \.action \{ transition: none/);
  assert.match(care, /data-reduce-motion\]\).*transform: none/s);
});

test("certificate origin: server capitalised brand renders lowercase, proper words kept", () => {
  // Contract (fd79f336): certificate origin is the DB-pinned server string
  // "Modula Genesis". words() in Moliboo.svelte capitalises every word, so
  // its output for that string (and for a slug form of it) is exactly the
  // capitalised string below; the brand treatment has to run after it.
  assert.equal(brandCase("Modula Genesis"), "modula Genesis");
  assert.equal(brandCase("MODULA Genesis"), "modula Genesis");
  // Only the brand word changes: other proper data is not lowercased, and
  // a longer word that merely contains the brand is not rewritten.
  assert.equal(brandCase("Modula Genesis, Andrei"), "modula Genesis, Andrei");
  assert.equal(brandCase("Modularity Genesis"), "Modularity Genesis");
  const home = readFileSync("apps/web/src/lib/app/Moliboo.svelte", "utf8");
  assert.match(home, /\["Origin", companion\.certificate\.origin \? brandCase\(words\(companion\.certificate\.origin\)\) : ""\]/);
  // Scoped to the origin: no other certificate or DNA field is brand-cased.
  assert.equal(home.match(/brandCase\(/g)?.length, 1);
});

test("malformed labels: prototype keys cannot escape the unknown fallback", () => {
  // Known contract values keep their exact words.
  assert.deepEqual(
    ["feed", "play", "groom", "chat"].map(careLabel),
    ["Fed", "Played", "Groomed", "Chatted"],
  );
  assert.deepEqual(
    ["owned", "free", "earnable_locked", "premium_locked"].map(inventoryStatusLabel),
    ["Yours", "Free for everyone", "Earnable", "Premium piece — not sold on the web"],
  );
  // A plain-object lookup would return Object.prototype members for these
  // server strings (a function, or the prototype itself) instead of the
  // fallback — care history shows the unknown action verbatim, an unknown
  // shelf status stays the honest "On the shelf".
  for (const key of ["toString", "constructor", "hasOwnProperty", "__proto__", "valueOf"]) {
    assert.equal(careLabel(key), key, key);
    assert.equal(inventoryStatusLabel(key), "On the shelf", key);
  }
  assert.equal(careLabel("dance"), "dance");
  assert.equal(inventoryStatusLabel(""), "On the shelf");
});

test("empty care row: dated history stays, labelled only as care recorded", async () => {
  // Review 6364040289 residual: str() folds an empty, whitespace or
  // non-string action to "", and the row rendered a blank label beside
  // its date. The row is not filtered — the server counted that care in
  // the bonding totals, so dropping it would silently understate the
  // history and could empty a cursor page that still has more.
  assert.equal(careLabel(""), "Care recorded");
  assert.equal(careLabel("   "), "Care recorded");
  assert.equal(careLabel("\t\n"), "Care recorded");
  // Known and ordinary unknown words are unchanged, whitespace and all,
  // and the prototype guard still holds beside the empty case.
  assert.equal(careLabel("feed"), "Fed");
  assert.equal(careLabel(" dance "), " dance ");
  assert.equal(careLabel("toString"), "toString");
  const f = fake({
    [`/v1/me/moliboos/${ID}/care?limit=20`]: {
      instanceId: ID,
      actions: [
        { action: "", performedAt: "2026-12-15", createdAt: "2026-12-15T09:00:00.000Z" },
        { action: "  ", performedAt: "2026-12-14", createdAt: "2026-12-14T09:00:00.000Z" },
        { action: 42, performedAt: "2026-12-13", createdAt: "2026-12-13T09:00:00.000Z" },
        { action: "play", performedAt: "2026-12-12", createdAt: "2026-12-12T09:00:00.000Z" },
      ],
      nextCursor: "cursor-2", hasMore: true,
    },
  });
  const page = await createMolibooApi(f.session).careHistory(ID);
  assert.equal(page.actions.length, 4);
  assert.deepEqual(
    page.actions.map((a) => [careLabel(a.action), a.performedAt]),
    [
      ["Care recorded", "2026-12-15"],
      ["Care recorded", "2026-12-14"],
      ["Care recorded", "2026-12-13"],
      ["Played", "2026-12-12"],
    ],
  );
  assert.equal(page.hasMore, true);
});

test("malformed care dates and rows: strict calendar, nothing dropped, cursor kept", async () => {
  // Review 6364112261 residual: performedAt was trusted as sent (blank
  // date, garbage verbatim, impossible dates rolling over in Date
  // parsing) and non-object rows folded to an empty action and date.
  assert.equal(validCareDate("2026-12-15"), "2026-12-15");
  assert.equal(validCareDate(" 2026-12-15 "), "2026-12-15");
  assert.equal(validCareDate("2024-02-29"), "2024-02-29"); // a real leap day
  assert.equal(validCareDate("2000-02-29"), "2000-02-29");
  for (const bad of [
    "", "   ", 42, null, undefined, {}, [], true,
    "garbage", "15/12/2026", "2026-12-15T00:00:00.000Z", "2026-2-5",
    "2026-02-29", "1900-02-29", "2026-02-31", "2026-04-31",
    "2026-13-01", "2026-00-10", "2026-12-00", "2026-12-32",
  ]) assert.equal(validCareDate(bad), null, String(bad));
  assert.equal(careDateLabel("2026-12-15"), "15 December 2026");
  // Never blank, never verbatim garbage, never 2026-02-31 rolled to March.
  for (const bad of [null, "", "garbage", "2026-02-31"])
    assert.equal(careDateLabel(bad), "Date unreadable", String(bad));

  const f = fake({
    [`/v1/me/moliboos/${ID}/care?limit=20`]: {
      instanceId: ID,
      actions: [
        { action: "feed", performedAt: "garbage", createdAt: "" },
        { action: "play", performedAt: "", createdAt: "" },
        { action: "groom", performedAt: 42, createdAt: "" },
        { action: "chat", performedAt: "2026-02-31", createdAt: "" },
        { action: "", performedAt: "2026-12-14", createdAt: "" },
        { action: "dance", performedAt: "2026-12-13", createdAt: "" },
        { action: "  ", performedAt: "nope", createdAt: "2026-12-12T09:00:00.000Z" },
        null, "feed", 42, ["feed"],
      ],
      nextCursor: "cursor-3", hasMore: true,
    },
    [`/v1/me/moliboos/${ID}/care?cursor=cursor-3&limit=20`]: {
      instanceId: ID,
      actions: [null, { action: "", performedAt: "" }],
      nextCursor: "cursor-4", hasMore: true,
    },
  });
  const api = createMolibooApi(f.session);
  const page = await api.careHistory(ID);
  // Nothing is filtered: the visible history cannot silently understate
  // the server totals, and the cursor behind the page stays reachable.
  assert.equal(page.actions.length, 11);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, "cursor-3");
  assert.deepEqual(
    page.actions.map((a) => [careEntryLabel(a), careDateLabel(a.performedAt), a.unreadable]),
    [
      ["Fed", "Date unreadable", false],
      ["Played", "Date unreadable", false],
      ["Groomed", "Date unreadable", false],
      ["Chatted", "Date unreadable", false],
      ["Care recorded", "14 December 2026", false],
      ["dance", "13 December 2026", false],
      ["Care record could not be read", "Date unreadable", true],
      ["Care record could not be read", "Date unreadable", true],
      ["Care record could not be read", "Date unreadable", true],
      ["Care record could not be read", "Date unreadable", true],
      ["Care record could not be read", "Date unreadable", true],
    ],
  );
  // A malformed date marks no button done; a real dated row still does.
  assert.deepEqual([...careDoneOn(page.actions, "2026-12-13")], ["dance"]);
  // A whole page of unreadable rows still renders rows, so the Earlier
  // care door (history non-empty, hasMore, cursor) is never stranded.
  const malformed = await api.careHistory(ID, page.nextCursor);
  assert.equal(malformed.actions.length, 2);
  assert.ok(malformed.actions.every((a) => a.unreadable && a.performedAt === null));
  assert.equal(malformed.hasMore, true);
  assert.equal(malformed.nextCursor, "cursor-4");
  // Wiring: the surface renders through these helpers and puts no
  // malformed string in a datetime attribute.
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  assert.match(care, /careEntryLabel\(entry\)/);
  assert.match(care, /datetime=\{entry\.performedAt \?\? undefined\}/);
  assert.doesNotMatch(care, /function utcDate/);
});

test("care POST path: one canonical date, malformed re-taps add and mark nothing", async () => {
  // Review 6364188587 blocker, exercised through recordCare itself and
  // the state transition the component applies, tap after tap — the old
  // code canonicalised only the inserted row, so confirmed and the
  // duplicate check held the raw string and every re-tap after an empty
  // or garbage POST date appended another synthetic history row.
  const older: CareEntry = { action: "play", performedAt: "2026-12-14", createdAt: "2026-12-14T08:00:00.000Z", unreadable: false };
  const post = (performedAt: unknown, created = true, action = "feed") =>
    fake({
      [`POST /v1/me/moliboos/${ID}/care`]: {
        instanceId: ID, action, performedAt, created, bonding,
      },
    });

  for (const bad of ["", "   ", "garbage", "2026-02-31", "2026-12-15T00:00:00.000Z", 42, null]) {
    const f = post(bad);
    const api = createMolibooApi(f.session);
    let state = { history: [older], confirmed: {} as Record<string, string>, notice: "" };
    for (let tap = 0; tap < 3; tap++) {
      const result = await api.recordCare(ID, "feed");
      assert.equal(result.performedAt, null, String(bad));
      // The server totals still arrive as sent; only the day is unproven.
      assert.equal(result.bonding.totalCareActions, 27);
      state = applyCareResult(state.history, state.confirmed, result, "2026-12-15");
    }
    assert.equal(f.calls.length, 3);
    assert.ok(f.calls.every((c) => c.method === "POST"));
    // No synthetic row accumulated, the loaded history is untouched,
    // nothing is confirmed or marked done, and the notice claims no day.
    assert.deepEqual(state.history, [older], String(bad));
    assert.deepEqual(state.confirmed, {}, String(bad));
    assert.deepEqual([...careDoneOn(state.history, "2026-12-15")], []);
    assert.match(state.notice, /could not be read/);
    assert.doesNotMatch(state.notice, /today looked after/);
  }
  // An unreadable date on an already-recorded answer is no more proven.
  const stale = post("garbage", false);
  const staleState = applyCareResult([older], {}, await createMolibooApi(stale.session).recordCare(ID, "feed"), "2026-12-15");
  assert.deepEqual(staleState.history, [older]);
  assert.deepEqual(staleState.confirmed, {});

  // A whitespace-padded valid date canonicalises once: confirmed, the
  // duplicate check and the row all hold the same value, so re-taps
  // neither duplicate the row nor leave the button unmarked.
  const f = post(" 2026-12-15 ");
  const api = createMolibooApi(f.session);
  let state = { history: [older], confirmed: {} as Record<string, string>, notice: "" };
  for (let tap = 0; tap < 3; tap++) {
    const result = await api.recordCare(ID, "feed");
    assert.equal(result.performedAt, "2026-12-15");
    state = applyCareResult(state.history, state.confirmed, result, "2026-12-15");
  }
  assert.deepEqual(state.history, [
    { action: "feed", performedAt: "2026-12-15", createdAt: "", unreadable: false },
    older,
  ]);
  assert.deepEqual(state.confirmed, { feed: "2026-12-15" });
  assert.deepEqual([...careDoneOn(state.history, "2026-12-15")], ["feed"]);
  assert.equal(state.notice, "Fed. That is today looked after.");

  // A row the history already holds is not inserted again, and the
  // already-recorded answer keeps its own honest notice.
  const again = post("2026-12-15", false);
  const againState = applyCareResult(
    state.history, {}, await createMolibooApi(again.session).recordCare(ID, "feed"), "2026-12-15",
  );
  assert.deepEqual(againState.history, state.history);
  assert.deepEqual(againState.confirmed, { feed: "2026-12-15" });
  assert.match(againState.notice, /once a day is enough/);

  // Wiring: the component applies this transition and never touches the
  // POST date itself, so no call site can reintroduce the raw string.
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  assert.match(care, /applyCareResult\(history, confirmed, result, today\)/);
  assert.doesNotMatch(care, /result\.performedAt/);
});

test("care POST honesty: another valid day, padded and unknown actions claim nothing", async () => {
  // Review 6364281752 caveats, through recordCare and the component's
  // transition: a strictly valid 9999-12-31 was inserted while the notice
  // said today, and a padded action matched no button. No plausibility
  // range is invented here — a date either is the UTC day the page derives
  // done from, or it is not.
  const TODAY = "2026-12-15";
  const older: CareEntry = { action: "play", performedAt: "2026-12-14", createdAt: "2026-12-14T08:00:00.000Z", unreadable: false };
  const post = (performedAt: unknown, created = true, action: unknown = "feed") =>
    fake({ [`POST /v1/me/moliboos/${ID}/care`]: { instanceId: ID, action, performedAt, created, bonding } });
  const tapThrice = async (f: ReturnType<typeof fake>) => {
    const api = createMolibooApi(f.session);
    let state = { history: [older], confirmed: {} as Record<string, string>, notice: "" };
    const totals: number[] = [];
    for (let tap = 0; tap < 3; tap++) {
      const result = await api.recordCare(ID, "feed");
      totals.push(result.bonding.totalCareActions, result.bonding.totalCareDays);
      state = applyCareResult(state.history, state.confirmed, result, TODAY);
    }
    assert.equal(f.calls.length, 3);
    // The server totals arrive as sent on every answer, whatever the day.
    assert.deepEqual(totals, [27, 12, 27, 12, 27, 12]);
    return state;
  };

  // Yesterday, tomorrow and the far future, created and already-recorded:
  // the notice names the server's date, never the day on screen, and three
  // taps insert no local row (the loaded page is the server's cursor read;
  // a reload shows the real row in its real place) and confirm nothing.
  for (const [date, label, created] of [
    ["2026-12-14", "14 December 2026", true],
    ["2026-12-16", "16 December 2026", true],
    ["9999-12-31", "31 December 9999", true],
    ["9999-12-31", "31 December 9999", false],
    ["2026-12-14", "14 December 2026", false],
  ] as const) {
    const state = await tapThrice(post(date, created));
    assert.deepEqual(state.history, [older], date);
    assert.deepEqual(state.confirmed, {}, date);
    assert.deepEqual([...careDoneOn(state.history, TODAY)], [], date);
    assert.ok(state.notice.includes(label), state.notice);
    assert.match(state.notice, /not the day this page is showing/);
    assert.match(state.notice, created ? /recorded this care for/ : /already recorded for/);
    assert.doesNotMatch(state.notice, /today/i);
  }

  // The day on screen still works exactly as before, padded action and
  // all: one canonical row over three taps, button done, honest notice.
  const padded = await tapThrice(post(TODAY, true, "  feed  "));
  assert.deepEqual(padded.history, [
    { action: "feed", performedAt: TODAY, createdAt: "", unreadable: false },
    older,
  ]);
  assert.deepEqual(padded.confirmed, { feed: TODAY });
  assert.deepEqual([...careDoneOn(padded.history, TODAY)], ["feed"]);
  assert.equal(padded.notice, "Fed. That is today looked after.");
  const already = applyCareResult(
    padded.history, {}, await createMolibooApi(post(TODAY, false, " feed ").session).recordCare(ID, "feed"), TODAY,
  );
  assert.deepEqual(already.history, padded.history);
  assert.match(already.notice, /Already fed today — once a day is enough/);

  // Trimming manufactures no match: unknown, near-miss, prototype-shaped
  // and app-only chat answers to a web POST mark no button and accumulate
  // nothing over three taps, even dated the day on screen.
  for (const action of ["dance", "  dance  ", " feedx ", "Feed", "__proto__", "toString", "chat", " chat "]) {
    const state = await tapThrice(post(TODAY, true, action));
    assert.deepEqual(state.history, [older], action);
    assert.deepEqual(state.confirmed, {}, action);
    assert.deepEqual([...careDoneOn(state.history, TODAY)], [], action);
    assert.match(state.notice, /cannot match to Feed, Play or Groom/);
    assert.doesNotMatch(state.notice, /today/i);
  }

  // The read boundary canonicalises the same known set, so a padded loaded
  // row marks its button done while an unknown row stays verbatim.
  const read = fake({
    [`/v1/me/moliboos/${ID}/care?limit=20`]: {
      instanceId: ID,
      actions: [
        { action: " groom ", performedAt: TODAY, createdAt: "" },
        { action: " dance ", performedAt: TODAY, createdAt: "" },
        { action: " chat ", performedAt: TODAY, createdAt: "" },
      ],
      nextCursor: "cursor-9", hasMore: true,
    },
  });
  const page = await createMolibooApi(read.session).careHistory(ID);
  assert.deepEqual(page.actions.map((a) => a.action), ["groom", " dance ", "chat"]);
  assert.equal(page.nextCursor, "cursor-9");

  // Wiring: the care path assigns the server totals, passes the same today
  // the done buttons derive from, and never touches the history cursor.
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  const careFn = care.slice(care.indexOf("async function care("), care.indexOf("onMount("));
  assert.match(careFn, /bonding = result\.bonding;/);
  assert.match(careFn, /applyCareResult\(history, confirmed, result, today\)/);
  assert.doesNotMatch(careFn, /nextCursor|hasMore/);
  assert.match(care, /careDoneOn\(history, today\)/);
});

test("care day rollover and year honesty: UTC midnight, 0000 stays 0000", async () => {
  // Review 6364376388 minor caveats only. Today was fixed at component
  // creation, so a page open across UTC midnight refused the new server
  // day until a reload; and Intl rendered the strictly valid 0000-02-29
  // as "29 February 1", indistinguishable from year 1. No plausibility
  // range, contract or dedupe change -- a valid date is still simply the
  // day on screen or not, and reads as the server sent it.
  assert.equal(msUntilUtcMidnight(new Date("2026-12-15T23:59:59.500Z")), 500);
  assert.equal(msUntilUtcMidnight(new Date("2026-12-15T23:59:59.999Z")), 1);
  assert.equal(msUntilUtcMidnight(new Date("2026-12-16T00:00:00.000Z")), 86_400_000);
  assert.equal(msUntilUtcMidnight(new Date("2026-12-15T12:00:00.000Z")), 43_200_000);
  // The boundary it lands on is the real next UTC day, leap day and new
  // year included, and never a local midnight.
  for (const [at, next] of [
    ["2026-12-15T23:30:00.000Z", "2026-12-16"],
    ["2024-02-28T23:59:00.000Z", "2024-02-29"],
    ["2026-12-31T23:00:00.000Z", "2027-01-01"],
  ] as const) {
    const now = new Date(at);
    assert.equal(utcToday(new Date(now.getTime() + msUntilUtcMidnight(now))), next, at);
    // A hair before the boundary is still the old day, so an early timer
    // reschedules for the remainder instead of rolling over twice.
    assert.equal(utcToday(new Date(now.getTime() + msUntilUtcMidnight(now) - 1)), utcToday(now), at);
  }

  assert.equal(careDateLabel("0000-02-29"), "29 February 0000");
  assert.equal(careDateLabel("0001-02-28"), "28 February 0001");
  assert.notEqual(careDateLabel("0000-02-29"), careDateLabel("0001-02-28"));
  assert.equal(careDateLabel("0099-12-31"), "31 December 0099");
  assert.equal(careDateLabel("9999-12-31"), "31 December 9999");
  assert.equal(careDateLabel("2024-02-29"), "29 February 2024");
  assert.equal(careDateLabel("2026-12-15"), "15 December 2026");
  assert.equal(careDateLabel("2026-02-31"), "Date unreadable");

  // Through the POST path itself: 0000-02-29 is named as sent, is not the
  // day on screen, and three taps still add no row and mark nothing done.
  const older: CareEntry = { action: "play", performedAt: "2026-12-14", createdAt: "2026-12-14T08:00:00.000Z", unreadable: false };
  const f = fake({
    [`POST /v1/me/moliboos/${ID}/care`]: {
      instanceId: ID, action: "feed", performedAt: "0000-02-29", created: true, bonding,
    },
  });
  const api = createMolibooApi(f.session);
  let state = { history: [older], confirmed: {} as Record<string, string>, notice: "" };
  for (let tap = 0; tap < 3; tap++) {
    const result = await api.recordCare(ID, "feed");
    assert.equal(result.bonding.totalCareActions, 27);
    state = applyCareResult(state.history, state.confirmed, result, "2026-12-15");
  }
  assert.equal(f.calls.length, 3);
  assert.deepEqual(state.history, [older]);
  assert.deepEqual(state.confirmed, {});
  assert.deepEqual([...careDoneOn(state.history, "2026-12-15")], []);
  assert.ok(state.notice.includes("29 February 0000"), state.notice);
  assert.match(state.notice, /not the day this page is showing/);
  assert.doesNotMatch(state.notice, /today/i);

  // Wiring, the part no helper can prove: today is state, a midnight
  // timer rolls it and is cleared on unmount, and the care path re-reads
  // the day first in case a background timer was delayed. There is still
  // no rendered-component proof here.
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  assert.match(care, /let today = \$state\(utcToday\(\)\);/);
  assert.doesNotMatch(care, /const today =/);
  assert.match(care, /\}, msUntilUtcMidnight\(\)\);/);
  assert.match(care, /clearTimeout\(timer\);/);
  const careFn = care.slice(care.indexOf("async function care("), care.indexOf("onMount("));
  assert.match(careFn, /refreshToday\(\);/);
  assert.ok(careFn.indexOf("refreshToday();") < careFn.indexOf("api.recordCare"));
  assert.match(careFn, /applyCareResult\(history, confirmed, result, today\)/);
});

test("care return refresh and page dedupe: stale done frees, rows never repeat", () => {
  // Review 6364478849 residuals. (1) If the UTC-midnight callback has not
  // run after the boundary, a button already disabled as done cannot
  // reach the care path re-read, so returning to the page must re-read
  // today. (2) more() appended pages without dedupe.
  const row = (action: string, performedAt: string | null, unreadable = false): CareEntry =>
    ({ action, performedAt, createdAt: "", unreadable });
  const loaded = [
    row("feed", "2026-12-15"),
    row("chat", "2026-12-15"),
    row("dance", "2026-12-15"),
    row("", null, true),
    row("play", null),
    row("", "2026-12-15"),
  ];
  const page = [
    row("feed", "2026-12-15"), // overlap with loaded: dropped
    row("chat", "2026-12-15"), // app-recorded contract action: dropped
    row("feed", "2026-12-14"), // another day: kept
    row("feed", "2026-12-14"), // duplicate inside the page: dropped
    row("groom", "2026-12-15"), // another action that day: kept
    row("dance", "2026-12-15"), // unknown: no provable identity, kept
    row("", null, true), // unreadable shell: kept, never collapsed
    row("play", null), // undated: kept
    row("", "2026-12-15"), // blank dated: kept
  ];
  assert.deepEqual(appendCarePage(loaded, page), [
    ...loaded,
    row("feed", "2026-12-14"),
    row("groom", "2026-12-15"),
    row("dance", "2026-12-15"),
    row("", null, true),
    row("play", null),
    row("", "2026-12-15"),
  ]);
  // A page that is only overlap changes nothing, and an empty page neither.
  assert.equal(appendCarePage(loaded, [row("feed", "2026-12-15")]), loaded);
  assert.equal(appendCarePage(loaded, []), loaded);
  // The optimistic today row applyCareResult inserts is the same identity,
  // so the real row arriving on a later page does not repeat it.
  const applied = applyCareResult([], {}, {
    action: "feed", performedAt: "2026-12-16", created: true,
    bonding: { currentStreak: 1, longestStreak: 1, totalCareDays: 1, totalCareActions: 1, lastCareDate: "2026-12-16", bondLevel: 1 },
  }, "2026-12-16");
  assert.deepEqual(appendCarePage(applied.history, [row("feed", "2026-12-16")]), applied.history);

  // Wiring, the part no helper can prove; still no rendered proof.
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  const moreFn = care.slice(care.indexOf("async function more("), care.indexOf("async function care("));
  assert.match(moreFn, /history = appendCarePage\(history, page\.actions\);/);
  assert.doesNotMatch(moreFn, /\[\.\.\.history, \.\.\.page\.actions\]/);
  // The cursor advances from the page as sent, after the dedupe.
  assert.ok(moreFn.indexOf("appendCarePage") < moreFn.indexOf("careHistoryCursor(requestedCursors, page)"));
  const mount = care.slice(care.indexOf("onMount("));
  assert.match(mount, /document\.addEventListener\("visibilitychange", onReturn\);/);
  assert.match(mount, /window\.addEventListener\("focus", onReturn\);/);
  assert.match(mount, /if \(document\.visibilityState !== "visible"\) return;/);
  const onReturn = mount.slice(mount.indexOf("const onReturn"), mount.indexOf("document.addEventListener"));
  assert.match(onReturn, /refreshToday\(\);/);
  assert.ok(onReturn.indexOf("refreshToday();") < onReturn.indexOf("schedule();"));
  // Both listeners and the timer are released on unmount.
  assert.match(mount, /document\.removeEventListener\("visibilitychange", onReturn\);/);
  assert.match(mount, /window\.removeEventListener\("focus", onReturn\);/);
  assert.match(mount, /return \(\) => \{\s+clearTimeout\(timer\);/);
});

test("care first page: only provable internal duplicates fall out", () => {
  // Review 6364570518 residual: more() deduped its pages, but load()
  // kept the first page as sent, so a duplicate already inside it
  // showed the same care twice. The first page goes through the same
  // helper with an empty history: a duplicate falls out only where
  // the identity is provable -- a known contract action on a strictly
  // valid date in its canonical form -- and every other row is kept,
  // however often an identical-looking one arrives.
  const row = (action: string, performedAt: string | null, unreadable = false): CareEntry =>
    ({ action, performedAt, createdAt: "", unreadable });
  const first = [
    row("feed", "2026-12-15"),
    row("dance", "2026-12-15"), // unknown: kept
    row("feed", "2026-12-15"), // provable duplicate: dropped
    row("chat", "2026-12-15"),
    row("chat", "2026-12-15"), // app-recorded contract action: dropped
    row("feed", "2026-12-14"), // another day: kept
    row("groom", "2026-12-15"), // another action that day: kept
    row("dance", "2026-12-15"), // unknown again: still kept
    row("", "2026-12-15"), // blank dated, twice: both kept
    row("", "2026-12-15"),
    row("play", null), // undated, twice: both kept
    row("play", null),
    row("", null, true), // unreadable shell, twice: both kept
    row("", null, true),
    row("feed", "2026-02-31"), // impossible date, twice: both kept
    row("feed", "2026-02-31"),
    row("feed", " 2026-12-13 "), // not the canonical date, twice: both kept
    row("feed", " 2026-12-13 "),
    row(" feed ", "2026-12-13"), // not a canonical action, twice: both kept
    row(" feed ", "2026-12-13"),
    row("feed", "2026-12-12", true), // marked unreadable, twice: both kept
    row("feed", "2026-12-12", true),
  ];
  // Order is the page's own; only the two provable duplicates fall out.
  assert.deepEqual(appendCarePage([], first), [
    ...first.slice(0, 2),
    first[3],
    ...first.slice(5),
  ]);
  assert.deepEqual(appendCarePage([], []), []);
  assert.deepEqual(
    appendCarePage([], [row("feed", "2026-12-15"), row("feed", "2026-12-15"), row("feed", "2026-12-15")]),
    [row("feed", "2026-12-15")],
  );

  // Wiring, the part no helper can prove; still no rendered proof.
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  const loadFn = care.slice(care.indexOf("async function load("), care.indexOf("async function more("));
  assert.match(loadFn, /history = appendCarePage\(\[\], care\.value\.actions\);/);
  assert.doesNotMatch(loadFn, /history = care\.value\.actions;/);
  // The cursor and hasMore stay the first page's as sent, judged by
  // careHistoryCursor after the dedupe, so a deduped first page
  // cannot strand the rest.
  assert.match(loadFn, /const cursor = careHistoryCursor\(requestedCursors, care\.value\);/);
  assert.match(loadFn, /nextCursor = cursor\.nextCursor;/);
  assert.match(loadFn, /hasMore = cursor\.hasMore;/);
  assert.ok(loadFn.indexOf("appendCarePage") < loadFn.indexOf("careHistoryCursor(requestedCursors, care.value)"));
});

test("empty first care page: earlier care stays reachable, never loops", () => {
  // Review 6364684069 residual: a first page sent genuinely empty with
  // hasMore and a cursor hid Earlier care behind the history length.
  // The helper is the provable half; the template wiring below is
  // source-pinned only, still no rendered proof.
  // Empty or not, hasMore with a real cursor offers one more page, and
  // the cursor is kept exactly as sent, padding included.
  assert.deepEqual(careHistoryCursor([], { nextCursor: "c1", hasMore: true }),
    { nextCursor: "c1", hasMore: true, stalled: null });
  assert.deepEqual(careHistoryCursor([], { nextCursor: " c1 ", hasMore: true }),
    { nextCursor: " c1 ", hasMore: true, stalled: null });
  // Review 6364755560: hasMore with a missing or blank cursor is an
  // incomplete history under its own reason, never the end and never
  // a dead Earlier care button -- on the first page, where zero rows
  // used to hide the section outright, and on a later page alike.
  // No cursor is invented for it.
  for (const page of [
    { nextCursor: null, hasMore: true },
    { nextCursor: "", hasMore: true },
    { nextCursor: "   ", hasMore: true },
  ]) {
    assert.deepEqual(careHistoryCursor([], page),
      { nextCursor: null, hasMore: false, stalled: "missing-cursor" });
    assert.deepEqual(careHistoryCursor(["c1"], page),
      { nextCursor: null, hasMore: false, stalled: "missing-cursor" });
    assert.deepEqual(careHistoryCursor(["c1", "c2"], page),
      { nextCursor: null, hasMore: false, stalled: "missing-cursor" });
  }
  // hasMore false is the end whatever came with it, missing cursor
  // included, so a finished history is never called incomplete.
  for (const requested of [[], ["c1"]]) {
    assert.deepEqual(careHistoryCursor(requested, { nextCursor: null, hasMore: false }),
      { nextCursor: null, hasMore: false, stalled: null });
    assert.deepEqual(careHistoryCursor(requested, { nextCursor: "   ", hasMore: false }),
      { nextCursor: null, hasMore: false, stalled: null });
  }
  assert.deepEqual(careHistoryCursor([], { nextCursor: "c1", hasMore: false }),
    { nextCursor: "c1", hasMore: false, stalled: null });
  // Repeated empty pages whose cursor advances each stay reachable,
  // one manual request at a time.
  assert.deepEqual(careHistoryCursor(["c1"], { nextCursor: "c2", hasMore: true }),
    { nextCursor: "c2", hasMore: true, stalled: null });
  assert.deepEqual(careHistoryCursor(["c1", "c2"], { nextCursor: "c3", hasMore: true }),
    { nextCursor: "c3", hasMore: true, stalled: null });
  // Non-advance and cycles stall plainly instead of offering a cursor
  // already sent; a padded lookalike is a different cursor as sent.
  assert.deepEqual(careHistoryCursor(["c1"], { nextCursor: "c1", hasMore: true }),
    { nextCursor: "c1", hasMore: false, stalled: "repeated-cursor" });
  assert.deepEqual(careHistoryCursor(["c1", "c2"], { nextCursor: "c1", hasMore: true }),
    { nextCursor: "c1", hasMore: false, stalled: "repeated-cursor" });
  assert.deepEqual(careHistoryCursor(["c1"], { nextCursor: " c1 ", hasMore: true }),
    { nextCursor: " c1 ", hasMore: true, stalled: null });
  // The end of a stalled-looking history is just the end.
  assert.deepEqual(careHistoryCursor(["c1"], { nextCursor: "c1", hasMore: false }),
    { nextCursor: "c1", hasMore: false, stalled: null });

  // Wiring, the part no helper can prove; still no rendered proof.
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  const moreFn = care.slice(care.indexOf("async function more("), care.indexOf("async function care("));
  // One manual request with the cursor as sent, guarded while loading;
  // no automatic retry or loop anywhere in the path.
  assert.match(moreFn, /if \(!nextCursor \|\| !hasMore \|\| loadingMore\) return;/);
  assert.match(moreFn, /const sent = nextCursor;/);
  assert.match(moreFn, /api\.careHistory\(instanceId, sent\)/);
  assert.doesNotMatch(moreFn, /while|for \(|setTimeout|void more|await more/);
  // A cursor is marked sent only after its page arrived, so a failed
  // page keeps the same cursor to retry.
  assert.ok(moreFn.indexOf("api.careHistory") < moreFn.indexOf("requestedCursors = [...requestedCursors, sent];"));
  assert.match(moreFn, /historyStalled = cursor\.stalled;/);
  // The history section, its inline error and the button no longer
  // hide behind the row count; the plain error state is only for a
  // failure with nothing loaded and nowhere to go.
  assert.match(care, /\{#if historyError && history\.length === 0 && !hasMore && !historyStalled\}/);
  assert.match(care, /\{:else if history\.length \|\| hasMore \|\| historyStalled\}/);
  assert.doesNotMatch(care, /\{:else if history\.length\}/);
  assert.match(care, /This page of your care history came back empty, but modula says there is earlier care\./);
  assert.match(care, /already loaded, so earlier care cannot be reached from here\./);
  assert.match(care, /\{#if hasMore\}\s+<button[^>]*disabled=\{loadingMore\} onclick=\{\(\) => void more\(\)\}>/);
  assert.match(care, /Load care history again/);
  // The missing-cursor state says its own thing as a status, rows or
  // none -- the section above already opens on historyStalled alone
  // -- and its only door is the same manual reload, since hasMore is
  // false and Earlier care renders on hasMore only.
  assert.match(care, /\{#if historyStalled === "missing-cursor"\}\s+<p class="note" role="status">modula says there is earlier care, but did not send a way to reach it, so this history may be incomplete\.<\/p>/);
  assert.match(care, /\{:else if historyStalled\}\s+<button[^>]*onclick=\{\(\) => void load\(\)\}>Load care history again<\/button>/);
  // Rows are kept before the stall is judged on both paths, and a
  // successful reload forgets the sent cursors before judging its
  // fresh first page, so a cursor sent earlier this visit
  // cannot stall the new one.
  const loadFn = care.slice(care.indexOf("async function load("), care.indexOf("async function more("));
  assert.ok(loadFn.indexOf("appendCarePage([], care.value.actions)") < loadFn.indexOf("careHistoryCursor(requestedCursors, care.value)"));
  // Presence before order (review 6364820169): the order pin alone
  // would pass at index -1 if the reset line were removed.
  assert.match(loadFn, /requestedCursors = \[\];/);
  assert.match(loadFn, /careHistoryCursor\(requestedCursors, care\.value\)/);
  assert.ok(loadFn.indexOf("requestedCursors = [];") < loadFn.indexOf("careHistoryCursor(requestedCursors, care.value)"));
  assert.match(loadFn, /historyStalled = cursor\.stalled;/);
  assert.ok(moreFn.indexOf("appendCarePage(history, page.actions)") < moreFn.indexOf("careHistoryCursor(requestedCursors, page)"));
  // A failed usable-cursor page is untouched by all of this: the
  // catch marks nothing sent, moves no cursor and sets no stall, so
  // the same cursor stays there to retry by hand.
  const catchFn = moreFn.slice(moreFn.indexOf("} catch (e) {"));
  assert.doesNotMatch(catchFn, /requestedCursors|nextCursor =|hasMore =|historyStalled =/);
});

test("care reload and POST never overlap: no older read over a confirmed action", () => {
  // Review 6364820169 residual: the reload doors stayed clickable
  // while a care POST was busy and the POST was not sequenced, so a
  // load whose reads began before that POST committed could land
  // after it and overwrite bonding and history with the older read.
  // The fix is mutual exclusion in the functions themselves, with
  // the doors honest about it. Component wiring is source-pinned
  // only; still no rendered proof. Presence is pinned before every
  // order pin, so no order pin can pass at index -1.
  const care = readFileSync("apps/web/src/lib/app/domains/moliboo/MolibooCare.svelte", "utf8");
  const loadFn = care.slice(care.indexOf("async function load("), care.indexOf("async function more("));
  const moreFn = care.slice(care.indexOf("async function more("), care.indexOf("async function care("));
  const careFn = care.slice(care.indexOf("async function care("), care.indexOf("onMount(() => {"));

  // A load refuses while a POST is busy, before the sequencer moves
  // -- so a refused reload cannot stale an earlier-care page already
  // in flight -- and before either read is sent. Its own flag is set
  // synchronously before the reads, which is what the mirror guard
  // below sees.
  assert.match(loadFn, /if \(busy\) return;/);
  assert.match(loadFn, /const isCurrent = sequencer\.begin\(\);/);
  assert.match(loadFn, /loadState = "loading";/);
  assert.match(loadFn, /api\.bonding\(instanceId\)/);
  assert.ok(loadFn.indexOf("if (busy) return;") < loadFn.indexOf("sequencer.begin()"));
  assert.ok(loadFn.indexOf("if (busy) return;") < loadFn.indexOf("api.bonding"));
  assert.ok(loadFn.indexOf('loadState = "loading";') < loadFn.indexOf("api.bonding"));
  assert.doesNotMatch(loadFn, /recordCare/);

  // The mirror: no POST while a load is in flight or has not landed
  // ready, whatever the template is showing. The busy flag is set
  // synchronously before the POST is sent and cleared in a finally,
  // so every settled outcome -- confirmed, refused or failed --
  // gives the reload doors back instead of trapping the person.
  // Nothing here queues a reload or retries on its own.
  assert.match(careFn, /if \(busy \|\| loadState !== "ready"\) return;/);
  assert.match(careFn, /busy = action;/);
  assert.match(careFn, /api\.recordCare\(instanceId, action\)/);
  assert.ok(careFn.indexOf('if (busy || loadState !== "ready") return;') < careFn.indexOf("busy = action;"));
  assert.ok(careFn.indexOf("busy = action;") < careFn.indexOf("api.recordCare"));
  assert.match(careFn, /\} finally \{\s+busy = null;\s+\}/);
  assert.doesNotMatch(careFn, /load\(\)|setTimeout/);

  // Both reload doors reachable beside the care buttons say the same
  // thing the guard does, rather than staying clickable and doing
  // nothing: the stall reload disables, and the history error --
  // whose shared state component has no disabled retry -- offers no
  // retry until the POST settles, then offers the same one again.
  // The bonding error retry needs neither: a POST requires ready and
  // a load cannot start while one is busy, so busy and that error
  // cannot stand together.
  assert.match(care, /\{:else if historyStalled\}\s+<button[^>]*disabled=\{!!busy\} onclick=\{\(\) => void load\(\)\}>Load care history again<\/button>/);
  assert.match(care, /title="Care history did not load"[^>]*retry=\{busy \? undefined : \(\) => void load\(\)\}/);
  assert.match(care, /disabled=\{done\.has\(action\) \|\| !!busy\}/);

  // Earlier care is deliberately not locked out: a page landing
  // beside a POST appends against the history as it stands on
  // arrival and touches neither bonding nor the confirmed mark, so
  // the confirmed row, the done mark and the totals all survive it,
  // and its own cursor, stall and manual retry are unchanged.
  assert.match(moreFn, /history = appendCarePage\(history, page\.actions\);/);
  assert.doesNotMatch(moreFn, /bonding =|confirmed =|recordCare/);
  assert.match(care, /\{#if hasMore\}\s+<button[^>]*disabled=\{loadingMore\} onclick=\{\(\) => void more\(\)\}>/);
});
