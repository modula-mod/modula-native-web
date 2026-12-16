// Saved collections against the collections contract read from Greenfield
// fd79f336 (register-collections-drafts-routes.ts +
// domains/collections/service.ts). Collections are scoped to the acting
// identity and hold saved posts only. The one write here is making a
// collection, the contract's smallest complete write; rename, delete and
// add/remove stay out, and saved modules/records are a different,
// account-scoped store that must never be merged into this list.
import { appErrorMessage, normalizePost, type Post, type SessionLike } from "../../api";
import { enc, qs, row, str } from "../contract";

export interface SavedCollection {
  id: string;
  name: string;
  /** Non-deleted items, including posts that are no longer available. */
  itemCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SavedCollectionItem {
  id: string;
  collectionId: string;
  postId: string;
  position: number;
  available: boolean;
  post: Post | null;
  version: number;
  addedAt: string;
  updatedAt: string;
}

export interface CollectionPage<T> {
  items: T[];
  nextCursor: string | null;
}

const unreadable = () =>
  new Error("modula sent saved collections we could not read. Try again.");

function integer(value: unknown, minimum: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum)
    throw unreadable();
  return value;
}

function required(value: unknown): string {
  const text = str(value);
  if (!text) throw unreadable();
  return text;
}

/** The handler's own page: {items, nextCursor, hasMore}. A missing wrapper
 *  or a hasMore with no cursor is an error, never an empty list. Cursors
 *  stay opaque; callers only hand back what the server sent. */
function collectionPage<T>(value: unknown, map: (entry: unknown) => T): CollectionPage<T> {
  const r = row(value);
  if (!Array.isArray(r.items) || typeof r.hasMore !== "boolean") throw unreadable();
  const nextCursor = str(r.nextCursor) ?? null;
  if (r.hasMore && !nextCursor) throw unreadable();
  return { items: r.items.map(map), nextCursor: r.hasMore ? nextCursor : null };
}

function normalizeSavedCollection(entry: unknown): SavedCollection {
  const r = row(entry);
  return {
    id: required(r.id),
    name: required(r.name),
    itemCount: integer(r.itemCount, 0),
    version: integer(r.version, 1),
    createdAt: required(r.createdAt),
    updatedAt: required(r.updatedAt),
  };
}

export function normalizeSavedCollections(value: unknown): CollectionPage<SavedCollection> {
  return collectionPage(value, normalizeSavedCollection);
}

/** The server's own normalisation (trim, collapse whitespace, 1-120),
 *  done before any request so the web never sends a body the strict
 *  schema would refuse. The 120 limit applies to the normalised name
 *  only, so the input carries no raw maxlength: capping the raw text
 *  would silently shorten a valid name typed with leading or repeated
 *  spaces near the limit and submit a different name with no error.
 *  An over-long normalised name is refused here instead, out loud.
 *  Length here is JavaScript String.length, UTF-16 code units, so an
 *  emoji counts 2 on the client; the contract note does not state the
 *  server counting, and this claims nothing about it. */
export function collectionName(value: string): string {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name || name.length > 120)
    throw new Error("A collection name must be between 1 and 120 characters.");
  return name;
}

/** A duplicate name is a proven 409 CONFLICT, but the shared words for a
 *  conflict ("changed somewhere else") would mislead here, so the
 *  server's own message stands. Everything else keeps the shared honest
 *  words: a disabled mutation gate reads as not available, and a 429
 *  asks the person to slow down -- never retried automatically. */
export function createCollectionErrorMessage(error: unknown): string {
  const r = row(error);
  if (r.code === "CONFLICT" && typeof r.message === "string" && r.message.trim())
    return r.message;
  return appErrorMessage(error);
}

/** Only a proven VALIDATION_FAILED answer (400 in the contract's HTTP
 *  mapping) says the name itself was refused, so only that marks the
 *  input aria-invalid. A duplicate 409, a disabled gate, a 429 or a
 *  lost connection say nothing about the typed name being malformed,
 *  and the local refusal in collectionName never reaches here: the
 *  form knows that one before any request. */
export function createCollectionNameRefused(error: unknown): boolean {
  return row(error).code === "VALIDATION_FAILED";
}

export function normalizeSavedCollectionItems(
  value: unknown,
): CollectionPage<SavedCollectionItem> {
  return collectionPage(value, (entry) => {
    const r = row(entry);
    if (typeof r.available !== "boolean") throw unreadable();
    const postId = required(r.postId);
    // available:false always carries post:null in the contract, and the
    // surface says so rather than rendering a blank post. An available
    // item must carry the very post it names.
    const post = r.available ? normalizePost(r.post) : null;
    if (post && post.id !== postId) throw unreadable();
    return {
      id: required(r.id),
      collectionId: required(r.collectionId),
      postId,
      position: integer(r.position, 0),
      available: r.available,
      post,
      version: integer(r.version, 1),
      addedAt: required(r.addedAt),
      updatedAt: required(r.updatedAt),
    };
  });
}

export function createCollectionsApi(session: SessionLike) {
  const get = (path: string): Promise<unknown> => session.authedJson<unknown>(path);
  return {
    async list(cursor?: string | null): Promise<CollectionPage<SavedCollection>> {
      return normalizeSavedCollections(
        await get(`/v1/me/collections${qs({ limit: 20, cursor })}`),
      );
    },
    /** POST /v1/me/collections, strict body: the normalised name and the
     *  idempotency key in the body (CORS allows no Idempotency-Key header),
     *  nothing else -- the route rejects unknown fields. A fresh make is
     *  201 and a replay of the same key and name is 200 with the original
     *  collection; the seam hands back data for either, so a replay is a
     *  success, never a failure. Callers re-fetch page 1 afterwards,
     *  because pages are ordered by updatedAt and shift under writes. */
    async create(name: string, idempotencyKey: string): Promise<SavedCollection> {
      const key = idempotencyKey.trim();
      if (!key || key.length > 200)
        throw new Error("modula could not make that collection safely. Try again.");
      const answer = await session.authedFetch("/v1/me/collections", {
        method: "POST",
        body: JSON.stringify({ name: collectionName(name), idempotencyKey: key }),
      });
      return normalizeSavedCollection(row(answer).collection);
    },
    async items(
      collectionId: string,
      cursor?: string | null,
    ): Promise<CollectionPage<SavedCollectionItem>> {
      return normalizeSavedCollectionItems(
        await get(`/v1/me/collections/${enc(collectionId)}/items${qs({ limit: 20, cursor })}`),
      );
    },
  };
}
