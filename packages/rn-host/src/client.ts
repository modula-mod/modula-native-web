// Contribution-side bridge client: the web counterpart of
// @modula/host-bridge createHost. This file is the only part of the host
// package that runs inside the iframe — it holds no token but the surface
// token, no API origin, and no fetch. Each request is the exact native
// wire string, posted to the parent with a fresh MessagePort for the
// reply, so the envelope needs no request id.

import {
  BRIDGE_VERSION,
  ERROR_MESSAGES,
  exactKeys,
  isPlainObject,
  type HostAction,
  type HostErrorCode,
  type ModuleContext,
} from "./contract";

export class HostError extends Error {
  constructor(
    readonly code: HostErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Host {
  context: ModuleContext;
  request<T = unknown>(action: HostAction, params?: Record<string, unknown>): Promise<T>;
}

function parseContext(value: unknown): ModuleContext | null {
  if (!isPlainObject(value) || value["type"] !== "modula.host.context") return null;
  const context = value["context"];
  if (
    !isPlainObject(context) ||
    typeof context["surfaceToken"] !== "string" ||
    !/^[0-9a-f]{64}$/.test(context["surfaceToken"]) ||
    typeof context["moduleID"] !== "string" ||
    context["bridgeVersion"] !== BRIDGE_VERSION ||
    !isPlainObject(context["environment"]) ||
    typeof context["signedIn"] !== "boolean"
  ) {
    return null;
  }
  return context as unknown as ModuleContext;
}

/** The only reply wires the host sends (contract.ts replyWire/errorWire):
 *  exactly {ok:true,data} or {ok:false,error:{code,message}}, where the
 *  error code is a known one and its text is that code's fixed host text —
 *  backend or transport text never crosses. Anything else is not a reply
 *  this host sent, however plausible its shape, so it reads as null here
 *  and the request fails closed instead of dereferencing it or settling
 *  on it loosely. Data itself is untouched: null, false, 0, "" and empty
 *  containers are all legitimate answers. */
type HostReply =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: HostErrorCode; message: string } };

function parseReply(value: unknown): HostReply | null {
  if (typeof value !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  if (parsed["ok"] === true) {
    return exactKeys(parsed, ["ok", "data"]) ? { ok: true, data: parsed["data"] } : null;
  }
  if (parsed["ok"] !== false || !exactKeys(parsed, ["ok", "error"])) return null;
  const error = parsed["error"];
  if (!isPlainObject(error) || !exactKeys(error, ["code", "message"])) return null;
  const code = error["code"];
  if (typeof code !== "string" || !Object.hasOwn(ERROR_MESSAGES, code)) return null;
  const message = ERROR_MESSAGES[code as HostErrorCode];
  if (error["message"] !== message) return null;
  return { ok: false, error: { code: code as HostErrorCode, message } };
}

/** Wait for the shell's context, pinning the shell origin from that first
 *  message. In production the document's frame-ancestors header is what
 *  guarantees only the real shell can embed — and therefore speak — first. */
export function connectToHost(options: { timeoutMs?: number } = {}): Promise<Host> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("The host never sent a surface context"));
    }, options.timeoutMs ?? 20_000);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin === "null") return;
      const context = parseContext(event.data);
      if (!context) return;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      const shellOrigin = event.origin;
      resolve({
        context,
        request<T = unknown>(action: HostAction, params: Record<string, unknown> = {}): Promise<T> {
          const wire = JSON.stringify({
            version: BRIDGE_VERSION,
            surfaceToken: context.surfaceToken,
            moduleID: context.moduleID,
            action,
            params,
          });
          return new Promise<T>((done, fail) => {
            const channel = new MessageChannel();
            channel.port1.onmessage = (reply: MessageEvent) => {
              channel.port1.close();
              const result = parseReply(reply.data);
              if (!result) {
                fail(new HostError("ENCODING_FAILED", "The host reply could not be read."));
                return;
              }
              if (!result.ok) {
                fail(new HostError(result.error.code, result.error.message));
                return;
              }
              done(result.data as T);
            };
            window.parent.postMessage(wire, shellOrigin, [channel.port2]);
          });
        },
      });
    };
    window.addEventListener("message", onMessage);
  });
}
