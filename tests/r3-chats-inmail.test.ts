import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clock, dayLabel, joins, listTime, unreadLabel } from "../apps/web/src/lib/app/domains/chats/thread";
import type { ChatMessage } from "../apps/web/src/lib/app/domains/chats/chats";

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "m1", conversationId: "c1", sender: { id: "a", handle: "a", displayName: "A", avatarUrl: null },
  body: "hi", sentAt: "2026-12-16T10:00:00Z", isOwn: false, delivery: "sent", kind: "text",
  attachments: [], replyTo: null, reactions: [], editedAt: null, deleted: false, ...over,
});
test("R3 runs join one sender on one day, five minutes apart at most", () => {
  assert.equal(joins(msg(), msg({ id: "m2" })), true);
  assert.equal(joins(msg(), msg({ isOwn: true })), false);
  assert.equal(joins(msg(), msg({ sentAt: "2026-12-17T10:00:00Z" })), false);
  assert.equal(joins(msg({ sentAt: "nope" }), msg({ sentAt: "nope" })), false);
  assert.equal(joins(undefined, msg()), false);
  // A longer pause breaks the run, so the earlier bubble keeps its own
  // time instead of hiding behind a whole day of joined bubbles.
  assert.equal(joins(msg(), msg({ sentAt: "2026-12-16T10:05:00Z" })), true);
  assert.equal(joins(msg(), msg({ sentAt: "2026-12-16T10:05:01Z" })), false);
  assert.equal(joins(msg(), msg({ sentAt: "2026-12-16T18:00:00Z" })), false);
  assert.equal(joins(msg(), msg({ sentAt: "2026-12-16T09:59:00Z" })), false);
  // The list row wraps its mark and time rather than splitting a name.
  const chats = readFileSync("apps/web/src/lib/app/domains/chats/Chats.svelte", "utf8");
  assert.match(chats, /\.row-top \{[^}]*flex-wrap: wrap/);
});
test("R3 times are concise and unread caps at 99+", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  assert.equal(listTime("2026-12-16T10:05:00Z", now, "UTC"), "10:05");
  assert.match(listTime("2026-12-01T10:05:00Z", now, "UTC"), /1 Dec/);
  assert.equal(dayLabel("2026-12-16T01:00:00Z", now, "UTC"), "Today");
  assert.equal(dayLabel("2026-12-15T10:00:00Z", now, "UTC"), "Yesterday");
  assert.match(listTime("2025-12-01T10:05:00Z", now, "UTC"), /1 Dec 2025/);
  assert.equal(listTime("nope", now), "");
  assert.equal(clock("nope"), "");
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

test("R3 unread is read aloud, targets are 44px, mail reply stays in flow", () => {
  const chats = readFileSync("apps/web/src/lib/app/domains/chats/Chats.svelte", "utf8");
  const mail = readFileSync("apps/web/src/lib/app/domains/inmail/InMail.svelte", "utf8");
  // A generic span has no accessible name: unread must be real text.
  assert.ok(!/class="badge[^"]*" aria-label/.test(chats));
  assert.ok(chats.includes('<span class="visually-hidden">{c.unreadCount} unread</span>'));
  assert.ok(chats.includes('<span class="visually-hidden">{c.unreadCount ? "1 unread" : "Marked unread"}</span>'));
  assert.ok(mail.includes('<span class="dot"><span class="visually-hidden">Unread</span></span>'));
  for (const rule of [/\.emoji-row button \{[^}]*min-inline-size: 44px/,
    /\.reactions button \{[^}]*min-inline-size: 44px; min-block-size: 44px/,
    /\.replying button \{[^}]*min-inline-size: 44px/]) assert.match(chats, rule);
  assert.match(chats, /\.emoji-row \{[^}]*flex-wrap: wrap/);
  // The five-row editor is never stuck over the letter being read.
  assert.ok(!/\.reply \{[^}]*position: (sticky|fixed)/.test(mail));
  assert.ok(mail.includes("await api.reply(t.id, replyBody, key)"));
});

test("R3 midnight breaks a run even within five minutes", () => {
  // Local wall-clock times, so the day boundary is real in any timezone.
  const local = (day: number, h: number, m: number) =>
    new Date(2026, 11, day, h, m).toISOString();
  assert.equal(joins(msg({ sentAt: local(16, 23, 58) }),
    msg({ sentAt: local(17, 0, 2) })), false);
  assert.equal(joins(msg({ sentAt: local(16, 23, 55) }),
    msg({ sentAt: local(16, 23, 59) })), true);
});
test("R3 chain semantics: neighbours within five minutes can span longer", () => {
  const local = (m: number) => new Date(2026, 11, 16, 10, m).toISOString();
  const chain = [0, 4, 8, 12].map((m, i) => msg({ id: `c${i}`, sentAt: local(m) }));
  // Each neighbour pair joins, so this is one 12-minute run whose meta
  // sits on the last bubble; first-to-last alone would not join.
  for (let i = 1; i < chain.length; i++) assert.equal(joins(chain[i - 1], chain[i]), true);
  assert.equal(joins(chain[0], chain[3]), false);
});
test("R3 chats grid shrinks to the viewport and unread time is text-1", () => {
  const chats = readFileSync("apps/web/src/lib/app/domains/chats/Chats.svelte", "utf8");
  assert.match(chats, /\.chats \{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  // accent-strong time was 4.37:1 light / 3.82:1 dark on canvas;
  // existing text-1 measures 17.09:1 / 16.12:1, no new colour.
  assert.match(chats, /\.row\.unread \.when \{[^}]*color: var\(--text-1\)/);
});
