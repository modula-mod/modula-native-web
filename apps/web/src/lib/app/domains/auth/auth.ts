// Registration, email verification and password-reset landing, verified
// only against the deployed Greenfield fd79f336 handlers:
//   GET  /v1/meta                         app/register-routes.ts:449
//   POST /v1/accounts/register            app/register-routes.ts:621, accounts/service.ts register()
//   POST /v1/accounts/verify-email        app/register-routes.ts:643 ({challengeId, code})
//   POST /v1/accounts/resend-verification app/register-routes.ts:657, accounts/verification-challenge.ts
//   POST /v1/accounts/reset-password      app/register-routes.ts:683 ({token, newPassword})
//   GET  /v1/accounts/handles/:h/availability app/register-routes.ts:692
// Reset mail link shape: mail/service.ts passwordResetUrl() = /reset-password?t=<token>.
// Verification mail carries a 6-digit code (auth/challenges/service.ts), not a
// usable web token link, so verification is code entry only. No passkey,
// recovery-code sign-in or Apple flow: none is proven for this web domain.
// Nothing here stores a password, code, challenge or token in browser
// storage; the pending challenge lives in module memory for this tab only.
import {
  ApiError,
  GREENFIELD_API_ORIGIN,
  requestJson,
  type FetchFn,
} from "../../../../../../../packages/api-client/src/client";
import { isPlainValidationMessage, looksLikeEmail, OFFLINE_MESSAGE } from "../../../auth-errors";
import { brandCase } from "../../workspace";

export type RegistrationMode = "open" | "invite-only" | "closed";
export interface Challenge { challengeId: string; expiresAt: string; recipient: string; email: string }
export interface Registration { primaryHandle: string; status: string; challenge: Challenge }

const row = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
function required(value: string, what: string): string {
  if (!value) throw new ApiError(0, "REQUEST_FAILED", `modula returned an incomplete ${what}. Try again.`);
  return value;
}

export function parseRegistrationMode(data: unknown): RegistrationMode | null {
  const mode = str(row(row(data).registration).mode);
  return mode === "open" || mode === "invite-only" || mode === "closed" ? mode : null;
}
export function parseRegistration(data: unknown, email: string): Registration {
  const d = row(data), delivery = row(d.verificationDelivery);
  return {
    primaryHandle: required(str(d.primaryHandle), "registration"),
    status: str(d.status),
    challenge: {
      challengeId: required(str(d.verificationChallengeId), "verification challenge"),
      expiresAt: str(d.verificationExpiresAt),
      recipient: str(delivery.recipient),
      email,
    },
  };
}
export function parseResend(data: unknown, email: string): Challenge {
  const d = row(data), delivery = row(d.delivery);
  if (d.resent !== true) throw new ApiError(0, "REQUEST_FAILED", "modula returned an incomplete verification challenge. Try again.");
  return { challengeId: required(str(d.challengeId), "verification challenge"), expiresAt: str(d.expiresAt), recipient: str(delivery.recipient), email };
}
export function parseAvailability(data: unknown): { handle: string; available: boolean; reason: string } {
  const d = row(data);
  return { handle: str(d.handle), available: d.available === true, reason: str(d.reason) };
}

// Same rule as accounts/handle.ts HANDLE (canonical = trim + lowercase).
const HANDLE = /^[a-z0-9](?:[a-z0-9]|[._-](?![._-])){1,28}[a-z0-9]$|^[a-z0-9]{3}$/;
export const canonicalHandle = (v: string) => v.trim().toLowerCase().replace(/^@/, "");
export const validHandle = (v: string) => HANDLE.test(canonicalHandle(v));

export interface RegisterInput {
  email: string; password: string; handle: string; displayName: string;
  inviteCode?: string; acceptedTerms: boolean;
}
/** Client mirror of service.ts checks; the server remains the authority. */
export function validateRegistration(i: RegisterInput, mode: RegistrationMode): string | null {
  if (mode === "closed") return "Registration is closed at the moment.";
  if (!looksLikeEmail(i.email.trim())) return "Enter a valid email address.";
  if (i.displayName.trim().length < 2 || i.displayName.trim().length > 80)
    return "Your name must be between 2 and 80 characters.";
  if (!validHandle(i.handle))
    return "Handles are 3–30 lowercase characters: letters, numbers and single . _ or - separators.";
  if (i.password.length < 10) return "Your password must be at least 10 characters.";
  if (mode === "invite-only" && !(i.inviteCode ?? "").trim()) return "Registration is invite-only at the moment. Enter your invitation code.";
  if (!i.acceptedTerms) return "Please acknowledge the terms and privacy notice to continue.";
  return null;
}
export const validCode = (v: string) => /^\d{6}$/.test(v.trim().replace(/\s+/g, ""));
export const cleanCode = (v: string) => v.trim().replace(/\s+/g, "");

/** mail/service.ts: /reset-password?t=<token>. Nothing else is accepted. */
export function resetTokenFromSearch(search: string): string {
  return new URLSearchParams(search).get("t")?.trim() ?? "";
}

export function authFlowError(error: unknown, flow: "register" | "verify" | "reset" | "load"): string {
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

// Tab-memory only handoff from registration/resend to the verify page.
let pending: Challenge | null = null;
export const rememberChallenge = (c: Challenge) => { pending = c; };
export const pendingChallenge = () => pending;
export const forgetChallenge = () => { pending = null; };

const platformFetch: FetchFn = (input, init) =>
  fetch(input, init as RequestInit) as unknown as ReturnType<FetchFn>;

export function createAuthApi(fetchFn: FetchFn = platformFetch, origin = GREENFIELD_API_ORIGIN) {
  const base = origin.replace(/\/$/, "");
  const get = (path: string) => requestJson(fetchFn, `${base}${path}`, { headers: { Accept: "application/json" } });
  const post = (path: string, body: unknown) => requestJson(fetchFn, `${base}${path}`, {
    method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    async registrationMode(): Promise<RegistrationMode | null> { return parseRegistrationMode(await get("/v1/meta")); },
    async handleAvailability(handle: string) {
      return parseAvailability(await get(`/v1/accounts/handles/${encodeURIComponent(canonicalHandle(handle))}/availability`));
    },
    async register(i: RegisterInput): Promise<Registration> {
      const email = i.email.trim().toLowerCase();
      const body: Record<string, unknown> = {
        email, password: i.password, handle: canonicalHandle(i.handle),
        displayName: i.displayName.trim(), acceptedTerms: i.acceptedTerms === true,
      };
      if ((i.inviteCode ?? "").trim()) body.inviteCode = (i.inviteCode ?? "").trim();
      return parseRegistration(await post("/v1/accounts/register", body), email);
    },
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
