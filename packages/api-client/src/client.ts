// Minimal typed seam for the Greenfield API.
// The web client talks to the same backend as the native app:
// https://api.modula.digital (production, verified live 2026-12-04:
// release 4cf287e6, migration 139_composer_panel_contributions).
// No network happens here by default: every call takes the fetch
// implementation so tests can inject a stub and the real client
// can pass the platform fetch. Auth mirrors the iOS GreenfieldClient
// (ios/Modula/Core/Networking/GreenfieldClient.swift): the same
// endpoints, the same envelope, the same error codes.

export const GREENFIELD_API_ORIGIN = "https://api.modula.digital";

export type ApiPath = "/v1/status" | "/v1/version";

export function buildApiUrl(origin: string, path: ApiPath): string {
  return `${origin.replace(/\/$/, "")}${path}`;
}

export type FetchFn = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get: (name: string) => string | null };
  json: () => Promise<unknown>;
}>;

export async function fetchJson<T>(fetchFn: FetchFn, url: string): Promise<T> {
  const res = await fetchFn(url);
  if (!res.ok) {
    throw new Error(`Greenfield API request failed: ${res.status} ${url}`);
  }
  return (await res.json()) as T;
}

// --- Greenfield envelope -------------------------------------------------

export interface GreenfieldErrorDetails {
  action?: string;
  maxAgeSeconds?: number;
  message?: string;
  retryAfterSeconds?: number;
  retryAfter?: string;
  challengeID?: string;
  recipient?: string;
  expiresAt?: string;
  [key: string]: unknown;
}

export interface GreenfieldEnvelope<T> {
  ok: boolean;
  data?: T | null;
  error?: {
    code: string;
    message?: string;
    details?: GreenfieldErrorDetails;
    fieldErrors?: Record<string, string>;
    requestId?: string;
    retryable?: boolean;
  } | null;
  meta?: { requestId?: string; serverTime?: string };
}

function asEnvelope(value: unknown): GreenfieldEnvelope<unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.ok !== "boolean") return null;
  return value as GreenfieldEnvelope<unknown>;
}

/** Seconds from a Retry-After header value ("<n>" or an HTTP date). */
function retryAfterHeaderSeconds(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number.parseInt(value, 10);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, Math.round((date - Date.now()) / 1000));
  return undefined;
}

/** Greenfield's per-route 429 carries the wait in several places; prefer the
 *  Retry-After header, then details.retryAfterSeconds, then the legacy
 *  details.retryAfter string ("<n> seconds"). Mirrors the iOS client. */
function retryAfterSeconds(
  headers: { get: (name: string) => string | null } | undefined,
  details: GreenfieldErrorDetails | undefined,
): number | undefined {
  const fromHeader = retryAfterHeaderSeconds(headers?.get("Retry-After"));
  if (fromHeader !== undefined) return fromHeader;
  if (typeof details?.retryAfterSeconds === "number") return Math.max(1, details.retryAfterSeconds);
  if (typeof details?.retryAfter === "string") {
    const match = details.retryAfter.match(/(\d+)/);
    if (match) return Math.max(1, Number.parseInt(match[1], 10));
  }
  return undefined;
}

// --- Errors ---------------------------------------------------------------

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;
  readonly challengeId?: string;
  readonly recipient?: string;
  readonly expiresAt?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    options: {
      retryable?: boolean;
      requestId?: string;
      retryAfterSeconds?: number;
      challengeId?: string;
      recipient?: string;
      expiresAt?: string;
    } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.requestId = options.requestId;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.challengeId = options.challengeId;
    this.recipient = options.recipient;
    this.expiresAt = options.expiresAt;
  }

  get isRateLimited(): boolean {
    return this.status === 429 || this.code === "RATE_LIMITED" || this.code === "TOO_MANY_REQUESTS";
  }

  get isUnauthenticated(): boolean {
    return this.status === 401 || this.code === "UNAUTHENTICATED";
  }
}

function errorFromResponse(
  status: number,
  headers: { get: (name: string) => string | null } | undefined,
  body: unknown,
  url: string,
): ApiError {
  const envelope = asEnvelope(body);
  const code =
    envelope?.error?.code ?? (status === 429 ? "RATE_LIMITED" : "REQUEST_FAILED");
  const fieldMessage =
    envelope?.error?.fieldErrors?.password ?? envelope?.error?.fieldErrors?.code;
  const message =
    fieldMessage ??
    envelope?.error?.message ??
    envelope?.error?.details?.message ??
    `Greenfield API request failed: ${status} ${url}`;
  const details = envelope?.error?.details;
  return new ApiError(status, code, message, {
    retryable: envelope?.error?.retryable ?? (status >= 500 || status === 429),
    requestId: envelope?.error?.requestId ?? envelope?.meta?.requestId,
    retryAfterSeconds: retryAfterSeconds(headers, details),
    challengeId: details?.challengeID,
    recipient: details?.recipient,
    expiresAt: details?.expiresAt,
  });
}

/** One request against the Greenfield envelope: 2xx + ok + data returns the
 *  data; anything else throws an ApiError carrying the server's code. */
export async function requestJson<T>(
  fetchFn: FetchFn,
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<T> {
  let res: Awaited<ReturnType<FetchFn>>;
  try {
    res = await fetchFn(url, init);
  } catch (error) {
    // A fetch that throws is a connectivity failure, not a server answer.
    throw new ApiError(0, "NETWORK_ERROR", "We couldn't reach Modula. Check your connection and try again.", {
      retryable: true,
    });
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const envelope = asEnvelope(body);
  if (!res.ok || !envelope || envelope.ok !== true) {
    throw errorFromResponse(res.status, res.headers, body, url);
  }
  if (envelope.data == null) {
    throw new ApiError(res.status, "REQUEST_FAILED", `Greenfield API request failed: ${res.status} ${url}`);
  }
  return envelope.data as T;
}

// --- Auth types (mirror the iOS GreenfieldClient) --------------------------

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
}

export interface GreenfieldAccount {
  accountId: string;
  primaryHandle: string;
  status: string;
  email?: string | null;
  displayName?: string | null;
}

export interface PasswordResetResult {
  requested: boolean;
}

/** Access token valid when more than 30s of life remain (iOS rule). */
export function isAccessTokenValid(tokens: SessionTokens, skewSeconds = 30): boolean {
  const expires = Date.parse(tokens.accessExpiresAt);
  if (!Number.isFinite(expires)) return false;
  return (expires - Date.now()) / 1000 > skewSeconds;
}

/** Refresh token valid while its expiry is in the future (iOS rule). */
export function isRefreshTokenValid(tokens: SessionTokens): boolean {
  const expires = Date.parse(tokens.refreshExpiresAt);
  if (!Number.isFinite(expires)) return false;
  return expires > Date.now();
}

function defaultFetch(): FetchFn {
  const impl = (globalThis as { fetch?: unknown }).fetch;
  if (typeof impl !== "function") {
    throw new Error("No fetch implementation available");
  }
  return impl as FetchFn;
}

export function createApiClient(origin: string = GREENFIELD_API_ORIGIN, fetchFn: FetchFn = defaultFetch()) {
  const url = (path: string): string => `${origin.replace(/\/$/, "")}${path}`;
  const jsonHeaders = { "Content-Type": "application/json", Accept: "application/json" };

  return {
    origin,
    statusUrl: buildApiUrl(origin, "/v1/status"),
    versionUrl: buildApiUrl(origin, "/v1/version"),

    getStatus: () => fetchJson<unknown>(fetchFn, url("/v1/status")),
    getVersion: () => fetchJson<unknown>(fetchFn, url("/v1/version")),

    /** POST /v1/sessions { email, password } → SessionTokens. Then call
     *  getMe with the access token, exactly like the iOS client. */
    signIn: (email: string, password: string): Promise<SessionTokens> =>
      requestJson<SessionTokens>(fetchFn, url("/v1/sessions"), {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ email, password }),
      }),

    /** POST /v1/sessions/refresh { refreshToken } → fresh SessionTokens.
     *  Refresh tokens are single-use with rotation. */
    refreshSession: (refreshToken: string): Promise<SessionTokens> =>
      requestJson<SessionTokens>(fetchFn, url("/v1/sessions/refresh"), {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ refreshToken }),
      }),

    /** GET /v1/accounts/me with a Bearer token → the account. */
    getMe: (accessToken: string): Promise<GreenfieldAccount> =>
      requestJson<GreenfieldAccount>(fetchFn, url("/v1/accounts/me"), {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
      }),

    /** DELETE /v1/sessions/current — revokes the server session. */
    signOut: (accessToken: string): Promise<unknown> =>
      requestJson<unknown>(fetchFn, url("/v1/sessions/current"), {
        method: "DELETE",
        headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
      }),

    /** POST /v1/accounts/forgot-password { email } → { requested }. */
    requestPasswordReset: (email: string): Promise<PasswordResetResult> =>
      requestJson<PasswordResetResult>(fetchFn, url("/v1/accounts/forgot-password"), {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ email }),
      }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
