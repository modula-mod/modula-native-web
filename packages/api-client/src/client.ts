// Minimal typed seam for the Greenfield API.
// The web client talks to the same backend as the native app:
// https://api.modula.digital (production, verified live 2026-12-04).
// No network happens here by default: fetchJson takes the fetch
// implementation so tests can inject a stub and the real client
// can pass the platform fetch. The full client (auth, modules,
// feeds, Gubic) grows here in M1; see PLAN.md.

export const GREENFIELD_API_ORIGIN = "https://api.modula.digital";

export type ApiPath = "/v1/status" | "/v1/version";

export function buildApiUrl(origin: string, path: ApiPath): string {
  return `${origin.replace(/\/$/, "")}${path}`;
}

export type FetchFn = (input: string) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export async function fetchJson<T>(fetchFn: FetchFn, url: string): Promise<T> {
  const res = await fetchFn(url);
  if (!res.ok) {
    throw new Error(`Greenfield API request failed: ${res.status} ${url}`);
  }
  return (await res.json()) as T;
}

export function createApiClient(origin: string = GREENFIELD_API_ORIGIN) {
  return {
    origin,
    statusUrl: buildApiUrl(origin, "/v1/status"),
    versionUrl: buildApiUrl(origin, "/v1/version"),
  };
}
