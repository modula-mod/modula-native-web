import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canEdit,
  conversationPreview,
  createChatsApi,
  mergeMessages,
  normalizeConversation,
  normalizeMessage,
  normalizeRequest,
  pendingSendFor,
  orderConversations,
  pollDelayMs,
} from "../apps/web/src/lib/app/domains/chats/chats";
import type { SessionLike } from "../apps/web/src/lib/app/api";

// Fixtures are the deployed fd79f336 DTOs field for field:
// ConversationDto / MessageDto / MessageRequestDto in
// services/greenfield-api/src/domains/messaging/service.ts, capabilities in
// register-messaging-routes.ts + register-messaging-features-routes.ts.

function fake(responses: Record<string, unknown>) {
  const calls: Array<{ path: string; method?: string; body?: string }> = [];
  const answer = (key: string) => {
    if (!(key in responses)) throw new Error(`unexpected ${key}`);
    return responses[key];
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

const ada = { id: "a2", handle: "ada", displayName: "Ada", avatarUrl: null };
const convDto = (over: Record<string, unknown> = {}) => ({
  id: "c1", kind: "direct", requestState: "active", participants: [ada], group: null,
  lastMessage: { id: "m9", body: "see you there", sentAt: "2026-12-15T20:00:00.000Z", senderId: "a2", kind: "text" },
  unreadCount: 2, updatedAt: "2026-12-15T20:00:00.000Z", muted: false, archived: false,
  markedUnread: false, pinned: false, pinnedAt: null, notificationLevel: "all",
  theme: null, disappearingTtlSeconds: null, encryption: "plaintext", ...over,
});
const msgDto = (over: Record<string, unknown> = {}) => ({
  id: "m1", conversationId: "c1", sender: ada, externalSender: null, hasFullBody: false,
  body: "hello", subject: null, sentAt: "2026-12-15T20:00:00.000Z",
  createdAt: "2026-12-15T20:00:00.000Z", isOwn: false, delivery: "sent", kind: "text",
  attachments: [], mentions: [], clientMessageId: null, replyTo: null,
  reactions: [{ emoji: "❤️", count: 1, mine: true }], editedAt: null, deleted: false, ...over,
});

test("encrypted and unknown chats lose the stored-plaintext preview entirely", () => {
  for (const encryption of ["e2ee", undefined, "something-new"]) {
    const c = normalizeConversation(convDto({ encryption }));
    assert.equal(c.lastMessage, null);
    assert.ok(!JSON.stringify(c).includes("see you there"));
    assert.match(conversationPreview(c), /open on your phone/i);
  }
  assert.equal(normalizeConversation(convDto()).lastMessage?.body, "see you there");
  assert.equal(conversationPreview(normalizeConversation(convDto({ lastMessage: { id: "m9", body: "", sentAt: "2026-12-15T20:00:00.000Z", senderId: "a2", kind: "text" } }))), "Message removed");
});

test("no plaintext read or write is even attempted for a non-plaintext chat", async () => {
  const f = fake({});
  const api = createChatsApi(f.session);
  for (const encryption of ["e2ee", undefined]) {
    const c = normalizeConversation(convDto({ encryption }));
    await assert.rejects(() => api.messages(c), /encrypted/i);
    await assert.rejects(() => api.sendMessage(c, "hi", "client-1234"), /encrypted/i);
    await assert.rejects(() => api.edit(c, "m1", "hi"), /encrypted/i);
    await assert.rejects(() => api.unsend(c, "m1"), /encrypted/i);
    await assert.rejects(() => api.react(c, "m1", "❤️", true), /encrypted/i);
    await assert.rejects(() => api.markRead(c), /encrypted/i);
  }
  assert.deepEqual(f.calls, []);
});

test("inbox, archived, messages and older pages use the deployed cursor routes", async () => {
  const f = fake({
    "/v1/conversations?limit=50": { items: [convDto()], nextCursor: "n1", hasMore: true },
    "/v1/conversations?archived=true&cursor=n1&limit=50": { items: [], nextCursor: null, hasMore: false },
    "/v1/conversations/c1/messages?limit=40": { items: [msgDto()], nextCursor: "o1", hasMore: true },
    "/v1/conversations/c1/messages?cursor=o1&limit=40": { items: [msgDto({ id: "m0", sentAt: "2026-12-15T19:00:00.000Z" })], nextCursor: null, hasMore: false },
  });
  const api = createChatsApi(f.session);
  const inbox = await api.list(false);
  assert.equal(inbox.items[0].participants[0].handle, "ada");
  assert.equal(inbox.nextCursor, "n1");
  await api.list(true, "n1");
  const page = await api.messages(inbox.items[0]);
  assert.equal(page.items[0].reactions[0].mine, true);
  assert.equal((await api.messages(inbox.items[0], page.nextCursor)).items[0].id, "m0");
});

test("resolve searches bounded list pages and never opens blind", async () => {
  const f = fake({
    "/v1/conversations?limit=50": { items: [convDto({ id: "other" })], nextCursor: null, hasMore: false },
    "/v1/conversations?archived=true&limit=50": { items: [convDto({ archived: true, encryption: "e2ee" })], nextCursor: null, hasMore: false },
  });
  const found = await createChatsApi(f.session).resolve("c1");
  assert.equal(found?.encryption, "e2ee");
  assert.equal(found?.lastMessage, null);
  const g = fake({
    "/v1/conversations?limit=50": { items: [], nextCursor: null, hasMore: false },
    "/v1/conversations?archived=true&limit=50": { items: [], nextCursor: null, hasMore: false },
  });
  assert.equal(await createChatsApi(g.session).resolve("nope"), null);
});

test("start sends the handle only, never initial text into an unknown mode", async () => {
  const f = fake({ "POST /v1/conversations": { conversation: convDto({ encryption: "e2ee" }), created: false } });
  const c = await createChatsApi(f.session).start(" @ada ");
  assert.equal(c.encryption, "e2ee");
  assert.deepEqual(JSON.parse(f.calls[0].body ?? "{}"), { handle: "ada" });
});

test("send, edit, unsend and reactions match the handlers, idempotency in the body", async () => {
  const f = fake({
    "POST /v1/conversations/c1/messages": { message: msgDto({ id: "m2", isOwn: true, body: "hi" }), duplicate: true },
    "PATCH /v1/conversations/c1/messages/m2": { message: msgDto({ id: "m2", isOwn: true, body: "hi again", editedAt: "2026-12-15T20:01:00.000Z" }) },
    "DELETE /v1/conversations/c1/messages/m2": { ok: true },
    "PUT /v1/conversations/c1/messages/m1/reactions": { reactions: [{ emoji: "👍", count: 1, mine: true }] },
    [`DELETE /v1/conversations/c1/messages/m1/reactions?emoji=${encodeURIComponent("👍")}`]: { reactions: [] },
  });
  const api = createChatsApi(f.session);
  const c = normalizeConversation(convDto());
  assert.equal((await api.sendMessage(c, "hi", "client-1234", "m1")).id, "m2");
  assert.deepEqual(JSON.parse(f.calls[0].body ?? "{}"), { text: "hi", clientMessageId: "client-1234", replyToMessageId: "m1" });
  assert.equal((await api.edit(c, "m2", "hi again")).editedAt, "2026-12-15T20:01:00.000Z");
  await api.unsend(c, "m2");
  assert.equal((await api.react(c, "m1", "👍", true))[0].emoji, "👍");
  assert.deepEqual(await api.react(c, "m1", "👍", false), []);
});

test("requests, mute, archive, capability-gated pin and capabilities shapes", async () => {
  const f = fake({
    "/v1/message-requests": { items: [{ id: "c7", conversationId: "c7", kind: "direct", group: null, sender: ada, preview: "hello?", createdAt: "2026-12-15T19:00:00.000Z" }] },
    "POST /v1/message-requests/c7/accept": { conversation: convDto({ id: "c7" }) },
    "POST /v1/message-requests/c7/decline": { ok: true },
    "POST /v1/conversations/c1/mute": { muted: true, mutedUntil: "9999-12-31T00:00:00.000Z" },
    "POST /v1/conversations/c1/archive": { archived: true },
    "POST /v1/conversations/c1/pin": { pinned: true, pinnedAt: "2026-12-15T20:02:00.000Z" },
    "POST /v1/conversations/c1/unread": { markedUnread: true },
    "/v1/messaging/capabilities": { version: 3, markUnread: true, chatPins: { enabled: true, max: 5 }, e2ee: { enabled: true, modeSwitch: true } },
  });
  const api = createChatsApi(f.session);
  assert.equal((await api.requests())[0].preview, "Wants to send you a message.");
  assert.equal((await api.acceptRequest("c7")).id, "c7");
  await api.declineRequest("c7");
  const c = normalizeConversation(convDto());
  assert.equal(await api.setMuted(c, true), true);
  assert.equal(await api.setArchived(c, true), true);
  assert.equal(await api.setPinned(c, true), true);
  assert.equal(await api.setMarkedUnread(c, true), true);
  assert.deepEqual(await api.capabilities(), { chatPins: true, markUnread: true });
  const off = fake({ "/v1/messaging/capabilities": { markUnread: false, chatPins: { enabled: false } } });
  assert.deepEqual(await createChatsApi(off.session).capabilities(), { chatPins: false, markUnread: false });
});

test("deleted, voice and media messages stay honest and drop authed URLs", () => {
  const deleted = normalizeMessage(msgDto({ deleted: true, body: "", reactions: [], attachments: [] }));
  assert.equal(deleted.deleted, true);
  const media = normalizeMessage(msgDto({
    kind: "media", body: "",
    attachments: [{ id: "at1", kind: "image", mimeType: "image/jpeg", filename: "photo.jpg", byteSize: 1234, checksum: null, durationMs: null, durationSeconds: null, waveform: null, width: 10, height: 10, url: "https://api.modula.digital/v1/attachments/at1" }],
  }));
  assert.equal(media.attachments[0].filename, "photo.jpg");
  assert.ok(!JSON.stringify(media).includes("api.modula.digital"));
});

test("poll merge, pin ordering, edit window and 429 backoff", () => {
  const a = normalizeMessage(msgDto());
  const edited = normalizeMessage(msgDto({ body: "edited", editedAt: "2026-12-15T20:01:00.000Z" }));
  const older = normalizeMessage(msgDto({ id: "m0", sentAt: "2026-12-15T19:00:00.000Z" }));
  assert.deepEqual(mergeMessages([older, a], [edited]).map((m) => [m.id, m.body]), [["m0", "hello"], ["m1", "edited"]]);
  const pinned = normalizeConversation(convDto({ id: "p", pinned: true, updatedAt: "2026-12-14T00:00:00.000Z" }));
  assert.equal(orderConversations([normalizeConversation(convDto()), pinned])[0].id, "p");
  const own = normalizeMessage(msgDto({ isOwn: true }));
  assert.equal(canEdit(own, Date.parse("2026-12-15T20:14:00.000Z")), true);
  assert.equal(canEdit(own, Date.parse("2026-12-15T20:16:00.000Z")), false);
  assert.equal(canEdit(a, Date.parse("2026-12-15T20:01:00.000Z")), false);
  assert.equal(pollDelayMs(20_000, 0), 20_000);
  assert.equal(pollDelayMs(20_000, 2), 80_000);
  assert.equal(pollDelayMs(20_000, 99), 300_000);
  assert.equal(pollDelayMs(20_000, 1, { status: 429, retryAfterSeconds: 120 }), 120_000);
});

test("the slice has no toggle, key code, HTML sink, token storage or realtime claim", () => {
  const ts = readFileSync("apps/web/src/lib/app/domains/chats/chats.ts", "utf8");
  const svelte = readFileSync("apps/web/src/lib/app/domains/chats/Chats.svelte", "utf8");
  for (const src of [ts, svelte]) {
    assert.ok(!src.includes("{@html}"));
    assert.ok(!/innerHTML|localStorage|sessionStorage|WebSocket|Idempotency-Key|X-Acting-Actor/.test(src));
    assert.ok(!/\/v1\/e2ee|mode-switch|prekeys|envelopes/.test(src));
    assert.ok(!src.includes("V4-STUB-INTEGRATION-ONLY"));
  }
  assert.match(svelte, /Encrypted — open on your phone/);
  assert.match(svelte, /not live/);
});

test("review 6360986792: a request preview never reaches the UI, whatever the DTO said", async () => {
  // fd79f336 listRequests: no encryption field; direct preview is
  // latestMessages stored plaintext, group preview is invite copy.
  const secret = "pre-encryption words";
  for (const over of [
    {},
    { kind: undefined },
    { kind: "something-new" },
    { encryption: "e2ee" },
    { encryption: "plaintext" },
  ]) {
    const r = normalizeRequest({ id: "c7", conversationId: "c7", kind: "direct", group: null,
      sender: ada, preview: secret, createdAt: "2026-12-15T19:00:00.000Z", ...over });
    assert.equal(r.preview, "Wants to send you a message.");
    assert.ok(!JSON.stringify(r).includes(secret));
  }
  const g = normalizeRequest({ id: "c8", conversationId: "c8", kind: "group",
    group: { title: "Book club", description: null, memberCount: 3, myRole: "member" },
    sender: ada, preview: secret, createdAt: "2026-12-15T19:00:00.000Z" });
  assert.equal(g.preview, "Invited you to Book club");
  assert.ok(!JSON.stringify(g).includes(secret));
  // Through the API too, not just the normaliser in isolation.
  const f = fake({ "/v1/message-requests": { items: [
    { id: "c7", conversationId: "c7", kind: "direct", group: null, sender: ada, preview: secret, createdAt: "2026-12-15T19:00:00.000Z" },
  ] } });
  assert.ok(!JSON.stringify(await createChatsApi(f.session).requests()).includes(secret));
});

test("review 6360986792: clientMessageId is bound to text, reply target and conversation", () => {
  let n = 0;
  const mint = () => `client-${++n}`;
  const first = pendingSendFor(null, "c1", "hi", "m1", mint);
  assert.equal(pendingSendFor(first, "c1", "hi", "m1", mint).clientMessageId, "client-1");
  assert.equal(n, 1, "unchanged lost-response retry reuses the id");
  for (const [c, text, reply] of [
    ["c1", "hi, edited", "m1"],
    ["c1", "hi", "m2"],
    ["c1", "hi", null],
    ["c2", "hi", "m1"],
  ] as const) assert.notEqual(pendingSendFor(first, c, text, reply, mint).clientMessageId, "client-1");
  const src = readFileSync("apps/web/src/lib/app/domains/chats/Chats.svelte", "utf8");
  assert.ok(!src.includes("pendingClientId"));
  assert.ok(src.includes("pendingSendFor(pendingSend, c.id, text, replyTo?.id ?? null)"));
  assert.ok(src.includes('if (draft.trim() === attempt.text) draft = "";'),
    "success clears only the words actually sent");
});
