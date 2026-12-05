import test from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  createApiClient,
  isAccessTokenValid,
  isRefreshTokenValid,
  requestJson,
  type FetchFn,
  type SessionTokens,
} from "../packages/api-client/src/client";

// No network in unit tests: the API client takes its fetch implementation
// as a parameter; these tests inject a stub.

function envelope<T>(data: T) {
  return { ok: true, data, error: null, meta: { requestId: "req-test" } };
}

function errorEnvelope(code: string, message: string, details?: Record<string, unknown>) {
  return {
    ok: false,
    data: null,
    error: { code, message, details, requestId: "req-test", retryable: false },
    meta: { requestId: "req-test" },
  };
}

function stubFetch(
  handler: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    ok: boolean;
    status: number;
    headers?: { get: (name: string) => string | null };
    body: unknown;
  },
): FetchFn {
  return async (url, init) => {
    const res = handler(url, init);
    return { ok: res.ok, status: res.status, headers: res.headers, json: async () => res.body };
  };
}

const TOKENS: SessionTokens = {
  accessToken: "access-1",
  refreshToken: "refresh-1",
  sessionId: "session-1",
  accessExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  refreshExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
};

const ACCOUNT = {
  accountId: "01a21f4a-dff0-7c9f-9a48-d9a24327850f",
  primaryHandle: "muse",
  status: "active",
  email: "muse@modula.digital",
  displayName: "Muse",
};

test("requestJson returns envelope data on 2xx + ok", async () => {
  const data = await requestJson<{ status: string }>(
    stubFetch(() => ({ ok: true, status: 200, body: envelope({ status: "operational" }) })),
    "https://api.modula.digital/v1/status",
  );
  assert.deepEqual(data, { status: "operational" });
});

test("requestJson throws ApiError with the server code on ok:false", async () => {
  await assert.rejects(
    requestJson(
      stubFetch(() => ({
        ok: false,
        status: 401,
        body: errorEnvelope("INVALID_CREDENTIALS", "Invalid credentials"),
      })),
      "https://api.modula.digital/v1/sessions",
      { method: "POST", body: "{}" },
    ),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 401);
      assert.equal(error.code, "INVALID_CREDENTIALS");
      assert.equal(error.message, "Invalid credentials");
      assert.equal(error.requestId, "req-test");
      assert.equal(error.isUnauthenticated, true);
      return true;
    },
  );
});

test("requestJson surfaces a 429 with retryAfter from details", async () => {
  await assert.rejects(
    requestJson(
      stubFetch(() => ({
        ok: false,
        status: 429,
        body: errorEnvelope("RATE_LIMITED", "Too many attempts", { retryAfterSeconds: 42 }),
      })),
      "https://api.modula.digital/v1/sessions",
      { method: "POST", body: "{}" },
    ),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.isRateLimited, true);
      assert.equal(error.retryAfterSeconds, 42);
      return true;
    },
  );
});

test("requestJson prefers the Retry-After header over details", async () => {
  await assert.rejects(
    requestJson(
      stubFetch(() => ({
        ok: false,
        status: 429,
        headers: { get: (name: string) => (name === "Retry-After" ? "17" : null) },
        body: errorEnvelope("RATE_LIMITED", "Too many attempts", { retryAfterSeconds: 99 }),
      })),
      "https://api.modula.digital/v1/sessions",
      { method: "POST", body: "{}" },
    ),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.retryAfterSeconds, 17);
      return true;
    },
  );
});

test("requestJson throws NETWORK_ERROR when fetch throws", async () => {
  await assert.rejects(
    requestJson(
      async () => {
        throw new Error("fetch failed");
      },
      "https://api.modula.digital/v1/status",
    ),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, "NETWORK_ERROR");
      assert.equal(error.retryable, true);
      return true;
    },
  );
});

test("signIn posts email + password and returns tokens", async () => {
  const seen: {
    url?: string;
    init?: { method?: string; headers?: Record<string, string>; body?: string };
  } = {};
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch((url, init) => {
      seen.url = url;
      seen.init = init;
      return { ok: true, status: 200, body: envelope(TOKENS) };
    }),
  );
  const tokens = await client.signIn("muse@modula.digital", "hunter2-hunter2");
  assert.deepEqual(tokens, TOKENS);
  assert.equal(seen.url, "https://api.modula.digital/v1/sessions");
  assert.equal(seen.init?.method, "POST");
  assert.equal(
    seen.init?.body,
    JSON.stringify({ email: "muse@modula.digital", password: "hunter2-hunter2" }),
  );
});

test("refreshSession posts the refresh token", async () => {
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch((url, init) => {
      assert.equal(url, "https://api.modula.digital/v1/sessions/refresh");
      assert.equal(init?.body, JSON.stringify({ refreshToken: "refresh-1" }));
      return { ok: true, status: 200, body: envelope({ ...TOKENS, accessToken: "access-2" }) };
    }),
  );
  const tokens = await client.refreshSession("refresh-1");
  assert.equal(tokens.accessToken, "access-2");
});

test("getMe sends the Bearer token and returns the account", async () => {
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch((url, init) => {
      assert.equal(url, "https://api.modula.digital/v1/accounts/me");
      assert.equal(init?.headers?.Authorization, "Bearer access-1");
      return { ok: true, status: 200, body: envelope(ACCOUNT) };
    }),
  );
  const account = await client.getMe("access-1");
  assert.deepEqual(account, ACCOUNT);
});

test("signOut deletes the current session with the Bearer token", async () => {
  const seen: { url?: string; method?: string } = {};
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch((url, init) => {
      seen.url = url;
      seen.method = init?.method;
      return { ok: true, status: 200, body: envelope({ revoked: true }) };
    }),
  );
  await client.signOut("access-1");
  assert.equal(seen.url, "https://api.modula.digital/v1/sessions/current");
  assert.equal(seen.method, "DELETE");
});

test("requestPasswordReset posts the email", async () => {
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch((url, init) => {
      assert.equal(url, "https://api.modula.digital/v1/accounts/forgot-password");
      assert.equal(init?.body, JSON.stringify({ email: "muse@modula.digital" }));
      return { ok: true, status: 200, body: envelope({ requested: true }) };
    }),
  );
  const result = await client.requestPasswordReset("muse@modula.digital");
  assert.deepEqual(result, { requested: true });
});

test("token validity follows the iOS rules (access >30s, refresh >0s)", () => {
  assert.equal(isAccessTokenValid(TOKENS), true);
  assert.equal(isRefreshTokenValid(TOKENS), true);
  assert.equal(
    isAccessTokenValid({ ...TOKENS, accessExpiresAt: new Date(Date.now() + 10 * 1000).toISOString() }),
    false,
  );
  assert.equal(
    isRefreshTokenValid({ ...TOKENS, refreshExpiresAt: new Date(Date.now() - 1000).toISOString() }),
    false,
  );
  assert.equal(isAccessTokenValid({ ...TOKENS, accessExpiresAt: "not-a-date" }), false);
});
