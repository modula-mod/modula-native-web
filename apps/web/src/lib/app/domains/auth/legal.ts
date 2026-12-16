// Public legal reading for signed-out people, against the deployed
// Greenfield fd79f336 contract (register-legal-policy-routes.ts):
//   GET /v1/legal/policies        {documents:[{documentId,effectiveVersion,versions}]}
//   GET /v1/legal/policies/:id    detail, plain-text sections
// Both are public and read-only, so no session or token is involved. The
// normalisers are the settings ones (settings-families/families.ts) — one
// reading of the contract, not a second copy. Text is rendered as text by
// the page, never through an HTML sink, and a draft stays a draft:
// effectiveVersion null means nothing is in force, and the labels say so.
import {
  GREENFIELD_API_ORIGIN,
  requestJson,
  type FetchFn,
} from "../../../../../../../packages/api-client/src/client";
import {
  normalizePolicies,
  normalizePolicyText,
  requireShape,
  requireUniquePolicies,
  type PolicyDoc,
  type PolicyText,
} from "../settings-families/families";

export type { PolicyDoc, PolicyText };

/** The honest status line for one document, exactly as the server states it. */
export function policyStatusLabel(doc: PolicyDoc): string {
  if (doc.effectiveVersion) return `In force: version ${doc.effectiveVersion}`;
  return doc.version
    ? `Draft only (${doc.version}) — not yet in effect`
    : "Draft — not yet in effect";
}

/** True only when every listed document has nothing in force. */
export const nothingInForce = (docs: PolicyDoc[]) =>
  docs.length > 0 && docs.every((d) => !d.effectiveVersion);

const platformFetch: FetchFn = (input, init) =>
  fetch(input, init as RequestInit) as unknown as ReturnType<FetchFn>;

export function createLegalApi(fetchFn: FetchFn = platformFetch, origin = GREENFIELD_API_ORIGIN) {
  const base = origin.replace(/\/$/, "");
  const get = (path: string) =>
    requestJson(fetchFn, `${base}${path}`, { headers: { Accept: "application/json" } });
  return {
    policies: async (): Promise<PolicyDoc[]> =>
      requireUniquePolicies(normalizePolicies(await get("/v1/legal/policies"))),
    policyText: async (id: string): Promise<PolicyText> =>
      requireShape(
        normalizePolicyText(await get(`/v1/legal/policies/${encodeURIComponent(id)}`)),
        "that policy",
      ),
  };
}
export const legalApi = createLegalApi();
