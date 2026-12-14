// Session manager for the web shell — plain TypeScript, no Svelte dependency,
// so node:test covers it. Mirrors the iOS GreenfieldClient + AuthenticationStore
// session rules:
//   - Sign in: POST /v1/sessions, then GET /v1/accounts/me with the access token.
//   - Access token 15 min, refresh token 30 days, single-use with rotation.
//   - Refresh is coalesced: concurrent callers share one in-flight refresh.
//   - A 401 retries once after a refresh; a failed refresh ends the session.
//   - Sign-out revokes server-side (up to 3 attempts, iOS rule) and always
//     clears locally.
//
// Token storage is a seam (D-W3 is still open). The M1 default is in-memory
// only: closing the tab ends the session. That is the conservative default
// until Andrei answers where tokens live in the browser — no token ever
// touches localStorage, sessionStorage, or a cookie in M1.

import {
  ApiError,
  isAccessTokenValid,
  isRefreshTokenValid,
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

/** In-memory token storage — the M1 default (D-W3 interim). */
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

  /** One refresh for all concurrent callers; a failed refresh ends the session. */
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
        this.endSession("Your session ended. Sign in again to continue.");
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
   *  when there is nothing usable. A connectivity failure leaves the
   *  saved tokens in place and reports signed-out with an offline message;
   *  the tokens are NOT cleared on a mere network error. */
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
      if (error instanceof ApiError && error.code === "NETWORK_ERROR") {
        // Keep the saved tokens: a transient offline moment must not log
        // the user out. Only the live session is dropped; storage is
        // untouched, so the session stays restorable once connectivity
        // returns. The snapshot reports signed-out with the offline message.
        this.tokens = null;
        this.refreshPromise = null;
        this.setSnapshot({
          status: "signed-out",
          account: null,
          error: "We couldn't reach Modula. Check your connection and try again.",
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
   *  then always clear locally — even when revocation never confirms. */
  async signOut(): Promise<void> {
    if (this.snapshotValue.busy) return;
    const bearer = this.tokens?.accessToken;
    this.setSnapshot({ busy: true });
    let revocationError: unknown = null;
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
