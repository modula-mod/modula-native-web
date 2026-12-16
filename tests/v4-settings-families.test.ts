// B10 contract tests. Fixtures are the deployed fd79f336 shapes cited in
// families.ts (settings-v2/preferences.ts + service.ts, register-routes.ts
// privacy, domains/messaging/service.ts privacy/Focus, notifications/
// preferences.ts + push/service.ts quiet hours, greenfield-contracts
// appearance, account-data/service.ts, register-legal-policy-routes.ts,
// domains/system/status.ts, support/service.ts) — invented values, real keys.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  APP_PREFERENCE_KEYS, createFamiliesApi, createLatestRequest, focusLabel, normalizeAccessibility,
  normalizeDeletion, normalizeDelivery, normalizeExport, normalizeFocus,
  normalizeMessagingPrivacy, normalizePolicies, normalizePolicyText,
  normalizePreferences, normalizeStatus, normalizeSupport, preferencePatch,
} from "../apps/web/src/lib/app/domains/settings-families/families";
import { createAppApi } from "../apps/web/src/lib/app/api";
import { ApiError } from "../packages/api-client/src/client";

const prefsWire = {
  preferences: {
    "feed.defaultMode": "for-you", "feed.mediaOnly": true, "feed.hideModulePosts": false,
    "feed.showReplies": true, "digests.weekly": true, "digests.morning": false,
    "digests.timeZone": "Europe/London", announcements: true, "time.use24h": true,
    "time.relative": false, "units.distance": "metric", "units.temperature": "c",
    "feed.invented": true,
  },
  version: 4, updatedAt: "2026-12-15T10:00:00.000Z",
  digests: { deliveryEmail: "a•••@example.com", emailVerified: true, weeklyEnabled: true,
    morningEnabled: false, announcementsEnabled: true, timeZone: "Europe/London",
    schedule: { morning: "Daily", weekly: "Mondays" }, recent: [] },
};

test("app preferences: closed exact keys, unknown dropped, bad enum dropped", () => {
  assert.equal(APP_PREFERENCE_KEYS.length, 12);
  const p = normalizePreferences(prefsWire);
  assert.equal(p.values["feed.defaultMode"], "for-you");
  assert.equal(p.values["digests.timeZone"], "Europe/London");
  assert.equal("feed.invented" in p.values, false);
  assert.equal(p.digestEmail, "a•••@example.com");
  const bad = normalizePreferences({ preferences: { "units.distance": "leagues", "feed.mediaOnly": "yes" }, version: 1 });
  assert.deepEqual(bad.values, {});
  assert.deepEqual(preferencePatch("feed.mediaOnly", true), { preferences: { "feed.mediaOnly": true } });
});

test("messaging privacy and Focus keep their exact enums", () => {
  assert.deepEqual(normalizeMessagingPrivacy({ privacy: { readReceipts: true, typingIndicators: false,
    presenceVisibility: "nobody", notificationPreview: "name_only", version: 2 } }),
    { readReceipts: true, typingIndicators: false, presenceVisibility: "nobody", notificationPreview: "name_only", version: 2 });
  assert.equal(normalizeMessagingPrivacy({ privacy: { readReceipts: true } }), null);
  assert.deepEqual(normalizeFocus({ invisible: true, idlePinned: false, effectiveStatus: "invisible" }),
    { invisible: true, idlePinned: false, effectiveStatus: "invisible" });
  assert.equal(focusLabel("online"), "Online Focus");
  assert.equal(normalizeFocus({ invisible: "yes" }), null);
});

test("delivery: frequency, bundle, canonical quiet hours; malformed time refused", () => {
  const d = normalizeDelivery({ frequency: "daily", bundleStyle: "focus", version: 7,
    quietHours: { enabled: true, start: "22:00", end: "07:00", timezone: "Europe/London",
      manualActive: false, manualUntil: null, activeNow: true, effectiveEndsAt: null } });
  assert.equal(d.frequency, "daily"); assert.equal(d.quiet?.activeNow, true);
  assert.equal(normalizeDelivery({ quietHours: { enabled: true, start: "10pm", end: "07:00", timezone: "UTC" } }).quiet, null);
  assert.equal(normalizeDelivery({ frequency: "sometimes" }).frequency, null);
});

test("accessibility offers only honoured flags; data reads normalise snake_case export", () => {
  assert.deepEqual(normalizeAccessibility({ mode: "dark", variant: "forest", surface: "glass",
    textScale: 1.2, boldText: true, reduceMotion: true, reduceTransparency: false,
    increaseContrast: true, version: 3 }),
    { reduceMotion: true, reduceTransparency: false, increaseContrast: true, version: 3 });
  assert.deepEqual(normalizeExport({ request: { data_request_id: "x", state: "READY",
    created_at: "2026-12-14T00:00:00.000Z", completed_at: null, expires_at: "2026-12-21T00:00:00.000Z" } }),
    { exportState: "READY", exportExpiresAt: "2026-12-21T00:00:00.000Z" });
  assert.deepEqual(normalizeExport({ request: null }), { exportState: null, exportExpiresAt: null });
  assert.deepEqual(normalizeDeletion({ request: null, gracePeriodDays: 7 }),
    { deletionState: null, deletionScheduledFor: null, gracePeriodDays: 7 });
});

test("legal drafts stay drafts, status and support keep measured fields", () => {
  const docs = normalizePolicies({ documents: [{ documentId: "privacy", effectiveVersion: null,
    versions: [{ documentId: "privacy", version: "2026-10-03", status: "draft", title: "Privacy policy" }] }] });
  assert.equal(docs[0]?.effectiveVersion, null); assert.equal(docs[0]?.status, "draft");
  assert.deepEqual(normalizePolicyText({ versions: [
    { version: "2026-09-01", status: "effective", summary: "old", sections: [] },
    { version: "2026-10-03", status: "draft", summary: "S", sections: [{ heading: "H", paragraphs: ["P"] }] }] }),
    { version: "2026-10-03", status: "draft", summary: "S", sections: [{ heading: "H", paragraphs: ["P"] }] });
  assert.equal(normalizeStatus({ status: "operational", checkedAt: "t",
    release: { commit: "fd79f336abcd", builtAt: null },
    components: [{ id: "api", name: "API", state: "operational" }] })?.commit, "fd79f336abcd");
  assert.equal(normalizeSupport({ items: [{ caseId: "1", reference: "MOD-ABC", category: "bug",
    subject: "Thing", state: "open", createdAt: "t", updatedAt: "t" }], supportEmail: "help@example.com" }).cases[0]?.reference, "MOD-ABC");
});

test("API sends exact paths and bodies, versions only where the handler honours them", async () => {
  const calls: Array<[string, string, string?]> = [];
  const api = createFamiliesApi({
    authedJson: async <T>(p: string) => { calls.push(["GET", p]); return prefsWire as T; },
    authedFetch: async (p: string, init?: { method?: string; body?: string }) => {
      calls.push([init?.method ?? "", p, init?.body]);
      return p.includes("messaging") ? { privacy: { readReceipts: false, typingIndicators: true,
        presenceVisibility: "contacts", notificationPreview: "full", version: 3 } }
        : p.includes("focus") ? { invisible: true, idlePinned: false, effectiveStatus: "invisible" }
        : p.includes("privacy") ? { publicLikes: false } : prefsWire;
    },
  });
  await api.patchPreference("announcements", false);
  await api.patchMessagingPrivacy({ readReceipts: false }, 2);
  await api.patchFocus({ invisible: true });
  await api.patchPublicLikes(false);
  assert.deepEqual(calls, [
    ["PATCH", "/v1/accounts/me/app-preferences", JSON.stringify({ preferences: { announcements: false } })],
    ["PATCH", "/v1/messaging/privacy", JSON.stringify({ readReceipts: false, version: 2 })],
    ["PATCH", "/v1/presence/focus", JSON.stringify({ invisible: true })],
    ["PATCH", "/v1/accounts/me/privacy", JSON.stringify({ publicLikes: false })],
  ]);
});

test("families policies read itself refuses duplicate ids, no caller wrap needed", async () => {
  // Real exported read over fixtures, not a pin: a direct caller of
  // createFamiliesApi(...).policies() must get the same honest failure as
  // the public legal page, never a raw list with a repeated documentId.
  const paths: string[] = [];
  const read = (documents: unknown[]) => createFamiliesApi({
    authedJson: async <T>(p: string) => { paths.push(p); return { documents } as T; },
    authedFetch: async () => { throw new Error("read only"); },
  }).policies();
  const row = (documentId: string, title = documentId, effectiveVersion: string | null = null) =>
    ({ documentId, effectiveVersion,
       versions: [{ version: "d1", status: "draft", title }] });
  assert.deepEqual((await read([row("terms"), row("privacy")])).map((d) => d.documentId),
    ["terms", "privacy"]);
  assert.deepEqual(await read([]), []);
  // Exact ids only: case-different ids are different keys and addresses.
  assert.equal((await read([row("terms"), row("Terms")])).length, 2);
  await assert.rejects(() => read([row("terms"), row("terms")]),
    /policy texts in a shape this web app does not recognise/);
  // Conflicting duplicates fail too -- no row is chosen over the other.
  await assert.rejects(() => read([row("terms", "Terms"), row("terms", "Other", "v2"), row("privacy")]),
    /policy texts in a shape/);
  assert.ok(paths.length > 0 && paths.every((p) => p === "/v1/legal/policies"));
});

test("normalizePolicies itself refuses duplicates, no guarded read needed", () => {
  // Real exported normaliser over fixtures: a future caller hand-composing
  // its own fetch with normalizePolicies must get the same honest failure
  // as both guarded reads, never a raw list with a repeated documentId.
  const row = (documentId: string, title = documentId, effectiveVersion: string | null = null) =>
    ({ documentId, effectiveVersion,
       versions: [{ version: "d1", status: "draft", title }] });
  const norm = (documents: unknown[]) => normalizePolicies({ documents });
  assert.deepEqual(norm([row("terms"), row("privacy")]).map((d) => d.documentId),
    ["terms", "privacy"]);
  assert.deepEqual(norm([]), []);
  // Exact ids only, no trim or fold: case- or space-different ids are
  // different keys and different detail addresses.
  assert.equal(norm([row("terms"), row("Terms")]).length, 2);
  assert.equal(norm([row("terms"), row(" terms")]).length, 2);
  assert.throws(() => norm([row("terms"), row("terms")]),
    /policy texts in a shape this web app does not recognise/);
  // Conflicting duplicates fail the whole list too -- no row is chosen.
  assert.throws(() => norm([row("terms", "Terms"), row("terms", "Other", "v2"), row("privacy")]),
    /policy texts in a shape/);
});

test("a malformed policies top level is a shape error, never an empty list", async () => {
  // Real exported normaliser: the handler answers {documents:[...]} only,
  // so anything else is a malformed 200, not "no policies". A valid empty
  // array is the one empty that passes.
  const row = { documentId: "terms", effectiveVersion: null,
    versions: [{ version: "d1", status: "draft", title: "Terms" }] };
  for (const bad of [null, undefined, "terms", 42, true, [], [row], {},
    { documents: null }, { documents: undefined }, { documents: "terms" },
    { documents: 42 }, { documents: { terms: row } }, { items: [row] }])
    assert.throws(() => normalizePolicies(bad),
      /policy texts in a shape this web app does not recognise/, JSON.stringify(bad));
  assert.deepEqual(normalizePolicies({ documents: [] }), []);
  assert.deepEqual(normalizePolicies({ documents: [row] }).map((d) => d.documentId),
    ["terms"]);
  // And through a real read, so no caller can turn it back into an empty.
  const api = createFamiliesApi({
    authedJson: async <T>() => ({ documents: "terms" }) as T,
    authedFetch: async () => { throw new Error("read only"); },
  });
  await assert.rejects(() => api.policies(), /policy texts in a shape/);
});

test("surface has no fake doors, sinks or stored tokens", () => {
  const dir = new URL("../apps/web/src/lib/app/domains/settings-families/", import.meta.url);
  const source = ["families.ts", "SettingsFamilies.svelte"].map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
  for (const banned of ["{@html", "innerHTML", "localStorage", "sessionStorage", "Idempotency-Key\":",
    "X-Acting-Actor", "webPushEnabled", "/v1/safety/me/settings\",", "V4-STUB"])
    assert.equal(source.includes(banned), false, banned);
});

const conflict = () => new ApiError(409, "REVISION_CONFLICT", "changed elsewhere");

test("a stale version refetches and retries once, choice preserved, both directions", async () => {
  // Families copy stale: a per-type switch saved above (version 7 -> 8),
  // then delivery patches with 7 and the deployed handler conflicts.
  const calls: Array<[string, string, string?]> = [];
  let patches = 0;
  const deliveryWire = (version: number) => ({ frequency: "daily", bundleStyle: "focus", version,
    quietHours: { enabled: true, start: "22:00", end: "07:00", timezone: "Europe/London", manualActive: false, activeNow: false } });
  const api = createFamiliesApi({
    authedJson: async <T>(p: string) => { calls.push(["GET", p]); return deliveryWire(8) as T; },
    authedFetch: async (p: string, init?: { method?: string; body?: string }) => {
      calls.push([init?.method ?? "", p, init?.body]);
      if (++patches === 1) throw conflict();
      return deliveryWire(9);
    },
  });
  assert.equal((await api.patchDelivery({ frequency: "daily" }, 7)).version, 9);
  assert.deepEqual(calls.map((c) => c[0]), ["PATCH", "GET", "PATCH"]);
  assert.deepEqual(JSON.parse(calls[2]?.[2] ?? "{}"), { frequency: "daily", expectedVersion: 8 });

  // Core copy stale the other way: accessibility saved below, then the theme.
  const coreCalls: Array<[string, string?]> = [];
  let corePatches = 0;
  const core = createAppApi({
    authedJson: async <T>(p: string) => { coreCalls.push([`GET ${p}`]);
      return { mode: "light", variant: "standard", reduceMotion: true, version: 5 } as T; },
    authedFetch: async (p: string, init?: { method?: string; body?: string }) => {
      coreCalls.push([`${init?.method} ${p}`, init?.body]);
      if (++corePatches === 1) throw conflict();
      return { mode: "dark", variant: "standard", reduceMotion: true, version: 6 };
    },
  });
  assert.equal((await core.patchAppearance({ mode: "dark" }, 4)).version, 6);
  assert.deepEqual(JSON.parse(coreCalls[2]?.[1] ?? "{}"), { mode: "dark", expectedVersion: 5 });

  // A second conflict is shown, not looped; other errors never retry.
  let tries = 0;
  const stuck = createFamiliesApi({
    authedJson: async <T>() => ({ reduceMotion: false, reduceTransparency: false, increaseContrast: false, version: 2 }) as T,
    authedFetch: async () => { tries += 1; throw conflict(); },
  });
  await assert.rejects(() => stuck.patchAccessibility({ reduceMotion: true }, 1), ApiError);
  assert.equal(tries, 2);
  let other = 0;
  const broken = createFamiliesApi({
    authedJson: async <T>() => ({}) as T,
    authedFetch: async () => { other += 1; throw new ApiError(500, "INTERNAL", "boom"); },
  });
  await assert.rejects(() => broken.patchDelivery({ frequency: "daily" }, 1), ApiError);
  assert.equal(other, 1);
});

test("malformed-but-200 reads are named errors, never an endless skeleton", async () => {
  const api = createFamiliesApi({
    authedJson: async <T>() => ({ surprise: true }) as T,
    authedFetch: async () => ({ surprise: true }),
  });
  await assert.rejects(() => api.focus(), /your Focus in a shape/);
  await assert.rejects(() => api.accessibility(), /accessibility choices in a shape/);
  await assert.rejects(() => api.messagingPrivacy(), /chat privacy in a shape/);
  await assert.rejects(() => api.publicLikes(), /public-likes choice in a shape/);
  await assert.rejects(() => api.status(), /service status in a shape/);
  await assert.rejects(() => api.policyText("privacy"), /that policy in a shape/);
  await assert.rejects(() => api.patchFocus({ invisible: true }), /your Focus in a shape/);
});

test("policy reading: only the latest request may land", () => {
  const seq = createLatestRequest();
  const a = seq.begin(); const b = seq.begin();
  assert.equal(seq.isCurrent(a), false); // late A never overwrites B
  assert.equal(seq.isCurrent(b), true);
  seq.invalidate(); // closed while in flight
  assert.equal(seq.isCurrent(b), false);
  const page = readFileSync("apps/web/src/lib/app/domains/settings-families/SettingsFamilies.svelte", "utf8");
  assert.match(page, /policyError = "";/); // a new open clears the old error
  // One save at a time means every control is disabled, not silently dropped.
  for (const m of page.matchAll(/<(select|input) [^>]*>/g)) assert.match(m[0], /disabled=\{!!busy\}/, m[0]);
  assert.match(page, /role="switch"[\s\S]{0,120}disabled=\{!!busy\}/);
  assert.match(page, /role="radio"[\s\S]{0,160}disabled=\{!!busy\}/);
  assert.ok(!page.includes('load("data"')); // export and deletion fail separately
});
