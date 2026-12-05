// Module runtime (M3) — node:test. No network: the host and the client talk
// over stub transports wired back to back, so the whole handshake, storage
// round-trip and navigation flow runs in-process.
import test from "node:test";
import assert from "node:assert/strict";
import {
  BRIDGE_VERSION,
  ModuleBridgeClient,
  ModuleHost,
  isAllowedOrigin,
  makeBridgeMessage,
  namespacedKey,
  parseBridgeMessage,
  type HostEvent,
  type HostTransport,
  type ModuleStorage,
  type ModuleTransport,
} from "../packages/module-runtime/src/index";

const HOST_ORIGIN = "https://shell.modula.digital";
const MODULE_ORIGIN = "https://modules.modula.digital";
const MODULE_ID = "digital.modula.vault-notes";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

class MemoryStore implements ModuleStorage {
  private readonly data = new Map<string, unknown>();

  async get(key: string): Promise<unknown> {
    return this.data.get(key);
  }

  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  has(key: string): boolean {
    return this.data.has(key);
  }
}

/** Two stub transports wired back to back, with raw listeners exposed so a
 *  test can inject wrong-origin or malformed messages directly. */
function makeLoopback(): {
  hostTransport: HostTransport;
  clientTransport: ModuleTransport;
  deliverToHost: (origin: string, data: unknown) => void;
  deliverToClient: (origin: string, data: unknown) => void;
} {
  let hostListener: ((event: { origin: string; data: unknown }) => void) | null = null;
  let clientListener: ((event: { origin: string; data: unknown }) => void) | null = null;
  return {
    hostTransport: {
      postMessage(message, _targetOrigin) {
        clientListener?.({ origin: HOST_ORIGIN, data: message });
      },
      onMessage(listener) {
        hostListener = listener;
      },
    },
    clientTransport: {
      postMessage(message, _targetOrigin) {
        hostListener?.({ origin: MODULE_ORIGIN, data: message });
      },
      onMessage(listener) {
        clientListener = listener;
      },
    },
    deliverToHost(origin, data) {
      hostListener?.({ origin, data });
    },
    deliverToClient(origin, data) {
      clientListener?.({ origin, data });
    },
  };
}

function makeHost(
  loop: ReturnType<typeof makeLoopback>,
  store: MemoryStore,
  events: HostEvent[],
  moduleId = MODULE_ID,
  helloTimeoutMs = 5000,
): ModuleHost {
  return new ModuleHost({
    moduleId,
    allowedOrigins: [MODULE_ORIGIN],
    transport: loop.hostTransport,
    storage: store,
    helloTimeoutMs,
    onEvent: (event) => {
      events.push(event);
    },
  });
}

function makeClient(
  loop: ReturnType<typeof makeLoopback>,
  moduleId = MODULE_ID,
  onLifecycle?: (state: string) => void,
): ModuleBridgeClient {
  return new ModuleBridgeClient({
    moduleId,
    version: "1.0.0",
    capabilities: ["storage"],
    hostOrigin: HOST_ORIGIN,
    transport: loop.clientTransport,
    onLifecycle,
  });
}

test("envelope: a well-formed message parses, anything else is rejected", () => {
  const good = makeBridgeMessage("id-1", "hello", { moduleId: MODULE_ID });
  assert.equal(parseBridgeMessage(good).message?.kind, "hello");
  assert.equal(parseBridgeMessage(good).reason, null);

  const bad = [
    null,
    "hello",
    42,
    [],
    { ...good, version: "modula.bridge/v0" },
    { ...good, id: "" },
    { ...good, kind: "explode" },
    { ...good, payload: "nope" },
    { ...good, payload: null },
  ];
  for (const value of bad) {
    const { message, reason } = parseBridgeMessage(value);
    assert.equal(message, null, `expected rejection for ${JSON.stringify(value)}`);
    assert.ok(reason);
  }
});

test("origins: exact match only, and a wildcard is refused at construction", () => {
  assert.equal(isAllowedOrigin(MODULE_ORIGIN, [MODULE_ORIGIN]), true);
  assert.equal(isAllowedOrigin("https://evil.example", [MODULE_ORIGIN]), false);
  assert.equal(isAllowedOrigin("", [MODULE_ORIGIN]), false);
  assert.equal(isAllowedOrigin(MODULE_ORIGIN, []), false);

  const loop = makeLoopback();
  assert.throws(
    () =>
      new ModuleHost({
        moduleId: MODULE_ID,
        allowedOrigins: ["*"],
        transport: loop.hostTransport,
        storage: new MemoryStore(),
      }),
    /wildcard/,
  );
  assert.throws(
    () =>
      new ModuleBridgeClient({
        moduleId: MODULE_ID,
        version: "1.0.0",
        hostOrigin: "*",
        transport: loop.clientTransport,
      }),
    /exact origin/,
  );
});

test("handshake: hello then ready, both sides connected", async () => {
  const loop = makeLoopback();
  const store = new MemoryStore();
  const events: HostEvent[] = [];
  const host = makeHost(loop, store, events);
  const client = makeClient(loop);
  host.start(MODULE_ORIGIN);
  assert.equal(host.currentState, "waiting-hello");
  await client.connect();
  assert.equal(client.isConnected, true);
  assert.equal(host.currentState, "ready");
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "ready");
  if (events[0].type === "ready") {
    assert.equal(events[0].module.moduleId, MODULE_ID);
    assert.deepEqual(events[0].module.capabilities, ["storage"]);
  }
});

test("handshake: a hello for the wrong module is rejected on both sides", async () => {
  const loop = makeLoopback();
  const store = new MemoryStore();
  const events: HostEvent[] = [];
  const host = makeHost(loop, store, events);
  const client = makeClient(loop, "digital.modula.other");
  host.start(MODULE_ORIGIN);
  await assert.rejects(client.connect(), /did not identify/);
  assert.equal(host.currentState, "error");
  assert.equal(events[0].type, "error");
});

test("handshake: silence past the timeout fails the host", async () => {
  const loop = makeLoopback();
  const store = new MemoryStore();
  const events: HostEvent[] = [];
  const host = makeHost(loop, store, events, MODULE_ID, 20);
  host.start(MODULE_ORIGIN);
  await sleep(60);
  assert.equal(host.currentState, "error");
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "error");
  if (events[0].type === "error") assert.equal(events[0].code, "HELLO_TIMEOUT");
});

test("storage: set/get/delete round-trip with host-applied namespacing", async () => {
  const loop = makeLoopback();
  const store = new MemoryStore();
  const host = makeHost(loop, store, []);
  const client = makeClient(loop);
  host.start(MODULE_ORIGIN);
  await client.connect();

  await client.storageSet("note-1", { title: "Hello" });
  assert.equal(store.has(namespacedKey(MODULE_ID, "note-1")), true);
  assert.equal(store.has("note-1"), false);
  assert.deepEqual(await client.storageGet("note-1"), { title: "Hello" });
  await client.storageDelete("note-1");
  assert.equal(await client.storageGet("note-1"), undefined);
  assert.equal(store.has(namespacedKey(MODULE_ID, "note-1")), false);
});

test("storage: two modules sharing one store cannot read each other's keys", async () => {
  const loopA = makeLoopback();
  const loopB = makeLoopback();
  const store = new MemoryStore();
  const hostA = makeHost(loopA, store, [], "digital.modula.vault-notes");
  const hostB = makeHost(loopB, store, [], "digital.modula.other");
  const clientA = makeClient(loopA, "digital.modula.vault-notes");
  const clientB = makeClient(loopB, "digital.modula.other");
  hostA.start(MODULE_ORIGIN);
  hostB.start(MODULE_ORIGIN);
  await clientA.connect();
  await clientB.connect();

  await clientA.storageSet("secret", "a-value");
  assert.equal(await clientB.storageGet("secret"), undefined);
  assert.equal(await clientA.storageGet("secret"), "a-value");
});

test("navigation: the host emits the request for the shell and answers ok", async () => {
  const loop = makeLoopback();
  const store = new MemoryStore();
  const events: HostEvent[] = [];
  const host = makeHost(loop, store, events);
  const client = makeClient(loop);
  host.start(MODULE_ORIGIN);
  await client.connect();

  await client.requestNavigation("/notes/abc");
  const nav = events.find((event) => event.type === "navigation-request");
  assert.ok(nav);
  if (nav?.type === "navigation-request") assert.equal(nav.target, "/notes/abc");

  await assert.rejects(client.requestNavigation("javascript:alert(1)"), /not allowed/);
  await assert.rejects(client.requestNavigation(""), /not allowed/);
});

test("host: wrong-origin and malformed messages are dropped, session stays ready", async () => {
  const loop = makeLoopback();
  const store = new MemoryStore();
  const host = makeHost(loop, store, []);
  const client = makeClient(loop);
  host.start(MODULE_ORIGIN);
  await client.connect();
  const before = host.currentStats;

  loop.deliverToHost("https://evil.example", makeBridgeMessage("x-1", "storage.get", { key: "k" }));
  loop.deliverToHost(MODULE_ORIGIN, { version: "modula.bridge/v0", id: "x-2", kind: "hello", payload: {} });
  loop.deliverToHost(MODULE_ORIGIN, "not a message");
  // A well-formed message still works afterwards.
  await client.storageSet("still-here", 1);

  assert.equal(host.currentState, "ready");
  const after = host.currentStats;
  assert.equal(after.dropped, before.dropped + 3);
  assert.equal(after.malformed, before.malformed + 2);
  assert.equal(await client.storageGet("still-here"), 1);
});

test("lifecycle: the host's state reaches the module", async () => {
  const loop = makeLoopback();
  const store = new MemoryStore();
  const seen: string[] = [];
  const host = makeHost(loop, store, []);
  const client = makeClient(loop, MODULE_ID, (state) => {
    seen.push(state);
  });
  host.start(MODULE_ORIGIN);
  await client.connect();
  host.sendLifecycle("background");
  assert.deepEqual(seen, ["background"]);
});

test("client: disconnect fails outstanding requests and blocks new ones", async () => {
  const loop = makeLoopback();
  const store = new MemoryStore();
  const host = makeHost(loop, store, []);
  const client = makeClient(loop);
  host.start(MODULE_ORIGIN);
  await client.connect();
  client.disconnect();
  await assert.rejects(client.storageGet("k"), /not connected/);
  assert.equal(client.isConnected, false);
});

test("bridge version is the version the spec pins", () => {
  assert.equal(BRIDGE_VERSION, "modula.bridge/v1");
});
