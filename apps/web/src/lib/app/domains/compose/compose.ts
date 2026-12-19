// B5 compose — every shape below was read at deployed fd79f336, never
// server main:
//   services/greenfield-api/src/app/register-post-composer-routes.ts
//     (capabilities; scheduled strict bodies, {scheduledPost} wrap)
//   services/greenfield-api/src/app/register-collections-drafts-routes.ts
//     (draft strict bodies, {draft} wrap, publish {draft,postId,created})
//   services/greenfield-api/src/app/register-composer-routes.ts
//     (link preview {preview,safety}; hashtag suggest {items:[{tag,uses}]})
//   services/greenfield-api/src/app/register-routes.ts POST /v1/posts and
//     POST /v1/posts/:postId/poll (poll exists only after the post)
//   domains/posts/{writes,polls,scheduling}.ts, domains/drafts/service.ts,
//   domains/media/post-media-storage.ts, packages/api-contracts/src/
//   {posts,scheduled-posts,collections-drafts}.ts
//
// Upload truth: the attachment pipeline (register-attachment-routes.ts)
// is a binary PUT with its own content type, and the frozen SessionLike
// seam (api.ts:30) sends JSON strings only — no binary body, no headers,
// no progress events. This slice may not edit the session, so it does not
// pretend: the one real upload reachable over JSON is create-post
// media[] (post-media-storage.ts: exactly one JPEG/PNG/WebP image,
// base64, alt text at most 240, stored when the post is created and
// rendered from media[] by PostRow). No percentage is invented, video
// and files are said plainly as not on the web yet, and a draft or
// scheduled post cannot carry that image because their strict bodies
// accept only attachment-id content[]. Attachments already on a draft
// from the phone are preserved by omitting content from the PATCH
// (drafts/service.ts update: content ?? currentContent).
import { normalizePost, type Page, type Post, type PostAudience, type SessionLike } from "../../api";
import { bool, enc, num, optNum, page, qs, row, rows, str, strings } from "../contract";

export type { PostAudience };
export type ReplyPermission = "everyone" | "followers" | "mentioned" | "none";
export type ResultsVisibility = "always" | "afterVote" | "afterClose";

/** POST_TEXT_MAX and the draft/scheduled text cap are all 5,000. The
 *  10,000 "long" kind is not offered here: it could neither be drafted
 *  nor scheduled, so one honest cap covers every button on the page. */
export const TEXT_MAX = 5000;
/** Client cap for the JSON image. Server default is 2 MiB
 *  (MODULA_MEDIA_UPLOAD_MAX_BYTES) under a 4 MiB body limit; production
 *  env was not read, so the server may still refuse and its message is
 *  shown as written. */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const ALT_MAX = 240;

export interface ComposerCapabilities {
  scheduledEnabled: boolean;
  minLeadSeconds: number;
  maxLeadDays: number;
  maxPending: number;
  draftsEnabled: boolean;
}
export function normalizeCapabilities(v: unknown): ComposerCapabilities {
  const r = row(v), s = row(r.scheduledPosts), d = row(r.drafts);
  return {
    scheduledEnabled: bool(s.enabled),
    minLeadSeconds: num(s.minLeadSeconds),
    maxLeadDays: num(s.maxLeadDays),
    maxPending: num(s.maxPending),
    draftsEnabled: bool(d.enabled),
  };
}

export interface ContentRef { type: string; attachmentId: string; caption?: string }
const contentRefs = (v: unknown): ContentRef[] =>
  rows(v).flatMap((r) => {
    const type = str(r.type), attachmentId = str(r.attachmentId);
    return type && attachmentId ? [{ type, attachmentId, caption: str(r.caption) }] : [];
  });

const audience = (v: unknown): PostAudience =>
  v === "followers" || v === "private" ? v : "public";
const reply = (v: unknown): ReplyPermission =>
  v === "followers" || v === "mentioned" || v === "none" ? v : "everyone";

export interface ComposeDraft {
  id: string; text: string; audience: PostAudience; replyPermission: ReplyPermission;
  content: ContentRef[]; state: string; publishedPostId: string | null;
  version: number; updatedAt: string;
}
export function normalizeDraft(v: unknown): ComposeDraft {
  const r = row(row(v).draft ?? v);
  return {
    id: str(r.id) ?? "", text: typeof r.text === "string" ? r.text : "",
    audience: audience(r.audience), replyPermission: reply(r.replyPermission),
    content: contentRefs(r.content), state: str(r.state) ?? "",
    publishedPostId: str(r.publishedPostId) ?? null,
    version: num(r.version), updatedAt: str(r.updatedAt) ?? "",
  };
}

export interface ScheduledPost {
  id: string; text: string; audience: PostAudience; replyPermission: ReplyPermission;
  content: ContentRef[]; publishAt: string; state: string;
  publishedPostId: string | null; failureReason: string | null;
  attempts: number; version: number; updatedAt: string;
}
export function normalizeScheduled(v: unknown): ScheduledPost {
  const r = row(row(v).scheduledPost ?? v);
  return {
    id: str(r.id) ?? "", text: typeof r.text === "string" ? r.text : "",
    audience: audience(r.audience), replyPermission: reply(r.replyPermission),
    content: contentRefs(r.content), publishAt: str(r.publishAt) ?? "",
    state: str(r.state) ?? "", publishedPostId: str(r.publishedPostId) ?? null,
    failureReason: str(r.failureReason) ?? null, attempts: num(r.attempts),
    version: num(r.version), updatedAt: str(r.updatedAt) ?? "",
  };
}

export interface LinkCheck {
  url: string; domain: string; title: string | null; description: string | null;
  siteName: string | null; imageUrl: string | null;
  level: "ok" | "warning" | "blocked" | "unknown"; reasons: string[];
}
/** {preview: LinkPreview, safety: {level,reasons,domain}}. Create-post
 *  stores no link fields (writes.ts link_* are null), so this is a
 *  preview and safety check only — never an attached card. */
export function normalizeLinkCheck(v: unknown): LinkCheck {
  const r = row(v), p = row(r.preview), s = row(r.safety);
  const level = str(s.level);
  return {
    url: str(p.canonicalUrl) ?? str(p.url) ?? "",
    domain: str(p.domain) ?? str(s.domain) ?? "",
    title: str(p.title) ?? null, description: str(p.description) ?? null,
    siteName: str(p.siteName) ?? null, imageUrl: str(p.imageUrl) ?? null,
    level: level === "ok" || level === "warning" || level === "blocked" ? level : "unknown",
    reasons: strings(s.reasons),
  };
}

export const SAFETY_WORDS: Record<string, string> = {
  not_encrypted: "the link is not encrypted (http)",
  ip_address: "the link uses a bare IP address",
  lookalike_domain: "the domain may imitate another site",
};

export interface HashtagSuggestion { tag: string; uses: number }
export const normalizeHashtags = (v: unknown): HashtagSuggestion[] =>
  rows(row(v).items).flatMap((r) => {
    const tag = str(r.tag);
    return tag && /^[a-z0-9_]{2,40}$/.test(tag) ? [{ tag, uses: num(r.uses) }] : [];
  });

export interface CreatedPoll { id: string; postId: string; totalVotes: number | null }
export function normalizePoll(v: unknown): CreatedPoll {
  const r = row(v);
  // Hidden totals are null on the wire and stay hidden, never 0.
  return { id: str(r.id) ?? "", postId: str(r.postId) ?? "", totalVotes: optNum(r.totalVotes) };
}

// --- Pure validation, mirroring the deployed services ----------------------

export interface ComposeInput {
  text: string; audience: PostAudience; replyPermission: ReplyPermission;
}
export interface ImageInput {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  base64: string; width?: number; height?: number; altText?: string;
}

/** Magic bytes, not the file name or the browser's claimed type: the
 *  deployed legacy store trusts mimeType, so the client proves the
 *  signature before anything is sent. HEIC/GIF/SVG return null. */
export function sniffImage(b: Uint8Array): ImageInput["mimeType"] | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x))
    return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export function imageProblem(byteSize: number, mime: string | null, alt: string): string | null {
  if (!mime) return "That file is not a JPEG, PNG or WebP image. HEIC photos need converting first — most browsers cannot show them either.";
  if (byteSize < 1) return "That file is empty.";
  if (byteSize > IMAGE_MAX_BYTES) return "That image is over 2 MB, the most this web composer sends. A smaller export will work.";
  if (alt.trim().length > ALT_MAX) return `Image description is at most ${ALT_MAX} characters.`;
  return null;
}

/** polls.ts: 2-4 options, NFKC-trimmed, 1-25 characters, unique
 *  case-insensitively; closes 5 minutes to 7 days out. */
export function pollProblem(options: string[]): string | null {
  const clean = options.map((o) => o.normalize("NFKC").trim()).filter(Boolean);
  if (clean.length < 2 || clean.length > 4) return "A poll needs between 2 and 4 options.";
  if (clean.some((o) => o.length > 25)) return "Poll options are at most 25 characters.";
  if (new Set(clean.map((o) => o.toLocaleLowerCase())).size !== clean.length)
    return "Poll options must be different from each other.";
  return null;
}
export const cleanPollOptions = (options: string[]): string[] =>
  options.map((o) => o.normalize("NFKC").trim()).filter(Boolean);

export function scheduleProblem(
  publishAt: Date, caps: ComposerCapabilities, now = Date.now(),
): string | null {
  if (!caps.scheduledEnabled) return "Scheduling is not available right now.";
  if (Number.isNaN(publishAt.getTime())) return "Choose a date and time.";
  const lead = publishAt.getTime() - now;
  if (lead < caps.minLeadSeconds * 1000)
    return `Scheduled posts must be at least ${Math.round(caps.minLeadSeconds / 60)} minute(s) in the future.`;
  if (caps.maxLeadDays > 0 && lead > caps.maxLeadDays * 86_400_000)
    return `Scheduled posts can be at most ${caps.maxLeadDays} days in the future.`;
  return null;
}

/** The first http(s) URL in the text, sentence punctuation left behind.
 *  Only an explicit button sends it to the preview route — typing never
 *  fires a request per keystroke. */
export function firstUrl(text: string): string | null {
  const match = /https?:\/\/[^\s<>"']+/i.exec(text);
  if (!match) return null;
  let url = match[0];
  while (/[.,;:!?]$/.test(url)) url = url.slice(0, -1);
  while (url.endsWith(")") && (url.match(/\)/g) ?? []).length > (url.match(/\(/g) ?? []).length)
    url = url.slice(0, -1);
  try { return new URL(url).toString(); } catch { return null; }
}

/** The hashtag being typed at the end of the text, if any. Suggest
 *  accepts [a-z0-9_]{0,40} and returns tags of 2-40. */
export function trailingHashtag(text: string): string | null {
  const match = /(?:^|\s)#([A-Za-z0-9_]{1,40})$/.exec(text);
  return match ? match[1]!.toLowerCase() : null;
}
export function completeHashtag(text: string, tag: string): string {
  return text.replace(/#([A-Za-z0-9_]{1,40})$/, `#${tag} `);
}

// --- Exact bodies (strict routes reject any unknown field) -----------------

export const postBody = (i: ComposeInput, idempotencyKey: string, image?: ImageInput) => ({
  text: i.text.trim(), audience: i.audience, replyPermission: i.replyPermission,
  idempotencyKey,
  ...(image ? { media: [{ kind: "image" as const, ...image }] } : {}),
});
export const draftCreateBody = (i: ComposeInput, idempotencyKey: string) => ({
  text: i.text.trim(), audience: i.audience, replyPermission: i.replyPermission, idempotencyKey,
});
/** No content key on purpose: omitting it preserves phone attachments. */
export const draftUpdateBody = (i: ComposeInput, expectedVersion: number) => ({
  text: i.text.trim(), audience: i.audience, replyPermission: i.replyPermission, expectedVersion,
});
export const scheduledBody = (i: ComposeInput, publishAt: string, idempotencyKey: string) => ({
  text: i.text.trim(), audience: i.audience, replyPermission: i.replyPermission,
  publishAt, idempotencyKey,
});
export const pollBody = (
  options: string[], closesAt: string, allowVoteChanges: boolean,
  resultsVisibility: ResultsVisibility,
) => ({ options: cleanPollOptions(options), closesAt, allowVoteChanges, resultsVisibility });

export function createComposeApi(session: SessionLike) {
  const get = <T>(p: string) => session.authedJson<T>(p);
  const send = (p: string, method: string, body?: unknown) =>
    session.authedFetch(p, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return {
    capabilities: async () => normalizeCapabilities(await get("/v1/composer/capabilities")),
    draft: async (id: string) => normalizeDraft(await get(`/v1/me/drafts/${enc(id)}`)),
    createDraft: async (i: ComposeInput, key: string) =>
      normalizeDraft(await send("/v1/me/drafts", "POST", draftCreateBody(i, key))),
    updateDraft: async (id: string, i: ComposeInput, version: number) =>
      normalizeDraft(await send(`/v1/me/drafts/${enc(id)}`, "PATCH", draftUpdateBody(i, version))),
    publishDraft: async (id: string, version: number) => {
      const r = row(await send(`/v1/me/drafts/${enc(id)}/publish`, "POST", { expectedVersion: version }));
      return { draft: normalizeDraft(r.draft), postId: str(r.postId) ?? "", created: bool(r.created) };
    },
    createPost: async (i: ComposeInput, key: string, image?: ImageInput): Promise<Post> =>
      normalizePost(await send("/v1/posts", "POST", postBody(i, key, image))),
    createPoll: async (postId: string, body: ReturnType<typeof pollBody>) =>
      normalizePoll(await send(`/v1/posts/${enc(postId)}/poll`, "POST", body)),
    linkCheck: async (url: string) =>
      normalizeLinkCheck(await get(`/v1/link-previews${qs({ url })}`)),
    hashtags: async (q: string) => normalizeHashtags(await get(`/v1/hashtags/suggest${qs({ q })}`)),
    scheduled: (state: string, cursor?: string | null): Promise<Page<ScheduledPost>> =>
      get(`/v1/me/scheduled-posts${qs({ limit: 20, state, cursor })}`)
        .then((v) => page(v, normalizeScheduled)),
    schedule: async (i: ComposeInput, publishAt: string, key: string) =>
      normalizeScheduled(await send("/v1/me/scheduled-posts", "POST", scheduledBody(i, publishAt, key))),
    cancelScheduled: async (s: ScheduledPost) =>
      normalizeScheduled(await send(
        `/v1/me/scheduled-posts/${enc(s.id)}${qs({ expectedVersion: s.version })}`, "DELETE")),
    // The route schemas an object body, so {} is sent, not an empty body.
    // Send-now only makes the worker job due; it is not yet published.
    sendNow: async (id: string) =>
      normalizeScheduled(await send(`/v1/me/scheduled-posts/${enc(id)}/send-now`, "POST", {})),
    retryScheduled: async (s: ScheduledPost) =>
      normalizeScheduled(await send(`/v1/me/scheduled-posts/${enc(s.id)}/retry`, "POST",
        { expectedVersion: s.version })),
  };
}
export type ComposeApi = ReturnType<typeof createComposeApi>;

/** Non-cryptographic fingerprint so an idempotency snapshot covers every
 *  image byte without keeping megabytes of base64 as a map key. */
export function fingerprint(value: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 0x01000193);
    b = Math.imul(b + value.charCodeAt(i) + i, 0x85ebca6b);
  }
  return `${value.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}
