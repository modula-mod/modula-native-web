// Direct tests for the rn-host dispatch/outcome surface: the action
// sets that gate dispatch in BridgeSession and the function.invoke
// outcome rule. These names had no test references by name before this
// file, while their neighbours (parseBridgeV1Request, replyWire,
// connectToHost) are heavily pinned. No network, no session: the sets
// and the pure outcome function are asserted directly, so a drift in
// either list — or in the completed-with-output rule — fails by name.
//
// This file pins the dispatch/outcome tables only. It does not prove a
// real contribution mounts, that quotas are enforced end to end, or
// that the iOS host agrees; the iOS parity claim in the source comments
// remains a source claim, not a tested one here.
import test from "node:test";
import assert from "node:assert/strict";
import { BRIDGE_V1_ACTIONS, SUPPORTED_ACTIONS, newSurfaceToken } from "../packages/rn-host/src/contract";
import { BRIDGE_V1_BACKEND_ACTIONS, functionInvokeOutput } from "../packages/rn-host/src/bridge-v1";

const EXPECTED_SUPPORTED = [
  "diagnostics.ready",
  "diagnostics.dataReady",
  "diagnostics.fail",
  "navigation.open",
  "backend.records.list",
  "backend.records.get",
  "backend.records.create",
  "backend.records.update",
  "backend.records.delete",
  "records.query",
  "function.invoke",
  "settings.own",
  "surface.close",
  "surface.resizeRequest",
  "share.host",
  "diagnostics.log",
];

const EXPECTED_BRIDGE_V1 = [
  "records.query",
  "function.invoke",
  "settings.own",
  "surface.close",
  "surface.resizeRequest",
  "share.host",
  "diagnostics.log",
];

const EXPECTED_BRIDGE_V1_BACKEND = ["records.query", "function.invoke"];

test("SUPPORTED_ACTIONS is exactly the 16 named dispatch actions", () => {
  assert.equal(SUPPORTED_ACTIONS.size, 16);
  assert.deepEqual([...SUPPORTED_ACTIONS].sort(), [...EXPECTED_SUPPORTED].sort());
  for (const action of EXPECTED_SUPPORTED) {
    assert.equal(SUPPORTED_ACTIONS.has(action), true, action);
  }
  // Near-misses the dispatch gate must refuse: finance and haptics are
  // documented in contract.ts as answering UNSUPPORTED_ACTION here.
  for (const action of ["finance.pay", "haptics.selection", "records.delete", "function.invoke ", ""]) {
    assert.equal(SUPPORTED_ACTIONS.has(action), false, JSON.stringify(action));
  }
});

test("BRIDGE_V1_ACTIONS is exactly the seven v1 actions and a subset of SUPPORTED_ACTIONS", () => {
  assert.equal(BRIDGE_V1_ACTIONS.size, 7);
  assert.deepEqual([...BRIDGE_V1_ACTIONS].sort(), [...EXPECTED_BRIDGE_V1].sort());
  for (const action of BRIDGE_V1_ACTIONS) {
    assert.equal(SUPPORTED_ACTIONS.has(action), true, action);
  }
  // The 0.1.0-only actions are supported but are not v1 actions.
  for (const action of ["diagnostics.ready", "navigation.open", "backend.records.list"]) {
    assert.equal(BRIDGE_V1_ACTIONS.has(action), false, action);
  }
});

test("BRIDGE_V1_BACKEND_ACTIONS is exactly the two quota-holding backend actions", () => {
  assert.equal(BRIDGE_V1_BACKEND_ACTIONS.size, 2);
  assert.deepEqual([...BRIDGE_V1_BACKEND_ACTIONS].sort(), [...EXPECTED_BRIDGE_V1_BACKEND].sort());
  for (const action of BRIDGE_V1_BACKEND_ACTIONS) {
    assert.equal(BRIDGE_V1_ACTIONS.has(action), true, action);
    assert.equal(SUPPORTED_ACTIONS.has(action), true, action);
  }
  // The other v1 actions hold no in-flight backend quota slot.
  for (const action of ["settings.own", "surface.close", "surface.resizeRequest", "share.host", "diagnostics.log"]) {
    assert.equal(BRIDGE_V1_BACKEND_ACTIONS.has(action), false, action);
  }
});

test("functionInvokeOutput passes only a completed status carrying an own output key", () => {
  assert.deepEqual(functionInvokeOutput({ status: "completed", output: { total: 3 } }), {
    completed: true,
    output: { total: 3 },
  });
  // Falsy outputs are still outputs: the rule is the own key, not truthiness.
  assert.deepEqual(functionInvokeOutput({ status: "completed", output: null }), { completed: true, output: null });
  assert.deepEqual(functionInvokeOutput({ status: "completed", output: 0 }), { completed: true, output: 0 });
  assert.deepEqual(functionInvokeOutput({ status: "completed", output: false }), { completed: true, output: false });
  assert.deepEqual(functionInvokeOutput({ status: "completed", output: "" }), { completed: true, output: "" });
});

test("functionInvokeOutput refuses every other outcome shape", () => {
  // A completion carrying no output at all is a failure.
  assert.deepEqual(functionInvokeOutput({ status: "completed" }), { completed: false });
  // An output inherited through the prototype is not an own output.
  const inherited = Object.assign(Object.create({ output: 1 }), { status: "completed" });
  assert.deepEqual(functionInvokeOutput(inherited), { completed: false });
  // A host dispatch and any other or missing status are failures, even
  // when an output key is present.
  for (const data of [
    { status: "dispatched", output: 1 },
    { status: "failed", output: 1 },
    { status: "pending", output: 1 },
    { status: "Completed", output: 1 },
    { output: 1 },
    {},
  ]) {
    assert.deepEqual(functionInvokeOutput(data), { completed: false }, JSON.stringify(data));
  }
  // Non-objects never complete.
  for (const data of [null, undefined, "completed", 42, true, [], ["completed"]]) {
    assert.deepEqual(functionInvokeOutput(data), { completed: false }, String(data));
  }
});

test("newSurfaceToken returns a 64-character lowercase hex token, unique per call", () => {
  const first = newSurfaceToken();
  const second = newSurfaceToken();
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.match(second, /^[0-9a-f]{64}$/);
  assert.notEqual(first, second);
});
