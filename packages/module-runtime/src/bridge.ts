// Typed postMessage bridge envelope for the web module runtime (M3).
//
// The shell (host) and the module (client) speak this envelope across a
// sandboxed iframe boundary. Every message is validated before it is acted
// on; anything malformed is dropped, never trusted. Direction matters:
//   module -> host: hello, storage.get/set/delete, navigation.request
//   host -> module: ready, lifecycle, response, error
// A message travelling the wrong way is dropped by the receiving side.

export const BRIDGE_VERSION = "modula.bridge/v1" as const;

export const BRIDGE_KINDS = [
  "hello",
  "ready",
  "lifecycle",
  "storage.get",
  "storage.set",
  "storage.delete",
  "navigation.request",
  "response",
  "error",
] as const;

export type BridgeKind = (typeof BRIDGE_KINDS)[number];

export interface BridgeMessage {
  version: typeof BRIDGE_VERSION;
  id: string;
  kind: BridgeKind;
  payload: Record<string, unknown>;
}

export interface BridgeErrorBody {
  code: string;
  message: string;
}

export type BridgeResponsePayload =
  | { ok: true; result?: unknown }
  | { ok: false; error: BridgeErrorBody };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Strict validation: a well-formed message, or null with a reason. */
export function parseBridgeMessage(value: unknown): {
  message: BridgeMessage | null;
  reason: string | null;
} {
  if (!isRecord(value)) return { message: null, reason: "not an object" };
  if (value.version !== BRIDGE_VERSION) return { message: null, reason: "wrong version" };
  if (typeof value.id !== "string" || value.id.length === 0) {
    return { message: null, reason: "missing id" };
  }
  if (typeof value.kind !== "string" || !(BRIDGE_KINDS as readonly string[]).includes(value.kind)) {
    return { message: null, reason: "unknown kind" };
  }
  if (!isRecord(value.payload)) return { message: null, reason: "payload not an object" };
  return { message: value as unknown as BridgeMessage, reason: null };
}

export function makeBridgeMessage(
  id: string,
  kind: BridgeKind,
  payload: Record<string, unknown>,
): BridgeMessage {
  return { version: BRIDGE_VERSION, id, kind, payload };
}

export function makeBridgeResponse(id: string, payload: BridgeResponsePayload): BridgeMessage {
  return makeBridgeMessage(id, "response", payload as unknown as Record<string, unknown>);
}

export function makeBridgeError(id: string, error: BridgeErrorBody): BridgeMessage {
  return makeBridgeMessage(id, "error", { code: error.code, message: error.message });
}

/**
 * Exact origin match only. There is no wildcard: a "*" in the allowed list
 * is a configuration error and the host refuses to start with it.
 */
export function isAllowedOrigin(origin: string, allowedOrigins: readonly string[]): boolean {
  if (origin.length === 0) return false;
  return allowedOrigins.includes(origin);
}
