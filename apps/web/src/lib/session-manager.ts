// Session manager for the web shell — plain TypeScript, no Svelte dependency,
// so node:test covers it. Mirrors the iOS GreenfieldClient + AuthenticationStore
// session rules:
//   - Sign in: POST /v1/sessions, then GET /v1/accounts/me with the access token.
//   - Access token 15 min, refresh token 30 days, single-use with rotation.
//   - Refresh is coalesced: concurrent callers share one in-flight refresh.
//   - A 401 retries once after a refresh. Only a definitive refresh
//     rejection (401 / unauthenticated) ends the session; a transient
//     failure (network, 5xx, 429) keeps the tokens — they are the only
//     copy — and is never retried blindly inside the same call, because
//     the server may already have rotated the single-use refresh token.
//   - Sign-out refreshes first when the access token has expired, revokes
//     server-side (up to 3 attempts, iOS rule) and always clears locally.
//
// Token storage is a seam. The manager's own default stays in-memory
// (below), but the web shell singleton passes the persistent storage from
// session-storage.ts (D-W3): tokens are kept in sessionStorage, so a
// reload in the same tab restores the session through the refresh flow,
// and closing the tab ends it. No token ever touches localStorage or a
// cookie. sessionStorage is readable by any script on this origin, so
// this is not a claim of XSS safety — see session-storage.ts for the
// trade-off stated in full.

import {
  ApiError,
  isAccessTokenValid,
  isRefreshTokenValid,
  requestBlob,
  requestJson,
  type ApiClient,
  type FetchFn,
  type GreenfieldAccount,
  type SessionTokens,
} from "../../../../packages/api-client/src/client";
import { rateLimitWaitSeconds, signInErrorMessage } from "./auth-errors";

export interface TokenStorage {
  load(): SessionTokens | null;
  save(tokens: SessionTokens): void;
  clear(): void;
}

/** In-memory token storage — the SessionManager default and the
 *  fallback when no Web Storage is available. */
export function memoryTokenStorage(): TokenStorage {
  let stored: SessionTokens | null = null;
  return {
    load: () => stored,
    save: (tokens) => {
      stored = tokens;
    },
    clear: () => {
      stored = null;
    },
  };
}

export type SessionStatus = "signed-out" | "restoring" | "signed-in";

export interface SessionSnapshot {
  status: SessionStatus;
  account: GreenfieldAccount | null;
  /** User-facing message for the last failed attempt, if any. */
  error: string | null;
  busy: boolean;
  /** Epoch ms until sign-in may be tried again (rate limit), or null. */
  rateLimitedUntil: number | null;
}

const SIGN_OUT_ATTEMPTS = 3;

/** The server definitively refused the credential: the session is over and
 *  the tokens must go. A step-up challenge is not a refusal of the session
 *  itself, so it never counts here. */
function isDefinitiveRejection(error: unknown): boolean {
  return error instanceof ApiError && error.isUnauthenticated && error.code !== "STEP_UP_REQUIRED";
}

/** A failure that says nothing about the credential: connectivity, a server
 *  error, or a rate limit. Tokens survive these. */
function isTransientFailure(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === "NETWORK_ERROR" || error.isRateLimited || error.status >= 500)
  );
}

export class SessionManager {
  private readonly client: ApiClient;
  private readonly storage: TokenStorage;
  private tokens: SessionTokens | null = null;
  private refreshPromise: Promise<SessionTokens> | null = null;
  private listeners = new Set<(snapshot: SessionSnapshot) => void>();
  private snapshotValue: SessionSnapshot = {
    status: "signed-out",
    account: null,
    error: null,
    busy: false,
    rateLimitedUntil: null,
  };

  constructor(client: ApiClient, storage: TokenStorage = memoryTokenStorage()) {
    this.client = client;
    this.storage = storage;
  }

  get snapshot(): SessionSnapshot {
    return this.snapshotValue;
  }

  subscribe(listener: (snapshot: SessionSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setSnapshot(patch: Partial<SessionSnapshot>): void {
    this.snapshotValue = { ...this.snapshotValue, ...patch };
    for (const listener of this.listeners) listener(this.snapshotValue);
  }

  /** Seconds until sign-in may be tried again (0 when it may). */
  rateLimitWait(): number {
    const until = this.snapshotValue.rateLimitedUntil;
    if (until === null) return 0;
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
  }

  private applyRateLimit(error: unknown): void {
    const wait = rateLimitWaitSeconds(error);
    if (wait > 0) {
      this.setSnapshot({ rateLimitedUntil: Date.now() + wait * 1000 });
    }
  }

  private adoptSession(tokens: SessionTokens, account: GreenfieldAccount): void {
    this.tokens = tokens;
    this.storage.save(tokens);
    this.setSnapshot({ status: "signed-in", account, error: null, rateLimitedUntil: null });
  }

  private endSession(message: string | null): void {
    this.tokens = null;
    this.refreshPromise = null;
    this.storage.clear();
    this.setSnapshot({ status: "signed-out", account: null, error: message });
  }

  /** One refresh for all concurrent callers. A definitive rejection ends
   *  the session; a transient failure (network / 5xx / 429) keeps the
   *  tokens and storage exactly as they were and simply surfaces the
   *  error — no blind retry inside this call. A later call will present
   *  the same single-use refresh token again, and that is safe either
   *  way: if the request never reached the server (or was refused before
   *  rotation), the later attempt rescues a session worth keeping; if
   *  the server had already rotated it and the answer was lost, the
   *  client holds nothing usable anyway — rotation revokes the prior
   *  access tokens in the same transaction — so the reuse revoking the
   *  family loses nothing and turns a zombie session into a clean
   *  definitive 401. */
  private async refreshTokens(): Promise<SessionTokens> {
    if (this.refreshPromise) return this.refreshPromise;
    const current = this.tokens;
    if (!current || !isRefreshTokenValid(current)) {
      throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
    }
    this.refreshPromise = this.client
      .refreshSession(current.refreshToken)
      .then((fresh) => {
        this.tokens = fresh;
        this.storage.save(fresh);
        return fresh;
      })
      .catch((error: unknown) => {
        // Only a definitive rejection discards the only copy of the
        // tokens. Transient (and any other non-definitive) failures keep
        // this.tokens and storage untouched.
        if (isDefinitiveRejection(error)) {
          this.endSession("Your session ended. Sign in again to continue.");
        }
        throw error;
      })
      .finally(() => {
        this.refreshPromise = null;
      });
    return this.refreshPromise;
  }

  private async accessToken(): Promise<string> {
    const current = this.tokens;
    if (!current) throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
    if (isAccessTokenValid(current)) return current.accessToken;
    const fresh = await this.refreshTokens();
    return fresh.accessToken;
  }

  /** Restore a saved session on launch: use the access token when it is
   *  still valid, refresh when it is not, and fall through to signed-out
   *  when there is nothing usable. A transient failure (network, 5xx or
   *  429 — including one during the refresh) leaves the saved tokens in
   *  place and reports signed-out with an offline/unavailable message;
   *  the tokens are NOT cleared on a mere transient error. */
  async restore(): Promise<void> {
    if (this.snapshotValue.busy) return;
    const saved = this.storage.load();
    if (!saved) return;
    this.tokens = saved;
    this.setSnapshot({ status: "restoring", busy: true, error: null });
    try {
      const bearer = await this.accessToken();
      const account = await this.client.getMe(bearer);
      if (account.status !== "active") throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
      this.setSnapshot({ busy: false });
      this.adoptSession(this.tokens as SessionTokens, account);
    } catch (error) {
      this.setSnapshot({ busy: false });
      if (isTransientFailure(error)) {
        // Keep the saved tokens — in memory and in storage, including when
        // the failure happened during the refresh itself: a transient
        // network / 5xx / 429 moment must not log the user out or discard
        // the only copy. The snapshot reports signed-out (the account
        // could not be confirmed), so restore() can simply be tried again
        // once modula is reachable.
        this.setSnapshot({
          status: "signed-out",
          account: null,
          error:
            error instanceof ApiError && error.code === "NETWORK_ERROR"
              ? "We couldn't reach modula. Check your connection and try again."
              : "modula is temporarily unavailable. Try again shortly.",
        });
      } else if (error instanceof ApiError && error.isUnauthenticated) {
        this.endSession("Your session ended. Sign in again to continue.");
      } else {
        this.endSession("Session could not be restored. Sign in again.");
      }
    }
  }

  async signIn(email: string, password: string): Promise<boolean> {
    if (this.snapshotValue.busy || this.rateLimitWait() > 0) return false;
    this.setSnapshot({ busy: true, error: null });
    try {
      const issued = await this.client.signIn(email, password);
      const account = await this.client.getMe(issued.accessToken);
      if (account.status !== "active") throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
      this.setSnapshot({ busy: false });
      this.adoptSession(issued, account);
      return true;
    } catch (error) {
      this.setSnapshot({ busy: false });
      this.applyRateLimit(error);
      this.setSnapshot({ error: signInErrorMessage(error, email) });
      return false;
    }
  }

  /** Revoke server-side (bounded retries while the bearer is still held),
   *  then always clear locally — even when revocation never confirms.
   *  When the access token has expired but the refresh token is still
   *  valid, refresh once first: revoking with a dead access token would
   *  fail and leave the server session alive until expiry. A definitive
   *  refresh rejection means the server session is already over, so that
   *  is not an unconfirmed revocation; a transient refresh failure is. */
  async signOut(): Promise<void> {
    if (this.snapshotValue.busy) return;
    const current = this.tokens;
    let bearer = current?.accessToken;
    this.setSnapshot({ busy: true });
    let revocationError: unknown = null;
    if (current && !isAccessTokenValid(current) && isRefreshTokenValid(current)) {
      try {
        bearer = (await this.refreshTokens()).accessToken;
      } catch (error) {
        bearer = undefined;
        if (!isDefinitiveRejection(error)) revocationError = error;
      }
    }
    if (bearer) {
      for (let attempt = 0; attempt < SIGN_OUT_ATTEMPTS; attempt++) {
        try {
          await this.client.signOut(bearer);
          revocationError = null;
          break;
        } catch (error) {
          revocationError = error;
          const retryable =
            error instanceof ApiError ? error.retryable || error.status >= 500 : true;
          if (!retryable || attempt + 1 >= SIGN_OUT_ATTEMPTS) break;
          await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 500 : 1000));
        }
      }
    }
    this.setSnapshot({ busy: false });
    this.endSession(
      revocationError ? "Signed out locally. Server revocation could not be confirmed." : null,
    );
  }

  async requestPasswordReset(email: string): Promise<boolean> {
    if (this.snapshotValue.busy) return false;
    this.setSnapshot({ busy: true, error: null });
    try {
      await this.client.requestPasswordReset(email);
      this.setSnapshot({ busy: false });
      return true;
    } catch (error) {
      this.setSnapshot({ busy: false });
      this.setSnapshot({
        error:
          error instanceof ApiError && error.code === "VALIDATION_FAILED"
            ? "Email required"
            : "Unable to request a password reset right now.",
      });
      return false;
    }
  }

  /** Authenticated request against the API: Bearer token, one refresh +
   *  retry on a 401, and the session ends when refresh cannot recover it. */
  async authedFetch(path: string, init?: { method?: string; body?: string }): Promise<unknown> {
    const bearer = await this.accessToken();
    try {
      return await this.rawFetch(path, bearer, init);
    } catch (error) {
      // Replaying a sensitive action cannot provide the requested second factor.
      if (!(error instanceof ApiError) || !error.isUnauthenticated || error.code === "STEP_UP_REQUIRED") throw error;
      const fresh = await this.refreshTokens();
      return this.rawFetch(path, fresh.accessToken, init);
    }
  }

  /** Typed authenticated GET: the same Bearer + refresh + retry as
   *  authedFetch, with the response cast to the caller's shape. */
  async authedJson<T>(path: string): Promise<T> {
    return (await this.authedFetch(path)) as T;
  }

  /** Authenticated binary GET for media. The bearer token stays inside the
   *  manager — callers only ever receive the Blob — and it is only ever
   *  sent to the API origin: relative paths resolve against that origin,
   *  and any other origin is refused before a request is made. One refresh
   *  + retry on a 401, exactly as authedFetch; non-OK responses throw the
   *  server's ApiError. */
  async authedBlob(url: string): Promise<Blob> {
    const resolved = this.resolveApiUrl(url);
    const bearer = await this.accessToken();
    try {
      return await this.rawBlob(resolved, bearer);
    } catch (error) {
      if (!(error instanceof ApiError) || !error.isUnauthenticated || error.code === "STEP_UP_REQUIRED") throw error;
      const fresh = await this.refreshTokens();
      return this.rawBlob(resolved, fresh.accessToken);
    }
  }

  /** Resolve a media URL and prove it belongs to the API origin before any
   *  credential goes near it. URL parsing (not string prefix checks) is the
   *  guard, so protocol-relative, userinfo and look-alike-host URLs cannot
   *  slip past; any userinfo on an otherwise valid URL is stripped. */
  private resolveApiUrl(url: string): string {
    let api: URL;
    let resolved: URL;
    try {
      api = new URL(this.client.origin);
      resolved = new URL(url, `${api.origin}/`);
    } catch {
      throw new ApiError(0, "INVALID_URL", "That media address is not valid.");
    }
    if (resolved.origin !== api.origin) {
      throw new ApiError(0, "MEDIA_ORIGIN_NOT_ALLOWED", "Authenticated media can only be loaded from modula.");
    }
    resolved.username = "";
    resolved.password = "";
    return resolved.toString();
  }

  private async rawBlob(url: string, bearer: string): Promise<Blob> {
    return requestBlob(this.fetchImpl, url, {
      method: "GET",
      headers: { Authorization: `Bearer ${bearer}` },
    });
  }

  private async rawFetch(
    path: string,
    bearer: string,
    init?: { method?: string; body?: string },
  ): Promise<unknown> {
    const origin = this.client.origin;
    const url = `${origin.replace(/\/$/, "")}${path}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${bearer}`,
    };
    if (init?.body !== undefined) headers["Content-Type"] = "application/json";
    return requestJson(this.fetchImpl, url, {
      method: init?.method ?? "GET",
      headers,
      body: init?.body,
    });
  }

  /** Fetch implementation the manager uses for arbitrary authed paths.
   *  Defaults to the platform fetch; tests inject a stub. */
  fetchImpl: FetchFn = (input, init) => {
    const impl = (globalThis as { fetch?: unknown }).fetch;
    if (typeof impl !== "function") throw new Error("No fetch implementation available");
    return (impl as typeof fetch)(input, init as RequestInit) as unknown as ReturnType<FetchFn>;
  };
}
