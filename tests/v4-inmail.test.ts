// B7 contract tests: shapes copied from deployed fd79f336 handlers cited in
// domains/inmail/inmail.ts, with an injected fake session and no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canReply, createInMailApi, draftEditableOnWeb, internalHandle, letterSignature,
  retainedKey,
  normalizeDraft, normalizeFolders, normalizeMessage, normalizeThread,
} from "../apps/web/src/lib/app/domains/inmail/inmail";

const thread = {
  id: "t1", subject: "Hello", participants: [{ id: "a1", handle: "alice", displayName: "Alice", avatarUrl: null }],
  preview: "Hi", unread: true, markedUnread: false, externalSender: null,
  hasFullBody: false, hasAttachments: true, folder: "inbox", category: "primary",
  important: true, trashedAt: null, updatedAt: "2026-12-15T10:00:00.000Z",
};
function fake(responses: Record<string, unknown>) {
  const calls: { path: string; method?: string; body?: string }[] = [];
  const get = (path: string) => {
    const k = Object.keys(responses).find((x) => path.startsWith(x));
    if (!k) throw new Error(`unexpected ${path}`);
    return responses[k];
  };
  return { calls, session: {
    authedJson: async <T>(path: string): Promise<T> => { calls.push({ path }); return get(path) as T; },
    authedFetch: async (path: string, init?: { method?: string; body?: string }) => {
      calls.push({ path, ...init }); return get(path);
    },
  } };
}

test("InMailThreadDto: broadcast absent ordinarily, external sender kept", () => {
  assert.equal(normalizeThread(thread).broadcast, false);
  assert.equal(normalizeThread(thread).participants[0].handle, "alice");
  const ext = normalizeThread({ ...thread, participants: [], externalSender: { address: "x@example.com", displayName: null }, sendStatus: "failed", sendError: "Mailbox refused" });
  assert.deepEqual(ext.externalSender, { address: "x@example.com", displayName: null });
  assert.equal(canReply(ext), false);
  assert.equal(canReply(normalizeThread({ ...thread, broadcast: true })), false);
  assert.equal(canReply(normalizeThread(thread)), true);
});

test("MessageDto: external sender has no identity, attachments are metadata", () => {
  const m = normalizeMessage({
    id: "m1", conversationId: "t1", sender: { id: null, handle: "", displayName: "X", avatarUrl: null },
    body: "<b>plain</b>", subject: null, sentAt: "2026-12-15T10:00:00.000Z", createdAt: "2026-12-15T10:00:00.000Z",
    isOwn: false, delivery: "sent", externalSender: { address: "x@example.com", displayName: "X" },
    hasFullBody: true, attachments: [{ id: "a", kind: "pdf", mimeType: "application/pdf", filename: "a.pdf", byteSize: 12, checksum: null, durationMs: null, durationSeconds: null, waveform: null, width: null, height: null, url: "/secret-ish" }],
  });
  assert.equal(m.sender.id, null); assert.equal(m.body, "<b>plain</b>");
  assert.deepEqual(m.attachments, [{ id: "a", kind: "pdf", mimeType: "application/pdf", filename: "a.pdf", byteSize: 12 }]);
});

test("folders wrapper and draft DTO", () => {
  const f = normalizeFolders({ folders: [{ id: "f1", name: "Work", parentId: null, colour: null, counts: { total: 2, unread: 1 }, createdAt: "", updatedAt: "" }], system: [{ id: "inbox", total: 3, unread: 1 }] });
  assert.equal(f.folders[0].unread, 1); assert.equal(f.system[0].total, 3);
  const d = normalizeDraft({ id: "d1", idempotencyKey: null, recipients: ["alice"], subject: null, body: "x", attachments: [], threadId: null, replyToMessageId: null, state: "editing", sentMessageId: null, version: 2, createdAt: "", updatedAt: "" });
  assert.equal(draftEditableOnWeb(d), true);
  assert.equal(draftEditableOnWeb({ ...d, recipients: ["x@example.com"] }), false);
  assert.equal(draftEditableOnWeb({ ...d, attachmentCount: 1 }), false);
  assert.equal(draftEditableOnWeb({ ...d, threadId: "t1" }), false);
});

test("internal handles only — addresses never reach compose", async () => {
  assert.equal(internalHandle("@alice"), "alice");
  assert.equal(internalHandle("modula.digital"), "modula.digital");
  for (const bad of ["x@example.com", "a b", "a/b", "", "@"]) assert.equal(internalHandle(bad), null, bad);
  const { session, calls } = fake({});
  await assert.rejects(createInMailApi(session).compose("x@example.com", "s", "b", "k"), /not an email address/);
  assert.equal(calls.length, 0);
});

test("routes, query gates and body idempotency match the handlers", async () => {
  const { session, calls } = fake({
    "/v1/in-mail?": { items: [thread], nextCursor: "c2", hasMore: true },
    "/v1/in-mail/t1": { thread, messages: [] },
    "/v1/in-mail": { thread },
    "/v1/me/inmail/drafts/d1/send": { draft: {}, messageId: "m1", threadId: "t9", created: true },
  });
  const api = createInMailApi(session);
  assert.equal((await api.list({ folder: "sent", category: "social", q: "x" })).nextCursor, "c2");
  assert.ok(!calls[0].path.includes("category"), "category only with inbox");
  assert.ok(!calls[0].path.includes("q="), "q needs 2+ characters");
  await api.list({ folder: "inbox", category: "social", important: true, unread: true, q: "hello" });
  assert.match(calls[1].path, /folder=inbox.*category=social.*important=true.*unread=true.*q=hello/);
  await api.thread("t1", true);
  assert.equal(calls[2].path, "/v1/in-mail/t1?fullBody=true");
  await api.compose("@alice", " Hi ", "Body", "key-1");
  assert.deepEqual(JSON.parse(calls[3].body!), { to: "alice", subject: "Hi", body: "Body", idempotencyKey: "key-1" });
  const sent = await api.sendDraft(normalizeDraft({ id: "d1", recipients: ["alice"], body: "x", attachments: [], state: "editing", version: 3 }));
  assert.equal(sent.threadId, "t9");
  assert.deepEqual(JSON.parse(calls[4].body!), { expectedVersion: 3 });
});

test("draft update/delete carry expectedVersion; no HTML sink in surface", async () => {
  const draft = { id: "d1", recipients: ["alice"], subject: "s", body: "x", attachments: [], threadId: null, state: "editing", version: 2, updatedAt: "" };
  const { session, calls } = fake({ "/v1/me/inmail/drafts/d1": { draft: { ...draft, version: 3 } } });
  const api = createInMailApi(session);
  await api.updateDraft(normalizeDraft(draft), "alice", "s2", "y");
  assert.equal(calls[0].method, "PATCH");
  assert.deepEqual(JSON.parse(calls[0].body!), { expectedVersion: 2, recipients: ["alice"], subject: "s2", body: "y" });
  await api.deleteDraft(normalizeDraft(draft));
  assert.equal(calls[1].path, "/v1/me/inmail/drafts/d1?expectedVersion=2");
  const src = readFileSync(new URL("../apps/web/src/lib/app/domains/inmail/InMail.svelte", import.meta.url), "utf8");
  assert.ok(!src.includes("{@html") && !src.includes("innerHTML") && !src.includes("V4-STUB"));
  assert.ok(!/localStorage|sessionStorage|Idempotency-Key|X-Acting-Actor/.test(src));
});

test("review 6360995836: draft key is retained per unchanged content, reminted on any edit", () => {
  let n = 0;
  const mint = () => `key-${++n}`;
  const sig = letterSignature("@alice", "Hi", "Body");
  const first = retainedKey(sig, null, mint);
  // Ambiguous failure, unchanged retry: the very same key, no second draft.
  assert.equal(retainedKey(sig, first, mint).key, "key-1");
  assert.equal(n, 1);
  for (const changed of [
    letterSignature("@bob", "Hi", "Body"),
    letterSignature("@alice", "Hi!", "Body"),
    letterSignature("@alice", "Hi", "Body, edited"),
    // Field boundaries cannot be forged by newlines in the body.
    letterSignature("@alice", "Hi\nBody", ""),
  ]) assert.notEqual(retainedKey(changed, first, mint).key, "key-1");
});

test("review 6360995836: send-draft adopts the saved version before sending", () => {
  const src = readFileSync(new URL("../apps/web/src/lib/app/domains/inmail/InMail.svelte", import.meta.url), "utf8");
  const at = src.indexOf("const saved = await api.updateDraft");
  assert.ok(at > 0);
  const block = src.slice(at, src.indexOf("Send draft", at));
  assert.ok(block.indexOf("editing = saved;") > 0, "saved version adopted");
  assert.ok(block.indexOf("editing = saved;") < block.indexOf("api.sendDraft(saved)"),
    "adopted before the send, so a failed send retries on the new expectedVersion");
  // Save as draft goes through the retained key, never a fresh UUID per click.
  assert.ok(!src.includes("createDraft(to, subject, body, crypto.randomUUID())"));
  assert.ok(src.includes("retainedKey(letterSignature(to, subject, body), draftKey)"));
  // Drafts list: a reset racing More drafts cannot land out of order.
  assert.ok(src.includes("const gen = ++draftsGeneration;"));
  assert.ok(src.includes("if (gen !== draftsGeneration) return;"));
});
