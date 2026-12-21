// The one props contract every v4 domain surface receives, plus the
// defensive readers domain API files share instead of copying the ones
// private to api.ts and v3.ts (neither of which a slice builder edits).
//
// Domains live under lib/app/domains/<slice>/ so tsconfig.app.json already
// includes them. Relative imports only, and no .ts file imports a .svelte
// file (repo AGENTS.md) — dispatch therefore lives in Dispatch.svelte.
//
// Hard lines for every domain, from the deployed fd79f336 contract:
// primary identity only, idempotency keys in bodies, no token storage, no
// cookie client, no HTML sink on user text, a failed read is never an
// empty, and a normaliser cites the handler it was copied from.
import type { AppApi, Page, SessionLike } from "../api";
import type { RouteParams, ViewId } from "../registry";
import type { V3Api } from "../v3";

export type { RouteParams, ViewId };

export interface SurfaceProps {
  /** The SessionLike seam api.ts already defines. Domain API factories
   *  take this, exactly as createV3Api(session) does. */
  session: SessionLike;
  api: AppApi;
  v3: V3Api;
  myHandle: string;
  /** Decoded hash segments for this view, e.g. { id } or { tag }. */
  params: RouteParams;
  go: (view: ViewId, params?: RouteParams) => void;
  onIdentity: (handle: string) => void;
  onPost: (id: string) => void;
}

/** B11's slot inside Shell's identity view. */
export interface IdentityExtraProps extends SurfaceProps {
  handle: string;
  own: boolean;
}

// --- Defensive readers -------------------------------------------------------

export type Row = Record<string, unknown>;

export const row = (v: unknown): Row =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : {};
export const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(row) : []);
export const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v : undefined;
export const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;
export const optNum = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
export const bool = (v: unknown): boolean => v === true;
export const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : [];
export const enc = encodeURIComponent;

/** A cursor page whose rows live under `items` (or a bare array). A surface
 *  whose handler returns another wrapper ({rooms}, {reviews}, ...) reads
 *  that wrapper itself and never bends this helper to fit. */
export function page<T>(v: unknown, map: (x: unknown) => T): Page<T> {
  const r = row(v);
  const items = (Array.isArray(v) ? v : Array.isArray(r.items) ? r.items : []).map(map);
  const nextCursor = str(r.nextCursor) ?? null;
  return { items, nextCursor, hasMore: bool(r.hasMore) || nextCursor !== null };
}

export const qs = (o: Record<string, string | number | null | undefined>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o))
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
