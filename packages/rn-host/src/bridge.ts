// Shell-side bridge session: one surface, one contribution, one account.
// This is the web counterpart of ModulaBridge.request + ModuleBackendRequest
// + ModuleBridgeQuotaTracker in modula-native, in the same gate order:
// wire shape -> token/module -> session live -> supported -> granted ->
// quotas -> executor. Contribution JavaScript never supplies a URL, header,
// account, or method name; the records path is built here from the manifest
// the shell resolved, and only the shell's backend callback sees it.

import {
  BRIDGE_V1_ACTIONS,
  BRIDGE_VERSION,
  LIMITS,
  SUPPORTED_ACTIONS,
  byteLength,
  errorWire,
  exactKeys,
  hasLoneSurrogate,
  hasNonFiniteNumber,
  isPlainObject,
  isPropertyName,
  newSurfaceToken,
  replyWire,
  strictEncode,
  validID,
  validModuleID,
  type HostErrorCode,
  type HostRoute,
  type ModuleContext,
  type ModuleEnvironment,
} from "./contract";
import {
  BRIDGE_V1_BACKEND_ACTIONS,
  functionInvokeOutput,
  parseBridgeV1Request,
  sanitizedForJavaScript,
  type BridgeV1Request,
} from "./bridge-v1";

/** A records operation the shell built. Never crosses into the iframe. */
export interface BackendOperation {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

/** Thrown by the shell backend callback with a stable code only. */
export class BackendFailure extends Error {
  constructor(readonly code: HostErrorCode) {
    super(code);
  }
}

/** Key/value seam for settings.own; the shell passes localStorage in the
 *  browser and a Map in tests. Keys are built by the session, never by JS
 *  in the iframe. */
export interface SettingsStorage {
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
}

export interface BridgeHandlers {
  onReady?: () => void;
  onDataReady?: () => void;
  onFail?: () => void;
  /** Return false when the shell cannot show that destination. */
  onNavigate?: (route: HostRoute) => boolean;
  /** Called after the close reply is built; the mounter defers teardown
   *  so the reply still reaches the iframe. */
  onClose?: () => void;
  /** The placement decides: the height it actually gave the surface, or
   *  null when it will not resize. Absent = null, never the requested
   *  height echoed back as if it happened. */
  onResizeRequest?: (height: number) => number | null;
  /** Present the shell's own share sheet with text alone; true only when
   *  a sheet was actually presented (see webShareHandler in
   *  iframe-host.ts). Absent = presented false. Presented is not shared:
   *  the person may cancel. */
  onShare?: (text: string) => boolean | Promise<boolean>;
  /** One bounded code, never free text. Absent = the shell console. */
  onLog?: (level: "info" | "warning" | "error", code: string) => void;
  /** Shell-authenticated fetch (see backend.ts). Absent = records refuse. */
  backend?: (operation: BackendOperation) => Promise<unknown>;
  settingsStorage?: SettingsStorage;
  /** Exact true only while the shell account is still current; checked
   *  before dispatch and again before any asynchronous reply is
   *  delivered. Absent means no account check was supplied. */
  isAccountCurrent?: () => boolean;
}

export interface BridgeSessionConfig {
  moduleID: string;
  /** Collections from the resolved manifest, not from the iframe. */
  collections: readonly string[];
  /** Effective grant: manifest ∩ host-supported ∩ installation grant,
   *  resolved by the shell before mount. Action names, exactly. */
  grantedCapabilities: readonly string[];
  /** Opaque per-account scope for local namespacing. Never sent to JS. */
  accountScope: string;
  signedIn: boolean;
  environment: ModuleEnvironment;
  /** Only when identity.userID is granted; otherwise the context is null. */
  userID?: string | null;
  initialPath?: string | null;
  handlers: BridgeHandlers;
  surfaceToken?: string;
  now?: () => number;
  /** Limits this session itself enforces. The ready watchdog is not
   *  one: the session has no timer, and mountContribution owns that
   *  duration with its own option. */
  limits?: Partial<Record<Exclude<keyof typeof LIMITS, "readyWatchdogMs">, number>>;
}

/** Closed record vocabulary, a direct port of ModuleBackendRequest.parse. */
export function parseRecordsRequest(
  action: string,
  params: Record<string, unknown>,
  moduleID: string,
  collections: readonly string[],
): BackendOperation | null {
  const collection = params["collection"];
  if (typeof collection !== "string" || !collections.includes(collection)) return null;
  if (!validID(collection) || !validModuleID(moduleID)) return null;
  const base = `/v1/modules/${strictEncode(moduleID)}/records/${collection}`;
  const recordPath = (): string | null =>
    validID(params["recordID"]) ? `${base}/${params["recordID"]}` : null;
  const data = (): Record<string, unknown> | null =>
    isPlainObject(params["data"]) ? params["data"] : null;
  const revision = (): number | null => {
    const value = params["expectedRevision"];
    return typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= 9_007_199_254_740_991
      ? value
      : null;
  };

  switch (action) {
    case "backend.records.list": {
      const allowed = ["collection", "cursor", "query", "sort", "direction"];
      if (!Object.keys(params).every((key) => allowed.includes(key))) return null;
      const items: [string, string][] = [
        ["limit", "50"],
        ["recordState", "active"],
      ];
      // Only omission defaults: ?? also read an explicit null as
      // omitted, answering an ordering the contribution never asked
      // for, while null query or cursor already refuse below.
      const sort = params["sort"] === undefined ? "updatedAt" : params["sort"];
      if (sort !== "updatedAt" && sort !== "createdAt" && sort !== "title") return null;
      const direction =
        params["direction"] === undefined ? (sort === "title" ? "asc" : "desc") : params["direction"];
      if (direction !== "asc" && direction !== "desc") return null;
      items.push(["sort", sort], ["direction", direction]);
      if (Object.hasOwn(params, "query")) {
        if (typeof params["query"] !== "string") return null;
        const trimmed = params["query"].trim();
        if ([...trimmed].length > 200 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(trimmed) || hasLoneSurrogate(trimmed)) return null;
        if (trimmed) items.push(["q", trimmed]);
      }
      if (Object.hasOwn(params, "cursor")) {
        if (typeof params["cursor"] !== "string" || !/^[0-9]{1,10}$/.test(params["cursor"])) return null;
        items.push(["cursor", params["cursor"]]);
      }
      const encoded = items.map(([k, v]) => `${k}=${strictEncode(v)}`).join("&");
      return { method: "GET", path: `${base}?${encoded}`, body: null };
    }
    case "backend.records.get": {
      const path = recordPath();
      return exactKeys(params, ["collection", "recordID"]) && path
        ? { method: "GET", path, body: null }
        : null;
    }
    case "backend.records.create": {
      const value = data();
      return exactKeys(params, ["collection", "data"]) && value
        ? { method: "POST", path: base, body: { data: value } }
        : null;
    }
    case "backend.records.update": {
      const path = recordPath();
      const value = data();
      const expected = revision();
      return exactKeys(params, ["collection", "recordID", "data", "expectedRevision"]) &&
        path && value && expected !== null
        ? { method: "PATCH", path, body: { data: value, expectedRevision: expected } }
        : null;
    }
    case "backend.records.delete": {
      const path = recordPath();
      const expected = revision();
      return exactKeys(params, ["collection", "recordID", "expectedRevision"]) &&
        path && expected !== null
        ? { method: "DELETE", path, body: { expectedRevision: expected } }
        : null;
    }
    default:
      return null;
  }
}

/** ModulaBridge.route, unchanged: no URL ever reaches the shell router. */
export function parseRoute(params: Record<string, unknown>): HostRoute | null {
  const route = params["route"];
  if (typeof route !== "string") return null;
  const expected =
    route === "profile" ? ["route", "userId"] : route === "post" ? ["route", "postId"] : ["route"];
  if (!exactKeys(params, expected)) return null;
  switch (route) {
    case "home":
    case "settings":
    case "productHub":
      return { route };
    case "profile":
      return validID(params["userId"]) ? { route, userId: params["userId"] } : null;
    case "post":
      return validID(params["postId"]) ? { route, postId: params["postId"] } : null;
    default:
      return null;
  }
}

/** Fail at construction, not as a context the client rightly refuses
 *  until its 20-second wait expires. Only rules already in the contract
 *  or this session's use are checked: the module and surface-token rules
 *  the client applies, the environment exactly as context() sends it
 *  (accent a plain string, textScale finite, no invented format or
 *  bounds), and the declared types of the rest. A collection outside
 *  validID can never address records on either record path, but the
 *  stricter v1 record-type rule is not imposed here because the legacy
 *  path accepts more. Capabilities are strings only — an unknown or
 *  unsupported grant must still answer UNSUPPORTED_ACTION, not stop a
 *  mount — and userID and initialPath carry no format beyond their
 *  types. accountScope carries none either, beyond one case: when
 *  settings storage is supplied it must be a string this session's
 *  own settings key can encode, because encodeURIComponent throws
 *  for a lone surrogate, so that scope would pass here and then fail
 *  every settings operation as a generic backend failure. Without
 *  storage the key is never built, so nothing is newly refused.
 *  Limit overrides must name a real limit and be
 *  finite, since NaN or infinity would silently disable a comparison;
 *  no bounds are invented for them. The ready watchdog is refused
 *  here all the same: LIMITS names it, but this session has no timer
 *  and reads it nowhere, so an override accepted here would leave
 *  the mount on its contract default in silence. The mount that runs
 *  the timer takes that duration as its own option. Extra config or
 *  handler properties are structural and never sent, so they are
 *  left alone; the environment is exact because it is sent
 *  verbatim. The error names the field, never its value. */
function validateBridgeSessionConfig(value: unknown): asserts value is BridgeSessionConfig {
  function invalid(field: string): never {
    throw new Error(`Invalid BridgeSession config: ${field}`);
  }
  if (!isPlainObject(value)) invalid("config");
  if (!validModuleID(value["moduleID"])) invalid("moduleID");
  const collections = value["collections"];
  if (!Array.isArray(collections) || !Array.from(collections).every((item) => validID(item))) {
    invalid("collections");
  }
  const capabilities = value["grantedCapabilities"];
  if (
    !Array.isArray(capabilities) ||
    !Array.from(capabilities).every((item) => typeof item === "string")
  ) {
    invalid("grantedCapabilities");
  }
  if (typeof value["accountScope"] !== "string") invalid("accountScope");
  if (typeof value["signedIn"] !== "boolean") invalid("signedIn");
  const environment = value["environment"];
  if (
    !isPlainObject(environment) ||
    !exactKeys(environment, ["colorScheme", "oled", "accent", "reduceMotion", "textScale"]) ||
    (environment["colorScheme"] !== "light" && environment["colorScheme"] !== "dark") ||
    typeof environment["oled"] !== "boolean" ||
    typeof environment["accent"] !== "string" ||
    typeof environment["reduceMotion"] !== "boolean" ||
    typeof environment["textScale"] !== "number" ||
    !Number.isFinite(environment["textScale"])
  ) {
    invalid("environment");
  }
  for (const field of ["userID", "initialPath"] as const) {
    const item = value[field];
    if (item !== undefined && item !== null && typeof item !== "string") invalid(field);
  }
  const handlers = value["handlers"];
  if (!isPlainObject(handlers)) invalid("handlers");
  for (const field of [
    "onReady", "onDataReady", "onFail", "onNavigate", "onClose",
    "onResizeRequest", "onShare", "onLog", "backend", "isAccountCurrent",
  ] as const) {
    if (handlers[field] !== undefined && typeof handlers[field] !== "function") {
      invalid(`handlers.${field}`);
    }
  }
  const storage = handlers["settingsStorage"];
  if (
    storage !== undefined &&
    (!isPlainObject(storage) ||
      ["read", "write", "remove"].some((field) => typeof storage[field] !== "function"))
  ) {
    invalid("handlers.settingsStorage");
  }
  if (storage !== undefined && hasLoneSurrogate(value["accountScope"] as string)) {
    invalid("accountScope");
  }
  const surfaceToken = value["surfaceToken"];
  if (
    surfaceToken !== undefined &&
    (typeof surfaceToken !== "string" || !/^[0-9a-f]{64}$/.test(surfaceToken))
  ) {
    invalid("surfaceToken");
  }
  if (value["now"] !== undefined && typeof value["now"] !== "function") invalid("now");
  const limits = value["limits"];
  if (limits !== undefined) {
    if (
      !isPlainObject(limits) ||
      Object.entries(limits).some(
        ([key, limit]) =>
          key === "readyWatchdogMs" ||
          !Object.hasOwn(LIMITS, key) ||
          typeof limit !== "number" ||
          !Number.isFinite(limit),
      )
    ) {
      invalid("limits");
    }
  }
}

function boundTo<F extends (...args: never[]) => unknown>(fn: F, thisArg: object): F;
function boundTo<F extends (...args: never[]) => unknown>(
  fn: F | undefined,
  thisArg: object,
): F | undefined;
function boundTo(
  fn: ((...args: never[]) => unknown) | undefined,
  thisArg: object,
): ((...args: never[]) => unknown) | undefined {
  return fn === undefined ? undefined : Function.prototype.bind.call(fn, thisArg);
}

/** The session owns its config from construction on. Validation alone
 *  left the caller's objects held by reference, so a shell mutating them
 *  afterwards -- pushing a collection or a grant, setting textScale to
 *  NaN, swapping the account scope or a handler -- changed a live
 *  session that had already passed. Data is copied field by field: the
 *  arrays without any stray properties, the environment as exactly its
 *  five contract fields (a non-enumerable field plus an enumerable extra
 *  could slip the key count, and the extra is never sent now), the limits
 *  as their own entries. Handlers and storage may be class instances
 *  whose prototype methods need their original this, private state
 *  included, so each function is captured bound to the object it was
 *  read from -- exactly the this a method call gave it. Binding goes
 *  through Function.prototype.bind, never the function's own bind
 *  property: a custom own bind returning undefined or another function
 *  must not drop or replace a validated handler. The clock is captured
 *  the same way, bound to the config it was read from. Their internal
 *  state stays live, as isAccountCurrent and settings storage must;
 *  replacing a field afterwards does not. Each config field is read once
 *  here, and the constructor re-validates the snapshot, so a getter that
 *  changed its answer between the first validation and this copy fails
 *  closed instead of smuggling an unvalidated value in. */
function snapshotBridgeSessionConfig(config: BridgeSessionConfig): BridgeSessionConfig {
  const environment = config.environment;
  const handlers = config.handlers;
  const storage = handlers.settingsStorage;
  const limits = config.limits;
  return {
    moduleID: config.moduleID,
    collections: Array.from(config.collections),
    grantedCapabilities: Array.from(config.grantedCapabilities),
    accountScope: config.accountScope,
    signedIn: config.signedIn,
    environment: {
      colorScheme: environment.colorScheme,
      oled: environment.oled,
      accent: environment.accent,
      reduceMotion: environment.reduceMotion,
      textScale: environment.textScale,
    },
    userID: config.userID,
    initialPath: config.initialPath,
    handlers: {
      onReady: boundTo(handlers.onReady, handlers),
      onDataReady: boundTo(handlers.onDataReady, handlers),
      onFail: boundTo(handlers.onFail, handlers),
      onNavigate: boundTo(handlers.onNavigate, handlers),
      onClose: boundTo(handlers.onClose, handlers),
      onResizeRequest: boundTo(handlers.onResizeRequest, handlers),
      onShare: boundTo(handlers.onShare, handlers),
      onLog: boundTo(handlers.onLog, handlers),
      backend: boundTo(handlers.backend, handlers),
      settingsStorage: storage
        ? {
            read: boundTo(storage.read, storage),
            write: boundTo(storage.write, storage),
            remove: boundTo(storage.remove, storage),
          }
        : undefined,
      isAccountCurrent: boundTo(handlers.isAccountCurrent, handlers),
    },
    surfaceToken: config.surfaceToken,
    now: boundTo(config.now, config),
    limits: limits ? { ...limits } : undefined,
  };
}

/** One backend answer on its way to contribution JavaScript: the
 *  governed-media strip, then the same non-finite refusal the wire and
 *  stored settings already get. res.json() reads an overflowing
 *  number such as 1e999 as Infinity, and JSON.stringify would cross
 *  it as a null nobody chose, so an answer the host cannot encode
 *  honestly throws here and the caller answers the stable backend
 *  failure an unencodable answer already gets. The check runs after
 *  the strip, so a value on a governed field that never crosses
 *  cannot fail the reply; a large finite number and a real null are
 *  untouched. */
/** One byte cap, without encoding a string certain to break it: UTF-8
 *  is never shorter than the UTF-16 code units it encodes -- a pair
 *  takes four bytes, a lone surrogate the three of U+FFFD, everything
 *  else at least one -- so a string already longer than the cap cannot
 *  fit it. Measuring whole first let an untrusted frame make the shell
 *  allocate a second copy of an arbitrarily large wire before the
 *  request cap refused it, before any quota, since quotas run after
 *  parsing; the reply and settings caps paid the same copy. A string
 *  that could fit is still measured in exact bytes, so multibyte text
 *  and every boundary answer exactly as before. */
function withinByteLimit(value: string, limit: number): boolean {
  return value.length <= limit && byteLength(value) <= limit;
}

function backendReplyWire(value: unknown): string {
  const sanitized = sanitizedForJavaScript(value);
  if (hasNonFiniteNumber(sanitized)) {
    throw new Error("The host reply could not be encoded");
  }
  return replyWire(sanitized);
}

export class BridgeSession {
  readonly surfaceToken: string;
  private readonly config: BridgeSessionConfig;
  private readonly limits: Record<keyof typeof LIMITS, number>;
  private readonly now: () => number;
  private lastActiveAt: number;
  private requestTimes: number[] = [];
  private actionTimes: Record<string, number[]> = {};
  private inFlight = 0;
  private revokedFlag = false;
  ready = false;

  constructor(config: BridgeSessionConfig) {
    validateBridgeSessionConfig(config);
    this.config = snapshotBridgeSessionConfig(config);
    validateBridgeSessionConfig(this.config);
    this.limits = { ...LIMITS, ...this.config.limits };
    this.now = this.config.now ?? Date.now;
    this.surfaceToken = this.config.surfaceToken ?? newSurfaceToken();
    const startedAt = this.clock();
    if (startedAt === null) throw new Error("Invalid BridgeSession config: now");
    this.lastActiveAt = startedAt;
  }

  /** One validated clock reading. Limits are required finite because NaN
   *  or infinity would silently disable a comparison; an unchecked
   *  reading did the same to the idle check, and a NaN quota timestamp
   *  cleared the window it was filtered against. Any finite number is
   *  still a clock -- no bounds are invented -- and anything else is no
   *  reading at all, which every caller treats as fail-closed. A clock
   *  that throws is no reading either: handle() reads it before the
   *  dispatch try/catch, so letting the throw escape would answer a
   *  request with a rejection and shell error text instead of one wire. */
  private clock(): number | null {
    let value: unknown;
    try {
      value = this.now();
    } catch {
      return null;
    }
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  context(): ModuleContext {
    return {
      surfaceToken: this.surfaceToken,
      moduleID: this.config.moduleID,
      bridgeVersion: BRIDGE_VERSION,
      // A copy, so mutating a delivered context cannot reach the session.
      environment: { ...this.config.environment },
      userID: this.config.grantedCapabilities.includes("identity.userID")
        ? (this.config.userID ?? null)
        : null,
      signedIn: this.config.signedIn,
      initialPath: this.config.initialPath ?? null,
    };
  }

  /** Account change, uninstall, revocation, teardown: nothing is admitted
   *  and no in-flight reply is delivered after this. */
  revoke(): void {
    this.revokedFlag = true;
  }

  /** For the mounter: the same liveness handle() enforces -- explicit
   *  revocation, an account no longer current, and idle expiry, a
   *  missing clock reading included -- checked without renewing the
   *  idle clock, so a frame load can neither hand a dead session its
   *  token context again nor keep a live one alive by reloading. */
  isLive(): boolean {
    return this.live(false) === "ok";
  }

  private live(renew: boolean): "ok" | "expired" | "revoked" | "unreadable" {
    if (this.revokedFlag) return "revoked";
    try {
      const isAccountCurrent = this.config.handlers.isAccountCurrent;
      // A supplied check confirms the account only with exact true:
      // a runtime undefined, null, number or string from untyped shell
      // code is no confirmation, not a current account. Absent alone
      // still means no check was supplied.
      if (isAccountCurrent && isAccountCurrent() !== true) return "revoked";
    } catch {
      // An account the shell cannot confirm is not current. handle()
      // checks this before the dispatch try/catch, so letting a throw
      // escape would answer a request with a rejection and shell error
      // text instead of the existing revoked wire; an in-flight reply
      // is discarded the same way, exactly like an account change.
      return "revoked";
    }
    const now = this.clock();
    // No reading is its own state: before dispatch it expires the
    // request, but an in-flight reply keeps the pinned revoked wire
    // (see delivered()). Only a readable clock can prove idle expiry.
    if (now === null) return "unreadable";
    if (now - this.lastActiveAt >= this.limits.sessionIdleMs) return "expired";
    if (renew) this.lastActiveAt = now;
    return "ok";
  }

  private bounded(wire: string): string {
    return withinByteLimit(wire, this.limits.maxReplyBytes) ? wire : errorWire("RESPONSE_TOO_LARGE");
  }

  /** One asynchronous answer on its way out: discarded whole when the
   *  session died during the wait, named by what can be proved about
   *  that death. Collapsing every dead session into
   *  SESSION_REVOKED told a contribution whose slow answer merely
   *  crossed the idle limit that the shell had revoked it -- account
   *  change, uninstall, teardown -- so code that reopens on expiry
   *  and stops for good on revocation made the wrong choice.
   *  Revocation is checked first, so a session the shell ended stays
   *  revoked even when the idle limit also passed. An unreadable clock
   *  (NaN, non-finite, throwing) proves no expiry, so it keeps the
   *  existing SESSION_REVOKED wire for an in-flight reply. */
  private delivered(wire: string): string {
    const state = this.live(false);
    return state === "ok"
      ? wire
      : errorWire(state === "expired" ? "SESSION_EXPIRED" : "SESSION_REVOKED");
  }

  /** One wire string in, one reply string out — the exact native shape. */
  async handle(wire: unknown): Promise<string> {
    if (typeof wire !== "string" || !withinByteLimit(wire, this.limits.maxRequestBytes)) {
      return errorWire("REQUEST_DENIED");
    }
    let value: unknown;
    try {
      value = JSON.parse(wire);
    } catch {
      return errorWire("REQUEST_DENIED");
    }
    if (
      !isPlainObject(value) ||
      !exactKeys(value, ["version", "moduleID", "surfaceToken", "action", "params"]) ||
      value["version"] !== BRIDGE_VERSION ||
      typeof value["action"] !== "string" ||
      !isPlainObject(value["params"])
    ) {
      return errorWire("REQUEST_DENIED");
    }
    // The session is resolved from the surface-bound token; another
    // surface's token or another module's identity resolves to nothing.
    if (value["surfaceToken"] !== this.surfaceToken || value["moduleID"] !== this.config.moduleID) {
      return errorWire("REQUEST_DENIED");
    }
    const state = this.live(true);
    if (state !== "ok") {
      // Unreadable included: no clock reading admits nothing, under
      // the same expired wire as before.
      return errorWire(state === "revoked" ? "SESSION_REVOKED" : "SESSION_EXPIRED");
    }

    const action = value["action"];
    const params = value["params"];
    if (!SUPPORTED_ACTIONS.has(action)) return errorWire("UNSUPPORTED_ACTION");
    if (!this.config.grantedCapabilities.includes(action)) return errorWire("PERMISSION_DENIED");

    // Quotas after authorisation, before any executor: a denied caller
    // learns nothing about limits, and an admitted request counts once.
    // The timestamp is the validated reading that just renewed the
    // session, never a second unchecked one.
    const now = this.lastActiveAt;
    this.requestTimes = this.requestTimes.filter((t) => now - t < this.limits.windowMs);
    const needsSlot =
      action.startsWith("backend.records.") || BRIDGE_V1_BACKEND_ACTIONS.has(action);
    // iOS ModuleBridgeQuotaTracker: share and log carry their own caps
    // inside the same window, and a refusal counts nothing.
    const actionCap =
      action === "share.host"
        ? { key: "share", limit: this.limits.maxSharePerWindow }
        : action === "diagnostics.log"
          ? { key: "log", limit: this.limits.maxLogPerWindow }
          : null;
    const cappedTimes = actionCap
      ? (this.actionTimes[actionCap.key] ?? []).filter((t) => now - t < this.limits.windowMs)
      : [];
    if (
      this.requestTimes.length >= this.limits.maxRequestsPerWindow ||
      (actionCap !== null && cappedTimes.length >= actionCap.limit) ||
      (needsSlot && this.inFlight >= this.limits.maxInFlightBackend)
    ) {
      return errorWire("HOST_RATE_LIMITED");
    }
    this.requestTimes.push(now);
    if (actionCap) this.actionTimes[actionCap.key] = [...cappedTimes, now];
    if (needsSlot) this.inFlight += 1;
    let reply: string;
    try {
      reply = await this.dispatch(action, params);
    } catch {
      // An executor failure (settings storage quota or denial, a shell
      // navigation, diagnostics or close handler) still answers with one
      // stable host wire. Letting it escape would leave the contribution
      // request hanging forever, and shell error text never crosses.
      reply = errorWire("BACKEND_REQUEST_FAILED");
    } finally {
      if (needsSlot) this.inFlight = Math.max(0, this.inFlight - 1);
    }
    // Every dispatched answer takes the delivery check, not only the
    // backend and share paths that already applied it: a synchronous
    // shell handler can end the session, see the account change, or
    // cross the idle limit before returning or throwing, and revoke()
    // promises no in-flight reply -- stored settings included -- is
    // delivered after it. A close whose mounter defers teardown is
    // still live here, so its reply is unchanged.
    return this.bounded(this.delivered(reply));
  }

  private async dispatch(action: string, params: Record<string, unknown>): Promise<string> {
    const { handlers } = this.config;
    // Refused whole, before storage or the backend, with the code that
    // action's other invalid params already get below.
    if (hasNonFiniteNumber(params)) {
      return errorWire(
        action.startsWith("backend.records.") || BRIDGE_V1_BACKEND_ACTIONS.has(action)
          ? "INVALID_BACKEND_REQUEST"
          : action === "navigation.open"
            ? "INVALID_ROUTE"
            : "INVALID_PAYLOAD",
      );
    }
    if (action.startsWith("backend.records.")) {
      const operation = parseRecordsRequest(action, params, this.config.moduleID, this.config.collections);
      if (!operation || !handlers.backend) return errorWire("INVALID_BACKEND_REQUEST");
      let wire: string;
      try {
        // The same governed-media strip records.query applies: this is
        // the same records endpoint, so a media DTO on a record must
        // not cross with its asset or binding ids or its URL through
        // the legacy actions either. Ungoverned fields are unchanged,
        // and an unencodable answer still hits the refusal below.
        wire = backendReplyWire(await handlers.backend(operation));
      } catch (error) {
        wire = errorWire(error instanceof BackendFailure ? error.code : "BACKEND_REQUEST_FAILED");
      }
      // A reply that arrives after revocation or an account change is
      // discarded, exactly as on iOS.
      return this.delivered(wire);
    }
    if (action === "navigation.open") {
      const route = parseRoute(params);
      // Exact true only, like isAccountCurrent and share.host: a truthy
      // string, number or object from untyped shell code -- "false"
      // included -- never confirmed the destination opened.
      if (!route || !handlers.onNavigate || handlers.onNavigate(route) !== true) {
        return errorWire("INVALID_ROUTE");
      }
      return replyWire();
    }
    const v1 = parseBridgeV1Request(action, params, {
      moduleID: this.config.moduleID,
      collections: this.config.collections,
    });
    if (v1) return this.bridgeV1(v1);
    // A v1 action the validator refused is an invalid payload, except
    // the two backend actions, which iOS answers INVALID_BACKEND_REQUEST
    // — the path was never built either way.
    if (BRIDGE_V1_BACKEND_ACTIONS.has(action)) return errorWire("INVALID_BACKEND_REQUEST");
    if (BRIDGE_V1_ACTIONS.has(action)) {
      return errorWire("INVALID_PAYLOAD");
    }
    if (!exactKeys(params, [])) return errorWire("INVALID_PAYLOAD");
    switch (action) {
      case "diagnostics.ready":
        handlers.onReady?.();
        this.ready = true;
        return replyWire();
      case "diagnostics.dataReady":
        handlers.onDataReady?.();
        return replyWire();
      case "diagnostics.fail":
        handlers.onFail?.();
        return replyWire();
      default:
        return errorWire("UNSUPPORTED_ACTION");
    }
  }

  /** Bridge v1 dispatch, ModulaBridge.bridgeV1 in the same order:
   *  parsing and path building live in bridge-v1.ts; this owns the
   *  account recheck, the shell backend and the host UI. */
  private async bridgeV1(request: BridgeV1Request): Promise<string> {
    const { handlers } = this.config;
    switch (request.action) {
      case "records.query":
      case "function.invoke": {
        if (!handlers.backend) return errorWire("INVALID_BACKEND_REQUEST");
        let wire: string;
        try {
          const value = await handlers.backend(request.operation);
          if (request.action === "function.invoke") {
            // Only a completed output reaches JS. A host dispatch is a
            // failure in v1, never a poll. The output takes the same
            // governed-media strip as the records replies: a function
            // that returns a record must not hand JS the media DTO's
            // asset or binding ids or its URL. The shell backend
            // answers parsed JSON, so ungoverned values are unchanged.
            const outcome = functionInvokeOutput(value);
            wire = outcome.completed
              ? backendReplyWire(outcome.output)
              : errorWire("BACKEND_REQUEST_FAILED");
          } else {
            wire = backendReplyWire(value);
          }
        } catch (error) {
          wire = errorWire(error instanceof BackendFailure ? error.code : "BACKEND_REQUEST_FAILED");
        }
        return this.delivered(wire);
      }
      case "settings.own":
        return this.settings(request);
      case "surface.close":
        // Exactly iOS #806: {closed:boolean}, true only when a placement
        // handler exists and was called. Never null.
        if (!handlers.onClose) return replyWire({ closed: false });
        handlers.onClose();
        return replyWire({ closed: true });
      case "surface.resizeRequest": {
        const decided = handlers.onResizeRequest?.(request.height) ?? null;
        return replyWire({
          height: typeof decided === "number" && Number.isFinite(decided) && decided > 0 ? decided : null,
        });
      }
      case "share.host": {
        if (!handlers.onShare) return replyWire({ presented: false });
        let wire: string;
        try {
          const presented = await handlers.onShare(request.text);
          wire = replyWire({ presented: presented === true });
        } catch {
          wire = errorWire("BACKEND_REQUEST_FAILED");
        }
        // A sheet answered -- or failed -- after an account change is
        // not this surface's reply any more, exactly like a backend
        // reply and its failure wire.
        return this.delivered(wire);
      }
      case "diagnostics.log":
        if (handlers.onLog) handlers.onLog(request.level, request.code);
        else console.info(`contribution ${this.config.moduleID} ${request.level} ${request.code}`);
        return replyWire();
    }
  }

  /** settings.own, identical to iOS #806 (RNBridgeV1.settingsOperation +
   *  RNContributionSettingsStore): get / set{values} / clear, exact keys,
   *  set replaces the whole object, at most 65,536 encoded bytes and 64
   *  property-name keys, a cap-breaking write refused whole. Reply data
   *  is the settings object itself, {} after clear. Held by the shell,
   *  namespaced per (account scope, module) — the iframe has no storage
   *  of its own to reach. */
  private settings(request: Extract<BridgeV1Request, { action: "settings.own" }>): string {
    const storage = this.config.handlers.settingsStorage;
    if (!storage) return errorWire("UNSUPPORTED_ACTION");
    const key =
      `modula.rn-host.settings.v1:${encodeURIComponent(this.config.accountScope)}:` +
      encodeURIComponent(this.config.moduleID);
    // One shape rule for both directions: a stored object set could
    // never have written -- more keys than the cap, a name that is
    // not a property name, or a non-finite number JSON.parse read
    // from an overflow such as 1e999, which stringify would cross
    // as a null nobody chose -- is corrupt or foreign-written
    // storage, and reads as no settings rather than crossing to JS.
    // Dispatch already refuses a non-finite wire whole, so set is
    // unchanged; a large finite number and a real null still pass.
    const validSettings = (values: unknown): values is Record<string, unknown> => {
      if (!isPlainObject(values)) return false;
      const keys = Object.keys(values);
      return (
        keys.length <= this.limits.maxSettingsKeys &&
        keys.every(isPropertyName) &&
        !hasNonFiniteNumber(values)
      );
    };
    if (request.operation === "get") {
      // Only a string is stored settings: TextEncoder.encode and
      // JSON.parse both coerce, so a non-string answer from untyped
      // shell storage -- an array holding the JSON, an object whose
      // toString spells it -- would cross as settings no string
      // storage ever held. Anything else reads as no settings,
      // exactly like unparseable storage.
      const raw: unknown = storage.read(key);
      let values: unknown = null;
      try {
        values = typeof raw === "string" && withinByteLimit(raw, this.limits.maxSettingsBytes) ? JSON.parse(raw) : null;
      } catch {
        values = null;
      }
      return replyWire(validSettings(values) ? values : {});
    }
    if (request.operation === "set") {
      const values = request.values;
      if (!validSettings(values)) {
        return errorWire("INVALID_PAYLOAD");
      }
      const encoded = JSON.stringify(values);
      if (!withinByteLimit(encoded, this.limits.maxSettingsBytes)) return errorWire("INVALID_PAYLOAD");
      storage.write(key, encoded);
      return replyWire(values);
    }
    storage.remove(key);
    return replyWire({});
  }
}
