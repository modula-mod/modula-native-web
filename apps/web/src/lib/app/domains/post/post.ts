// B4 post detail API — every route/shape read in deployed fd79f336:
// register-routes.ts (GET/PATCH post 2122/2152, poll 2296/2306, notes
// display 2722, article 2818, reports 3177), register-phase6s-routes.ts
// (reactions 93-131, comments/replies/pin/reaction 132-266, quote(s)
// 269-310), register-post-composer-routes.ts (edits 209), and the services
// behind them (reactions, comments withAuthors, posts/polls, quotes,
// posts/writes listEdits) + api-contracts posts/community-notes/moderation.
// No undeployed route, no HTML sink, hidden poll counts stay null.
import {
  normalizeComment, normalizePost, safeWebUrl,
  type Post, type PostComment, type SessionLike,
} from "../../api";
import { bool, enc, num, optNum, qs, row, rows, str, strings } from "../contract";

export const REACTION_TYPES = [
  "like", "love", "laugh", "fire", "celebrate", "insightful", "support", "curious",
] as const;
export type ReactionType = (typeof REACTION_TYPES)[number];
export const reactionLabel = (t: string) =>
  ({ like: "Like", love: "Love", laugh: "Laugh", fire: "Fire", celebrate: "Celebrate",
     insightful: "Insightful", support: "Support", curious: "Curious" })[t] ?? t;
const asReaction = (v: unknown): ReactionType | null =>
  REACTION_TYPES.includes(v as ReactionType) ? (v as ReactionType) : null;

/** Duck-typed ApiError (v3.ts precedent): 404-by-design, e.g. no poll. */
export const isNotFound = (e: unknown) => row(e).status === 404 || row(e).code === "NOT_FOUND";

export interface PostDetailData { post: Post; version: number | null; replyPermission: string }
export function normalizeDetail(v: unknown): PostDetailData {
  const r = row(v);
  return { post: normalizePost(v), version: optNum(r.version),
    replyPermission: str(r.replyPermission) ?? "everyone" };
}

export interface Reactions { viewerReaction: ReactionType | null; total: number; byType: Partial<Record<ReactionType, number>> }
export function normalizeReactions(v: unknown): Reactions {
  const r = row(v); const by = row(r.byType); const byType: Reactions["byType"] = {};
  for (const t of REACTION_TYPES) if (typeof by[t] === "number") byType[t] = by[t] as number;
  return { viewerReaction: asReaction(r.viewerReaction), total: num(r.total), byType };
}

export interface DetailComment extends PostComment {
  version: number; viewerReaction: ReactionType | null;
  reactions: { type: string; count: number }[];
  quotedText: string; quotedDeleted: boolean;
}
/** Comments spread the DB row (snake_case) + pinned/reactions/
 *  viewerReaction/quotedComment/author (comments/service withAuthors). */
export function normalizeDetailComment(v: unknown): DetailComment {
  const r = row(v); const q = row(r.quotedComment);
  return { ...normalizeComment(v), version: num(r.version),
    viewerReaction: asReaction(r.viewerReaction),
    reactions: rows(r.reactions).map((x) => ({ type: str(x.type) ?? "", count: num(x.count) })).filter((x) => x.type),
    quotedText: typeof q.text === "string" ? q.text : "", quotedDeleted: bool(q.deleted) };
}
export const commentItems = (v: unknown) =>
  (Array.isArray(row(v).items) ? (row(v).items as unknown[]) : []).map(normalizeDetailComment).filter((c) => c.id);

export interface Poll {
  id: string; question: string | null; closesAt: string; closed: boolean;
  allowVoteChanges: boolean; viewerOptionId: string | null; totalVotes: number | null;
  options: { id: string; text: string; voteCount: number | null }[];
}
export function normalizePoll(v: unknown): Poll {
  const r = row(v);
  return { id: str(r.id) ?? "", question: str(r.question) ?? null,
    closesAt: str(r.closesAt) ?? "", closed: bool(r.closed),
    allowVoteChanges: bool(r.allowVoteChanges),
    viewerOptionId: str(r.viewerOptionId) ?? null, totalVotes: optNum(r.totalVotes),
    options: rows(r.options).map((o) => ({ id: str(o.id) ?? "", text: typeof o.text === "string" ? o.text : "",
      voteCount: optNum(o.voteCount) })).filter((o) => o.id) };
}
/** Percent only when the server showed both numbers; hidden is never 0. */
export const pollPercent = (p: Poll, count: number | null) =>
  count === null || p.totalVotes === null ? null : p.totalVotes === 0 ? 0 : Math.round((count / p.totalVotes) * 100);

export interface QuotesPage { items: Post[]; hasMore: boolean; nextCursor: string | null; quoteCount: number }
export function normalizeQuotes(v: unknown): QuotesPage {
  const r = row(v);
  return { items: (Array.isArray(r.items) ? r.items : []).map((x) => normalizePost(x)).filter((p) => p.id),
    hasMore: bool(r.hasMore), nextCursor: str(r.nextCursor) ?? null, quoteCount: num(r.quoteCount) };
}

export interface PostEdit { id: string; previousText: string; newText: string; editNumber: number; createdAt: string }
export const normalizeEdits = (v: unknown): PostEdit[] => rows(row(v).edits).map((r) => ({
  id: str(r.id) ?? "", previousText: typeof r.previousText === "string" ? r.previousText : "",
  newText: typeof r.newText === "string" ? r.newText : "", editNumber: num(r.editNumber),
  createdAt: str(r.createdAt) ?? "" }));

export interface Span { text: string; bold: boolean; italic: boolean; link: string | null }
export interface Block { type: string; level: number; spans: Span[]; ordered: boolean;
  items: Span[][]; text: string; url: string | null; altText: string; caption: string }
const spans = (v: unknown): Span[] => rows(v).map((s) => ({
  text: typeof s.text === "string" ? s.text : "", bold: bool(s.bold), italic: bool(s.italic),
  link: safeWebUrl(str(s.link)) })).filter((s) => s.text);
/** Article blocks rendered as structure; renderedHtml is deliberately ignored.
 *  Attachment images resolve via imageUrls[attachmentId] (contracts posts.ts). */
export function normalizeArticle(v: unknown) {
  const r = row(v); const urls = row(r.imageUrls);
  const body: Block[] = rows(r.body).map((b) => ({
    type: str(b.type) ?? "", level: num(b.level) || 2, spans: spans(b.spans),
    ordered: bool(b.ordered),
    items: Array.isArray(b.items) ? b.items.map(spans) : [],
    text: typeof b.text === "string" ? b.text : "",
    // Raw: resolveMedia (media.ts) is the guard — API URLs via authed blob,
    // external https as-is, everything else never rendered.
    url: str(b.url) ?? str(urls[str(b.attachmentId) ?? ""]) ?? null,
    altText: str(b.altText) ?? "", caption: str(b.caption) ?? "" }));
  return { title: str(r.title) ?? "", readingTimeMinutes: num(r.readingTimeMinutes), body };
}

export function normalizeNoteDisplay(v: unknown) {
  const r = row(v); const n = r.note ? row(r.note) : null; const s = row(r.summary);
  return { total: num(s.total),
    note: n ? { id: str(n.id) ?? "", body: typeof n.body === "string" ? n.body : "",
      sources: strings(n.sources).map((u) => safeWebUrl(u)).filter((u): u is string => !!u),
      helpfulCount: num(n.helpfulCount), totalRatings: num(n.totalRatings) } : null };
}

export const REPORT_CATEGORIES = [
  ["spam", "Spam"], ["harassment", "Harassment"], ["impersonation", "Impersonation"],
  ["illegal-content", "Illegal content"], ["privacy", "Privacy"], ["other", "Other"],
] as const;

export function createPostApi(session: SessionLike) {
  const get = (p: string) => session.authedJson<unknown>(p);
  const send = (p: string, method: string, body?: unknown) =>
    session.authedFetch(p, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const base = (id: string) => `/v1/posts/${enc(id)}`;
  return {
    detail: async (id: string) => normalizeDetail(await get(base(id))),
    edit: async (id: string, text: string, expectedVersion: number) =>
      normalizeDetail(await send(base(id), "PATCH", { expectedVersion, text: text.trim() })),
    comments: async (id: string) => commentItems(await get(`${base(id)}/comments`)),
    // Whole subtree under a root (root_comment_id), unpaginated server-side.
    replies: async (commentId: string) => commentItems(await get(`/v1/comments/${enc(commentId)}/replies`)),
    addComment: async (id: string, text: string) =>
      normalizeDetailComment(await send(`${base(id)}/comments`, "POST", { text: text.trim() })),
    addReply: async (commentId: string, text: string) =>
      normalizeDetailComment(await send(`/v1/comments/${enc(commentId)}/replies`, "POST", { text: text.trim() })),
    deleteComment: (id: string) => send(`/v1/comments/${enc(id)}`, "DELETE"),
    pin: async (id: string, on: boolean) =>
      normalizeDetailComment(await send(`/v1/comments/${enc(id)}/pin`, on ? "PUT" : "DELETE")),
    // Returns {ok:true} only — caller must refetch for counts.
    commentReaction: (id: string, type: ReactionType | null) =>
      type ? send(`/v1/comments/${enc(id)}/reaction`, "PUT", { type })
           : send(`/v1/comments/${enc(id)}/reaction`, "DELETE"),
    reactions: async (id: string) => normalizeReactions(await get(`${base(id)}/reactions`)),
    setReaction: async (id: string, type: ReactionType | null) => normalizeReactions(
      type ? await send(`${base(id)}/reaction`, "PUT", { type })
           : await send(`${base(id)}/reaction`, "DELETE")),
    /** null = this post has no poll (handler 404s); other failures throw. */
    poll: async (id: string): Promise<Poll | null> => {
      try { return normalizePoll(await get(`${base(id)}/poll`)); }
      catch (e) { if (isNotFound(e)) return null; throw e; }
    },
    vote: async (id: string, optionId: string) =>
      normalizePoll(await send(`${base(id)}/poll/vote`, "POST", { optionId })),
    quotes: async (id: string, cursor?: string | null) =>
      normalizeQuotes(await get(`${base(id)}/quotes${qs({ limit: 20, cursor })}`)),
    quote: async (id: string, commentary: string) =>
      row(await send(`${base(id)}/quote`, "POST", { commentary: commentary.trim() })),
    edits: async (id: string) => normalizeEdits(await get(`${base(id)}/edits`)),
    article: async (id: string) => normalizeArticle(await get(`${base(id)}/article`)),
    note: async (id: string) => normalizeNoteDisplay(await get(`${base(id)}/community-notes/display`)),
    report: (id: string, category: string, details: string) => send("/v1/reports", "POST",
      { targetType: "post", targetId: id, category, ...(details.trim() ? { details: details.trim() } : {}) }),
  };
}
export type PostApi = ReturnType<typeof createPostApi>;
