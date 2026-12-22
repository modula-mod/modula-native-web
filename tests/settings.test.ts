import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAppApi, type AccountSession, type SessionLike } from "../apps/web/src/lib/app/api";
import {
  SETTINGS_UNAVAILABLE_ACTIONS, orderedSessions, sessionsView, unavailableActionsFor,
} from "../apps/web/src/lib/app/workspace";

const session = (over: Partial<AccountSession>): AccountSession => ({
  id: "s", label: "modula on the web", current: false, ...over,
});

test("sessions view: an error is never an empty list, loading is never empty", () => {
  assert.equal(sessionsView(null, ""), "loading");
  assert.equal(sessionsView(null, "offline"), "error");
  assert.equal(sessionsView([], "offline"), "error");
  assert.equal(sessionsView([], ""), "empty");
  assert.equal(sessionsView([session({})], ""), "ready");
});

test("sessions are ordered current first, then most recently seen, input untouched", () => {
  const rows = [
    session({ id: "old", lastSeenAt: "2026-12-10T00:00:00Z" }),
    session({ id: "cur", current: true, lastSeenAt: "2026-12-01T00:00:00Z" }),
    session({ id: "new", lastSeenAt: "2026-12-20T00:00:00Z" }),
    session({ id: "nodate" }),
  ];
  assert.deepEqual(orderedSessions(rows).map((s) => s.id), ["cur", "new", "old", "nodate"]);
  assert.deepEqual(rows.map((s) => s.id), ["old", "cur", "new", "nodate"]);
});

test("unavailable actions: exactly the actions with no wired endpoint, each with its reason", () => {
  assert.deepEqual(
    SETTINGS_UNAVAILABLE_ACTIONS.map((a) => a.id),
    ["revoke-session", "change-password", "export-data", "delete-account"],
  );
  for (const action of SETTINGS_UNAVAILABLE_ACTIONS) {
    assert.ok(action.reason.length > 20, action.id);
    assert.match(action.reason, /not available|cannot be started/i, action.id);
  }
  assert.deepEqual(unavailableActionsFor("sessions").map((a) => a.id), ["revoke-session", "change-password"]);
  assert.deepEqual(unavailableActionsFor("data").map((a) => a.id), ["export-data", "delete-account"]);
  assert.deepEqual(unavailableActionsFor("appearance"), []);
});

test("the API layer offers no revoke, password, export or delete action to wire", () => {
  const fake: SessionLike = {
    async authedJson<T>(): Promise<T> { return [] as T; },
    async authedFetch() { return {}; },
  };
  const api = createAppApi(fake) as unknown as Record<string, unknown>;
  for (const name of ["revokeSession", "deleteSession", "changePassword", "exportData", "deleteAccount"]) {
    assert.equal(api[name], undefined, name);
  }
});

test("account sessions round-trip the deployed rows, read-only", async () => {
  const calls: string[] = [];
  const fake: SessionLike = {
    async authedJson<T>(path: string): Promise<T> {
      calls.push(path);
      return [
        { sessionId: "a", platform: "ios", createdAt: "2026-12-01T00:00:00Z", lastSeenAt: "2026-12-20T00:00:00Z", current: false },
        { sessionId: "b", platform: "web", clientName: "modula on this browser", current: true },
        { sessionId: "c", platform: "unknown" },
      ] as T;
    },
    async authedFetch() { return {}; },
  };
  const sessions = await createAppApi(fake).accountSessions();
  assert.deepEqual(calls, ["/v1/accounts/me/sessions"]);
  assert.deepEqual(sessions.map((s) => [s.id, s.label, s.current]), [
    ["a", "modula on iOS", false],
    ["b", "modula on this browser", true],
    ["c", "Signed-in session", false],
  ]);
  assert.deepEqual(orderedSessions(sessions).map((s) => s.id), ["b", "a", "c"]);
});

test("settings page states the real session persistence and never fakes the unavailable actions", () => {
  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  // Session persistence (session-storage.ts) is merged: reload in the same
  // tab restores, closing the tab clears. The old memory-only copy is gone.
  assert.match(page, /reloading this tab restores it/);
  assert.match(page, /Staying signed in after this tab is closed/);
  assert.doesNotMatch(page, /tab's memory only, so reloading signs you out/);
  assert.doesNotMatch(page, /Staying signed in after a reload/);
  // No invented endpoint calls for the unavailable actions.
  assert.doesNotMatch(page, /revokeSession|changePassword|deleteAccount|exportData\s*\(/);
  // Sessions, preferences and notifications failures/empties go through the
  // shared SectionState pattern with a retry, not a bare paragraph.
  assert.match(page, /kind="error" title="Sessions could not be loaded" message=\{sessionsError\} retry=\{loadSessions\}/);
  assert.match(page, /kind="empty" title="No sessions listed"/);
  assert.match(page, /kind="error" title="Notification choices could not be loaded"/);
  assert.match(page, /kind="error" title="Home choices could not be loaded"/);
  assert.match(page, /unavailableActionsFor\("sessions"\)/);
  assert.match(page, /unavailableActionsFor\("data"\)/);
});
