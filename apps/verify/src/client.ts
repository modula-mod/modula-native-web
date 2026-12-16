// The console's only network client.
//
// Session rules, deliberately stricter than the consumer web app:
//   - Sign in fresh on every visit: POST /v1/sessions, then
//     GET /v1/accounts/me. Tokens live in this object's private fields and
//     nowhere else — no web storage, no cookies, no service worker, no URL.
//     A reload is a sign-out.
//   - The refresh token is kept in memory only so a reviewer can keep
//     reading past the 15-minute access token. It never extends the
//     console's own clock (10 idle minutes, 60 minutes absolute) and it
//     never refreshes the server's recent-authentication time, so it cannot
//     widen the 15-minute decision window.
//   - A 403 from the server wipes the session here, before the error even
//     reaches the screen. Access is the server's `verification:review`
//     capability on every route; this client grants nothing.
//   - Reads retry once after a refresh. Decisions never replay themselves:
//     a transition that meets a 401, a step-up demand or a network failure
//     is handed back to the reviewer to confirm again.
//   - Step-up: the server has exactly one step-up endpoint,
//     POST /v1/auth/step-up/totp (checked live 2026-12-16 in
//     register-routes.ts at the #550 head — there is no password step-up).
//     So a closed decision window is reopened either with an authenticator
//     code, when the account has one, or by signing in again. No endpoint
//     is invented here.
//
// Every request is `credentials: "omit"`, `cache: "no-store"` and
// `referrerPolicy: "no-referrer"`: applicant statements are not cached by
// this browser on our behalf, and no application id rides a referrer.

import {
  ApiError,
  GREENFIELD_API_ORIGIN,
  requestJson,
  type FetchFn,
} from "../../../packages/api-client/src/client";
import {
  ContractError,
  QUEUE_PAGE_SIZE,
  buildTransitionBody,
  parseApplicationView,
  parseQueuePage,
  parseTransitionResult,
  sessionExpiry,
  type ApplicationDetail,
  type ApplicationView,
  type QueuePage,
  type ReviewAction,
  type SessionClock,
  type VerificationState,
} from "./domain";

export interface Reviewer {
  accountId: string;
  primaryHandle: string;
  displayName: string | null;
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requiredText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseTokens(value: unknown): Tokens {
  const row = record(value);
  const accessToken = requiredText(row?.accessToken);
  const refreshToken = requiredText(row?.refreshToken);
  const sessionId = requiredText(row?.sessionId);
  const accessExpiresAt = requiredText(row?.accessExpiresAt);
  const refreshExpiresAt = requiredText(row?.refreshExpiresAt);
  if (!accessToken || !refreshToken || !sessionId || !accessExpiresAt || !refreshExpiresAt) {
    throw new ContractError("a session");
  }
  if (!Number.isFinite(Date.parse(accessExpiresAt)) || !Number.isFinite(Date.parse(refreshExpiresAt))) {
    throw new ContractError("a session");
  }
  return { accessToken, refreshToken, sessionId, accessExpiresAt, refreshExpiresAt };
}

/** Only what the header needs. The account's email is dropped on purpose. */
function parseReviewer(value: unknown): Reviewer & { status: string } {
  const row = record(value);
  const accountId = requiredText(row?.accountId);
  const primaryHandle = requiredText(row?.primaryHandle);
  const status = requiredText(row?.status);
  if (!accountId || !primaryHandle || !status) throw new ContractError("an account");
  return {
    accountId,
    primaryHandle,
    status,
    displayName: typeof row?.displayName === "string" && row.displayName ? row.displayName : null,
  };
}

/** The platform fetch, pinned to the console's request rules. Tests inject
 *  their own fetch and see exactly these options. */
export function consoleFetch(impl?: typeof fetch): FetchFn {
  return (input, init) => {
    const platform = impl ?? (globalThis as { fetch?: typeof fetch }).fetch;
    if (typeof platform !== "function") throw new Error("No fetch implementation available");
    return platform(input, {
      ...init,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      mode: "cors",
    } as RequestInit) as unknown as ReturnType<FetchFn>;
  };
}

const ACCESS_SKEW_MS = 30 * 1000;

export class VerifyClient {
  private readonly fetchFn: FetchFn;
  private readonly origin: string;
  private readonly now: () => number;
  private tokens: Tokens | null = null;
  private reviewer: Reviewer | null = null;
  private clock: SessionClock | null = null;
  private refreshPromise: Promise<Tokens> | null = null;

  constructor(options: { fetchFn?: FetchFn; origin?: string; now?: () => number } = {}) {
    this.fetchFn = options.fetchFn ?? consoleFetch();
    this.origin = (options.origin ?? GREENFIELD_API_ORIGIN).replace(/\/$/, "");
    this.now = options.now ?? (() => Date.now());
  }

  get signedIn(): boolean {
    return this.tokens !== null && this.reviewer !== null;
  }

  get account(): Reviewer | null {
    return this.reviewer;
  }

  get sessionClock(): SessionClock | null {
    return this.clock ? { ...this.clock } : null;
  }

  /** Reviewer activity. It moves the idle clock only — never the absolute
   *  session end and never the decision window. */
  touch(): void {
    if (this.clock) this.clock.lastActivityAt = this.now();
  }

  expiry(): "idle" | "absolute" | null {
    return this.clock ? sessionExpiry(this.clock, this.now()) : null;
  }

  /** Drop everything, synchronously. The screen clears its own state too. */
  wipe(): void {
    this.tokens = null;
    this.reviewer = null;
    this.clock = null;
    this.refreshPromise = null;
  }

  private url(path: string): string {
    return `${this.origin}${path}`;
  }

  private async request(path: string, init: { method: string; token?: string; body?: unknown }): Promise<unknown> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    try {
      return await requestJson<unknown>(this.fetchFn, this.url(path), {
        method: init.method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (error) {
      // The server said this account may not review. Nothing it was shown
      // stays in memory on the strength of an earlier answer.
      if (error instanceof ApiError && (error.status === 403 || error.code === "FORBIDDEN")) this.wipe();
      throw error;
    }
  }

  /** Fresh sign-in. Also the password route back into the decision window:
   *  a new session is adopted only once the account is confirmed, the old
   *  session is revoked best-effort, and a failed attempt leaves the
   *  reading session exactly as it was. */
  async signIn(email: string, password: string): Promise<Reviewer> {
    const issued = parseTokens(
      await this.request("/v1/sessions", { method: "POST", body: { email: email.trim(), password } }),
    );
    const account = parseReviewer(
      await this.request("/v1/accounts/me", { method: "GET", token: issued.accessToken }),
    );
    if (account.status !== "active") {
      throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
    }
    const previous = this.tokens;
    const at = this.now();
    this.tokens = issued;
    this.reviewer = { accountId: account.accountId, primaryHandle: account.primaryHandle, displayName: account.displayName };
    this.clock = { signedInAt: at, lastActivityAt: at, recentAuthenticationAt: at };
    this.refreshPromise = null;
    if (previous && previous.sessionId !== issued.sessionId) {
      // Best effort: the reviewer should not be left holding two live
      // console sessions because they re-authenticated to make a decision.
      try {
        await requestJson<unknown>(this.fetchFn, this.url("/v1/sessions/current"), {
          method: "DELETE",
          headers: { Accept: "application/json", Authorization: `Bearer ${previous.accessToken}` },
        });
      } catch {
        // An expired or already-revoked old session needs no rescue, and a
        // network failure here must not undo a good sign-in.
      }
    }
    return this.reviewer;
  }

  /** Revoke server-side when we can, clear locally always. */
  async signOut(): Promise<{ revocationConfirmed: boolean }> {
    if (!this.tokens) {
      this.wipe();
      return { revocationConfirmed: true };
    }
    let confirmed = false;
    try {
      const token = await this.accessToken({ ignoreConsoleClock: true });
      await this.request("/v1/sessions/current", { method: "DELETE", token });
      confirmed = true;
    } catch (error) {
      // Already unauthenticated is the same end state as revoked.
      confirmed = error instanceof ApiError && error.status === 401 && error.code !== "STEP_UP_REQUIRED";
    } finally {
      this.wipe();
    }
    return { revocationConfirmed: confirmed };
  }

  private requireSession(): { tokens: Tokens; clock: SessionClock } {
    if (!this.tokens || !this.clock) {
      throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
    }
    return { tokens: this.tokens, clock: this.clock };
  }

  private async refreshTokens(): Promise<Tokens> {
    if (this.refreshPromise) return this.refreshPromise;
    const { tokens } = this.requireSession();
    if (Date.parse(tokens.refreshExpiresAt) <= this.now()) {
      this.wipe();
      throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
    }
    this.refreshPromise = this.request("/v1/sessions/refresh", {
      method: "POST",
      body: { refreshToken: tokens.refreshToken },
    })
      .then((value) => {
        const fresh = parseTokens(value);
        // Rotation keeps the same server session. If that ever stops being
        // true, the decision window this console shows would be a guess, so
        // end the session rather than present one.
        if (fresh.sessionId !== tokens.sessionId) {
          this.wipe();
          throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
        }
        this.tokens = fresh;
        return fresh;
      })
      .catch((error: unknown) => {
        // Only a definitive refusal discards the only copy of the tokens; a
        // network moment or a 5xx keeps them.
        if (error instanceof ApiError && error.status === 401 && error.code !== "STEP_UP_REQUIRED") this.wipe();
        throw error;
      })
      .finally(() => {
        this.refreshPromise = null;
      });
    return this.refreshPromise;
  }

  private async accessToken(options: { ignoreConsoleClock?: boolean } = {}): Promise<string> {
    const { tokens, clock } = this.requireSession();
    if (!options.ignoreConsoleClock && sessionExpiry(clock, this.now())) {
      this.wipe();
      throw new ApiError(401, "SESSION_EXPIRED", "Your console session ended. Sign in again to continue.");
    }
    if (Date.parse(tokens.accessExpiresAt) - this.now() > ACCESS_SKEW_MS) return tokens.accessToken;
    return (await this.refreshTokens()).accessToken;
  }

  /** A read: one refresh and one retry on a plain 401, because reading the
   *  queue twice changes nothing. */
  private async read(path: string): Promise<unknown> {
    const token = await this.accessToken();
    try {
      return await this.request(path, { method: "GET", token });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401 || error.code === "STEP_UP_REQUIRED") throw error;
      if (!this.tokens) throw error;
      const fresh = await this.refreshTokens();
      return this.request(path, { method: "GET", token: fresh.accessToken });
    }
  }

  async listApplications(input: {
    state?: VerificationState | null;
    cursor?: string | null;
    limit?: number;
  } = {}): Promise<QueuePage> {
    const params = new URLSearchParams();
    if (input.state) params.set("state", input.state);
    params.set("limit", String(input.limit ?? QUEUE_PAGE_SIZE));
    if (input.cursor) params.set("cursor", input.cursor);
    return parseQueuePage(await this.read(`/v1/admin/verification/applications?${params.toString()}`));
  }

  async application(applicationId: string): Promise<ApplicationView> {
    return parseApplicationView(
      await this.read(`/v1/admin/verification/applications/${encodeURIComponent(applicationId)}`),
    );
  }

  /** One decision, sent once. Whatever the server answers — applied, stale
   *  revision, step-up required — is what the reviewer is shown. */
  async transition(input: {
    applicationId: string;
    action: ReviewAction;
    expectedRevision: number;
    reason: string;
    reverificationDueAt?: string | null;
  }): Promise<ApplicationDetail> {
    const token = await this.accessToken();
    const value = await this.request(
      `/v1/admin/verification/applications/${encodeURIComponent(input.applicationId)}/transitions`,
      { method: "POST", token, body: buildTransitionBody(input) },
    );
    this.touch();
    return parseTransitionResult(value);
  }

  /** The server's only step-up endpoint. A correct code marks this session
   *  recently authenticated (strong); it does not extend the console's
   *  60-minute end. */
  async stepUpWithTotp(code: string): Promise<void> {
    const token = await this.accessToken();
    await this.request("/v1/auth/step-up/totp", { method: "POST", token, body: { code: code.replace(/\s+/g, "") } });
    if (this.clock) {
      const at = this.now();
      this.clock.recentAuthenticationAt = at;
      this.clock.lastActivityAt = at;
    }
  }
}
