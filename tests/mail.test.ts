import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createV3Api,
  inMailFoldersEnabled,
  inMailThreadParty,
  isCapabilityDisabled,
  normalizeInMailDraft,
  normalizeInMailFolders,
  normalizeInMailMessage,
  normalizeInMailThread,
} from "../apps/web/src/lib/app/v3";
import type { SessionLike } from "../apps/web/src/lib/app/api";

// Fixtures are the Greenfield source DTOs, field for field:
// messaging/service.ts InMailThreadDto + MessageDto (listInMail /
// getInMail), inmail-folders.ts InMailFolderDto / InMailSystemFolderDto,
// drafts InMailDraftDto, and the live GET /v1/in-mail page shape probed
// 2026-12-22 ({items, hasMore, nextCursor}).

function fake(responses: Record<string, unknown>) {
  const calls: Array<{ path: string; method?: string; body?: string }> = [];
  const answer = (key: string) => {
    if (!(key in responses)) throw new Error(`unexpected ${key}`);
    const v = responses[key];
    if (v instanceof Error) throw v;
    return v;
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
const apiError = (status: number, code: string, message: string) =>
  Object.assign(new Error(message), { status, code });

const threadDto = {
  id: "t1", subject: "Welcome", preview: "Hello there",
  participants: [{ id: "a2", handle: "ada", displayName: "Ada", avatarUrl: null }],
  externalSender: null, unread: true, markedUnread: false,
  hasFullBody: true, hasAttachments: true, folder: "inbox",
  category: "primary", important: false, trashedAt: null,
  updatedAt: "2026-12-22T09:00:00.000Z",
};

test("in-mail list uses the plain ungated route and normalises the thread DTO", async () => {
  const f = fake({
    "/v1/in-mail?limit=30": { items: [threadDto], nextCursor: "n2", hasMore: true },
  });
  const api = createV3Api(f.session);
  const p = await api.inMailList();
  assert.equal(p.items.length, 1);
  assert.equal(p.nextCursor, "n2");
  assert.equal(p.hasMore, true);
  const t = p.items[0];
  assert.equal(t.subject, "Welcome");
  assert.equal(t.unread, true);
  assert.equal(t.hasAttachments, true);
  assert.equal(t.folder, "inbox");
  assert.equal(inMailThreadParty(t), "Ada");
  // Plain list only: no folder-family param rides along (those are gated).
  assert.equal(f.calls[0].path.includes("folder="), false);
});

test("external sender wins the party line; search rides ?q= only", async () => {
  const ext = {
    ...threadDto, id: "t2", participants: [],
    externalSender: { address: "news@example.com", displayName: "News" },
  };
  const f = fake({ "/v1/in-mail?limit=30&q=news": { items: [ext], nextCursor: null, hasMore: false } });
  const t = (await createV3Api(f.session).inMailList(null, " news ")).items[0];
  assert.equal(inMailThreadParty(t), "News <news@example.com>");
  assert.equal(normalizeInMailThread({}).subject, "(No subject)");
});

test("thread read asks for the full body and prefers it over the excerpt", async () => {
  const f = fake({
    "/v1/in-mail/t1?fullBody=true": {
      thread: threadDto,
      messages: [{
        id: "m1", conversationId: "t1",
        sender: { id: "a2", handle: "ada", displayName: "Ada", avatarUrl: null },
        body: "Hello…", fullBody: "Hello there, in full.", subject: null,
        sentAt: "2026-12-22T09:00:00.000Z", createdAt: "2026-12-22T09:00:00.000Z",
        isOwn: false, delivery: "sent", externalSender: null, hasFullBody: true,
        attachments: [{ id: "at1", kind: "pdf", mimeType: "application/pdf", filename: "a.pdf", byteSize: 10, checksum: null, durationMs: null }],
      }],
    },
  });
  const d = await createV3Api(f.session).inMailThread("t1");
  assert.equal(d.thread.id, "t1");
  assert.equal(d.messages[0].body, "Hello there, in full.");
  assert.equal(d.messages[0].senderName, "Ada");
  assert.equal(d.messages[0].attachments[0].filename, "a.pdf");
  // Without a full body the bounded excerpt is the honest text shown.
  assert.equal(normalizeInMailMessage({ id: "m", body: "short" }).body, "short");
});

test("folders normalise system + custom counts from the real {folders, system} shape", () => {
  const folders = normalizeInMailFolders({
    system: [{ id: "inbox", total: 30, unread: 4 }, { id: "sent", total: 2, unread: 0 }],
    folders: [{ id: "f1", name: "Receipts", parentId: null, colour: null, counts: { total: 7, unread: 1 }, createdAt: "x", updatedAt: "y" }],
  });
  assert.deepEqual(folders.system[0], { id: "inbox", total: 30, unread: 4 });
  assert.deepEqual(folders.custom[0], { id: "f1", name: "Receipts", total: 7, unread: 1 });
});

test("folder capability is read from /v1/messaging/capabilities, never assumed", async () => {
  assert.equal(inMailFoldersEnabled({ inMailFolders: { enabled: true, maxFolders: 50 } }), true);
  assert.equal(inMailFoldersEnabled({ inMailFolders: { enabled: false } }), false);
  assert.equal(inMailFoldersEnabled({}), false);
  const on = fake({ "/v1/messaging/capabilities": { version: 3, inMailFolders: { enabled: true } } });
  assert.equal(await createV3Api(on.session).inMailFoldersEnabled(), true);
  const off = fake({ "/v1/messaging/capabilities": { version: 3, inMailFolders: { enabled: false } } });
  assert.equal(await createV3Api(off.session).inMailFoldersEnabled(), false);
});

test("a gated folder call rejects as CAPABILITY_DISABLED so the surface can say so", async () => {
  const denied = apiError(403, "CAPABILITY_DISABLED", "In-Mail folders are not available");
  const f = fake({ "/v1/in-mail?limit=30&folder=inbox": denied });
  await assert.rejects(
    () => createV3Api(f.session).inMailFolderList("inbox"),
    (e: unknown) => isCapabilityDisabled(e),
  );
  assert.equal(isCapabilityDisabled(new Error("boom")), false);
});

test("mail drafts list is read-only and normalises the draft DTO", async () => {
  const f = fake({
    "/v1/me/inmail/drafts?limit=30": {
      items: [{
        id: "d1", idempotencyKey: "k", recipients: [{ address: "a@example.com" }],
        subject: "Later", body: "Draft body", attachments: [], threadId: null,
        replyToMessageId: null, state: "editing", sentMessageId: null,
        version: 2, createdAt: "2026-12-22T08:00:00.000Z", updatedAt: "2026-12-22T08:30:00.000Z",
      }],
      nextCursor: null, hasMore: false,
    },
  });
  const p = await createV3Api(f.session).inMailDrafts();
  assert.equal(p.items[0].subject, "Later");
  assert.deepEqual(p.items[0].recipients, ["a@example.com"]);
  assert.equal(normalizeInMailDraft({ id: "d", subject: null }).subject, null);
});

test("the mail surface stays read-only: no write route or send wording in its sources", () => {
  const mail = readFileSync(new URL("../apps/web/src/lib/app/Mail.svelte", import.meta.url), "utf8");
  const v3 = readFileSync(new URL("../apps/web/src/lib/app/v3.ts", import.meta.url), "utf8");
  for (const banned of ["/replies", "/move", "/read", "/unread", "/important", "method: \"POST\"", "Compose", "Reply to"]) {
    assert.equal(mail.includes(banned), false, `Mail.svelte must not contain ${banned}`);
  }
  const inMailSection = v3.slice(v3.indexOf("// In-Mail, read-only: every method here is a GET."), v3.indexOf("watchHandle"));
  for (const banned of ["send(", "authedFetch", "method:", "\"POST\"", "\"DELETE\"", "\"PATCH\""]) {
    assert.equal(inMailSection.includes(banned), false, `in-mail namespace must not contain ${banned}`);
  }
  assert.ok(mail.includes("Read-only on the web"));
});
