// B5 compose contract tests. Fixtures are copied from deployed fd79f336:
// register-post-composer-routes.ts, register-collections-drafts-routes.ts,
// register-composer-routes.ts, domains/posts/{polls,scheduling,writes}.ts,
// domains/drafts/service.ts, domains/media/post-media-storage.ts and
// packages/api-contracts/src/{posts,scheduled-posts,collections-drafts}.ts.
// No network: a recording fake SessionLike.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  completeHashtag, createComposeApi, fingerprint, firstUrl, imageProblem,
  normalizeCapabilities, normalizeDraft, normalizeHashtags, normalizeLinkCheck,
  normalizePoll, normalizeScheduled, pollBody, pollProblem, scheduleProblem,
  sniffImage, trailingHashtag,
} from "../apps/web/src/lib/app/domains/compose/compose";
import type { SessionLike } from "../apps/web/src/lib/app/api";

const draftDto = {
  id: "11111111-1111-4111-8111-111111111111", idempotencyKey: null,
  text: "From the phone", feed: "following", audience: "followers",
  replyPermission: "mentioned",
  content: [{ type: "video", attachmentId: "22222222-2222-4222-8222-222222222222", caption: "clip" }],
  publishToAtproto: false, state: "editing", publishedPostId: null,
  version: 3, createdAt: "2026-12-15T10:00:00.000Z", updatedAt: "2026-12-15T11:00:00.000Z",
};
const scheduledDto = {
  id: "33333333-3333-4333-8333-333333333333", idempotencyKey: "k", text: "Later",
  feed: "following", audience: "private", replyPermission: "none", content: [],
  publishToAtproto: false, publishAt: "2026-12-16T10:00:00.000Z", state: "failed",
  publishedPostId: null, failureReason: "attachment unavailable", attempts: 2,
  version: 4, createdAt: "2026-12-15T10:00:00.000Z", updatedAt: "2026-12-15T11:00:00.000Z",
};

function fake(answer: (path: string) => unknown) {
  const calls: { path: string; method: string; body?: unknown }[] = [];
  const session: SessionLike = {
    authedJson: async <T>(path: string) => { calls.push({ path, method: "GET" }); return answer(path) as T; },
    authedFetch: async (path, init) => {
      calls.push({ path, method: init?.method ?? "GET",
        ...(init?.body === undefined ? {} : { body: JSON.parse(init.body) }) });
      return answer(path);
    },
  };
  return { api: createComposeApi(session), calls };
}
const input = { text: "  Hello #modula  ", audience: "public" as const, replyPermission: "followers" as const };

test("capabilities are the server's limits, not hard-coded docs", () => {
  assert.deepEqual(normalizeCapabilities({
    scheduledPosts: { enabled: true, minLeadSeconds: 60, maxLeadDays: 30, maxPending: 50 },
    drafts: { enabled: true }, postEdits: { enabled: true, windowSeconds: 3600, maxEdits: 5 },
  }), { scheduledEnabled: true, minLeadSeconds: 60, maxLeadDays: 30, maxPending: 50, draftsEnabled: true });
  const caps = normalizeCapabilities({ scheduledPosts: { enabled: true, minLeadSeconds: 60, maxLeadDays: 30, maxPending: 50 }, drafts: { enabled: true } });
  const now = Date.parse("2026-12-15T12:00:00Z");
  assert.match(scheduleProblem(new Date(now + 30_000), caps, now)!, /at least 1/);
  assert.equal(scheduleProblem(new Date(now + 60_000), caps, now), null);
  assert.match(scheduleProblem(new Date(now + 31 * 86_400_000), caps, now)!, /30 days/);
  assert.match(scheduleProblem(new Date(now + 3_600_000), { ...caps, scheduledEnabled: false }, now)!, /not available/);
});

test("draft and scheduled wraps, content refs and failure stay exact", () => {
  const d = normalizeDraft({ draft: draftDto });
  assert.equal(d.version, 3);
  assert.deepEqual(d.content, draftDto.content);
  assert.equal(d.replyPermission, "mentioned");
  const s = normalizeScheduled({ scheduledPost: scheduledDto });
  assert.equal(s.failureReason, "attachment unavailable");
  assert.equal(s.attempts, 2);
  assert.equal(s.publishedPostId, null);
});

test("strict bodies carry no unknown field and draft PATCH omits content", async () => {
  const { api, calls } = fake((p) =>
    p.includes("scheduled") ? { scheduledPost: scheduledDto }
    : p.includes("publish") ? { draft: { ...draftDto, state: "published", publishedPostId: "p1" }, postId: "p1", created: true }
    : { draft: draftDto });
  await api.createDraft(input, "key-1");
  await api.updateDraft(draftDto.id, input, 3);
  const published = await api.publishDraft(draftDto.id, 4);
  await api.schedule(input, "2026-12-16T10:00:00.000Z", "key-2");
  assert.deepEqual(calls[0], { path: "/v1/me/drafts", method: "POST", body: {
    text: "Hello #modula", audience: "public", replyPermission: "followers", idempotencyKey: "key-1" } });
  assert.deepEqual(calls[1]!.body, {
    text: "Hello #modula", audience: "public", replyPermission: "followers", expectedVersion: 3 });
  assert.ok(!("content" in (calls[1]!.body as object)), "omitting content preserves phone attachments");
  assert.deepEqual(calls[2]!.body, { expectedVersion: 4 });
  assert.equal(published.postId, "p1");
  assert.deepEqual(calls[3]!.body, {
    text: "Hello #modula", audience: "public", replyPermission: "followers",
    publishAt: "2026-12-16T10:00:00.000Z", idempotencyKey: "key-2" });
});

test("post image is the one JSON media item; poll goes to the created post", async () => {
  const { api, calls } = fake((p) => p.endsWith("/poll")
    ? { id: "poll1", postId: "p1", totalVotes: null, options: [] }
    : { id: "p1", text: "Hello", kind: "media", author: { handle: "andrei" },
        media: [{ id: "m1", kind: "image", url: "https://api.modula.digital/v1/media/m1.png", altText: "A door" }] });
  const post = await api.createPost(input, "key-3",
    { mimeType: "image/png", base64: "iVBORw0KGgo=", width: 8, height: 8, altText: "A door" });
  assert.equal(post.media[0]?.altText, "A door");
  assert.deepEqual(calls[0]!.body, {
    text: "Hello #modula", audience: "public", replyPermission: "followers", idempotencyKey: "key-3",
    media: [{ kind: "image", mimeType: "image/png", base64: "iVBORw0KGgo=", width: 8, height: 8, altText: "A door" }] });
  const poll = await api.createPoll("p1", pollBody([" Yes ", "No", "", ""], "2026-12-16T12:00:00.000Z", true, "afterVote"));
  assert.equal(calls[1]!.path, "/v1/posts/p1/poll");
  assert.deepEqual(calls[1]!.body, { options: ["Yes", "No"], closesAt: "2026-12-16T12:00:00.000Z",
    allowVoteChanges: true, resultsVisibility: "afterVote" });
  assert.equal(poll.totalVotes, null, "hidden totals never become 0");
  assert.equal(normalizePoll({ id: "x", totalVotes: 0 }).totalVotes, 0);
});

test("scheduled list pages by state; send-now sends the schema object", async () => {
  const { api, calls } = fake((p) => p.includes("?")
    ? { items: [scheduledDto], nextCursor: "2026-12-15T11:00:00.000Z|3333", hasMore: true }
    : { scheduledPost: { ...scheduledDto, state: "pending" } });
  const p = await api.scheduled("failed");
  assert.equal(p.hasMore, true);
  await api.scheduled("failed", p.nextCursor);
  await api.sendNow(scheduledDto.id);
  await api.retryScheduled(normalizeScheduled(scheduledDto));
  await api.cancelScheduled(normalizeScheduled(scheduledDto));
  assert.match(calls[0]!.path, /state=failed/);
  assert.match(calls[1]!.path, /cursor=/);
  assert.deepEqual(calls[2], { path: `/v1/me/scheduled-posts/${scheduledDto.id}/send-now`, method: "POST", body: {} });
  assert.deepEqual(calls[3]!.body, { expectedVersion: 4 });
  assert.equal(calls[4]!.method, "DELETE");
  assert.match(calls[4]!.path, /expectedVersion=4/);
});

test("a failed read rejects instead of becoming an empty list", async () => {
  const session: SessionLike = {
    authedJson: async () => { throw new Error("down"); },
    authedFetch: async () => { throw new Error("down"); },
  };
  await assert.rejects(createComposeApi(session).scheduled("pending"), /down/);
});

test("link preview keeps safety; hashtag items are {tag,uses}", () => {
  const check = normalizeLinkCheck({
    preview: { url: "http://example.com/a", canonicalUrl: "http://example.com/a", domain: "example.com",
      title: "A page", description: null, imageUrl: null, siteName: null },
    safety: { level: "warning", reasons: ["not_encrypted"], domain: "example.com" },
  });
  assert.equal(check.level, "warning");
  assert.deepEqual(check.reasons, ["not_encrypted"]);
  assert.equal(check.description, null);
  assert.deepEqual(normalizeHashtags({ items: [{ tag: "modula", uses: 7 }, { tag: "x", uses: 1 }, { tag: "Bad Tag", uses: 2 }] }),
    [{ tag: "modula", uses: 7 }]);
});

test("image signatures are proved; HEIC and renamed files are refused", () => {
  assert.equal(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(sniffImage(new TextEncoder().encode("RIFFxxxxWEBP")), "image/webp");
  assert.equal(sniffImage(new TextEncoder().encode("xxxxftypheic")), null);
  assert.equal(sniffImage(new TextEncoder().encode("<svg onload=x>")), null);
  assert.match(imageProblem(10, null, "")!, /HEIC/);
  assert.match(imageProblem(2 * 1024 * 1024 + 1, "image/png", "")!, /2 MB/);
  assert.match(imageProblem(10, "image/png", "x".repeat(241))!, /240/);
  assert.equal(imageProblem(10, "image/png", "a door"), null);
  assert.notEqual(fingerprint("abcd"), fingerprint("abce"));
});

test("poll validation mirrors polls.ts", () => {
  assert.match(pollProblem(["only"])!, /2 and 4/);
  assert.match(pollProblem(["Yes", "yes"])!, /different/);
  assert.match(pollProblem(["x".repeat(26), "no"])!, /25/);
  assert.equal(pollProblem([" Yes ", "No", "", ""]), null);
});

test("urls and hashtags are read from words, never turned into HTML", () => {
  assert.equal(firstUrl("see (https://example.com/a)."), "https://example.com/a");
  assert.equal(firstUrl("javascript:alert(1)"), null);
  assert.equal(trailingHashtag("hello #Mod"), "mod");
  assert.equal(trailingHashtag("hello #modula and"), null);
  assert.equal(completeHashtag("hello #Mod", "modula"), "hello #modula ");
});

test("the surface makes no upload, card or realtime claim it cannot keep", () => {
  const ui = readFileSync("apps/web/src/lib/app/domains/compose/Compose.svelte", "utf8");
  const ts = readFileSync("apps/web/src/lib/app/domains/compose/compose.ts", "utf8");
  for (const src of [ui, ts]) {
    assert.doesNotMatch(src, /V4-STUB|\{@html|innerHTML|localStorage|sessionStorage|Idempotency-Key|X-Acting-Actor/);
    assert.doesNotMatch(src, /attachments\/uploads/, "binary pipeline is unreachable through SessionLike");
  }
  assert.match(ui, /uploads when you post, not before/);
  assert.match(ui, /Video, files and several images are not on the web yet/);
  assert.match(ui, /no card is attached/);
  assert.match(ui, /post is published, but its poll was not added/);
  assert.match(ui, /Queued to publish now/);
});
