import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dayLabel, joins, listTime, unreadLabel } from "../apps/web/src/lib/app/domains/chats/thread";
import type { ChatMessage } from "../apps/web/src/lib/app/domains/chats/chats";

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "m1", conversationId: "c1", sender: { id: "a", handle: "a", displayName: "A", avatarUrl: null },
  body: "hi", sentAt: "2026-12-16T10:00:00Z", isOwn: false, delivery: "sent", kind: "text",
  attachments: [], replyTo: null, reactions: [], editedAt: null, deleted: false, ...over,
});
test("R3 runs join one sender on one day only", () => {
  assert.equal(joins(msg(), msg({ id: "m2" })), true);
  assert.equal(joins(msg(), msg({ isOwn: true })), false);
  assert.equal(joins(msg(), msg({ sentAt: "2026-12-17T10:00:00Z" })), false);
  assert.equal(joins(msg({ sentAt: "nope" }), msg({ sentAt: "nope" })), false);
  assert.equal(joins(undefined, msg()), false);
});
test("R3 times are concise and unread caps at 99+", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  assert.equal(listTime("2026-12-16T10:05:00Z", now, "UTC"), "10:05");
  assert.match(listTime("2026-12-01T10:05:00Z", now, "UTC"), /1 Dec/);
  assert.equal(dayLabel("2026-12-16T01:00:00Z", now, "UTC"), "Today");
  assert.equal(listTime("nope", now), "");
  assert.equal(unreadLabel(150), "99+");
});
test("R3 keeps the encryption boundary and no HTML sink", () => {
  const chats = readFileSync("apps/web/src/lib/app/domains/chats/Chats.svelte", "utf8");
  const mail = readFileSync("apps/web/src/lib/app/domains/inmail/InMail.svelte", "utf8");
  // Encrypted branch renders before any composer, and messages are only
  // fetched behind isStandard in loadConversation.
  assert.ok(chats.indexOf("Encrypted — open on your phone") < chats.indexOf("chat-composer"));
  assert.ok(chats.includes('if (!isStandard(row)) {'));
  assert.ok(!chats.includes("{@html}") && !mail.includes("{@html}"));
  assert.ok(chats.includes("Standard chat — stored by modula, not encrypted"));
});
