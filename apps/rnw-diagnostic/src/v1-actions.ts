// The rn-host-v1 section 4 actions the diagnostic exercises end-to-end,
// beyond the 0.1.0 set Diagnostic.tsx already calls (settings.own,
// diagnostics.dataReady, backend.records.list, navigation.open,
// surface.close). Each entry is one honest bridge call through the same
// client the other buttons use: the params are exactly the shapes
// packages/rn-host/src/bridge-v1.ts parses, and the reply is described
// as the host answered it — a refusal, an unsupported answer or a
// placement that decided nothing is shown as that, never as success.
// This file holds no host logic of its own; it only names the calls and
// words their outcomes.
import { HostError, type Host } from "../../../packages/rn-host/src/client";

export type V1ActionID =
  | "records.query"
  | "function.invoke"
  | "surface.resizeRequest"
  | "share.host"
  | "diagnostics.log";

export interface V1Action {
  id: V1ActionID;
  label: string;
  params: Record<string, unknown>;
  /** Words a resolved reply with exactly this data. */
  describe: (data: unknown) => string;
}

const truncate = (value: unknown): string => {
  let text: string;
  try {
    text = JSON.stringify(value) ?? "no data";
  } catch {
    text = "unprintable data";
  }
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const V1_ACTIONS: readonly V1Action[] = [
  {
    id: "records.query",
    label: "Query my records (records.query)",
    // The governed query shape: the diagnostic's one collection, a
    // declared sort and a small limit. The server stays the authority
    // on which fields exist; its refusal is shown as written.
    params: { collection: "note", limit: 5, sort: "updatedAt", direction: "desc" },
    describe: (data) => `records.query answered: ${truncate(data)}`,
  },
  {
    id: "function.invoke",
    label: "Invoke a function (function.invoke)",
    // A governed local function id at an exact version, with a plain
    // input object — the shape ProductUIFunctionInvokeContract speaks.
    // The diagnostic installs no function, so a refusal (no such
    // function, not granted, a host dispatch) is the expected honest
    // answer today and is displayed as the host wrote it.
    params: {
      functionId: "create-daily",
      functionVersion: "1.0.0",
      input: { probe: "diagnostic" },
    },
    describe: (data) => `function.invoke completed: ${truncate(data)}`,
  },
  {
    id: "surface.resizeRequest",
    label: "Request height 320 (surface.resizeRequest)",
    // A request, not a decision: the placement clamps it, answers its
    // own height, or answers null when it decides nothing / no
    // placement handler is installed.
    params: { height: 320 },
    describe: (data) =>
      isRecord(data) && typeof data["height"] === "number"
        ? `surface.resizeRequest: the placement set the height to ${data["height"]}.`
        : "surface.resizeRequest: the host returned no height — the placement refused it or no placement handler is installed.",
  },
  {
    id: "share.host",
    label: "Share through the host (share.host)",
    // Text alone: no URL parameter exists, so nothing here can dress a
    // link up as modula's. presented:false is the host's honest answer
    // when no share handler is installed or the sheet was not shown.
    params: { text: "modula host diagnostic" },
    describe: (data) =>
      isRecord(data) && data["presented"] === true
        ? "share.host: the host presented its share sheet."
        : "share.host: the host did not present a share sheet — no share handler is installed or it declined.",
  },
  {
    id: "diagnostics.log",
    label: "Write a diagnostics log entry (diagnostics.log)",
    // A code, never free text: diagnostics must not become a way to put
    // user data in the shell log.
    params: { level: "info", code: "diagnostic.v1.exercised" },
    describe: () => "diagnostics.log: the host accepted the log entry.",
  },
];

/** The words for a refused or failed call: the host's own code and
 *  message when it answered with one, a plain non-answer otherwise. */
export function describeHostError(error: unknown): string {
  return error instanceof HostError
    ? `${error.code} — ${error.message}`
    : "The host did not answer.";
}

/** Run one v1 action through the bridge client and return the exact
 *  words the diagnostic shows for its outcome — the reply described as
 *  answered, or the refusal described as written. Never throws. */
export async function runV1Action(host: Host, action: V1Action): Promise<string> {
  try {
    const data = await host.request(action.id, action.params);
    return action.describe(data);
  } catch (error) {
    return `${action.id} refused: ${describeHostError(error)}`;
  }
}
