// The diagnostic's v1 exercise, tested where it lives: the five
// rn-host-v1 section 4 actions PR #51 added are each called once,
// with the exact params bridge-v1.ts parses, through a fake Host that
// records the wire it was handed — and every outcome is worded
// honestly: a placement that decided nothing, a share sheet that was
// not presented and a host refusal are never described as success.
import assert from "node:assert/strict";
import test from "node:test";
import { HostError, type Host } from "../../../packages/rn-host/src/client";
import { parseBridgeV1Request } from "../../../packages/rn-host/src/bridge-v1";
import { V1_ACTIONS, runV1Action, type V1ActionID } from "./v1-actions";

const MODULE_ID = "digital.modula.diagnostic";

function fakeHost(reply: (action: string) => unknown): {
  host: Host;
  calls: { action: string; params?: Record<string, unknown> }[];
} {
  const calls: { action: string; params?: Record<string, unknown> }[] = [];
  const host = {
    context: {
      surfaceToken: "a".repeat(64),
      moduleID: MODULE_ID,
      bridgeVersion: "0.1.0",
      environment: {
        colorScheme: "light",
        oled: false,
        accent: "#2f6fed",
        reduceMotion: false,
        textScale: 1,
      },
      userID: null,
      signedIn: false,
      initialPath: null,
    },
    request: async (action: string, params?: Record<string, unknown>) => {
      calls.push({ action, params });
      return reply(action);
    },
  } as unknown as Host;
  return { host, calls };
}

const byId = (id: V1ActionID) => {
  const action = V1_ACTIONS.find((entry) => entry.id === id);
  assert.ok(action, id);
  return action;
};

test("the exercise covers exactly the five v1 actions nothing else called", () => {
  assert.deepEqual(
    V1_ACTIONS.map((action) => action.id),
    ["records.query", "function.invoke", "surface.resizeRequest", "share.host", "diagnostics.log"],
  );
});

test("every exercised call parses as a real bridge-v1 request", () => {
  // The host's own validator is the authority: a call the diagnostic
  // makes must be one parseBridgeV1Request accepts for this module and
  // its one collection, or the exercise would only ever test refusals
  // of malformed shapes.
  for (const action of V1_ACTIONS) {
    const parsed = parseBridgeV1Request(action.id, action.params, {
      moduleID: MODULE_ID,
      collections: ["note"],
      newMutationID: () => "mutation-1",
    });
    assert.ok(parsed, action.id);
    assert.equal(parsed.action, action.id);
  }
});

test("each action is sent once, with its declared params", async () => {
  const { host, calls } = fakeHost(() => null);
  for (const action of V1_ACTIONS) await runV1Action(host, action);
  assert.deepEqual(
    calls,
    V1_ACTIONS.map((action) => ({ action: action.id, params: action.params })),
  );
});

test("a records.query reply is shown as the data the host answered", async () => {
  const { host } = fakeHost(() => ({ records: [{ id: "n1" }] }));
  const words = await runV1Action(host, byId("records.query"));
  assert.match(words, /^records\.query answered: /);
  assert.ok(words.includes('"n1"'));
});

test("a function.invoke completion shows its output; a dispatch refusal stays a refusal", async () => {
  const done = fakeHost(() => ({ made: true }));
  assert.match(await runV1Action(done.host, byId("function.invoke")), /^function\.invoke completed: /);

  const refused = fakeHost(() => {
    throw new HostError("BACKEND_REQUEST_FAILED", "The backend request failed.");
  });
  const words = await runV1Action(refused.host, byId("function.invoke"));
  assert.match(words, /^function\.invoke refused: BACKEND_REQUEST_FAILED/);
});

test("a resize the placement decided nothing on is never called a resize", async () => {
  const decided = fakeHost(() => ({ height: 320 }));
  assert.match(
    await runV1Action(decided.host, byId("surface.resizeRequest")),
    /placement set the height to 320/,
  );
  const undecided = fakeHost(() => ({ height: null }));
  const words = await runV1Action(undecided.host, byId("surface.resizeRequest"));
  assert.match(words, /returned no height/);
  assert.ok(!words.includes("set the height"));
});

test("share presented:false is reported as not presented", async () => {
  const presented = fakeHost(() => ({ presented: true }));
  assert.match(await runV1Action(presented.host, byId("share.host")), /presented its share sheet/);
  const absent = fakeHost(() => ({ presented: false }));
  const words = await runV1Action(absent.host, byId("share.host"));
  assert.match(words, /did not present/);
});

test("diagnostics.log resolves as accepted, and a refusal keeps the host's words", async () => {
  const ok = fakeHost(() => null);
  assert.match(await runV1Action(ok.host, byId("diagnostics.log")), /accepted the log entry/);

  const denied = fakeHost(() => {
    throw new HostError("PERMISSION_DENIED", "The surface is not granted that action.");
  });
  const words = await runV1Action(denied.host, byId("diagnostics.log"));
  assert.equal(words, "diagnostics.log refused: PERMISSION_DENIED — The surface is not granted that action.");
});

test("a host that never answers is a non-answer, not a success", async () => {
  const silent = fakeHost(() => {
    throw new Error("boom");
  });
  const words = await runV1Action(silent.host, byId("records.query"));
  assert.equal(words, "records.query refused: The host did not answer.");
});
