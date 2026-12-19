// RN bridge v1 actions (rn-host-v1 section 4), additive on the 0.1.0
// wire — the TypeScript counterpart of iOS RNBridgeV1.swift (#806), rule
// for rule. JavaScript never supplies a URL, a header, an account, a
// path, an asset id or a native method name, and every server action
// reuses the contract the declarative host already proved:
//
//  - records.query ports ProductUIGovernedMedia.queryExtension +
//    recordListPath for the one binding shape an RN surface can name
//    (source record.query, scalar filters only — a route-parameter
//    object is refused, never dropped, because an RN surface has no
//    host route), so declared filterable/sortable fields, typed sort,
//    reference filters and mediaRoles (at most 4) have the same shape
//    rules as iOS and the server stays the authority on which fields
//    exist. Honest limit, checked against server main 2026-12-16: the
//    records route does not reserve mediaRoles or continueWatching yet,
//    so a query naming them is refused by the server as an unsupported
//    filter field (BACKEND_VALIDATION_FAILED here) — exactly as the
//    same query from iOS is today. They are forwarded as declared,
//    never silently dropped into a wider query, and they start working
//    when the server contract lands, with no host change.
//  - function.invoke reuses ProductUIFunctionInvokeContract's
//    governed-id rule, endpoint and outcome rule. The mutation id is
//    host-generated per attempt; the server checks the installed
//    release, the schema and the permission review. That endpoint is
//    real on server main (POST /v1/modules/:moduleId/functions/
//    :functionId/:version/invoke).
//
// Deliberately absent, as on iOS: a media host component or attach, AI,
// notifications, clipboard, files, biometrics, background work, haptics
// (no web haptic engine), and any generic request/invoke/fetch action.
//
// parseBridgeV1Request is the one validator: BridgeSession dispatches
// only what it returns, and tests execute the shared rn-bridge-v1.json
// vectors through it, so a vector can never pass a test-only copy.

import {
  exactKeys,
  hasLoneSurrogate,
  isPlainObject,
  isPropertyName,
  strictEncode,
  validModuleID,
} from "./contract";
import type { BackendOperation } from "./bridge";

export type BridgeV1Request =
  | { action: "records.query"; operation: BackendOperation }
  | { action: "function.invoke"; operation: BackendOperation }
  | { action: "settings.own"; operation: "get" | "clear" }
  | { action: "settings.own"; operation: "set"; values: Record<string, unknown> }
  | { action: "surface.close" }
  | { action: "surface.resizeRequest"; height: number }
  | { action: "share.host"; text: string }
  | { action: "diagnostics.log"; level: "info" | "warning" | "error"; code: string };

export interface BridgeV1Context {
  moduleID: string;
  /** Collections from the resolved manifest, not from the iframe. */
  collections: readonly string[];
  /** Host-generated per function.invoke attempt; injectable in tests. */
  newMutationID?: () => string;
}

/** Actions that hold an in-flight quota slot like the record actions. */
export const BRIDGE_V1_BACKEND_ACTIONS: ReadonlySet<string> = new Set([
  "records.query",
  "function.invoke",
]);

// MARK: - records.query

/** ProductUIDocument.isValidRecordType. */
const RECORD_TYPE = /^[a-z][a-z0-9-]{0,63}$/;
/** ProductUIGovernedMedia.isRole. */
const MEDIA_ROLE = /^[a-z][a-z0-9-]{0,31}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

function recordsQueryOperation(
  params: Record<string, unknown>,
  context: BridgeV1Context,
): BackendOperation | null {
  const allowed = [
    "collection", "recordState", "limit", "sort", "direction",
    "filters", "mediaRoles", "continueWatching", "query", "cursor",
  ];
  const collection = params["collection"];
  if (
    !Object.keys(params).every((key) => allowed.includes(key)) ||
    typeof collection !== "string" ||
    !context.collections.includes(collection) ||
    !RECORD_TYPE.test(collection) ||
    !validModuleID(context.moduleID)
  ) {
    return null;
  }
  // Filters are scalars only here, as on iOS: an object or array filter
  // is refused, never dropped.
  const filtersValue = params["filters"];
  if (filtersValue !== undefined) {
    if (
      !isPlainObject(filtersValue) ||
      !Object.values(filtersValue).every(
        (value) => value === null || ["string", "number", "boolean"].includes(typeof value),
      )
    ) {
      return null;
    }
  }
  const recordState = params["recordState"];
  if (recordState !== undefined && recordState !== "active" && recordState !== "deleted") {
    return null;
  }
  let mediaRoles: string[] = [];
  if (params["mediaRoles"] !== undefined) {
    const roles = params["mediaRoles"];
    const roleKeys = Array.isArray(roles) ? Object.keys(roles) : [];
    if (
      !Array.isArray(roles) ||
      roles.length < 1 ||
      roles.length > 4 ||
      // Dense and exact: every() skips array holes, so a sparse array
      // would otherwise join into an empty role; stray properties are
      // not part of the declared shape either. A count alone is not
      // enough, because one hole plus one stray enumerable property
      // compensates exactly: the enumerable keys themselves must be
      // precisely the canonical indices 0 to length - 1.
      roleKeys.length !== roles.length ||
      roleKeys.some((key, index) => key !== String(index)) ||
      !roles.every((role) => typeof role === "string" && MEDIA_ROLE.test(role)) ||
      new Set(roles).size !== roles.length
    ) {
      return null;
    }
    mediaRoles = roles as string[];
  }
  // Always a governed extension, never the legacy path: without a sort
  // the shared validator would treat filters and limit as legacy and the
  // list path would silently ignore them, which is a wider query than
  // the contribution asked for (RNBridgeV1.recordsQueryRequest).
  let sort = params["sort"];
  if (params["continueWatching"] === undefined && sort === undefined) sort = "updatedAt";
  if (sort !== undefined && (typeof sort !== "string" || !isPropertyName(sort))) return null;
  const direction = params["direction"];
  if (direction !== undefined && direction !== "asc" && direction !== "desc") return null;
  const limit = params["limit"];
  if (
    limit !== undefined &&
    (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)
  ) {
    return null;
  }
  let continueWatching = false;
  if (params["continueWatching"] !== undefined) {
    // Only ever true, newest progress first, and it must declare the
    // roles it renders.
    if (
      params["continueWatching"] !== true ||
      sort !== undefined ||
      direction !== undefined ||
      mediaRoles.length === 0
    ) {
      return null;
    }
    continueWatching = true;
  }
  const filters: [string, unknown][] = [];
  if (filtersValue !== undefined) {
    const fields = Object.keys(filtersValue as Record<string, unknown>).sort();
    if (fields.length > 6) return null;
    for (const field of fields) {
      const value = (filtersValue as Record<string, unknown>)[field];
      if (!isPropertyName(field)) return null;
      // Query text, so the contract lone-surrogate rule applies here
      // too: JSON.stringify would escape the lone half into a filter
      // naming text that is not Unicode, instead of refusing it.
      if (typeof value === "string" && (value.length > 500 || hasLoneSurrogate(value))) return null;
      if (typeof value === "number" && !Number.isFinite(value)) return null;
      filters.push([field, value]);
    }
  }
  let search = "";
  if (params["query"] !== undefined) {
    if (typeof params["query"] !== "string") return null;
    search = params["query"].trim();
    if ([...search].length > 200 || CONTROL.test(search) || hasLoneSurrogate(search)) return null;
  }
  const cursor = params["cursor"];
  if (cursor !== undefined && (typeof cursor !== "string" || !/^[0-9]{1,10}$/.test(cursor))) {
    return null;
  }
  // ProductUIGovernedMedia.recordListPath, in its parameter order: a
  // declared sort is the package's ordering; continue watching is
  // newest progress first, the server's to make. Filters ride the
  // server's existing filter.<field>=<JSON scalar> form.
  const items: [string, string][] = [
    ["limit", String(limit ?? 100)],
    ["recordState", (recordState as string | undefined) ?? "active"],
  ];
  if (!continueWatching) {
    items.push(["sort", (sort as string | undefined) ?? "updatedAt"]);
    items.push(["direction", (direction as string | undefined) ?? "desc"]);
  }
  if (mediaRoles.length > 0) items.push(["mediaRoles", mediaRoles.join(",")]);
  if (continueWatching) items.push(["continueWatching", "true"]);
  for (const [field, value] of filters) items.push([`filter.${field}`, JSON.stringify(value)]);
  if (search) items.push(["q", search]);
  if (cursor !== undefined) items.push(["cursor", cursor as string]);
  const encoded = items.map(([k, v]) => `${strictEncode(k)}=${strictEncode(v)}`).join("&");
  return {
    method: "GET",
    path: `/v1/modules/${strictEncode(context.moduleID)}/records/${collection}?${encoded}`,
    body: null,
  };
}

/** Governed media DTOs reach JS as presentation metadata only, exactly
 *  RNBridgeV1.sanitizedForJavaScript: a `media` array whose entries
 *  carry an asset or binding id is reduced to the allowlisted fields,
 *  so ids and any URL on those entries stay host-side. The kept fields
 *  are sanitised the same way as everything else, never copied by
 *  reference: a governed media DTO nested inside one of them (progress
 *  is object-shaped) must not cross with the ids the outer entry was
 *  stripped of. The honest
 *  limit is iOS's too: this recognises that one DTO shape. A URL or id
 *  the server puts anywhere else in a reply, or in a record's own
 *  fields, passes through untouched — the server contract is what
 *  must not send one. */
export function sanitizedForJavaScript(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizedForJavaScript);
  if (!isPlainObject(value)) return value;
  const kept = new Set([
    "role", "order", "kind", "contentType", "size", "width", "height",
    "durationSeconds", "hasThumbnail", "hasPreview", "caption", "progress",
  ]);
  // fromEntries, never assignment: a server key of __proto__ lands as an
  // ordinary own key, not on the prototype.
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (
        key === "media" &&
        Array.isArray(item) &&
        item.some((entry) => isPlainObject(entry) && (Object.hasOwn(entry, "assetId") || Object.hasOwn(entry, "bindingId")))
      ) {
        return [
          key,
          item.map((entry) =>
            isPlainObject(entry)
              ? Object.fromEntries(
                  Object.entries(entry)
                    .filter(([field]) => kept.has(field))
                    .map(([field, keptValue]) => [field, sanitizedForJavaScript(keptValue)]),
                )
              : {},
          ),
        ];
      }
      return [key, sanitizedForJavaScript(item)];
    }),
  );
}

// MARK: - function.invoke

/** ProductUIFunctionInvokeContract.isGovernedFunctionId: a local id, or
 *  fully qualified under the artifact's own product id. A function
 *  namespaced under a different product is rejected. */
function isGovernedFunctionId(value: string, productId: string): boolean {
  if (value.length < 1 || value.length > 200) return false;
  if (/^[a-z][a-z0-9-]*$/.test(value)) return true;
  const prefix = `${productId}.function.`;
  if (!value.startsWith(prefix)) return false;
  const segments = value.slice(prefix.length).split(".");
  return segments.length > 0 && segments.every((segment) => /^[a-z][a-z0-9-]+$/.test(segment));
}

/** Exact semver, as documented: dot-separated prerelease and build
 *  identifiers, never empty, and no leading zero in a numeric
 *  prerelease identifier. One loose character class let 1.0.0-alpha..1
 *  or 1.0.0-01 build a shell path naming a version that cannot exist,
 *  instead of the refusal every other malformed version gets here.
 *  Build identifiers keep their leading zeros, as semver allows. */
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;

function functionInvokeOperation(
  params: Record<string, unknown>,
  context: BridgeV1Context,
): BackendOperation | null {
  const functionId = params["functionId"];
  const version = params["functionVersion"];
  const input = params["input"];
  if (
    !exactKeys(params, ["functionId", "functionVersion", "input"]) ||
    typeof functionId !== "string" ||
    !isGovernedFunctionId(functionId, context.moduleID) ||
    typeof version !== "string" ||
    !SEMVER.test(version) ||
    !isPlainObject(input) ||
    Object.keys(input).length > 24 ||
    !Object.keys(input).every(isPropertyName) ||
    !validModuleID(context.moduleID)
  ) {
    return null;
  }
  // Path segments percent-encoded individually (a semver build suffix
  // contains "+"). The mutation id is the host's, per attempt — JS
  // cannot replay or collide one.
  return {
    method: "POST",
    path:
      `/v1/modules/${strictEncode(context.moduleID)}/functions/` +
      `${strictEncode(functionId)}/${strictEncode(version)}/invoke`,
    body: { input, mutationId: (context.newMutationID ?? (() => crypto.randomUUID()))() },
  };
}

/** ProductUIFunctionInvokeContract.outcome: only a completed output
 *  reaches JS. A host dispatch is a failure in v1 — no polling, no
 *  success — and so is any other or missing status, and a completion
 *  carrying no output at all. */
export function functionInvokeOutput(data: unknown): { completed: true; output: unknown } | { completed: false } {
  if (isPlainObject(data) && data["status"] === "completed" && Object.hasOwn(data, "output")) {
    return { completed: true, output: data["output"] };
  }
  return { completed: false };
}

// MARK: - The one validator

/** RNBridgeV1, whole: one action and its params in, the parsed request
 *  or null out. Shape only — grants, quotas, storage caps and the
 *  server's own authority are the session's and the server's jobs. */
export function parseBridgeV1Request(
  action: string,
  params: Record<string, unknown>,
  context: BridgeV1Context,
): BridgeV1Request | null {
  switch (action) {
    case "records.query": {
      const operation = recordsQueryOperation(params, context);
      return operation ? { action, operation } : null;
    }
    case "function.invoke": {
      const operation = functionInvokeOperation(params, context);
      return operation ? { action, operation } : null;
    }
    case "settings.own": {
      const operation = params["operation"];
      if ((operation === "get" || operation === "clear") && exactKeys(params, ["operation"])) {
        return { action, operation };
      }
      if (
        operation === "set" &&
        exactKeys(params, ["operation", "values"]) &&
        isPlainObject(params["values"])
      ) {
        return { action, operation, values: params["values"] };
      }
      return null;
    }
    case "surface.close":
      return exactKeys(params, []) ? { action } : null;
    case "surface.resizeRequest": {
      // A request, not a decision: the placement clamps or refuses it.
      const height = params["height"];
      return exactKeys(params, ["height"]) &&
        typeof height === "number" &&
        Number.isFinite(height) &&
        height >= 80 &&
        height <= 1_200
        ? { action, height }
        : null;
    }
    case "share.host": {
      // The host presents its own sheet with text alone. No URL parameter
      // exists, so a contribution cannot dress a link up as modula's,
      // and the person cancelling the sheet is the consent decision.
      // A lone surrogate refuses too: the sheet takes a USVString, which
      // would silently substitute U+FFFD and present replacement text
      // nobody asked for, exactly as UTF-8 encoding would a search.
      if (!exactKeys(params, ["text"]) || typeof params["text"] !== "string") return null;
      const text = params["text"].trim();
      return [...text].length >= 1 &&
        [...text].length <= 2_000 &&
        !hasLoneSurrogate(text) &&
        !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text)
        ? { action, text }
        : null;
    }
    case "diagnostics.log": {
      // A code, never free text: diagnostics must not become a way to
      // put user data in the shell log.
      const level = params["level"];
      const code = params["code"];
      return exactKeys(params, ["level", "code"]) &&
        (level === "info" || level === "warning" || level === "error") &&
        typeof code === "string" &&
        /^[a-z][a-z0-9_.-]{0,63}$/.test(code)
        ? { action, level, code }
        : null;
    }
    default:
      return null;
  }
}
