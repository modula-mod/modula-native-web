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
  APP_PREFERENCE_KEYS, createFamiliesApi, focusLabel, normalizeAccessibility,
  normalizeDeletion, normalizeDelivery, normalizeExport, normalizeFocus,
  normalizeMessagingPrivacy, normalizePolicies, normalizePolicyText,
  normalizePreferences, normalizeStatus, normalizeSupport, preferencePatch,
} from "../apps/web/src/lib/app/domains/settings-families/families";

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
  assert.deepEqual(normalizePolicyText({ versions: [{ summary: "S", sections: [{ heading: "H", paragraphs: ["P"] }] }] }),
    { summary: "S", sections: [{ heading: "H", paragraphs: ["P"] }] });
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

test("surface has no fake doors, sinks or stored tokens", () => {
  const dir = new URL("../apps/web/src/lib/app/domains/settings-families/", import.meta.url);
  const source = ["families.ts", "SettingsFamilies.svelte"].map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
  for (const banned of ["{@html", "innerHTML", "localStorage", "sessionStorage", "Idempotency-Key\":",
    "X-Acting-Actor", "webPushEnabled", "/v1/safety/me/settings\",", "V4-STUB"])
    assert.equal(source.includes(banned), false, banned);
});
