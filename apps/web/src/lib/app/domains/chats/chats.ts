// Standard chats by polling — B6, against the deployed fd79f336 handlers
// only (services/greenfield-api/src/app/register-messaging-routes.ts,
// register-messaging-features-routes.ts and domains/messaging/service.ts +
// features4.ts at that commit). Every normaliser below cites the DTO it
// reads; tests/v4-chats.test.ts pins those shapes field for field.
//
// The encryption boundary is the whole design:
//   - `encryption` on ConversationDto is server-authoritative. Only the
//     exact value "plaintext" is a Standard chat the web may open. "e2ee"
//     and anything missing or unknown fail closed to an honest
//     "open on your phone" row.
//   - The list handler's `lastMessage` preview comes from stored plaintext
//     rows (latestMessages in service.ts), so a thread encrypted later can
//     still carry a pre-encryption preview. The normaliser therefore DROPS
//     the preview for every non-plaintext conversation — it never reaches
//     the UI, not even hidden.
//   - Message requests are the same trap with no way out: MessageRequestDto
//     (listRequests) carries no encryption field at all, and a direct
//     request preview is built from latestMessages stored plaintext. The
//     DTO can therefore never prove a direct request is plaintext, so the
//     normaliser drops the server preview entirely and derives generic
//     copy (group invites name only the group the summary already shows).
//   - GET messages does not itself refuse a now-encrypted thread, so this
//     client never calls it without a fresh server row saying "plaintext":
//     opening resolves the conversation from the list first, and every poll
//     re-reads the list and re-checks before fetching messages. There is no
//     GET-one-conversation route at fd79f336, so resolution is a bounded
//     list search, said plainly when it cannot find the chat.
//   - No enable/disable toggle, no key, prekey or envelope code, no browser
//     key storage, and no claim about phone encryption. Starting a chat
//     sends the handle only, never initial text, because an existing
//     conversation's mode is unknown until the server answers.
//
// Realtime is not claimed: the socket needs a bearer on upgrade, which a
// browser cannot send. Visible surfaces poll conservatively (conversation
// 20s, inbox 45s), pause while hidden, and back off on failure, honouring
// a 429 retry-after. Primary identity only; the one idempotency key here
// (clientMessageId) travels in the body.
import type { Page, SessionLike } from "../../api";
import { bool, enc, num, optNum, page, qs, row, rows, str } from "../contract";

/** service.ts MESSAGE_MAX / EDIT_WINDOW_MS at fd79f336. The server stays
 *  authoritative; these only shape the composer and the Edit door. */
export const MESSAGE_MAX = 5_000;
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
export const CONVERSATION_POLL_MS = 20_000;
export const INBOX_POLL_MS = 45_000;
/** Bounded deep-link resolution: pages of 50 per bucket (inbox, archived).
 *  Past this the surface says it could not find the chat, never guesses. */
export const RESOLVE_PAGES = 5;

export type Encryption = "plaintext" | "e2ee" | "unknown";

/** ParticipantDto (service.ts). `id` is null only for external mail senders,
 *  who do not appear in chats; the shape is still read as sent. */
export interface Participant {
  id: string | null;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface GroupSummary {
  title: string;
  description: string | null;
  memberCount: number;
  myRole: string;
}

/** ConversationDto (service.ts listConversations / conversationFor). */
export interface Conversation {
  id: string;
  kind: "direct" | "request" | "group";
  /** Viewer-relative; a decline or block deliberately reads "pending", so
   *  copy may never say more than that the request is still pending. */
  requestState: "active" | "pending";
  participants: Participant[];
  group: GroupSummary | null;
  /** Null for every non-plaintext chat, whatever the server preview said. */
  lastMessage: { id: string; body: string; sentAt: string; kind: string } | null;
  unreadCount: number;
  updatedAt: string;
  muted: boolean;
  archived: boolean;
  markedUnread: boolean;
  pinned: boolean;
  encryption: Encryption;
}

export interface Reaction {
  emoji: string;
  count: number;
  mine: boolean;
}

/** MessageDto (service.ts messageDto). Attachment authed URLs are dropped:
 *  this slice names media honestly instead of rendering a URL that needs a
 *  bearer header an <img> cannot send. */
export interface ChatMessage {
  id: string;
  conversationId: string;
  sender: Participant;
  body: string;
  sentAt: string;
  isOwn: boolean;
  delivery: "sent" | "read";
  kind: "text" | "voice" | "media";
  attachments: Array<{ id: string; kind: string; filename: string; byteSize: number }>;
  replyTo: { id: string; senderName: string; body: string; deleted: boolean } | null;
  reactions: Reaction[];
  editedAt: string | null;
  deleted: boolean;
}

/** MessageRequestDto (service.ts listRequests). No encryption field exists
 *  on it, so `preview` here is never the server string: a direct preview is
 *  stored plaintext the DTO cannot prove is still plaintext. Generic copy
 *  only. Accepting returns the full ConversationDto, and only that row
 *  decides whether the chat may open here. */
export interface MessageRequest {
  id: string;
  conversationId: string;
  kind: "direct" | "group";
  group: GroupSummary | null;
  sender: Participant;
  preview: string;
  createdAt: string;
}

export interface ChatCapabilities {
  chatPins: boolean;
  markUnread: boolean;
}

const participant = (v: unknown): Participant => {
  const r = row(v);
  return {
    id: str(r.id) ?? null,
    handle: typeof r.handle === "string" ? r.handle : "",
    displayName: str(r.displayName) ?? "Member",
    avatarUrl: str(r.avatarUrl) ?? null,
  };
};

const group = (v: unknown): GroupSummary | null => {
  if (!v || typeof v !== "object") return null;
  const r = row(v);
  return {
    title: str(r.title) ?? "Group",
    description: str(r.description) ?? null,
    memberCount: num(r.memberCount),
    myRole: str(r.myRole) ?? "member",
  };
};

export function normalizeConversation(v: unknown): Conversation {
  const r = row(v);
  const encryption: Encryption =
    r.encryption === "plaintext" ? "plaintext" : r.encryption === "e2ee" ? "e2ee" : "unknown";
  const last = r.lastMessage && typeof r.lastMessage === "object" ? row(r.lastMessage) : null;
  return {
    id: str(r.id) ?? "",
    kind: r.kind === "group" ? "group" : r.kind === "request" ? "request" : "direct",
    requestState: r.requestState === "active" ? "active" : "pending",
    participants: rows(r.participants).map(participant),
    group: group(r.group),
    // Fail closed: a stored-plaintext preview must not survive into the UI
    // for a chat the server does not currently call plaintext.
    lastMessage:
      encryption === "plaintext" && last && str(last.id)
        ? {
            id: str(last.id) ?? "",
            body: typeof last.body === "string" ? last.body : "",
            sentAt: str(last.sentAt) ?? "",
            kind: str(last.kind) ?? "text",
          }
        : null,
    unreadCount: num(r.unreadCount),
    updatedAt: str(r.updatedAt) ?? "",
    muted: bool(r.muted),
    archived: bool(r.archived),
    markedUnread: bool(r.markedUnread),
    pinned: bool(r.pinned),
    encryption,
  };
}

const reaction = (v: unknown): Reaction => {
  const r = row(v);
  return { emoji: typeof r.emoji === "string" ? r.emoji : "", count: num(r.count), mine: bool(r.mine) };
};

export function normalizeMessage(v: unknown): ChatMessage {
  const r = row(v);
  const reply = r.replyTo && typeof r.replyTo === "object" ? row(r.replyTo) : null;
  return {
    id: str(r.id) ?? "",
    conversationId: str(r.conversationId) ?? "",
    sender: participant(r.sender),
    body: typeof r.body === "string" ? r.body : "",
    sentAt: str(r.sentAt) ?? str(r.createdAt) ?? "",
    isOwn: bool(r.isOwn),
    delivery: r.delivery === "read" ? "read" : "sent",
    kind: r.kind === "voice" ? "voice" : r.kind === "media" ? "media" : "text",
    attachments: rows(r.attachments).map((a) => ({
      id: str(a.id) ?? "",
      kind: str(a.kind) ?? "document",
      filename: str(a.filename) ?? "Attachment",
      byteSize: num(a.byteSize),
    })),
    replyTo: reply && str(reply.id)
      ? {
          id: str(reply.id) ?? "",
          senderName: str(reply.senderName) ?? "Member",
          body: typeof reply.body === "string" ? reply.body : "",
          deleted: bool(reply.deleted),
        }
      : null,
    reactions: rows(r.reactions).map(reaction).filter((x) => x.emoji && x.count > 0),
    editedAt: str(r.editedAt) ?? null,
    deleted: bool(r.deleted),
  };
}

export function normalizeRequest(v: unknown): MessageRequest {
  const r = row(v);
  const kind = r.kind === "group" ? "group" : "direct";
  const summary = kind === "group" ? group(r.group) : null;
  return {
    id: str(r.id) ?? "",
    conversationId: str(r.conversationId) ?? str(r.id) ?? "",
    kind,
    group: summary,
    sender: participant(r.sender),
    // Fail closed: r.preview is deliberately never read. At fd79f336 a
    // direct request preview comes from latestMessages stored plaintext
    // and the DTO has no encryption field, so a chat switched to e2ee
    // (or an unknown mode) could otherwise show pre-encryption words.
    // Group copy is rebuilt from the summary title already on the row,
    // matching the server's own invite wording without trusting it.
    preview: kind === "group"
      ? `Invited you to ${summary?.title ?? "a group"}`
      : "Wants to send you a message.",
    createdAt: str(r.createdAt) ?? "",
  };
}

/** GET /v1/messaging/capabilities: chatPins is {enabled, max} or {enabled:
 *  false} (messagingFeaturesCapabilities), markUnread a plain boolean.
 *  Nothing about encryption modes is read — there is no toggle to feed. */
export function normalizeCapabilities(v: unknown): ChatCapabilities {
  const r = row(v);
  return { chatPins: bool(row(r.chatPins).enabled), markUnread: bool(r.markUnread) };
}

// --- Pure surface rules -------------------------------------------------------

export const isStandard = (c: Conversation) => c.encryption === "plaintext";

export function conversationTitle(c: Conversation): string {
  if (c.kind === "group") return c.group?.title ?? "Group";
  return c.participants[0]?.displayName ?? "Conversation";
}

/** The one preview line. Non-plaintext never shows content; a deleted last
 *  message arrives with an empty preview (latestMessages) and says so. */
export function conversationPreview(c: Conversation): string {
  if (c.encryption === "e2ee") return "Encrypted — open on your phone";
  if (c.encryption === "unknown") return "Open on your phone";
  if (!c.lastMessage) return c.requestState === "pending" ? "Request pending" : "No messages yet";
  return c.lastMessage.body || "Message removed";
}

/** Pinned first (the list handler orders by last message only, so pinning is
 *  a client ordering of server facts), then newest. Stable for equal times. */
export function orderConversations(list: Conversation[]): Conversation[] {
  return [...list].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      b.id.localeCompare(a.id),
  );
}

/** The only facts a per-member setting endpoint confirms. Mute, pin,
 *  unread and archive answer a boolean, never a fresh conversation row. */
export type ConversationSettingPatch = Partial<
  Pick<Conversation, "muted" | "pinned" | "markedUnread" | "archived">
>;

/** Land a setting completion on the rows that are current NOW, never on
 *  the row captured when the button was rendered. A poll may have replaced
 *  that row while the request was in flight — including with an e2ee row
 *  whose preview was dropped, or becomeEncrypted clearing the open chat —
 *  so spreading the captured Conversation would resurrect the stale
 *  plaintext copy, lastMessage and all. Only the confirmed boolean is
 *  patched in; encryption and lastMessage stay whatever the current row
 *  says (and a non-plaintext row never carries a preview). A row that is
 *  gone stays gone: the completion is dropped, not re-inserted.
 *  `listBucket` is the archived value of the list bucket on screen, or
 *  null when no bucket is on screen (open chat, requests); a confirmed
 *  archive change that leaves that bucket removes the row from it. */
export function completeSettingAction(
  list: Conversation[],
  conversation: Conversation | null,
  id: string,
  patch: ConversationSettingPatch,
  listBucket: boolean | null,
): { list: Conversation[]; conversation: Conversation | null } {
  const apply = (current: Conversation): Conversation => ({
    ...current,
    ...patch,
    encryption: current.encryption,
    lastMessage: isStandard(current) ? current.lastMessage : null,
  });
  let next = list.map((x) => (x.id === id ? apply(x) : x));
  if (patch.archived !== undefined && listBucket !== null) {
    next = next.filter((x) => x.id !== id || x.archived === listBucket);
  }
  return {
    list: orderConversations(next),
    conversation: conversation?.id === id ? apply(conversation) : conversation,
  };
}

/** Post-await gate for plaintext completions: the open chat must still be
 *  the same conversation and still Standard. A message action landing
 *  after becomeEncrypted must merge nothing back into memory. */
export const stillStandardConversation = (
  current: Conversation | null,
  id: string,
): current is Conversation =>
  current !== null && current.id === id && isStandard(current);

/** One open-chat poll, with the current conversation re-checked after
 *  every await. Re-reading the server row first is not enough on its own:
 *  that list request may have been processed while the chat was still
 *  plaintext and only its response delayed, while a send, edit or
 *  load-older meanwhile answered CONVERSATION_ENCRYPTED and
 *  becomeEncrypted cleared every plaintext row. Landing the stale
 *  Standard row then would flip the phone state straight back to the
 *  Standard UI, preview and composer included, and GET messages does not
 *  itself refuse a now-encrypted thread — so a poll whose chat is no
 *  longer the same still-Standard conversation drops its row entirely,
 *  before assigning anything or fetching messages. A still-Standard
 *  current chat whose fresh row is non-Standard still goes through
 *  becomeEncrypted, and the messages page is gated again on the way in. */
export async function pollStandardConversation(
  captured: Conversation,
  io: {
    current: () => Conversation | null;
    refreshRow: (c: Conversation) => Promise<Conversation | null>;
    messages: (row: Conversation) => Promise<Page<ChatMessage>>;
    becomeEncrypted: (row: Conversation) => void;
    applyRow: (row: Conversation) => void;
    applyMessages: (row: Conversation, page: Page<ChatMessage>) => Promise<void>;
  },
): Promise<void> {
  const row = await io.refreshRow(captured);
  if (!row) return;
  if (!stillStandardConversation(io.current(), captured.id)) return;
  if (!isStandard(row)) {
    io.becomeEncrypted(row);
    return;
  }
  io.applyRow(row);
  const p = await io.messages(row);
  if (!stillStandardConversation(io.current(), row.id)) return;
  await io.applyMessages(row, p);
}

/** Merge a polled latest page into what is on screen: incoming wins per id
 *  (edits, unsends and reactions land), older loaded pages stay, order is
 *  sentAt then id — the handler's own (created_at, message_id) order. */
export function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(existing.map((m) => [m.id, m]));
  for (const m of incoming) if (m.id) byId.set(m.id, m);
  return [...byId.values()].sort(
    (a, b) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id),
  );
}

export const canEdit = (m: ChatMessage, now = Date.now()) =>
  m.isOwn && !m.deleted && m.kind === "text" &&
  Number.isFinite(Date.parse(m.sentAt)) && now - Date.parse(m.sentAt) <= EDIT_WINDOW_MS;

/** Poll spacing after `failures` consecutive failures. A 429 retry-after
 *  wins outright; other failures double up to five minutes. Duck-typed so
 *  tests need no client import (ApiError carries status/retryAfterSeconds). */
export function pollDelayMs(base: number, failures: number, error?: unknown): number {
  const e = row(error);
  const retryAfter = optNum(e.retryAfterSeconds);
  if ((e.status === 429 || e.code === "RATE_LIMITED" || e.code === "TOO_MANY_REQUESTS") && retryAfter) {
    return Math.min(Math.max(retryAfter * 1000, base), 15 * 60 * 1000);
  }
  return Math.min(base * 2 ** Math.max(0, failures), 5 * 60 * 1000);
}

export const isEncryptedError = (e: unknown) => row(e).code === "CONVERSATION_ENCRYPTED";

/** clientMessageId must be 8–64 of [A-Za-z0-9._:-] (parseClientMessageId).
 *  One id per composed message, kept across a retry of that same send, so a
 *  lost response answers duplicate:true instead of posting twice. */
export function newClientMessageId(random: () => string = () => crypto.randomUUID()): string {
  return random().slice(0, 64);
}

/** A clientMessageId bound to the exact send it was minted for. Retrying
 *  the unchanged text, reply target and conversation after a lost response
 *  reuses the id (the handler answers the original); editing the words or
 *  the reply target mints a new id, so a retry can never replay the old
 *  message and clear the changed draft as if it had been sent. */
export interface PendingSend {
  conversationId: string;
  text: string;
  replyToMessageId: string | null;
  clientMessageId: string;
}
export function pendingSendFor(
  held: PendingSend | null,
  conversationId: string,
  text: string,
  replyToMessageId: string | null,
  mint: () => string = newClientMessageId,
): PendingSend {
  return held &&
    held.conversationId === conversationId &&
    held.text === text &&
    held.replyToMessageId === replyToMessageId
    ? held
    : { conversationId, text, replyToMessageId, clientMessageId: mint() };
}

// --- API ----------------------------------------------------------------------

export function createChatsApi(session: SessionLike) {
  const send = (method: string, path: string, body?: unknown) =>
    session.authedFetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  /** Every plaintext read or write passes here first. The server refuses
   *  plaintext into an encrypted thread too (CONVERSATION_ENCRYPTED); this
   *  is the client never asking in the first place. */
  const standard = (c: Conversation): Conversation => {
    if (!isStandard(c)) throw new Error("This conversation is encrypted. Open it on your phone.");
    return c;
  };

  const api = {
    async capabilities(): Promise<ChatCapabilities> {
      return normalizeCapabilities(await session.authedJson("/v1/messaging/capabilities"));
    },

    /** GET /v1/conversations — active memberships, newest first, cursor
     *  page {items, nextCursor, hasMore}. `archived` omitted means the
     *  inbox bucket (the handler filters archived=false), never both. */
    async list(archived: boolean, cursor?: string | null): Promise<Page<Conversation>> {
      const p = page(
        await session.authedJson(
          `/v1/conversations${qs({ archived: archived ? "true" : undefined, cursor, limit: 50 })}`,
        ),
        normalizeConversation,
      );
      return { ...p, items: p.items.filter((c) => c.id) };
    },

    /** Find one conversation's fresh server row, inbox bucket first, then
     *  archived, bounded to RESOLVE_PAGES each. Null means "not found in
     *  what was searched" — the caller says that, it does not open blind. */
    async resolve(id: string): Promise<Conversation | null> {
      for (const archived of [false, true]) {
        let cursor: string | null = null;
        for (let i = 0; i < RESOLVE_PAGES; i += 1) {
          const p = await api.list(archived, cursor);
          const found = p.items.find((c) => c.id === id);
          if (found) return found;
          if (!p.nextCursor) break;
          cursor = p.nextCursor;
        }
      }
      return null;
    },

    /** One list page of the chat's own bucket, for the poll re-check. A chat
     *  being talked in sits at the top of its bucket; if it is not on this
     *  page the poll pauses rather than fetching messages unchecked. */
    async refreshRow(c: Conversation): Promise<Conversation | null> {
      const p = await api.list(c.archived);
      return p.items.find((x) => x.id === c.id) ?? null;
    },

    /** POST /v1/conversations {handle} — only those keys are accepted, and
     *  text is deliberately never sent: the conversation may already exist
     *  encrypted, and its mode is only known from this answer. */
    async start(handle: string): Promise<Conversation> {
      const r = row(await send("POST", "/v1/conversations", { handle: handle.trim().replace(/^@/, "") }));
      return normalizeConversation(r.conversation);
    },

    /** GET messages: the newest page, oldest first inside it; nextCursor
     *  walks older (listMessages). Standard chats only, checked here. */
    async messages(c: Conversation, cursor?: string | null): Promise<Page<ChatMessage>> {
      standard(c);
      const p = page(
        await session.authedJson(`/v1/conversations/${enc(c.id)}/messages${qs({ cursor, limit: 40 })}`),
        normalizeMessage,
      );
      return { ...p, items: p.items.filter((m) => m.id) };
    },

    async sendMessage(
      c: Conversation,
      text: string,
      clientMessageId: string,
      replyToMessageId?: string,
    ): Promise<ChatMessage> {
      standard(c);
      const r = row(
        await send("POST", `/v1/conversations/${enc(c.id)}/messages`, {
          text,
          clientMessageId,
          ...(replyToMessageId ? { replyToMessageId } : {}),
        }),
      );
      return normalizeMessage(r.message);
    },

    async edit(c: Conversation, messageId: string, text: string): Promise<ChatMessage> {
      standard(c);
      const r = row(await send("PATCH", `/v1/conversations/${enc(c.id)}/messages/${enc(messageId)}`, { text }));
      return normalizeMessage(r.message);
    },

    /** Unsend wipes the text server-side for everyone. Standard only here:
     *  the web never had the encrypted message to unsend. */
    async unsend(c: Conversation, messageId: string): Promise<void> {
      standard(c);
      await send("DELETE", `/v1/conversations/${enc(c.id)}/messages/${enc(messageId)}`);
    },

    /** PUT/DELETE reactions; removal carries the emoji in the query, exactly
     *  as the handler reads it. Both answer {reactions}. */
    async react(c: Conversation, messageId: string, emoji: string, on: boolean): Promise<Reaction[]> {
      standard(c);
      const base = `/v1/conversations/${enc(c.id)}/messages/${enc(messageId)}/reactions`;
      const r = row(on ? await send("PUT", base, { emoji }) : await send("DELETE", `${base}${qs({ emoji })}`));
      return rows(r.reactions).map(reaction).filter((x) => x.emoji && x.count > 0);
    },

    /** Marking read is a plaintext-surface act: never clear the unread state
     *  of a chat this client could not read. */
    async markRead(c: Conversation): Promise<void> {
      standard(c);
      await send("POST", `/v1/conversations/${enc(c.id)}/read`, {});
    },

    // Per-member settings carry no content, so they stay available for every
    // chat, encrypted ones included.
    async setMuted(c: Conversation, muted: boolean): Promise<boolean> {
      return bool(row(await send("POST", `/v1/conversations/${enc(c.id)}/mute`, { muted })).muted);
    },
    async setArchived(c: Conversation, archived: boolean): Promise<boolean> {
      return bool(row(await send("POST", `/v1/conversations/${enc(c.id)}/archive`, { archived })).archived);
    },
    /** Capability-gated (chatPins): the caller only offers it when the
     *  capabilities row said enabled; a disabled answer still surfaces. */
    async setPinned(c: Conversation, pinned: boolean): Promise<boolean> {
      return bool(row(await send("POST", `/v1/conversations/${enc(c.id)}/pin`, { pinned })).pinned);
    },
    /** Capability-gated (markUnread). The caller's own marker only;
     *  last_read_at is untouched, so no receipt is revoked. */
    async setMarkedUnread(c: Conversation, unread: boolean): Promise<boolean> {
      return bool(row(await send("POST", `/v1/conversations/${enc(c.id)}/unread`, { unread })).markedUnread);
    },

    /** GET /v1/message-requests {items} — pending memberships, first 50, no
     *  cursor exists on this handler. */
    async requests(): Promise<MessageRequest[]> {
      const r = row(await session.authedJson("/v1/message-requests"));
      return rows(r.items).map(normalizeRequest).filter((x) => x.id);
    },
    async acceptRequest(id: string): Promise<Conversation> {
      const r = row(await send("POST", `/v1/message-requests/${enc(id)}/accept`, {}));
      return normalizeConversation(r.conversation);
    },
    async declineRequest(id: string): Promise<void> {
      await send("POST", `/v1/message-requests/${enc(id)}/decline`, {});
    },
  };
  return api;
}

export type ChatsApi = ReturnType<typeof createChatsApi>;
