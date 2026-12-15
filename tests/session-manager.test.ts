import test from "node:test";
import assert from "node:assert/strict";
import { createApiClient, type FetchFn, type SessionTokens } from "../packages/api-client/src/client";
import {
  memoryTokenStorage,
  SessionManager,
  type TokenStorage,
} from "../apps/web/src/lib/session-manager";
import { INVALID_CREDENTIALS_MESSAGE } from "../apps/web/src/lib/auth-errors";

// No network: the manager talks to an ApiClient built on a stub fetch, and
// its arbitrary-path fetch is stubbed too.

function makeTokens(over: Partial<SessionTokens> = {}): SessionTokens {
  return {
    accessToken: "access-1",
    refreshToken: "refresh-1",
    sessionId: "session-1",
    accessExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    refreshExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    ...over,
  };
}

const ACCOUNT = {
  accountId: "01a21f4a-dff0-7c9f-9a48-d9a24327850f",
  primaryHandle: "muse",
  status: "active",
  email: "muse@modula.digital",
  displayName: "Muse",
};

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

interface Call {
  url: string;
  method?: string;
  auth?: string;
  body?: string;
}

interface StubResponse {
  status: number;
  body: unknown;
  blob?: Blob;
}

/** A stub fetch that routes by path and records every call. */
function routingFetch(
  routes: Record<string, (call: Call) => StubResponse>,
  calls: Call[],
): FetchFn {
  return async (url, init) => {
    const call: Call = {
      url,
      method: init?.method ?? "GET",
      auth: init?.headers?.Authorization,
      body: init?.body,
    };
    calls.push(call);
    const path = new URL(url).pathname;
    const route = routes[path];
    if (!route) return { ok: false, status: 404, json: async () => errorEnvelope("NOT_FOUND", "No such route") };
    const res = route(call);
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      json: async () => res.body,
      blob: async () => res.blob ?? new Blob([]),
    };
  };
}

function managerWith(
  routes: Record<string, (call: Call) => StubResponse>,
  storage: TokenStorage = memoryTokenStorage(),
): { manager: SessionManager; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = routingFetch(routes, calls);
  const client = createApiClient("https://api.modula.digital", fetchImpl);
  const manager = new SessionManager(client, storage);
  manager.fetchImpl = fetchImpl;
  return { manager, calls };
}

test("restore with no saved tokens stays signed out", async () => {
  const { manager, calls } = managerWith({});
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(calls.length, 0);
});

test("restore with a valid access token revalidates the account", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  const { manager, calls } = managerWith(
    { "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }) },
    storage,
  );
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-in");
  assert.deepEqual(manager.snapshot.account, ACCOUNT);
  assert.equal(calls[0]?.url, "https://api.modula.digital/v1/accounts/me");
  assert.equal(calls[0]?.auth, "Bearer access-1");
});

test("restore refreshes an expired access token and rotates", async () => {
  const storage = memoryTokenStorage();
  storage.save(
    makeTokens({ accessExpiresAt: new Date(Date.now() - 1000).toISOString() }),
  );
  const fresh = makeTokens({ accessToken: "access-2", refreshToken: "refresh-2" });
  const { manager } = managerWith(
    {
      "/v1/sessions/refresh": () => ({ status: 200, body: envelope(fresh) }),
      "/v1/accounts/me": (call) => {
        assert.equal(call.auth, "Bearer access-2");
        return { status: 200, body: envelope(ACCOUNT) };
      },
    },
    storage,
  );
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-in");
  assert.equal(storage.load()?.accessToken, "access-2");
});

test("restore with an expired refresh token ends signed out and clears storage", async () => {
  const storage = memoryTokenStorage();
  storage.save(
    makeTokens({
      accessExpiresAt: new Date(Date.now() - 1000).toISOString(),
      refreshExpiresAt: new Date(Date.now() - 1000).toISOString(),
    }),
  );
  const { manager } = managerWith({}, storage);
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(storage.load(), null);
  assert.equal(manager.snapshot.error, "Your session ended. Sign in again to continue.");
});

test("restore on a network error keeps the saved tokens and reports offline", async () => {
  const storage = memoryTokenStorage();
  const saved = makeTokens();
  storage.save(saved);
  const { manager } = managerWith(
    {
      "/v1/accounts/me": () => {
        throw new Error("fetch failed");
      },
    },
    storage,
  );
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(
    manager.snapshot.error,
    "We couldn't reach Modula. Check your connection and try again.",
  );
  assert.deepEqual(storage.load(), saved);
  // Once connectivity returns, the kept tokens still restore the session.
  const { manager: retry } = managerWith(
    { "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }) },
    storage,
  );
  await retry.restore();
  assert.equal(retry.snapshot.status, "signed-in");
  assert.deepEqual(retry.snapshot.account, ACCOUNT);
});

test("signIn saves tokens and adopts the account", async () => {
  const storage = memoryTokenStorage();
  const { manager, calls } = managerWith(
    {
      "/v1/sessions": (call) => {
        assert.equal(
          call.body,
          JSON.stringify({ email: "muse@modula.digital", password: "hunter2-hunter2" }),
        );
        return { status: 200, body: envelope(makeTokens()) };
      },
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
    },
    storage,
  );
  assert.equal(await manager.signIn("muse@modula.digital", "hunter2-hunter2"), true);
  assert.equal(manager.snapshot.status, "signed-in");
  assert.equal(storage.load()?.accessToken, "access-1");
  assert.equal(calls.length, 2);
});

test("signIn with wrong credentials stays signed out with the iOS message", async () => {
  const { manager } = managerWith({
    "/v1/sessions": () => ({
      status: 401,
      body: errorEnvelope("INVALID_CREDENTIALS", "Invalid credentials"),
    }),
  });
  assert.equal(await manager.signIn("muse@modula.digital", "wrong-password"), false);
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(manager.snapshot.error, INVALID_CREDENTIALS_MESSAGE);
});

test("a 429 rate-limits sign-in until the wait passes", async () => {
  const { manager } = managerWith({
    "/v1/sessions": () => ({
      status: 429,
      body: errorEnvelope("RATE_LIMITED", "Too many attempts", { retryAfterSeconds: 30 }),
    }),
  });
  assert.equal(await manager.signIn("muse@modula.digital", "hunter2-hunter2"), false);
  assert.ok(manager.rateLimitWait() > 0 && manager.rateLimitWait() <= 30);
  assert.equal(await manager.signIn("muse@modula.digital", "hunter2-hunter2"), false);
});

test("concurrent authed calls share one refresh", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens({ accessExpiresAt: new Date(Date.now() - 1000).toISOString() }));
  let refreshCalls = 0;
  const { manager } = managerWith(
    {
      "/v1/sessions/refresh": () => {
        refreshCalls += 1;
        return { status: 200, body: envelope(makeTokens({ accessToken: "access-2" })) };
      },
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/status": () => ({ status: 200, body: envelope({ status: "operational" }) }),
    },
    storage,
  );
  await manager.restore();
  assert.equal(refreshCalls, 1);
  const [a, b] = await Promise.all([
    manager.authedFetch("/v1/status"),
    manager.authedFetch("/v1/status"),
  ]);
  assert.deepEqual(a, { status: "operational" });
  assert.deepEqual(b, { status: "operational" });
  assert.equal(refreshCalls, 1);
});

test("step-up challenges keep the session and never replay a write", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  let attempts = 0;
  const { manager } = managerWith({
    "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
    "/v1/admin/developer/accounts/lookup": () => {
      attempts++;
      return { status: 401, body: errorEnvelope("STEP_UP_REQUIRED", "Confirm your identity") };
    },
  }, storage);
  await manager.restore();
  await assert.rejects(manager.authedFetch("/v1/admin/developer/accounts/lookup", { method: "POST" }), { code: "STEP_UP_REQUIRED" });
  assert.equal(attempts, 1);
  assert.equal(manager.snapshot.status, "signed-in");
});

test("authedFetch retries once after a 401 refresh", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  let meCalls = 0;
  const { manager } = managerWith(
    {
      "/v1/sessions/refresh": () => ({
        status: 200,
        body: envelope(makeTokens({ accessToken: "access-2", refreshToken: "refresh-2" })),
      }),
      "/v1/accounts/me": () => {
        meCalls += 1;
        // Call 1 is restore()'s revalidation; call 2 is the authedFetch
        // hitting an expired token; call 3 is the retry after refresh.
        if (meCalls === 2) {
          return { status: 401, body: errorEnvelope("UNAUTHENTICATED", "Token expired") };
        }
        return { status: 200, body: envelope(ACCOUNT) };
      },
    },
    storage,
  );
  await manager.restore();
  const account = await manager.authedFetch("/v1/accounts/me");
  assert.deepEqual(account, ACCOUNT);
  assert.equal(meCalls, 3);
});

test("authedFetch ends the session when refresh cannot recover it", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  let meCalls = 0;
  const { manager } = managerWith(
    {
      "/v1/sessions/refresh": () => ({
        status: 401,
        body: errorEnvelope("UNAUTHENTICATED", "Refresh token revoked"),
      }),
      "/v1/accounts/me": () => {
        meCalls += 1;
        if (meCalls === 1) return { status: 200, body: envelope(ACCOUNT) };
        return { status: 401, body: errorEnvelope("UNAUTHENTICATED", "Token expired") };
      },
    },
    storage,
  );
  await manager.restore();
  await assert.rejects(manager.authedFetch("/v1/accounts/me"));
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(storage.load(), null);
});

test("signOut revokes server-side and clears locally", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  const { manager, calls } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/sessions/current": (call) => {
        assert.equal(call.method, "DELETE");
        return { status: 200, body: envelope({ revoked: true }) };
      },
    },
    storage,
  );
  await manager.restore();
  await manager.signOut();
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(storage.load(), null);
  assert.equal(manager.snapshot.error, null);
  assert.ok(calls.some((c) => c.url.endsWith("/v1/sessions/current")));
});

test("signOut still clears locally when revocation never confirms", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  const { manager } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/sessions/current": () => ({ status: 500, body: errorEnvelope("REQUEST_FAILED", "Boom") }),
    },
    storage,
  );
  await manager.restore();
  await manager.signOut();
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(storage.load(), null);
  assert.equal(manager.snapshot.error, "Signed out locally. Server revocation could not be confirmed.");
});

test("requestPasswordReset returns true on success, false with an error on failure", async () => {
  const ok = managerWith({
    "/v1/accounts/forgot-password": () => ({ status: 200, body: envelope({ requested: true }) }),
  });
  assert.equal(await ok.manager.requestPasswordReset("muse@modula.digital"), true);

  const bad = managerWith({
    "/v1/accounts/forgot-password": () => ({
      status: 400,
      body: errorEnvelope("VALIDATION_FAILED", "Email required"),
    }),
  });
  assert.equal(await bad.manager.requestPasswordReset(""), false);
  assert.equal(bad.manager.snapshot.error, "Email required");
});

test("authedJson is the typed path over authedFetch", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  const { manager } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/me/moliboo/genesis": () => ({
        status: 200,
        body: envelope({ registryId: "MLB-GEN-1", name: "Pip" }),
      }),
    },
    storage,
  );
  await manager.restore();
  const moliboo = await manager.authedJson<{ registryId: string; name: string }>(
    "/v1/me/moliboo/genesis",
  );
  assert.deepEqual(moliboo, { registryId: "MLB-GEN-1", name: "Pip" });
});

// --- 2026-12-15 overhaul: transient refresh, expired sign-out, media ------

test("signOut with an expired access token refreshes first, then revokes with the fresh bearer", async () => {
  const storage = memoryTokenStorage();
  const saved = makeTokens();
  storage.save(saved);
  const { manager, calls } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/sessions/refresh": () => ({
        status: 200,
        body: envelope(makeTokens({ accessToken: "access-2", refreshToken: "refresh-2" })),
      }),
      "/v1/sessions/current": (call) => {
        assert.equal(call.method, "DELETE");
        assert.equal(call.auth, "Bearer access-2");
        return { status: 200, body: envelope({ revoked: true }) };
      },
    },
    storage,
  );
  await manager.restore();
  // Time passes: the access token expires while the refresh token lives on.
  saved.accessExpiresAt = new Date(Date.now() - 1000).toISOString();
  await manager.signOut();
  const paths = calls.map((c) => new URL(c.url).pathname);
  assert.ok(paths.indexOf("/v1/sessions/refresh") < paths.indexOf("/v1/sessions/current"));
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(storage.load(), null);
  assert.equal(manager.snapshot.error, null);
});

test("signOut clears locally with an honest message when the pre-revoke refresh fails transiently", async () => {
  const storage = memoryTokenStorage();
  const saved = makeTokens();
  storage.save(saved);
  const { manager, calls } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/sessions/refresh": () => {
        throw new Error("fetch failed");
      },
    },
    storage,
  );
  await manager.restore();
  saved.accessExpiresAt = new Date(Date.now() - 1000).toISOString();
  await manager.signOut();
  // No revoke was attempted with the dead access token, and the message
  // does not claim the server confirmed anything.
  assert.ok(!calls.some((c) => c.url.endsWith("/v1/sessions/current")));
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(storage.load(), null);
  assert.equal(manager.snapshot.error, "Signed out locally. Server revocation could not be confirmed.");
});

for (const [name, refresh] of [
  ["a network error", () => { throw new Error("fetch failed"); }],
  ["a 5xx", () => ({ status: 503, body: errorEnvelope("REQUEST_FAILED", "Boom") })],
  ["a 429", () => ({ status: 429, body: errorEnvelope("RATE_LIMITED", "Slow down", { retryAfterSeconds: 5 }) })],
] as const) {
  test(`transient refresh failure (${name}) keeps the tokens and the session`, async () => {
    const storage = memoryTokenStorage();
    const saved = makeTokens();
    storage.save(saved);
    let refreshCalls = 0;
    const { manager } = managerWith(
      {
        "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
        "/v1/sessions/refresh": () => {
          refreshCalls += 1;
          return refresh();
        },
      },
      storage,
    );
    await manager.restore();
    saved.accessExpiresAt = new Date(Date.now() - 1000).toISOString();
    await assert.rejects(manager.authedFetch("/v1/accounts/me"));
    // Exactly one refresh attempt inside this call. A later call may
    // present the same single-use token again — safe, because either it
    // never rotated (the session is rescued) or nothing usable remains
    // (the reuse becomes a clean definitive 401). See refreshTokens.
    assert.equal(refreshCalls, 1);
    assert.equal(manager.snapshot.status, "signed-in");
    assert.deepEqual(storage.load(), saved);
  });
}

test("restore keeps the saved tokens when the refresh itself fails transiently", async () => {
  const storage = memoryTokenStorage();
  const saved = makeTokens({ accessExpiresAt: new Date(Date.now() - 1000).toISOString() });
  storage.save(saved);
  const { manager } = managerWith(
    {
      "/v1/sessions/refresh": () => ({ status: 500, body: errorEnvelope("REQUEST_FAILED", "Boom") }),
    },
    storage,
  );
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(manager.snapshot.error, "Modula is temporarily unavailable. Try again shortly.");
  assert.deepEqual(storage.load(), saved);
});

test("a definitive 401 refresh rejection clears the tokens and ends the session", async () => {
  const storage = memoryTokenStorage();
  const saved = makeTokens();
  storage.save(saved);
  const { manager } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/sessions/refresh": () => ({
        status: 401,
        body: errorEnvelope("UNAUTHENTICATED", "Refresh token revoked"),
      }),
    },
    storage,
  );
  await manager.restore();
  saved.accessExpiresAt = new Date(Date.now() - 1000).toISOString();
  await assert.rejects(manager.authedFetch("/v1/accounts/me"), { code: "UNAUTHENTICATED" });
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(storage.load(), null);
});

test("authedBlob sends the bearer to the API origin and returns only the blob", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  const { manager, calls } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/media/photo-1": (call) => {
        assert.equal(call.auth, "Bearer access-1");
        return { status: 200, body: null, blob: new Blob(["pixels"], { type: "image/jpeg" }) };
      },
    },
    storage,
  );
  await manager.restore();
  // Relative path and absolute API URL both resolve to the API origin.
  assert.equal(await (await manager.authedBlob("/v1/media/photo-1")).text(), "pixels");
  assert.equal(
    await (await manager.authedBlob("https://api.modula.digital/v1/media/photo-1")).text(),
    "pixels",
  );
  assert.ok(calls.filter((c) => c.url.includes("/v1/media/")).every((c) => c.url.startsWith("https://api.modula.digital/")));
});

test("authedBlob refuses every other origin before any request is made", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  const { manager, calls } = managerWith(
    { "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }) },
    storage,
  );
  await manager.restore();
  const before = calls.length;
  for (const url of [
    "https://example.com/v1/media/photo-1",
    "//example.com/v1/media/photo-1",
    "https://api.modula.digital.example.com/v1/media/photo-1",
    "https://api.modula.digital@example.com/v1/media/photo-1",
    "http://api.modula.digital/v1/media/photo-1",
  ]) {
    await assert.rejects(manager.authedBlob(url), { code: "MEDIA_ORIGIN_NOT_ALLOWED" });
  }
  assert.equal(calls.length, before);
});

test("authedBlob refreshes and retries exactly once after a 401", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  let mediaCalls = 0;
  let refreshCalls = 0;
  const { manager } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/sessions/refresh": () => {
        refreshCalls += 1;
        return { status: 200, body: envelope(makeTokens({ accessToken: "access-2", refreshToken: "refresh-2" })) };
      },
      "/v1/media/photo-1": (call) => {
        mediaCalls += 1;
        if (mediaCalls === 1) {
          return { status: 401, body: errorEnvelope("UNAUTHENTICATED", "Token expired") };
        }
        assert.equal(call.auth, "Bearer access-2");
        return { status: 200, body: null, blob: new Blob(["pixels"]) };
      },
    },
    storage,
  );
  await manager.restore();
  assert.equal(await (await manager.authedBlob("/v1/media/photo-1")).text(), "pixels");
  assert.equal(mediaCalls, 2);
  assert.equal(refreshCalls, 1);
});

test("authedBlob surfaces a second 401 instead of retrying again, and throws ApiError on other failures", async () => {
  const storage = memoryTokenStorage();
  storage.save(makeTokens());
  let mediaCalls = 0;
  let refreshCalls = 0;
  const { manager } = managerWith(
    {
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/sessions/refresh": () => {
        refreshCalls += 1;
        return { status: 200, body: envelope(makeTokens({ accessToken: "access-2", refreshToken: "refresh-2" })) };
      },
      "/v1/media/photo-1": () => {
        mediaCalls += 1;
        return { status: 401, body: errorEnvelope("UNAUTHENTICATED", "Nope") };
      },
      "/v1/media/missing": () => ({ status: 404, body: errorEnvelope("NOT_FOUND", "No such media") }),
    },
    storage,
  );
  await manager.restore();
  await assert.rejects(manager.authedBlob("/v1/media/photo-1"), { code: "UNAUTHENTICATED", status: 401 });
  assert.equal(mediaCalls, 2);
  assert.equal(refreshCalls, 1);
  await assert.rejects(manager.authedBlob("/v1/media/missing"), { code: "NOT_FOUND", status: 404 });
});
