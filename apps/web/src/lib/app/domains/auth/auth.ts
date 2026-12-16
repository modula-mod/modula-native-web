// Email verification for already-pending accounts and the password-reset
// landing, verified only against the deployed Greenfield fd79f336 handlers:
//   POST /v1/accounts/verify-email        app/register-routes.ts:643 ({challengeId, code})
//   POST /v1/accounts/resend-verification app/register-routes.ts:657, accounts/verification-challenge.ts
//   POST /v1/accounts/reset-password      app/register-routes.ts:683 ({token, newPassword})
// Reset mail link shape: mail/service.ts passwordResetUrl() = /reset-password?t=<token>.
// Verification mail carries a 6-digit code (auth/challenges/service.ts), not a
// usable web token link, so verification is code entry only. No passkey,
// recovery-code sign-in or Apple flow: none is proven for this web domain.
// Nothing here stores a password, code, challenge or token in browser
// storage; the pending challenge lives in module memory for this tab only.
//
// Registration is deliberately absent (2026-12-16 safety cut): modula on
// the web is for accounts that already exist. The deployed server accepts
// registration with no date of birth and treats unknown age as
// adult-equivalent, and no terms or privacy version is in effect, so a web
// registration form cannot be made safe from the client. The route, its
// doors and this file's registration surface are cut, and
// scripts/assert-app-build.mjs forbids them in the app artifact, until the
// server age gate and effective legal texts land and are reviewed.
import {
  ApiError,
  GREENFIELD_API_ORIGIN,
  requestJson,
  type FetchFn,
} from "../../../../../../../packages/api-client/src/client";
import { isPlainValidationMessage, OFFLINE_MESSAGE } from "../../../auth-errors";
import { brandCase } from "../../workspace";

export interface Challenge { challengeId: string; expiresAt: string; recipient: string; email: string }

const row = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
function required(value: string, what: string): string {
  if (!value) throw new ApiError(0, "REQUEST_FAILED", `modula returned an incomplete ${what}. Try again.`);
  return value;
}

export function parseResend(data: unknown, email: string): Challenge {
  const d = row(data), delivery = row(d.delivery);
  if (d.resent !== true) throw new ApiError(0, "REQUEST_FAILED", "modula returned an incomplete verification challenge. Try again.");
  return { challengeId: required(str(d.challengeId), "verification challenge"), expiresAt: str(d.expiresAt), recipient: str(delivery.recipient), email };
}

export const validCode = (v: string) => /^\d{6}$/.test(v.trim().replace(/\s+/g, ""));
export const cleanCode = (v: string) => v.trim().replace(/\s+/g, "");

/** mail/service.ts: /reset-password?t=<token>. Nothing else is accepted. */
export function resetTokenFromSearch(search: string): string {
  return new URLSearchParams(search).get("t")?.trim() ?? "";
}

export function authFlowError(error: unknown, flow: "verify" | "reset" | "load"): string {
  if (!(error instanceof ApiError)) return "Something went wrong. Try again.";
  if (error.code === "NETWORK_ERROR") return OFFLINE_MESSAGE;
  if (error.isRateLimited) return error.retryAfterSeconds
    ? `Too many attempts. Try again in ${Math.max(1, error.retryAfterSeconds)} seconds.`
    : "Too many attempts. Try again in a few minutes.";
  if (flow === "verify" && /CHALLENGE|INVALID_CODE|VERIFICATION|UNAUTHENTICATED/.test(error.code))
    return error.code === "CHALLENGE_EXPIRED"
      ? "That code has expired. Ask for a new one below."
      : "That code did not work. Check the latest email from modula, or ask for a new code.";
  if (flow === "reset" && (error.code === "NOT_FOUND" || error.code === "UNAUTHENTICATED"))
    return "That reset link is invalid, expired or already used. Ask for a new one.";
  if ((error.code === "VALIDATION_FAILED" || error.code === "CONFLICT" || error.code === "FORBIDDEN")
      && isPlainValidationMessage(error.message.trim()))
    return brandCase(error.message.trim());
  return flow === "load" ? "modula could not be reached just now. Try again shortly." : "That did not go through. Try again shortly.";
}

// Tab-memory only handoff from a resend to the verify page.
let pending: Challenge | null = null;
export const rememberChallenge = (c: Challenge) => { pending = c; };
export const pendingChallenge = () => pending;
export const forgetChallenge = () => { pending = null; };

const platformFetch: FetchFn = (input, init) =>
  fetch(input, init as RequestInit) as unknown as ReturnType<FetchFn>;

export function createAuthApi(fetchFn: FetchFn = platformFetch, origin = GREENFIELD_API_ORIGIN) {
  const base = origin.replace(/\/$/, "");
  const post = (path: string, body: unknown) => requestJson(fetchFn, `${base}${path}`, {
    method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    async verify(challengeId: string, code: string): Promise<{ verified: boolean; primaryHandle: string }> {
      const d = row(await post("/v1/accounts/verify-email", { challengeId, code: cleanCode(code) }));
      return { verified: d.verified === true, primaryHandle: str(row(d.account).primaryHandle) };
    },
    async resend(email: string): Promise<Challenge> {
      const clean = email.trim().toLowerCase();
      return parseResend(await post("/v1/accounts/resend-verification", { email: clean }), clean);
    },
    async resetPassword(token: string, newPassword: string): Promise<boolean> {
      return row(await post("/v1/accounts/reset-password", { token, newPassword })).reset === true;
    },
  };
}
export const authApi = createAuthApi();
