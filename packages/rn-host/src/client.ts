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
  hasNonFiniteNumber,
  isPlainObject,
  validModuleID,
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

/** The only context message this host sends (iframe-host.ts wrapping
 *  BridgeSession.context()): exactly {type, context}, where the context
 *  carries exactly the seven ModuleContext fields the session builds and
 *  the environment exactly the five ModuleEnvironment fields. initialPath
 *  is optional in the native-mirroring type, but the session always sends
 *  it — null when unset — so a context without it is not one this host
 *  sent. Every field is checked against the contract and nothing beyond
 *  it: the module id against contract.ts validModuleID, userID and
 *  initialPath as string-or-null, accent as a plain string, textScale as
 *  a finite number, with no format or bounds invented for any of them.
 *  Anything else reads as null here, so connectToHost keeps waiting
 *  instead of pinning the shell origin to a malformed first message or
 *  handing contribution code a context that violates its own type. */
function parseContext(value: unknown): ModuleContext | null {
  if (
    !isPlainObject(value) ||
    !exactKeys(value, ["type", "context"]) ||
    value["type"] !== "modula.host.context"
  ) {
    return null;
  }
  const context = value["context"];
  if (
    !isPlainObject(context) ||
    !exactKeys(context, [
      "surfaceToken",
      "moduleID",
      "bridgeVersion",
      "environment",
      "userID",
      "signedIn",
      "initialPath",
    ])
  ) {
    return null;
  }
  const environment = context["environment"];
  if (
    !isPlainObject(environment) ||
    !exactKeys(environment, ["colorScheme", "oled", "accent", "reduceMotion", "textScale"])
  ) {
    return null;
  }
  const surfaceToken = context["surfaceToken"];
  const moduleID = context["moduleID"];
  const userID = context["userID"];
  const signedIn = context["signedIn"];
  const initialPath = context["initialPath"];
  const colorScheme = environment["colorScheme"];
  const oled = environment["oled"];
  const accent = environment["accent"];
  const reduceMotion = environment["reduceMotion"];
  const textScale = environment["textScale"];
  if (typeof surfaceToken !== "string" || !/^[0-9a-f]{64}$/.test(surfaceToken)) return null;
  if (!validModuleID(moduleID)) return null;
  if (context["bridgeVersion"] !== BRIDGE_VERSION) return null;
  if (typeof userID !== "string" && userID !== null) return null;
  if (typeof signedIn !== "boolean") return null;
  if (typeof initialPath !== "string" && initialPath !== null) return null;
  if (colorScheme !== "light" && colorScheme !== "dark") return null;
  if (typeof oled !== "boolean" || typeof reduceMotion !== "boolean") return null;
  if (typeof accent !== "string") return null;
  if (typeof textScale !== "number" || !Number.isFinite(textScale)) return null;
  return {
    surfaceToken,
    moduleID,
    bridgeVersion: BRIDGE_VERSION,
    environment: { colorScheme, oled, accent, reduceMotion, textScale },
    userID,
    signedIn,
    initialPath,
  };
}

/** The only reply wires the host sends (contract.ts replyWire/errorWire):
 *  exactly {ok:true,data} or {ok:false,error:{code,message}}, where the
 *  error code is a known one and its text is that code's fixed host text —
 *  backend or transport text never crosses. Anything else is not a reply
 *  this host sent, however plausible its shape, so it reads as null here
 *  and the request fails closed instead of dereferencing it or settling
 *  on it loosely. Data itself is otherwise untouched: null, false, 0,
 *  "" and empty containers are all legitimate answers. The one refusal
 *  inside it is a non-finite number: the host refuses one before
 *  encoding and JSON.stringify could never spell one as 1e999, so a
 *  wire JSON.parse reads as Infinity is not one this host sent. */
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
    return exactKeys(parsed, ["ok", "data"]) && !hasNonFiniteNumber(parsed["data"])
      ? { ok: true, data: parsed["data"] }
      : null;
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

/** A Map or a Set, by its internal collection slot whatever realm
 *  built it -- never instanceof, which is realm-bound, and never the
 *  prototype alone, so an object merely given Map.prototype keeps its
 *  own data. JSON.stringify neither throws for nor carries either:
 *  their entries are not own enumerable properties, so each would
 *  cross as an empty object, or as only any stray own properties. */
const COLLECTION_SIZES = [
  Object.getOwnPropertyDescriptor(Map.prototype, "size")?.get,
  Object.getOwnPropertyDescriptor(Set.prototype, "size")?.get,
];

function isMapOrSet(value: object): boolean {
  for (const size of COLLECTION_SIZES) {
    if (!size) continue;
    try {
      size.call(value);
      return true;
    } catch {
      // No internal collection data of this kind.
    }
  }
  return false;
}

/** An ArrayBuffer, a SharedArrayBuffer or a view of one, by the
 *  internal buffer slot whatever realm built it -- ArrayBuffer.isView
 *  already answers that way for typed arrays and a DataView, and each
 *  byteLength getter probes its own bare buffer (the ArrayBuffer one
 *  throws for a shared buffer), so an object merely given
 *  Uint8Array.prototype keeps its own data. SharedArrayBuffer itself
 *  is absent where the page is not cross-origin isolated, and then no
 *  shared buffer can be built here. JSON.stringify neither throws
 *  for nor carries any of them: a buffer and a DataView would cross
 *  as an empty object, and a typed array as an object of index
 *  fields, its type and length lost. */
const BUFFER_BYTE_LENGTHS = [
  Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength")?.get,
  typeof SharedArrayBuffer === "undefined"
    ? undefined
    : Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, "byteLength")?.get,
];

function isBinaryData(value: object): boolean {
  if (ArrayBuffer.isView(value)) return true;
  for (const byteLength of BUFFER_BYTE_LENGTHS) {
    if (!byteLength) continue;
    try {
      byteLength.call(value);
      return true;
    } catch {
      // No internal buffer data of this kind.
    }
  }
  return false;
}

/** A RegExp, by its internal pattern slot whatever realm built it --
 *  the source getter probes that slot directly, never instanceof,
 *  which is realm-bound, and never the prototype alone, so an object
 *  merely given RegExp.prototype keeps its own data. RegExp.prototype
 *  itself also answers the getter, and it carries no pattern JSON
 *  could carry either. JSON.stringify neither throws for nor carries
 *  a pattern: its source and flags are not own enumerable properties,
 *  so it would cross as an empty object, or as only any stray own
 *  properties. */
const REGEXP_SOURCE = Object.getOwnPropertyDescriptor(RegExp.prototype, "source")?.get;

function isRegExp(value: object): boolean {
  if (!REGEXP_SOURCE) return false;
  try {
    REGEXP_SOURCE.call(value);
    return true;
  } catch {
    // No internal pattern data.
    return false;
  }
}

/** A WeakMap, a WeakSet or a WeakRef, by its internal weak slot
 *  whatever realm built it -- each prototype method probes its own
 *  slot directly, never instanceof, which is realm-bound, and never
 *  the prototype alone, so an object merely given one of those
 *  prototypes keeps its own data. WeakRef itself is absent in older
 *  engines, and then no weak reference can be built here.
 *  JSON.stringify neither throws for nor carries any of them: their
 *  entries and target are not own enumerable properties, so each
 *  would cross as an empty object, or as only any stray own
 *  properties. */
const WEAK_MAP_HAS = WeakMap.prototype.has as (this: unknown, key: object) => boolean;
const WEAK_SET_HAS = WeakSet.prototype.has as (this: unknown, value: object) => boolean;
const WEAK_REF_DEREF =
  typeof WeakRef === "undefined"
    ? undefined
    : (WeakRef.prototype.deref as (this: unknown) => object | undefined);

function isWeakCollectionOrReference(value: object): boolean {
  try {
    WEAK_MAP_HAS.call(value, value);
    return true;
  } catch {
    // No internal WeakMap data.
  }
  try {
    WEAK_SET_HAS.call(value, value);
    return true;
  } catch {
    // No internal WeakSet data.
  }
  if (!WEAK_REF_DEREF) return false;
  try {
    WEAK_REF_DEREF.call(value);
    return true;
  } catch {
    // No internal WeakRef data.
    return false;
  }
}

/** A Date's internal time, whatever realm built it -- getTime probes
 *  that slot directly, never instanceof, which is realm-bound, and
 *  never the prototype alone, so an object merely given
 *  Date.prototype keeps its own data. Undefined is no Date at all;
 *  an invalid Date answers NaN. An array can hold no Date slot, so
 *  callers spare it the throwing probe. */
const DATE_GET_TIME = Date.prototype.getTime as (this: unknown) => number;

function dateTime(value: object): number | undefined {
  try {
    return DATE_GET_TIME.call(value);
  } catch {
    return undefined;
  }
}

/** A URL or its search parameters, by the internal slots the platform
 *  keeps them in -- the href getter and the parameters stringifier probe
 *  those slots directly, never instanceof, and never the prototype
 *  alone, so an object merely given either prototype keeps its own
 *  data. JSON.stringify neither throws for nor carries search
 *  parameters: their entries are not own enumerable properties, so
 *  they would cross as an empty object, or as only any stray own
 *  properties. An array can hold neither slot, so callers spare it the
 *  throwing probes. */
const URL_HREF = Object.getOwnPropertyDescriptor(URL.prototype, "href")?.get;
const SEARCH_PARAMS_TO_STRING = URLSearchParams.prototype.toString as (
  this: unknown,
) => string;

function isUrlOrSearchParams(value: object): boolean {
  if (URL_HREF) {
    try {
      URL_HREF.call(value);
      return true;
    } catch {
      // No internal URL data.
    }
  }
  try {
    SEARCH_PARAMS_TO_STRING.call(value);
    return true;
  } catch {
    return false;
  }
}

/** A boxed Symbol, by its internal symbol data whatever realm boxed
 *  it -- Symbol.prototype.valueOf probes that slot directly, never
 *  the prototype alone, so an object merely given Symbol.prototype
 *  keeps its own data. A primitive symbol is dropped or refused by
 *  stringify, but a boxed one is an ordinary object to it: the symbol
 *  is not an own enumerable property, so it would cross as an empty
 *  object, or as only any stray own properties. An array can hold no
 *  symbol slot, so callers spare it the throwing probe. */
const SYMBOL_VALUE_OF = Symbol.prototype.valueOf as (this: unknown) => symbol;

function isBoxedSymbol(value: object): boolean {
  try {
    SYMBOL_VALUE_OF.call(value);
    return true;
  } catch {
    return false;
  }
}

/** A Blob, by the internal data the platform keeps its bytes in --
 *  the size getter probes that slot directly, never instanceof, and
 *  never the prototype alone, so an object merely given
 *  Blob.prototype keeps its own data. Blob itself is absent in
 *  older engines, and then no Blob can be built here.
 *  JSON.stringify neither throws for nor carries a Blob: its bytes
 *  and type are not own enumerable properties, so it would cross as
 *  an empty object, or as only any stray own properties. An array
 *  can hold no Blob slot, so callers spare it the throwing probe. */
const BLOB_SIZE =
  typeof Blob === "undefined"
    ? undefined
    : Object.getOwnPropertyDescriptor(Blob.prototype, "size")?.get;

function isBlob(value: object): boolean {
  if (!BLOB_SIZE) return false;
  try {
    BLOB_SIZE.call(value);
    return true;
  } catch {
    return false;
  }
}

/** An Intl formatter, by the internal locale and option data each
 *  resolvedOptions probes directly whatever realm built it -- never
 *  instanceof, which is realm-bound, and never a prototype alone, so
 *  an object merely given one keeps its own data. A formatter kind an
 *  older engine does not offer cannot be built there either.
 *  JSON.stringify neither throws for nor carries one: its locale and
 *  options are not own enumerable properties, so it would cross as an
 *  empty object, or as only any stray own properties. An array can
 *  hold no formatter data, so callers spare it the throwing probes.
 *  DurationFormat is newer than the library types this package
 *  compiles against, so it is read by shape and stays absent where
 *  the engine has none. */
const INTL_DURATION_FORMAT = (
  Intl as { DurationFormat?: { prototype: { resolvedOptions: (this: unknown) => unknown } } }
).DurationFormat;
const INTL_RESOLVED_OPTIONS = [
  Intl.Collator?.prototype.resolvedOptions,
  Intl.DateTimeFormat?.prototype.resolvedOptions,
  INTL_DURATION_FORMAT?.prototype.resolvedOptions,
  Intl.DisplayNames?.prototype.resolvedOptions,
  Intl.ListFormat?.prototype.resolvedOptions,
  Intl.NumberFormat?.prototype.resolvedOptions,
  Intl.PluralRules?.prototype.resolvedOptions,
  Intl.RelativeTimeFormat?.prototype.resolvedOptions,
  Intl.Segmenter?.prototype.resolvedOptions,
] as (((this: unknown) => unknown) | undefined)[];

function isIntlFormatter(value: object): boolean {
  for (const resolvedOptions of INTL_RESOLVED_OPTIONS) {
    if (!resolvedOptions) continue;
    try {
      resolvedOptions.call(value);
      return true;
    } catch {
      // No internal formatter data of this kind.
    }
  }
  return false;
}

/** An Intl.Locale, by the internal locale data its baseName getter
 *  probes directly whatever realm built it -- never instanceof, which
 *  is realm-bound, and never the prototype alone, so an object merely
 *  given Intl.Locale.prototype keeps its own data. An engine without
 *  Intl.Locale cannot build one there either. JSON.stringify neither
 *  throws for nor carries one: its language, region and extensions
 *  are not own enumerable properties and it has no toJSON, so it
 *  would cross as an empty object, or as only any stray own
 *  properties. An array can hold no Locale data, so callers spare it
 *  the throwing probe. */
const INTL_LOCALE_BASE_NAME = Intl.Locale
  ? Object.getOwnPropertyDescriptor(Intl.Locale.prototype, "baseName")?.get
  : undefined;

function isIntlLocale(value: object): boolean {
  if (!INTL_LOCALE_BASE_NAME) return false;
  try {
    INTL_LOCALE_BASE_NAME.call(value);
    return true;
  } catch {
    return false;
  }
}

/** A Promise, by the internal state the engine keeps it in --
 *  Promise.prototype.then checks that slot before anything else, so
 *  it probes whatever realm built the Promise, while a plain
 *  thenable or an object merely given Promise.prototype throws and
 *  keeps its own data. The probe carries an inert rejection handler,
 *  so probing a rejected Promise leaves no unhandled rejection
 *  behind. JSON.stringify neither throws for nor carries a Promise:
 *  its state and settled value are not own enumerable properties, so
 *  a value a contribution forgot to await would cross as an empty
 *  object, or as only any stray own properties. An array can hold no
 *  Promise slot, so callers spare it the throwing probe. */
const PROMISE_THEN = Promise.prototype.then as (
  this: unknown,
  onFulfilled: undefined,
  onRejected: () => undefined,
) => unknown;

function isPromise(value: object): boolean {
  try {
    PROMISE_THEN.call(value, undefined, () => undefined);
    return true;
  } catch {
    return false;
  }
}

/** Headers or FormData, by the internal data the platform keeps
 *  their entries in -- each prototype has method probes that data
 *  directly, never instanceof, and never the prototype alone, so an
 *  object merely given either prototype keeps its own data. Either
 *  global is absent in older engines, and then no such value can be
 *  built here. JSON.stringify neither throws for nor carries them:
 *  their entries are not own enumerable properties, so each would
 *  cross as an empty object, or as only any stray own properties.
 *  An array can hold neither kind of data, so callers spare it the
 *  throwing probes. */
const HEADERS_HAS =
  typeof Headers === "undefined"
    ? undefined
    : (Headers.prototype.has as (this: unknown, name: string) => boolean);
const FORM_DATA_HAS =
  typeof FormData === "undefined"
    ? undefined
    : (FormData.prototype.has as (this: unknown, name: string) => boolean);

function isHeadersOrFormData(value: object): boolean {
  for (const has of [HEADERS_HAS, FORM_DATA_HAS]) {
    if (!has) continue;
    try {
      has.call(value, "x");
      return true;
    } catch {
      // No internal entry data of this kind.
    }
  }
  return false;
}

/** A fetch Request or Response, by the internal data the platform
 *  keeps them in -- the url and status getters probe that data
 *  directly, never instanceof, and never the prototype alone, so an
 *  object merely given either prototype keeps its own data. Either
 *  global is absent in older engines, and then no such value can be
 *  built here. JSON.stringify neither throws for nor carries them:
 *  the URL, status and body are not own enumerable properties, so
 *  each would cross as an empty object, or as only any stray own
 *  properties. An array can hold neither kind of data, so callers
 *  spare it the throwing probes. */
const FETCH_GETTERS = [
  typeof Request === "undefined"
    ? undefined
    : Object.getOwnPropertyDescriptor(Request.prototype, "url")?.get,
  typeof Response === "undefined"
    ? undefined
    : Object.getOwnPropertyDescriptor(Response.prototype, "status")?.get,
];

function isRequestOrResponse(value: object): boolean {
  for (const getter of FETCH_GETTERS) {
    if (!getter) continue;
    try {
      getter.call(value);
      return true;
    } catch {
      // No internal fetch data of this kind.
    }
  }
  return false;
}

/** An AbortSignal or an AbortController, by the internal data the
 *  platform keeps them in -- the aborted and signal getters probe that
 *  data directly, never instanceof, and never the prototype alone, so
 *  an object merely given either prototype keeps its own data. Either
 *  global is absent in older engines, and then no such value can be
 *  built here. JSON.stringify neither throws for nor carries them: the
 *  aborted state, its reason and the controller's signal are not own
 *  enumerable properties, so each would cross as an empty object, or as
 *  only any stray own properties. An array can hold neither kind of
 *  data, so callers spare it the throwing probes. */
const ABORT_GETTERS = [
  typeof AbortSignal === "undefined"
    ? undefined
    : Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get,
  typeof AbortController === "undefined"
    ? undefined
    : Object.getOwnPropertyDescriptor(AbortController.prototype, "signal")?.get,
];

function isAbortSignalOrController(value: object): boolean {
  for (const getter of ABORT_GETTERS) {
    if (!getter) continue;
    try {
      getter.call(value);
      return true;
    } catch {
      // No internal abort data of this kind.
    }
  }
  return false;
}

/** A CryptoKey, by the internal data the platform keeps its material
 *  in -- the type getter probes that data directly, never instanceof,
 *  and never the prototype alone, so an object merely given
 *  CryptoKey.prototype keeps its own data. CryptoKey itself is absent
 *  where Web Crypto is, and then no key can be built here.
 *  JSON.stringify neither throws for nor carries a key: its material,
 *  algorithm and usages are not own enumerable properties and it has
 *  no toJSON, so it would cross as an empty object, or as only any
 *  stray own properties. An array can hold no key data, so callers
 *  spare it the throwing probe. */
const CRYPTO_KEY_TYPE =
  typeof CryptoKey === "undefined"
    ? undefined
    : Object.getOwnPropertyDescriptor(CryptoKey.prototype, "type")?.get;

function isCryptoKey(value: object): boolean {
  if (!CRYPTO_KEY_TYPE) return false;
  try {
    CRYPTO_KEY_TYPE.call(value);
    return true;
  } catch {
    // No internal key data.
    return false;
  }
}

/** The prototype links a walk may follow, or null past a generous
 *  bound. A genuine chain is a handful of links -- a class hierarchy
 *  and the platform prototypes under it -- but a Proxy getPrototypeOf
 *  trap can answer itself, or a fresh object, forever, so a walk that
 *  only stops at null loops the request with no rejection and nothing
 *  posted. Both walks in this encoder (the older-engine Error tag
 *  walk and the inherited-field walk) share this one bound, the
 *  encoder applies it before any platform probe (some platform
 *  brand checks follow the chain themselves), and a chain past it
 *  answers null so each caller refuses the value
 *  fail-closed rather than truncating the walk and guessing about the
 *  links it never saw. 1,000 links is far past any real hierarchy
 *  while still ending a cycling trap promptly. */
const MAX_PROTOTYPE_LINKS = 1_000;

function boundedPrototypeChain(start: object | null): object[] | null {
  const chain: object[] = [];
  let current = start;
  while (current !== null) {
    if (chain.length >= MAX_PROTOTYPE_LINKS) return null;
    chain.push(current);
    current = Object.getPrototypeOf(current);
  }
  return chain;
}

/** An Error, by the internal error data the engine keeps it in --
 *  Error.isError probes that data directly where the engine has it,
 *  whatever realm built the Error, and in an older engine
 *  Object.prototype.toString names that same data, but only while no
 *  Symbol.toStringTag anywhere on the value can spell or hide the
 *  name: a value carrying one answers false here, so an object merely
 *  tagged "Error" keeps its own data, at the cost of a genuine Error
 *  carrying a tag of its own slipping past that older engine alone.
 *  Never instanceof, which is realm-bound, and never the prototype
 *  alone, so an object merely given Error.prototype keeps its own
 *  data, and descriptors read no getter. JSON.stringify neither
 *  throws for nor carries an Error: its name, message, cause and
 *  stack (and an AggregateError's errors) are not own enumerable
 *  properties and it has no toJSON, so it would cross as an empty
 *  object, or as only any stray own properties. An array can hold no
 *  error data, so callers spare it the probe. */
const ERROR_IS_ERROR = (Error as { isError?: (value: unknown) => boolean }).isError;
const OBJECT_TO_STRING = Object.prototype.toString as (this: unknown) => string;

function isErrorValue(value: object): boolean {
  if (ERROR_IS_ERROR) return ERROR_IS_ERROR(value);
  try {
    const prototypes = boundedPrototypeChain(Object.getPrototypeOf(value));
    // Past the bound no walk can prove no link carries a tag, so the
    // value refuses here exactly as an Error does, never looping and
    // never guessing about the links past the bound. The bound counts
    // prototype links, as in the encoder's early and inherited walks,
    // so the value itself is checked for a tag beside the chain rather
    // than spending one of its links.
    if (prototypes === null) return true;
    for (const current of [value, ...prototypes]) {
      if (Object.getOwnPropertyDescriptor(current, Symbol.toStringTag)) return false;
    }
    return OBJECT_TO_STRING.call(value) === "[object Error]";
  } catch {
    return false;
  }
}

/** An own enumerable array field JSON would drop -- stringify writes
 *  an array from its indices alone, so a named or symbol field hung on
 *  a list, or a key that only looks like an index ("01", "-1", one
 *  past the last index an array can hold), would cross silently lost
 *  while the entries crossed. Only a canonical index inside the length
 *  is one JSON carries; a field that is not enumerable was never
 *  JSON's to carry, and keys and descriptors read no getter, so a
 *  refused field is never run. */
function hasDroppedArrayField(value: unknown[]): boolean {
  for (const key of Object.keys(value)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= value.length || String(index) !== key) {
      return true;
    }
  }
  return hasEnumerableSymbolField(value);
}

/** An own enumerable symbol field JSON would drop -- stringify writes
 *  an object from its string keys alone and an array from its indices
 *  alone, so a field held under a symbol would cross silently lost
 *  while the rest crossed. A field that is not enumerable was never
 *  JSON's to carry, and symbols and descriptors read no getter, so a
 *  refused field is never run. */
function hasEnumerableSymbolField(value: object): boolean {
  for (const key of Object.getOwnPropertySymbols(value)) {
    if (Object.getOwnPropertyDescriptor(value, key)?.enumerable) return true;
  }
  return false;
}

/** An own enumerable field on a boxed String, Number or Boolean JSON
 *  would drop -- stringify unboxes each from its internal data alone,
 *  so a note hung on the box would cross silently lost while the
 *  scalar crossed. The internal slots are probed directly through
 *  the prototypes, whatever realm boxed the value, so an object
 *  merely given one of those prototypes keeps its own data. The one
 *  field a String box does carry is a canonical index inside the
 *  text, which is the text itself; a field that is not enumerable
 *  was never JSON's to carry, and keys alone read no getter, so a
 *  refused field is never run. */
function hasDroppedBoxedField(value: object): boolean {
  let text: string | undefined;
  try {
    text = (String.prototype.valueOf as (this: unknown) => string).call(value);
  } catch {
    // No internal String data: a Number or Boolean box, or neither.
  }
  if (text === undefined) {
    let boxed = false;
    for (const valueOf of [Number.prototype.valueOf, Boolean.prototype.valueOf]) {
      try {
        (valueOf as (this: unknown) => unknown).call(value);
        boxed = true;
        break;
      } catch {
        // No internal data of this kind.
      }
    }
    return boxed && Object.keys(value).length > 0;
  }
  for (const key of Object.keys(value)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= text.length || String(index) !== key) {
      return true;
    }
  }
  return false;
}

/** An inherited enumerable data field JSON would drop -- stringify
 *  writes an object from its own enumerable string keys alone and an
 *  array from its indices alone, so a note a contribution can read
 *  straight off its record, held on a prototype under a string key or
 *  a symbol, would cross silently lost while the rest crossed. The one
 *  inherited field JSON does carry is a canonical array index inside
 *  the length, read through the prototype like any other entry. Only
 *  data fields answer here: an inherited accessor is never run to ask
 *  what it holds (a platform prototype's accessors throw for an object
 *  merely given that prototype, and that object keeps its own data), a
 *  function, undefined or symbol was never data JSON carries, a field
 *  that is not enumerable was never JSON's to carry, and one shadowed
 *  by a nearer field is that field's to answer for. */
function hasDroppedInheritedField(value: object): boolean {
  const seen = new Set<string | symbol>([
    ...Object.getOwnPropertyNames(value),
    ...Object.getOwnPropertySymbols(value),
  ]);
  const chain = boundedPrototypeChain(Object.getPrototypeOf(value));
  // Past the bound no walk can prove no link holds a dropped field,
  // so the value refuses exactly as one holding such a field does,
  // never looping and never truncating the walk.
  if (chain === null) return true;
  for (const prototype of chain) {
    for (const key of [
      ...Object.getOwnPropertyNames(prototype),
      ...Object.getOwnPropertySymbols(prototype),
    ]) {
      if (seen.has(key)) continue;
      seen.add(key);
      const field = Object.getOwnPropertyDescriptor(prototype, key);
      if (!field?.enumerable || !("value" in field)) continue;
      const held: unknown = field.value;
      if (held === undefined || typeof held === "function" || typeof held === "symbol") continue;
      if (typeof key === "string" && Array.isArray(value)) {
        const index = Number(key);
        if (
          Number.isInteger(index) &&
          index >= 0 &&
          index < value.length &&
          String(index) === key
        ) {
          continue;
        }
      }
      return true;
    }
  }
  return false;
}

/** The origin a context may pin: the same trustworthy origin the shell
 *  side requires of itself for the contribution CSP -- https, or http
 *  only on loopback for development. A browser serialises an origin
 *  canonically, so anything whose parsed origin differs (a path, a
 *  default port spelled out, an opaque or unparseable value) is not
 *  one either. */
function trustworthyShellOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.origin !== origin) return false;
  if (url.protocol === "https:") return true;
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
  );
}

/** Wait for the shell's context, pinning the shell origin from that first
 *  message. In production the document's frame-ancestors header is what
 *  guarantees only the real shell can embed — and therefore speak — first. */
export function connectToHost(options: { timeoutMs?: number } = {}): Promise<Host> {
  // setTimeout does not honour every number the type allows: NaN, a
  // negative or infinite duration, and anything past the 32-bit timer
  // maximum all fire almost immediately instead of after the duration
  // the contribution asked for, reporting that the host never sent a
  // context before the shell could send one. Refuse those, and a
  // non-number from untyped code, before any listener or timer exists,
  // as a rejected promise like every other connect failure. An omitted
  // timeout still takes the default; no shorter bound is invented for
  // a real duration. Reading the options is itself guarded: a null
  // options value or a throwing timeoutMs getter from untyped code
  // rejects with that same stable error, never a synchronous throw
  // past the caller's .catch.
  let requestedTimeoutMs: unknown;
  try {
    requestedTimeoutMs = options.timeoutMs;
  } catch {
    return Promise.reject(new Error("The host connect timeout must be a timer duration"));
  }
  let timeoutMs = 20_000;
  if (requestedTimeoutMs !== undefined) {
    if (
      typeof requestedTimeoutMs !== "number" ||
      !Number.isFinite(requestedTimeoutMs) ||
      requestedTimeoutMs < 0 ||
      requestedTimeoutMs > 2_147_483_647
    ) {
      return Promise.reject(new Error("The host connect timeout must be a timer duration"));
    }
    timeoutMs = requestedTimeoutMs;
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("The host never sent a surface context"));
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || !trustworthyShellOrigin(event.origin)) return;
      const context = parseContext(event.data);
      if (!context) return;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      const shellOrigin = event.origin;
      // The validated identity is captured here, never re-read from the
      // mutable context handed to contribution code: mutating that
      // exposed object -- to another surface identity, or to no
      // identity at all -- must not change or drop the identity fields
      // in the exact envelope this client speaks.
      const surfaceToken = context.surfaceToken;
      const moduleID = context.moduleID;
      resolve({
        context,
        request<T = unknown>(action: HostAction, params: Record<string, unknown> = {}): Promise<T> {
          // Encoding is the one step that can fail before the reply
          // Promise exists: circular params, a BigInt, or a throwing
          // toJSON must reject that Promise, never escape as a
          // synchronous throw past the caller's .catch. Nothing is
          // posted to the shell, and the raw encoding error is dropped.
          let wire: string;
          try {
            const envelope = {
              version: BRIDGE_VERSION,
              surfaceToken,
              moduleID,
              action,
              params,
            };
            // What the wire itself carries, learned in the replacer
            // below as stringify reaches it (action before params, in
            // envelope order), plus every container inside a settings
            // values object, so the refusal there can stay scoped to
            // it at any depth.
            let encodedAction: unknown;
            let encodedParams: object | undefined;
            const settingsContainers = new WeakSet<object>();
            wire = JSON.stringify(
              envelope,
              // JSON.stringify writes NaN and infinity as null, at any
              // depth, so a numeric settings or record value would cross
              // -- and could be stored -- as a null nobody chose. The
              // replacer sees each value after toJSON, so a non-finite
              // number however it was produced fails the same way an
              // unencodable value already does. A boxed Number is an
              // object that stringify would only unbox after this
              // replacer ran, so it is unboxed here first. Stringify
              // unboxes by the internal Number data whatever realm
              // boxed it, so that slot is probed directly through
              // Number.prototype -- not instanceof, which is
              // realm-bound, and not any valueOf the box carries. An
              // object without the slot, even one given
              // Number.prototype, is no number and keeps its own data.
              // Finite numbers, boxed or not, and a real null are
              // unchanged. The other values JSON cannot carry refuse
              // where losing one changes the request: stringify writes
              // an undefined, function or symbol array entry, a hole
              // included, as a null nobody chose, and silently drops
              // one from an object -- a settings set whose one value
              // was never produced would cross as an empty object and
              // replace the stored settings with it, filters supplied
              // as a function would cross as no filters at all and
              // widen the query, and a record or function-input field
              // would cross without the field. A function or symbol is
              // a value actually supplied, so either refuses anywhere;
              // undefined refuses in an array or a settings values
              // object. An undefined object field anywhere else still
              // encodes
              // exactly as omission, as it always has: optional
              // records.query or backend.records.list fields built
              // from optional state are the ordinary case, and the
              // host accepts that wire. The replacer sees each value
              // after toJSON, with its holder, so the settings scope
              // is the values object the wire carries for a
              // settings.own action -- only a set carries one, the
              // host denies it on any other operation -- however
              // toJSON produced either; a boxed action string is
              // unboxed by its internal String data, as stringify
              // itself would unbox it.
              function (this: unknown, key, value: unknown) {
                const holder = this;
                if (holder === envelope && key === "action") {
                  encodedAction = value;
                  if (typeof value === "object" && value !== null) {
                    try {
                      encodedAction = (String.prototype.valueOf as (this: unknown) => string).call(
                        value,
                      );
                    } catch {
                      // No internal String data: not a boxed action.
                    }
                  }
                }
                if (
                  holder === envelope &&
                  key === "params" &&
                  typeof value === "object" &&
                  value !== null
                ) {
                  encodedParams = value;
                }
                const inSettings =
                  typeof holder === "object" && holder !== null && settingsContainers.has(holder);
                if (
                  typeof value === "function" ||
                  typeof value === "symbol" ||
                  (value === undefined && (Array.isArray(holder) || inSettings))
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A prototype chain past the shared bound refuses
                // before any other probe, on any action, at any
                // depth: a cycling getPrototypeOf trap would loop
                // not only this encoder's own walks but some platform
                // brand checks below, which follow the chain
                // themselves, so the bound has to answer first. A
                // genuine hierarchy is a handful of links and is
                // unchanged; each walk below stays bounded too, for
                // a trap that changes its answers between reads.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  boundedPrototypeChain(Object.getPrototypeOf(value)) === null
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A Map or a Set refuses on any action, at any depth:
                // the replacer sees each value after toJSON, so one
                // whose toJSON honestly spells a plain object has
                // already become that object here, and one a toJSON
                // produces is still seen. Without this a settings set
                // built from a Map would cross empty and replace the
                // stored settings, and a record field would be stored
                // emptied, with no error either side.
                if (typeof value === "object" && value !== null && isMapOrSet(value)) {
                  throw new Error("The host request could not be encoded");
                }
                // Binary data refuses the same way, on any action, at
                // any depth: the replacer sees each value after toJSON,
                // so bytes whose toJSON honestly spells an array have
                // already become that array here, and bytes a toJSON
                // produces are still seen. Without this a settings set
                // holding bytes would be stored emptied or reshaped,
                // and a record field the same, with no error either
                // side.
                if (typeof value === "object" && value !== null && isBinaryData(value)) {
                  throw new Error("The host request could not be encoded");
                }
                // A pattern refuses the same way, on any action, at
                // any depth: the replacer sees each value after toJSON,
                // so one whose toJSON honestly spells its text has
                // already become that text here, and one a toJSON
                // produces is still seen. Without this a settings set
                // holding a pattern would be stored emptied, and a
                // record field the same, with no error either side.
                if (typeof value === "object" && value !== null && isRegExp(value)) {
                  throw new Error("The host request could not be encoded");
                }
                // A weak collection or reference refuses the same
                // way, on any action, at any depth: the replacer sees
                // each value after toJSON, so one whose toJSON
                // honestly spells plain data has already become that
                // data here, and one a toJSON produces is still seen.
                // Without this a settings set holding one would be
                // stored emptied, and a record field the same, with
                // no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  isWeakCollectionOrReference(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A Date refuses in the two shapes stringify loses it.
                // An invalid one has already become null by the time
                // the replacer runs, so a null is traced to the data
                // property that held it -- a descriptor, never a
                // second getter or toJSON call -- and refused only
                // when that property held a Date with no finite time;
                // a real null and a valid Date spelled null are
                // unchanged. A Date object still here (one a toJSON
                // produced, or one with no callable toJSON) would
                // cross empty or as only stray own properties, its
                // time never spelled. A valid Date normally arrives
                // as its ISO text, and one whose toJSON honestly
                // spells text as that text.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  dateTime(value) !== undefined
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A URL or its search parameters refuse the same way,
                // on any action, at any depth: the replacer sees each
                // value after toJSON, so an ordinary URL has already
                // become its address text here and parameters whose
                // toJSON honestly spells text that text, while one a
                // toJSON produces, a URL with no callable toJSON, and
                // bare parameters are still seen. Without this a
                // settings set or record field holding a query would
                // be stored emptied, with no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isUrlOrSearchParams(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A boxed symbol refuses the same way, on any action,
                // at any depth: the replacer sees each value after
                // toJSON, so one whose toJSON honestly spells text
                // has already become that text here, and one a toJSON
                // produces is still seen. Without this a settings set
                // or record field holding one would be stored emptied,
                // with no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isBoxedSymbol(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A Blob refuses the same way, on any action, at any
                // depth: the replacer sees each value after toJSON, so
                // one whose toJSON honestly spells text has already
                // become that text here, and one a toJSON produces is
                // still seen. Without this a settings set or record
                // field holding a file would be stored emptied, with
                // no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isBlob(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // An Intl formatter refuses the same way, on any
                // action, at any depth: the replacer sees each value
                // after toJSON, so one whose toJSON honestly spells
                // text has already become that text here, and one a
                // toJSON produces is still seen. Without this a
                // settings set or record field holding the formatter
                // itself would be stored emptied, with no error
                // either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isIntlFormatter(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // An Intl.Locale refuses the same way, on any action,
                // at any depth: the replacer sees each value after
                // toJSON, so one whose toJSON honestly spells text
                // has already become that text here, and one a toJSON
                // produces is still seen. Without this a settings set
                // or record field holding the Locale itself would be
                // stored emptied, with no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isIntlLocale(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A Promise refuses the same way, on any action, at
                // any depth: the replacer sees each value after
                // toJSON, so one whose toJSON honestly spells text
                // has already become that text here, and one a
                // toJSON produces is still seen. Without this a
                // settings set or record field holding a value
                // nobody awaited would be stored emptied, with no
                // error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isPromise(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // Headers and FormData refuse the same way, on any
                // action, at any depth: the replacer sees each value
                // after toJSON, so one whose toJSON honestly spells
                // text has already become that text here, and one a
                // toJSON produces is still seen. Without this a
                // settings set or record field holding fetch entries
                // would be stored emptied, with no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isHeadersOrFormData(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A fetch Request or Response refuses the same way,
                // on any action, at any depth: the replacer sees each
                // value after toJSON, so one whose toJSON honestly
                // spells text has already become that text here, and
                // one a toJSON produces is still seen. Without this a
                // settings set or record field holding the Response
                // itself, where the body was meant, would be stored
                // emptied, with no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isRequestOrResponse(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // An AbortSignal or AbortController refuses the same
                // way, on any action, at any depth: the replacer sees
                // each value after toJSON, so one whose toJSON honestly
                // spells text has already become that text here, and
                // one a toJSON produces is still seen. Without this a
                // settings set or record field holding the signal
                // itself would be stored emptied, with no error either
                // side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isAbortSignalOrController(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A CryptoKey refuses the same way, on any action, at
                // any depth: the replacer sees each value after toJSON,
                // so a key whose toJSON honestly spells an exported
                // record has already become that record here, and one
                // a toJSON produces is still seen. Without this a
                // settings set or record field holding the key itself,
                // where an exported key was meant, would be stored
                // emptied, with no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isCryptoKey(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // An Error refuses the same way, on any action, at
                // any depth: the replacer sees each value after
                // toJSON, so one whose toJSON honestly spells text
                // has already become that text here, and one a toJSON
                // produces is still seen. Without this a settings set
                // or record field holding a caught failure itself
                // would be stored emptied, with no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  isErrorValue(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // An array field JSON would drop refuses the same way,
                // on any action, at any depth: the replacer sees each
                // value after toJSON, so a list whose toJSON honestly
                // spells a plain list has already become that list
                // here, and one a toJSON produces is still seen.
                // Without this a settings set or record field holding
                // a list with a note beside its entries would be
                // stored without the note, with no error either side.
                if (Array.isArray(value) && hasDroppedArrayField(value)) {
                  throw new Error("The host request could not be encoded");
                }
                // An enumerable symbol object field refuses the same
                // way, on any action, at any depth: the replacer sees
                // each value after toJSON, so an object whose toJSON
                // honestly spells a plain object has already become
                // that object here, and one a toJSON produces is still
                // seen. Without this a settings set or record field
                // holding a note under a symbol would be stored
                // without the note, with no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  hasEnumerableSymbolField(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // A field on a boxed primitive refuses the same way, on
                // any action, at any depth: the replacer sees each value
                // after toJSON, so a box whose toJSON honestly spells a
                // scalar has already become that scalar here, and one a
                // toJSON produces is still seen. Without this a settings
                // set or record field holding a note beside a boxed
                // scalar would be stored without the note, with no error
                // either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value) &&
                  hasDroppedBoxedField(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                // An inherited enumerable data field refuses the same way,
                // on any action, at any depth: the replacer sees each
                // value after toJSON, so a record whose toJSON honestly
                // spells a plain object has already become that object
                // here, and one a toJSON produces is still seen. Without
                // this a settings set or record field holding a note on
                // its prototype would be stored without the note, with
                // no error either side.
                if (
                  typeof value === "object" &&
                  value !== null &&
                  hasDroppedInheritedField(value)
                ) {
                  throw new Error("The host request could not be encoded");
                }
                if (value === null && typeof holder === "object" && holder !== null) {
                  const held = Object.getOwnPropertyDescriptor(holder, key);
                  const original: unknown =
                    held && "value" in held ? held.value : undefined;
                  if (typeof original === "object" && original !== null) {
                    const time = dateTime(original);
                    if (time !== undefined && !Number.isFinite(time)) {
                      throw new Error("The host request could not be encoded");
                    }
                  }
                }
                if (
                  typeof value === "object" &&
                  value !== null &&
                  (inSettings ||
                    (encodedAction === "settings.own" &&
                      holder === encodedParams &&
                      key === "values"))
                ) {
                  settingsContainers.add(value);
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
                    throw new Error("The host request could not be encoded");
                  }
                  return number;
                }
                return value;
              },
            );
            // JSON.stringify throws for a cycle or a BigInt, but it
            // silently drops a function, a symbol, or a value whose
            // toJSON returns one of those, which would post an
            // envelope carrying no params at all -- not the exact
            // wire this client speaks. Presence alone is not that
            // shape either: a toJSON returning null, an array or a
            // scalar leaves a params field the host could only deny.
            // The encoded wire itself is checked, so toJSON runs
            // only once, and a dropped or reshaped field fails the
            // same way an unencodable value already does. The action
            // is held to the same wire: JSON drops an undefined,
            // function or symbol action from untyped code and keeps a
            // null, scalar, array or object one, neither of which is
            // the string action the bridge speaks. Which strings are
            // supported or granted stays the host's answer.
            const encoded: unknown = JSON.parse(wire);
            if (
              !isPlainObject(encoded) ||
              typeof encoded["action"] !== "string" ||
              !isPlainObject(encoded["params"])
            ) {
              throw new Error("The host request could not be encoded");
            }
          } catch {
            return Promise.reject(
              new HostError("ENCODING_FAILED", "The host request could not be encoded."),
            );
          }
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
            // A reply the port cannot deserialise fires messageerror,
            // not message, so no wire ever reaches parseReply. Answer it
            // exactly as an unreadable wire -- port closed, one stable
            // rejection -- never a request left unsettled forever.
            channel.port1.onmessageerror = () => {
              channel.port1.close();
              fail(new HostError("ENCODING_FAILED", "The host reply could not be read."));
            };
            window.parent.postMessage(wire, shellOrigin, [channel.port2]);
          });
        },
      });
    };
    window.addEventListener("message", onMessage);
  });
}
