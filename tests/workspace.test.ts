import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createAppApi, normalizeNotification, normalizePost, type SessionLike } from "../apps/web/src/lib/app/api";
import {
  activeFeedFilterCount, applyFeedFilters, brandCase, createFeedFilterWriter,
  feedFilterPatch, feedFiltersFromPreferences, filterCommands, isSettingsSection,
  normalizeDensity, normalizeDirection, settingsSectionVisible, viewActivity,
  waitingFailures, waitingPending, waitingPhase, type FeedFilters, type WaitingSource,
} from "../apps/web/src/lib/app/workspace";

test("brand is lowercase in system copy, names around it untouched", () => {
  assert.equal(brandCase("Modula and MODULA, by Andrei"), "modula and modula, by Andrei");
});

test("no capitalised brand in app-facing source, titles, meta or aria", () => {
  const roots = ["apps/web/src/lib/app", "apps/web/src/routes-app"];
  const files: string[] = ["apps/web/src/app.html", "apps/web/src/lib/auth-errors.ts",
    "apps/web/src/lib/session-manager.ts", "packages/api-client/src/client.ts"];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path); else files.push(path);
    }
  };
  roots.forEach(walk);
  const offenders: string[] = [];
  for (const file of files) {
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      // A native source path is an identifier, not user-facing copy.
      const copy = line.replace(/ios\/Modula\//g, "");
      if (/\b(Modula|MODULA)\b/.test(copy)) offenders.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test("the real brand assets are wired, no placeholder mark", () => {
  const brand = readFileSync("apps/web/src/lib/app/Brand.svelte", "utf8");
  assert.match(brand, /modula-flower\.png/);
  assert.match(brand, /modula-wordmark\.svg/);
  assert.match(brand, /modula-wordmark-dark\.svg/);
  assert.match(readFileSync("apps/web/src/app.html", "utf8"), /modula-flower\.png/);
  for (const dir of ["apps/web/src/lib/app", "apps/web/src/routes-app"]) {
    for (const name of readdirSync(dir, { recursive: true }) as string[]) {
      const path = join(dir, name);
      if (statSync(path).isFile()) assert.doesNotMatch(readFileSync(path, "utf8"), /"\/modula\.svg"/, path);
    }
  }
});

test("commands filter by every word and include deep links", () => {
  assert.ok(filterCommands("").length >= 10);
  assert.deepEqual(filterCommands("export data").map((c) => c.id), ["settings-data"]);
  assert.equal(filterCommands("teleport").length, 0);
});

test("activity view filters and searches only loaded items", () => {
  const items = [
    normalizeNotification({ id: "1", type: "mention", body: "hello", readAt: null, actor: { handle: "ana", displayName: "Ana" } }),
    normalizeNotification({ id: "2", type: "like", body: "liked", readAt: "2026-12-15T00:00:00Z" }),
  ];
  assert.deepEqual(viewActivity(items, "unread", "").map((i) => i.id), ["1"]);
  assert.deepEqual(viewActivity(items, "all", "ana").map((i) => i.id), ["1"]);
  assert.deepEqual(viewActivity(items, "like", "hello"), []);
});

test("feed filters: the two keys this feed can honour, replies left saved", () => {
  assert.deepEqual(feedFiltersFromPreferences({ preferences: { "feed.mediaOnly": true }, version: 0 }),
    { mediaOnly: false, hideModulePosts: false });
  const filters = feedFiltersFromPreferences({
    preferences: { "feed.mediaOnly": true, "feed.hideModulePosts": true, "feed.showReplies": false, bogus: true },
    version: 2,
  });
  // The deployed home feed is posts only, so showReplies is not a web
  // filter at all: not read into one, not counted, never patched back.
  assert.deepEqual(filters, { mediaOnly: true, hideModulePosts: true });
  assert.equal(activeFeedFilterCount(filters), 2);
  assert.deepEqual(feedFilterPatch("mediaOnly", true), { "feed.mediaOnly": true });
  assert.deepEqual(feedFilterPatch("hideModulePosts", false), { "feed.hideModulePosts": false });
  const posts = [
    normalizePost({ id: "a", kind: "text", media: [{ url: "https://x/a.jpg", kind: "image" }] }),
    normalizePost({ id: "b", kind: "module", media: [{ url: "https://x/b.jpg", kind: "image" }] }),
    normalizePost({ id: "c", kind: "text", parentPostId: "a", media: [{ url: "https://x/c.jpg", kind: "image" }] }),
    normalizePost({ id: "d", kind: "text" }),
  ];
  assert.deepEqual(applyFeedFilters(posts, filters).map((p) => p.id), ["a", "c"]);
  assert.doesNotMatch(readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8"), /Show replies/);
});

test("filter writes serialise, patch one key, and revert only their own", async () => {
  let current: FeedFilters = { mediaOnly: false, hideModulePosts: false };
  const started: Array<Record<string, boolean>> = [];
  const gates: Array<() => void> = [];
  const errors: unknown[] = [];
  const writer = createFeedFilterWriter({
    read: () => current,
    write: (filters) => (current = filters),
    patch: (patch) => {
      started.push(patch);
      return new Promise((resolve) => gates.push(() => resolve({})));
    },
    onError: (error) => errors.push(error),
  });
  const first = writer.set("mediaOnly", true);
  const second = writer.set("hideModulePosts", true);
  // Both apply on screen at once; only the first patch is in flight.
  assert.deepEqual(current, { mediaOnly: true, hideModulePosts: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(started, [{ "feed.mediaOnly": true }]);
  gates[0]();
  await first;
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(started, [{ "feed.mediaOnly": true }, { "feed.hideModulePosts": true }]);
  gates[1]();
  await second;

  // A failed write puts back its own key to the confirmed value and leaves
  // a choice made after it standing — no stale whole-object snapshot.
  let failNext = true;
  const flaky = createFeedFilterWriter({
    read: () => current,
    write: (filters) => (current = filters),
    patch: async () => {
      if (failNext) { failNext = false; throw new Error("offline"); }
      return {};
    },
    onError: (error) => errors.push(error),
  });
  flaky.confirm(current);
  await Promise.all([flaky.set("mediaOnly", false), flaky.set("hideModulePosts", false)]);
  assert.deepEqual(current, { mediaOnly: true, hideModulePosts: false });

  // A superseded failure reverts nothing: the later toggle of the same key
  // is the choice, and it saved.
  failNext = true;
  await Promise.all([
    flaky.set("mediaOnly", false), flaky.set("mediaOnly", true),
  ]);
  assert.equal(current.mediaOnly, true);
});

test("waiting: quiet only once every source is ready, failures named", () => {
  const source = (label: string, state: WaitingSource["state"]): WaitingSource =>
    ({ label, state, message: state === "error" ? "offline" : "" });
  const all = (states: Array<WaitingSource["state"]>) =>
    ["Follow requests", "Activity", "Permission reviews", "Your Moliboo"]
      .map((label, i) => source(label, states[i]));
  assert.equal(waitingPhase(all(["ready", "ready", "ready", "ready"]), 0), "quiet");
  // Activity finishing first is not a quiet while requests are in flight,
  // and the Moliboo check counts too.
  assert.equal(waitingPhase(all(["loading", "ready", "ready", "ready"]), 0), "loading");
  assert.equal(waitingPhase(all(["ready", "ready", "ready", "loading"]), 0), "loading");
  assert.equal(waitingPhase(all(["ready", "idle", "ready", "ready"]), 0), "loading");
  // A failed source is never a quiet, whichever one it is.
  for (let i = 0; i < 4; i++) {
    const states = ["ready", "ready", "ready", "ready"] as Array<WaitingSource["state"]>;
    states[i] = "error";
    assert.equal(waitingPhase(all(states), 0), "unavailable");
  }
  // Known items show even mid-check; the card says it is still checking.
  assert.equal(waitingPhase(all(["loading", "error", "ready", "ready"]), 2), "items");
  assert.equal(waitingPending(all(["loading", "error", "ready", "ready"])), true);
  assert.deepEqual(
    waitingFailures(all(["error", "error", "ready", "error"])).map((f) => f.label),
    ["Follow requests", "Activity", "Your Moliboo"],
  );
});

test("shortcuts dialog is modal and the tablet rail keeps the flower only", () => {
  const shell = readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8");
  assert.match(shell, /trapTab\(e, shortcutsElement\)/);
  assert.match(shell, /if \(shortcutsOpen\) \{[\s\S]*?closeShortcuts\(\);[\s\S]*?return;/);
  assert.match(shell, /shortcutsInvoker\?\.isConnected/);
  const css = readFileSync("apps/web/src/lib/app/shell.css", "utf8");
  assert.match(css, /@media \(max-width: 900px\) \{\s*\.shell \.rail \.rail-wordmark \.brand-wordmark \{ display: none; \}/);
});

test("settings search and deep-link ids", () => {
  assert.equal(isSettingsSection("data"), true);
  assert.equal(isSettingsSection("billing"), false);
  assert.equal(settingsSectionVisible("data", "export"), true);
  assert.equal(settingsSectionVisible("appearance", "export"), false);
  assert.equal(normalizeDensity("huge"), "standard");
  assert.equal(normalizeDirection("rtl"), "rtl");
});

test("follow requests: deployed page, unactionable rows dropped, answer routes", async () => {
  const calls: string[] = [];
  const session: SessionLike = {
    async authedJson<T>(path: string): Promise<T> {
      calls.push(path);
      // The deployed shape: requestId, requester with id and actorId, a
      // cursor page with more behind it.
      return { items: [
        { requestId: "r1", requester: { id: "p1", actorId: "a1", handle: "ana", displayName: "Ana" }, createdAt: "2026-12-15T00:00:00Z" },
        { requester: { handle: "ghost" } },
      ], nextCursor: "cursor-2", hasMore: true } as T;
    },
    async authedFetch(path: string, init?: { method?: string }) {
      calls.push(`${init?.method} ${path}`); return {};
    },
  };
  const api = createAppApi(session);
  const requests = await api.followRequests();
  assert.deepEqual(requests.items.map((r) => [r.id, r.requester?.handle]), [["r1", "ana"]]);
  // hasMore survives: a full page is never stated as a total.
  assert.equal(requests.hasMore, true);
  assert.equal(requests.nextCursor, "cursor-2");
  await api.answerFollowRequest("r1", true);
  await api.answerFollowRequest("r 2", false);
  assert.deepEqual(calls, [
    "/v1/profiles/me/follow-requests?limit=30",
    "POST /v1/follow-requests/r1/accept",
    "POST /v1/follow-requests/r%202/reject",
  ]);
});
