// Hostile-message tests for the RNW iframe host. The iframe is untrusted:
// every test here is something contribution JavaScript might try, plus the
// honest paths that must keep working. No network — the shell fetch is a
// stub, and the bearer it sees must never appear in a reply.
import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { BridgeSession, parseRecordsRequest, type SettingsStorage } from "../packages/rn-host/src/bridge";
import { createShellBackend } from "../packages/rn-host/src/backend";
import { CONTRIBUTION_ROOT, LIMITS, NATIVE_RN_MEDIA_TYPE, RUNTIME_PINS, WEB_RN_MEDIA_TYPE } from "../packages/rn-host/src/contract";
import {
  SANDBOX,
  contributionContentSecurityPolicy,
  validateContributionUrl,
} from "../packages/rn-host/src/iframe-host";
import type { FetchFn } from "../packages/api-client/src/client";

const TOKEN = "a".repeat(64);
const GRANTS = [
  "diagnostics.ready", "diagnostics.dataReady", "diagnostics.fail",
  "navigation.open", "settings.own", "surface.close",
  "backend.records.list", "backend.records.get", "backend.records.create",
  "backend.records.update", "backend.records.delete",
];

function memoryStorage(): SettingsStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    read: (k) => map.get(k) ?? null,
    write: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
  };
}

function makeSession(overrides: Partial<ConstructorParameters<typeof BridgeSession>[0]> = {}) {
  const seen: string[] = [];
  const session = new BridgeSession({
    moduleID: "digital.modula.diagnostic",
    collections: ["note"],
    grantedCapabilities: GRANTS,
    accountScope: "account-1",
    signedIn: true,
    environment: { colorScheme: "dark", oled: false, accent: "#2f6fed", reduceMotion: false, textScale: 1 },
    surfaceToken: TOKEN,
    handlers: {
      onNavigate: (route) => (seen.push(JSON.stringify(route)), true),
      settingsStorage: memoryStorage(),
      backend: async (op) => (seen.push(`${op.method} ${op.path}`), { items: [] }),
    },
    ...overrides,
  });
  return { session, seen };
}

const wire = (action: string, params: unknown = {}, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: "0.1.0", moduleID: "digital.modula.diagnostic",
    surfaceToken: TOKEN, action, params, ...extra,
  });
const code = async (reply: Promise<string>) => JSON.parse(await reply).error?.code;

test("honest diagnostics, navigation, settings and close", async () => {
  const { session, seen } = makeSession();
  assert.deepEqual(JSON.parse(await session.handle(wire("diagnostics.ready"))), { ok: true, data: null });
  assert.equal(session.ready, true);
  assert.equal(JSON.parse(await session.handle(wire("navigation.open", { route: "profile", userId: "u1" }))).ok, true);
  assert.deepEqual(seen, ['{"route":"profile","userId":"u1"}']);
  assert.deepEqual(
    JSON.parse(await session.handle(wire("settings.own", { operation: "set", values: { count: 2 } }))).data,
    { count: 2 },
  );
  assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data, { count: 2 });
  // iOS #806 shape exactly: {closed:boolean}, never null. No placement
  // handler in this session, so nothing closed.
  assert.deepEqual(JSON.parse(await session.handle(wire("surface.close"))), { ok: true, data: { closed: false } });
  let closes = 0;
  const closable = makeSession({ handlers: { onClose: () => { closes += 1; } } }).session;
  assert.deepEqual(JSON.parse(await closable.handle(wire("surface.close"))), { ok: true, data: { closed: true } });
  assert.equal(closes, 1);
});

test("envelope is exact: extra keys, wrong version, foreign token/module", async () => {
  const { session } = makeSession();
  assert.equal(await code(session.handle(wire("diagnostics.ready", {}, { sessionID: "native" }))), "REQUEST_DENIED");
  assert.equal(await code(session.handle(wire("diagnostics.ready", {}, { requestId: 1 }))), "REQUEST_DENIED");
  assert.equal(await code(session.handle(wire("diagnostics.ready", {}, { version: "0.2.0" }))), "REQUEST_DENIED");
  assert.equal(await code(session.handle(wire("diagnostics.ready", {}, { surfaceToken: "b".repeat(64) }))), "REQUEST_DENIED");
  assert.equal(await code(session.handle(wire("diagnostics.ready", {}, { moduleID: "digital.modula.finance" }))), "REQUEST_DENIED");
  assert.equal(await code(session.handle("not json")), "REQUEST_DENIED");
  assert.equal(await code(session.handle({ action: "diagnostics.ready" })), "REQUEST_DENIED");
  assert.equal(await code(session.handle(wire("diagnostics.ready", { pad: "x".repeat(300_001) }))), "REQUEST_DENIED");
  assert.equal(await code(session.handle(wire("diagnostics.ready", []))), "REQUEST_DENIED");
});

test("vocabulary is closed and grants are enforced", async () => {
  const { session } = makeSession();
  for (const action of ["fetch", "request", "function.invoke", "finance.overview", "haptics.selection", "clipboard.read"]) {
    assert.equal(await code(session.handle(wire(action))), "UNSUPPORTED_ACTION", action);
  }
  const { session: ungranted } = makeSession({ grantedCapabilities: ["diagnostics.ready"] });
  assert.equal(await code(ungranted.handle(wire("backend.records.list", { collection: "note" }))), "PERMISSION_DENIED");
  assert.equal(await code(ungranted.handle(wire("settings.own", { operation: "get" }))), "PERMISSION_DENIED");
  assert.equal(session.context().userID, null);
});

test("records: shell builds the path, JS cannot smuggle URL, header or collection", async () => {
  const { session, seen } = makeSession();
  const reply = JSON.parse(await session.handle(wire("backend.records.list", { collection: "note", query: "a&limit=9999#x", sort: "title" })));
  assert.equal(reply.ok, true);
  assert.deepEqual(seen, [
    "GET /v1/modules/digital.modula.diagnostic/records/note?limit=50&recordState=active&sort=title&direction=asc&q=a%26limit%3D9999%23x",
  ]);
  for (const params of [
    { collection: "note", url: "https://evil.example" },
    { collection: "note", headers: { Authorization: "x" } },
    { collection: "finance" },
    { collection: "../finance" },
    { collection: "note", limit: 9999 },
    { collection: "note", sort: "ownerId" },
    { collection: "note", cursor: "1;drop" },
    { collection: "note", query: "x".repeat(201) },
  ]) {
    assert.equal(await code(session.handle(wire("backend.records.list", params))), "INVALID_BACKEND_REQUEST", JSON.stringify(params));
  }
  assert.equal(seen.length, 1);
});

test("records shapes mirror ModuleBackendRequest", () => {
  const parse = (a: string, p: Record<string, unknown>) => parseRecordsRequest(a, p, "digital.modula.diagnostic", ["note"]);
  assert.deepEqual(parse("backend.records.create", { collection: "note", data: { title: "t" } }), {
    method: "POST", path: "/v1/modules/digital.modula.diagnostic/records/note", body: { data: { title: "t" } },
  });
  assert.equal(parse("backend.records.update", { collection: "note", recordID: "r1", data: {}, expectedRevision: 1.5 }), null);
  assert.equal(parse("backend.records.update", { collection: "note", recordID: "r1", data: {}, expectedRevision: true }), null);
  assert.equal(parse("backend.records.get", { collection: "note", recordID: "../../me" }), null);
  assert.equal(parse("backend.records.delete", { collection: "note", recordID: "r1", expectedRevision: 0 }), null);
  assert.equal(parse("backend.records.create", { collection: "note", data: [] }), null);
});

test("navigation never takes a URL", async () => {
  const { session } = makeSession();
  for (const params of [
    { route: "https://evil.example" }, { route: "home", url: "https://evil.example" },
    { route: "profile" }, { route: "profile", userId: "a/b" }, { route: "admin" },
  ]) {
    assert.equal(await code(session.handle(wire("navigation.open", params))), "INVALID_ROUTE", JSON.stringify(params));
  }
});

test("settings are namespaced per account and module, and capped", async () => {
  const storage = memoryStorage();
  const handlers = { settingsStorage: storage };
  const a = makeSession({ handlers }).session;
  const b = makeSession({ handlers, accountScope: "account-2" }).session;
  const c = makeSession({ handlers, moduleID: "digital.modula.other" }).session;
  await a.handle(wire("settings.own", { operation: "set", values: { secret: "mine" } }));
  assert.deepEqual(JSON.parse(await b.handle(wire("settings.own", { operation: "get" }))).data, {});
  const cWire = JSON.stringify({ version: "0.1.0", moduleID: "digital.modula.other", surfaceToken: TOKEN, action: "settings.own", params: { operation: "get" } });
  assert.deepEqual(JSON.parse(await c.handle(cWire)).data, {});
  // iOS #806 caps exactly: 65,536 encoded bytes, 64 keys, property names.
  assert.equal(JSON.parse(await a.handle(wire("settings.own", { operation: "set", values: { big: "x".repeat(65_526) } }))).ok, true);
  assert.equal(await code(a.handle(wire("settings.own", { operation: "set", values: { big: "x".repeat(65_527) } }))), "INVALID_PAYLOAD");
  const keys = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i]));
  assert.equal(JSON.parse(await a.handle(wire("settings.own", { operation: "set", values: keys(64) }))).ok, true);
  assert.equal(await code(a.handle(wire("settings.own", { operation: "set", values: keys(65) }))), "INVALID_PAYLOAD");
  for (const values of [{ constructor: 1 }, { prototype: 1 }, { "a.b": 1 }, { "9x": 1 }, { ["__proto__"]: 1 }]) {
    assert.equal(await code(a.handle(wire("settings.own", { operation: "set", values }))), "INVALID_PAYLOAD", JSON.stringify(values));
  }
  // set replaces whole (never merges), clear answers {}, remove is not a word.
  await a.handle(wire("settings.own", { operation: "set", values: { one: 1 } }));
  assert.deepEqual(JSON.parse(await a.handle(wire("settings.own", { operation: "set", values: { two: 2 } }))).data, { two: 2 });
  assert.deepEqual(JSON.parse(await a.handle(wire("settings.own", { operation: "get" }))).data, { two: 2 });
  assert.equal(await code(a.handle(wire("settings.own", { operation: "remove" }))), "INVALID_PAYLOAD");
  assert.deepEqual(JSON.parse(await a.handle(wire("settings.own", { operation: "clear" }))).data, {});
  assert.deepEqual(JSON.parse(await a.handle(wire("settings.own", { operation: "get" }))).data, {});
  assert.equal(await code(a.handle(wire("settings.own", { operation: "get", key: "../other" }))), "INVALID_PAYLOAD");
});

test("quotas: window, in-flight backend, oversize reply", async () => {
  const { session } = makeSession({ limits: { maxRequestsPerWindow: 3 } });
  for (let i = 0; i < 3; i++) await session.handle(wire("diagnostics.ready"));
  assert.equal(await code(session.handle(wire("diagnostics.ready"))), "HOST_RATE_LIMITED");

  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { session: slow } = makeSession({
    limits: { maxInFlightBackend: 2 },
    handlers: { backend: async () => (await gate, { items: [] }) },
  });
  const first = slow.handle(wire("backend.records.list", { collection: "note" }));
  const second = slow.handle(wire("backend.records.list", { collection: "note" }));
  assert.equal(await code(slow.handle(wire("backend.records.list", { collection: "note" }))), "HOST_RATE_LIMITED");
  release();
  assert.equal(JSON.parse(await first).ok, true);
  assert.equal(JSON.parse(await second).ok, true);

  const { session: big } = makeSession({
    limits: { maxReplyBytes: 100 },
    handlers: { backend: async () => ({ blob: "x".repeat(500) }) },
  });
  assert.equal(await code(big.handle(wire("backend.records.list", { collection: "note" }))), "RESPONSE_TOO_LARGE");
});

test("expiry, revocation and account change discard replies", async () => {
  let now = 1_000_000;
  const { session } = makeSession({ now: () => now });
  now += 15 * 60_000;
  assert.equal(await code(session.handle(wire("diagnostics.ready"))), "SESSION_EXPIRED");

  let current = true;
  const { session: changing } = makeSession({
    handlers: {
      isAccountCurrent: () => current,
      backend: async () => ((current = false), { items: ["old account data"] }),
    },
  });
  const reply = await changing.handle(wire("backend.records.list", { collection: "note" }));
  assert.equal(JSON.parse(reply).error.code, "SESSION_REVOKED");
  assert.ok(!reply.includes("old account"));

  const { session: revoked } = makeSession();
  revoked.revoke();
  assert.equal(await code(revoked.handle(wire("diagnostics.ready"))), "SESSION_REVOKED");
});

test("shell backend: bearer stays shell-side, backend text never crosses", async () => {
  const calls: { url: string; init?: { headers?: Record<string, string> } }[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    calls.push({ url, init });
    return url.includes("missing")
      ? { ok: false, status: 404, json: async () => ({ ok: false, error: { code: "X", message: "row 42 in table secrets" } }) }
      : { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  };
  const backend = createShellBackend({ fetchFn, getAccessToken: () => "shell-bearer-token" });
  const { session } = makeSession({ handlers: { backend } });
  const ok = await session.handle(wire("backend.records.list", { collection: "note" }));
  assert.equal(calls[0]?.init?.headers?.["Authorization"], "Bearer shell-bearer-token");
  assert.ok(calls[0]?.url.startsWith("https://api.modula.digital/v1/modules/"));
  assert.ok(!ok.includes("shell-bearer-token") && !ok.includes("api.modula.digital"));

  const missing = createShellBackend({ fetchFn, getAccessToken: () => "t", apiOrigin: "https://missing.example" });
  const { session: s2 } = makeSession({ handlers: { backend: missing } });
  const reply = await s2.handle(wire("backend.records.list", { collection: "note" }));
  assert.equal(JSON.parse(reply).error.code, "BACKEND_NOT_FOUND");
  assert.ok(!reply.includes("secrets"));

  const signedOut = createShellBackend({ fetchFn, getAccessToken: () => null });
  const { session: s3 } = makeSession({ handlers: { backend: signedOut } });
  assert.equal(await code(s3.handle(wire("backend.records.list", { collection: "note" }))), "BACKEND_UNAUTHENTICATED");
});

test("origin isolation: same origin and plain http refuse, CSP closes the network", () => {
  assert.throws(() => validateContributionUrl("https://app.modula.digital/modules/x", "https://app.modula.digital"));
  assert.throws(() => validateContributionUrl("http://modules.example/x", "https://app.modula.digital"));
  assert.throws(() => validateContributionUrl("https://u:p@modules.example/x", "https://app.modula.digital"));
  assert.equal(validateContributionUrl("http://localhost:5174/", "http://localhost:5173").origin, "http://localhost:5174");
  assert.equal(SANDBOX, "allow-scripts allow-same-origin");
  const csp = contributionContentSecurityPolicy("https://app.modula.digital");
  assert.ok(csp.includes("connect-src 'none'"));
  assert.ok(csp.includes("frame-ancestors https://app.modula.digital"));
  assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"));
});

test("one contribution contract: root, native media type, pins", () => {
  assert.equal(CONTRIBUTION_ROOT, "ModulaContributionRoot");
  assert.equal(NATIVE_RN_MEDIA_TYPE, "application/vnd.modula.react-native+javascript");
  assert.equal(WEB_RN_MEDIA_TYPE, "application/vnd.modula.react-native-web+javascript");
  assert.notEqual(WEB_RN_MEDIA_TYPE, NATIVE_RN_MEDIA_TYPE);
  assert.deepEqual(RUNTIME_PINS, { react: "19.2.3", reactNative: "0.87.1", reactNativeWeb: "0.22.0" });
  assert.equal(LIMITS.maxSettingsBytes, 65_536);
  assert.equal(LIMITS.maxSettingsKeys, 64);
  const pkg = JSON.parse(readFileSync(new URL("../apps/rnw-diagnostic/package.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies.react, RUNTIME_PINS.react);
  assert.equal(pkg.dependencies["react-dom"], RUNTIME_PINS.react);
  assert.equal(pkg.dependencies["react-native-web"], RUNTIME_PINS.reactNativeWeb);
  const main = readFileSync(new URL("../apps/rnw-diagnostic/src/main.tsx", import.meta.url), "utf8");
  assert.ok(main.includes("AppRegistry.registerComponent(CONTRIBUTION_ROOT"));
  assert.ok(!main.includes("ModulaModuleRoot"));
});

test("dot-segment IDs never address a record, identity or post", async () => {
  const parse = (a: string, p: Record<string, unknown>) => parseRecordsRequest(a, p, "digital.modula.diagnostic", ["note"]);
  for (const recordID of [".", ".."]) {
    assert.equal(parse("backend.records.get", { collection: "note", recordID }), null, recordID);
    assert.equal(
      parse("backend.records.update", { collection: "note", recordID, data: {}, expectedRevision: 1 }),
      null,
      recordID,
    );
    assert.equal(
      parse("backend.records.delete", { collection: "note", recordID, expectedRevision: 1 }),
      null,
      recordID,
    );
  }
  // An ordinary dotted ID still works; only whole dot segments refuse.
  assert.equal(parse("backend.records.get", { collection: "note", recordID: "a..b" })?.method, "GET");
  const { session, seen } = makeSession();
  for (const params of [
    { route: "profile", userId: "." }, { route: "profile", userId: ".." },
    { route: "post", postId: "." }, { route: "post", postId: ".." },
  ]) {
    assert.equal(await code(session.handle(wire("navigation.open", params))), "INVALID_ROUTE", JSON.stringify(params));
  }
  assert.equal(await code(session.handle(wire("backend.records.get", { collection: "note", recordID: ".." }))), "INVALID_BACKEND_REQUEST");
  assert.deepEqual(seen, []);
});

test("throwing storage and handlers answer one stable error, never hang", async () => {
  const boom = () => { throw new Error("shell detail that must not cross"); };
  const { session: stored } = makeSession({
    handlers: { settingsStorage: { read: boom, write: boom, remove: boom } },
  });
  for (const params of [
    { operation: "get" }, { operation: "set", values: { count: 1 } }, { operation: "clear" },
  ]) {
    const reply = await stored.handle(wire("settings.own", params));
    assert.equal(JSON.parse(reply).error.code, "BACKEND_REQUEST_FAILED", JSON.stringify(params));
    assert.ok(!reply.includes("shell detail"));
  }
  const { session: navigating } = makeSession({ handlers: { onNavigate: boom } });
  assert.equal(await code(navigating.handle(wire("navigation.open", { route: "home" }))), "BACKEND_REQUEST_FAILED");
  const { session: readying } = makeSession({ handlers: { onReady: boom } });
  assert.equal(await code(readying.handle(wire("diagnostics.ready"))), "BACKEND_REQUEST_FAILED");
  assert.equal(readying.ready, false);
  const { session: closing } = makeSession({ handlers: { onClose: boom } });
  assert.equal(await code(closing.handle(wire("surface.close"))), "BACKEND_REQUEST_FAILED");
  const { session: failing } = makeSession({ handlers: { onDataReady: boom, onFail: boom } });
  assert.equal(await code(failing.handle(wire("diagnostics.dataReady"))), "BACKEND_REQUEST_FAILED");
  assert.equal(await code(failing.handle(wire("diagnostics.fail"))), "BACKEND_REQUEST_FAILED");
});
