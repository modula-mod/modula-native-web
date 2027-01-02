import test from "node:test";
import assert from "node:assert/strict";
import { createApiClient, type FetchFn, type SessionTokens } from "../packages/api-client/src/client";
import { SessionManager } from "../apps/web/src/lib/session-manager";
import {
  parseStoredSession,
  persistentTokenStorage,
  SESSION_STORAGE_KEY,
  webStorageTokenStorage,
  type WebStorageLike,
} from "../apps/web/src/lib/session-storage";

// No network and no browser: the manager talks to an ApiClient built on a
// stub fetch, and storage is an in-memory Web Storage fake. A "reload" is
// a brand-new SessionManager over the same fake backing store.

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

function errorEnvelope(code: string, message: string) {
  return {
    ok: false,
    data: null,
    error: { code, message, details: undefined, requestId: "req-test", retryable: false },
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
}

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
    };
  };
}

function fakeWebStorage(): WebStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function managerWith(
  routes: Record<string, (call: Call) => StubResponse>,
  backing: WebStorageLike,
): { manager: SessionManager; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = routingFetch(routes, calls);
  const client = createApiClient("https://api.modula.digital", fetchImpl);
  const manager = new SessionManager(client, webStorageTokenStorage(backing));
  manager.fetchImpl = fetchImpl;
  return { manager, calls };
}

test("save then load round-trips exactly the session shape", () => {
  const backing = fakeWebStorage();
  const storage = webStorageTokenStorage(backing);
  const tokens = makeTokens();
  storage.save(tokens);
  assert.deepEqual(storage.load(), tokens);
  const raw = backing.map.get(SESSION_STORAGE_KEY);
  assert.ok(raw);
  assert.deepEqual(JSON.parse(raw as string), tokens);
});

test("save persists only the five known fields", () => {
  const backing = fakeWebStorage();
  const storage = webStorageTokenStorage(backing);
  const withExtra = { ...makeTokens(), password: "never-persist-this" } as SessionTokens;
  storage.save(withExtra);
  const raw = backing.map.get(SESSION_STORAGE_KEY) as string;
  assert.equal(raw.includes("never-persist-this"), false);
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), [
    "accessExpiresAt",
    "accessToken",
    "refreshExpiresAt",
    "refreshToken",
    "sessionId",
  ]);
});

test("restore on load: a fresh manager over the same storage restores the session", async () => {
  const backing = fakeWebStorage();
  webStorageTokenStorage(backing).save(makeTokens());
  // Simulated reload: new manager, same backing store.
  const { manager, calls } = managerWith(
    { "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }) },
    backing,
  );
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-in");
  assert.deepEqual(manager.snapshot.account, ACCOUNT);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.auth, "Bearer " + "access-1");
});

test("restore rotates an expired access token and storage holds the rotated pair", async () => {
  const backing = fakeWebStorage();
  webStorageTokenStorage(backing).save(
    makeTokens({ accessExpiresAt: new Date(Date.now() - 1000).toISOString() }),
  );
  const fresh = makeTokens({ accessToken: "access-2", refreshToken: "refresh-2", sessionId: "session-1" });
  const { manager, calls } = managerWith(
    {
      "/v1/sessions/refresh": (call) => {
        assert.equal(call.body, JSON.stringify({ refreshToken: "refresh-1" }));
        return { status: 200, body: envelope(fresh) };
      },
      "/v1/accounts/me": (call) => {
        assert.equal(call.auth, "Bearer " + "access-2");
        return { status: 200, body: envelope(ACCOUNT) };
      },
    },
    backing,
  );
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-in");
  assert.equal(calls[0]?.url, "https://api.modula.digital/v1/sessions/refresh");
  const stored = webStorageTokenStorage(backing).load();
  assert.equal(stored?.accessToken, "access-2");
  assert.equal(stored?.refreshToken, "refresh-2");
  const raw = backing.map.get(SESSION_STORAGE_KEY) as string;
  assert.equal(raw.includes("refresh-1"), false);
});

test("a definitive refresh failure clears storage and ends signed out", async () => {
  const backing = fakeWebStorage();
  webStorageTokenStorage(backing).save(
    makeTokens({ accessExpiresAt: new Date(Date.now() - 1000).toISOString() }),
  );
  const { manager } = managerWith(
    {
      "/v1/sessions/refresh": () => ({
        status: 401,
        body: errorEnvelope("UNAUTHENTICATED", "Refresh token revoked"),
      }),
    },
    backing,
  );
  await manager.restore();
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(manager.snapshot.error, "Your session ended. Sign in again to continue.");
  assert.equal(backing.map.has(SESSION_STORAGE_KEY), false);
  assert.equal(webStorageTokenStorage(backing).load(), null);
});

test("sign-out clears the persisted session", async () => {
  const backing = fakeWebStorage();
  const { manager } = managerWith(
    {
      "/v1/sessions": () => ({ status: 200, body: envelope(makeTokens()) }),
      "/v1/accounts/me": () => ({ status: 200, body: envelope(ACCOUNT) }),
      "/v1/sessions/current": () => ({ status: 200, body: envelope({}) }),
    },
    backing,
  );
  assert.equal(await manager.signIn("muse@modula.digital", "hunter2-hunter2"), true);
  assert.equal(backing.map.has(SESSION_STORAGE_KEY), true);
  await manager.signOut();
  assert.equal(manager.snapshot.status, "signed-out");
  assert.equal(backing.map.has(SESSION_STORAGE_KEY), false);
});

const MALFORMED: Array<[string, string]> = [
  ["not JSON", "{accessToken:"],
  ["a JSON string", JSON.stringify("just-a-string")],
  ["a JSON array", JSON.stringify(["access-1"])],
  ["an empty object", JSON.stringify({})],
  ["a missing refresh token", JSON.stringify({ accessToken: "a", sessionId: "s", accessExpiresAt: new Date().toISOString(), refreshExpiresAt: new Date().toISOString() })],
  ["a numeric access token", JSON.stringify({ ...makeTokens(), accessToken: 42 })],
  ["an empty refresh token", JSON.stringify({ ...makeTokens(), refreshToken: "" })],
  ["an unparseable access expiry", JSON.stringify({ ...makeTokens(), accessExpiresAt: "not-a-date" })],
  ["a null session id", JSON.stringify({ ...makeTokens(), sessionId: null })],
];

for (const [label, raw] of MALFORMED) {
  test("malformed stored data is refused and cleared: " + label, async () => {
    const backing = fakeWebStorage();
    backing.setItem(SESSION_STORAGE_KEY, raw);
    const storage = webStorageTokenStorage(backing);
    assert.equal(storage.load(), null);
    assert.equal(backing.map.has(SESSION_STORAGE_KEY), false);
    // And a restore over that store makes no network call at all.
    const { manager, calls } = managerWith({}, backing);
    backing.setItem(SESSION_STORAGE_KEY, raw);
    await manager.restore();
    assert.equal(manager.snapshot.status, "signed-out");
    assert.equal(calls.length, 0);
    assert.equal(backing.map.has(SESSION_STORAGE_KEY), false);
  });
}

test("parseStoredSession drops unknown fields instead of carrying them", () => {
  const tokens = makeTokens();
  const parsed = parseStoredSession({ ...tokens, admin: true, nested: { x: 1 } });
  assert.deepEqual(parsed, tokens);
});

test("storage that throws is refused, never fatal", () => {
  const throwing: WebStorageLike = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  const storage = webStorageTokenStorage(throwing);
  assert.equal(storage.load(), null);
  assert.doesNotThrow(() => storage.save(makeTokens()));
  assert.doesNotThrow(() => storage.clear());
});

test("persistentTokenStorage falls back to memory outside a browser", () => {
  // Node has no sessionStorage: the fallback keeps tokens in memory only.
  const storage = persistentTokenStorage();
  assert.equal(storage.load(), null);
  const tokens = makeTokens();
  storage.save(tokens);
  assert.deepEqual(storage.load(), tokens);
  storage.clear();
  assert.equal(storage.load(), null);
});
