// B4 contract tests: fixtures copied from deployed fd79f336 handlers/services
// (see post.ts header), never invented client shapes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createPostApi, normalizeArticle, normalizeDetailComment, normalizeNoteDisplay,
  normalizePoll, normalizeQuotes, pollPercent,
} from "../apps/web/src/lib/app/domains/post/post";

function fake(gets: Record<string, unknown> = {}, sends: Record<string, unknown> = {}) {
  const calls: { path: string; method?: string; body?: string }[] = [];
  return { calls, session: {
    authedJson: async <T>(path: string): Promise<T> => {
      calls.push({ path });
      if (!(path in gets)) throw new Error(`unexpected GET ${path}`);
      const v = gets[path]; if (v instanceof Error) throw v; return v as T;
    },
    authedFetch: async (path: string, init?: { method?: string; body?: string }) => {
      calls.push({ path, ...init });
      const key = `${init?.method} ${path}`;
      if (!(key in sends)) throw new Error(`unexpected ${key}`);
      return sends[key];
    },
  } };
}
const err = (status: number, code: string) => Object.assign(new Error(code), { status, code });
const post = { id: "p1", author: { id: "a1", handle: "andrei", displayName: "Andrei" },
  createdAt: "2026-12-15T10:00:00Z", text: "hello", kind: "text", audience: "public",
  replyPermission: "followers", version: 3, edited: true, liked: false, saved: false,
  reposted: false, likeCount: 2, reactionCount: 3, replyCount: 1, repostCount: 0, quoteCount: 5 };

test("detail keeps version + replyPermission the row normaliser drops", async () => {
  const f = fake({ "/v1/posts/p%201": post });
  const d = await createPostApi(f.session).detail("p 1");
  assert.equal(d.version, 3); assert.equal(d.replyPermission, "followers");
  assert.equal(d.post.quoteCount, 5);
});

test("comments are snake_case rows + camelCase reactions/author", () => {
  const c = normalizeDetailComment({ comment_id: "c1", post_id: "p1", parent_comment_id: null,
    root_comment_id: null, text: "hi", depth: 0, reply_count: 2, version: 1,
    created_at: "2026-12-15T11:00:00Z", deleted_at: null, pinned: true,
    reactions: [{ type: "like", count: 2 }, { type: "fire", count: 1 }], viewerReaction: "like",
    quotedComment: { id: "c0", text: "earlier", deleted: false, author: null },
    author: { id: "a2", handle: "muse", displayName: "Matei" } });
  assert.equal(c.id, "c1"); assert.equal(c.replyCount, 2); assert.equal(c.reactionTotal, 3);
  assert.equal(c.viewerReaction, "like"); assert.equal(c.quotedText, "earlier"); assert.equal(c.pinned, true);
});

test("poll hidden counts stay null, never 0; no poll 404 is null, 500 throws", async () => {
  const hidden = normalizePoll({ id: "poll1", postId: "p1", question: null, closed: false,
    closesAt: "2026-12-16T10:00:00Z", allowVoteChanges: true, viewerOptionId: null, totalVotes: null,
    options: [{ id: "o1", position: 0, text: "Yes", voteCount: null }] });
  assert.equal(hidden.totalVotes, null); assert.equal(pollPercent(hidden, null), null);
  assert.equal(pollPercent({ ...hidden, totalVotes: 4 }, 1), 25);
  const f = fake({ "/v1/posts/p1/poll": err(404, "NOT_FOUND"), "/v1/posts/p2/poll": err(500, "SERVER_ERROR") });
  assert.equal(await createPostApi(f.session).poll("p1"), null);
  await assert.rejects(() => createPostApi(f.session).poll("p2"));
});

test("quotes page: stored quoteCount can exceed visible items, cursor followed", async () => {
  const page = normalizeQuotes({ items: [], hasMore: true, nextCursor: "2026-12-15T10:00:00Z|q9", quoteCount: 12 });
  assert.deepEqual([page.items.length, page.hasMore, page.quoteCount], [0, true, 12]);
  const f = fake({ "/v1/posts/p1/quotes?limit=20&cursor=c1": { items: [post], hasMore: false, nextCursor: null, quoteCount: 12 } });
  assert.equal((await createPostApi(f.session).quotes("p1", "c1")).items[0].id, "p1");
});

test("writes use exact handler bodies", async () => {
  const f = fake({}, {
    "PUT /v1/posts/p1/reaction": { viewerReaction: "fire", total: 4, byType: { fire: 1, like: 3, bogus: 9 } },
    "POST /v1/posts/p1/poll/vote": { id: "poll1", options: [], totalVotes: 1, closed: false },
    "POST /v1/comments/c1/replies": { comment_id: "c2", text: "r", depth: 1 },
    "POST /v1/posts/p1/quote": { postId: "q1", quotedPostId: "p1" },
    "POST /v1/reports": { id: "r1", status: "open" },
    "PATCH /v1/posts/p1": post,
    "PUT /v1/comments/c1/reaction": { ok: true },
  });
  const a = createPostApi(f.session);
  const r = await a.setReaction("p1", "fire");
  assert.deepEqual(r.byType, { like: 3, fire: 1 });
  await a.vote("p1", "o1"); await a.addReply("c1", " r "); await a.quote("p1", "look");
  await a.report("p1", "spam", ""); await a.edit("p1", " new ", 3); await a.commentReaction("c1", "like");
  assert.deepEqual(f.calls.map((c) => c.body && JSON.parse(c.body)), [
    { type: "fire" }, { optionId: "o1" }, { text: "r" }, { commentary: "look" },
    { targetType: "post", targetId: "p1", category: "spam" },
    { expectedVersion: 3, text: "new" }, { type: "like" }]);
});

test("article blocks as structure, renderedHtml ignored, imageUrls resolved", () => {
  const a = normalizeArticle({ title: "T", readingTimeMinutes: 4, renderedHtml: "<script>x</script>",
    imageUrls: { att1: "/v1/attachments/att1/original" }, body: [
      { type: "paragraph", spans: [{ text: "safe", bold: true }, { text: "x", link: "javascript:alert(1)" }] },
      { type: "image", attachmentId: "att1", altText: "pic" },
      { type: "list", ordered: true, items: [[{ text: "one" }]] }] });
  assert.equal(a.body[0].spans[1].link, null);
  assert.equal(a.body[1].url, "/v1/attachments/att1/original");
  assert.equal(a.body[2].items[0][0].text, "one");
  assert.ok(!JSON.stringify(a).includes("script"));
});

test("community note display: null note is not an error, sources sanitised", () => {
  assert.equal(normalizeNoteDisplay({ postId: "p1", note: null, summary: { total: 0 } }).note, null);
  const n = normalizeNoteDisplay({ postId: "p1", summary: { total: 2 }, note: { id: "n1", body: "context",
    sources: ["https://example.com/a", "javascript:bad"], helpfulCount: 8, totalRatings: 10 } });
  assert.equal(n.note?.sources.length, 1);
});

test("edits wrapper and no HTML sink / stub marker in the surface", async () => {
  const f = fake({ "/v1/posts/p1/edits": { edits: [{ id: "e1", postId: "p1", previousText: "a",
    newText: "b", editNumber: 1, createdAt: "2026-12-15T12:00:00Z" }] } });
  assert.equal((await createPostApi(f.session).edits("p1"))[0].previousText, "a");
  const src = readFileSync("apps/web/src/lib/app/domains/post/PostDetail.svelte", "utf8");
  assert.ok(!src.includes("{@html") && !src.includes("V4-STUB") && !src.includes("renderedHtml"));
});

test("replies loading is never empty, and only the latest replies read assigns", () => {
  const source = readFileSync(
    new URL("../apps/web/src/lib/app/domains/post/PostDetail.svelte", import.meta.url), "utf8");
  // Explicit states, in order: loading skeleton, error, then empty.
  const loading = source.indexOf('commentsState === "loading"');
  const empty = source.indexOf("No replies yet.");
  assert.ok(loading > -1 && empty > loading);
  // The reply form exists only once replies have loaded.
  assert.match(source, /\{#if commentsState === "ready"\}\s*\n\s*<form/);
  assert.match(source, /commentsState === "ready" && replyTo/);
  // Generation guard: a pending earlier read cannot overwrite a refresh,
  // and replies are not bundled behind the slowest section.
  assert.match(source, /const generation = \+\+commentsGeneration/);
  assert.match(source, /if \(!isCurrent\(\)\) return;\n\s+comments = value/);
  assert.equal(source.includes("postApi.comments(id), postApi.reactions"), false);
  assert.match(source, /sectionsLoading/);
  // Quotes pagination dedupes by id.
  assert.match(source, /next\.items\.filter\(\(q\) => !seen\.has\(q\.id\)\)/);
});
