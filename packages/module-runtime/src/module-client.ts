// Module side of the web module runtime (M3): the client a module bundle
// uses to speak to the shell across the sandboxed iframe boundary.
//
// The client never touches the top frame and never assumes the host is
// friendly: it only accepts messages from the exact host origin, matches
// every response to its request id, and times out instead of waiting
// forever. A module that cannot reach its host fails loudly, not silently.

import {
  makeBridgeMessage,
  parseBridgeMessage,
  type BridgeErrorBody,
  type BridgeMessage,
  type BridgeResponsePayload,
} from "./bridge";

export interface ModuleTransport {
  postMessage(message: BridgeMessage, targetOrigin: string): void;
  onMessage(listener: (event: { origin: string; data: unknown }) => void): void;
}

export interface ModuleBridgeClientOptions {
  moduleId: string;
  version: string;
  capabilities?: string[];
  hostOrigin: string;
  transport: ModuleTransport;
  /** How long to wait for the host's ready after hello. Default 5000. */
  helloTimeoutMs?: number;
  /** How long to wait for a response to a storage request. Default 5000. */
  requestTimeoutMs?: number;
  onLifecycle?: (state: string) => void;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function requestError(code: string, message: string): Error {
  const error = new Error(message);
  (error as Error & { code: string }).code = code;
  return error;
}

export class ModuleBridgeClient {
  private readonly moduleId: string;
  private readonly version: string;
  private readonly capabilities: string[];
  private readonly hostOrigin: string;
  private readonly transport: ModuleTransport;
  private readonly helloTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly onLifecycle?: (state: string) => void;

  private nextId = 1;
  private connected = false;
  private helloId: string | null = null;
  private helloTimer: ReturnType<typeof setTimeout> | null = null;
  private helloSettled: ((value: void) => void) | null = null;
  private helloRejected: ((error: Error) => void) | null = null;
  private readonly pending = new Map<string, PendingRequest>();

  constructor(options: ModuleBridgeClientOptions) {
    if (options.moduleId.length === 0) throw new Error("ModuleBridgeClient: moduleId is required");
    if (options.version.length === 0) throw new Error("ModuleBridgeClient: version is required");
    if (options.hostOrigin.length === 0 || options.hostOrigin === "*") {
      throw new Error("ModuleBridgeClient: hostOrigin must be an exact origin");
    }
    this.moduleId = options.moduleId;
    this.version = options.version;
    this.capabilities = options.capabilities ?? [];
    this.hostOrigin = options.hostOrigin;
    this.transport = options.transport;
    this.helloTimeoutMs = options.helloTimeoutMs ?? 5000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 5000;
    this.onLifecycle = options.onLifecycle;
    this.transport.onMessage((event) => {
      this.handleMessage(event);
    });
  }

  get isConnected(): boolean {
    return this.connected;
  }

  /** Say hello and wait for the host's ready. Rejects on error or timeout. */
  connect(): Promise<void> {
    if (this.connected) return Promise.resolve();
    if (this.helloId !== null) throw new Error("ModuleBridgeClient: connect already in progress");
    const id = `hello-${this.nextId++}`;
    this.helloId = id;
    return new Promise<void>((resolve, reject) => {
      this.helloSettled = resolve;
      this.helloRejected = reject;
      this.helloTimer = setTimeout(() => {
        this.helloId = null;
        this.helloSettled = null;
        this.helloRejected = null;
        reject(requestError("HELLO_TIMEOUT", "Host did not answer hello in time"));
      }, this.helloTimeoutMs);
      this.transport.postMessage(
        makeBridgeMessage(id, "hello", {
          moduleId: this.moduleId,
          version: this.version,
          capabilities: this.capabilities,
        }),
        this.hostOrigin,
      );
    });
  }

  storageGet(key: string): Promise<unknown> {
    return this.request("storage.get", { key });
  }

  async storageSet(key: string, value: unknown): Promise<void> {
    await this.request("storage.set", { key, value });
  }

  async storageDelete(key: string): Promise<void> {
    await this.request("storage.delete", { key });
  }

  /** Ask the shell to navigate. The shell decides; this only asks. */
  async requestNavigation(target: string): Promise<void> {
    await this.request("navigation.request", { target });
  }

  /** Stop listening and fail every outstanding request. */
  disconnect(): void {
    this.connected = false;
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.helloTimer = null;
    this.helloId = null;
    this.helloSettled = null;
    this.helloRejected = null;
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(requestError("DISCONNECTED", "Module bridge disconnected"));
    }
    this.pending.clear();
  }

  private request(
    kind: "storage.get" | "storage.set" | "storage.delete" | "navigation.request",
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    if (!this.connected) {
      return Promise.reject(requestError("NOT_CONNECTED", "Module bridge is not connected"));
    }
    const id = `req-${this.nextId++}`;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(requestError("REQUEST_TIMEOUT", `No response to ${kind} in time`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.transport.postMessage(makeBridgeMessage(id, kind, payload), this.hostOrigin);
    });
  }

  private handleMessage(event: { origin: string; data: unknown }): void {
    if (event.origin !== this.hostOrigin) return;
    const { message } = parseBridgeMessage(event.data);
    if (!message) return;

    if (message.kind === "ready" && this.helloId !== null && message.id === this.helloId) {
      if (this.helloTimer) clearTimeout(this.helloTimer);
      this.helloTimer = null;
      this.helloId = null;
      this.connected = true;
      const resolve = this.helloSettled;
      this.helloSettled = null;
      this.helloRejected = null;
      resolve?.();
      return;
    }

    if (message.kind === "error" && this.helloId !== null && message.id === this.helloId) {
      if (this.helloTimer) clearTimeout(this.helloTimer);
      this.helloTimer = null;
      this.helloId = null;
      const reject = this.helloRejected;
      this.helloSettled = null;
      this.helloRejected = null;
      const body = message.payload as unknown as BridgeErrorBody;
      reject?.(requestError(body.code ?? "HELLO_REJECTED", body.message ?? "Host rejected hello"));
      return;
    }

    if (message.kind === "lifecycle") {
      const state = message.payload.state;
      if (typeof state === "string") this.onLifecycle?.(state);
      return;
    }

    if (message.kind === "response") {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      const payload = message.payload as unknown as BridgeResponsePayload;
      if (payload.ok) {
        pending.resolve(payload.result);
      } else {
        pending.reject(requestError(payload.error.code, payload.error.message));
      }
      return;
    }

    // Anything else from the host is not part of this side's protocol.
  }
}
