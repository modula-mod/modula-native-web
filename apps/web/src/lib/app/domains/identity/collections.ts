// Saved collections, read only, against the collections contract read from
// Greenfield fd79f336 (register-collections-drafts-routes.ts +
// domains/collections/service.ts). Collections are scoped to the acting
// identity and hold saved posts only. This slice deliberately does not
// write: create, rename, delete and add/remove need their own reviewed
// slice, and saved modules/records are a different, account-scoped store
// that must never be merged into this list.
import { normalizePost, type Post, type SessionLike } from "../../api";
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

export function normalizeSavedCollections(value: unknown): CollectionPage<SavedCollection> {
  return collectionPage(value, (entry) => {
    const r = row(entry);
    return {
      id: required(r.id),
      name: required(r.name),
      itemCount: integer(r.itemCount, 0),
      version: integer(r.version, 1),
      createdAt: required(r.createdAt),
      updatedAt: required(r.updatedAt),
    };
  });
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
