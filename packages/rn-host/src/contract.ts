// The web host speaks the native bridge 0.1.0 wire, byte for byte in shape:
// one JSON string, exact keys {version, moduleID, surfaceToken, action,
// params}, exact version, and a reply of {ok:true,data} or
// {ok:false,error:{code,message}} with host-written text. Source of truth:
// modula-native packages/module-contracts (schemas/host-request,
// host-reply) and ios/Modula/ModuleRuntime/Bridge/ModulaBridge.swift.
// Correlation on the web is a transferred MessagePort per request, so no
// request id is ever added to the envelope.
//
// Vocabulary: the 0.1.0 actions this host implements are diagnostics.*,
// the closed navigation.open, and backend.records.*, plus every rn-host-v1
// section 4 action iOS #806 speaks (records.query, function.invoke,
// settings.own, surface.close, surface.resizeRequest, share.host,
// diagnostics.log — bridge-v1.ts), carried in the same envelope and gated
// by grant. finance.* and haptics.* answer UNSUPPORTED_ACTION here:
// Finance is scoped to digital.modula.finance on iOS, and the web shell
// has no haptic engine to pretend with — navigator.vibrate is a motor
// buzz where it exists at all, not a selection haptic, so it is not
// dressed up as one.
//
// ONE contribution contract (2026-12-15, iOS modula-native #806): each
// native platform gets its own full Metro plain-JavaScript bundle,
// including the React/React Native runtime, with no host JavaScript
// externals — the only native seam is the NativeModulaHost TurboModule.
// That native artifact is application/vnd.modula.react-native+javascript.
// The web is a separately built React Native Web bundle served per
// contribution origin under its own media type,
// application/vnd.modula.react-native-web+javascript — not that native artifact, and
// never labelled with the native type — but it registers exactly
// the same root name and speaks exactly this bridge envelope.

export const BRIDGE_VERSION = "0.1.0";
export const HOST_VERSION = "0.1.0";
/** The one root a contribution registers, on every platform. Host-owned:
 *  a package never supplies a component name. */
export const CONTRIBUTION_ROOT = "ModulaContributionRoot";
/** Native full-Metro bundle media type. The per-origin RNW build is a
 *  separate artifact and is never labelled with this. */
export const NATIVE_RN_MEDIA_TYPE = "application/vnd.modula.react-native+javascript";
/** The per-origin React Native Web bundle this host loads. Native hosts
 *  refuse it; this host never accepts the native type in its place. */
export const WEB_RN_MEDIA_TYPE = "application/vnd.modula.react-native-web+javascript";
/** Exact runtime pins. React Native is the native pin; this repo builds
 *  React + React Native Web, and tests hold the diagnostic to them. */
export const RUNTIME_PINS = {
  react: "19.2.3",
  reactNative: "0.87.1",
  reactNativeWeb: "0.22.0",
} as const;

/** settings.own params, identical to module-contracts SettingsOwnParams.
 *  The reply data is the settings object itself ({} after clear), never a
 *  {values} wrapper — that is what iOS #806 sends. */
export type SettingsOwnParams =
  | { operation: "get" | "clear" }
  | { operation: "set"; values: Record<string, unknown> };

export const LIMITS = {
  maxRequestBytes: 300_000,
  maxReplyBytes: 8_000_000,
  maxRequestsPerWindow: 240,
  windowMs: 10_000,
  maxInFlightBackend: 8,
  sessionIdleMs: 15 * 60_000,
  readyWatchdogMs: 20_000,
  maxSettingsBytes: 65_536,
  maxSettingsKeys: 64,
  // iOS ModuleBridgeQuotaTracker: host UI and the log get their own caps
  // inside the window — 240 requests is a fine data budget and a terrible
  // share-sheet or log budget.
  maxSharePerWindow: 3,
  maxLogPerWindow: 30,
} as const;

export type HostAction =
  | "diagnostics.ready"
  | "diagnostics.dataReady"
  | "diagnostics.fail"
  | "navigation.open"
  | "backend.records.list"
  | "backend.records.get"
  | "backend.records.create"
  | "backend.records.update"
  | "backend.records.delete"
  | "records.query"
  | "function.invoke"
  | "settings.own"
  | "surface.close"
  | "surface.resizeRequest"
  | "share.host"
  | "diagnostics.log";

export const SUPPORTED_ACTIONS: ReadonlySet<string> = new Set<HostAction>([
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
]);

/** The rn-host-v1 section 4 actions, exactly RNBridgeV1.actions on iOS
 *  and the shared test vectors' action list. */
export const BRIDGE_V1_ACTIONS: ReadonlySet<string> = new Set([
  "records.query",
  "function.invoke",
  "settings.own",
  "surface.close",
  "surface.resizeRequest",
  "share.host",
  "diagnostics.log",
]);

export type HostErrorCode =
  | "REQUEST_DENIED"
  | "PERMISSION_DENIED"
  | "SESSION_EXPIRED"
  | "SESSION_REVOKED"
  | "INVALID_BACKEND_REQUEST"
  | "INVALID_PAYLOAD"
  | "INVALID_ROUTE"
  | "UNSUPPORTED_ACTION"
  | "BACKEND_UNAUTHENTICATED"
  | "BACKEND_FORBIDDEN"
  | "BACKEND_NOT_FOUND"
  | "BACKEND_CONFLICT"
  | "BACKEND_VALIDATION_FAILED"
  | "BACKEND_RATE_LIMITED"
  | "BACKEND_UNAVAILABLE"
  | "BACKEND_REQUEST_FAILED"
  | "NETWORK_UNAVAILABLE"
  | "ENCODING_FAILED"
  | "HOST_RATE_LIMITED"
  | "RESPONSE_TOO_LARGE";

/** Fixed host text, identical to the Swift HostErrorCode messages.
 *  Backend or transport text never reaches contribution JavaScript. */
export const ERROR_MESSAGES: Record<HostErrorCode, string> = {
  REQUEST_DENIED: "The host rejected this request.",
  PERMISSION_DENIED: "This module doesn’t have permission for that.",
  SESSION_EXPIRED: "The module session expired.",
  SESSION_REVOKED: "The module session ended.",
  INVALID_BACKEND_REQUEST: "The module backend request is invalid.",
  INVALID_PAYLOAD: "The request payload is invalid.",
  INVALID_ROUTE: "That destination isn’t available.",
  UNSUPPORTED_ACTION: "This action isn’t supported.",
  BACKEND_UNAUTHENTICATED: "Your session couldn’t be confirmed.",
  BACKEND_FORBIDDEN: "This module isn’t allowed to do that.",
  BACKEND_NOT_FOUND: "That item no longer exists.",
  BACKEND_CONFLICT: "This item changed elsewhere. Reload and try again.",
  BACKEND_VALIDATION_FAILED: "The server rejected this change.",
  BACKEND_RATE_LIMITED: "Too many requests. Try again shortly.",
  BACKEND_UNAVAILABLE: "The service is unavailable. Try again later.",
  BACKEND_REQUEST_FAILED: "The request failed.",
  NETWORK_UNAVAILABLE: "You appear to be offline.",
  ENCODING_FAILED: "The host couldn’t encode the reply.",
  HOST_RATE_LIMITED: "This module is asking too often. Try again shortly.",
  RESPONSE_TOO_LARGE: "That reply was too large to show.",
};

/** Semantic appearance snapshot (module-contracts ModuleEnvironment subset
 *  the web shell can honestly supply today). */
export interface ModuleEnvironment {
  colorScheme: "light" | "dark";
  oled: boolean;
  accent: string;
  reduceMotion: boolean;
  textScale: number;
}

/** Root context of one surface, mirroring native ModuleContext. Delivered
 *  only to that surface's iframe, only at its exact origin. */
export interface ModuleContext {
  surfaceToken: string;
  moduleID: string;
  bridgeVersion: string;
  environment: ModuleEnvironment;
  /** Null unless identity.userID was declared and granted. */
  userID: string | null;
  signedIn: boolean;
  initialPath?: string | null;
}

/** Closed navigation vocabulary, identical to ModulaBridge.route. */
export type HostRoute =
  | { route: "home" }
  | { route: "settings" }
  | { route: "productHub" }
  | { route: "profile"; userId: string }
  | { route: "post"; postId: string };

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/** JSON.parse reads an overflowing number such as 1e999 as Infinity,
 *  and JSON.stringify writes that back as null, so a non-finite number
 *  at any depth is a value no JSON wire honestly carried: the session
 *  refuses one in request params, stored settings and backend answers,
 *  and the client refuses one in a reply. The values checked came from
 *  JSON.parse or the governed strip of one, so they hold no cycle or
 *  getter; the walk is iterative so a deeply nested value cannot
 *  exhaust the stack either, and items are pushed in a loop rather than
 *  spread, so a wide array or object cannot exhaust it as call
 *  arguments. A large finite number and a real null are untouched. */
export function hasNonFiniteNumber(value: unknown): boolean {
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const item = pending.pop();
    if (typeof item === "number" && !Number.isFinite(item)) return true;
    if (Array.isArray(item)) {
      for (const entry of item) pending.push(entry);
    } else if (isPlainObject(item)) {
      for (const entry of Object.values(item)) pending.push(entry);
    }
  }
  return false;
}

/** ModulaBridge.validID, plus one web refusal: a lone "." or ".." is a
 *  URL dot segment, and fetch URL normalisation can collapse it, so a
 *  record, user or post ID of exactly that shape would no longer address
 *  one item under the shell-built path. encodeURIComponent leaves dots
 *  alone, so the segments are rejected here instead. */
export function validID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value !== "." &&
    value !== ".." &&
    value.length > 0 &&
    [...value].length <= 120 &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}

/** iOS GreenfieldClient.modulePath's module-id rule, exact: a lowercase
 *  letter, then 1-127 lowercase letters, digits, dots or hyphens (2-128
 *  characters in all). This is only for shell-built RN host paths, where
 *  the id is the shell-resolved session module — BridgeSession refuses an
 *  envelope naming any other module before dispatch, so iframe JavaScript
 *  cannot choose or widen it. Record, collection, user and post ids keep
 *  validID above. */
export function validModuleID(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9.-]{1,127}$/.test(value);
}

/** iOS ProductUIFunctionInvokeContract.isPropertyName, unchanged: one
 *  top-level property, never a prototype-polluting name. */
export function isPropertyName(value: string): boolean {
  return value !== "constructor" && value !== "prototype" && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(value);
}

export function replyWire(...args: [data?: unknown]): string {
  // Omission alone is the host null for an action with no answer data.
  // A default parameter would also turn an explicit undefined -- a
  // backend handler that resolved no answer at all -- into that null,
  // before the dropped-field refusal below could see it.
  const data = args.length === 0 ? null : args[0];
  // JSON.stringify throws for a BigInt or a cycle, but it silently
  // drops an undefined, a function, a symbol, or a value whose toJSON
  // returns one of those -- at the top level a success wire carrying
  // no data at all, and inside a backend answer a record field the
  // host was given -- and writes one in an array, a hole included, as
  // a null nobody chose. The replacer sees every value, after toJSON,
  // so it refuses them here, exactly as the shell backend body
  // encoding already does; the session answers one stable error wire.
  // A non-finite number gets the same refusal in the encoding: the
  // check before it sees a toJSON only as a function, so one returning
  // NaN or an infinity would otherwise cross as a null nobody chose,
  // and a boxed number is unboxed by its internal data through
  // Number.prototype -- whatever realm boxed it, never any valueOf the
  // box carries -- because stringify would only unbox it after this
  // replacer ran. Every reply the host builds itself carries only JSON
  // values, and a finite number and a real null are unchanged.
  return JSON.stringify({ ok: true, data }, (_key, value: unknown) => {
    if (value === undefined || typeof value === "function" || typeof value === "symbol") {
      throw new Error("The host reply could not be encoded");
    }
    let number = typeof value === "number" ? value : undefined;
    if (number === undefined && typeof value === "object" && value !== null) {
      try {
        number = (Number.prototype.valueOf as (this: unknown) => number).call(value);
      } catch {
        // No internal Number data: an ordinary object.
      }
    }
    if (number !== undefined) {
      if (!Number.isFinite(number)) {
        throw new Error("The host reply could not be encoded");
      }
      return number;
    }
    return value;
  });
}

export function errorWire(code: HostErrorCode): string {
  // The one place an error crosses, so the code is checked here rather
  // than trusted from its type: a BackendFailure built (or mutated) by
  // untyped shell code could otherwise put arbitrary shell text in the
  // code field, or name __proto__ / constructor and read an inherited
  // value as the message. Own keys only; anything else is the generic
  // backend failure, with its fixed host text.
  const known =
    typeof code === "string" && Object.hasOwn(ERROR_MESSAGES, code)
      ? code
      : "BACKEND_REQUEST_FAILED";
  return JSON.stringify({ ok: false, error: { code: known, message: ERROR_MESSAGES[known] } });
}

/** 256-bit surface token, 64 lowercase hex chars (host-request schema). */
export function newSurfaceToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** JSON keeps a lone surrogate, but UTF-8 cannot encode one:
 *  TextEncoder silently substitutes U+FFFD. Text the shell encodes
 *  into a path or query is checked with this first, so a search is
 *  refused rather than run against replacement text nobody asked
 *  for. A paired surrogate and a genuine U+FFFD pass. */
export function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** Unreserved only: "+", "&", "=", "#", "!", "," and non-ASCII in a value
 *  the iframe named never alter the path or query the shell builds
 *  (ModuleBackendRequest.queryValueAllowed). Stricter than the Swift
 *  governed path builder's query set; the server decodes the same value. */
export function strictEncode(value: string): string {
  return [...new TextEncoder().encode(value)]
    .map((b) => {
      const c = String.fromCharCode(b);
      return /[A-Za-z0-9\-._~]/.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
    })
    .join("");
}
