// Persistent token storage for the web session (D-W3).
//
// The session singleton (session.svelte.ts) uses this storage so a page
// reload in the same tab restores the session instead of signing the
// person out: SessionManager.restore() loads the saved tokens, uses the
// access token while it is valid, and otherwise rotates them through the
// existing POST /v1/sessions/refresh flow.
//
// Storage choice, stated plainly: the tokens are kept in sessionStorage
// under one versioned key. sessionStorage survives a reload of the tab
// but is cleared when the tab closes, so this is not a "remember me"
// store and nothing here uses localStorage or a cookie. The cookie route
// (an http-only cookie set by the server) would need server support and
// is not what this slice does.
//
// Security trade-off, also plainly: any JavaScript running on this origin
// can read sessionStorage, so storing tokens there is NOT safe against
// XSS by itself. This module makes no such claim. What it does guarantee
// is narrower: only the exact SessionTokens shape is ever written, and
// stored data that does not match that shape exactly is refused and
// cleared rather than trusted.
//
// Every storage access is guarded: browsers can throw on storage access
// (blocked cookies/storage, some private modes). A storage failure never
// breaks sign-in — the manager still holds the tokens in memory for the
// life of the tab — it only means the next reload starts signed out.

import type { SessionTokens } from "../../../../packages/api-client/src/client";
import { memoryTokenStorage, type TokenStorage } from "./session-manager";

/** The one key the web session is stored under. Versioned so a future
 *  shape change can refuse old data instead of misreading it. */
export const SESSION_STORAGE_KEY = "modula.session.v1";

/** The subset of the Web Storage API this module needs. Structural, so
 *  tests inject an in-memory fake instead of a browser. */
export interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isDateString(value: unknown): value is string {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
}

/** Validate unknown parsed data as a SessionTokens. Returns a fresh
 *  object holding exactly the five known fields (extra stored fields are
 *  dropped, never carried through), or null when anything is missing,
 *  mistyped, empty, or not a parseable date. */
export function parseStoredSession(raw: unknown): SessionTokens | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  if (!isNonEmptyString(candidate.accessToken)) return null;
  if (!isNonEmptyString(candidate.refreshToken)) return null;
  if (!isNonEmptyString(candidate.sessionId)) return null;
  if (!isDateString(candidate.accessExpiresAt)) return null;
  if (!isDateString(candidate.refreshExpiresAt)) return null;
  return {
    accessToken: candidate.accessToken,
    refreshToken: candidate.refreshToken,
    sessionId: candidate.sessionId,
    accessExpiresAt: candidate.accessExpiresAt,
    refreshExpiresAt: candidate.refreshExpiresAt,
  };
}

/** TokenStorage backed by a Web Storage object (sessionStorage in the
 *  browser). Malformed stored data is refused: load() clears the key and
 *  returns null, so the manager falls back to signed-out instead of
 *  trusting bytes it did not write. */
export function webStorageTokenStorage(backing: WebStorageLike): TokenStorage {
  return {
    load: () => {
      let raw: string | null;
      try {
        raw = backing.getItem(SESSION_STORAGE_KEY);
      } catch {
        return null;
      }
      if (raw === null) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      const tokens = parseStoredSession(parsed);
      if (!tokens) {
        // Invalid stored state: clear it and fall back to signed-out.
        try {
          backing.removeItem(SESSION_STORAGE_KEY);
        } catch {
          // Clearing is best-effort; the data is refused either way.
        }
        return null;
      }
      return tokens;
    },
    save: (tokens) => {
      // Write exactly the known shape — nothing else is ever persisted.
      const record: SessionTokens = {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        sessionId: tokens.sessionId,
        accessExpiresAt: tokens.accessExpiresAt,
        refreshExpiresAt: tokens.refreshExpiresAt,
      };
      try {
        backing.setItem(SESSION_STORAGE_KEY, JSON.stringify(record));
      } catch {
        // Storage full or blocked: the in-memory session still works for
        // this tab; the next reload simply starts signed out.
      }
    },
    clear: () => {
      try {
        backing.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // Best-effort: sign-out must not fail because storage did.
      }
    },
  };
}

/** The sessionStorage backing for the browser, resolved lazily on each
 *  call so importing this module outside a browser (SSR, tests) is safe.
 *  Returns null when sessionStorage does not exist or access throws. */
function browserSessionStorage(): WebStorageLike | null {
  try {
    const storage = (globalThis as { sessionStorage?: unknown }).sessionStorage;
    if (
      typeof storage === "object" &&
      storage !== null &&
      typeof (storage as WebStorageLike).getItem === "function" &&
      typeof (storage as WebStorageLike).setItem === "function" &&
      typeof (storage as WebStorageLike).removeItem === "function"
    ) {
      return storage as WebStorageLike;
    }
  } catch {
    // Access itself can throw when storage is blocked.
  }
  return null;
}

/** The default persistent storage for the web session singleton:
 *  sessionStorage-backed when the browser provides it, in-memory
 *  otherwise (the session then behaves exactly as the old interim:
 *  a reload starts signed out). */
export function persistentTokenStorage(): TokenStorage {
  const fallback = memoryTokenStorage();
  const delegate = (): TokenStorage => {
    const backing = browserSessionStorage();
    return backing ? webStorageTokenStorage(backing) : fallback;
  };
  return {
    load: () => delegate().load(),
    save: (tokens) => delegate().save(tokens),
    clear: () => delegate().clear(),
  };
}
