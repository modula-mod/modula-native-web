// The shell-authenticated fetch behind backend.records.*. The bearer token
// and the API origin live only here, in shell code; the iframe names a
// declared collection and values, and bridge.ts builds the fixed path.
// Failures map to stable codes by status alone — backend text, codes and
// URLs never reach contribution JavaScript (Swift HostErrorCode.init).

import { GREENFIELD_API_ORIGIN, type FetchFn } from "../../api-client/src/client";
import { isPlainObject, type HostErrorCode } from "./contract";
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

export interface ShellBackendOptions {
  fetchFn: FetchFn;
  /** Current shell access token, or null when signed out. Asked per
   *  request so a refresh or sign-out is honoured immediately. */
  getAccessToken: () => string | null | Promise<string | null>;
  apiOrigin?: string;
}

export function createShellBackend(options: ShellBackendOptions) {
  const origin = (options.apiOrigin ?? GREENFIELD_API_ORIGIN).replace(/\/$/, "");
  return async (operation: BackendOperation): Promise<unknown> => {
    const token = await options.getAccessToken();
    if (!token) throw new BackendFailure("BACKEND_UNAUTHENTICATED");
    let res: Awaited<ReturnType<FetchFn>>;
    try {
      res = await options.fetchFn(`${origin}${operation.path}`, {
        method: operation.method,
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          ...(operation.body ? { "Content-Type": "application/json" } : {}),
        },
        ...(operation.body ? { body: JSON.stringify(operation.body) } : {}),
      });
    } catch {
      throw new BackendFailure("NETWORK_UNAVAILABLE");
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok || !isPlainObject(body) || body["ok"] !== true) {
      throw new BackendFailure(codeForStatus(res.status));
    }
    return body["data"] ?? null;
  };
}
