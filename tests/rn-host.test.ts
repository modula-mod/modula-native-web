// Hostile-message tests for the RNW iframe host. The iframe is untrusted:
// every test here is something contribution JavaScript might try, plus the
// honest paths that must keep working. No network — the shell fetch is a
// stub, and the bearer it sees must never appear in a reply.
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { BackendFailure, BridgeSession, parseRecordsRequest, type SettingsStorage } from "../packages/rn-host/src/bridge";
import { createShellBackend } from "../packages/rn-host/src/backend";
import { BRIDGE_V1_ACTIONS, CONTRIBUTION_ROOT, ERROR_MESSAGES, LIMITS, NATIVE_RN_MEDIA_TYPE, RUNTIME_PINS, WEB_RN_MEDIA_TYPE, errorWire, replyWire } from "../packages/rn-host/src/contract";
import { HostError, connectToHost } from "../packages/rn-host/src/client";
import { parseBridgeV1Request, sanitizedForJavaScript } from "../packages/rn-host/src/bridge-v1";
import {
  SANDBOX,
  contributionContentSecurityPolicy,
  mountContribution,
  validateContributionUrl,
  webShareHandler,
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
  for (const action of ["fetch", "request", "finance.overview", "haptics.selection", "haptics.confirmation", "clipboard.read", "media.recordImage"]) {
    assert.equal(await code(session.handle(wire(action))), "UNSUPPORTED_ACTION", action);
  }
  // Bridge v1 is supported now, but this session was never granted it.
  assert.equal(await code(session.handle(wire("function.invoke", { functionId: "create-daily", functionVersion: "1.0.0", input: {} }))), "PERMISSION_DENIED");
  assert.equal(await code(session.handle(wire("records.query", { collection: "note" }))), "PERMISSION_DENIED");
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
  // The CSP origin is one canonical shell origin, never caller text in a
  // header: a default port canonicalises, loopback http stays available
  // for development, and anything that would add a source or a directive
  // to frame-ancestors refuses whole.
  assert.ok(
    contributionContentSecurityPolicy("https://app.modula.digital:443/").endsWith(
      "frame-ancestors https://app.modula.digital",
    ),
  );
  assert.ok(
    contributionContentSecurityPolicy("http://localhost:5173").endsWith(
      "frame-ancestors http://localhost:5173",
    ),
  );
  // Hostname validation keeps legitimate canonical forms: punycode and a
  // bracketed loopback literal with its port.
  assert.ok(
    contributionContentSecurityPolicy("https://bücher.example").endsWith(
      "frame-ancestors https://xn--bcher-kva.example",
    ),
  );
  assert.ok(
    contributionContentSecurityPolicy("http://[::1]:5173").endsWith("frame-ancestors http://[::1]:5173"),
  );
  for (const bad of [
    "*",
    // A wildcard inside an otherwise valid https URL: URL parsing accepts
    // the asterisk, but in CSP it would match many hosts, not one shell.
    "https://*.modula.digital",
    "https://app.*.digital",
    "https://*",
    "https://app'.modula.digital",
    'https://app".modula.digital',
    "'self'",
    "https:",
    "https://app.modula.digital https://evil.example",
    "https://app.modula.digital; script-src *",
    "https://app.modula.digital\r\nX-Injected: 1",
    "https://u:p@app.modula.digital",
    "https://app.modula.digital/shell",
    "https://app.modula.digital/?x=1",
    "https://app.modula.digital/#x",
    "http://app.modula.digital",
    "ws://app.modula.digital",
    "data:text/html,x",
    "",
  ]) {
    assert.throws(() => contributionContentSecurityPolicy(bad), JSON.stringify(bad));
  }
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

const V1 = ["records.query", "function.invoke", "surface.resizeRequest", "share.host", "diagnostics.log"];
const v1Context = {
  moduleID: "digital.modula.diagnostic",
  collections: ["note", "chapter"],
  newMutationID: () => "mutation-1",
};
const v1Session = (overrides: Partial<ConstructorParameters<typeof BridgeSession>[0]> = {}) =>
  makeSession({
    collections: ["note", "chapter"],
    grantedCapabilities: [...GRANTS, ...V1],
    ...overrides,
  });

test("module id paths use the exact iOS modulePath rule, shell-resolved only", async () => {
  const paths = (moduleID: string) => {
    const query = parseBridgeV1Request("records.query", { collection: "note" }, { ...v1Context, moduleID });
    const invoke = parseBridgeV1Request(
      "function.invoke",
      { functionId: "create-daily", functionVersion: "1.0.0", input: {} },
      { ...v1Context, moduleID },
    );
    return [
      parseRecordsRequest("backend.records.list", { collection: "note" }, moduleID, ["note"])?.path,
      query?.action === "records.query" ? query.operation.path : undefined,
      invoke?.action === "function.invoke" ? invoke.operation.path : undefined,
    ];
  };
  // 2 is the regex minimum; 121 and 128 are the manifest ids the old
  // 120-character validID refused although iOS accepts them. The accepted
  // charset is unreserved, so strict percent-encoding keeps it exact.
  for (const length of [2, 121, 128]) {
    const moduleID = length === 2 ? "a1" : `a.${"b".repeat(length - 4)}-1`;
    assert.equal(moduleID.length, length);
    const built = paths(moduleID);
    assert.ok(built.every((path) => path?.startsWith(`/v1/modules/${moduleID}/`)), `${length}: ${built}`);
  }
  for (const moduleID of [
    "a",
    `a${"b".repeat(128)}`,
    "Digital.modula.notes",
    "digital.modula_notes",
    "digital:modula.notes",
    "1digital.modula.notes",
    ".",
    "..",
    ".digital.modula.notes",
    "-digital.modula.notes",
    "digital/../notes",
    "digital%2fnotes",
  ]) {
    assert.deepEqual(paths(moduleID), [undefined, undefined, undefined], moduleID);
  }
  // The longer allowance is not iframe-reachable: a session resolved for
  // one 128-character module refuses an envelope naming another valid one
  // before any backend path is built.
  const own = `a.${"b".repeat(124)}-1`;
  const other = `a.${"c".repeat(124)}-1`;
  const { session, seen } = v1Session({ moduleID: own });
  assert.equal(JSON.parse(await session.handle(wire("records.query", { collection: "note" }, { moduleID: own }))).ok, true);
  assert.equal(await code(session.handle(wire("records.query", { collection: "note" }, { moduleID: other }))), "REQUEST_DENIED");
  assert.equal(seen.length, 1);
});

test("shared rn-bridge-v1 vectors run through the real TypeScript validator", () => {
  const vectors = JSON.parse(
    readFileSync(new URL("../packages/rn-host/test-vectors/rn-bridge-v1.json", import.meta.url), "utf8"),
  );
  // The same file Swift runs in RNContributionHostTests, byte for byte:
  // the action list is this host's v1 vocabulary, every valid case
  // parses, every invalid case is refused whole.
  assert.deepEqual(vectors.actions, [...BRIDGE_V1_ACTIONS]);
  for (const { action, params } of vectors.valid) {
    assert.notEqual(parseBridgeV1Request(action, params, v1Context), null, `valid ${action}`);
  }
  for (const { action, params } of vectors.invalid) {
    assert.equal(parseBridgeV1Request(action, params, v1Context), null, `invalid ${action} ${JSON.stringify(params)}`);
  }
});

test("records.query: governed path, shell-built, never a wider query", () => {
  const parse = (params: Record<string, unknown>) => parseBridgeV1Request("records.query", params, v1Context);
  const operation = (params: Record<string, unknown>) => {
    const request = parse(params);
    return request?.action === "records.query" ? request.operation : null;
  };
  assert.deepEqual(
    operation({
      collection: "chapter", limit: 20, sort: "episode", direction: "asc",
      filters: { storyId: "story-1", published: true }, mediaRoles: ["poster"],
    }),
    {
      method: "GET",
      path: "/v1/modules/digital.modula.diagnostic/records/chapter?limit=20&recordState=active&sort=episode&direction=asc&mediaRoles=poster&filter.published=true&filter.storyId=%22story-1%22",
      body: null,
    },
  );
  // No sort named is still a governed extension, so filters and limit
  // can never be silently ignored by a legacy path.
  assert.equal(
    operation({ collection: "note", limit: 5, filters: { folder: "a&limit=9999" } })?.path,
    "/v1/modules/digital.modula.diagnostic/records/note?limit=5&recordState=active&sort=updatedAt&direction=desc&filter.folder=%22a%26limit%3D9999%22",
  );
  assert.equal(
    operation({ collection: "chapter", continueWatching: true, mediaRoles: ["poster", "cover"] })?.path,
    "/v1/modules/digital.modula.diagnostic/records/chapter?limit=100&recordState=active&mediaRoles=poster%2Ccover&continueWatching=true",
  );
  for (const params of [
    { collection: "finance" },
    { collection: "note", filters: { storyId: { routeParam: "storyId" } } },
    { collection: "note", filters: { tags: ["a"] } },
    { collection: "note", filters: Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`f${i}`, i])) },
    { collection: "note", filters: { constructor: 1 } },
    { collection: "note", filters: { title: "x".repeat(501) } },
    { collection: "note", sort: "a.b" },
    { collection: "note", direction: "sideways" },
    { collection: "note", limit: 0 }, { collection: "note", limit: 101 },
    { collection: "note", limit: 1.5 }, { collection: "note", limit: true },
    { collection: "note", recordState: "all" },
    { collection: "note", mediaRoles: [] },
    { collection: "note", mediaRoles: ["poster", "poster"] },
    { collection: "note", mediaRoles: ["Poster"] },
    { collection: "note", continueWatching: true },
    { collection: "note", continueWatching: false, mediaRoles: ["poster"] },
    { collection: "note", continueWatching: true, mediaRoles: ["poster"], sort: "episode" },
    { collection: "note", cursor: "1;drop" },
    { collection: "note", query: "a\nb" },
    { collection: "note", headers: { Authorization: "x" } },
  ]) {
    assert.equal(parse(params), null, JSON.stringify(params));
  }
  // A collection the manifest names but the record-type rule refuses.
  assert.equal(
    parseBridgeV1Request("records.query", { collection: "Note" }, { ...v1Context, collections: ["Note"] }),
    null,
  );
});

test("records.query mediaRoles and continueWatching fail closed at every bound", () => {
  const parse = (params: Record<string, unknown>) => parseBridgeV1Request("records.query", params, v1Context);
  const operation = (params: Record<string, unknown>) => {
    const request = parse(params);
    return request?.action === "records.query" ? request.operation : null;
  };
  // The declared bounds themselves stay valid: four roles, a 32
  // character role, digits and hyphens after the first letter, order
  // preserved exactly as declared.
  assert.equal(
    operation({ collection: "chapter", mediaRoles: ["cover-2", "a".repeat(32), "poster", "still"] })?.path,
    "/v1/modules/digital.modula.diagnostic/records/chapter?limit=100&recordState=active&sort=updatedAt&direction=desc&mediaRoles=cover-2%2C" +
      "a".repeat(32) + "%2Cposter%2Cstill",
  );
  // Continue watching carries no sort or direction of its own: newest
  // progress first is the server's to make.
  const watching = operation({ collection: "chapter", continueWatching: true, mediaRoles: ["poster"] })?.path;
  assert.ok(watching?.includes("mediaRoles=poster&continueWatching=true"));
  assert.ok(!watching?.includes("sort=") && !watching?.includes("direction="));
  for (const params of [
    { collection: "note", mediaRoles: "poster" },
    { collection: "note", mediaRoles: null },
    { collection: "note", mediaRoles: { 0: "poster", length: 1 } },
    { collection: "note", mediaRoles: [null] },
    { collection: "note", mediaRoles: [1] },
    { collection: "note", mediaRoles: [true] },
    { collection: "note", mediaRoles: [["poster"]] },
    { collection: "note", mediaRoles: [""] },
    { collection: "note", mediaRoles: ["1poster"] },
    { collection: "note", mediaRoles: ["-poster"] },
    { collection: "note", mediaRoles: ["a".repeat(33)] },
    { collection: "note", mediaRoles: ["a", "b", "c", "d", "e"] },
    { collection: "note", mediaRoles: ["poster", "cover", "poster"] },
    // One role can never smuggle a second role or another parameter.
    { collection: "note", mediaRoles: ["poster,cover"] },
    { collection: "note", mediaRoles: ["poster&limit=9999"] },
    { collection: "note", mediaRoles: ["poster/cover"] },
    { collection: "note", mediaRoles: ["poster cover"] },
    { collection: "note", continueWatching: "true", mediaRoles: ["poster"] },
    { collection: "note", continueWatching: 1, mediaRoles: ["poster"] },
    { collection: "note", continueWatching: null, mediaRoles: ["poster"] },
    { collection: "note", continueWatching: true, mediaRoles: [] },
    { collection: "note", continueWatching: true, mediaRoles: ["Poster"] },
    { collection: "note", continueWatching: true, mediaRoles: ["poster"], direction: "asc" },
  ]) {
    assert.equal(parse(params), null, JSON.stringify(params));
  }
  // every() skips holes: a sparse array must not join into an empty
  // role, with or without continue watching, and a stray property is
  // not the declared shape. The JSON wire turns a hole into null, but
  // this exported validator is the one validator and holds on its own.
  const sparse: unknown[] = [];
  sparse.length = 2;
  sparse[1] = "poster";
  assert.equal(parse({ collection: "note", mediaRoles: sparse }), null);
  assert.equal(parse({ collection: "note", mediaRoles: sparse, continueWatching: true }), null);
  const stray: string[] & { extra?: string } = ["poster"];
  stray.extra = "cover";
  assert.equal(parse({ collection: "note", mediaRoles: stray }), null);
  // A key count alone can be compensated: one hole plus one stray
  // enumerable property has exactly length keys. Every prototype-ish
  // or non-canonical stray key must still refuse the whole query,
  // with and without continue watching, never emit an empty role.
  for (const strayKey of [
    "extra", "__proto__", "constructor", "prototype", "-1", "01",
    "1.0", " 1", "length2", "toString",
  ]) {
    const compensated: unknown[] = [];
    compensated.length = 2;
    compensated[1] = "poster";
    Object.defineProperty(compensated, strayKey, { value: "cover", enumerable: true });
    assert.equal(Object.keys(compensated).length, compensated.length, strayKey);
    assert.equal(parse({ collection: "note", mediaRoles: compensated }), null, strayKey);
    assert.equal(
      parse({ collection: "note", mediaRoles: compensated, continueWatching: true }),
      null,
      strayKey,
    );
  }
  const compensatedFour: unknown[] = [];
  compensatedFour.length = 4;
  compensatedFour[1] = "a";
  compensatedFour[2] = "b";
  compensatedFour[3] = "c";
  Object.defineProperty(compensatedFour, "extra", { value: "cover", enumerable: true });
  assert.equal(parse({ collection: "note", mediaRoles: compensatedFour }), null);
  assert.equal(
    parse({ collection: "note", mediaRoles: compensatedFour, continueWatching: true }),
    null,
  );
  const compensatedTwice: unknown[] = [];
  compensatedTwice.length = 4;
  compensatedTwice[2] = "poster";
  compensatedTwice[3] = "cover";
  Object.defineProperty(compensatedTwice, "extra", { value: "still", enumerable: true });
  Object.defineProperty(compensatedTwice, "01", { value: "still", enumerable: true });
  assert.equal(parse({ collection: "note", mediaRoles: compensatedTwice }), null);
  // Exact canonical indices leave legitimate arrays alone, frozen or not.
  assert.notEqual(
    parse({ collection: "note", mediaRoles: Object.freeze(["poster", "cover-2"]) }),
    null,
  );
});

test("records.query replies strip governed media ids and URLs", async () => {
  assert.deepEqual(
    sanitizedForJavaScript({
      items: [{
        id: "r1",
        media: [{ assetId: "a1", bindingId: "b1", url: "https://x.example/bytes", role: "poster", width: 10 }],
      }],
    }),
    { items: [{ id: "r1", media: [{ role: "poster", width: 10 }] }] },
  );
  const { session } = v1Session({
    handlers: { backend: async () => ({ items: [{ media: [{ assetId: "a1", role: "poster" }] }] }) },
  });
  const reply = await session.handle(wire("records.query", { collection: "chapter", mediaRoles: ["poster"] }));
  assert.equal(JSON.parse(reply).ok, true);
  assert.ok(!reply.includes("a1"));
  // No shell backend is a refusal, never a local fake database.
  const { session: bare } = v1Session({ handlers: {} });
  assert.equal(await code(bare.handle(wire("records.query", { collection: "note" }))), "INVALID_BACKEND_REQUEST");
  assert.equal(await code(bare.handle(wire("records.query", { collection: "note", url: "https://evil.example" }))), "INVALID_BACKEND_REQUEST");
});

test("function.invoke: governed id, host mutation, completed output only", async () => {
  const parse = (params: Record<string, unknown>) => parseBridgeV1Request("function.invoke", params, v1Context);
  const request = parse({ functionId: "create-daily", functionVersion: "1.0.0+build.1", input: { date: "2026-12-16" } });
  assert.deepEqual(request?.action === "function.invoke" ? request.operation : null, {
    method: "POST",
    path: "/v1/modules/digital.modula.diagnostic/functions/create-daily/1.0.0%2Bbuild.1/invoke",
    body: { input: { date: "2026-12-16" }, mutationId: "mutation-1" },
  });
  assert.notEqual(
    parse({ functionId: "digital.modula.diagnostic.function.create-daily", functionVersion: "1.0.0", input: {} }),
    null,
  );
  for (const params of [
    { functionId: "digital.modula.finance.function.pay", functionVersion: "1.0.0", input: {} },
    { functionId: "../admin", functionVersion: "1.0.0", input: {} },
    { functionId: "create-daily", functionVersion: "1.0", input: {} },
    { functionId: "create-daily", functionVersion: "1.0.0", input: {}, mutationId: "js-chosen" },
    { functionId: "create-daily", functionVersion: "1.0.0", input: { "a.b": 1 } },
    { functionId: "create-daily", functionVersion: "1.0.0", input: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, i])) },
  ]) {
    assert.equal(parse(params), null, JSON.stringify(params));
  }

  const bodies: unknown[] = [];
  let answer: unknown = { status: "completed", output: { noteId: "n1" } };
  const { session } = v1Session({
    handlers: { backend: async (op) => (bodies.push(op.body), answer) },
  });
  const invoke = () => session.handle(wire("function.invoke", { functionId: "create-daily", functionVersion: "1.0.0", input: {} }));
  assert.deepEqual(JSON.parse(await invoke()).data, { noteId: "n1" });
  // The mutation id is the host's, a fresh UUID per attempt.
  await invoke();
  const ids = bodies.map((b) => (b as { mutationId: string }).mutationId);
  assert.ok(ids.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)));
  assert.notEqual(ids[0], ids[1]);
  for (const value of [{ status: "dispatched" }, { status: "completed" }, { status: "failed" }, null, "done"]) {
    answer = value;
    assert.equal(await code(invoke()), "BACKEND_REQUEST_FAILED", JSON.stringify(value));
  }
  answer = { status: "completed", output: null };
  assert.deepEqual(JSON.parse(await invoke()), { ok: true, data: null });
});

test("resize, share and log answer honestly, with their own quotas", async () => {
  const logs: string[] = [];
  // Quotas run before validation, as on iOS, so this session lifts the
  // share cap to reach the refusals; the caps themselves are tested below.
  const { session } = v1Session({
    limits: { maxSharePerWindow: 30 },
    handlers: {
      onResizeRequest: (height) => Math.min(height, 400),
      onShare: async () => true,
      onLog: (level, entry) => void logs.push(`${level} ${entry}`),
    },
  });
  assert.deepEqual(JSON.parse(await session.handle(wire("surface.resizeRequest", { height: 900 }))).data, { height: 400 });
  assert.deepEqual(JSON.parse(await session.handle(wire("share.host", { text: "  A note  " }))).data, { presented: true });
  assert.deepEqual(JSON.parse(await session.handle(wire("diagnostics.log", { level: "warning", code: "cache.miss" }))), { ok: true, data: null });
  assert.deepEqual(logs, ["warning cache.miss"]);
  for (const [action, params] of [
    ["surface.resizeRequest", { height: 79 }],
    ["surface.resizeRequest", { height: 1_201 }],
    ["share.host", { text: "   " }],
    ["share.host", { text: "x".repeat(2_001) }],
    ["share.host", { text: "a\u0000b" }],
    ["diagnostics.log", { level: "debug", code: "x" }],
    ["diagnostics.log", { level: "info", code: "Cache.Miss" }],
  ] as const) {
    assert.equal(await code(session.handle(wire(action, params))), "INVALID_PAYLOAD", action);
  }

  // No placement and no share sheet: null and false, never an echo.
  const { session: bare } = v1Session({ handlers: { onLog: () => {} } });
  assert.deepEqual(JSON.parse(await bare.handle(wire("surface.resizeRequest", { height: 320 }))).data, { height: null });
  assert.deepEqual(JSON.parse(await bare.handle(wire("share.host", { text: "A note" }))).data, { presented: false });

  // 240 requests is a terrible share-sheet budget: iOS caps share at 3
  // and log at 30 inside the window, and a refusal counts nothing else.
  assert.equal(LIMITS.maxSharePerWindow, 3);
  assert.equal(LIMITS.maxLogPerWindow, 30);
  const { session: capped } = v1Session({
    limits: { maxLogPerWindow: 2 },
    handlers: { onShare: () => true, onLog: () => {} },
  });
  for (let i = 0; i < 3; i++) assert.equal(JSON.parse(await capped.handle(wire("share.host", { text: "x" }))).ok, true);
  assert.equal(await code(capped.handle(wire("share.host", { text: "x" }))), "HOST_RATE_LIMITED");
  for (let i = 0; i < 2; i++) await capped.handle(wire("diagnostics.log", { level: "info", code: "tick" }));
  assert.equal(await code(capped.handle(wire("diagnostics.log", { level: "info", code: "tick" }))), "HOST_RATE_LIMITED");
  assert.equal(JSON.parse(await capped.handle(wire("diagnostics.ready"))).ok, true);
});

test("web share: absent or refused is false, a cancelled sheet was presented", async () => {
  assert.equal(await webShareHandler(undefined)("x"), false);
  assert.equal(await webShareHandler(async () => {})("x"), true);
  const abort = new Error("cancelled");
  abort.name = "AbortError";
  assert.equal(await webShareHandler(async () => { throw abort; })("x"), true);
  assert.equal(await webShareHandler(async () => { throw new Error("no gesture"); })("x"), false);
  const seen: unknown[] = [];
  await webShareHandler(async (data) => void seen.push(data))("A note");
  assert.deepEqual(seen, [{ text: "A note" }]);
});

test("bridge v1 backend actions hold in-flight slots and discard stale replies", async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { session } = v1Session({
    limits: { maxInFlightBackend: 1 },
    handlers: { backend: async () => (await gate, { items: [] }) },
  });
  const first = session.handle(wire("records.query", { collection: "note" }));
  assert.equal(
    await code(session.handle(wire("function.invoke", { functionId: "create-daily", functionVersion: "1.0.0", input: {} }))),
    "HOST_RATE_LIMITED",
  );
  release();
  assert.equal(JSON.parse(await first).ok, true);

  let current = true;
  const { session: changing } = v1Session({
    handlers: {
      isAccountCurrent: () => current,
      backend: async () => ((current = false), { items: ["old account data"] }),
    },
  });
  const reply = await changing.handle(wire("records.query", { collection: "note" }));
  assert.equal(JSON.parse(reply).error.code, "SESSION_REVOKED");
  assert.ok(!reply.includes("old account"));

  // Haptics stay unsupported even when a manifest somehow grants them:
  // there is no web haptic engine to answer with.
  const { session: buzzing } = makeSession({
    grantedCapabilities: [...GRANTS, "haptics.selection", "haptics.confirmation"],
  });
  assert.equal(await code(buzzing.handle(wire("haptics.selection"))), "UNSUPPORTED_ACTION");
  assert.equal(await code(buzzing.handle(wire("haptics.confirmation"))), "UNSUPPORTED_ACTION");
});

test("client replies fail closed unless they are an exact host wire", async () => {
  // The real client path, not a copy of its parser: a stub shell window
  // sends the context, then answers each request on the transferred
  // MessagePort with whatever reply the test names.
  let listener: ((event: unknown) => void) | undefined;
  let reply: unknown;
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (_wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(reply);
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: { colorScheme: "dark", oled: false, accent: "#2f6fed", reduceMotion: false, textScale: 1 },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const request = (value: unknown) => {
      reply = value;
      return host.request("diagnostics.ready");
    };

    // Every legitimate wire survives exactly, falsy and empty data included,
    // and every error code with its fixed host text.
    for (const data of [null, false, 0, "", [], {}, { items: [1] }]) {
      assert.deepEqual(await request(replyWire(data)), data);
    }
    for (const errorCode of Object.keys(ERROR_MESSAGES) as (keyof typeof ERROR_MESSAGES)[]) {
      await assert.rejects(request(errorWire(errorCode)), (error: unknown) =>
        error instanceof HostError && error.code === errorCode && error.message === ERROR_MESSAGES[errorCode],
      );
    }

    // Anything else rejects once as unreadable — never a throw inside
    // onmessage (JSON null used to leave the promise unsettled), never a
    // loose acceptance, never backend text dressed as a host error.
    const denied = ERROR_MESSAGES.REQUEST_DENIED;
    const malformed: unknown[] = [
      undefined, null, 42, true, { ok: true, data: null }, [replyWire()],
      "", "not json", "{", "null", "[]", "42", "true", '"text"',
      ...[
        {},
        { data: null },
        { ok: "true", data: null },
        { ok: 1, data: null },
        { ok: null, data: null },
        { ok: true },
        { ok: true, data: null, extra: 1 },
        { ok: true, data: null, error: { code: "REQUEST_DENIED", message: denied } },
        { ok: false },
        { ok: false, error: null },
        { ok: false, error: "denied" },
        { ok: false, error: [] },
        { ok: false, error: {} },
        { ok: false, error: { message: denied } },
        { ok: false, error: { code: "REQUEST_DENIED" } },
        { ok: false, error: { code: 42, message: denied } },
        { ok: false, error: { code: "NOT_A_CODE", message: denied } },
        { ok: false, error: { code: "toString", message: denied } },
        { ok: false, error: { code: "REQUEST_DENIED", message: 42 } },
        { ok: false, error: { code: "REQUEST_DENIED", message: "row 42 in table secrets" } },
        { ok: false, error: { code: "REQUEST_DENIED", message: denied, extra: 1 } },
        { ok: false, error: { code: "REQUEST_DENIED", message: denied }, data: null },
      ].map((value) => JSON.stringify(value)),
    ];
    for (const value of malformed) {
      await assert.rejects(request(value), (error: unknown) =>
        error instanceof HostError &&
        error.code === "ENCODING_FAILED" &&
        error.message === "The host reply could not be read.",
      );
    }
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("client context fails closed unless it is an exact session context", async () => {
  // The real connectToHost path, not a copy of its parser: a stub shell
  // window delivers each message synchronously, so a malformed first
  // message followed by a legitimate one resolves with the legitimate
  // context only if the malformed one neither connected nor pinned the
  // shell origin — no timers, no timing flake.
  let listener: ((event: unknown) => void) | undefined;
  const parent = {
    postMessage: () => {
      throw new Error("this test never sends a request");
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const deliver = async (...messages: unknown[]) => {
      const connecting = connectToHost();
      if (!listener) throw new Error("client never listened for its context");
      const onMessage = listener;
      for (const data of messages) {
        onMessage({ source: parent, origin: "https://shell.example", data });
      }
      return (await connecting).context;
    };
    const message = (context: unknown) => ({ type: "modula.host.context", context });

    // Every context a real BridgeSession sends survives exactly: light and
    // dark, signed in and out, userID null (ungranted) and a granted
    // string, initialPath null, a path and the empty string the session
    // passes through, the module-id bounds, and no format or bounds the
    // contract does not state — a named accent, a zero text scale.
    const legitimate = [
      makeSession().session.context(),
      makeSession({
        signedIn: false,
        environment: { colorScheme: "light", oled: true, accent: "rebeccapurple", reduceMotion: true, textScale: 1.25 },
        initialPath: "/notes/today",
      }).session.context(),
      makeSession({
        grantedCapabilities: [...GRANTS, "identity.userID"],
        userID: "identity:42",
        initialPath: "",
      }).session.context(),
      makeSession({ grantedCapabilities: [...GRANTS, "identity.userID"] }).session.context(),
      makeSession({
        moduleID: "a1",
        environment: { colorScheme: "dark", oled: false, accent: "", reduceMotion: false, textScale: 0 },
      }).session.context(),
      makeSession({ moduleID: `a${"b".repeat(127)}` }).session.context(),
    ];
    for (const context of legitimate) {
      assert.deepEqual(await deliver(message(context)), context);
    }

    // Anything BridgeSession.context() cannot send keeps the client
    // waiting: extra or missing keys at every level (initialPath included
    // — optional in the type, always sent by the session), a module id
    // outside the contract rule, and every field off its contract type.
    const base = () =>
      ({
        surfaceToken: TOKEN,
        moduleID: "digital.modula.diagnostic",
        bridgeVersion: "0.1.0",
        environment: { colorScheme: "dark", oled: false, accent: "#2f6fed", reduceMotion: false, textScale: 1 },
        userID: null,
        signedIn: true,
        initialPath: null,
      }) as Record<string, unknown> & { environment: Record<string, unknown> };
    const withContext = (change: Record<string, unknown>) => message({ ...base(), ...change });
    const withEnvironment = (change: Record<string, unknown>) =>
      message({ ...base(), environment: { ...base().environment, ...change } });
    const without = (value: Record<string, unknown>, key: string) => {
      const copy = { ...value };
      delete copy[key];
      return copy;
    };
    const malformed: unknown[] = [
      undefined, null, 42, "modula.host.context", [],
      { context: base() },
      { type: "modula.host.context" },
      { type: "modula.host.other", context: base() },
      { type: "modula.host.context", context: base(), extra: 1 },
      message(null), message([]), message("context"), message(42),
      withContext({ extra: 1 }),
      ...Object.keys(base()).map((key) => message(without(base(), key))),
      ...["", "a", "Digital.modula", "1digital", "digital_modula", "digital modula", `a${"b".repeat(128)}`, 42, null]
        .map((moduleID) => withContext({ moduleID })),
      ...[undefined, 42, true, {}, []].map((userID) => withContext({ userID })),
      ...[undefined, 42, false, {}, []].map((initialPath) => withContext({ initialPath })),
      withContext({ signedIn: 1 }),
      withContext({ signedIn: "true" }),
      withContext({ bridgeVersion: "0.2.0" }),
      withContext({ surfaceToken: "A".repeat(64) }),
      withContext({ surfaceToken: TOKEN.slice(1) }),
      withContext({ environment: null }),
      withContext({ environment: [] }),
      withContext({ environment: "dark" }),
      withEnvironment({ extra: 1 }),
      ...Object.keys(base().environment).map((key) =>
        message({ ...base(), environment: without(base().environment, key) }),
      ),
      ...["sepia", "LIGHT", "", null, 42].map((colorScheme) => withEnvironment({ colorScheme })),
      ...[1, "false", null].map((oled) => withEnvironment({ oled })),
      ...[0, "true", null].map((reduceMotion) => withEnvironment({ reduceMotion })),
      ...[42, null, true, {}, []].map((accent) => withEnvironment({ accent })),
      ...["1", Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, null, true, {}]
        .map((textScale) => withEnvironment({ textScale })),
    ];
    const sentinel = makeSession({ initialPath: "/still-waiting" }).session.context();
    for (const value of malformed) {
      assert.deepEqual(await deliver(value, message(sentinel)), sentinel);
    }
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("BridgeSession config fails closed at construction, contract shapes only", async () => {
  // Nothing the contract allows is newly refused: a legacy-only
  // collection name, unsupported and identity grants, empty strings
  // where no format is stated, a finite text scale outside any bounds
  // nobody stated, and storage carrying more than the seam.
  const { session, seen } = makeSession({
    collections: ["Note_1.2:3"],
    grantedCapabilities: [...GRANTS, "identity.userID", "haptics.selection"],
    accountScope: "",
    signedIn: false,
    environment: { colorScheme: "light", oled: true, accent: "", reduceMotion: true, textScale: -1 },
    userID: "",
    initialPath: "",
    limits: { maxSharePerWindow: 0, maxLogPerWindow: -1 },
  });
  assert.deepEqual(session.context(), {
    surfaceToken: TOKEN,
    moduleID: "digital.modula.diagnostic",
    bridgeVersion: "0.1.0",
    environment: { colorScheme: "light", oled: true, accent: "", reduceMotion: true, textScale: -1 },
    userID: "",
    signedIn: false,
    initialPath: "",
  });
  assert.equal(JSON.parse(await session.handle(wire("backend.records.list", { collection: "Note_1.2:3" }))).ok, true);
  assert.match(seen[0] ?? "", /records\/Note_1\.2:3\?/);
  assert.equal(await code(session.handle(wire("haptics.selection"))), "UNSUPPORTED_ACTION");
  const bare = makeSession({
    collections: [], grantedCapabilities: [], handlers: {}, surfaceToken: undefined,
    userID: null, initialPath: null,
  }).session;
  assert.match(bare.surfaceToken, /^[0-9a-f]{64}$/);
  assert.equal(bare.context().userID, null);

  // An off-contract shell config throws here, naming the field and not
  // its value, instead of building a session whose context the client
  // refuses until it times out.
  const environment = { colorScheme: "dark", oled: false, accent: "#2f6fed", reduceMotion: false, textScale: 1 };
  const { textScale: _dropped, ...shortEnvironment } = environment;
  const cases: [Record<string, unknown>, string][] = [
    ...["", "a", "Digital.modula", "1digital", 42, null, undefined].map(
      (moduleID) => [{ moduleID }, "moduleID"] as [Record<string, unknown>, string],
    ),
    ...["note", [42], ["a/b"], [".."], [""], new Array(1), null].map(
      (collections) => [{ collections }, "collections"] as [Record<string, unknown>, string],
    ),
    ...["diagnostics.ready", [42], new Array(1), null].map(
      (grantedCapabilities) =>
        [{ grantedCapabilities }, "grantedCapabilities"] as [Record<string, unknown>, string],
    ),
    [{ accountScope: 42 }, "accountScope"],
    [{ accountScope: null }, "accountScope"],
    [{ signedIn: 1 }, "signedIn"],
    [{ signedIn: "true" }, "signedIn"],
    ...[
      null, [], "dark", shortEnvironment, { ...environment, extra: 1 },
      { ...environment, colorScheme: "sepia" }, { ...environment, oled: 1 },
      { ...environment, reduceMotion: null }, { ...environment, accent: 42 },
      { ...environment, textScale: "1" }, { ...environment, textScale: Number.NaN },
      { ...environment, textScale: Number.POSITIVE_INFINITY },
    ].map((value) => [{ environment: value }, "environment"] as [Record<string, unknown>, string]),
    [{ userID: 42 }, "userID"],
    [{ userID: {} }, "userID"],
    [{ initialPath: false }, "initialPath"],
    [{ initialPath: [] }, "initialPath"],
    [{ handlers: null }, "handlers"],
    [{ handlers: [] }, "handlers"],
    [{ handlers: { onReady: true } }, "handlers.onReady"],
    [{ handlers: { backend: "fetch" } }, "handlers.backend"],
    [{ handlers: { isAccountCurrent: null } }, "handlers.isAccountCurrent"],
    [{ handlers: { settingsStorage: {} } }, "handlers.settingsStorage"],
    [
      { handlers: { settingsStorage: { read: () => null, write: () => {} } } },
      "handlers.settingsStorage",
    ],
    [{ surfaceToken: null }, "surfaceToken"],
    [{ surfaceToken: "A".repeat(64) }, "surfaceToken"],
    [{ surfaceToken: TOKEN.slice(1) }, "surfaceToken"],
    [{ now: 42 }, "now"],
    [{ now: null }, "now"],
    ...[
      null, [], { maxRequestByte: 1 }, { maxRequestBytes: Number.NaN },
      { maxRequestBytes: Number.POSITIVE_INFINITY }, { maxRequestBytes: "3" },
      { maxRequestBytes: undefined },
    ].map((limits) => [{ limits }, "limits"] as [Record<string, unknown>, string]),
  ];
  for (const [change, field] of cases) {
    assert.throws(
      () => makeSession(change as never),
      { message: `Invalid BridgeSession config: ${field}` },
      JSON.stringify(change),
    );
  }
  for (const config of [null, [], "config", 42]) {
    assert.throws(() => new BridgeSession(config as never), {
      message: "Invalid BridgeSession config: config",
    });
  }
});

test("BridgeSession snapshots validated config: later mutation widens and changes nothing", async () => {
  // Class instances on purpose: prototype methods that need their
  // original this must keep working after the snapshot, and their
  // internal state must stay live.
  class Storage {
    map = new Map<string, string>();
    read(key: string) { return this.map.get(key) ?? null; }
    write(key: string, value: string) { this.map.set(key, value); }
    remove(key: string) { this.map.delete(key); }
  }
  class Shell {
    seen: string[] = [];
    current = true;
    settingsStorage = new Storage();
    onReady() { this.seen.push("ready"); }
    onNavigate() { this.seen.push("navigate"); return true; }
    isAccountCurrent() { return this.current; }
    async backend(operation: { method: string; path: string; body: Record<string, unknown> | null }) {
      this.seen.push(operation.method + " " + operation.path);
      return { items: ["original"] };
    }
  }
  const shell = new Shell();
  const collections = ["note"];
  const grants = ["diagnostics.ready", "backend.records.list", "settings.own", "identity.userID"];
  const environment = {
    colorScheme: "dark" as "dark" | "light", oled: false, accent: "#2f6fed",
    reduceMotion: false, textScale: 1,
  };
  const limits = { maxRequestsPerWindow: 240 };
  const config = {
    moduleID: "digital.modula.diagnostic",
    collections,
    grantedCapabilities: grants,
    accountScope: "account-1",
    signedIn: true,
    environment,
    userID: "user-1",
    initialPath: "/start",
    handlers: shell,
    surfaceToken: TOKEN,
    now: () => 1_000,
    limits,
  };
  const session = new BridgeSession(config);

  // Every reference the caller still holds, mutated: a wider collection
  // and grant pushed in, a granted action removed, the environment made
  // malformed, identity and scope swapped, limits zeroed, handlers and
  // storage methods replaced.
  collections.push("secret");
  grants.push("navigation.open");
  grants.splice(grants.indexOf("diagnostics.ready"), 1);
  environment.colorScheme = "light";
  environment.textScale = Number.NaN;
  config.moduleID = "digital.modula.other";
  config.collections = ["secret"];
  config.grantedCapabilities = ["navigation.open"];
  config.accountScope = "account-2";
  config.signedIn = false;
  config.userID = "user-2";
  config.initialPath = "/elsewhere";
  config.surfaceToken = "b".repeat(64);
  config.now = () => 9_999_999_999;
  config.handlers = new Shell();
  limits.maxRequestsPerWindow = 0;
  shell.backend = async () => ({ items: ["swapped"] });
  shell.onReady = () => shell.seen.push("swapped-ready");
  shell.settingsStorage.read = () => JSON.stringify({ swapped: true });
  shell.settingsStorage.write = () => {};

  assert.deepEqual(session.context(), {
    surfaceToken: TOKEN,
    moduleID: "digital.modula.diagnostic",
    bridgeVersion: "0.1.0",
    environment: { colorScheme: "dark", oled: false, accent: "#2f6fed", reduceMotion: false, textScale: 1 },
    userID: "user-1",
    signedIn: true,
    initialPath: "/start",
  });
  // A delivered context is a copy too.
  session.context().environment.textScale = Number.NaN;
  assert.equal(session.context().environment.textScale, 1);

  // The original grant still answers through the original bound handler;
  // the pushed-in grant and collection were never admitted.
  assert.deepEqual(JSON.parse(await session.handle(wire("diagnostics.ready"))), { ok: true, data: null });
  assert.deepEqual(shell.seen, ["ready"]);
  assert.equal(
    await code(session.handle(wire("navigation.open", { route: "home" }))),
    "PERMISSION_DENIED",
  );
  assert.deepEqual(
    JSON.parse(await session.handle(wire("backend.records.list", { collection: "note" }))).data,
    { items: ["original"] },
  );
  assert.equal(
    await code(session.handle(wire("backend.records.list", { collection: "secret" }))),
    "INVALID_BACKEND_REQUEST",
  );
  // Settings still land in the original storage under the original
  // account scope and module, never the swapped ones.
  assert.deepEqual(
    JSON.parse(await session.handle(wire("settings.own", { operation: "set", values: { count: 2 } }))).data,
    { count: 2 },
  );
  assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data, { count: 2 });
  assert.deepEqual(
    [...shell.settingsStorage.map.keys()],
    ["modula.rn-host.settings.v1:account-1:digital.modula.diagnostic"],
  );
  // Bound, not frozen: the shell account changing is still seen live.
  shell.current = false;
  assert.equal(await code(session.handle(wire("diagnostics.ready"))), "SESSION_REVOKED");

  // A getter-backed, non-enumerable textScale plus an enumerable extra
  // slips the key count at validation; the snapshot sends exactly the
  // five contract fields, at the value construction read.
  let scale = 1.25;
  const tricky = { colorScheme: "light", oled: false, accent: "#ffffff", reduceMotion: false, extra: "dropped" };
  Object.defineProperty(tricky, "textScale", { enumerable: false, get: () => scale });
  const { session: trickySession } = makeSession({ environment: tricky as never });
  scale = Number.NaN;
  assert.deepEqual(trickySession.context().environment, {
    colorScheme: "light", oled: false, accent: "#ffffff", reduceMotion: false, textScale: 1.25,
  });
});

test("BridgeSession capture ignores a custom own bind on handlers, storage and clock", async () => {
  // The same real session three ways: normal functions, every function
  // carrying an own bind that returns undefined, and every one carrying
  // an own bind that returns a wrong function. Capture must keep the
  // validated function itself, bound to the object it was read from, so
  // class/prototype this and live internal state survive in all three.
  for (const mode of ["normal", "undefined", "wrong"] as const) {
    const wrong: string[] = [];
    const shadow = (fn: (...args: never[]) => unknown) => {
      if (mode === "normal") return;
      Object.defineProperty(fn, "bind", {
        configurable: true,
        value: mode === "undefined"
          ? () => undefined
          : () => () => { wrong.push("wrong"); return undefined; },
      });
    };
    class Storage {
      map = new Map<string, string>();
      read(key: string) { return this.map.get(key) ?? null; }
      write(key: string, value: string) { this.map.set(key, value); }
      remove(key: string) { this.map.delete(key); }
    }
    class Shell {
      seen: string[] = [];
      current = true;
      height = 321;
      settingsStorage = new Storage();
      onReady() { this.seen.push("ready"); }
      onDataReady() { this.seen.push("dataReady"); }
      onFail() { this.seen.push("fail"); }
      onNavigate() { this.seen.push("navigate"); return true; }
      onClose() { this.seen.push("close"); }
      onResizeRequest(height: number) { this.seen.push(`resize:${height}`); return this.height; }
      onShare(text: string) { this.seen.push(`share:${text}`); return true; }
      onLog(level: string, entry: string) { this.seen.push(`log:${level}:${entry}`); }
      async backend(operation: { method: string; path: string; body: Record<string, unknown> | null }) {
        this.seen.push(operation.method + " " + operation.path);
        return { items: ["original"] };
      }
      isAccountCurrent() { return this.current; }
    }
    const shell = new Shell();
    const config = {
      moduleID: "digital.modula.diagnostic",
      collections: ["note"],
      grantedCapabilities: [...GRANTS, ...V1],
      accountScope: "account-1",
      signedIn: true,
      environment: { colorScheme: "dark" as const, oled: false, accent: "#2f6fed", reduceMotion: false, textScale: 1 },
      handlers: shell,
      surfaceToken: TOKEN,
      time: 1_000,
      now() { return this.time; },
      limits: { sessionIdleMs: 1_000 },
    };
    for (const fn of [
      shell.onReady, shell.onDataReady, shell.onFail, shell.onNavigate,
      shell.onClose, shell.onResizeRequest, shell.onShare, shell.onLog,
      shell.backend, shell.isAccountCurrent, shell.settingsStorage.read,
      shell.settingsStorage.write, shell.settingsStorage.remove, config.now,
    ]) shadow(fn);
    const session = new BridgeSession(config);

    for (const action of ["diagnostics.ready", "diagnostics.dataReady", "diagnostics.fail"]) {
      assert.deepEqual(JSON.parse(await session.handle(wire(action))), { ok: true, data: null }, mode);
    }
    assert.equal(JSON.parse(await session.handle(wire("navigation.open", { route: "home" }))).ok, true, mode);
    assert.deepEqual(
      JSON.parse(await session.handle(wire("backend.records.list", { collection: "note" }))).data,
      { items: ["original"] }, mode,
    );
    assert.deepEqual(
      JSON.parse(await session.handle(wire("settings.own", { operation: "set", values: { count: 2 } }))).data,
      { count: 2 }, mode,
    );
    assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data, { count: 2 }, mode);
    assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "clear" }))).data, {}, mode);
    assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data, {}, mode);
    assert.deepEqual(
      JSON.parse(await session.handle(wire("surface.resizeRequest", { height: 320 }))).data,
      { height: 321 }, mode,
    );
    assert.deepEqual(JSON.parse(await session.handle(wire("share.host", { text: "A note" }))).data, { presented: true }, mode);
    assert.deepEqual(
      JSON.parse(await session.handle(wire("diagnostics.log", { level: "warning", code: "cache.miss" }))),
      { ok: true, data: null }, mode,
    );
    assert.deepEqual(JSON.parse(await session.handle(wire("surface.close"))).data, { closed: true }, mode);
    assert.deepEqual(shell.seen, [
      "ready", "dataReady", "fail", "navigate",
      "GET /v1/modules/digital.modula.diagnostic/records/note?limit=50&recordState=active&sort=updatedAt&direction=desc",
      "resize:320", "share:A note", "log:warning:cache.miss", "close",
    ], mode);
    assert.deepEqual(wrong, [], mode);
    // Live state, not a frozen copy: the account flipping revokes, and
    // the construction clock advancing past the idle limit expires.
    shell.current = false;
    assert.equal(await code(session.handle(wire("diagnostics.ready"))), "SESSION_REVOKED", mode);
    shell.current = true;
    config.time = 2_000;
    assert.equal(await code(session.handle(wire("diagnostics.ready"))), "SESSION_EXPIRED", mode);
  }

  // Absent stays absent: no handler, storage or clock is invented.
  const { session: bare } = v1Session({ handlers: {} });
  assert.deepEqual(JSON.parse(await bare.handle(wire("diagnostics.ready"))), { ok: true, data: null });
  assert.deepEqual(JSON.parse(await bare.handle(wire("surface.close"))).data, { closed: false });
  assert.deepEqual(JSON.parse(await bare.handle(wire("surface.resizeRequest", { height: 320 }))).data, { height: null });
  assert.deepEqual(JSON.parse(await bare.handle(wire("share.host", { text: "A note" }))).data, { presented: false });
  assert.equal(await code(bare.handle(wire("settings.own", { operation: "get" }))), "UNSUPPORTED_ACTION");
  assert.equal(await code(bare.handle(wire("backend.records.list", { collection: "note" }))), "INVALID_BACKEND_REQUEST");
});

test("BridgeSession clock readings fail closed: expiry and quotas cannot be disabled", async () => {
  // Limit overrides are already required finite because NaN or infinity
  // would silently disable a comparison; an unchecked clock reading did
  // exactly that to the idle check, and a NaN quota timestamp cleared the
  // request window it was filtered against. No bounds are invented: any
  // finite number is still a clock, negative and fractional included.
  for (const value of [
    Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
    "1000", null, undefined,
  ]) {
    assert.throws(
      () => makeSession({ now: () => value } as never),
      { message: "Invalid BridgeSession config: now" },
      String(value),
    );
  }
  const { session: odd } = makeSession({ now: () => -1.5 });
  assert.deepEqual(JSON.parse(await odd.handle(wire("diagnostics.ready"))), { ok: true, data: null });

  // A clock that stops returning a finite number after construction
  // admits nothing: the request is expired before any handler runs.
  for (const value of [
    Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
    "1000", null, undefined,
  ]) {
    let time: unknown = 1_000;
    let ready = 0;
    const { session } = makeSession({
      now: () => time,
      handlers: { onReady: () => { ready += 1; } },
    } as never);
    time = value;
    assert.equal(await code(session.handle(wire("diagnostics.ready"))), "SESSION_EXPIRED", String(value));
    assert.equal(ready, 0, String(value));
    assert.equal(session.ready, false, String(value));
  }

  // The refused reading neither clears nor joins the quota window: back
  // on a finite clock inside the same window, the one admitted request
  // still counts.
  let time: unknown = 1_000;
  const { session: capped } = makeSession({
    now: () => time,
    limits: { maxRequestsPerWindow: 1 },
  } as never);
  assert.equal(JSON.parse(await capped.handle(wire("diagnostics.ready"))).ok, true);
  time = Number.NaN;
  assert.equal(await code(capped.handle(wire("diagnostics.ready"))), "SESSION_EXPIRED");
  time = 1_000;
  assert.equal(await code(capped.handle(wire("diagnostics.ready"))), "HOST_RATE_LIMITED");

  // And a clock that breaks while a backend reply is in flight discards
  // that reply, exactly like an account change.
  let backendTime: unknown = 1_000;
  const { session: inFlight } = makeSession({
    now: () => backendTime,
    handlers: {
      backend: async () => ((backendTime = Number.NaN), { items: ["stale data"] }),
    },
  } as never);
  const reply = await inFlight.handle(wire("backend.records.list", { collection: "note" }));
  assert.equal(JSON.parse(reply).error.code, "SESSION_REVOKED");
  assert.ok(!reply.includes("stale data"));
});

test("BridgeSession clock that throws fails closed with the existing wire", async () => {
  // clock() validated the value a clock returned but not the call itself:
  // handle() reads the clock in live(true) before the dispatch try/catch,
  // so a throwing clock escaped handle() as a rejection instead of the
  // one reply wire every other refusal answers with, shell error text
  // included. A throw is no reading at all, exactly like NaN.
  assert.throws(
    () => makeSession({ now: () => { throw new Error("clock exploded: shell detail"); } }),
    { message: "Invalid BridgeSession config: now" },
  );

  // A clock that starts throwing after construction admits nothing: the
  // existing SESSION_EXPIRED wire, no handler run, no shell text across.
  // The refused reading neither clears nor joins the quota window either:
  // back on a working clock inside the same window, one more request is
  // admitted and the next is capped.
  let broken = false;
  let ready = 0;
  const { session } = makeSession({
    now: () => {
      if (broken) throw new Error("clock exploded: shell detail");
      return 1_000;
    },
    limits: { maxRequestsPerWindow: 2 },
    handlers: { onReady: () => { ready += 1; } },
  });
  assert.equal(JSON.parse(await session.handle(wire("diagnostics.ready"))).ok, true);
  broken = true;
  const refused = await session.handle(wire("diagnostics.ready"));
  assert.equal(JSON.parse(refused).error.code, "SESSION_EXPIRED");
  assert.ok(!refused.includes("clock exploded"));
  assert.equal(ready, 1);
  broken = false;
  assert.equal(JSON.parse(await session.handle(wire("diagnostics.ready"))).ok, true);
  assert.equal(await code(session.handle(wire("diagnostics.ready"))), "HOST_RATE_LIMITED");
  assert.equal(ready, 2);

  // And a clock that starts throwing while a backend reply is in flight
  // discards that reply, exactly like a clock that stops returning a
  // finite number.
  let backendBroken = false;
  const { session: inFlight } = makeSession({
    now: () => {
      if (backendBroken) throw new Error("clock exploded: shell detail");
      return 1_000;
    },
    handlers: {
      backend: async () => ((backendBroken = true), { items: ["stale data"] }),
    },
  });
  const reply = await inFlight.handle(wire("backend.records.list", { collection: "note" }));
  assert.equal(JSON.parse(reply).error.code, "SESSION_REVOKED");
  assert.ok(!reply.includes("stale data"));
  assert.ok(!reply.includes("clock exploded"));

  // A legitimate clock is unchanged: any finite number is still a clock,
  // negative and fractional included, it renews the session as it
  // advances, and the idle limit still expires it. The default clock
  // keeps working too.
  let time = -1.5;
  const { session: legit } = makeSession({ now: () => time });
  assert.deepEqual(JSON.parse(await legit.handle(wire("diagnostics.ready"))), { ok: true, data: null });
  time = 999.5;
  assert.equal(JSON.parse(await legit.handle(wire("diagnostics.ready"))).ok, true);
  time = 999.5 + 15 * 60_000;
  assert.equal(await code(legit.handle(wire("diagnostics.ready"))), "SESSION_EXPIRED");
  assert.equal(JSON.parse(await makeSession().session.handle(wire("diagnostics.ready"))).ok, true);
});

test("BridgeSession isAccountCurrent that throws fails closed with the existing wire", async () => {
  // handle() checks the account in live(true) before the dispatch
  // try/catch, so a throwing shell handler escaped handle() as a
  // rejection instead of one reply wire, shell error text included.
  // An account the shell cannot confirm is not current.
  let account: "current" | "changed" | "broken" = "current";
  let ready = 0;
  const { session } = makeSession({
    now: () => 1_000,
    limits: { maxRequestsPerWindow: 2 },
    handlers: {
      isAccountCurrent: () => {
        if (account === "broken") throw new Error("account check exploded: shell detail");
        return account === "current";
      },
      onReady: () => { ready += 1; },
    },
  });
  assert.equal(JSON.parse(await session.handle(wire("diagnostics.ready"))).ok, true);
  account = "broken";
  const refused = await session.handle(wire("diagnostics.ready"));
  assert.equal(JSON.parse(refused).error.code, "SESSION_REVOKED");
  assert.ok(!refused.includes("account check exploded"));
  assert.equal(ready, 1);
  // A legitimate not-current answer is unchanged, and neither refusal
  // joins the quota window: back on the current account inside the same
  // window, one more request is admitted and the next is capped.
  account = "changed";
  assert.equal(await code(session.handle(wire("diagnostics.ready"))), "SESSION_REVOKED");
  assert.equal(ready, 1);
  account = "current";
  assert.equal(JSON.parse(await session.handle(wire("diagnostics.ready"))).ok, true);
  assert.equal(await code(session.handle(wire("diagnostics.ready"))), "HOST_RATE_LIMITED");
  assert.equal(ready, 2);
  // An absent handler still means no account check was supplied.
  assert.equal(JSON.parse(await makeSession().session.handle(wire("diagnostics.ready"))).ok, true);

  // An explicitly revoked session does not consult the handler at all,
  // exactly as the short-circuit behaved before.
  let checks = 0;
  const { session: revoked } = makeSession({
    handlers: {
      isAccountCurrent: () => { checks += 1; throw new Error("account check exploded: shell detail"); },
    },
  });
  revoked.revoke();
  assert.equal(await code(revoked.handle(wire("diagnostics.ready"))), "SESSION_REVOKED");
  assert.equal(checks, 0);

  // And a check that starts throwing while a backend reply is in flight
  // discards that reply with the revoked wire, whatever was thrown,
  // exactly like an account change.
  let broken = false;
  const { session: inFlight } = makeSession({
    now: () => 1_000,
    handlers: {
      isAccountCurrent: () => {
        if (broken) throw "account check exploded: shell detail";
        return true;
      },
      backend: async () => ((broken = true), { items: ["stale data"] }),
    },
  });
  const reply = await inFlight.handle(wire("backend.records.list", { collection: "note" }));
  assert.equal(JSON.parse(reply).error.code, "SESSION_REVOKED");
  assert.ok(!reply.includes("stale data"));
  assert.ok(!reply.includes("account check exploded"));
});

test("BridgeSession non-boolean isAccountCurrent fails closed with the existing wire", async () => {
  // Only exact false used to refuse, so untyped shell code returning
  // any of these admitted requests for an unconfirmed account -- and a
  // handler returning undefined was indistinguishable from no handler.
  for (const answer of [undefined, null, 0, "", Number.NaN, 1, "false"]) {
    let ready = 0;
    const { session } = makeSession({
      handlers: {
        isAccountCurrent: () => answer as unknown as boolean,
        onReady: () => { ready += 1; },
      },
    });
    assert.equal(
      await code(session.handle(wire("diagnostics.ready"))),
      "SESSION_REVOKED",
      String(answer),
    );
    assert.equal(ready, 0, String(answer));
  }
  // Exact true and an absent handler keep working.
  const { session: current } = makeSession({ handlers: { isAccountCurrent: () => true } });
  assert.equal(JSON.parse(await current.handle(wire("diagnostics.ready"))).ok, true);
  assert.equal(JSON.parse(await makeSession().session.handle(wire("diagnostics.ready"))).ok, true);

  // A check that stops confirming with exact true while a backend reply
  // is in flight discards that reply, exactly like an account change.
  let answer: unknown = true;
  const { session: inFlight } = makeSession({
    now: () => 1_000,
    handlers: {
      isAccountCurrent: () => answer as boolean,
      backend: async () => ((answer = "false"), { items: ["stale data"] }),
    },
  });
  const reply = await inFlight.handle(wire("backend.records.list", { collection: "note" }));
  assert.equal(JSON.parse(reply).error.code, "SESSION_REVOKED");
  assert.ok(!reply.includes("stale data"));
});

test("shell backend API origin fails closed before the bearer token can leave", async () => {
  // The origin was caller text with one trailing slash removed, so a
  // plain-http origin carried the shell bearer token in clear, and
  // credentials, a path, a query or a fragment changed the fixed
  // shell-built request. It must be one canonical trustworthy origin,
  // exactly as the contribution and CSP origins already require.
  const urls: string[] = [];
  const fetchFn: FetchFn = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  };
  for (const bad of [
    "http://api.example",
    "https://u:p@api.example",
    "https://api.example/base",
    "https://api.example/?next=elsewhere",
    "https://api.example/#elsewhere",
    "https://*.example",
    "ws://api.example",
    "//api.example",
    "",
    42 as unknown as string,
  ]) {
    assert.throws(
      () => createShellBackend({ fetchFn, getAccessToken: () => "t", apiOrigin: bad }),
      /API origin/,
      String(bad),
    );
  }
  assert.deepEqual(urls, []);

  // Canonicalisation keeps legitimate forms: a trailing slash and a
  // default port collapse to the origin, punycode survives, and http
  // stays available only on loopback for development.
  const operation = { method: "GET", path: "/v1/modules/digital.modula.diagnostic/records/note", body: null };
  for (const [apiOrigin, expected] of [
    ["https://api.example:443/", "https://api.example"],
    ["https://bücher.example", "https://xn--bcher-kva.example"],
    ["http://localhost:8080", "http://localhost:8080"],
    ["http://127.0.0.1:8080", "http://127.0.0.1:8080"],
    ["http://[::1]:8080", "http://[::1]:8080"],
  ] as const) {
    const backend = createShellBackend({ fetchFn, getAccessToken: () => "t", apiOrigin });
    assert.deepEqual(await backend(operation), { items: [] });
    assert.equal(urls.at(-1), expected + operation.path);
  }
});

test("settings get refuses stored objects the set path could never have written", async () => {
  // A get checked only that storage held a plain object within the byte
  // cap, so a corrupt or foreign-written value under this session's key
  // crossed to contribution JavaScript with more keys than the cap, or
  // with names set refuses outright. Storage the host cannot vouch for
  // reads as no settings, exactly like unparseable storage already did.
  const storage = memoryStorage();
  const { session } = makeSession({ handlers: { settingsStorage: storage } });
  await session.handle(wire("settings.own", { operation: "set", values: { count: 2 } }));
  const [key] = [...storage.map.keys()];
  const keys = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["k" + i, i]));
  for (const stored of [
    keys(65),
    { constructor: 1 },
    { prototype: 1 },
    { "a.b": 1 },
    { "9x": 1 },
    JSON.parse('{"__proto__":1}'),
    { count: 2, "a.b": 1 },
  ]) {
    storage.map.set(key, JSON.stringify(stored));
    assert.deepEqual(
      JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data,
      {},
      JSON.stringify(stored),
    );
  }
  // Anything set can write still reads back whole: the full key cap, and
  // nested values, whose inner keys the top-level rule never governed.
  storage.map.set(key, JSON.stringify(keys(64)));
  assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data, keys(64));
  const nested = { prefs: { "a.b": [1, null, true] }, count: 2 };
  storage.map.set(key, JSON.stringify(nested));
  assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data, nested);
});

test("navigation succeeds only when the shell confirms with exact true", async () => {
  // Any truthy answer used to count as shown, so untyped shell code
  // returning a string, a number or an object told contribution
  // JavaScript a destination had opened when the shell never confirmed
  // it -- the string "false" included. isAccountCurrent and share.host
  // already require exact true; navigation is the remaining boolean
  // handler, and an unconfirmed destination is the existing
  // INVALID_ROUTE wire, exactly like a handler returning false.
  for (const answer of [1, "false", "yes", {}, [], undefined, null, 0, ""]) {
    let calls = 0;
    const { session } = makeSession({
      handlers: {
        onNavigate: () => ((calls += 1), answer as unknown as boolean),
      },
    });
    assert.equal(
      await code(session.handle(wire("navigation.open", { route: "home" }))),
      "INVALID_ROUTE",
      String(answer),
    );
    assert.equal(calls, 1, String(answer));
  }
  // Exact true still opens, and exact false and an absent handler still
  // refuse with the same wire.
  assert.equal(
    JSON.parse(await makeSession().session.handle(wire("navigation.open", { route: "home" }))).ok,
    true,
  );
  for (const handlers of [{ onNavigate: () => false }, {}]) {
    const { session } = makeSession({ handlers });
    assert.equal(await code(session.handle(wire("navigation.open", { route: "home" }))), "INVALID_ROUTE");
  }
});

test("contribution URL names one host, never a wildcard or quoted hostname", () => {
  // URL parsing accepts an asterisk or a quote in a hostname, so a
  // wildcard contribution origin used to pass the distinct-origin check
  // even though the CSP shell origin and the shell backend API origin
  // both refuse that shape. One contribution is served by one host:
  // anything outside the same canonical hostname rule refuses before a
  // frame can be mounted at an origin no real surface can answer from.
  for (const bad of [
    "https://*.modula.digital/x",
    "https://modules.*.digital/x",
    "https://*/x",
    "https://modules'.modula.digital/x",
    'https://modules".modula.digital/x',
  ]) {
    assert.throws(
      () => validateContributionUrl(bad, "https://app.modula.digital"),
      JSON.stringify(bad),
    );
  }
  // Legitimate canonical forms keep working: an ordinary https path,
  // punycode, and a bracketed loopback literal in development.
  assert.equal(
    validateContributionUrl("https://modules.modula.digital/x", "https://app.modula.digital").href,
    "https://modules.modula.digital/x",
  );
  assert.equal(
    validateContributionUrl("https://bücher.example/x", "https://app.modula.digital").origin,
    "https://xn--bcher-kva.example",
  );
  assert.equal(
    validateContributionUrl("http://[::1]:5174/", "http://[::1]:5173").origin,
    "http://[::1]:5174",
  );
});

test("shell backend captures its fetch and token source at construction", async () => {
  // The API origin was validated and captured, but fetchFn and
  // getAccessToken were re-read from the caller's options on every
  // request, so mutating that object after construction redirected the
  // bearer-bearing request to a replacement fetch or changed where the
  // token came from -- the same live-mutation hole BridgeSession config
  // snapshotting already closed. Internal state stays live: the captured
  // token source is still asked per request, so refresh and sign-out are
  // honoured, and a method keeps the this it was read with.
  const seen: string[] = [];
  let current: string | null = "first-token";
  const options = {
    marker: "original",
    fetchFn: (async function (this: { marker: string }, url: string, init?: { headers?: Record<string, string> }) {
      seen.push(`${this.marker} ${url} ${init?.headers?.["Authorization"]}`);
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
    }) as FetchFn,
    getAccessToken: () => current,
    apiOrigin: "https://api.example",
  };
  const backend = createShellBackend(options);
  options.fetchFn = (async () => {
    seen.push("replacement");
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { swapped: true } }) };
  }) as FetchFn;
  options.getAccessToken = () => "replacement-token";
  options.apiOrigin = "https://elsewhere.example";
  const operation = { method: "GET", path: "/v1/modules/digital.modula.diagnostic/records/note", body: null };
  assert.deepEqual(await backend(operation), { items: [] });
  assert.deepEqual(seen, [
    "original https://api.example/v1/modules/digital.modula.diagnostic/records/note Bearer first-token",
  ]);
  // Refresh and sign-out through the captured source still apply at once.
  current = "refreshed-token";
  assert.deepEqual(await backend(operation), { items: [] });
  assert.match(seen[1] ?? "", /Bearer refreshed-token$/);
  current = null;
  await assert.rejects(() => backend(operation), /BACKEND_UNAUTHENTICATED/);
  assert.equal(seen.length, 2);
});

test("shell backend token source fails closed unless it confirms a string token", async () => {
  // The token source declares string-or-null, but only falsiness was
  // checked: a truthy boolean, number, object or array from untyped
  // shell code was stringified into the Authorization header and the
  // request left anyway, and a source that threw or rejected escaped
  // as a raw shell error instead of the stable unauthenticated code a
  // signed-out shell already answers. No format is invented for the
  // string itself.
  const urls: string[] = [];
  const fetchFn: FetchFn = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  };
  const operation = { method: "GET", path: "/v1/modules/digital.modula.diagnostic/records/note", body: null };
  const bad = [
    () => true,
    () => 42,
    () => ({}),
    () => ["token"],
    () => "",
    () => undefined,
    () => { throw new Error("shell detail that must not cross"); },
    async () => 42,
    async () => { throw new Error("shell detail that must not cross"); },
  ] as unknown as (() => string | null | Promise<string | null>)[];
  for (const getAccessToken of bad) {
    const backend = createShellBackend({ fetchFn, getAccessToken, apiOrigin: "https://api.example" });
    await assert.rejects(() => backend(operation), /BACKEND_UNAUTHENTICATED/);
  }
  assert.deepEqual(urls, []);

  const backend = createShellBackend({ fetchFn, getAccessToken: async () => "token", apiOrigin: "https://api.example" });
  assert.deepEqual(await backend(operation), { items: [] });
  assert.deepEqual(urls, ["https://api.example" + operation.path]);
});

test("mounted surface answers only a message carrying exactly one reply port", async () => {
  // The handler promises exact origin, exact window, one transferred
  // port and one wire string, but it only looked at ports[0]: an
  // untrusted surface could transfer extra ports alongside a request
  // and still be answered on the first, leaving the rest unclosed.
  // The client transfers exactly one fresh port per request, so any
  // other count is not this surface speaking the bridge.
  let listener: ((event: unknown) => void) | undefined;
  const frameWindow = { postMessage: () => {} };
  const iframe = {
    title: "",
    referrerPolicy: "",
    src: "",
    style: { cssText: "" },
    contentWindow: frameWindow,
    setAttribute: () => {},
    addEventListener: () => {},
    remove: () => {},
  };
  for (const [name, value] of [
    ["location", { origin: "https://app.modula.digital" }],
    ["document", { createElement: () => iframe }],
    ["window", {
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    }],
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  try {
    const { session } = makeSession();
    const mounted = mountContribution(
      { appendChild: () => {} } as unknown as HTMLElement,
      { url: "https://modules.modula.digital/x", session, title: "Diagnostic" },
    );
    if (!listener) throw new Error("host never listened for surface messages");
    const deliver = listener;
    const makePort = () => {
      const port = {
        replies: [] as unknown[],
        closed: false,
        postMessage: (value: unknown) => void port.replies.push(value),
        close: () => void (port.closed = true),
      };
      return port;
    };
    const send = async (ports: ReturnType<typeof makePort>[]) => {
      deliver({
        origin: "https://modules.modula.digital",
        source: frameWindow,
        data: wire("diagnostics.ready"),
        ports,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    const extra = [makePort(), makePort()];
    await send(extra);
    assert.deepEqual(extra.map((port) => port.replies), [[], []]);
    assert.deepEqual(extra.map((port) => port.closed), [true, true]);
    assert.equal(session.ready, false);

    // This frame speaking from a foreign origin is not this surface
    // either, but the ports it transferred are still this mount's to
    // close before dropping the message.
    const foreignOrigin = [makePort(), makePort()];
    deliver({
      origin: "https://foreign.example",
      source: frameWindow,
      data: wire("diagnostics.ready"),
      ports: foreignOrigin,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(foreignOrigin.map((port) => port.replies), [[], []]);
    assert.deepEqual(foreignOrigin.map((port) => port.closed), [true, true]);
    assert.equal(session.ready, false);

    // A different window may be another mounted surface (or another
    // shell listener) whose handler has yet to run for this same event.
    // This mount must neither answer it nor close its reply port first,
    // or whichever surface mounted first would break every other one.
    const otherSurface = [makePort()];
    deliver({
      origin: "https://modules.modula.digital",
      source: { postMessage: () => {} },
      data: wire("diagnostics.ready"),
      ports: otherSurface,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(otherSurface.map((port) => port.replies), [[]]);
    assert.deepEqual(otherSurface.map((port) => port.closed), [false]);
    assert.equal(session.ready, false);

    const single = makePort();
    await send([single]);
    assert.deepEqual(single.replies, [replyWire()]);
    assert.equal(single.closed, true);
    assert.equal(session.ready, true);
    mounted.teardown();
  } finally {
    for (const name of ["location", "document", "window"]) {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("mounted surface never re-sends its token context after revocation", async () => {
  // The load listener sent the context -- surface token included --
  // unconditionally. A frame that loaded (or reloaded) after the
  // session was revoked, after the ready watchdog revoked it, or after
  // teardown still received the token context, even though teardown
  // promises no reply is delivered to a dead surface and a revoked
  // session admits nothing. A reload of a live surface still needs its
  // context, so only the dead paths close.
  let onLoad: (() => void) | undefined;
  const sent: { data: unknown; origin: string }[] = [];
  const frameWindow = {
    postMessage: (data: unknown, origin: string) => void sent.push({ data, origin }),
  };
  const iframe = {
    title: "",
    referrerPolicy: "",
    src: "",
    style: { cssText: "" },
    contentWindow: frameWindow,
    setAttribute: () => {},
    addEventListener: (_type: string, fn: () => void) => void (onLoad = fn),
    remove: () => {},
  };
  for (const [name, value] of [
    ["location", { origin: "https://app.modula.digital" }],
    ["document", { createElement: () => iframe }],
    ["window", { addEventListener: () => {}, removeEventListener: () => {} }],
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  try {
    const mount = (session: BridgeSession, extra: object = {}) =>
      mountContribution({ appendChild: () => {} } as unknown as HTMLElement, {
        url: "https://modules.modula.digital/x",
        session,
        title: "Diagnostic",
        ...extra,
      });
    const load = () => {
      if (!onLoad) throw new Error("host never listened for the frame load");
      onLoad();
    };

    const { session } = makeSession();
    const mounted = mount(session);
    load();
    load();
    assert.equal(sent.length, 2);
    assert.equal(sent[0]?.origin, "https://modules.modula.digital");
    assert.equal(
      (sent[0]?.data as { context: { surfaceToken: string } }).context.surfaceToken,
      TOKEN,
    );
    session.revoke();
    load();
    assert.equal(sent.length, 2);
    mounted.teardown();
    load();
    assert.equal(sent.length, 2);

    // The watchdog revoking a surface that never said ready is the same
    // dead session: a late load gets no context either.
    let watchdogFired = false;
    const late = mount(makeSession().session, {
      readyWatchdogMs: 1,
      onWatchdog: () => void (watchdogFired = true),
    });
    for (let attempt = 0; attempt < 100 && !watchdogFired; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(watchdogFired, true);
    load();
    assert.equal(sent.length, 2);
    late.teardown();

    // Explicit revocation is not the only dead state handle() enforces:
    // an account that is no longer current is revoked in the session's
    // own live check, so a reload after the account changed must not be
    // handed the token context again either.
    let current = true;
    const switchedSession = makeSession({
      handlers: { isAccountCurrent: () => current },
    }).session;
    const switched = mount(switchedSession);
    load();
    assert.equal(sent.length, 3);
    current = false;
    load();
    assert.equal(sent.length, 3);
    assert.equal(
      await code(switchedSession.handle(wire("diagnostics.ready"))),
      "SESSION_REVOKED",
    );
    switched.teardown();

    // An idle-expired session is just as dead, and the load check must
    // not renew the idle clock: a load one millisecond before expiry
    // still gets its context, yet the session expires on the original
    // clock and the next load gets nothing.
    let clock = 0;
    const idleSession = makeSession({
      now: () => clock,
      limits: { sessionIdleMs: 1_000 },
    }).session;
    const idle = mount(idleSession);
    load();
    assert.equal(sent.length, 4);
    clock = 999;
    load();
    assert.equal(sent.length, 5);
    clock = 1_000;
    load();
    assert.equal(sent.length, 5);
    assert.equal(
      await code(idleSession.handle(wire("diagnostics.ready"))),
      "SESSION_EXPIRED",
    );
    idle.teardown();
  } finally {
    for (const name of ["location", "document", "window"]) {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("backend failures cross only as a known host error code", async () => {
  // BackendFailure promises a stable code only, but its runtime code was
  // trusted as written: untyped shell code (or a code mutated after
  // construction, readonly being compile-time only) put arbitrary shell
  // text in the wire's code field, with the fixed message dropped, and a
  // name like __proto__ or constructor read an inherited value instead
  // of a host message. The client rightly refuses such a reply, but a
  // contribution reading its own port raw still received the text.
  // Anything that is not one known code is the generic backend failure;
  // a known code still crosses exactly.
  const failure = (value: unknown) =>
    new BackendFailure(value as ConstructorParameters<typeof BackendFailure>[0]);
  for (const bad of ["shell detail that must not cross", "__proto__", "constructor", "", 404, null]) {
    const { session } = makeSession({
      handlers: {
        backend: async () => {
          throw failure(bad);
        },
      },
    });
    const reply = await session.handle(wire("backend.records.list", { collection: "note" }));
    assert.equal(reply, errorWire("BACKEND_REQUEST_FAILED"), String(bad));
    assert.equal(reply.includes("shell detail"), false);
  }

  // Mutated after construction, on the bridge-v1 backend path too.
  const mutated = failure("BACKEND_NOT_FOUND");
  (mutated as { code: unknown }).code = "shell detail that must not cross";
  const v1 = makeSession({
    grantedCapabilities: [...GRANTS, "records.query"],
    handlers: {
      backend: async () => {
        throw mutated;
      },
    },
  }).session;
  assert.equal(
    await v1.handle(wire("records.query", { collection: "note" })),
    errorWire("BACKEND_REQUEST_FAILED"),
  );

  const known = makeSession({
    handlers: {
      backend: async () => {
        throw failure("BACKEND_NOT_FOUND");
      },
    },
  }).session;
  assert.equal(
    await known.handle(wire("backend.records.list", { collection: "note" })),
    errorWire("BACKEND_NOT_FOUND"),
  );
});

test("mounted surface captures its session and watchdog at mount", async () => {
  // The URL and title are consumed during mount, but the message, load,
  // watchdog and teardown paths re-read the caller's options object.
  // Mutating it afterwards therefore handed this frame a replacement
  // session's token context, dispatched its requests to that session,
  // and revoked the replacement instead of the mounted surface --
  // exactly the later-mutation widening BridgeSession and the shell
  // backend already refuse. The mounted surface keeps the session and
  // watchdog callback it was mounted with; their own state stays live.
  let listener: ((event: unknown) => void) | undefined;
  let onLoad: (() => void) | undefined;
  const sent: { data: unknown; origin: string }[] = [];
  const frameWindow = {
    postMessage: (data: unknown, origin: string) => void sent.push({ data, origin }),
  };
  const iframe = {
    title: "",
    referrerPolicy: "",
    src: "",
    style: { cssText: "" },
    contentWindow: frameWindow,
    setAttribute: () => {},
    addEventListener: (_type: string, fn: () => void) => void (onLoad = fn),
    remove: () => {},
  };
  for (const [name, value] of [
    ["location", { origin: "https://app.modula.digital" }],
    ["document", { createElement: () => iframe }],
    ["window", {
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => {},
    }],
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  try {
    const { session } = makeSession();
    const replacement = makeSession({ surfaceToken: "b".repeat(64) }).session;
    const options = {
      url: "https://modules.modula.digital/x",
      session,
      title: "Diagnostic",
    };
    const mounted = mountContribution(
      { appendChild: () => {} } as unknown as HTMLElement,
      options,
    );
    options.session = replacement;
    if (!onLoad || !listener) throw new Error("host never listened for the surface");
    onLoad();
    assert.equal(sent.length, 1);
    assert.equal(
      (sent[0]?.data as { context: { surfaceToken: string } }).context.surfaceToken,
      TOKEN,
    );
    const port = {
      replies: [] as unknown[],
      closed: false,
      postMessage: (value: unknown) => void port.replies.push(value),
      close: () => void (port.closed = true),
    };
    listener({
      origin: "https://modules.modula.digital",
      source: frameWindow,
      data: wire("diagnostics.ready"),
      ports: [port],
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(port.replies, [replyWire()]);
    assert.equal(session.ready, true);
    assert.equal(replacement.ready, false);
    mounted.teardown();
    assert.equal(session.isLive(), false);
    assert.equal(replacement.isLive(), true);

    // The watchdog is captured with the session: a replacement callback
    // installed after mount is not called, and the mounted session, not
    // its replacement, is the one revoked.
    const watched = makeSession().session;
    const watchedReplacement = makeSession({ surfaceToken: "c".repeat(64) }).session;
    let originalFired = false;
    let replacementFired = false;
    const watchedOptions = {
      url: "https://modules.modula.digital/x",
      session: watched,
      title: "Diagnostic",
      readyWatchdogMs: 1,
      onWatchdog: () => void (originalFired = true),
    };
    const late = mountContribution(
      { appendChild: () => {} } as unknown as HTMLElement,
      watchedOptions,
    );
    watchedOptions.session = watchedReplacement;
    watchedOptions.onWatchdog = () => void (replacementFired = true);
    for (let attempt = 0; attempt < 100 && !originalFired && !replacementFired; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(originalFired, true);
    assert.equal(replacementFired, false);
    assert.equal(watched.isLive(), false);
    assert.equal(watchedReplacement.isLive(), true);
    late.teardown();
  } finally {
    for (const name of ["location", "document", "window"]) {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("client request encoding failures reject instead of throwing synchronously", async () => {
  // request() is declared to return a Promise, but the wire was built
  // with JSON.stringify before that Promise existed: circular params, a
  // BigInt, or a throwing toJSON therefore escaped as a synchronous
  // throw -- past any .catch the contribution attached -- carrying the
  // raw encoding error. Nothing was posted to the shell in any of those
  // cases, so the honest answer is one local ENCODING_FAILED rejection,
  // and a legitimate request afterwards is unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    const unencodable: Record<string, unknown>[] = [
      circular,
      { value: 1n },
      {
        toJSON: () => {
          throw new Error("contribution detail");
        },
      },
    ];
    for (const params of unencodable) {
      let pending: Promise<unknown> | undefined;
      assert.doesNotThrow(() => void (pending = host.request("settings.own", params)));
      await assert.rejects(
        pending as Promise<unknown>,
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    assert.equal(await host.request("diagnostics.ready"), null);
    assert.equal(sent.length, 1);
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("mounted surface refuses a title that names nothing", () => {
  // The iframe title is the surface's accessible name: it is what a
  // screen reader announces for the frame. MountOptions requires a
  // title, but an empty or whitespace-only string satisfied the type
  // and mounted an unnamed frame, and a missing title from untyped
  // shell code would be coerced by the DOM into the literal text
  // "undefined". Refuse before any element, listener or watchdog
  // exists; a real title is used exactly as supplied.
  let created = 0;
  let listened = 0;
  let appended = 0;
  const iframe = {
    title: "",
    referrerPolicy: "",
    src: "",
    style: { cssText: "" },
    contentWindow: { postMessage: () => {} },
    setAttribute: () => {},
    addEventListener: () => {},
    remove: () => {},
  };
  for (const [name, value] of [
    ["location", { origin: "https://app.modula.digital" }],
    ["document", { createElement: () => (created += 1, iframe) }],
    ["window", {
      addEventListener: () => void (listened += 1),
      removeEventListener: () => {},
    }],
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  try {
    const { session } = makeSession();
    const container = { appendChild: () => void (appended += 1) } as unknown as HTMLElement;
    for (const title of ["", "  \t\n ", undefined, null, 42]) {
      assert.throws(
        () => mountContribution(container, {
          url: "https://modules.modula.digital/x",
          session,
          title: title as unknown as string,
          readyWatchdogMs: 1,
        }),
        /Contribution surface title must name the surface/,
      );
    }
    assert.deepEqual([created, listened, appended], [0, 0, 0]);

    const mounted = mountContribution(container, {
      url: "https://modules.modula.digital/x",
      session,
      title: "  Diagnostic  ",
    });
    assert.equal(iframe.title, "  Diagnostic  ");
    assert.deepEqual([created, listened, appended], [1, 1, 1]);
    mounted.teardown();
  } finally {
    for (const name of ["location", "document", "window"]) {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("client request fails closed when the reply cannot be deserialised", async () => {
  // A MessagePort fires messageerror, not message, when the reply cannot
  // be deserialised. With no handler for it the request promise stayed
  // unsettled forever and its port stayed open -- the one reply path the
  // malformed-wire test cannot reach, because no wire ever arrives.
  type StubPort = {
    onmessage?: (event: { data: unknown }) => void;
    onmessageerror?: () => void;
    closed: number;
    close: () => void;
  };
  const channels: { port1: StubPort; port2: object }[] = [];
  class StubChannel {
    port1: StubPort;
    port2 = {};
    constructor() {
      const port: StubPort = { closed: 0, close: () => void (port.closed += 1) };
      this.port1 = port;
      channels.push(this);
    }
  }
  let listener: ((event: unknown) => void) | undefined;
  const parent = { postMessage: () => {} };
  const realChannel = globalThis.MessageChannel;
  Object.defineProperty(globalThis, "MessageChannel", { configurable: true, value: StubChannel });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;

    const pending = host.request("diagnostics.ready");
    const first = channels[0];
    if (!first) throw new Error("request made no reply channel");
    assert.equal(typeof first.port1.onmessageerror, "function");
    first.port1.onmessageerror?.();
    await assert.rejects(
      pending,
      (error: unknown) =>
        error instanceof HostError &&
        error.code === "ENCODING_FAILED" &&
        error.message === "The host reply could not be read.",
    );
    assert.equal(first.port1.closed, 1);

    // The ordinary reply path is unchanged.
    const answered = host.request("diagnostics.ready");
    const second = channels[1];
    if (!second) throw new Error("second request made no reply channel");
    second.port1.onmessage?.({ data: replyWire(null) });
    assert.equal(await answered, null);
    assert.equal(second.port1.closed, 1);
  } finally {
    Object.defineProperty(globalThis, "MessageChannel", { configurable: true, value: realChannel });
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("backend reply JSON cannot carry answers one stable error, never a dataless wire", async () => {
  // The reply wire is exactly {ok:true,data} or one error wire, and the
  // client refuses anything else. JSON.stringify throws for a BigInt or
  // a cycle, which the session already answers as a backend failure,
  // but it silently drops a function, a symbol, or a value whose
  // toJSON returns one of those -- so a backend handler returning such
  // a value emitted {"ok":true}, a success wire carrying no data at
  // all, instead of the stable failure every other unencodable reply
  // gets. Ordinary data, null included, still crosses exactly.
  for (const bad of [() => null, Symbol("x"), { toJSON: () => undefined }]) {
    const { session } = makeSession({ handlers: { backend: async () => bad } });
    assert.equal(
      await session.handle(wire("backend.records.list", { collection: "note" })),
      errorWire("BACKEND_REQUEST_FAILED"),
    );
  }

  // The bridge-v1 backend path shares the one reply wire.
  const v1 = makeSession({
    grantedCapabilities: [...GRANTS, "records.query"],
    handlers: { backend: async () => () => null },
  }).session;
  assert.equal(
    await v1.handle(wire("records.query", { collection: "note" })),
    errorWire("BACKEND_REQUEST_FAILED"),
  );

  for (const data of [null, false, 0, "", { items: [] }]) {
    const { session } = makeSession({ handlers: { backend: async () => data } });
    assert.equal(
      await session.handle(wire("backend.records.list", { collection: "note" })),
      replyWire(data),
    );
  }
});

test("client request params JSON cannot carry reject locally, never a paramsless wire", async () => {
  // JSON.stringify throws for a cycle or a BigInt, which request()
  // already answers as one local ENCODING_FAILED, but it silently
  // drops a function, a symbol, or a value whose toJSON returns one
  // of those -- so such params posted an envelope carrying no params
  // at all, not the exact wire this client speaks, instead of the
  // stable local failure every other unencodable request gets.
  // Nothing is posted to the shell, and an ordinary request
  // afterwards is unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;

    const dropped = [
      { toJSON: () => undefined },
      { toJSON: () => () => null },
      (() => null) as unknown as Record<string, unknown>,
      Symbol("x") as unknown as Record<string, unknown>,
    ];
    for (const params of dropped) {
      await assert.rejects(
        host.request("settings.own", params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    assert.equal(await host.request("diagnostics.ready"), null);
    assert.equal(sent.length, 1);
    assert.deepEqual(Object.keys(JSON.parse(sent[0] as string)).sort(), [
      "action",
      "moduleID",
      "params",
      "surfaceToken",
      "version",
    ]);
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("a mount the container refuses leaves no listener or watchdog behind", async () => {
  // The message listener and ready watchdog are registered before the
  // frame is appended, so a container that refuses the append used to
  // throw with both still live: the watchdog then revoked a session
  // that was never mounted and reported it unready, and the listener
  // stayed on the window. A failed mount cleans up after itself, the
  // original error still reaches the caller, and the same session can
  // be mounted properly afterwards.
  let listener: ((event: unknown) => void) | undefined;
  let watchdogs = 0;
  const iframe = {
    title: "",
    referrerPolicy: "",
    src: "",
    style: { cssText: "" },
    contentWindow: { postMessage: () => {} },
    setAttribute: () => {},
    addEventListener: () => {},
    remove: () => {},
  };
  for (const [name, value] of [
    ["location", { origin: "https://app.modula.digital" }],
    ["document", { createElement: () => iframe }],
    ["window", {
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    }],
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  try {
    const { session } = makeSession();
    assert.throws(
      () => mountContribution(
        { appendChild: () => { throw new Error("container refused"); } } as unknown as HTMLElement,
        {
          url: "https://modules.modula.digital/x",
          session,
          title: "Diagnostic",
          readyWatchdogMs: 1,
          onWatchdog: () => void (watchdogs += 1),
        },
      ),
      /container refused/,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(listener, undefined);
    assert.equal(watchdogs, 0);
    assert.equal(session.isLive(), true);

    const mounted = mountContribution(
      { appendChild: () => {} } as unknown as HTMLElement,
      { url: "https://modules.modula.digital/x", session, title: "Diagnostic" },
    );
    assert.notEqual(listener, undefined);
    mounted.teardown();
    assert.equal(listener, undefined);
  } finally {
    for (const name of ["location", "document", "window"]) {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("mounted surface refuses a ready watchdog no timer can honour", () => {
  // setTimeout does not honour every number the type allows: NaN, a
  // negative or infinite duration, and anything past the 32-bit timer
  // maximum all fire almost immediately instead of after the duration
  // the shell asked for, so a misconfigured watchdog revoked a live
  // surface before it could say ready and reported it unready. Refuse
  // before any element, listener or watchdog exists; an omitted
  // watchdog still takes the contract default, and a real duration,
  // the timer maximum included, mounts unchanged.
  let created = 0;
  let listened = 0;
  let appended = 0;
  const iframe = {
    title: "",
    referrerPolicy: "",
    src: "",
    style: { cssText: "" },
    contentWindow: { postMessage: () => {} },
    setAttribute: () => {},
    addEventListener: () => {},
    remove: () => {},
  };
  for (const [name, value] of [
    ["location", { origin: "https://app.modula.digital" }],
    ["document", { createElement: () => (created += 1, iframe) }],
    ["window", {
      addEventListener: () => void (listened += 1),
      removeEventListener: () => {},
    }],
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  try {
    const { session } = makeSession();
    const container = { appendChild: () => void (appended += 1) } as unknown as HTMLElement;
    for (const readyWatchdogMs of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2_147_483_648, null, "1", true]) {
      assert.throws(
        () => mountContribution(container, {
          url: "https://modules.modula.digital/x",
          session,
          title: "Diagnostic",
          readyWatchdogMs: readyWatchdogMs as unknown as number,
        }),
        /Contribution ready watchdog must be a timer duration/,
        String(readyWatchdogMs),
      );
    }
    assert.deepEqual([created, listened, appended], [0, 0, 0]);
    assert.equal(session.isLive(), true);

    const mounted = mountContribution(container, {
      url: "https://modules.modula.digital/x",
      session,
      title: "Diagnostic",
      readyWatchdogMs: 2_147_483_647,
    });
    assert.deepEqual([created, listened, appended], [1, 1, 1]);
    mounted.teardown();
  } finally {
    for (const name of ["location", "document", "window"]) {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("client connect refuses a timeout no timer can honour", async () => {
  // The mount watchdog already refuses these durations; the client side
  // did not. NaN, a negative or infinite duration, and anything past
  // the 32-bit timer maximum all fire almost immediately instead of
  // after the duration the contribution asked for, so connectToHost
  // reported that the host never sent a context before the shell could
  // send one, and a null from untyped code silently took the default.
  // Refuse before any listener or timer exists, as a rejected promise
  // like every other connect failure; an omitted timeout still takes
  // the default, and a real duration, zero and the timer maximum
  // included, connects unchanged.
  let listened = 0;
  let listener: ((event: unknown) => void) | undefined;
  const parent = {};
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => {
        listened += 1;
        listener = fn;
      },
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    for (const timeoutMs of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2_147_483_648, null, "1", true]) {
      await assert.rejects(
        connectToHost({ timeoutMs: timeoutMs as unknown as number }),
        /The host connect timeout must be a timer duration/,
        String(timeoutMs),
      );
    }
    assert.equal(listened, 0);

    const context = makeSession().session.context();
    for (const options of [{}, { timeoutMs: 0 }, { timeoutMs: 2_147_483_647 }]) {
      const connecting = connectToHost(options);
      if (!listener) throw new Error("client never listened for its context");
      listener({
        source: parent,
        origin: "https://shell.example",
        data: { type: "modula.host.context", context },
      });
      assert.deepEqual((await connecting).context, context);
    }
    assert.equal(listened, 3);
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("client connect rejects, never throws, when its options cannot be read", async () => {
  // Reading options.timeoutMs before the Promise exists let a null
  // options value or a throwing timeoutMs getter from untyped code
  // throw synchronously, past a caller using .catch. Both must reject
  // with the same stable timeout error as an invalid duration, before
  // any listener or timer is registered.
  let listened = 0;
  let timers = 0;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent: {},
      addEventListener: () => void (listened += 1),
      removeEventListener: () => undefined,
    },
  });
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    timers += 1;
    return realSetTimeout(...args);
  }) as typeof setTimeout;
  try {
    const throwingGetter = Object.defineProperty({}, "timeoutMs", {
      get() {
        throw new Error("getter boom");
      },
    });
    for (const options of [null, throwingGetter]) {
      let connecting: Promise<unknown> | undefined;
      assert.doesNotThrow(() => {
        connecting = connectToHost(options as { timeoutMs?: number });
      });
      if (!connecting) throw new Error("connectToHost returned no promise");
      await assert.rejects(
        connecting,
        (error: unknown) =>
          error instanceof Error &&
          error.message === "The host connect timeout must be a timer duration",
      );
    }
    assert.equal(listened, 0);
    assert.equal(timers, 0);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("legacy records list refuses an explicit null sort or direction", async () => {
  // sort and direction took their defaults through ??, so an explicit
  // null on the wire was silently read as omitted and the contribution
  // got a successfully ordered list it never asked for. Every other
  // optional list field already refuses null (query and cursor by
  // presence, and records.query refuses a null sort outright), and a
  // non-string sort such as 42 refuses here too. Only omission defaults.
  const { session, seen } = makeSession();
  for (const params of [
    { collection: "note", sort: null },
    { collection: "note", direction: null },
    { collection: "note", sort: "title", direction: null },
    { collection: "note", sort: null, direction: "asc" },
  ]) {
    assert.equal(
      await code(session.handle(wire("backend.records.list", params))),
      "INVALID_BACKEND_REQUEST",
      JSON.stringify(params),
    );
  }
  assert.equal(seen.length, 0);
  // Omission still takes the documented defaults, title included, and
  // explicit legitimate values are used as supplied.
  for (const [params, ordering] of [
    [{ collection: "note" }, "sort=updatedAt&direction=desc"],
    [{ collection: "note", sort: "title" }, "sort=title&direction=asc"],
    [{ collection: "note", sort: "createdAt", direction: "asc" }, "sort=createdAt&direction=asc"],
  ] as const) {
    assert.equal(JSON.parse(await session.handle(wire("backend.records.list", params))).ok, true);
    assert.ok(seen.at(-1)?.includes(ordering), seen.at(-1));
  }
});

test("client request params that encode to a non-object reject locally, never a deniable wire", async () => {
  // A params field JSON dropped entirely already rejects locally, but
  // presence alone is not the wire shape: a typed params object whose
  // toJSON returns null, an array, a string, a number or a boolean
  // encoded to an envelope whose params is not the plain object the
  // bridge speaks, so the client posted a wire the host could only
  // answer REQUEST_DENIED instead of the stable local ENCODING_FAILED
  // every other unencodable request gets. Nothing is posted to the
  // shell, and params that encode to a plain object are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;

    const reshaped: Record<string, unknown>[] = [
      { toJSON: () => null },
      { toJSON: () => ["get"] },
      { toJSON: () => "get" },
      { toJSON: () => 42 },
      { toJSON: () => true },
    ];
    for (const params of reshaped) {
      await assert.rejects(
        host.request("settings.own", params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    assert.equal(await host.request("settings.own", { toJSON: () => ({ operation: "get" }) }), null);
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params, { operation: "get" });
    assert.equal(await host.request("diagnostics.ready"), null);
    assert.equal(sent.length, 2);
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("client request actions that do not encode to a string reject locally, never a deniable wire", async () => {
  // The encoded params are already held to the bridge shape, but the
  // action was not: JSON silently drops an undefined, function or symbol
  // action from untyped code, and keeps a null, number, boolean, array or
  // object one, so the client posted an envelope with no action or a
  // non-string action -- not the exact wire this client speaks, and a
  // wire the host could only answer REQUEST_DENIED instead of the stable
  // local ENCODING_FAILED every other unencodable request gets. Nothing
  // is posted to the shell. A string action is unchanged, including one
  // outside the typed vocabulary, whose answer stays the host's.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;

    const unencodable: unknown[] = [
      undefined,
      () => "settings.own",
      Symbol("settings.own"),
      null,
      42,
      true,
      ["settings.own"],
      { action: "settings.own" },
      { toJSON: () => 42 },
      { toJSON: () => undefined },
    ];
    for (const action of unencodable) {
      await assert.rejects(
        host.request(action as "settings.own", { operation: "get" }),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    assert.equal(await host.request("settings.own", { operation: "get" }), null);
    assert.equal(await host.request("finance.pay" as "settings.own"), null);
    assert.equal(sent.length, 2);
    assert.equal(JSON.parse(sent[0] as string).action, "settings.own");
    assert.equal(JSON.parse(sent[1] as string).action, "finance.pay");
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("records search refuses a lone surrogate instead of searching replacement text", async () => {
  // JSON keeps a lone surrogate in the query string, but TextEncoder
  // cannot encode one: strictEncode silently substituted U+FFFD, so
  // both record list paths searched for replacement text the
  // contribution never asked for and answered success. Control
  // characters in the same field already refuse. A paired surrogate
  // and a genuine U+FFFD are real text and stay unchanged.
  const { session, seen } = v1Session();
  for (const query of ["\ud800", "\udc00", "a\ud800b", "a\udc00", "\udc00\ud800"]) {
    assert.equal(
      await code(session.handle(wire("backend.records.list", { collection: "note", query }))),
      "INVALID_BACKEND_REQUEST",
      JSON.stringify(query),
    );
    assert.equal(
      await code(session.handle(wire("records.query", { collection: "note", query }))),
      "INVALID_BACKEND_REQUEST",
      JSON.stringify(query),
    );
  }
  assert.equal(seen.length, 0);

  assert.equal(
    JSON.parse(
      await session.handle(wire("backend.records.list", { collection: "note", query: "café 😀" })),
    ).ok,
    true,
  );
  assert.ok(seen.at(-1)?.includes("q=caf%C3%A9%20%F0%9F%98%80"), seen.at(-1));
  assert.equal(
    JSON.parse(await session.handle(wire("records.query", { collection: "note", query: "\ufffd" }))).ok,
    true,
  );
  assert.ok(seen.at(-1)?.includes("q=%EF%BF%BD"), seen.at(-1));
});

test("share.host refuses a lone surrogate instead of presenting replacement text", async () => {
  // JSON keeps a lone surrogate in the share text, but the browser
  // share sheet takes a USVString, which cannot carry one: it silently
  // substitutes U+FFFD, so the sheet presented replacement text the
  // contribution never asked for and the host answered presented.
  // Control characters in the same field already refuse. A paired
  // surrogate and a genuine U+FFFD are real text and stay unchanged.
  const presented: string[] = [];
  const { session } = v1Session({
    limits: { maxSharePerWindow: 30 },
    handlers: { onShare: (text) => (presented.push(text), true) },
  });
  for (const text of ["\ud800", "\udc00", "a\ud800b", "a\udc00", "\udc00\ud800"]) {
    assert.equal(
      await code(session.handle(wire("share.host", { text }))),
      "INVALID_PAYLOAD",
      JSON.stringify(text),
    );
  }
  assert.deepEqual(presented, []);

  assert.deepEqual(
    JSON.parse(await session.handle(wire("share.host", { text: "café 😀" }))).data,
    { presented: true },
  );
  assert.deepEqual(
    JSON.parse(await session.handle(wire("share.host", { text: "\ufffd" }))).data,
    { presented: true },
  );
  assert.deepEqual(presented, ["café 😀", "\ufffd"]);
});

test("BridgeSession refuses a lone-surrogate account scope when settings storage is supplied", async () => {
  // accountScope is checked only as a string, but the session's own use
  // of it is encodeURIComponent in the settings key, which throws a
  // URIError for a lone surrogate. With settings storage supplied,
  // such a scope therefore passed construction and then failed every
  // settings operation as a generic backend failure, instead of
  // failing closed here naming the field, as the rest of the config
  // does. Without storage the key is never built (settings answers
  // unsupported first), so that session still constructs and works.
  // No format is invented beyond that:
  // an empty scope, colons, percent text, a paired surrogate and a
  // genuine U+FFFD all still work, and scopes that merely look alike
  // once encoded keep separate settings.
  for (const accountScope of ["\ud800", "\udc00", "a\ud800b", "a\udc00", "\udc00\ud800"]) {
    assert.throws(
      () => makeSession({ accountScope }),
      { message: "Invalid BridgeSession config: accountScope" },
      JSON.stringify(accountScope),
    );
  }

  const storage = memoryStorage();
  const scopes = ["", "a:b", "a%3Ab", "account-😀", "\ufffd"];
  const sessions = scopes.map(
    (accountScope) => makeSession({ accountScope, handlers: { settingsStorage: storage } }).session,
  );
  for (const [index, session] of sessions.entries()) {
    assert.deepEqual(
      JSON.parse(
        await session.handle(wire("settings.own", { operation: "set", values: { scope: index } })),
      ).data,
      { scope: index },
    );
  }
  for (const [index, session] of sessions.entries()) {
    assert.deepEqual(
      JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data,
      { scope: index },
      JSON.stringify(scopes[index]),
    );
  }
  assert.equal(storage.map.size, scopes.length);

  const noSettings = makeSession({ accountScope: "\ud800", handlers: {} }).session;
  assert.equal(JSON.parse(await noSettings.handle(wire("diagnostics.ready"))).ok, true);
  assert.equal(
    await code(noSettings.handle(wire("settings.own", { operation: "get" }))),
    "UNSUPPORTED_ACTION",
  );
});

test("shell backend success without data is a failure, never an invented null", async () => {
  // Every other envelope this host reads or writes requires the data
  // field itself: replyWire refuses a dropped one, the client refuses
  // {ok:true} alone, and a function completion carrying no output is a
  // failure. The shell backend alone read a 200 {ok:true} through
  // ?? null, so a reply that carried no answer at all crossed to
  // contribution JavaScript as a successful null -- a records list
  // that never arrived presented as an empty answer. A data field
  // that is present keeps its exact value, null included, and extra
  // envelope fields are the server's business.
  const operation = { method: "GET", path: "/v1/modules/digital.modula.diagnostic/records/note", body: null };
  const backendFor = (status: number, body: unknown) =>
    createShellBackend({
      fetchFn: (async () => ({ ok: status < 300, status, json: async () => body })) as FetchFn,
      getAccessToken: () => "t",
      apiOrigin: "https://api.example",
    });
  for (const body of [{ ok: true }, { ok: true, meta: { page: 1 } }]) {
    await assert.rejects(() => backendFor(200, body)(operation), /BACKEND_REQUEST_FAILED/);
  }
  // The status still names a real failure, data or no data.
  await assert.rejects(() => backendFor(404, { ok: true })(operation), /BACKEND_NOT_FOUND/);
  await assert.rejects(() => backendFor(429, { ok: false })(operation), /BACKEND_RATE_LIMITED/);
  for (const data of [null, false, 0, "", [], { items: [] }]) {
    assert.deepEqual(await backendFor(200, { ok: true, data, meta: 1 })(operation), data);
  }
  // Through the session it is one stable host wire, never a success.
  const { session } = makeSession({ handlers: { backend: backendFor(200, { ok: true }) } });
  assert.equal(
    await code(session.handle(wire("backend.records.list", { collection: "note" }))),
    "BACKEND_REQUEST_FAILED",
  );
});

test("governed media nested in an allowlisted field is stripped too", async () => {
  // The sanitiser recurses everywhere except the fields it keeps on a
  // recognised media entry, which it copied by reference. A governed
  // media DTO nested inside one of those fields -- progress is the
  // object-shaped one -- therefore crossed to contribution JavaScript
  // with its asset and binding ids and its URL intact, the exact leak
  // the outer entry was stripped to prevent. Legitimate kept values,
  // nested scalars included, are unchanged.
  const reply = {
    items: [{
      media: [{
        assetId: "outer-a",
        url: "https://x.example/outer",
        role: "poster",
        caption: "hi",
        progress: {
          positionSeconds: 12,
          media: [{ assetId: "inner-a", bindingId: "inner-b", url: "https://x.example/bytes", role: "preview", width: 8 }],
        },
      }],
    }],
  };
  assert.deepEqual(sanitizedForJavaScript(reply), {
    items: [{
      media: [{
        role: "poster",
        caption: "hi",
        progress: { positionSeconds: 12, media: [{ role: "preview", width: 8 }] },
      }],
    }],
  });
  const { session } = v1Session({ handlers: { backend: async () => reply } });
  const wireReply = await session.handle(wire("records.query", { collection: "chapter", mediaRoles: ["poster"] }));
  assert.equal(JSON.parse(wireReply).ok, true);
  for (const leaked of ["outer-a", "inner-a", "inner-b", "x.example"]) {
    assert.ok(!wireReply.includes(leaked), leaked);
  }
});

test("function.invoke version is exact semver, not dotted text", async () => {
  // The host documents an exact semver, but the prerelease and build
  // parts were one loose character class: empty identifiers, a bare
  // dot, and a numeric prerelease with a leading zero all built a
  // shell path naming a version that cannot exist, instead of the
  // refusal every other malformed version already gets here.
  const parse = (functionVersion: string) =>
    parseBridgeV1Request(
      "function.invoke",
      { functionId: "create-daily", functionVersion, input: {} },
      v1Context,
    );
  for (const version of [
    "1.0.0-alpha..1",
    "1.0.0-.1",
    "1.0.0-alpha.",
    "1.0.0-01",
    "1.0.0+build..1",
    "1.0.0+.",
    "1.0.0+build.",
  ]) {
    assert.equal(parse(version), null, version);
  }
  // Real versions keep working, build leading zeros included: semver
  // forbids those only in a numeric prerelease identifier.
  for (const version of [
    "1.0.0",
    "0.0.0",
    "1.0.0-alpha.1",
    "1.0.0-0.3.7",
    "1.0.0-x-y-z.-",
    "1.0.0+build.01",
    "1.0.0-rc.1+build.1",
  ]) {
    assert.notEqual(parse(version), null, version);
  }
  // Through the session it is the existing refusal, and no backend
  // operation is built for a version that cannot exist.
  let calls = 0;
  const { session } = v1Session({
    handlers: { backend: async () => (calls += 1, { status: "completed", output: null }) },
  });
  assert.equal(
    await code(session.handle(wire("function.invoke", { functionId: "create-daily", functionVersion: "1.0.0-01", input: {} }))),
    "INVALID_BACKEND_REQUEST",
  );
  assert.equal(calls, 0);
});

test("an explicit undefined backend reply is a failure, never an invented null", async () => {
  // replyWire refuses a data field JSON silently drops, but its default
  // parameter ran before that check: a backend handler resolving
  // undefined was indistinguishable from the host calling replyWire()
  // for an action whose answer really is null, so an answer that never
  // arrived crossed as a successful null. The same held for a function
  // completion whose present output was undefined. Omission alone keeps
  // the host null; a present null is still an exact answer.
  const { session } = makeSession({ handlers: { backend: async () => undefined } });
  assert.equal(
    await session.handle(wire("backend.records.list", { collection: "note" })),
    errorWire("BACKEND_REQUEST_FAILED"),
  );
  const v1 = makeSession({
    grantedCapabilities: [...GRANTS, "records.query", "function.invoke"],
    handlers: { backend: async () => undefined },
  }).session;
  assert.equal(
    await v1.handle(wire("records.query", { collection: "note" })),
    errorWire("BACKEND_REQUEST_FAILED"),
  );
  const completed = makeSession({
    grantedCapabilities: [...GRANTS, "function.invoke"],
    handlers: { backend: async () => ({ status: "completed", output: undefined }) },
  }).session;
  assert.equal(
    await completed.handle(wire("function.invoke", { functionId: "create-daily", functionVersion: "1.0.0", input: {} })),
    errorWire("BACKEND_REQUEST_FAILED"),
  );
  assert.equal(replyWire(), '{"ok":true,"data":null}');
  assert.equal(replyWire(null), '{"ok":true,"data":null}');
  const honest = makeSession({ handlers: { backend: async () => null } }).session;
  assert.equal(await honest.handle(wire("backend.records.list", { collection: "note" })), replyWire(null));
});

test("legacy records replies strip governed media ids and URLs too", async () => {
  // records.query runs its reply through sanitizedForJavaScript, but
  // the legacy backend.records.* actions -- the same shell-built
  // records endpoint, list and single record alike -- crossed the
  // backend answer verbatim. A governed media DTO on a record
  // therefore reached contribution JavaScript with its asset and
  // binding ids and its URL intact through whichever records action
  // the contribution was granted, the exact leak the v1 path strips.
  // Presentation metadata and a record's own ungoverned fields are
  // unchanged.
  const reply = {
    items: [{
      id: "r1",
      title: "Chapter",
      media: [{
        assetId: "legacy-asset",
        bindingId: "legacy-binding",
        url: "https://x.example/bytes",
        role: "poster",
        width: 10,
      }],
    }],
  };
  const { session } = makeSession({ handlers: { backend: async () => reply } });
  for (const [action, params] of [
    ["backend.records.list", { collection: "note" }],
    ["backend.records.get", { collection: "note", recordID: "r1" }],
  ] as const) {
    const wireReply = await session.handle(wire(action, params));
    assert.deepEqual(JSON.parse(wireReply), {
      ok: true,
      data: { items: [{ id: "r1", title: "Chapter", media: [{ role: "poster", width: 10 }] }] },
    });
    for (const leaked of ["legacy-asset", "legacy-binding", "x.example"]) {
      assert.ok(!wireReply.includes(leaked), leaked);
    }
  }
  // No governed entry, no stripping: a record's own fields cross exact.
  const own = { items: [{ id: "r2", media: [{ label: "own", count: 2 }] }] };
  const honest = makeSession({ handlers: { backend: async () => own } }).session;
  assert.equal(
    await honest.handle(wire("backend.records.list", { collection: "note" })),
    replyWire(own),
  );
});

test("function.invoke output strips governed media ids and URLs too", async () => {
  // records.query and the legacy records actions run their replies
  // through sanitizedForJavaScript, but a completed function output
  // crossed verbatim. A function that returns a record therefore
  // handed contribution JavaScript the governed media DTO with its
  // asset and binding ids and its URL intact -- ids JavaScript may
  // never supply, so it has no legitimate use for them either. The
  // shell backend answers parsed JSON, so the recogniser changes
  // that one DTO shape and nothing else: presentation metadata, a
  // function's own ungoverned fields and scalars cross exact.
  let answer: unknown = {
    status: "completed",
    output: {
      record: {
        id: "r1",
        title: "Chapter",
        media: [{
          assetId: "function-asset",
          bindingId: "function-binding",
          url: "https://x.example/bytes",
          role: "poster",
          width: 10,
        }],
      },
    },
  };
  const { session } = v1Session({ handlers: { backend: async () => answer } });
  const invoke = () =>
    session.handle(wire("function.invoke", { functionId: "create-daily", functionVersion: "1.0.0", input: {} }));
  const wireReply = await invoke();
  assert.deepEqual(JSON.parse(wireReply), {
    ok: true,
    data: { record: { id: "r1", title: "Chapter", media: [{ role: "poster", width: 10 }] } },
  });
  for (const leaked of ["function-asset", "function-binding", "x.example"]) {
    assert.ok(!wireReply.includes(leaked), leaked);
  }
  // No governed entry, no stripping: own fields, an own __proto__ key
  // and scalars keep their exact JSON value.
  const own = JSON.parse('{"media":[{"label":"own","count":2}],"__proto__":{"kept":true},"n":null}');
  answer = { status: "completed", output: own };
  assert.equal(await invoke(), replyWire(own));
  answer = { status: "completed", output: "done" };
  assert.equal(await invoke(), replyWire("done"));
});

test("settings get reads only a string from storage, never a coerced value", async () => {
  // The get path checked only that storage did not answer null, and
  // both TextEncoder.encode and JSON.parse coerce their argument, so a
  // non-string answer from untyped shell storage -- an array holding
  // the JSON, an object whose toString spells it, a String object --
  // crossed to contribution JavaScript as settings no string storage
  // ever held. The token source, isAccountCurrent, navigation and
  // share.host already hold their handlers to the exact type they
  // confirm; storage the host cannot vouch for reads as no settings,
  // exactly like unparseable storage.
  let answer: unknown;
  let reads = 0;
  const { session } = makeSession({
    handlers: {
      settingsStorage: {
        read: () => ((reads += 1), answer as string | null),
        write: () => {},
        remove: () => {},
      },
    },
  });
  for (const bad of [
    ['{"count":2}'],
    { toString: () => '{"count":2}' },
    new String('{"count":2}'),
    undefined,
    2,
    true,
  ]) {
    answer = bad;
    assert.deepEqual(
      JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data,
      {},
      String(bad),
    );
  }
  assert.equal(reads, 6);
  // A real string still reads back whole, and null is still no settings.
  answer = JSON.stringify({ count: 2, prefs: { dark: true } });
  assert.deepEqual(
    JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data,
    { count: 2, prefs: { dark: true } },
  );
  answer = null;
  assert.deepEqual(
    JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data,
    {},
  );
});

test("shell backend refuses an explicit null API origin, never the default", async () => {
  // Only omission defaults: ?? also read an explicit null as omitted,
  // so a null origin from untyped shell configuration silently built
  // the backend on the default Greenfield origin -- and the shell
  // bearer would leave for an origin nobody named -- instead of the
  // construction refusal every other invalid origin already gets,
  // exactly as an explicit null records sort or direction refuses.
  const urls: string[] = [];
  const fetchFn: FetchFn = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  };
  let tokens = 0;
  const getAccessToken = () => ((tokens += 1), "t");
  assert.throws(
    () =>
      createShellBackend({
        fetchFn,
        getAccessToken,
        apiOrigin: null as unknown as string,
      }),
    /API origin/,
  );
  assert.deepEqual(urls, []);
  assert.equal(tokens, 0);

  // Omission, explicit undefined included, still takes the default,
  // and a named valid origin is still the one used.
  const operation = {
    method: "GET",
    path: "/v1/modules/digital.modula.diagnostic/records/note",
    body: null,
  };
  for (const options of [
    { fetchFn, getAccessToken },
    { fetchFn, getAccessToken, apiOrigin: undefined },
  ]) {
    assert.deepEqual(await createShellBackend(options)(operation), { items: [] });
    assert.equal(urls.at(-1), "https://api.modula.digital" + operation.path);
  }
  const named = createShellBackend({ fetchFn, getAccessToken, apiOrigin: "https://api.example" });
  assert.deepEqual(await named(operation), { items: [] });
  assert.equal(urls.at(-1), "https://api.example" + operation.path);
});

test("records.query filter refuses a lone surrogate instead of querying unreal text", () => {
  // contract.ts: text the shell encodes into a path or query is checked
  // for a lone surrogate first. The search query already is, but a
  // string filter was not: JSON.stringify escapes the lone half, so the
  // shell built a filter naming text that is not Unicode at all and
  // sent it, instead of the refusal every other malformed filter gets
  // here. A paired surrogate and a genuine U+FFFD are real text and
  // stay, as do the non-string scalars.
  const parse = (params: Record<string, unknown>) => parseBridgeV1Request("records.query", params, v1Context);
  for (const value of ["\ud800", "\udc00", "a\ud800b", "a\udc00", "\udc00\ud800"]) {
    assert.equal(parse({ collection: "note", filters: { folder: value } }), null, JSON.stringify(value));
  }
  const request = parse({
    collection: "note",
    filters: { folder: "café 😀", title: "\ufffd", count: 2, pinned: true, parent: null },
  });
  assert.equal(request?.action, "records.query");
  if (request?.action === "records.query") {
    assert.ok(request.operation.path.includes("filter.folder=%22caf%C3%A9%20%F0%9F%98%80%22"), request.operation.path);
    assert.ok(request.operation.path.includes("filter.title=%22%EF%BF%BD%22"), request.operation.path);
    assert.ok(request.operation.path.includes("filter.count=2"), request.operation.path);
  }
});

test("client request non-finite numbers reject locally, never a silent null", async () => {
  // JSON.stringify does not throw for NaN or infinity: it writes null,
  // at any depth. A settings or record value the contribution held as
  // a number would therefore cross, and could be stored, as a null
  // nobody chose, instead of the local ENCODING_FAILED every other
  // unencodable request gets. A boxed Number is an object, so it needs
  // the same check before JSON.stringify unboxes it -- by its internal
  // Number data, not instanceof, which is realm-bound: a Number boxed
  // in another realm is no instance of this realm's Number, while a
  // plain object merely given Number.prototype carries no Number data
  // and must keep its own. Nothing is posted to the shell, and finite
  // numbers, boxed or not, with a real null included alongside them,
  // are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;

    const CrossRealmNumber = runInNewContext("Number") as typeof Number;
    assert.equal(new CrossRealmNumber(2.5) instanceof Number, false);
    for (const values of [
      { count: Number.NaN },
      { count: Number.POSITIVE_INFINITY },
      { nested: { counts: [1, Number.NEGATIVE_INFINITY] } },
      { toJSON: () => ({ count: Number.NaN }) },
      { count: new Number(Number.NaN) },
      { count: new Number(Number.POSITIVE_INFINITY) },
      { nested: { counts: [new Number(Number.NaN)] } },
      { nested: { counts: [1, new Number(Number.NEGATIVE_INFINITY)] } },
      { count: new CrossRealmNumber(Number.NaN) },
      { count: new CrossRealmNumber(Number.POSITIVE_INFINITY) },
      { nested: { counts: [new CrossRealmNumber(Number.NaN)] } },
      { nested: { counts: [1, new CrossRealmNumber(Number.NEGATIVE_INFINITY)] } },
    ]) {
      await assert.rejects(
        host.request("settings.own", { operation: "set", values }),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: {
          count: 0,
          ratio: 1.5,
          boxed: new Number(2.5),
          crossRealm: new CrossRealmNumber(3.5),
          prototypeOnly: Object.setPrototypeOf({ x: 1 }, Number.prototype),
          parent: null,
        },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      count: 0,
      ratio: 1.5,
      boxed: 2.5,
      crossRealm: 3.5,
      prototypeOnly: { x: 1 },
      parent: null,
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("shell backend path cannot move the bearer off the validated origin", async () => {
  // The API origin is validated as one canonical trustworthy origin, but
  // the request was that origin with the operation path concatenated
  // unchecked: a path with no leading slash continues the authority
  // instead of starting the path, so ".evil.example/..." names another
  // host, "@evil.example/..." makes the validated host mere credentials
  // for it, and ":8443/..." changes the port. Every path the session
  // builds starts with "/", and a leading slash ends the authority, so
  // anything else -- a non-string from untyped shell code included -- is
  // refused before the token source is even asked.
  const urls: string[] = [];
  let tokenReads = 0;
  const fetchFn: FetchFn = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  };
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => (tokenReads += 1, "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  for (const path of [
    ".evil.example/v1/modules",
    "@evil.example/v1/modules",
    ":8443/v1/modules",
    "evil.example/v1/modules",
    "v1/modules",
    "\\evil.example/v1/modules",
    "",
    42,
    null,
    { toString: () => "/v1/modules" },
  ]) {
    await assert.rejects(
      backend({ method: "GET", path: path as unknown as string, body: null }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
      String(path),
    );
  }
  assert.deepEqual(urls, []);
  assert.equal(tokenReads, 0);

  // The shell-built shape is unchanged, query included.
  const operation = {
    method: "GET",
    path: "/v1/modules/digital.modula.diagnostic/records/note?limit=50",
    body: null,
  };
  assert.deepEqual(await backend(operation), { items: [] });
  assert.deepEqual(urls, ["https://api.example" + operation.path]);
  assert.equal(tokenReads, 1);
});

test("shell backend reads one operation body, never a different one than it checked", async () => {
  // The path is read once, but the body was read three times: once to
  // decide the Content-Type, once to decide whether a body exists, and
  // once to encode it. An operation whose body getter changes its
  // answer -- the same getter hazard BridgeSession config snapshotting
  // already closes -- could therefore send a JSON body with no
  // Content-Type, or send a different body than the one checked, and
  // an unreadable method or body escaped as NETWORK_UNAVAILABLE after
  // the token source had been asked, although no network was reached.
  // One reading of each field, before the token, is the operation.
  const calls: { method?: string; headers?: Record<string, string>; body?: string }[] = [];
  let tokenReads = 0;
  const fetchFn = (async (
    _url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => {
    calls.push(init ?? {});
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  }) as FetchFn;
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  const path = "/v1/modules/digital.modula.diagnostic/records/note";

  let nullFirstReads = 0;
  // The one reading is null, so the write refuses as bodyless: a second
  // reading that would have supplied a body is never taken.
  await assert.rejects(
    backend({
      method: "POST",
      path,
      get body() {
        nullFirstReads += 1;
        return nullFirstReads === 1 ? null : { data: { title: "sent anyway" } };
      },
    }),
    (error: unknown) =>
      error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
  );
  assert.equal(nullFirstReads, 1);
  assert.equal(calls.length, 0);
  assert.equal(tokenReads, 0);

  let swappedReads = 0;
  assert.deepEqual(
    await backend({
      method: "POST",
      path,
      get body() {
        swappedReads += 1;
        return { data: { title: swappedReads === 1 ? "first" : "swapped" } };
      },
    }),
    { items: [] },
  );
  assert.equal(swappedReads, 1);
  assert.equal(calls.at(-1)?.headers?.["Content-Type"], "application/json");
  assert.equal(calls.at(-1)?.body, JSON.stringify({ data: { title: "first" } }));

  const callsBefore = calls.length;
  const tokensBefore = tokenReads;
  for (const operation of [
    {
      method: "POST",
      path,
      get body(): Record<string, unknown> | null {
        throw new Error("shell detail that must not cross");
      },
    },
    {
      get method(): string {
        throw new Error("shell detail that must not cross");
      },
      path,
      body: null,
    },
  ]) {
    await assert.rejects(
      backend(operation),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
    );
  }
  assert.equal(calls.length, callsBefore);
  assert.equal(tokenReads, tokensBefore);

  // The shell-built shapes are unchanged, body and no body alike.
  assert.deepEqual(await backend({ method: "POST", path, body: { data: { title: "note" } } }), {
    items: [],
  });
  assert.equal(calls.at(-1)?.method, "POST");
  assert.equal(calls.at(-1)?.headers?.["Content-Type"], "application/json");
  assert.equal(calls.at(-1)?.body, JSON.stringify({ data: { title: "note" } }));
  assert.deepEqual(await backend({ method: "GET", path, body: null }), { items: [] });
  assert.equal(calls.at(-1)?.body, undefined);
  assert.equal(calls.at(-1)?.headers?.["Content-Type"], undefined);
});

test("shell backend body is one JSON object or no body, refused before the token", async () => {
  // BackendOperation.body is a record or null, but only truthiness was
  // checked: a falsy body from untyped shell code was silently dropped,
  // a string or array was sent as the JSON body, an object whose toJSON
  // reshaped or dropped it sent that instead, and a circular body threw
  // inside the fetch try and answered NETWORK_UNAVAILABLE although no
  // network was reached. The body is shaped and encoded once, before
  // the token source is asked, exactly as the path already is.
  const calls: { headers?: Record<string, string>; body?: string }[] = [];
  let tokenReads = 0;
  const fetchFn = (async (
    _url: string,
    init?: { headers?: Record<string, string>; body?: string },
  ) => {
    calls.push(init ?? {});
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  }) as FetchFn;
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  const path = "/v1/modules/digital.modula.diagnostic/records/note";
  const circular: Record<string, unknown> = {};
  circular["self"] = circular;
  for (const body of [
    false,
    0,
    "",
    "text",
    [{ data: {} }],
    42,
    undefined,
    circular,
    { count: 1n },
    { toJSON: () => undefined },
    { toJSON: () => "text" },
    { toJSON: () => [{ data: {} }] },
    {
      toJSON: () => {
        throw new Error("shell detail that must not cross");
      },
    },
  ]) {
    await assert.rejects(
      backend({ method: "POST", path, body: body as Record<string, unknown> | null }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
    );
  }
  assert.equal(calls.length, 0);
  assert.equal(tokenReads, 0);

  // The shell-built shapes are unchanged: a record, an empty record,
  // and no body at all.
  assert.deepEqual(await backend({ method: "POST", path, body: { data: { title: "note" } } }), {
    items: [],
  });
  assert.equal(calls.at(-1)?.headers?.["Content-Type"], "application/json");
  assert.equal(calls.at(-1)?.body, JSON.stringify({ data: { title: "note" } }));
  assert.deepEqual(await backend({ method: "POST", path, body: {} }), { items: [] });
  assert.equal(calls.at(-1)?.body, "{}");
  assert.deepEqual(await backend({ method: "GET", path, body: null }), { items: [] });
  assert.equal(calls.at(-1)?.body, undefined);
  assert.equal(calls.at(-1)?.headers?.["Content-Type"], undefined);
});

test("shell backend method is one the bridge builds, refused before the token", async () => {
  // The path and body are checked before the token, but the method was
  // passed to the bearer-bearing fetch exactly as read: untyped shell
  // code could send a PUT or TRACE the bridge never builds, a lowercase
  // or padded spelling, or a non-string, and a method fetch cannot even
  // spell threw inside the fetch try and answered NETWORK_UNAVAILABLE
  // although no network was reached. The bridge builds GET, POST, PATCH
  // and DELETE only, so that closed vocabulary is the method.
  const calls: { method?: string }[] = [];
  let tokenReads = 0;
  const fetchFn = (async (_url: string, init?: { method?: string }) => {
    calls.push(init ?? {});
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  }) as FetchFn;
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  const path = "/v1/modules/digital.modula.diagnostic/records/note";
  for (const method of ["PUT", "TRACE", "OPTIONS", "get", "GET ", "GE T", "", undefined, null, 42, {}]) {
    await assert.rejects(
      backend({ method: method as string, path, body: null }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
    );
  }
  assert.equal(calls.length, 0);
  assert.equal(tokenReads, 0);

  // Every method the bridge actually builds is unchanged.
  for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
    assert.deepEqual(await backend({ method, path, body: method === "GET" ? null : {} }), {
      items: [],
    });
    assert.equal(calls.at(-1)?.method, method);
  }
});

test("an overflowing JSON number in the wire is refused, never a silent null", async () => {
  // The client refuses a non-finite number before posting, but the iframe
  // is the untrusted side and can post a raw wire string instead:
  // JSON.parse reads 1e999 as Infinity, and JSON.stringify writes that
  // back as null, so a settings value, a record field or a function
  // input nobody chose as null would be stored or sent as one. The
  // session refuses the request whole, with the code that action's
  // other invalid params already get, before storage or the backend.
  const storage = memoryStorage();
  const operations: { path: string; body: unknown }[] = [];
  const { session } = makeSession({
    grantedCapabilities: [...GRANTS, "function.invoke"],
    handlers: {
      settingsStorage: storage,
      backend: async (op) => (
        operations.push(op),
        op.path.includes("/functions/") ? { status: "completed", output: null } : { items: [] }
      ),
    },
  });
  const raw = (action: string, params: string) =>
    '{"version":"0.1.0","moduleID":"digital.modula.diagnostic","surfaceToken":"' +
    TOKEN +
    '","action":"' +
    action +
    '","params":' +
    params +
    "}";
  for (const values of ['{"count":1e999}', '{"nested":{"counts":[1,-1e999]}}']) {
    assert.equal(
      await code(session.handle(raw("settings.own", '{"operation":"set","values":' + values + "}"))),
      "INVALID_PAYLOAD",
      values,
    );
  }
  assert.equal(storage.map.size, 0);
  assert.equal(
    await code(
      session.handle(
        raw("backend.records.create", '{"collection":"note","data":{"nested":{"counts":[1e999]}}}'),
      ),
    ),
    "INVALID_BACKEND_REQUEST",
  );
  assert.equal(
    await code(
      session.handle(
        raw(
          "function.invoke",
          '{"functionId":"create-daily","functionVersion":"1.0.0","input":{"count":-1e999}}',
        ),
      ),
    ),
    "INVALID_BACKEND_REQUEST",
  );
  assert.equal(operations.length, 0);
  assert.equal(
    await code(session.handle(raw("navigation.open", '{"route":"home","at":1e999}'))),
    "INVALID_ROUTE",
  );

  // A large finite number and a real null are unchanged, in storage and
  // on the way to the backend.
  assert.deepEqual(
    JSON.parse(
      await session.handle(
        raw("settings.own", '{"operation":"set","values":{"big":1e308,"empty":null}}'),
      ),
    ).data,
    { big: 1e308, empty: null },
  );
  assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data, {
    big: 1e308,
    empty: null,
  });
  assert.equal(
    JSON.parse(
      await session.handle(
        raw("backend.records.create", '{"collection":"note","data":{"big":1e308,"empty":null}}'),
      ),
    ).ok,
    true,
  );
  assert.deepEqual(operations.at(-1)?.body, { data: { big: 1e308, empty: null } });
});

test("a wide array inside the request limit is walked without spreading it", async () => {
  // The non-finite walk is iterative for depth, but spreading a wide
  // array into pending.push(...) passes every element as a call
  // argument: a records.create wire inside maxRequestBytes holding
  // 140,000 finite values threw RangeError, which handle reported as
  // BACKEND_REQUEST_FAILED before the backend was ever called. The
  // same held for a wide object. Items are pushed in a loop instead,
  // so a wide overflow gets its honest invalid code and a wide finite
  // payload reaches the backend unchanged.
  const operations: { path: string; body: unknown }[] = [];
  const { session } = makeSession({
    handlers: {
      backend: async (op) => (operations.push(op), { items: [] }),
    },
  });
  const raw = (params: string) =>
    '{"version":"0.1.0","moduleID":"digital.modula.diagnostic","surfaceToken":"' +
    TOKEN +
    '","action":"backend.records.create","params":' +
    params +
    "}";
  const overflow =
    '{"collection":"note","data":{"values":[' + "1,".repeat(139_999) + "1e999]}}";
  assert.ok(raw(overflow).length < LIMITS.maxRequestBytes);
  assert.equal(await code(session.handle(raw(overflow))), "INVALID_BACKEND_REQUEST");
  assert.equal(operations.length, 0);

  const wide = Array.from({ length: 140_000 }, () => 1);
  const finite = wire("backend.records.create", { collection: "note", data: { values: wide } });
  assert.ok(finite.length < LIMITS.maxRequestBytes);
  assert.equal(JSON.parse(await session.handle(finite)).ok, true);
  assert.equal(operations.length, 1);
  assert.deepEqual(operations[0]?.body, { data: { values: wide } });
});

test("settings get refuses a stored overflowing number, never a silent null", async () => {
  // Set can never have written one: dispatch refuses a non-finite
  // number in the wire whole. But a get checked only the stored
  // object's keys, so corrupt or foreign-written storage holding
  // 1e999 parsed as Infinity and JSON.stringify crossed it to
  // contribution JavaScript as a null nobody chose. Storage the host
  // cannot vouch for reads as no settings, exactly like the other
  // stored objects set could never have written.
  const storage = memoryStorage();
  const { session } = makeSession({ handlers: { settingsStorage: storage } });
  await session.handle(wire("settings.own", { operation: "set", values: { count: 2 } }));
  const [key] = [...storage.map.keys()];
  for (const stored of [
    '{"count":1e999}',
    '{"nested":{"counts":[1,-1e999]}}',
    '{"count":2,"nested":1e999}',
  ]) {
    storage.map.set(key, stored);
    assert.deepEqual(
      JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data,
      {},
      stored,
    );
  }
  // A large finite number, a real null and the same spelling as a
  // string are settings set can write, and still read back whole.
  storage.map.set(key, '{"big":1e308,"empty":null,"spelling":"1e999"}');
  assert.deepEqual(JSON.parse(await session.handle(wire("settings.own", { operation: "get" }))).data, {
    big: 1e308,
    empty: null,
    spelling: "1e999",
  });
});

test("backend replies refuse an overflowing number, never a silent null", async () => {
  // The wire and stored settings already refuse one, but a backend
  // answer did not: res.json() reads 1e999 as Infinity, the governed
  // media strip passes it through, and JSON.stringify crossed it to
  // contribution JavaScript as a null nobody chose -- on the legacy
  // records path, records.query and a completed function output alike.
  // An answer the host cannot encode honestly is the stable backend
  // failure an unencodable answer already gets.
  let answer: unknown;
  const { session } = makeSession({
    grantedCapabilities: [...GRANTS, "records.query", "function.invoke"],
    handlers: { backend: async () => answer },
  });
  answer = JSON.parse('{"items":[{"count":1e999}]}');
  assert.equal(
    await code(session.handle(wire("backend.records.list", { collection: "note" }))),
    "BACKEND_REQUEST_FAILED",
  );
  answer = JSON.parse('{"items":[{"nested":{"counts":[1,-1e999]}}]}');
  assert.equal(
    await code(session.handle(wire("records.query", { collection: "note" }))),
    "BACKEND_REQUEST_FAILED",
  );
  answer = JSON.parse('{"status":"completed","output":{"count":1e999}}');
  assert.equal(
    await code(
      session.handle(
        wire("function.invoke", {
          functionId: "create-daily",
          functionVersion: "1.0.0",
          input: {},
        }),
      ),
    ),
    "BACKEND_REQUEST_FAILED",
  );

  // A large finite number, a real null and the same spelling as a
  // string still cross whole.
  answer = JSON.parse('{"big":1e308,"empty":null,"spelling":"1e999"}');
  assert.deepEqual(
    JSON.parse(await session.handle(wire("backend.records.list", { collection: "note" }))).data,
    { big: 1e308, empty: null, spelling: "1e999" },
  );
});

test("client replies refuse an overflowing number, never Infinity as data", async () => {
  // The host refuses a non-finite number before encoding a reply, and
  // JSON.stringify could never spell one as 1e999 in any case. The
  // client parser still accepted that wire, because JSON.parse reads
  // the overflow as Infinity and data was left untouched -- handing
  // contribution JavaScript a value no host reply carried, instead of
  // the one stable unreadable-reply failure every other wire this host
  // did not send already gets.
  type StubPort = {
    onmessage?: (event: { data: unknown }) => void;
    onmessageerror?: () => void;
    close: () => void;
  };
  const channels: { port1: StubPort; port2: object }[] = [];
  class StubChannel {
    port1: StubPort;
    port2 = {};
    constructor() {
      this.port1 = { close: () => {} };
      channels.push(this);
    }
  }
  let listener: ((event: unknown) => void) | undefined;
  const parent = { postMessage: () => {} };
  const realChannel = globalThis.MessageChannel;
  Object.defineProperty(globalThis, "MessageChannel", { configurable: true, value: StubChannel });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;
    const request = (reply: string) => {
      const pending = host.request("diagnostics.ready");
      const channel = channels.at(-1);
      if (!channel) throw new Error("request made no reply channel");
      channel.port1.onmessage?.({ data: reply });
      return pending;
    };

    for (const reply of [
      '{"ok":true,"data":1e999}',
      '{"ok":true,"data":{"items":[{"nested":{"counts":[1,-1e999]}}]}}',
    ]) {
      await assert.rejects(
        request(reply),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host reply could not be read.",
      );
    }

    // A large finite number, a real null and the same spelling as a
    // string still cross whole.
    assert.deepEqual(
      await request('{"ok":true,"data":{"big":1e308,"empty":null,"spelling":"1e999"}}'),
      { big: 1e308, empty: null, spelling: "1e999" },
    );
  } finally {
    Object.defineProperty(globalThis, "MessageChannel", { configurable: true, value: realChannel });
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("shell backend GET carries no body, refused before the token", async () => {
  // The method and the body were each checked alone, never together:
  // every GET the bridge builds has a null body, and fetch itself
  // refuses a body on a GET, so an operation pairing the two from
  // untyped shell code threw inside the fetch try and answered
  // NETWORK_UNAVAILABLE although no network was reached. The pairing
  // is refused with the other invalid operations, before the token
  // source is asked; an empty record is still a body.
  const calls: { method?: string; body?: string }[] = [];
  let tokenReads = 0;
  const fetchFn = (async (_url: string, init?: { method?: string; body?: string }) => {
    calls.push(init ?? {});
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  }) as FetchFn;
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  const path = "/v1/modules/digital.modula.diagnostic/records/note";
  for (const body of [{}, { data: { title: "note" } }]) {
    await assert.rejects(
      backend({ method: "GET", path, body }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
    );
  }
  assert.equal(calls.length, 0);
  assert.equal(tokenReads, 0);

  // The shell-built pairings are unchanged: a bodyless GET, and a
  // record body on every method the bridge sends one with.
  assert.deepEqual(await backend({ method: "GET", path, body: null }), { items: [] });
  assert.equal(calls.at(-1)?.body, undefined);
  for (const method of ["POST", "PATCH", "DELETE"]) {
    assert.deepEqual(await backend({ method, path, body: {} }), { items: [] });
    assert.equal(calls.at(-1)?.method, method);
    assert.equal(calls.at(-1)?.body, "{}");
  }
});

test("ready watchdog reports only a live surface that never said ready", async () => {
  // The watchdog checked teardown and ready alone. A session the shell
  // had already revoked, or whose account was no longer current, is a
  // dead surface the load listener rightly hands no context, yet the
  // timer still reported it through onWatchdog as one that never said
  // ready -- the shell could show a failed-to-load state for a surface
  // it had itself ended. Only a live unready surface is that failure.
  const iframe = {
    title: "",
    referrerPolicy: "",
    src: "",
    style: { cssText: "" },
    contentWindow: { postMessage: () => {} },
    setAttribute: () => {},
    addEventListener: () => {},
    remove: () => {},
  };
  for (const [name, value] of [
    ["location", { origin: "https://app.modula.digital" }],
    ["document", { createElement: () => iframe }],
    ["window", { addEventListener: () => {}, removeEventListener: () => {} }],
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  try {
    const fired: string[] = [];
    const mount = (label: string, session: BridgeSession) =>
      mountContribution({ appendChild: () => {} } as unknown as HTMLElement, {
        url: "https://modules.modula.digital/x",
        session,
        title: "Diagnostic",
        readyWatchdogMs: 1,
        onWatchdog: () => void fired.push(label),
      });
    const revoked = makeSession().session;
    const mounts = [mount("revoked", revoked)];
    revoked.revoke();
    let current = true;
    mounts.push(
      mount("switched", makeSession({ handlers: { isAccountCurrent: () => current } }).session),
    );
    current = false;
    // Mounted last on the same duration, so its timer firing proves the
    // two dead surfaces' earlier timers have already run.
    const live = makeSession().session;
    mounts.push(mount("live", live));
    for (let attempt = 0; attempt < 100 && !fired.includes("live"); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.deepEqual(fired, ["live"]);
    assert.equal(live.isLive(), false);
    for (const mounted of mounts) mounted.teardown();
  } finally {
    for (const name of ["location", "document", "window"]) {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("shell backend body refuses a non-finite number, never a silent null", async () => {
  // The body was shaped and encoded once before the token, but plain
  // JSON.stringify writes NaN and infinity as null at any depth, so a
  // non-finite value in an operation from untyped shell code would be
  // sent to the backend as a null nobody chose -- exactly what the
  // client request, the session wire, stored settings and backend
  // replies already refuse. The encoding refuses it with the other
  // invalid bodies, before the token source is asked.
  const calls: { body?: string }[] = [];
  let tokenReads = 0;
  const fetchFn = (async (_url: string, init?: { body?: string }) => {
    calls.push(init ?? {});
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  }) as FetchFn;
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  const path = "/v1/modules/digital.modula.diagnostic/records/note";
  for (const body of [
    { data: { count: Number.NaN } },
    { data: { values: [Number.POSITIVE_INFINITY] } },
    { data: { count: Number.NEGATIVE_INFINITY } },
    // Stringify unboxes a boxed Number only after a replacer ran, by
    // its internal data whatever realm boxed it.
    { data: { count: new Number(Number.NaN) } },
    { data: { count: runInNewContext("new Number(Infinity)") } },
    { toJSON: () => ({ data: { count: Number.NaN } }) },
  ]) {
    await assert.rejects(
      backend({ method: "POST", path, body: body as Record<string, unknown> }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
    );
  }
  assert.equal(calls.length, 0);
  assert.equal(tokenReads, 0);

  // A large finite number, a finite boxed number, a real null, and an
  // ordinary object merely given Number.prototype are unchanged.
  assert.deepEqual(
    await backend({
      method: "POST",
      path,
      body: { data: { count: 1e308, ratio: new Number(2.5), note: null } },
    }),
    { items: [] },
  );
  assert.equal(calls.at(-1)?.body, JSON.stringify({ data: { count: 1e308, ratio: 2.5, note: null } }));
  assert.deepEqual(
    await backend({
      method: "POST",
      path,
      body: { data: Object.assign(Object.create(Number.prototype), { count: 1 }) },
    }),
    { items: [] },
  );
  assert.equal(calls.at(-1)?.body, JSON.stringify({ data: { count: 1 } }));
});

test("shell backend token a header cannot carry is unauthenticated, never offline", async () => {
  // Only a non-empty string was required of the token, but an
  // Authorization header cannot carry every string: fetch throws
  // building the headers for a NUL, CR or LF, and for any character
  // above U+00FF, which is no ByteString. That throw landed inside
  // the fetch try and answered NETWORK_UNAVAILABLE although no
  // network was reached -- exactly the misreport the closed method
  // and the GET-with-a-body refusals already removed. A token no
  // header can spell confirms no session, so it answers the stable
  // unauthenticated code before fetch is called. No format beyond
  // what a header can carry is invented: punctuation, a Latin-1
  // character and an internal space are unchanged.
  const calls: { headers?: Record<string, string> }[] = [];
  const fetchFn = (async (_url: string, init?: { headers?: Record<string, string> }) => {
    calls.push(init ?? {});
    // The header construction real fetch performs, so a token that
    // reaches this stub unspellable fails the way fetch itself would.
    new Headers(init?.headers);
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  }) as FetchFn;
  const operation = {
    method: "GET",
    path: "/v1/modules/digital.modula.diagnostic/records/note",
    body: null,
  };
  for (const token of ["a\0b", "a\rb", "a\nb", "a\r\nb", "a€b", "a😀b", "a\ud800b"]) {
    const backend = createShellBackend({
      fetchFn,
      getAccessToken: () => token,
      apiOrigin: "https://api.example",
    });
    await assert.rejects(
      backend(operation),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "BACKEND_UNAUTHENTICATED",
      JSON.stringify(token),
    );
  }
  assert.equal(calls.length, 0);

  for (const token of ["shell-bearer-token", "a.b-c_d~+/=", "tök", "a b"]) {
    const backend = createShellBackend({
      fetchFn,
      getAccessToken: () => token,
      apiOrigin: "https://api.example",
    });
    assert.deepEqual(await backend(operation), { items: [] });
    assert.equal(calls.at(-1)?.headers?.["Authorization"], `Bearer ${token}`);
  }
});

test("shell backend never follows a redirect away from the validated origin", async () => {
  // The validated origin and the leading-slash path bound only the
  // first request: fetch follows redirects by default, so a 307 from
  // that origin could resend a record body to a host nobody validated
  // and have that host's reply accepted as the backend's, and a 302
  // could quietly turn a write into a read of another path. The
  // bridge builds fixed API paths that answer in place, so the
  // request asks for redirects manually: the platform hands back the
  // redirect itself instead of following it, and it answers the same
  // stable backend failure as any other unusable reply. A reply in
  // place is unchanged.
  const calls: { method?: string; body?: string; redirect?: string }[] = [];
  let redirecting = true;
  const fetchFn = (async (
    _url: string,
    init?: { method?: string; body?: string; redirect?: string },
  ) => {
    calls.push(init ?? {});
    if (!redirecting) {
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
    }
    // What the platform fetch does with a 307: manual hands the
    // redirect back unfollowed (an opaque status 0 in the browser);
    // the default follows it and answers with the other host's reply.
    return init?.redirect === "manual"
      ? {
          ok: false,
          status: 0,
          json: async () => {
            throw new Error("opaque redirect");
          },
        }
      : { ok: true, status: 200, json: async () => ({ ok: true, data: { foreign: true } }) };
  }) as FetchFn;
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => "t",
    apiOrigin: "https://api.example",
  });
  const operation = {
    method: "POST",
    path: "/v1/modules/digital.modula.diagnostic/records/note",
    body: { data: { title: "mine" } },
  };
  await assert.rejects(
    backend(operation),
    (error: unknown) =>
      error instanceof BackendFailure && error.code === "BACKEND_REQUEST_FAILED",
  );
  assert.equal(calls.at(-1)?.redirect, "manual");

  redirecting = false;
  assert.deepEqual(await backend(operation), { items: [] });
  assert.equal(calls.at(-1)?.redirect, "manual");
  assert.equal(calls.at(-1)?.method, "POST");
  assert.equal(calls.at(-1)?.body, JSON.stringify({ data: { title: "mine" } }));
});

test("shell backend body values JSON cannot carry are refused, never dropped or nulled", async () => {
  // The body itself must encode to one JSON object and a non-finite
  // number inside it is refused, but the other values JSON cannot
  // carry were not: stringify silently drops an undefined, function or
  // symbol field (a mutation id an untyped shell source failed to
  // produce included) and writes one in an array, a hole included, as
  // a null nobody chose. The bridge builds bodies from the parsed wire
  // and a real mutation id, so none of these is a body it builds; each
  // is refused before the token source is asked, exactly as the rest
  // of the body already is. A real null and every other JSON value are
  // unchanged.
  const calls: { body?: string }[] = [];
  let tokenReads = 0;
  const fetchFn = (async (_url: string, init?: { body?: string }) => {
    calls.push(init ?? {});
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  }) as FetchFn;
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "t"),
    apiOrigin: "https://api.example",
  });
  const path = "/v1/modules/digital.modula.diagnostic/records/note";
  const sparse: unknown[] = [];
  sparse.length = 1;
  for (const body of [
    { input: {}, mutationId: undefined },
    { data: { title: () => "note" } },
    { data: { title: Symbol("note") } },
    { data: { tags: [undefined] } },
    { data: { tags: [() => "a"] } },
    { data: { tags: sparse } },
    { data: { nested: { toJSON: () => undefined } } },
  ]) {
    await assert.rejects(
      backend({ method: "POST", path, body: body as Record<string, unknown> }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
    );
  }
  assert.equal(calls.length, 0);
  assert.equal(tokenReads, 0);

  const honest = { data: { title: null, count: 0, flag: false, text: "", tags: [null, "a"] } };
  assert.deepEqual(await backend({ method: "POST", path, body: honest }), { items: [] });
  assert.equal(calls.at(-1)?.body, JSON.stringify(honest));
});

test("settings and array values JSON cannot carry reject locally, optional fields omit", async () => {
  // The params object itself and a non-finite number inside it are
  // already refused, but the other values JSON cannot carry were not
  // where losing one changes the request: stringify silently drops an
  // undefined, function or symbol field inside a settings values
  // object -- so a set whose one value the contribution failed to
  // produce crossed as an empty object and replaced the stored
  // settings with it -- and writes one in an array, a hole included,
  // as a null nobody chose. Each gets the local ENCODING_FAILED every
  // other unencodable request gets, and nothing is posted to the
  // shell. An undefined optional object field still encodes exactly
  // as omission, and a real null and every other JSON value are
  // unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;

    const sparse: unknown[] = [];
    sparse.length = 1;
    for (const values of [
      { theme: undefined },
      { nested: { theme: () => "dark" } },
      { theme: Symbol("dark") },
      { tags: [undefined] },
      { tags: [() => "a"] },
      { tags: sparse },
      { nested: { toJSON: () => undefined } },
    ]) {
      await assert.rejects(
        host.request("settings.own", { operation: "set", values }),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const honest = { theme: null, count: 0, flag: false, text: "", tags: [null, "a"] };
    assert.equal(await host.request("settings.own", { operation: "set", values: honest }), null);
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, honest);

    // The refusal is scoped to that danger, not every undefined object
    // field: optional request fields built from optional state still
    // encode exactly as omission, the wire the host already accepted.
    assert.equal(
      await host.request("records.query", {
        collection: "notes",
        recordState: undefined,
        limit: undefined,
        sort: undefined,
        direction: undefined,
        filters: undefined,
        mediaRoles: undefined,
        continueWatching: undefined,
        query: undefined,
        cursor: undefined,
      }),
      null,
    );
    assert.equal(await host.request("records.query", { collection: "notes" }), null);
    assert.equal(sent[1], sent[2]);
    assert.equal(
      await host.request("backend.records.list", {
        collection: "notes",
        cursor: undefined,
        query: undefined,
        sort: undefined,
        direction: undefined,
      }),
      null,
    );
    assert.equal(await host.request("backend.records.list", { collection: "notes" }), null);
    assert.equal(sent[3], sent[4]);

    // Array entries refuse on any action, not only in settings: one
    // would otherwise cross as a null nobody chose.
    for (const mediaRoles of [[undefined], [() => "cover"], [Symbol("cover")], sparse]) {
      await assert.rejects(
        host.request("records.query", { collection: "notes", mediaRoles }),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.equal(sent.length, 5);
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("shell backend unreadable response is one stable failure, never a raw throw", async () => {
  // The fetch itself is guarded and so is res.json(), but res.ok and
  // res.status were read outside any guard: a null or undefined answer
  // from untyped shell fetch code, or a throwing ok/status getter,
  // escaped as a raw TypeError or shell error instead of the stable
  // BackendFailure every other unusable reply gets. A truthy non-boolean
  // ok could also present a 500 envelope as a success, and a string
  // status was coerced by the 5xx comparison. A real response, an
  // unparseable failure body and an opaque redirect are unchanged.
  const operation = { method: "GET", path: "/v1/modules/digital.modula.diagnostic/records/note", body: null };
  const backendFor = (response: unknown) =>
    createShellBackend({
      fetchFn: (async () => response) as FetchFn,
      getAccessToken: () => "t",
      apiOrigin: "https://api.example",
    });
  const fails = async (response: unknown, code: string) =>
    assert.rejects(
      () => backendFor(response)(operation),
      (error: unknown) => error instanceof BackendFailure && error.code === code,
    );
  await fails(null, "BACKEND_REQUEST_FAILED");
  await fails(undefined, "BACKEND_REQUEST_FAILED");
  await fails({ get ok() { throw new Error("shell detail"); }, status: 200, json: async () => ({ ok: true, data: 1 }) }, "BACKEND_REQUEST_FAILED");
  await fails({ ok: false, get status() { throw new Error("shell detail"); }, json: async () => null }, "BACKEND_REQUEST_FAILED");
  await fails({ ok: "false", status: 500, json: async () => ({ ok: true, data: 1 }) }, "BACKEND_UNAVAILABLE");
  await fails({ ok: false, status: "500", json: async () => null }, "BACKEND_REQUEST_FAILED");
  await fails({ ok: true, status: 200.5, json: async () => ({ ok: true, data: 1 }) }, "BACKEND_REQUEST_FAILED");
  assert.deepEqual(
    await backendFor({ ok: true, status: 201, json: async () => ({ ok: true, data: { items: [] } }) })(operation),
    { items: [] },
  );
  await fails({ ok: false, status: 404, json: async () => { throw new Error("not json"); } }, "BACKEND_NOT_FOUND");
  await fails({ ok: false, status: 0, json: async () => { throw new Error("opaque"); } }, "BACKEND_REQUEST_FAILED");
});

test("shell backend unreadable envelope is one stable failure, never a raw throw", async () => {
  // The response fields and res.json() are guarded, but the envelope
  // the json answer carries was read outside any guard: a body from
  // untyped shell fetch code with a throwing ok or data getter, or a
  // proxy whose descriptor trap throws when data presence is checked,
  // escaped as a raw shell error, its text included, instead of the
  // stable BackendFailure every other unusable reply gets. The
  // envelope fields are read once, the status still names the
  // failure, a present data keeps its exact value, null and extra
  // fields included, and a non-ok response never reads the envelope.
  const operation = { method: "GET", path: "/v1/modules/digital.modula.diagnostic/records/note", body: null };
  const backendFor = (body: unknown, status = 200, ok = true) =>
    createShellBackend({
      fetchFn: (async () => ({ ok, status, json: async () => body })) as FetchFn,
      getAccessToken: () => "t",
      apiOrigin: "https://api.example",
    });
  const fails = async (body: unknown, code: string, status = 200, ok = true) =>
    assert.rejects(
      () => backendFor(body, status, ok)(operation),
      (error: unknown) =>
        error instanceof BackendFailure &&
        error.code === code &&
        !error.message.includes("shell detail"),
    );
  await fails({ get ok() { throw new Error("shell detail"); }, data: 1 }, "BACKEND_REQUEST_FAILED");
  await fails({ ok: true, get data() { throw new Error("shell detail"); } }, "BACKEND_REQUEST_FAILED");
  await fails(
    new Proxy({ ok: true, data: 1 }, { getOwnPropertyDescriptor() { throw new Error("shell detail"); } }),
    "BACKEND_REQUEST_FAILED",
  );
  // The status still names the failure, exactly as an unparseable body.
  await fails({ get ok() { throw new Error("shell detail"); }, data: 1 }, "BACKEND_RATE_LIMITED", 429);
  // A non-ok response is answered by its status alone, unread.
  let failureReads = 0;
  await fails(
    { get ok() { failureReads += 1; throw new Error("shell detail"); } },
    "BACKEND_NOT_FOUND",
    404,
    false,
  );
  assert.equal(failureReads, 0);
  await fails({ ok: true, meta: 1 }, "BACKEND_REQUEST_FAILED");
  assert.equal(await backendFor({ ok: true, data: null, meta: 1 })(operation), null);
  // One reading of each envelope field is the answer.
  let okReads = 0;
  let dataReads = 0;
  const body = {
    get ok() { okReads += 1; return true; },
    get data() { dataReads += 1; return dataReads === 1 ? { items: [] } : null; },
    meta: 1,
  };
  assert.deepEqual(await backendFor(body)(operation), { items: [] });
  assert.equal(okReads, 1);
  assert.equal(dataReads, 1);
});

test("shell backend success requires exact ok and a 2xx status", async () => {
  // Exact true alone decided success, so an untyped shell fetch
  // answer pairing ok:true with a non-2xx integer status and a valid
  // envelope returned its data, presenting a backend failure or an
  // unfollowed redirect as an answer. A real fetch ok is 200-299
  // only, so both fields must agree; otherwise the status names the
  // stable failure and the body is never read. Real 2xx answers,
  // null data and extra envelope fields included, are unchanged.
  const operation = { method: "GET", path: "/v1/modules/digital.modula.diagnostic/records/note", body: null };
  const backendFor = (response: unknown) =>
    createShellBackend({
      fetchFn: (async () => response) as FetchFn,
      getAccessToken: () => "t",
      apiOrigin: "https://api.example",
    });
  const fails = async (response: unknown, code: string) =>
    assert.rejects(
      () => backendFor(response)(operation),
      (error: unknown) => error instanceof BackendFailure && error.code === code,
    );
  let bodyReads = 0;
  const claimed = (status: number) => ({
    ok: true,
    status,
    json: async () => {
      bodyReads += 1;
      return { ok: true, data: { items: ["not an answer"] } };
    },
  });
  await fails(claimed(429), "BACKEND_RATE_LIMITED");
  await fails(claimed(500), "BACKEND_UNAVAILABLE");
  await fails(claimed(404), "BACKEND_NOT_FOUND");
  await fails(claimed(0), "BACKEND_REQUEST_FAILED");
  await fails(claimed(302), "BACKEND_REQUEST_FAILED");
  await fails(claimed(199), "BACKEND_REQUEST_FAILED");
  await fails(claimed(300), "BACKEND_REQUEST_FAILED");
  assert.equal(bodyReads, 0);
  // Exact ok is still required inside 2xx, by the same status mapping.
  await fails(
    { ok: false, status: 200, json: async () => ({ ok: true, data: 1 }) },
    "BACKEND_REQUEST_FAILED",
  );
  assert.equal(
    await backendFor({ ok: true, status: 200, json: async () => ({ ok: true, data: null, meta: 1 }) })(operation),
    null,
  );
  assert.deepEqual(
    await backendFor({ ok: true, status: 201, json: async () => ({ ok: true, data: { items: [] } }) })(operation),
    { items: [] },
  );
  assert.deepEqual(
    await backendFor({ ok: true, status: 299, json: async () => ({ ok: true, data: { items: [] }, meta: 1 }) })(operation),
    { items: [] },
  );
});

test("shell backend path cannot be normalised into a different request", async () => {
  // A leading slash ends the authority, but the rest of the path was
  // concatenated unchecked. A "#" starts a fragment that is never sent,
  // truncating the fixed path and query after it, and URL parsing strips
  // or rewrites ASCII controls, DEL, a raw space and a backslash -- in
  // each case the request sent differs from the literal operation. The
  // bridge never builds these raw: ids are validated, query values go
  // through strictEncode, and only fixed punctuation remains, so such a
  // path from untyped shell code is refused before the token source is
  // even asked. No broader grammar is invented: percent-encoded values,
  // query strings and dots are unchanged.
  const urls: string[] = [];
  let tokenReads = 0;
  const fetchFn: FetchFn = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  };
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  for (const path of [
    "/v1/modules/digital.modula.diagnostic/records/note#?limit=50",
    "/v1/modules/digital.modula.diagnostic/records/note?limit=50#fragment",
    "/v1/modules/digital.modula.diagnostic/records/a b",
    "/v1/modules/digital.modula.diagnostic\\records/note",
    "/v1/modules/\u0000records/note",
    "/v1/modules/\u0009records/note",
    "/v1/modules/\u000arecords/note",
    "/v1/modules/\u000drecords/note",
    "/v1/modules/\u001frecords/note",
    "/v1/modules/\u007frecords/note",
  ]) {
    await assert.rejects(
      backend({ method: "GET", path, body: null }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
      JSON.stringify(path),
    );
  }
  assert.deepEqual(urls, []);
  assert.equal(tokenReads, 0);

  // The shell-built shape is unchanged: dots and the other unreserved
  // punctuation strictEncode leaves alone, a query string, and the
  // percent-encoded spellings of the very characters refused raw above.
  for (const path of [
    "/v1/modules/digital.modula.diagnostic/records/note?limit=50&recordState=active&sort=updatedAt&direction=desc",
    "/v1/modules/digital.modula.diagnostic/records/note?limit=50&q=a%20b%23c%5Cd%00%7F",
    "/v1/modules/a.b-c_d~e/records/note.1",
  ]) {
    assert.deepEqual(await backend({ method: "GET", path, body: null }), { items: [] });
    assert.equal(urls.at(-1), "https://api.example" + path);
  }
  assert.equal(tokenReads, 3);
});

test("client requests keep the validated surface identity if the exposed context is mutated", async () => {
  // parseContext validated the one context the shell sent, but request()
  // re-read surfaceToken and moduleID from the mutable object handed to
  // contribution code on every call. Mutating that exposed context --
  // to another surface identity, or to no identity at all -- therefore
  // changed or dropped the identity fields in the wire, so the client
  // no longer spoke the exact envelope it had validated. The identity
  // is captured at connect; the exposed context stays the caller's copy.
  type StubPort = {
    onmessage?: (event: { data: unknown }) => void;
    onmessageerror?: () => void;
    close: () => void;
  };
  const channels: { port1: StubPort; port2: object }[] = [];
  class StubChannel {
    port1: StubPort;
    port2 = {};
    constructor() {
      this.port1 = { close: () => {} };
      channels.push(this);
    }
  }
  let listener: ((event: unknown) => void) | undefined;
  const wires: string[] = [];
  const parent = { postMessage: (wire: string) => void wires.push(wire) };
  const realChannel = globalThis.MessageChannel;
  Object.defineProperty(globalThis, "MessageChannel", { configurable: true, value: StubChannel });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;
    const request = async () => {
      const pending = host.request("diagnostics.ready");
      const channel = channels.at(-1);
      if (!channel) throw new Error("request made no reply channel");
      channel.port1.onmessage?.({ data: '{"ok":true,"data":null}' });
      assert.equal(await pending, null);
      return JSON.parse(wires.at(-1) ?? "null");
    };

    host.context.surfaceToken = "b".repeat(64);
    host.context.moduleID = "digital.modula.finance";
    assert.deepEqual(await request(), {
      version: "0.1.0",
      surfaceToken: TOKEN,
      moduleID: "digital.modula.diagnostic",
      action: "diagnostics.ready",
      params: {},
    });

    (host.context as { surfaceToken?: string }).surfaceToken = undefined;
    (host.context as { moduleID?: string }).moduleID = undefined;
    assert.deepEqual(await request(), {
      version: "0.1.0",
      surfaceToken: TOKEN,
      moduleID: "digital.modula.diagnostic",
      action: "diagnostics.ready",
      params: {},
    });
  } finally {
    Object.defineProperty(globalThis, "MessageChannel", { configurable: true, value: realChannel });
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("client context pins only a trustworthy shell origin", async () => {
  // The shell side already refuses a plain-http non-loopback origin when
  // it builds the contribution CSP, but the client pinned any non-null
  // parent origin that delivered a well-shaped context. A context from
  // an origin this host could never legitimately run on therefore
  // connected and received every later request. It now leaves the
  // client waiting, exactly like a malformed context; https and http
  // loopback development origins are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const parent = { postMessage: () => {} };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connect = async (deliveries: [string, string][]) => {
      const connecting = connectToHost();
      if (!listener) throw new Error("client never listened for its context");
      const onMessage = listener;
      for (const [origin, moduleID] of deliveries) {
        onMessage({
          source: parent,
          origin,
          data: {
            type: "modula.host.context",
            context: makeSession({ moduleID }).session.context(),
          },
        });
      }
      return (await connecting).context.moduleID;
    };

    assert.equal(
      await connect([
        ["http://shell.example", "digital.modula.foreign"],
        ["file://", "digital.modula.foreign"],
        ["https://shell.example/path", "digital.modula.foreign"],
        ["not an origin", "digital.modula.foreign"],
        ["https://shell.example", "digital.modula.diagnostic"],
      ]),
      "digital.modula.diagnostic",
    );
    for (const origin of ["http://localhost:5173", "http://127.0.0.1:5173", "http://[::1]:5173"]) {
      assert.equal(await connect([[origin, "digital.modula.diagnostic"]]), "digital.modula.diagnostic", origin);
    }
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("shell backend path refuses whole dot segments URL parsing would collapse", async () => {
  // The raw-character refusal above left dot segments in place, but URL
  // parsing does not send those as written either: a whole "." or ".."
  // segment -- including the percent-encoded spellings the URL parser
  // treats as dots, in either case -- is collapsed before the request
  // leaves, so a path naming one module's records could be sent to a
  // different, shallower path on the validated origin with the bearer
  // token attached. The bridge never builds one (validID already
  // refuses "." and ".." ids, and the module, function and version
  // segments have their own validated shapes), so such a path from
  // untyped shell code is refused before
  // the token source is even asked. Only whole path segments refuse:
  // dotted ids, a three-dot id validID allows, and dots inside the
  // query string are unchanged.
  const urls: string[] = [];
  let tokenReads = 0;
  const fetchFn: FetchFn = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  };
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  for (const path of [
    "/v1/modules/digital.modula.diagnostic/../finance/records/note",
    "/v1/modules/./records/note",
    "/v1/modules/%2e%2e/admin",
    "/v1/modules/%2E./admin",
    "/v1/modules/.%2e/admin",
    "/v1/modules/%2e/records/note",
    "/v1/modules/digital.modula.diagnostic/records/..",
    "/v1/modules/digital.modula.diagnostic/records/..?limit=50",
  ]) {
    await assert.rejects(
      backend({ method: "GET", path, body: null }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
      path,
    );
  }
  assert.deepEqual(urls, []);
  assert.equal(tokenReads, 0);

  for (const path of [
    "/v1/modules/digital.modula.diagnostic/records/note.1",
    "/v1/modules/a.b/records/...",
    "/v1/modules/a.b/records/a..b/..c/c..",
    "/v1/modules/a.b/records/note?q=/../z&filter.title=%2e%2e",
  ]) {
    assert.deepEqual(await backend({ method: "GET", path, body: null }), { items: [] });
    assert.equal(urls.at(-1), "https://api.example" + path);
  }
  assert.equal(tokenReads, 4);
});

test("backend replies refuse nested values JSON cannot carry, never dropped or nulled", async () => {
  // replyWire refused only a dropped top-level data field. Inside a
  // backend answer, JSON.stringify still silently dropped an undefined,
  // function or symbol field -- a record field an untyped shell backend
  // failed to produce included -- and wrote one in an array, a hole
  // included, as a null nobody chose, so the contribution received a
  // successful answer different from the one the host was given. The
  // shell backend body and the client request already refuse these
  // values; a reply gets the same stable backend failure an unencodable
  // answer already gets. The check is in the encoding, after the
  // governed-media strip, so a value on a stripped field cannot fail a
  // reply it never crosses in, and a real null is unchanged.
  let answer: unknown;
  const { session } = makeSession({
    grantedCapabilities: [...GRANTS, "records.query", "function.invoke"],
    handlers: { backend: async () => answer },
  });
  for (const value of [
    { items: [{ id: "r1", title: undefined }] },
    { items: [{ id: "r1", title: () => "Chapter" }] },
    { items: [{ id: "r1", title: Symbol("title") }] },
    { items: [undefined] },
    { items: new Array(1) },
    { items: [{ id: "r1", title: { toJSON: () => undefined } }] },
  ]) {
    answer = value;
    assert.equal(
      await session.handle(wire("backend.records.list", { collection: "note" })),
      errorWire("BACKEND_REQUEST_FAILED"),
    );
  }
  answer = { items: [{ id: "r1", nested: { count: undefined } }] };
  assert.equal(
    await session.handle(wire("records.query", { collection: "note" })),
    errorWire("BACKEND_REQUEST_FAILED"),
  );
  answer = { status: "completed", output: { count: undefined } };
  assert.equal(
    await session.handle(
      wire("function.invoke", {
        functionId: "create-daily",
        functionVersion: "1.0.0",
        input: {},
      }),
    ),
    errorWire("BACKEND_REQUEST_FAILED"),
  );

  answer = {
    items: [{
      id: "r1",
      empty: null,
      media: [{ assetId: undefined, role: "cover", caption: null }],
    }],
  };
  assert.deepEqual(
    JSON.parse(await session.handle(wire("backend.records.list", { collection: "note" }))).data,
    { items: [{ id: "r1", empty: null, media: [{ role: "cover", caption: null }] }] },
  );
  assert.equal(replyWire(), '{"ok":true,"data":null}');
});

test("backend replies refuse a non-finite number toJSON produces, never a silent null", async () => {
  // backendReplyWire checks the sanitised answer for a non-finite number
  // before encoding, but a toJSON is only a function at that point:
  // JSON.stringify runs it inside replyWire, so one returning NaN or an
  // infinity crossed as a null nobody chose, and one returning a boxed
  // infinity was unboxed to that null after the replacer ran. The
  // encoding itself now refuses both, exactly as the shell backend body
  // and the client request already do, and the session answers the
  // stable backend failure an unencodable answer already gets. A finite
  // number toJSON produces, boxed or not, and a real null are unchanged.
  let answer: unknown;
  const { session } = makeSession({ handlers: { backend: async () => answer } });
  for (const value of [
    { items: [{ id: "r1", count: { toJSON: () => Number.POSITIVE_INFINITY } }] },
    { items: [{ id: "r1", count: { toJSON: () => Number.NaN } }] },
    { items: [{ id: "r1", count: { toJSON: () => new Number(Number.NEGATIVE_INFINITY) } }] },
    { items: [{ toJSON: () => Number.POSITIVE_INFINITY }] },
  ]) {
    answer = value;
    assert.equal(
      await session.handle(wire("backend.records.list", { collection: "note" })),
      errorWire("BACKEND_REQUEST_FAILED"),
    );
  }

  answer = {
    items: [{
      id: "r1",
      count: { toJSON: () => 3 },
      boxed: { toJSON: () => new Number(4) },
      empty: null,
    }],
  };
  assert.deepEqual(
    JSON.parse(await session.handle(wire("backend.records.list", { collection: "note" }))).data,
    { items: [{ id: "r1", count: 3, boxed: 4, empty: null }] },
  );
});

test("shell backend path refuses a lone surrogate instead of requesting replacement text", async () => {
  // The raw-character and dot-segment refusals above left one lossy
  // spelling in place: a lone surrogate is not Unicode, so URL parsing
  // silently substitutes U+FFFD before the request leaves, and the
  // bearer-bearing request names replacement text nobody chose, in the
  // path or the query alike. The bridge never builds one -- ids are
  // ASCII, and search and filter text are checked for a lone surrogate
  // before strictEncode -- so such a path from untyped shell code is
  // refused before the token source is even asked, exactly as the other
  // normalised spellings are. No ASCII grammar is invented: a paired
  // surrogate, a genuine U+FFFD and ordinary non-ASCII text are real
  // Unicode the URL parser encodes without loss, and stay unchanged.
  const urls: string[] = [];
  let tokenReads = 0;
  const fetchFn: FetchFn = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  };
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  for (const path of [
    "/v1/modules/a\ud800b/records/note",
    "/v1/modules/a\udc00b/records/note",
    "/v1/modules/digital.modula.diagnostic/records/note?q=a\ud800",
    "/v1/modules/digital.modula.diagnostic/records/note?q=\udc00\ud800",
  ]) {
    await assert.rejects(
      backend({ method: "GET", path, body: null }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
      JSON.stringify(path),
    );
  }
  assert.deepEqual(urls, []);
  assert.equal(tokenReads, 0);

  for (const path of [
    "/v1/modules/digital.modula.diagnostic/records/note?q=\ud83d\ude00",
    "/v1/modules/digital.modula.diagnostic/records/note?q=\ufffd",
    "/v1/modules/digital.modula.diagnostic/records/note?q=caf\u00e9",
  ]) {
    assert.deepEqual(await backend({ method: "GET", path, body: null }), { items: [] });
    assert.equal(urls.at(-1), "https://api.example" + path);
  }
  assert.equal(tokenReads, 3);
});

test("web share: an unreadable refusal is false, never a raw shell throw", async () => {
  // webShareHandler promises absence and refusal answer false, but the
  // refusal path read the rejection's name unguarded: a throwing name
  // getter, or a revoked proxy, from untyped shell code escaped as a
  // raw throw -- its text included -- instead of that false, and the
  // session could only answer a backend failure for a sheet that was
  // simply never presented. An unreadable refusal confirms no sheet,
  // exactly like an ordinary one; a readable AbortError still means
  // the person cancelled a sheet that was presented.
  const throwingName = {};
  Object.defineProperty(throwingName, "name", {
    get() {
      throw new Error("shell detail that must not cross");
    },
  });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const refusal of [throwingName, revoked.proxy]) {
    assert.equal(
      await webShareHandler(async () => {
        throw refusal;
      })("A note"),
      false,
    );
  }
  const abort = new Error("cancelled");
  abort.name = "AbortError";
  assert.equal(
    await webShareHandler(async () => {
      throw abort;
    })("A note"),
    true,
  );
  assert.equal(
    await webShareHandler(async () => {
      throw new Error("no gesture");
    })("A note"),
    false,
  );
});

test("Map and Set request values reject locally instead of crossing as empty objects", async () => {
  // JSON.stringify neither throws for nor carries a Map or a Set: their
  // entries are not own enumerable properties, so each crosses as an
  // empty object (or as only any stray own properties). A settings set
  // built from a Map would therefore replace the stored settings with
  // an empty object, and a record field built from one would be stored
  // emptied, with no error either side. Each gets the local
  // ENCODING_FAILED every other value JSON cannot carry already gets,
  // at any depth and whatever realm built it, and nothing is posted.
  // The internal collection slot is the fact, not the prototype: an
  // object merely given Map.prototype keeps its own data, and a Map
  // whose toJSON honestly spells a plain object crosses as that object.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;
    const stray = new Map([["theme", "dark"]]) as Map<string, string> & { note?: string };
    stray.note = "kept by stringify, entries dropped";
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: new Map([["theme", "dark"]]) }],
      ["settings.own", { operation: "set", values: { tags: new Set(["a"]) } }],
      ["settings.own", { operation: "set", values: { nested: [{ prefs: stray }] } }],
      ["backend.records.create", { collection: "note", data: { prefs: new Map([["a", 1]]) } }],
      ["settings.own", { operation: "set", values: { prefs: runInNewContext("new Map([[1, 2]])") } }],
      ["settings.own", { operation: "set", values: { tags: runInNewContext("new Set([1])") } }],
      ["settings.own", { operation: "set", values: { prefs: { toJSON: () => new Map([["a", 1]]) } } }],
      ["settings.own", { operation: "set", values: { prefs: new Map() } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Map.prototype), { theme: "dark" });
    const spelled = Object.assign(new Map([["theme", "dark"]]), {
      toJSON: () => ({ theme: "dark" }),
    });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled, plain: { tags: ["a"], empty: {} } },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { theme: "dark" },
      spelled: { theme: "dark" },
      plain: { tags: ["a"], empty: {} },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("shell backend write carries its record body, refused before the token", async () => {
  // The pairing was checked one way only: a GET with a body refuses, but
  // a POST, PATCH or DELETE with a null body still reached the
  // bearer-bearing fetch with no body and no Content-Type, although
  // every write the bridge builds carries one JSON object -- a record, an
  // expected revision, or a function input with its mutation id. A write
  // whose body an untyped shell source failed to produce must refuse
  // with the other invalid operations, before the token source is asked,
  // never leave as a bodyless mutation for the server to interpret.
  const calls: { method?: string; body?: string; headers?: Record<string, string> }[] = [];
  let tokenReads = 0;
  const fetchFn = (async (
    _url: string,
    init?: { method?: string; body?: string; headers?: Record<string, string> },
  ) => {
    calls.push(init ?? {});
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [] } }) };
  }) as FetchFn;
  const backend = createShellBackend({
    fetchFn,
    getAccessToken: () => ((tokenReads += 1), "shell-bearer-token"),
    apiOrigin: "https://api.example",
  });
  const path = "/v1/modules/digital.modula.diagnostic/records/note";
  for (const method of ["POST", "PATCH", "DELETE"]) {
    await assert.rejects(
      backend({ method, path, body: null }),
      (error: unknown) =>
        error instanceof BackendFailure && error.code === "INVALID_BACKEND_REQUEST",
      method,
    );
  }
  assert.equal(calls.length, 0);
  assert.equal(tokenReads, 0);

  // The shell-built pairings are unchanged: a bodyless GET, and an empty
  // record is still a body on every write.
  assert.deepEqual(await backend({ method: "GET", path, body: null }), { items: [] });
  assert.equal(calls.at(-1)?.body, undefined);
  for (const method of ["POST", "PATCH", "DELETE"]) {
    assert.deepEqual(await backend({ method, path, body: {} }), { items: [] });
    assert.equal(calls.at(-1)?.method, method);
    assert.equal(calls.at(-1)?.body, "{}");
    assert.equal(calls.at(-1)?.headers?.["Content-Type"], "application/json");
  }
});

test("binary request values reject locally instead of crossing reshaped or empty", async () => {
  // JSON.stringify neither throws for nor carries an ArrayBuffer or a
  // view of one: a buffer and a DataView cross as an empty object, and
  // a typed array crosses as an object of index fields, losing the
  // type and length the contribution built. A settings set holding
  // bytes would therefore be stored emptied or reshaped, and a record
  // field the same, with no error either side. Each gets the local
  // ENCODING_FAILED every other value JSON cannot carry already gets,
  // at any depth and whatever realm built it, and nothing is posted.
  // The internal buffer slot is the fact, not the prototype: an object
  // merely given Uint8Array.prototype keeps its own data, and bytes
  // whose toJSON honestly spells an array cross as that array.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { bytes: new Uint8Array([1, 2]) } }],
      ["settings.own", { operation: "set", values: { nested: [{ view: new DataView(new ArrayBuffer(4)) }] } }],
      ["settings.own", { operation: "set", values: { buffer: new ArrayBuffer(4) } }],
      ["backend.records.create", { collection: "note", data: { samples: new Float64Array([1.5]) } }],
      ["settings.own", { operation: "set", values: { bytes: runInNewContext("new Uint8Array([1])") } }],
      ["settings.own", { operation: "set", values: { buffer: runInNewContext("new ArrayBuffer(2)") } }],
      ["settings.own", { operation: "set", values: { bytes: { toJSON: () => new Uint8Array([1]) } } }],
      ["settings.own", { operation: "set", values: { bytes: new Uint8Array() } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Uint8Array.prototype), { note: "kept" });
    const spelled = Object.assign(new Uint8Array([1, 2]), { toJSON: () => [1, 2] });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled, plain: [1, 2], indexed: { 0: 1, 1: 2 } },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "kept" },
      spelled: [1, 2],
      plain: [1, 2],
      indexed: { 0: 1, 1: 2 },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("bare shared buffers reject locally instead of crossing empty", async () => {
  // A bare SharedArrayBuffer is binary data JSON.stringify neither
  // throws for nor carries, exactly like a bare ArrayBuffer: it would
  // cross as an empty object and a settings set holding one would be
  // stored emptied. Neither existing probe sees it -- it is no view,
  // and the ArrayBuffer byteLength getter throws for a shared buffer
  // -- so the shared buffer slot is probed too. It gets the local
  // ENCODING_FAILED every other value JSON cannot carry already gets,
  // at any depth and whatever realm built it, and nothing is posted.
  // The internal slot is the fact, not the prototype: an object merely
  // given SharedArrayBuffer.prototype keeps its own data, and a shared
  // buffer whose toJSON honestly spells an array crosses as that array.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { buffer: new SharedArrayBuffer(4) } }],
      ["settings.own", { operation: "set", values: { nested: [{ buffer: new SharedArrayBuffer(4) }] } }],
      ["backend.records.create", { collection: "note", data: { buffer: new SharedArrayBuffer(8) } }],
      ["settings.own", { operation: "set", values: { buffer: runInNewContext("new SharedArrayBuffer(2)") } }],
      ["settings.own", { operation: "set", values: { buffer: { toJSON: () => new SharedArrayBuffer(2) } } }],
      ["settings.own", { operation: "set", values: { buffer: new SharedArrayBuffer(0) } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(SharedArrayBuffer.prototype), { note: "kept" });
    const spelled = Object.assign(new SharedArrayBuffer(2), { toJSON: () => [1, 2] });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled, plain: [1, 2] },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "kept" },
      spelled: [1, 2],
      plain: [1, 2],
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("regular expression request values reject locally instead of crossing empty", async () => {
  // JSON.stringify neither throws for nor carries a RegExp: its source
  // and flags are not own enumerable properties, so it would cross as an
  // empty object, or as only any stray own properties, and a settings
  // set holding a pattern would be stored emptied and a record field
  // the same, with no error either side. It gets the local
  // ENCODING_FAILED every other value JSON cannot carry already gets, at
  // any depth and whatever realm built it, and nothing is posted. The
  // internal pattern slot is the fact, not the prototype: an object
  // merely given RegExp.prototype keeps its own data, and a pattern
  // whose toJSON honestly spells its text crosses as that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { pattern: /a+/gi } }],
      ["settings.own", { operation: "set", values: { nested: [{ pattern: /x/y }] } }],
      ["backend.records.create", { collection: "note", data: { pattern: /a+/ } }],
      ["settings.own", { operation: "set", values: { pattern: Object.assign(/a+/gi, { note: "stray" }) } }],
      ["settings.own", { operation: "set", values: { pattern: runInNewContext("/x/y") } }],
      ["settings.own", { operation: "set", values: { pattern: { toJSON: () => /a+/gi } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(RegExp.prototype), { note: "kept" });
    const spelled = Object.assign(/a+/gi, { toJSON: () => "/a+/gi" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled, plain: { source: "a+", flags: "gi" } },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "kept" },
      spelled: "/a+/gi",
      plain: { source: "a+", flags: "gi" },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("weak collection and reference request values reject locally instead of crossing empty", async () => {
  // JSON.stringify neither throws for nor carries a WeakMap, a WeakSet
  // or a WeakRef: their entries and target are not own enumerable
  // properties, so each would cross as an empty object, or as only any
  // stray own properties, and a settings set holding one would be
  // stored emptied and a record field the same, with no error either
  // side. They get the local ENCODING_FAILED every other value JSON
  // cannot carry already gets, at any depth and whatever realm built
  // them, and nothing is posted. The internal weak slot is the fact,
  // not the prototype: objects merely given those prototypes keep
  // their own data, and a weak collection whose toJSON honestly spells
  // plain data crosses as that data.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { weak: new WeakMap([[{}, 1]]) } }],
      ["settings.own", { operation: "set", values: { weak: new WeakSet([{}]) } }],
      ["settings.own", { operation: "set", values: { weak: new WeakRef({}) } }],
      ["settings.own", { operation: "set", values: { nested: [{ weak: new WeakMap([[{}, 1]]) }] } }],
      ["backend.records.create", { collection: "note", data: { weak: new WeakSet([{}]) } }],
      ["settings.own", { operation: "set", values: { weak: Object.assign(new WeakRef({}), { note: "stray" }) } }],
      ["settings.own", { operation: "set", values: { weak: runInNewContext("new WeakMap([[{}, 1]])") } }],
      ["settings.own", { operation: "set", values: { weak: runInNewContext("new WeakSet([{}])") } }],
      ["settings.own", { operation: "set", values: { weak: runInNewContext("new WeakRef({})") } }],
      ["settings.own", { operation: "set", values: { weak: { toJSON: () => new WeakMap([[{}, 1]]) } } }],
      ["settings.own", { operation: "set", values: { weak: new WeakMap() } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostors = {
      map: Object.assign(Object.create(WeakMap.prototype), { note: "map" }),
      set: Object.assign(Object.create(WeakSet.prototype), { note: "set" }),
      ref: Object.assign(Object.create(WeakRef.prototype), { note: "ref" }),
    };
    const spelled = Object.assign(new WeakMap([[{}, 1]]), { toJSON: () => [["key", 1]] });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostors, spelled, plain: { note: "kept" } },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostors: { map: { note: "map" }, set: { note: "set" }, ref: { note: "ref" } },
      spelled: [["key", 1]],
      plain: { note: "kept" },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("invalid and unspelled Date request values reject locally instead of crossing as null or empty", async () => {
  // JSON.stringify writes an invalid Date as a null nobody chose, at
  // any depth, so a settings or record time that failed to parse would
  // be stored as an explicit null with no error either side. A Date
  // object that reaches the replacer itself -- one a toJSON produced,
  // or one with no callable toJSON -- is just as lossy: stringify
  // never spells its time, so it would cross empty or as only stray
  // own properties. Both get the local ENCODING_FAILED every other
  // value JSON cannot carry already gets, whatever realm built them,
  // and nothing is posted. A valid Date still crosses as its ISO
  // text, a real null stays null, an object merely given
  // Date.prototype keeps its own data, and a Date whose toJSON
  // honestly spells text crosses as that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { when: new Date(Number.NaN) } }],
      ["settings.own", { operation: "set", values: { nested: [{ when: new Date("not a date") }] } }],
      ["settings.own", { operation: "set", values: { whens: [new Date(Number.NaN)] } }],
      ["backend.records.create", { collection: "note", data: { when: new Date(Number.NaN) } }],
      ["settings.own", { operation: "set", values: { when: runInNewContext("new Date(NaN)") } }],
      ["settings.own", { operation: "set", values: { when: { toJSON: () => new Date(Number.NaN) } } }],
      ["settings.own", { operation: "set", values: { when: { toJSON: () => new Date(0) } } }],
      ["settings.own", { operation: "set", values: { when: Object.defineProperty(new Date(0), "toJSON", { value: undefined }) } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(
      Object.defineProperty(Object.create(Date.prototype), "toJSON", { value: undefined }),
      { note: "kept" },
    );
    const spelled = Object.assign(new Date(Number.NaN), { toJSON: () => "never" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { when: new Date(0), nothing: null, impostor, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      when: "1970-01-01T00:00:00.000Z",
      nothing: null,
      impostor: { note: "kept" },
      spelled: "never",
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("URL and URLSearchParams request values reject locally instead of crossing empty", async () => {
  // JSON.stringify never carries URLSearchParams entries: they are not
  // own enumerable properties, so a settings or record query would be
  // stored as an empty object, or as only stray own properties, with
  // no error either side. A URL object that reaches the replacer
  // itself -- one a toJSON produced, or one with no callable toJSON
  // -- is just as lossy, its address never spelled. Both get the
  // local ENCODING_FAILED every other value JSON cannot carry already
  // gets, and nothing is posted. An ordinary URL still crosses as its
  // address text, objects merely given either prototype keep their
  // own data, and search parameters whose toJSON honestly spells text
  // cross as that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { query: new URLSearchParams("a=1") } }],
      ["settings.own", { operation: "set", values: { nested: [{ query: new URLSearchParams("a=1") }] } }],
      ["backend.records.create", { collection: "note", data: { query: new URLSearchParams("a=1") } }],
      ["settings.own", { operation: "set", values: { query: Object.assign(new URLSearchParams("a=1"), { note: "stray" }) } }],
      ["settings.own", { operation: "set", values: { query: new URLSearchParams() } }],
      ["settings.own", { operation: "set", values: { query: { toJSON: () => new URLSearchParams("a=1") } } }],
      ["settings.own", { operation: "set", values: { link: { toJSON: () => new URL("https://example.com/a") } } }],
      ["settings.own", { operation: "set", values: { link: Object.defineProperty(new URL("https://example.com/a"), "toJSON", { value: undefined }) } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostors = {
      link: Object.assign(
        Object.defineProperty(Object.create(URL.prototype), "toJSON", { value: undefined }),
        { note: "link" },
      ),
      query: Object.assign(Object.create(URLSearchParams.prototype), { note: "query" }),
    };
    const spelled = Object.assign(new URLSearchParams("a=1"), { toJSON: () => "a=1" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { link: new URL("https://example.com/a"), impostors, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      link: "https://example.com/a",
      impostors: { link: { note: "link" }, query: { note: "query" } },
      spelled: "a=1",
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("boxed Symbol request values reject locally instead of crossing empty", async () => {
  // A primitive symbol is dropped or refused by stringify, but a boxed
  // one is an ordinary object to it: the symbol itself is internal
  // data, not an own enumerable property, so a settings or record
  // value would be stored as an empty object, or as only stray own
  // properties, with no error either side. It gets the local
  // ENCODING_FAILED every other value JSON cannot carry already gets,
  // and nothing is posted. An object merely given Symbol.prototype
  // keeps its own data, and a boxed symbol whose toJSON honestly
  // spells text crosses as that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { key: Object(Symbol("theme")) } }],
      ["settings.own", { operation: "set", values: { nested: [{ key: Object(Symbol("theme")) }] } }],
      ["backend.records.create", { collection: "note", data: { key: Object(Symbol("theme")) } }],
      ["settings.own", { operation: "set", values: { key: Object.assign(Object(Symbol("theme")), { note: "stray" }) } }],
      ["settings.own", { operation: "set", values: { key: { toJSON: () => Object(Symbol("theme")) } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Symbol.prototype), { note: "key" });
    const spelled = Object.assign(Object(Symbol("theme")), { toJSON: () => "theme" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "key" },
      spelled: "theme",
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("Blob request values reject locally instead of crossing empty", async () => {
  // A Blob's bytes and type are internal data, not own enumerable
  // properties, so JSON.stringify would store a settings or record
  // value as an empty object, or as only stray own properties, with
  // no error either side. It gets the local ENCODING_FAILED every
  // other value JSON cannot carry already gets, and nothing is
  // posted. An object merely given Blob.prototype keeps its own
  // data, and a Blob whose toJSON honestly spells text crosses as
  // that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { file: new Blob(["hi"], { type: "text/plain" }) } }],
      ["settings.own", { operation: "set", values: { nested: [{ file: new Blob(["hi"]) }] } }],
      ["backend.records.create", { collection: "note", data: { file: new Blob(["hi"]) } }],
      ["settings.own", { operation: "set", values: { file: Object.assign(new Blob(["hi"]), { note: "stray" }) } }],
      ["settings.own", { operation: "set", values: { file: new Blob([]) } }],
      ["settings.own", { operation: "set", values: { file: { toJSON: () => new Blob(["hi"]) } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Blob.prototype), { note: "file" });
    const spelled = Object.assign(new Blob(["hi"]), { toJSON: () => "hi" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "file" },
      spelled: "hi",
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("Promise request values reject locally instead of crossing empty", async () => {
  // A Promise's state and settled value are internal data, not own
  // enumerable properties, so JSON.stringify would store a settings or
  // record value a contribution forgot to await as an empty object,
  // or as only stray own properties, with no error either side. It
  // gets the local ENCODING_FAILED every other value JSON cannot carry
  // already gets, and nothing is posted. An object merely given
  // Promise.prototype keeps its own data, and a Promise whose toJSON
  // honestly spells text crosses as that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    class SubPromise extends Promise<string> {}
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { note: Promise.resolve("hi") } }],
      ["settings.own", { operation: "set", values: { nested: [{ note: new Promise<string>(() => {}) }] } }],
      ["backend.records.create", { collection: "note", data: { note: (async () => "hi")() } }],
      ["settings.own", { operation: "set", values: { note: Object.assign(Promise.resolve("hi"), { stray: "kept" }) } }],
      ["settings.own", { operation: "set", values: { note: SubPromise.resolve("hi") } }],
      ["settings.own", { operation: "set", values: { note: { toJSON: () => Promise.resolve("hi") } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    // A rejected Promise refuses the same way, and probing it leaves
    // no unhandled rejection behind: the request is made in the same
    // turn that rejects it, so the probe's own handler is the first.
    const rejected = host.request("settings.own", {
      operation: "set",
      values: { note: Promise.reject(new Error("never awaited")) },
    });
    await assert.rejects(
      rejected,
      (error: unknown) => error instanceof HostError && error.code === "ENCODING_FAILED",
    );
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Promise.prototype), { note: "later" });
    const spelled = Object.assign(Promise.resolve("hi"), { toJSON: () => "hi" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "later" },
      spelled: "hi",
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("Headers and FormData request values reject locally instead of crossing empty", async () => {
  // Headers entries and FormData fields are internal platform data,
  // not own enumerable properties, so JSON.stringify would store
  // either as an empty object, or as only stray own properties, with
  // no error either side. They get the local ENCODING_FAILED every
  // other value JSON cannot carry already gets, and nothing is
  // posted. Objects merely given either prototype keep their own
  // data, and a value whose toJSON honestly spells text crosses as
  // that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const form = new FormData();
    form.set("note", "hi");
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { note: new Headers([["x-note", "hi"]]) } }],
      ["settings.own", { operation: "set", values: { nested: [{ note: form }] } }],
      ["backend.records.create", { collection: "note", data: { note: form } }],
      [
        "settings.own",
        {
          operation: "set",
          values: { note: Object.assign(new Headers([["x-note", "hi"]]), { stray: "kept" }) },
        },
      ],
      ["settings.own", { operation: "set", values: { note: { toJSON: () => form } } }],
      [
        "settings.own",
        { operation: "set", values: { note: { toJSON: () => new Headers([["x-note", "hi"]]) } } },
      ],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const headersImpostor = Object.assign(Object.create(Headers.prototype), { note: "hi" });
    const formImpostor = Object.assign(Object.create(FormData.prototype), { note: "hi" });
    const spelled = Object.assign(new Headers([["x-note", "hi"]]), { toJSON: () => "hi" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { headersImpostor, formImpostor, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      headersImpostor: { note: "hi" },
      formImpostor: { note: "hi" },
      spelled: "hi",
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("Request and Response request values reject locally instead of crossing empty", async () => {
  // A fetch Request and Response keep their URL, status and body in
  // internal platform data, not own enumerable properties, so
  // JSON.stringify would store either as an empty object, or as only
  // stray own properties, with no error either side -- the ordinary
  // case is a contribution passing the Response itself where it meant
  // the body it never read. They get the local ENCODING_FAILED every
  // other value JSON cannot carry already gets, and nothing is posted.
  // Objects merely given either prototype keep their own data, and a
  // value whose toJSON honestly spells text crosses as that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { note: new Response("hi") } }],
      [
        "settings.own",
        { operation: "set", values: { nested: [{ note: new Request("https://example.com/note") }] } },
      ],
      ["backend.records.create", { collection: "note", data: { note: new Response("hi") } }],
      [
        "settings.own",
        {
          operation: "set",
          values: { note: Object.assign(new Response("hi"), { stray: "kept" }) },
        },
      ],
      ["settings.own", { operation: "set", values: { note: { toJSON: () => new Response("hi") } } }],
      [
        "settings.own",
        { operation: "set", values: { note: { toJSON: () => new Request("https://example.com/note") } } },
      ],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const requestImpostor = Object.assign(Object.create(Request.prototype), { note: "hi" });
    const responseImpostor = Object.assign(Object.create(Response.prototype), { note: "hi" });
    const spelled = Object.assign(new Response("hi"), { toJSON: () => "hi" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { requestImpostor, responseImpostor, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      requestImpostor: { note: "hi" },
      responseImpostor: { note: "hi" },
      spelled: "hi",
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("array fields JSON would drop reject locally instead of crossing lost", async () => {
  // JSON.stringify writes an array from its indices alone, so an own
  // enumerable field a contribution hung on a list -- a note beside the
  // entries, or a key that only looks like an index -- would cross
  // silently lost, with no error either side, and a settings set or a
  // record field would be stored without it. Such an array gets the
  // local ENCODING_FAILED every other value JSON cannot carry already
  // gets, and nothing is posted. A plain list, a field JSON never
  // claimed to carry because it is not enumerable, and an array whose
  // toJSON honestly spells a plain list are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      [
        "settings.own",
        { operation: "set", values: { list: Object.assign(["hi"], { note: "lost" }) } },
      ],
      [
        "settings.own",
        { operation: "set", values: { nested: [{ list: Object.assign(["hi"], { "01": "lost" }) }] } },
      ],
      [
        "backend.records.create",
        { collection: "note", data: { list: Object.assign(["hi"], { "-1": "lost" }) } },
      ],
      [
        "backend.records.create",
        { collection: "note", data: { list: Object.assign(["hi"], { "4294967295": "lost" }) } },
      ],
      [
        "settings.own",
        {
          operation: "set",
          values: { list: { toJSON: () => Object.assign(["hi"], { note: "lost" }) } },
        },
      ],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const hidden = ["hi"];
    Object.defineProperty(hidden, "note", { value: "never enumerable" });
    const spelled = Object.assign(["hi"], { note: "lost", toJSON: () => ["hi"] });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { plain: ["hi", 2], hidden, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      plain: ["hi", 2],
      hidden: ["hi"],
      spelled: ["hi"],
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("enumerable symbol array fields reject locally instead of crossing lost", async () => {
  // Spread copies an own enumerable symbol field as data, but
  // JSON.stringify writes an array from its indices alone, so a note
  // hung on a list under a symbol would cross silently lost, with no
  // error either side. Such an array gets the local ENCODING_FAILED
  // the string fields JSON would drop already get, its getter is never
  // run, and nothing is posted. A plain list, a symbol field that is
  // not enumerable, and an array whose toJSON honestly spells a plain
  // list are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const note = Symbol("note");
    let getterReads = 0;
    const guarded = ["hi"];
    Object.defineProperty(guarded, note, {
      enumerable: true,
      get: () => {
        getterReads += 1;
        return "lost";
      },
    });
    const requests: [string, Record<string, unknown>][] = [
      [
        "settings.own",
        { operation: "set", values: { list: Object.assign(["hi"], { [note]: "lost" }) } },
      ],
      [
        "settings.own",
        { operation: "set", values: { nested: [{ list: guarded }] } },
      ],
      [
        "backend.records.create",
        { collection: "note", data: { list: Object.assign(["hi"], { [note]: "lost" }) } },
      ],
      [
        "settings.own",
        {
          operation: "set",
          values: { list: { toJSON: () => Object.assign(["hi"], { [note]: "lost" }) } },
        },
      ],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.equal(getterReads, 0);
    assert.deepEqual(sent, []);

    const hidden = ["hi"];
    Object.defineProperty(hidden, note, { value: "never enumerable" });
    const spelled = Object.assign(["hi"], { [note]: "lost", toJSON: () => ["hi"] });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { plain: ["hi", 2], hidden, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      plain: ["hi", 2],
      hidden: ["hi"],
      spelled: ["hi"],
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("enumerable symbol object fields reject locally instead of crossing lost", async () => {
  // Spread copies an own enumerable symbol field as data, but
  // JSON.stringify writes an object from its string keys alone, so a
  // note held on an object under a symbol would cross silently lost,
  // with no error either side, and a settings set or a record field
  // would be stored without it. Such an object gets the local
  // ENCODING_FAILED the enumerable symbol array fields already get,
  // its getter is never run, and nothing is posted. A plain object,
  // a symbol field that is not enumerable, and an object whose toJSON
  // honestly spells a plain object are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const note = Symbol("note");
    let getterReads = 0;
    const guarded = { title: "hi" };
    Object.defineProperty(guarded, note, {
      enumerable: true,
      get: () => {
        getterReads += 1;
        return "lost";
      },
    });
    const requests: [string, Record<string, unknown>][] = [
      [
        "settings.own",
        { operation: "set", values: { record: { title: "hi", [note]: "lost" } } },
      ],
      ["settings.own", { operation: "set", values: { nested: [{ record: guarded }] } }],
      [
        "backend.records.create",
        { collection: "note", data: { title: "hi", [note]: "lost" } },
      ],
      [
        "settings.own",
        {
          operation: "set",
          values: { record: { toJSON: () => ({ title: "hi", [note]: "lost" }) } },
        },
      ],
      ["settings.own", { operation: "set", values: { title: "hi" }, [note]: "lost" }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.equal(getterReads, 0);
    assert.deepEqual(sent, []);

    const hidden = { title: "hi" };
    Object.defineProperty(hidden, note, { value: "never enumerable" });
    const spelled = Object.assign(
      { title: "hi", [note]: "lost" },
      { toJSON: () => ({ title: "hi" }) },
    );
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { plain: { title: "hi", count: 2 }, hidden, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      plain: { title: "hi", count: 2 },
      hidden: { title: "hi" },
      spelled: { title: "hi" },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("inherited enumerable data fields reject locally instead of crossing lost", async () => {
  // A field a contribution can read straight off its record is not
  // always one JSON carries: JSON.stringify writes an object from its
  // own enumerable string keys alone and an array from its indices
  // alone, so a note held on a prototype -- under a string key or a
  // symbol, on an object or beside a list -- would cross silently
  // lost, with no error either side, and a settings set or a record
  // field would be stored without it. Such a value gets the local
  // ENCODING_FAILED the own dropped fields already get and nothing is
  // posted. A plain object, an inherited field that is not enumerable,
  // one shadowed by an own field, an inherited accessor (never run to
  // ask what it holds), an inherited array index inside the length
  // (the one inherited field JSON does carry), and an object whose
  // toJSON honestly spells a plain object are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const note = Symbol("note");
    let getterReads = 0;
    const guardedPrototype = {};
    Object.defineProperty(guardedPrototype, "note", {
      enumerable: true,
      get: () => {
        getterReads += 1;
        return "lost";
      },
    });
    const list = ["hi"];
    Object.setPrototypeOf(
      list,
      Object.create(Array.prototype, { note: { value: "lost", enumerable: true } }),
    );
    const requests: [string, Record<string, unknown>][] = [
      [
        "settings.own",
        {
          operation: "set",
          values: { record: Object.assign(Object.create({ note: "lost" }), { title: "hi" }) },
        },
      ],
      [
        "settings.own",
        {
          operation: "set",
          values: {
            nested: [{ record: Object.assign(Object.create({ note: "lost" }), { title: "hi" }) }],
          },
        },
      ],
      [
        "backend.records.create",
        {
          collection: "note",
          data: Object.assign(Object.create({ [note]: "lost" }), { title: "hi" }),
        },
      ],
      ["settings.own", { operation: "set", values: { list } }],
      [
        "settings.own",
        {
          operation: "set",
          values: {
            record: {
              toJSON: () => Object.assign(Object.create({ note: "lost" }), { title: "hi" }),
            },
          },
        },
      ],
      [
        "settings.own",
        Object.assign(Object.create({ note: "lost" }), {
          operation: "set",
          values: { title: "hi" },
        }),
      ],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.equal(getterReads, 0);
    assert.deepEqual(sent, []);

    const hiddenPrototype = {};
    Object.defineProperty(hiddenPrototype, "note", { value: "never enumerable" });
    Object.defineProperty(hiddenPrototype, note, { value: "never enumerable" });
    const hidden = Object.assign(Object.create(hiddenPrototype), { title: "hi" });
    const guarded = Object.assign(Object.create(guardedPrototype), { title: "hi" });
    const shadowed = Object.assign(Object.create({ note: "inherited" }), {
      title: "hi",
      note: "own",
    });
    const carried = new Array<unknown>(2);
    carried[0] = "hi";
    Object.setPrototypeOf(
      carried,
      Object.create(Array.prototype, { "1": { value: "kept", enumerable: true } }),
    );
    const spelled = Object.assign(Object.create({ note: "lost" }), {
      title: "hi",
      toJSON: () => ({ title: "hi" }),
    });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { plain: { title: "hi", count: 2 }, hidden, guarded, shadowed, carried, spelled },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      plain: { title: "hi", count: 2 },
      hidden: { title: "hi" },
      guarded: { title: "hi" },
      shadowed: { title: "hi", note: "own" },
      carried: ["hi", "kept"],
      spelled: { title: "hi" },
    });
    assert.equal(getterReads, 0);
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("boxed primitive fields reject locally instead of crossing lost", async () => {
  // JSON.stringify unboxes a String, Number or Boolean from its
  // internal data alone, so an own enumerable field hung on the box --
  // a note, or a string key past the text itself -- would cross
  // silently lost while the scalar crossed, with no error either
  // side. Such a value gets the local ENCODING_FAILED the other
  // dropped fields already get, keys alone are read so a refused
  // getter is never run, and nothing is posted. A plain box of each
  // kind, a field that is not enumerable, an object merely given a
  // boxed prototype (no internal data, so it keeps its own fields),
  // and a box whose toJSON honestly spells a scalar are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    let getterReads = 0;
    const guarded = new String("hi");
    Object.defineProperty(guarded, "note", {
      enumerable: true,
      get: () => {
        getterReads += 1;
        return "lost";
      },
    });
    const requests: [string, Record<string, unknown>][] = [
      [
        "settings.own",
        { operation: "set", values: { title: Object.assign(new String("hi"), { note: "lost" }) } },
      ],
      [
        "settings.own",
        { operation: "set", values: { nested: [{ count: Object.assign(new Number(2), { note: "lost" }) }] } },
      ],
      [
        "backend.records.create",
        {
          collection: "note",
          data: { done: Object.assign(new Boolean(true), { note: "lost" }) },
        },
      ],
      [
        "settings.own",
        { operation: "set", values: { title: Object.assign(new String("hi"), { "2": "!" }) } },
      ],
      ["settings.own", { operation: "set", values: { title: guarded } }],
      [
        "settings.own",
        {
          operation: "set",
          values: { title: { toJSON: () => Object.assign(new String("hi"), { note: "lost" }) } },
        },
      ],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.equal(getterReads, 0);
    assert.deepEqual(sent, []);

    const hidden = new String("hi");
    Object.defineProperty(hidden, "note", { value: "never enumerable" });
    const impostor = Object.assign(Object.create(String.prototype), { title: "hi" });
    const spelled = Object.assign(new String("hi"), {
      note: "lost",
      toJSON: () => "hi",
    });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: {
          title: new String("hi"),
          count: new Number(2),
          done: new Boolean(true),
          hidden,
          impostor,
          spelled,
        },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      title: "hi",
      count: 2,
      done: true,
      hidden: "hi",
      impostor: { title: "hi" },
      spelled: "hi",
    });
    assert.equal(getterReads, 0);
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("Intl formatter request values reject locally instead of crossing empty", async () => {
  // An Intl formatter locale and options are internal data, not own
  // enumerable properties, so JSON.stringify would store a settings or
  // record value holding the formatter itself as an empty object, or
  // as only stray own properties, with no error either side. It gets
  // the local ENCODING_FAILED every other value JSON cannot carry
  // already gets, and nothing is posted. An object merely given
  // Intl.NumberFormat.prototype keeps its own data, and a formatter
  // whose toJSON honestly spells text crosses as that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { price: new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }) } }],
      ["settings.own", { operation: "set", values: { nested: [{ when: new Intl.DateTimeFormat("en-GB") }] } }],
      ["backend.records.create", { collection: "note", data: { order: new Intl.Collator("en-GB") } }],
      ["settings.own", { operation: "set", values: { words: Object.assign(new Intl.ListFormat("en-GB"), { note: "stray" }) } }],
      ["settings.own", { operation: "set", values: { price: { toJSON: () => new Intl.NumberFormat("en-GB") } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Intl.NumberFormat.prototype), { note: "price" });
    const spelled = Object.assign(new Intl.NumberFormat("en-GB"), { toJSON: () => "en-GB" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled, plain: { locale: "en-GB" } },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "price" },
      spelled: "en-GB",
      plain: { locale: "en-GB" },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("Intl.Locale request values reject locally instead of crossing empty", async () => {
  // An Intl.Locale language, region and extensions are internal data,
  // not own enumerable properties, and it carries no toJSON, so
  // JSON.stringify would store a settings or record value holding the
  // Locale itself as an empty object, or as only stray own properties,
  // with no error either side. It gets the local ENCODING_FAILED every
  // other value JSON cannot carry already gets, and nothing is posted.
  // An object merely given Intl.Locale.prototype keeps its own data,
  // and a Locale whose toJSON honestly spells text crosses as that
  // text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { locale: new Intl.Locale("en-GB", { calendar: "gregory" }) } }],
      ["settings.own", { operation: "set", values: { nested: [{ locale: new Intl.Locale("ro-RO") }] } }],
      ["backend.records.create", { collection: "note", data: { locale: new Intl.Locale("en-GB") } }],
      ["settings.own", { operation: "set", values: { locale: Object.assign(new Intl.Locale("en-GB"), { note: "stray" }) } }],
      ["settings.own", { operation: "set", values: { locale: { toJSON: () => new Intl.Locale("en-GB") } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Intl.Locale.prototype), { note: "locale" });
    const spelled = Object.assign(new Intl.Locale("en-GB"), { toJSON: () => "en-GB" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled, plain: { locale: "en-GB" } },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "locale" },
      spelled: "en-GB",
      plain: { locale: "en-GB" },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("AbortSignal and AbortController request values reject locally instead of crossing empty", async () => {
  // An AbortSignal's aborted state and reason, and an AbortController's
  // signal, are internal data, not own enumerable properties, and
  // neither carries a toJSON, so JSON.stringify would store a settings
  // or record value holding one itself as an empty object, or as only
  // stray own properties, with no error either side. Each gets the local
  // ENCODING_FAILED every other value JSON cannot carry already gets, and
  // nothing is posted. An object merely given either prototype keeps its
  // own data, and a signal whose toJSON honestly spells text crosses as
  // that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const aborted = new AbortController();
    aborted.abort();
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { signal: aborted.signal } }],
      ["settings.own", { operation: "set", values: { nested: [{ controller: new AbortController() }] } }],
      ["backend.records.create", { collection: "note", data: { signal: new AbortController().signal } }],
      ["settings.own", { operation: "set", values: { signal: Object.assign(new AbortController().signal, { note: "stray" }) } }],
      ["settings.own", { operation: "set", values: { signal: { toJSON: () => new AbortController().signal } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostorSignal = Object.assign(Object.create(AbortSignal.prototype), { note: "signal" });
    const impostorController = Object.assign(Object.create(AbortController.prototype), { note: "controller" });
    const spelled = Object.assign(new AbortController().signal, { toJSON: () => "pending" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostorSignal, impostorController, spelled, plain: { aborted: false } },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostorSignal: { note: "signal" },
      impostorController: { note: "controller" },
      spelled: "pending",
      plain: { aborted: false },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("Error request values reject locally instead of crossing empty", async () => {
  // An Error's name, message, cause and stack are not own enumerable
  // properties (and an AggregateError's errors are not either), and it
  // carries no toJSON, so JSON.stringify would store a settings or
  // record value holding one itself as an empty object, or as only
  // stray own properties, with no error either side. Each gets the
  // local ENCODING_FAILED every other value JSON cannot carry already
  // gets, and nothing is posted. An object merely given Error.prototype,
  // and one merely tagged "Error", keep their own data, and an Error
  // whose toJSON honestly spells text crosses as that text.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    class ContributionError extends Error {}
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { failure: new Error("boom") } }],
      ["settings.own", { operation: "set", values: { nested: [{ failure: new TypeError("bad") }] } }],
      ["backend.records.create", { collection: "note", data: { failure: new RangeError("far") } }],
      [
        "settings.own",
        {
          operation: "set",
          values: { failure: new AggregateError([new Error("one")], "many") },
        },
      ],
      ["settings.own", { operation: "set", values: { failure: new ContributionError("mine") } }],
      [
        "settings.own",
        {
          operation: "set",
          values: { failure: new Error("wrapped", { cause: new Error("root") }) },
        },
      ],
      [
        "settings.own",
        { operation: "set", values: { failure: Object.assign(new Error("boom"), { note: "stray" }) } },
      ],
      ["settings.own", { operation: "set", values: { failure: { toJSON: () => new Error("boom") } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Error.prototype), { note: "error" });
    const tagged: Record<string, unknown> = { note: "tagged" };
    Object.defineProperty(tagged, Symbol.toStringTag, { value: "Error" });
    const spelled = Object.assign(new Error("boom"), { toJSON: () => "boom" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, tagged, spelled, plain: { name: "Error", message: "boom" }, list: [1, "two"] },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "error" },
      tagged: { note: "tagged" },
      spelled: "boom",
      plain: { name: "Error", message: "boom" },
      list: [1, "two"],
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("cycling or over-long prototype chains reject locally instead of looping", async () => {
  // Both prototype walks in the encoder -- the older-engine Error
  // Symbol.toStringTag walk and the inherited-field walk -- followed
  // Object.getPrototypeOf until null, and some platform brand checks
  // the encoder probes first follow the chain themselves, so a Proxy
  // whose getPrototypeOf trap always answers itself looped the
  // request forever, with no rejection and nothing posted. One
  // generous 1,000-link bound now answers before any probe and in
  // both walks, and a chain past it refuses fail-closed with the
  // local ENCODING_FAILED, never a silent truncation that could miss
  // a dropped field. Each trap here counts its reads and answers null
  // past 5,000, so even the unbounded walk terminated (and wrongly
  // encoded the value) rather than hanging this suite; the read count
  // proves the bound, with small slack for engine probes. A genuine
  // chain hundreds of links deep, a dropped note hundreds of links
  // down one, and plain values are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const cycling = <T extends object>(target: T) => {
      let reads = 0;
      const proxy: T = new Proxy(target, {
        getPrototypeOf: () => {
          reads += 1;
          return reads <= 5_000 ? proxy : null;
        },
      });
      return { proxy, reads: () => reads };
    };
    const chained = (depth: number, base: object = {}) => {
      let prototype = base;
      for (let link = 0; link < depth; link += 1) prototype = Object.create(prototype);
      return Object.assign(Object.create(prototype), { title: "hi" });
    };
    const refused = async (values: Record<string, unknown>) => {
      await assert.rejects(
        host.request("settings.own", { operation: "set", values }),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    };
    const record = cycling({ title: "hi" });
    await refused({ record: record.proxy });
    assert.ok(record.reads() <= 1_100, "object prototype reads: " + record.reads());
    const list = cycling(["hi"]);
    await refused({ list: list.proxy });
    assert.ok(list.reads() <= 1_100, "array prototype reads: " + list.reads());
    await refused({ record: chained(1_100) });
    await refused({ record: chained(500, { note: "lost" }) });
    assert.deepEqual(sent, []);

    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { deep: chained(500), plain: { title: "hi", count: 2 }, list: [1, "two"] },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      deep: { title: "hi" },
      plain: { title: "hi", count: 2 },
      list: [1, "two"],
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("older-engine Error fallback honours the exact prototype bound", async () => {
  // Node has Error.isError, so the older-engine fallback was judged by
  // reading alone. Re-importing the client with Error.isError removed
  // force-exercises it: a genuine Error still refuses by its internal
  // name, an object merely tagged "Error" or given Error.prototype
  // keeps its own data, and the shared 1,000-link bound means the same
  // thing here as in the encoder's early and inherited walks. Those
  // walks start at the first prototype, so exactly 1,000 prototype
  // links pass and the 1,001st refuses; the fallback used to start at
  // the value itself, refusing an honest 1,000-link record one link
  // earlier on an older engine alone.
  const isError = Object.getOwnPropertyDescriptor(Error, "isError");
  Reflect.deleteProperty(Error, "isError");
  let older: typeof import("../packages/rn-host/src/client");
  try {
    older = await import(
      new URL("../packages/rn-host/src/client.ts?older-engine-error", import.meta.url).href
    );
  } finally {
    if (isError) Object.defineProperty(Error, "isError", isError);
  }
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = older.connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const withPrototypes = (links: number) => {
      let prototype: object | null = null;
      for (let link = 0; link < links; link += 1) prototype = Object.create(prototype);
      return Object.assign(Object.create(prototype), { title: "hi" });
    };
    const refused = async (values: Record<string, unknown>) => {
      await assert.rejects(
        host.request("settings.own", { operation: "set", values }),
        (error: unknown) =>
          error instanceof older.HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    };
    await refused({ failure: new Error("boom") });
    await refused({ nested: [{ failure: new TypeError("bad") }] });
    await refused({ record: withPrototypes(1_001) });
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(Error.prototype), { note: "error" });
    const tagged: Record<string, unknown> = { note: "tagged" };
    Object.defineProperty(tagged, Symbol.toStringTag, { value: "Error" });
    // A record with no prototype at all has no link for the walk to
    // misread, and a tag held hundreds of links down still spells the
    // name, so neither honest record is refused as an Error.
    const nullPrototype = Object.assign(Object.create(null), { note: "null" });
    let deepPrototype: object = {};
    Object.defineProperty(deepPrototype, Symbol.toStringTag, { value: "Error" });
    for (let link = 0; link < 500; link += 1) deepPrototype = Object.create(deepPrototype);
    const deepTagged = Object.assign(Object.create(deepPrototype), { note: "deep" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: {
          exact: withPrototypes(1_000),
          impostor,
          tagged,
          nullPrototype,
          deepTagged,
          plain: { title: "hi" },
        },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      exact: { title: "hi" },
      impostor: { note: "error" },
      tagged: { note: "tagged" },
      nullPrototype: { note: "null" },
      deepTagged: { note: "deep" },
      plain: { title: "hi" },
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("CryptoKey values reject locally instead of crossing empty", async () => {
  // JSON.stringify neither throws for nor carries a CryptoKey: its
  // material, algorithm and usages are internal platform data and it
  // has no toJSON, so a contribution storing a key itself, where an
  // exported key was meant, would store an empty object -- or only
  // any stray own properties -- with no error either side, and read
  // the loss back only when the key was needed. A key now refuses
  // with the local ENCODING_FAILED on any action, at any depth, while
  // an object merely given CryptoKey.prototype, a key whose toJSON
  // honestly spells text, an exported key record and plain values
  // are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const secret = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 128 },
      true,
      ["encrypt", "decrypt"],
    );
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { key: secret } }],
      ["settings.own", { operation: "set", values: { nested: [{ key: pair.privateKey }] } }],
      ["backend.records.create", { collection: "note", data: { key: pair.publicKey } }],
      [
        "settings.own",
        { operation: "set", values: { key: Object.assign(secret, { note: "stray" }) } },
      ],
      ["settings.own", { operation: "set", values: { key: { toJSON: () => secret } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(CryptoKey.prototype), { note: "key" });
    const spelled = Object.assign(
      await crypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, true, ["encrypt"]),
      { toJSON: () => "exported" },
    );
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: {
          impostor,
          spelled,
          exported: { kty: "oct", alg: "A128GCM" },
          plain: { title: "hi" },
          list: [1, "two"],
        },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "key" },
      spelled: "exported",
      exported: { kty: "oct", alg: "A128GCM" },
      plain: { title: "hi" },
      list: [1, "two"],
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("Intl.DurationFormat request values reject locally instead of crossing empty", async (t) => {
  // A duration formatter keeps its locale and options in internal
  // Intl data, not own enumerable properties, and it has no toJSON,
  // so JSON.stringify would store it as an empty object, or as only
  // stray own properties, with no error either side -- the same loss
  // every other Intl formatter already refuses for, in an engine new
  // enough to offer this kind. It gets the local ENCODING_FAILED every
  // other value JSON cannot carry already gets, and nothing is posted.
  // An object merely given its prototype keeps its own data, and a
  // value whose toJSON honestly spells text crosses as that text.
  const DurationFormat = (
    Intl as {
      DurationFormat?: {
        new (locale?: string, options?: { style?: string }): object;
        prototype: object;
      };
    }
  ).DurationFormat;
  if (!DurationFormat) {
    t.skip("this engine has no Intl.DurationFormat to build");
    return;
  }
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: {
        type: "modula.host.context",
        context: {
          surfaceToken: TOKEN,
          moduleID: "digital.modula.diagnostic",
          bridgeVersion: "0.1.0",
          environment: {
            colorScheme: "dark",
            oled: false,
            accent: "#2f6fed",
            reduceMotion: false,
            textScale: 1,
          },
          userID: null,
          signedIn: true,
          initialPath: null,
        },
      },
    });
    const host = await connecting;
    const formatter = () => new DurationFormat("en", { style: "long" });
    const requests: [string, Record<string, unknown>][] = [
      ["settings.own", { operation: "set", values: { note: formatter() } }],
      ["settings.own", { operation: "set", values: { nested: [{ note: formatter() }] } }],
      ["backend.records.create", { collection: "note", data: { note: formatter() } }],
      [
        "settings.own",
        { operation: "set", values: { note: Object.assign(formatter(), { stray: "kept" }) } },
      ],
      ["settings.own", { operation: "set", values: { note: { toJSON: () => formatter() } } }],
    ];
    for (const [action, params] of requests) {
      await assert.rejects(
        host.request(action as never, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const impostor = Object.assign(Object.create(DurationFormat.prototype), { note: "hi" });
    const spelled = Object.assign(formatter(), { toJSON: () => "1 hour" });
    assert.equal(
      await host.request("settings.own", {
        operation: "set",
        values: { impostor, spelled, plain: { title: "hi" }, list: [1, "two"] },
      }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params.values, {
      impostor: { note: "hi" },
      spelled: "1 hour",
      plain: { title: "hi" },
      list: [1, "two"],
    });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("BridgeSession refuses a ready watchdog limit it cannot honour", async () => {
  // LIMITS names the ready watchdog, so a session override of it passed
  // construction and was then read by nothing: the session has no timer,
  // and mountContribution owns the watchdog with its own option and the
  // contract default. A shell that set the duration on the session got
  // the 20-second default in silence, however short or long a duration
  // it named. Refuse it where it cannot take effect, exactly as an
  // unknown limit is refused, so the shell sets it on the mount instead.
  for (const readyWatchdogMs of [1, 0, 20_000, -1, 2_147_483_648]) {
    assert.throws(
      () => makeSession({ limits: { readyWatchdogMs } } as never),
      { message: "Invalid BridgeSession config: limits" },
      String(readyWatchdogMs),
    );
  }
  // Beside a limit the session does own, it is still refused whole.
  assert.throws(
    () => makeSession({ limits: { maxRequestsPerWindow: 1, readyWatchdogMs: 1 } } as never),
    { message: "Invalid BridgeSession config: limits" },
  );

  // The limits the session owns are unchanged, and the watchdog still
  // takes its duration from the mount that runs the timer.
  const { session } = makeSession({ limits: { maxRequestsPerWindow: 1 } });
  assert.equal(JSON.parse(await session.handle(wire("diagnostics.ready"))).ok, true);
  assert.equal(await code(session.handle(wire("diagnostics.ready"))), "HOST_RATE_LIMITED");

  const iframe = {
    title: "",
    referrerPolicy: "",
    src: "",
    style: { cssText: "" },
    contentWindow: { postMessage: () => {} },
    setAttribute: () => {},
    addEventListener: () => {},
    remove: () => {},
  };
  for (const [name, value] of [
    ["location", { origin: "https://app.modula.digital" }],
    ["document", { createElement: () => iframe }],
    ["window", { addEventListener: () => {}, removeEventListener: () => {} }],
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  try {
    let fired = false;
    const unready = makeSession().session;
    const mounted = mountContribution(
      { appendChild: () => {} } as unknown as HTMLElement,
      {
        url: "https://modules.modula.digital/x",
        session: unready,
        title: "Diagnostic",
        readyWatchdogMs: 1,
        onWatchdog: () => void (fired = true),
      },
    );
    for (let attempt = 0; attempt < 100 && !fired; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(fired, true);
    assert.equal(unready.isLive(), false);
    mounted.teardown();
  } finally {
    for (const name of ["location", "document", "window"]) {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("an async reply that lands after idle expiry says expired, not revoked", async () => {
  // handle() names an idle-expired session SESSION_EXPIRED before
  // dispatch, but the three asynchronous replies -- legacy records,
  // bridge v1 backend and the share sheet -- collapsed every dead
  // session into SESSION_REVOKED. A slow answer crossing the idle
  // limit therefore told the contribution its session had been
  // revoked (account change, uninstall, teardown) when it had only
  // expired, so code that re-authenticates or reopens on expiry and
  // stops for good on revocation made the wrong choice. The reply is
  // still discarded whole either way.
  const grants = [...GRANTS, "records.query", "share.host"];
  const expiring = (during: () => void) => {
    let now = 1_000_000;
    const { session } = makeSession({
      grantedCapabilities: grants,
      now: () => now,
      limits: { sessionIdleMs: 1_000 },
      handlers: {
        backend: async () => (during(), { items: ["late data"] }),
        onShare: async () => (during(), true),
      },
    });
    return { session, advance: (ms: number) => void (now += ms) };
  };

  for (const [action, params] of [
    ["backend.records.list", { collection: "note" }],
    ["records.query", { collection: "note" }],
    ["share.host", { text: "A note" }],
  ] as const) {
    // Exactly the idle limit, the same boundary handle() expires on.
    let advance = (_ms: number) => {};
    const made = expiring(() => advance(1_000));
    advance = made.advance;
    const reply = await made.session.handle(wire(action, params));
    assert.equal(JSON.parse(reply).error.code, "SESSION_EXPIRED", action);
    assert.ok(!reply.includes("late data"), action);

    // One millisecond inside it the same slow answer still crosses.
    let inside = (_ms: number) => {};
    const live = expiring(() => inside(999));
    inside = live.advance;
    assert.equal(JSON.parse(await live.session.handle(wire(action, params))).ok, true, action);
  }

  // Revocation during the wait is still revocation, even when the
  // idle limit also passes: the shell ended that session itself.
  let advance = (_ms: number) => {};
  let revoke = () => {};
  const made = expiring(() => (revoke(), advance(1_000)));
  advance = made.advance;
  revoke = () => made.session.revoke();
  assert.equal(
    await code(made.session.handle(wire("backend.records.list", { collection: "note" }))),
    "SESSION_REVOKED",
  );
});

test("byte caps refuse an over-long string without encoding it first", async () => {
  // UTF-8 is never shorter than the UTF-16 code units it encodes, so a
  // string already longer than a byte cap cannot fit it. Encoding it
  // whole first let an untrusted frame make the shell allocate a second
  // copy of an arbitrarily large wire before the request cap refused it
  // -- before any quota, since quotas run after parsing -- and made the
  // reply and stored-settings caps pay the same copy for a string they
  // were certain to refuse. The exact byte check still runs for every
  // string that could fit, multibyte text included.
  const RealTextEncoder = TextEncoder;
  const encodedLengths: number[] = [];
  class CountingTextEncoder extends RealTextEncoder {
    override encode(input = "") {
      encodedLengths.push(input.length);
      return super.encode(input);
    }
  }
  globalThis.TextEncoder = CountingTextEncoder;
  try {
    const { session } = makeSession();
    assert.equal(
      await code(session.handle(wire("diagnostics.ready", { pad: "x".repeat(300_001) }))),
      "REQUEST_DENIED",
    );
    assert.deepEqual(encodedLengths.filter((length) => length > LIMITS.maxRequestBytes), []);

    encodedLengths.length = 0;
    const { session: replying } = makeSession({
      limits: { maxReplyBytes: 500 },
      handlers: { backend: async () => ({ items: ["x".repeat(2_000)] }) },
    });
    assert.equal(
      await code(replying.handle(wire("backend.records.list", { collection: "note" }))),
      "RESPONSE_TOO_LARGE",
    );
    assert.deepEqual(encodedLengths.filter((length) => length > 500), []);

    encodedLengths.length = 0;
    const { session: stored } = makeSession({
      handlers: {
        settingsStorage: {
          read: () => "x".repeat(70_000),
          write: () => {},
          remove: () => {},
        },
      },
    });
    assert.deepEqual(JSON.parse(await stored.handle(wire("settings.own", { operation: "get" }))), {
      ok: true,
      data: {},
    });
    assert.deepEqual(encodedLengths.filter((length) => length > LIMITS.maxSettingsBytes), []);
  } finally {
    globalThis.TextEncoder = RealTextEncoder;
  }

  // A string that could fit by length is still measured in bytes: one
  // two-byte character puts this wire one byte past its own length.
  const multibyte = wire("diagnostics.ready", { pad: "é" });
  const { session: tight } = makeSession({ limits: { maxRequestBytes: multibyte.length } });
  assert.equal(await code(tight.handle(multibyte)), "REQUEST_DENIED");
  const { session: exact } = makeSession({ limits: { maxRequestBytes: multibyte.length + 1 } });
  assert.equal(await code(exact.handle(multibyte)), "INVALID_PAYLOAD");
  const ready = wire("diagnostics.ready");
  const { session: ascii } = makeSession({ limits: { maxRequestBytes: ready.length } });
  assert.deepEqual(JSON.parse(await ascii.handle(ready)), { ok: true, data: null });
});

test("function and symbol object fields reject locally instead of crossing dropped", async () => {
  // Undefined alone is omission for an optional object field. A function
  // or symbol is a value the contribution actually supplied, but
  // JSON.stringify dropped either outside settings and arrays: filters
  // supplied as a function crossed as no filters at all, widening the
  // query, and a record or function-input field crossed without the
  // field. Each gets the local ENCODING_FAILED every other unencodable
  // request gets, and nothing is posted. The replacer sees values after
  // toJSON, so a toJSON producing one refuses too, while a function
  // whose toJSON honestly spells text and an undefined optional field
  // are unchanged.
  let listener: ((event: unknown) => void) | undefined;
  const sent: unknown[] = [];
  const ports: MessagePort[] = [];
  const parent = {
    postMessage: (wire: unknown, _origin: unknown, transferred: MessagePort[]) => {
      sent.push(wire);
      const port = transferred[0];
      if (!port) throw new Error("request carried no reply port");
      ports.push(port);
      port.postMessage(replyWire());
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      parent,
      addEventListener: (_type: string, fn: (event: unknown) => void) => void (listener = fn),
      removeEventListener: () => void (listener = undefined),
    },
  });
  try {
    const connecting = connectToHost();
    if (!listener) throw new Error("client never listened for its context");
    listener({
      source: parent,
      origin: "https://shell.example",
      data: { type: "modula.host.context", context: makeSession().session.context() },
    });
    const host = await connecting;

    for (const [action, params] of [
      ["records.query", { collection: "notes", filters: () => ({ status: "open" }) }],
      ["records.query", { collection: "notes", query: Symbol("open") }],
      ["backend.records.create", { collection: "note", data: { title: "t", note: () => "n" } }],
      [
        "function.invoke",
        { functionId: "run", functionVersion: "1.0.0", input: { nested: { note: Symbol("n") } } },
      ],
      ["backend.records.create", { collection: "note", data: { note: { toJSON: () => () => "n" } } }],
      ["backend.records.create", { collection: "note", data: { note: { toJSON: () => Symbol("n") } } }],
    ] as const) {
      await assert.rejects(
        host.request(action, params),
        (error: unknown) =>
          error instanceof HostError &&
          error.code === "ENCODING_FAILED" &&
          error.message === "The host request could not be encoded.",
      );
    }
    assert.deepEqual(sent, []);

    const spelled = Object.assign(() => "ignored", { toJSON: () => "open" });
    assert.equal(
      await host.request("records.query", { collection: "notes", query: spelled, cursor: undefined }),
      null,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0] as string).params, { collection: "notes", query: "open" });
  } finally {
    for (const port of ports) port.close();
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("a share failure after the session dies is discarded like a backend failure", async () => {
  // isAccountCurrent is checked again before any asynchronous reply is
  // delivered, and both backend paths put their failure wire through
  // that delivery check. The share sheet only checked a successful
  // answer: a handler that rejected after idle expiry, revocation or
  // an account change escaped to handle(), which answered the generic
  // backend failure for a session that was no longer this surface's.
  // A failure while the session is live keeps that stable wire, and
  // shell error text never crosses either way.
  const failing = (during: () => void, extra: Record<string, unknown> = {}) => {
    let now = 1_000_000;
    const { session } = makeSession({
      grantedCapabilities: [...GRANTS, "share.host"],
      now: () => now,
      limits: { sessionIdleMs: 1_000 },
      handlers: {
        onShare: async () => {
          during();
          throw new Error("shell detail that must not cross");
        },
        ...extra,
      },
    });
    return { session, setNow: (value: number) => void (now = value) };
  };

  let expire = () => {};
  const expired = failing(() => expire());
  expire = () => expired.setNow(1_001_000);
  const expiredReply = await expired.session.handle(wire("share.host", { text: "A note" }));
  assert.equal(JSON.parse(expiredReply).error.code, "SESSION_EXPIRED");
  assert.ok(!expiredReply.includes("shell detail"));

  let revoke = () => {};
  const revoked = failing(() => revoke());
  revoke = () => revoked.session.revoke();
  assert.equal(
    await code(revoked.session.handle(wire("share.host", { text: "A note" }))),
    "SESSION_REVOKED",
  );

  let current = true;
  const switched = failing(() => void (current = false), { isAccountCurrent: () => current });
  assert.equal(
    await code(switched.session.handle(wire("share.host", { text: "A note" }))),
    "SESSION_REVOKED",
  );

  // An unreadable clock proves no expiry, so an in-flight failure
  // keeps the same pinned revoked wire as an in-flight answer.
  let unreadable = () => {};
  const unread = failing(() => unreadable());
  unreadable = () => unread.setNow(Number.NaN);
  assert.equal(
    await code(unread.session.handle(wire("share.host", { text: "A note" }))),
    "SESSION_REVOKED",
  );

  // Live failures, rejected or thrown, are unchanged.
  const live = failing(() => {});
  assert.equal(
    await code(live.session.handle(wire("share.host", { text: "A note" }))),
    "BACKEND_REQUEST_FAILED",
  );
  const thrown = makeSession({
    grantedCapabilities: [...GRANTS, "share.host"],
    handlers: {
      onShare: () => {
        throw new Error("shell detail that must not cross");
      },
    },
  }).session;
  const thrownReply = await thrown.handle(wire("share.host", { text: "A note" }));
  assert.equal(JSON.parse(thrownReply).error.code, "BACKEND_REQUEST_FAILED");
  assert.ok(!thrownReply.includes("shell detail"));
});

test("synchronous shell replies and failures are discarded after the session dies", async () => {
  // revoke() promises no in-flight reply is delivered after it, and the
  // account check runs again before any asynchronous reply is delivered.
  // handle() is asynchronous, but only the backend and share paths kept
  // that promise: a synchronous shell handler that ended the session, saw
  // the account change, or crossed the idle limit before returning still
  // delivered its answer whole -- stored settings included -- and one
  // that threw afterwards got the generic backend failure for a session
  // that was no longer this surface's. Live answers and failures, the
  // deferred-teardown close included, are unchanged.
  let revoke = () => {};
  const stored = makeSession({
    handlers: {
      settingsStorage: {
        read: () => (revoke(), JSON.stringify({ note: "old account settings" })),
        write: () => {},
        remove: () => {},
      },
    },
  });
  revoke = () => stored.session.revoke();
  const storedReply = await stored.session.handle(wire("settings.own", { operation: "get" }));
  assert.equal(JSON.parse(storedReply).error.code, "SESSION_REVOKED");
  assert.ok(!storedReply.includes("old account settings"));

  let current = true;
  const switched = makeSession({
    handlers: {
      isAccountCurrent: () => current,
      onNavigate: () => ((current = false), true),
    },
  }).session;
  assert.equal(
    await code(switched.handle(wire("navigation.open", { route: "home" }))),
    "SESSION_REVOKED",
  );

  // Exactly the idle limit, the same boundary handle() expires on.
  let now = 1_000_000;
  const expired = v1Session({
    now: () => now,
    limits: { sessionIdleMs: 1_000 },
    handlers: { onResizeRequest: () => ((now += 1_000), 200) },
  }).session;
  assert.equal(
    await code(expired.handle(wire("surface.resizeRequest", { height: 320 }))),
    "SESSION_EXPIRED",
  );

  // A failure after the session dies takes the same delivery check as a
  // backend or share failure, and shell error text never crosses.
  let end = () => {};
  const failing = v1Session({
    handlers: {
      onLog: () => {
        end();
        throw new Error("shell detail that must not cross");
      },
    },
  });
  end = () => failing.session.revoke();
  const failingReply = await failing.session.handle(
    wire("diagnostics.log", { level: "info", code: "tick" }),
  );
  assert.equal(JSON.parse(failingReply).error.code, "SESSION_REVOKED");
  assert.ok(!failingReply.includes("shell detail"));

  // An unreadable clock proves no expiry, so it keeps the pinned revoked
  // wire for an in-flight synchronous answer too.
  let clock = 1_000_000;
  const unread = makeSession({
    now: () => clock,
    handlers: { onDataReady: () => void (clock = Number.NaN) },
  }).session;
  assert.equal(await code(unread.handle(wire("diagnostics.dataReady"))), "SESSION_REVOKED");

  // Live synchronous answers, a live failure and the close whose mounter
  // defers teardown are unchanged.
  const live = v1Session({
    handlers: {
      onNavigate: () => true,
      onResizeRequest: () => 200,
      onClose: () => {},
      onLog: () => {
        throw new Error("shell detail that must not cross");
      },
      settingsStorage: {
        read: () => JSON.stringify({ count: 2 }),
        write: () => {},
        remove: () => {},
      },
    },
  }).session;
  assert.deepEqual(JSON.parse(await live.handle(wire("settings.own", { operation: "get" }))).data, {
    count: 2,
  });
  assert.equal(JSON.parse(await live.handle(wire("navigation.open", { route: "home" }))).ok, true);
  assert.deepEqual(
    JSON.parse(await live.handle(wire("surface.resizeRequest", { height: 320 }))).data,
    { height: 200 },
  );
  const liveFailure = await live.handle(wire("diagnostics.log", { level: "info", code: "tick" }));
  assert.equal(JSON.parse(liveFailure).error.code, "BACKEND_REQUEST_FAILED");
  assert.ok(!liveFailure.includes("shell detail"));
  assert.deepEqual(JSON.parse(await live.handle(wire("surface.close"))), {
    ok: true,
    data: { closed: true },
  });
});
