// The shell-authenticated fetch behind backend.records.*. The bearer token
// and the API origin live only here, in shell code; the iframe names a
// declared collection and values, and bridge.ts builds the fixed path.
// Failures map to stable codes by status alone — backend text, codes and
// URLs never reach contribution JavaScript (Swift HostErrorCode.init).

import { GREENFIELD_API_ORIGIN, type FetchFn } from "../../api-client/src/client";
import { hasLoneSurrogate, isPlainObject, type HostErrorCode } from "./contract";
import { BackendFailure, type BackendOperation } from "./bridge";

export function codeForStatus(status: number): HostErrorCode {
  switch (true) {
    case status === 401:
      return "BACKEND_UNAUTHENTICATED";
    case status === 403:
      return "BACKEND_FORBIDDEN";
    case status === 404:
      return "BACKEND_NOT_FOUND";
    case status === 409 || status === 412:
      return "BACKEND_CONFLICT";
    case status === 400 || status === 422:
      return "BACKEND_VALIDATION_FAILED";
    case status === 429:
      return "BACKEND_RATE_LIMITED";
    case status >= 500 && status <= 599:
      return "BACKEND_UNAVAILABLE";
    default:
      return "BACKEND_REQUEST_FAILED";
  }
}

/** The shell fetch, asked for redirects manually (below). FetchFn
 *  alone does not name that field, so this is the same function with
 *  the one init field this backend always sends spelled out; an
 *  ordinary FetchFn still satisfies it. */
type ShellFetchFn = (
  input: string,
  init: NonNullable<Parameters<FetchFn>[1]> & { redirect: "manual" },
) => ReturnType<FetchFn>;

export interface ShellBackendOptions {
  fetchFn: ShellFetchFn;
  /** Current shell access token, or null when signed out. Asked per
   *  request so a refresh or sign-out is honoured immediately. */
  getAccessToken: () => string | null | Promise<string | null>;
  apiOrigin?: string;
}

/** The bearer token leaves only for one canonical trustworthy origin:
 *  https, or http only on loopback for development, exactly as
 *  validateContributionUrl requires of a contribution. Caller text with
 *  one trailing slash removed let a plain-http origin carry the token
 *  in clear, and credentials, a path, a query or a fragment change the
 *  fixed shell-built request; a wildcard hostname is not one host
 *  either. The canonical URL origin is what is used, so a default port
 *  or trailing slash cannot spell the same origin two ways. The error
 *  never repeats the value, credentials included. */
function validatedApiOrigin(value: unknown): string {
  let url: URL;
  try {
    if (typeof value !== "string") throw new Error();
    url = new URL(value);
  } catch {
    throw new Error("API origin must be one valid origin");
  }
  const hostnameOk =
    /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(url.hostname) || /^\[[0-9a-f:.]+\]$/i.test(url.hostname);
  const loopback =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (
    !hostnameOk ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
  ) {
    throw new Error("API origin must be one https origin (http only on loopback, for development)");
  }
  return url.origin;
}

export function createShellBackend(options: ShellBackendOptions) {
  // Only omission defaults: ?? also read an explicit null as omitted,
  // so a null origin from untyped shell configuration silently sent
  // the bearer to the default origin nobody named, instead of the
  // construction refusal every other invalid origin gets.
  const requestedOrigin: unknown = options.apiOrigin;
  const origin = validatedApiOrigin(
    requestedOrigin === undefined ? GREENFIELD_API_ORIGIN : requestedOrigin,
  );
  // Captured with the origin, never re-read from the caller's object:
  // mutating options after construction must not redirect the
  // bearer-bearing request to a replacement fetch or change where the
  // token comes from, exactly as BridgeSession snapshots its handlers.
  // Each function keeps the this a method call gave it, binding through
  // Function.prototype.bind so a custom own bind cannot replace it, and
  // their internal state stays live -- the token source is still asked
  // per request, so a refresh or sign-out is honoured immediately.
  const fetchFn = Function.prototype.bind.call(options.fetchFn, options) as ShellBackendOptions["fetchFn"];
  const getAccessToken = Function.prototype.bind.call(
    options.getAccessToken,
    options,
  ) as ShellBackendOptions["getAccessToken"];
  return async (operation: BackendOperation): Promise<unknown> => {
    // The validated origin only bounds the request if the path starts
    // one: concatenated unchecked, a path with no leading slash
    // continues the authority, so ".evil.example/..." names another
    // host, "@evil.example/..." makes the validated host mere
    // credentials for it, and ":8443/..." changes the port -- the
    // bearer would leave for an origin nobody validated. Every path
    // the session builds starts with "/", and a leading slash ends the
    // authority, so anything else, a non-string or an unreadable
    // operation from untyped shell code included, is refused before
    // the token source is even asked. The path is read once, here,
    // and the method and body with it: the body was read three times
    // -- once to decide the Content-Type, once to decide whether a
    // body exists, and once to encode it -- so a body getter that
    // changed its answer could send a JSON body with no Content-Type,
    // or a different body than the one checked, and an unreadable
    // method or body answered NETWORK_UNAVAILABLE although no network
    // was reached. One reading of each field is the operation.
    let path: unknown;
    let method: BackendOperation["method"];
    let requestBody: BackendOperation["body"];
    try {
      path = operation.path;
      method = operation.method;
      requestBody = operation.body;
    } catch {
      throw new BackendFailure("INVALID_BACKEND_REQUEST");
    }
    if (typeof path !== "string" || !path.startsWith("/")) {
      throw new BackendFailure("INVALID_BACKEND_REQUEST");
    }
    // A leading slash ends the authority, but the rest must survive
    // URL parsing as written: a "#" starts a fragment that is never
    // sent, truncating the fixed path and query after it, and ASCII
    // controls, DEL, a raw space or a backslash are stripped or
    // rewritten, so the request sent would differ from the literal
    // operation. The bridge never builds these raw -- ids are
    // validated, query values go through strictEncode, and only fixed
    // punctuation remains -- so they are refused here, still before
    // the token. Whole dot segments are the same hazard in the path
    // itself: URL parsing collapses "." and ".." -- including the
    // percent-encoded spellings it treats as dots, in either case --
    // before the request leaves, so a path naming one module's
    // records could be sent, bearer token attached, to a different,
    // shallower path. validID already refuses those ids, so no
    // shell-built path carries one. A lone surrogate is lossy the same
    // way: it is not Unicode, so URL parsing substitutes U+FFFD in the
    // path or the query before the request leaves. The bridge never
    // builds one either -- ids are ASCII, and search and filter text
    // are checked before strictEncode. No broader grammar is invented:
    // percent-encoded values, query strings, dots inside a segment, a
    // paired surrogate, a genuine U+FFFD and ordinary non-ASCII text
    // are unchanged.
    if (
      /[#\\\u0000-\u0020\u007f]/.test(path) ||
      hasLoneSurrogate(path) ||
      path
        .split("?")[0]
        .split("/")
        .some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment))
    ) {
      throw new BackendFailure("INVALID_BACKEND_REQUEST");
    }
    // The method gets the same closed check: it was passed to the
    // bearer-bearing fetch exactly as read, so untyped shell code could
    // send a PUT or TRACE the bridge never builds, a lowercase or padded
    // spelling, or a non-string, and a method fetch cannot even spell
    // threw inside the fetch try and answered NETWORK_UNAVAILABLE
    // although no network was reached. The bridge builds GET, POST,
    // PATCH and DELETE only.
    if (method !== "GET" && method !== "POST" && method !== "PATCH" && method !== "DELETE") {
      throw new BackendFailure("INVALID_BACKEND_REQUEST");
    }
    // The pairing is checked too, not each field alone: every GET the
    // bridge builds has a null body, and fetch itself refuses a body
    // on a GET, so an operation pairing the two from untyped shell
    // code threw inside the fetch try below and answered
    // NETWORK_UNAVAILABLE although no network was reached. Every
    // write carries one JSON object -- a record, an expected revision,
    // or a function input with its mutation id -- so a null body on a
    // POST, PATCH or DELETE refuses the same way instead of leaving
    // as a bodyless bearer-bearing mutation. An empty record is still
    // a body.
    if ((method === "GET") !== (requestBody === null)) {
      throw new BackendFailure("INVALID_BACKEND_REQUEST");
    }
    // The body is a record or null, and it is encoded here, before the
    // token: only truthiness was checked, so a falsy body from untyped
    // shell code was silently dropped, a string or array was sent as
    // the JSON body, an object whose toJSON reshaped or dropped it
    // sent that instead, and a circular body threw inside the fetch
    // try and answered NETWORK_UNAVAILABLE although no network was
    // reached. The encoded text itself must be one JSON object, so
    // toJSON runs only once; an empty record is still a body, and
    // null alone is no body. The encoding also refuses a non-finite
    // number, exactly as the client request already does: plain
    // JSON.stringify writes NaN and infinity as null at any depth,
    // so one in an operation from untyped shell code would be sent
    // as a null nobody chose. The replacer sees each value after
    // toJSON, and a boxed Number is unboxed by its internal data
    // through Number.prototype -- whatever realm boxed it, never
    // any valueOf the box carries -- because stringify would only
    // unbox it after this replacer ran. An object without that
    // slot, even one given Number.prototype, keeps its own data; a
    // large finite number and a real null are unchanged. The other
    // values JSON cannot carry get the same refusal: stringify
    // silently drops an undefined, function or symbol field -- a
    // mutation id an untyped shell source failed to produce included
    // -- and writes one in an array, a hole included, as a null
    // nobody chose. The replacer sees every one, after toJSON, so it
    // refuses them here; the bridge builds bodies from the parsed
    // wire and a real mutation id, so none is a body it builds.
    let encodedBody: string | undefined;
    if (requestBody !== null) {
      try {
        if (!isPlainObject(requestBody)) throw new Error();
        encodedBody = JSON.stringify(requestBody, (_key, value: unknown) => {
          if (value === undefined || typeof value === "function" || typeof value === "symbol") {
            throw new Error();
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
            if (!Number.isFinite(number)) throw new Error();
            return number;
          }
          return value;
        });
        if (typeof encodedBody !== "string" || !isPlainObject(JSON.parse(encodedBody))) {
          throw new Error();
        }
      } catch {
        throw new BackendFailure("INVALID_BACKEND_REQUEST");
      }
    }
    // Only a non-empty string is a token: a truthy boolean, number or
    // object from untyped shell code must not be stringified into the
    // Authorization header, and a source that throws or rejects has
    // confirmed no session, so it answers the same stable code a
    // signed-out shell does -- shell error text never crosses. The
    // string itself must be one a header can carry, and no format
    // beyond that is invented: fetch throws building the headers for
    // a NUL, CR or LF, and for any character above U+00FF, which is
    // no ByteString, so such a token threw inside the fetch try below
    // and answered NETWORK_UNAVAILABLE although no network was
    // reached. Punctuation, a Latin-1 character and an internal space
    // are unchanged.
    let token: unknown;
    try {
      token = await getAccessToken();
    } catch {
      throw new BackendFailure("BACKEND_UNAUTHENTICATED");
    }
    if (typeof token !== "string" || token === "" || /[\u0000\r\n\u0100-\uffff]/.test(token)) {
      throw new BackendFailure("BACKEND_UNAUTHENTICATED");
    }
    // The validated origin and the leading-slash path bound only the
    // first request: fetch follows redirects by default, so a 307
    // from that origin could resend a record body to a host nobody
    // validated and have that host's reply accepted as the backend's,
    // and a 302 could quietly turn a write into a read of another
    // path. The bridge builds fixed API paths that answer in place,
    // so redirects are manual: the platform hands the redirect back
    // unfollowed, and below it is the same stable backend failure as
    // any other unusable reply.
    let res: Awaited<ReturnType<FetchFn>>;
    try {
      res = await fetchFn(`${origin}${path}`, {
        method,
        redirect: "manual",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          ...(encodedBody !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(encodedBody !== undefined ? { body: encodedBody } : {}),
      });
    } catch {
      throw new BackendFailure("NETWORK_UNAVAILABLE");
    }
    // The response fields are read once, guarded, like the operation
    // above: the fetch and res.json() were guarded but res.ok and
    // res.status were not, so a null or undefined answer from untyped
    // shell fetch code, or a throwing getter, escaped as a raw throw
    // instead of the stable failure every other unusable reply gets.
    // The status must be the integer a response carries -- a string
    // was coerced by the 5xx comparison -- and ok is exact true below,
    // so a truthy non-boolean cannot present a failure as a success.
    // An unparseable body still lets the status name a real failure.
    let responseOk: unknown;
    let responseStatus: unknown;
    try {
      responseOk = res.ok;
      responseStatus = res.status;
    } catch {
      throw new BackendFailure("BACKEND_REQUEST_FAILED");
    }
    if (typeof responseStatus !== "number" || !Number.isInteger(responseStatus)) {
      throw new BackendFailure("BACKEND_REQUEST_FAILED");
    }
    // Success needs both fields to agree: exact true alone let an
    // untyped shell fetch answer pairing ok:true with a non-2xx
    // integer status and a valid envelope return its data, presenting
    // a backend failure or an unfollowed redirect as an answer. A
    // real fetch ok is 200-299 only, so anything else is answered by
    // its status alone, the body unread -- an unparseable failure
    // body and an opaque status 0 included.
    if (responseOk !== true || responseStatus < 200 || responseStatus > 299) {
      throw new BackendFailure(codeForStatus(responseStatus));
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    // The data field itself must be there, exactly as replyWire, the
    // client reply reader and a function completion already require
    // of their envelopes: ?? null read a 200 {ok:true} as a successful
    // null, presenting a reply that carried no answer as an empty
    // one. A present data keeps its exact value, null included; extra
    // envelope fields are the server's business, and the status still
    // names a real failure either way. The envelope is read once,
    // guarded, like the response fields above: isPlainObject alone
    // cannot promise a body from untyped shell fetch code is readable,
    // so a throwing ok or data getter, or a proxy whose descriptor
    // trap throws when data presence is checked, escaped as a raw
    // shell error, its text included, instead of the stable failure
    // every other unusable reply gets. A non-success response above
    // is still answered by its status alone, its envelope unread.
    let data: unknown;
    try {
      if (!isPlainObject(body) || body["ok"] !== true || !Object.hasOwn(body, "data")) {
        throw new Error();
      }
      data = body["data"];
    } catch {
      throw new BackendFailure(codeForStatus(responseStatus));
    }
    return data;
  };
}
