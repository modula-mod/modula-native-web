// In-Mail (B7), internal modula mail only, copied from the deployed
// fd79f336 handlers — never server main:
//   services/greenfield-api/src/app/register-messaging-routes.ts (in-mail
//     list/compose/thread/reply/move/important/read/unread/folders)
//   services/greenfield-api/src/domains/messaging/service.ts
//     (InMailThreadDto, MessageDto, ParticipantDto, ExternalSenderDto,
//      MessageAttachmentDto; SUBJECT_MAX 180, INMAIL_BODY_MAX 20_000;
//      getInMail caps at 200 oldest-first and marks read on open)
//   services/greenfield-api/src/domains/messaging/inmail-folders.ts
//     (system folders, categories, {folders, system}, move/important)
//   services/greenfield-api/src/app/register-inmail-story-drafts-routes.ts
//     + packages/api-contracts/src/inmail-story-drafts.ts (InMailDraftDto)
//
// No Gmail or any external-provider connection exists, and this slice does
// not offer external send-as either: compose/reply/draft-send are internal
// handles only. A thread that already carries an external sender is shown
// read-only. Bodies are plain text; nothing here is ever an HTML sink.
// Idempotency keys travel in bodies (CORS allows no such header).
import type { Page, SessionLike } from "../../api";
import { bool, enc, num, page, qs, row, rows, str, strings } from "../contract";

export const SUBJECT_MAX = 180;
export const BODY_MAX = 20_000;
export const THREAD_MESSAGE_CAP = 200;
export const SYSTEM_FOLDERS = ["inbox", "sent", "drafts", "spam", "trash", "archive"] as const;
export const CATEGORIES = ["primary", "social", "promotions", "updates", "forums"] as const;

export interface ExternalSender { address: string; displayName: string | null }
export interface Participant { id: string | null; handle: string; displayName: string }
export interface Thread {
  id: string; subject: string; participants: Participant[]; preview: string;
  unread: boolean; markedUnread: boolean; externalSender: ExternalSender | null;
  sendStatus: string | null; sendError: string | null; hasFullBody: boolean;
  hasAttachments: boolean; folder: string; category: string | null;
  broadcast: boolean; important: boolean; trashedAt: string | null; updatedAt: string;
}
export interface Attachment { id: string; kind: string; mimeType: string; filename: string; byteSize: number }
export interface MailMessage {
  id: string; sender: Participant; body: string; fullBody: string | null;
  subject: string | null; sentAt: string; isOwn: boolean; deleted: boolean;
  externalSender: ExternalSender | null; hasFullBody: boolean;
  sendStatus: string | null; sendError: string | null; attachments: Attachment[];
}
export interface Folder { id: string; name: string; parentId: string | null; total: number; unread: number }
export interface Folders { folders: Folder[]; system: { id: string; total: number; unread: number }[] }
export interface Draft {
  id: string; recipients: string[]; subject: string | null; body: string;
  attachmentCount: number; threadId: string | null; state: string;
  version: number; updatedAt: string;
}

const external = (v: unknown): ExternalSender | null => {
  const r = row(v); const address = str(r.address);
  return address ? { address, displayName: str(r.displayName) ?? null } : null;
};
const participant = (v: unknown): Participant => {
  const r = row(v);
  return { id: str(r.id) ?? null, handle: typeof r.handle === "string" ? r.handle : "", displayName: str(r.displayName) ?? "" };
};

/** service.ts InMailThreadDto. `broadcast` is absent (not false) ordinarily. */
export function normalizeThread(v: unknown): Thread {
  const r = row(v);
  return {
    id: str(r.id) ?? "", subject: str(r.subject) ?? "(No subject)",
    participants: rows(r.participants).map(participant),
    preview: typeof r.preview === "string" ? r.preview : "",
    unread: bool(r.unread), markedUnread: bool(r.markedUnread),
    externalSender: external(r.externalSender),
    sendStatus: str(r.sendStatus) ?? null, sendError: str(r.sendError) ?? null,
    hasFullBody: bool(r.hasFullBody), hasAttachments: bool(r.hasAttachments),
    folder: str(r.folder) ?? "inbox", category: str(r.category) ?? null,
    broadcast: bool(r.broadcast), important: bool(r.important),
    trashedAt: str(r.trashedAt) ?? null, updatedAt: str(r.updatedAt) ?? "",
  };
}
/** service.ts MessageDto; attachment urls are deliberately not kept — the
 *  session seam has no binary download, so the UI shows metadata only. */
export function normalizeMessage(v: unknown): MailMessage {
  const r = row(v);
  return {
    id: str(r.id) ?? "", sender: participant(r.sender),
    body: typeof r.body === "string" ? r.body : "",
    fullBody: typeof r.fullBody === "string" ? r.fullBody : null,
    subject: str(r.subject) ?? null, sentAt: str(r.sentAt) ?? str(r.createdAt) ?? "",
    isOwn: bool(r.isOwn), deleted: bool(r.deleted), externalSender: external(r.externalSender),
    hasFullBody: bool(r.hasFullBody), sendStatus: str(r.sendStatus) ?? null,
    sendError: str(r.sendError) ?? null,
    attachments: rows(r.attachments).map((a) => ({
      id: str(a.id) ?? "", kind: str(a.kind) ?? "document", mimeType: str(a.mimeType) ?? "",
      filename: str(a.filename) ?? "Attachment", byteSize: num(a.byteSize),
    })),
  };
}
/** inmail-folders.ts listFolders: {folders: InMailFolderDto[], system:[{id,total,unread}]} */
export function normalizeFolders(v: unknown): Folders {
  const r = row(v);
  return {
    folders: rows(r.folders).map((f) => { const c = row(f.counts); return {
      id: str(f.id) ?? "", name: str(f.name) ?? "Folder", parentId: str(f.parentId) ?? null,
      total: num(c.total), unread: num(c.unread) }; }).filter((f) => f.id),
    system: rows(r.system).map((s) => ({ id: str(s.id) ?? "", total: num(s.total), unread: num(s.unread) })).filter((s) => s.id),
  };
}
/** api-contracts inmail-story-drafts.ts InMailDraftDto */
export function normalizeDraft(v: unknown): Draft {
  const r = row(v);
  return {
    id: str(r.id) ?? "", recipients: strings(r.recipients), subject: str(r.subject) ?? null,
    body: typeof r.body === "string" ? r.body : "",
    attachmentCount: Array.isArray(r.attachments) ? r.attachments.length : 0,
    threadId: str(r.threadId) ?? null, state: str(r.state) ?? "editing",
    version: num(r.version), updatedAt: str(r.updatedAt) ?? "",
  };
}

/** Internal handle only: optional leading @, no address, spaces or slashes.
 *  The server decides internal vs send-as from recipient shape, so an
 *  address must never reach it from this slice. */
export function internalHandle(raw: string): string | null {
  const h = raw.trim().replace(/^@/, "");
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(h) ? h : null;
}
export const draftEditableOnWeb = (d: Draft): boolean =>
  d.state === "editing" && !d.threadId && d.attachmentCount === 0 &&
  d.recipients.length <= 1 && d.recipients.every((r) => internalHandle(r) !== null);
export const canReply = (t: Thread): boolean => !t.broadcast && !t.externalSender;
export const isCapabilityDisabled = (e: unknown): boolean =>
  row(e).code === "CAPABILITY_DISABLED" || row(e).code === "CAPABILITY_UNAVAILABLE";

/** An idempotency key held against the exact content it was minted for.
 *  Retrying unchanged content after an ambiguous failure (the server may
 *  already have the draft) reuses the key, so the server answers the
 *  original instead of creating a second draft; any edit mints afresh, so
 *  changed words are never replayed under the old key. */
export interface HeldKey { sig: string; key: string }
export const letterSignature = (to: string, subject: string, body: string): string =>
  JSON.stringify([to, subject, body]);
export function retainedKey(
  sig: string,
  held: HeldKey | null,
  mint: () => string = () => crypto.randomUUID(),
): HeldKey {
  return held?.sig === sig ? held : { sig, key: mint() };
}

export interface ListFilter { cursor?: string | null; folder?: string; category?: string; important?: boolean; unread?: boolean; q?: string }

export function createInMailApi(session: SessionLike) {
  const send = (path: string, method: string, body?: unknown) =>
    session.authedFetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return {
    async list(f: ListFilter = {}): Promise<Page<Thread>> {
      const q = f.q?.trim();
      return page(await session.authedJson(`/v1/in-mail${qs({
        cursor: f.cursor ?? undefined, limit: 30, folder: f.folder,
        // category is only accepted with folder=inbox (resolveListFilter)
        category: f.folder === "inbox" ? f.category : undefined,
        important: f.important ? "true" : undefined, unread: f.unread ? "true" : undefined,
        q: q && q.length >= 2 ? q : undefined,
      })}`), normalizeThread);
    },
    async folders(): Promise<Folders> { return normalizeFolders(await session.authedJson("/v1/in-mail/folders")); },
    async createFolder(name: string) { return send("/v1/in-mail/folders", "POST", { name: name.trim() }); },
    async deleteFolder(id: string) { return send(`/v1/in-mail/folders/${enc(id)}`, "DELETE"); },
    async thread(id: string, fullBody = false): Promise<{ thread: Thread; messages: MailMessage[] }> {
      const r = row(await session.authedJson(`/v1/in-mail/${enc(id)}${fullBody ? "?fullBody=true" : ""}`));
      return { thread: normalizeThread(r.thread), messages: rows(r.messages).map(normalizeMessage) };
    },
    async compose(to: string, subject: string, body: string, idempotencyKey: string): Promise<Thread> {
      const handle = internalHandle(to);
      if (!handle) throw new Error("Use a modula handle, not an email address. External mail is not on the web yet.");
      return normalizeThread(row(await send("/v1/in-mail", "POST", { to: handle, subject: subject.trim(), body, idempotencyKey })).thread);
    },
    async reply(id: string, body: string, idempotencyKey: string): Promise<MailMessage> {
      return normalizeMessage(row(await send(`/v1/in-mail/${enc(id)}/replies`, "POST", { body, idempotencyKey })).message);
    },
    move: (id: string, folder: string) => send(`/v1/in-mail/${enc(id)}/move`, "POST", { folder }),
    important: (id: string, important: boolean) => send(`/v1/in-mail/${enc(id)}/important`, "POST", { important }),
    markUnread: (id: string) => send(`/v1/in-mail/${enc(id)}/unread`, "POST", { unread: true }),
    async drafts(cursor?: string | null): Promise<Page<Draft>> {
      return page(await session.authedJson(`/v1/me/inmail/drafts${qs({ cursor: cursor ?? undefined, limit: 30 })}`), normalizeDraft);
    },
    async createDraft(to: string, subject: string, body: string, idempotencyKey: string): Promise<Draft> {
      const handle = to.trim() ? internalHandle(to) : null;
      if (to.trim() && !handle) throw new Error("Use a modula handle, not an email address.");
      return normalizeDraft(row(await send("/v1/me/inmail/drafts", "POST", {
        idempotencyKey, recipients: handle ? [handle] : [], subject: subject.trim() || null, body })).draft);
    },
    async updateDraft(d: Draft, to: string, subject: string, body: string): Promise<Draft> {
      const handle = to.trim() ? internalHandle(to) : null;
      if (to.trim() && !handle) throw new Error("Use a modula handle, not an email address.");
      return normalizeDraft(row(await send(`/v1/me/inmail/drafts/${enc(d.id)}`, "PATCH", {
        expectedVersion: d.version, recipients: handle ? [handle] : [], subject: subject.trim() || null, body })).draft);
    },
    deleteDraft: (d: Draft) => send(`/v1/me/inmail/drafts/${enc(d.id)}?expectedVersion=${d.version}`, "DELETE"),
    async sendDraft(d: Draft): Promise<{ threadId: string | null }> {
      const r = row(await send(`/v1/me/inmail/drafts/${enc(d.id)}/send`, "POST", { expectedVersion: d.version }));
      return { threadId: str(r.threadId) ?? null };
    },
  };
}
export type InMailApi = ReturnType<typeof createInMailApi>;
