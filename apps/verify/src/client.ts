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
//     a transition that meets a 401 or a step-up demand is handed back to
//     the reviewer, and an ambiguous failure (network, 5xx, unreadable
//     result) is reported as outcome unknown, never as not applied.
//   - Every session boundary — wipe, sign-in attempt, sign-out — bumps a
//     generation counter. Async work captures the generation it started
//     under and is refused as stale the moment that generation is no
//     longer current, so a slow refresh, revocation, read, decision or
//     step-up from a dead session can never overwrite, wipe or paint over
//     the session that replaced it. The console must never act under a
//     different identity than it displays.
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
  transitionTarget,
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

/** Work that started under a session generation that no longer exists.
 *  It carries no data and must change nothing: the screen ignores it,
 *  because whatever replaced that session is what the reviewer sees. */
export class StaleSessionError extends Error {
  constructor() {
    super("That request belonged to a session that has ended.");
    this.name = "StaleSessionError";
  }
}

export function isStaleSessionError(error: unknown): error is StaleSessionError {
  return error instanceof StaleSessionError;
}

export class VerifyClient {
  private readonly fetchFn: FetchFn;
  private readonly origin: string;
  private readonly now: () => number;
  private tokens: Tokens | null = null;
  private reviewer: Reviewer | null = null;
  private clock: SessionClock | null = null;
  private refreshPromise: Promise<Tokens> | null = null;
  private generation = 0;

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

  /** The current session generation, for the screen's own async guards. */
  get sessionGeneration(): number {
    return this.generation;
  }

  /** Reviewer activity. It moves the idle clock only — never the absolute
   *  session end and never the decision window — and only while the
   *  session is still alive. Background tabs throttle timers and sleep
   *  suspends them, so the first input after an expired idle period must
   *  report that expiry, not erase it. Returns the expiry, if any, so
   *  the screen can clear itself at once. */
  touch(): "idle" | "absolute" | null {
    if (!this.clock) return null;
    const expired = sessionExpiry(this.clock, this.now());
    if (expired) return expired;
    this.clock.lastActivityAt = this.now();
    return null;
  }

  expiry(): "idle" | "absolute" | null {
    return this.clock ? sessionExpiry(this.clock, this.now()) : null;
  }

  /** Drop everything, synchronously, and invalidate every request still
   *  in flight under the dead session. The screen clears its own state
   *  too. */
  wipe(): void {
    this.generation += 1;
    this.tokens = null;
    this.reviewer = null;
    this.clock = null;
    this.refreshPromise = null;
  }

  /** Refuse work from a dead generation before it can touch any state. */
  private assertGeneration(generation: number): void {
    if (generation !== this.generation) throw new StaleSessionError();
  }

  /** Generation plus console clock: a request that was in flight while
   *  the idle or absolute limit passed returns no applicant data and
   *  revives nothing, even if no timer fired in between. */
  private assertLiveSession(generation: number): void {
    this.assertGeneration(generation);
    if (this.clock && sessionExpiry(this.clock, this.now())) {
      this.wipe();
      throw new ApiError(401, "SESSION_EXPIRED", "Your console session ended. Sign in again to continue.");
    }
  }

  private url(path: string): string {
    return `${this.origin}${path}`;
  }

  /** One request under one generation. If that generation ends while the
   *  request is in flight — timeout, sign-out, a new sign-in — the answer
   *  is refused as stale whether it succeeded or failed, and a stale 403
   *  can never wipe the session that replaced it. */
  private async request(
    path: string,
    init: { method: string; token?: string; body?: unknown },
    generation: number,
  ): Promise<unknown> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    let value: unknown;
    try {
      value = await requestJson<unknown>(this.fetchFn, this.url(path), {
        method: init.method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (error) {
      this.assertGeneration(generation);
      // The server said this account may not review. Nothing it was shown
      // stays in memory on the strength of an earlier answer.
      if (error instanceof ApiError && (error.status === 403 || error.code === "FORBIDDEN")) this.wipe();
      throw error;
    }
    this.assertGeneration(generation);
    return value;
  }

  /** Revoke one captured server session without reading or writing any
   *  current client state, so a slow revocation can neither wipe nor
   *  revive whatever session exists by the time it answers. */
  private async revokeCaptured(tokens: Tokens): Promise<void> {
    let accessToken = tokens.accessToken;
    if (Date.parse(tokens.accessExpiresAt) - this.now() <= ACCESS_SKEW_MS) {
      const fresh = parseTokens(
        await requestJson<unknown>(this.fetchFn, this.url("/v1/sessions/refresh"), {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken: tokens.refreshToken }),
        }),
      );
      if (fresh.sessionId !== tokens.sessionId) {
        throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
      }
      accessToken = fresh.accessToken;
    }
    await requestJson<unknown>(this.fetchFn, this.url("/v1/sessions/current"), {
      method: "DELETE",
      headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
    });
  }

  /** Fresh sign-in. Also the password route back into the decision window.
   *  Starting an attempt bumps the generation, so anything still in
   *  flight under the previous session — or a previous attempt — is
   *  stale and can never adopt tokens over this one. A new session is
   *  adopted only once the account is confirmed and the old session is
   *  revoked best-effort. A failed attempt otherwise leaves the reading
   *  session in place, with one deliberate exception: a 403 in request()
   *  wipes it, because the server has just said this account may not
   *  review and nothing it was shown should stay on an earlier answer. */
  async signIn(email: string, password: string): Promise<Reviewer> {
    this.generation += 1;
    this.refreshPromise = null;
    const generation = this.generation;
    const issued = parseTokens(
      await this.request("/v1/sessions", { method: "POST", body: { email: email.trim(), password } }, generation),
    );
    const account = parseReviewer(
      await this.request("/v1/accounts/me", { method: "GET", token: issued.accessToken }, generation),
    );
    if (account.status !== "active") {
      throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
    }
    this.assertGeneration(generation);
    const previous = this.tokens;
    const at = this.now();
    const reviewer = { accountId: account.accountId, primaryHandle: account.primaryHandle, displayName: account.displayName };
    this.tokens = issued;
    this.reviewer = reviewer;
    this.clock = { signedInAt: at, lastActivityAt: at, recentAuthenticationAt: at };
    this.refreshPromise = null;
    if (previous && previous.sessionId !== issued.sessionId) {
      // Best effort, on the captured old tokens only: the reviewer should
      // not be left holding two live console sessions because they
      // re-authenticated to make a decision.
      try {
        await this.revokeCaptured(previous);
      } catch {
        // An expired or already-revoked old session needs no rescue, and a
        // network failure here must not undo a good sign-in.
      }
    }
    // A sign-out, timeout or newer sign-in during that revocation wins:
    // this attempt must not hand its reviewer to the screen.
    this.assertLiveSession(generation);
    return reviewer;
  }

  /** Clear locally at once, then revoke the captured session server-side
   *  when we can. Wiping first bumps the generation, so a slow revocation
   *  can never wipe a session signed in after it, and the revocation
   *  itself touches no current state. */
  async signOut(): Promise<{ revocationConfirmed: boolean }> {
    const captured = this.tokens;
    this.wipe();
    if (!captured) return { revocationConfirmed: true };
    try {
      await this.revokeCaptured(captured);
      return { revocationConfirmed: true };
    } catch (error) {
      // Already unauthenticated is the same end state as revoked.
      return {
        revocationConfirmed: error instanceof ApiError && error.status === 401 && error.code !== "STEP_UP_REQUIRED",
      };
    }
  }

  private requireSession(generation: number): { tokens: Tokens; clock: SessionClock } {
    this.assertGeneration(generation);
    if (!this.tokens || !this.clock) {
      throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
    }
    return { tokens: this.tokens, clock: this.clock };
  }

  private async refreshTokens(generation: number): Promise<Tokens> {
    this.assertGeneration(generation);
    if (this.refreshPromise) return this.refreshPromise;
    const { tokens } = this.requireSession(generation);
    if (Date.parse(tokens.refreshExpiresAt) <= this.now()) {
      this.wipe();
      throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
    }
    const promise: Promise<Tokens> = this.request(
      "/v1/sessions/refresh",
      { method: "POST", body: { refreshToken: tokens.refreshToken } },
      generation,
    )
      .then((value) => {
        // request() already refused a dead generation; the clock may
        // still have run out while the refresh was in flight.
        this.assertLiveSession(generation);
        const fresh = parseTokens(value);
        // Rotation keeps the same server session. If that ever stops being
        // true, the decision window this console shows would be a guess, so
        // end the session rather than present one.
        if (fresh.sessionId !== tokens.sessionId) {
          // The catch below wipes on this definitive 401.
          throw new ApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again to continue.");
        }
        this.tokens = fresh;
        return fresh;
      })
      .catch((error: unknown) => {
        if (isStaleSessionError(error)) throw error;
        // assertLiveSession already wiped this session for its clock.
        if (error instanceof ApiError && error.code === "SESSION_EXPIRED") throw error;
        this.assertGeneration(generation);
        // Only a definitive refusal discards the only copy of the tokens; a
        // network moment or a 5xx keeps them.
        if (error instanceof ApiError && error.status === 401 && error.code !== "STEP_UP_REQUIRED") this.wipe();
        throw error;
      })
      .finally(() => {
        // Only this promise may clear the slot; a newer session may
        // already have its own refresh in flight there.
        if (this.refreshPromise === promise) this.refreshPromise = null;
      });
    this.refreshPromise = promise;
    return promise;
  }

  private async accessToken(generation: number): Promise<string> {
    const { tokens, clock } = this.requireSession(generation);
    if (sessionExpiry(clock, this.now())) {
      this.wipe();
      throw new ApiError(401, "SESSION_EXPIRED", "Your console session ended. Sign in again to continue.");
    }
    if (Date.parse(tokens.accessExpiresAt) - this.now() > ACCESS_SKEW_MS) return tokens.accessToken;
    const fresh = await this.refreshTokens(generation);
    this.assertLiveSession(generation);
    return fresh.accessToken;
  }

  /** A read: one refresh and one retry on a plain 401, because reading the
   *  queue twice changes nothing. The retry stays under the generation
   *  the read started in, so it can never re-read under a new identity. */
  private async read(path: string): Promise<unknown> {
    const generation = this.generation;
    const token = await this.accessToken(generation);
    try {
      const value = await this.request(path, { method: "GET", token }, generation);
      this.assertLiveSession(generation);
      return value;
    } catch (error) {
      if (isStaleSessionError(error)) throw error;
      if (!(error instanceof ApiError) || error.status !== 401 || error.code === "STEP_UP_REQUIRED") throw error;
      if (error.code === "SESSION_EXPIRED" || !this.tokens) throw error;
      const fresh = await this.refreshTokens(generation);
      const value = await this.request(path, { method: "GET", token: fresh.accessToken }, generation);
      this.assertLiveSession(generation);
      return value;
    }
  }

  async listApplications(input: {
    state?: VerificationState | null;
    cursor?: string | null;
    /** Cursors already used to reach this page, this page's included. */
    visitedCursors?: readonly (string | null)[];
    limit?: number;
  } = {}): Promise<QueuePage> {
    const params = new URLSearchParams();
    if (input.state) params.set("state", input.state);
    const limit = input.limit ?? QUEUE_PAGE_SIZE;
    params.set("limit", String(limit));
    if (input.cursor) params.set("cursor", input.cursor);
    const page = parseQueuePage(
      await this.read(`/v1/admin/verification/applications?${params.toString()}`),
    );
    // The limit asked for is the most applicant data this page may hold.
    // A longer answer is not the page requested: rendering it would put
    // unbounded applicant rows in memory and on screen, and its cursor
    // could not name where this page actually ended.
    if (page.applications.length > limit) throw new ContractError("a queue");
    // A filtered queue containing another state is not the queue asked
    // for: rendering it under the selected filter would present, for
    // example, a verified identity as part of the pending queue.
    if (input.state && page.applications.some((application) => application.state !== input.state)) {
      throw new ContractError("a queue");
    }
    // A next cursor echoing the one sent is not a next page: Next would
    // reload this same page while the page number climbed, for as long
    // as the reviewer kept pressing it. A cursor from an earlier page
    // is the same fault one step removed — A to B to A walks the same
    // pages for ever under ever-higher page numbers. Refuse either
    // rather than render a queue that never advances.
    if (
      page.nextCursor &&
      (page.nextCursor === input.cursor || input.visitedCursors?.includes(page.nextCursor))
    ) {
      throw new ContractError("a queue");
    }
    return page;
  }

  async application(applicationId: string): Promise<ApplicationView> {
    const view = parseApplicationView(
      await this.read(`/v1/admin/verification/applications/${encodeURIComponent(applicationId)}`),
    );
    // A well-formed answer about a different application is not this
    // application's answer: painting it under the selected queue row
    // would let the reviewer decide an applicant they did not open.
    if (view.application.applicationId !== applicationId) throw new ContractError("an application");
    return view;
  }

  /** One decision, sent once, under the generation it started in.
   *  Whatever the server answers — applied, stale revision, step-up
   *  required — is what the reviewer is shown; if the session ended in
   *  flight the answer is stale and paints nothing. */
  async transition(input: {
    applicationId: string;
    action: ReviewAction;
    expectedRevision: number;
    reason: string;
    reverificationDueAt?: string | null;
  }): Promise<ApplicationDetail> {
    const generation = this.generation;
    const token = await this.accessToken(generation);
    const value = await this.request(
      `/v1/admin/verification/applications/${encodeURIComponent(input.applicationId)}/transitions`,
      { method: "POST", token, body: buildTransitionBody(input) },
      generation,
    );
    // An expired clock returns no applicant data; touch() would refuse
    // to revive it in any case.
    this.assertLiveSession(generation);
    this.touch();
    const updated = parseTransitionResult(value);
    // Likewise a decision result naming a different application proves
    // nothing about the one decided. As a contract error it is outcome
    // unknown, so the screen reloads the decided application instead of
    // announcing another applicant as the result.
    if (updated.applicationId !== input.applicationId) throw new ContractError("a decision result");
    // Nor does a result for this application in a state the action can
    // never land in: announcing it would say, for example, that approval
    // was applied while the identity is still pending. As a contract
    // error it stays outcome unknown, so the screen reloads the
    // application and its history to establish what actually happened.
    if (updated.state !== transitionTarget(input.action)) throw new ContractError("a decision result");
    return updated;
  }

  /** The server's only step-up endpoint. A correct code marks this session
   *  recently authenticated (strong); it does not extend the console's
   *  60-minute end, and a code that answers after the session ended or
   *  expired marks nothing at all. */
  async stepUpWithTotp(code: string): Promise<void> {
    const generation = this.generation;
    const token = await this.accessToken(generation);
    await this.request(
      "/v1/auth/step-up/totp",
      { method: "POST", token, body: { code: code.replace(/\s+/g, "") } },
      generation,
    );
    this.assertLiveSession(generation);
    if (this.clock) {
      const at = this.now();
      this.clock.recentAuthenticationAt = at;
      this.clock.lastActivityAt = at;
    }
  }
}
