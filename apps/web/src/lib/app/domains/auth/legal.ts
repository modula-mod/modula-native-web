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

/**
 * One row per document, or an honest unreadable list. The server builds
 * this list from a Set of documentIds and the detail route is addressed
 * by documentId alone (register-legal-policy-routes.ts), so two rows with
 * the same id can never be two distinct documents a person could open
 * separately -- the response is malformed. Refuse the whole list rather
 * than pick a row to keep: the duplicates could disagree on title or on
 * what is in force, and silently dropping one could hide that, while
 * rendering both would collide on the keyed list and the title record.
 * Exact ids only: the normaliser does not trim or fold ids, so ids that
 * differ at all are different keys and different detail addresses.
 */
export function requireUniquePolicies(docs: PolicyDoc[]): PolicyDoc[] {
  const unique = new Set(docs.map((d) => d.documentId)).size === docs.length;
  return requireShape(unique ? docs : null, "the policy texts");
}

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
