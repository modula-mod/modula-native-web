import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createAppApi, normalizeNotification, normalizePost, type SessionLike } from "../apps/web/src/lib/app/api";
import {
  activeFeedFilterCount, applyFeedFilters, brandCase, feedFilterPatch,
  feedFiltersFromPreferences, filterCommands, isSettingsSection,
  normalizeDensity, normalizeDirection, settingsSectionVisible, viewActivity,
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

test("feed filters use only the real preference keys", () => {
  assert.deepEqual(feedFiltersFromPreferences({ preferences: { "feed.mediaOnly": true }, version: 0 }),
    { mediaOnly: false, hideModulePosts: false, showReplies: true });
  const filters = feedFiltersFromPreferences({
    preferences: { "feed.mediaOnly": true, "feed.hideModulePosts": true, "feed.showReplies": false, bogus: true },
    version: 2,
  });
  assert.equal(activeFeedFilterCount(filters), 3);
  assert.deepEqual(Object.keys(feedFilterPatch(filters)).sort(),
    ["feed.hideModulePosts", "feed.mediaOnly", "feed.showReplies"]);
  const posts = [
    normalizePost({ id: "a", kind: "text", media: [{ url: "https://x/a.jpg", kind: "image" }] }),
    normalizePost({ id: "b", kind: "module", media: [{ url: "https://x/b.jpg", kind: "image" }] }),
    normalizePost({ id: "c", kind: "text", parentPostId: "a", media: [{ url: "https://x/c.jpg", kind: "image" }] }),
    normalizePost({ id: "d", kind: "text" }),
  ];
  assert.deepEqual(applyFeedFilters(posts, filters).map((p) => p.id), ["a"]);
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
      return { items: [
        { id: "r1", requester: { handle: "ana", displayName: "Ana" }, createdAt: "2026-12-15T00:00:00Z" },
        { requester: { handle: "ghost" } },
      ], nextCursor: null, hasMore: false } as T;
    },
    async authedFetch(path: string, init?: { method?: string }) {
      calls.push(`${init?.method} ${path}`); return {};
    },
  };
  const api = createAppApi(session);
  const requests = await api.followRequests();
  assert.deepEqual(requests.map((r) => [r.id, r.requester?.handle]), [["r1", "ana"]]);
  await api.answerFollowRequest("r1", true);
  await api.answerFollowRequest("r 2", false);
  assert.deepEqual(calls, [
    "/v1/profiles/me/follow-requests?limit=30",
    "POST /v1/follow-requests/r1/accept",
    "POST /v1/follow-requests/r%202/reject",
  ]);
});
