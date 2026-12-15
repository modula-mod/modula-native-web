// Contribution-side bridge client: the web counterpart of
// @modula/host-bridge createHost. This file is the only part of the host
// package that runs inside the iframe — it holds no token but the surface
// token, no API origin, and no fetch. Each request is the exact native
// wire string, posted to the parent with a fresh MessagePort for the
// reply, so the envelope needs no request id.

import {
  BRIDGE_VERSION,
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
              let result: { ok: boolean; data?: T; error?: { code: HostErrorCode; message: string } };
              try {
                result = JSON.parse(String(reply.data));
              } catch {
                fail(new HostError("ENCODING_FAILED", "The host reply could not be read."));
                return;
              }
              if (!result.ok) {
                fail(new HostError(result.error?.code ?? "REQUEST_DENIED", result.error?.message ?? "Host request rejected"));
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
