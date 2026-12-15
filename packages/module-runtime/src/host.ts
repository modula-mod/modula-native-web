// Host side of the web module runtime (M3): the shell end of the bridge.
//
// The host owns the iframe and the platform. It never trusts the module:
// origins are exact-matched, every message is validated, storage keys are
// namespaced by the host (a module can only ever touch its own keys), and
// a navigation request is an event for the shell to decide — the host
// never navigates the top frame itself.

import {
  BRIDGE_VERSION,
  isAllowedOrigin,
  makeBridgeError,
  makeBridgeMessage,
  makeBridgeResponse,
  parseBridgeMessage,
  type BridgeErrorBody,
  type BridgeMessage,
} from "./bridge";

export type HostState = "idle" | "waiting-hello" | "ready" | "error" | "terminated";

export type HostLifecycleState = "foreground" | "background" | "terminated";

/** Minimal transport: the real window/iframe adapter lives in the app (M3b). */
export interface HostTransport {
  postMessage(message: BridgeMessage, targetOrigin: string): void;
  onMessage(listener: (event: { origin: string; data: unknown }) => void): void;
}

/** Storage the shell provides; the host namespaces every key (see below). */
export interface ModuleStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export type HostEvent =
  | {
      type: "ready";
      module: { moduleId: string; version: string; capabilities: string[] };
    }
  | { type: "lifecycle"; state: string }
  | { type: "navigation-request"; target: string }
  | { type: "error"; code: string; message: string };

export interface ModuleHostOptions {
  moduleId: string;
  allowedOrigins: readonly string[];
  transport: HostTransport;
  storage: ModuleStorage;
  /** How long to wait for the module's hello before failing. Default 5000. */
  helloTimeoutMs?: number;
  onEvent?: (event: HostEvent) => void;
}

export interface HostStats {
  received: number;
  dropped: number;
  malformed: number;
  responses: number;
}

const HELLO_TIMEOUT_CODE = "HELLO_TIMEOUT";
const BAD_HELLO_CODE = "BAD_HELLO";
const BAD_REQUEST_CODE = "BAD_REQUEST";
const NOT_READY_CODE = "NOT_READY";
const STORAGE_ERROR_CODE = "STORAGE_ERROR";

/** The host applies the namespace; the module's key is never trusted raw. */
export function namespacedKey(moduleId: string, key: string): string {
  return `${moduleId}:${key}`;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** The host never forwards a javascript: or data: navigation target. */
function isSafeNavigationTarget(target: string): boolean {
  const lower = target.trim().toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("data:")) return false;
  return target.trim().length > 0;
}

export class ModuleHost {
  private readonly moduleId: string;
  private readonly allowedOrigins: readonly string[];
  private readonly transport: HostTransport;
  private readonly storage: ModuleStorage;
  private readonly helloTimeoutMs: number;
  private readonly onEvent?: (event: HostEvent) => void;

  private state: HostState = "idle";
  private targetOrigin: string | null = null;
  private helloTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly stats: HostStats = { received: 0, dropped: 0, malformed: 0, responses: 0 };

  constructor(options: ModuleHostOptions) {
    if (options.moduleId.length === 0) throw new Error("ModuleHost: moduleId is required");
    if (options.allowedOrigins.length === 0) {
      throw new Error("ModuleHost: at least one allowed origin is required");
    }
    if (options.allowedOrigins.includes("*")) {
      throw new Error("ModuleHost: wildcard origins are never allowed");
    }
    this.moduleId = options.moduleId;
    this.allowedOrigins = options.allowedOrigins;
    this.transport = options.transport;
    this.storage = options.storage;
    this.helloTimeoutMs = options.helloTimeoutMs ?? 5000;
    this.onEvent = options.onEvent;
  }

  get currentState(): HostState {
    return this.state;
  }

  get currentStats(): HostStats {
    return { ...this.stats };
  }

  /** Mount the host: subscribe and wait for the module's hello. */
  start(targetOrigin: string): void {
    if (this.state !== "idle") throw new Error(`ModuleHost: cannot start from ${this.state}`);
    if (targetOrigin.length === 0 || targetOrigin === "*") {
      throw new Error("ModuleHost: targetOrigin must be an exact origin");
    }
    this.targetOrigin = targetOrigin;
    this.transport.onMessage((event) => {
      void this.handleMessage(event);
    });
    this.state = "waiting-hello";
    this.helloTimer = setTimeout(() => {
      if (this.state !== "waiting-hello") return;
      this.state = "error";
      this.emit({ type: "error", code: HELLO_TIMEOUT_CODE, message: "Module did not say hello in time" });
    }, this.helloTimeoutMs);
  }

  /** Tell the module its lifecycle state. Only meaningful once ready. */
  sendLifecycle(state: HostLifecycleState): void {
    if (this.state !== "ready" || !this.targetOrigin) return;
    this.transport.postMessage(
      makeBridgeMessage(`host-lifecycle-${state}`, "lifecycle", { state }),
      this.targetOrigin,
    );
  }

  /** End the session. A ready module is told first, then the host stops. */
  terminate(): void {
    if (this.state === "terminated" || this.state === "idle") return;
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.helloTimer = null;
    if (this.state === "ready" && this.targetOrigin) {
      this.transport.postMessage(
        makeBridgeMessage("host-lifecycle-terminated", "lifecycle", { state: "terminated" }),
        this.targetOrigin,
      );
    }
    this.state = "terminated";
  }

  private emit(event: HostEvent): void {
    this.onEvent?.(event);
  }

  private fail(code: string, message: string): void {
    this.state = "error";
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.helloTimer = null;
    this.emit({ type: "error", code, message });
  }

  private respond(id: string, ok: boolean, result?: unknown, error?: BridgeErrorBody): void {
    if (!this.targetOrigin) return;
    this.stats.responses += 1;
    this.transport.postMessage(
      makeBridgeResponse(id, ok ? { ok: true, result } : { ok: false, error: error as BridgeErrorBody }),
      this.targetOrigin,
    );
  }

  private async handleMessage(event: { origin: string; data: unknown }): Promise<void> {
    if (this.state === "idle" || this.state === "terminated" || this.state === "error") {
      this.stats.dropped += 1;
      return;
    }
    if (!isAllowedOrigin(event.origin, this.allowedOrigins)) {
      this.stats.dropped += 1;
      return;
    }
    const { message, reason } = parseBridgeMessage(event.data);
    if (!message) {
      this.stats.dropped += 1;
      this.stats.malformed += 1;
      void reason;
      return;
    }
    this.stats.received += 1;

    if (this.state === "waiting-hello") {
      this.handleHello(message);
      return;
    }

    // Ready: module-initiated requests only. Lifecycle, ready, response and
    // error messages travel host -> module; from the module they are dropped.
    switch (message.kind) {
      case "storage.get":
      case "storage.set":
      case "storage.delete":
        await this.handleStorage(message);
        return;
      case "navigation.request":
        this.handleNavigationRequest(message);
        return;
      default:
        this.stats.dropped += 1;
        return;
    }
  }

  private handleHello(message: BridgeMessage): void {
    if (message.kind !== "hello") {
      this.fail(BAD_HELLO_CODE, "First message from the module must be hello");
      return;
    }
    const payload = message.payload;
    if (
      payload.moduleId !== this.moduleId ||
      !isNonEmptyString(payload.version) ||
      !isStringArray(payload.capabilities)
    ) {
      if (this.targetOrigin) {
        this.transport.postMessage(
          makeBridgeError(message.id, {
            code: BAD_HELLO_CODE,
            message: "Hello did not identify this module",
          }),
          this.targetOrigin,
        );
      }
      this.fail(BAD_HELLO_CODE, "Hello did not identify this module");
      return;
    }
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.helloTimer = null;
    this.state = "ready";
    if (this.targetOrigin) {
      this.transport.postMessage(
        makeBridgeMessage(message.id, "ready", {
          host: "modula-web",
          version: BRIDGE_VERSION,
          moduleId: this.moduleId,
        }),
        this.targetOrigin,
      );
    }
    this.emit({
      type: "ready",
      module: {
        moduleId: this.moduleId,
        version: payload.version as string,
        capabilities: payload.capabilities as string[],
      },
    });
  }

  private async handleStorage(message: BridgeMessage): Promise<void> {
    const key = message.payload.key;
    if (!isNonEmptyString(key)) {
      this.respond(message.id, false, undefined, {
        code: BAD_REQUEST_CODE,
        message: "Storage calls need a non-empty key",
      });
      return;
    }
    const namespaced = namespacedKey(this.moduleId, key);
    try {
      if (message.kind === "storage.get") {
        const value = await this.storage.get(namespaced);
        this.respond(message.id, true, value);
      } else if (message.kind === "storage.set") {
        await this.storage.set(namespaced, message.payload.value);
        this.respond(message.id, true);
      } else {
        await this.storage.delete(namespaced);
        this.respond(message.id, true);
      }
    } catch (error) {
      this.respond(message.id, false, undefined, {
        code: STORAGE_ERROR_CODE,
        message: error instanceof Error ? error.message : "Storage failed",
      });
    }
  }

  private handleNavigationRequest(message: BridgeMessage): void {
    const target = message.payload.target;
    if (!isNonEmptyString(target) || !isSafeNavigationTarget(target)) {
      this.respond(message.id, false, undefined, {
        code: BAD_REQUEST_CODE,
        message: "Navigation target is not allowed",
      });
      return;
    }
    // The host never navigates itself: the shell decides what to do.
    this.emit({ type: "navigation-request", target });
    this.respond(message.id, true);
  }
}
