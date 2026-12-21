// Account security against the deployed fd79f336 handlers only.
//
// Routes (services/greenfield-api/src/app/register-routes.ts unless noted):
//   POST   /v1/accounts/me/password          {currentPassword,newPassword}
//          -> {changed:true}; the handler then revokes every OTHER session.
//   DELETE /v1/accounts/me/sessions          -> {revoked:true}
//          Revokes other sessions only. There is no per-session revoke
//          route at fd79f336, so the UI must never offer one.
//   GET    /v1/auth/totp/status              TotpStatus (auth/mfa/totp.ts)
//   POST   /v1/auth/totp/enroll              TotpEnrollment
//   POST   /v1/auth/totp/verify              {challengeId,code}
//          -> {enabled:true,methodId,recoveryCodes:GeneratedRecoveryCodes}
//   POST   /v1/auth/totp/disable             -> {disabled:true}
//   GET    /v1/auth/recovery-codes           {remaining,setId,generatedAt}
//   POST   /v1/auth/recovery-codes/regenerate GeneratedRecoveryCodes
//   POST   /v1/auth/step-up/password         {password} (settings-v2/routes.ts)
//   POST   /v1/auth/step-up/totp             {code} -> strong
//
// Step-up policy (auth/step-up/policy.ts, 15-minute window): enabling TOTP
// and revoking other sessions need recent MEDIUM authentication (a password
// confirmation does it); disabling TOTP and regenerating recovery codes
// need STRONG, which on the web means an authenticator code — a password
// alone can never satisfy them, so those flows ask for the code up front
// instead of walking the person into a STEP_UP_REQUIRED wall.
//
// Sign-in at fd79f336 has no TOTP challenge: an authenticator protects
// sensitive changes, not the sign-in itself, and the copy says so.
//
// Secrets live in component memory for the length of one flow: never
// stored, never logged, never put in a URL. The provisioning URI (which
// carries the TOTP secret) is dropped by the normaliser — the server's QR
// image is the only enrolment artefact the UI holds.
import type { SessionLike } from "../../api";
import { bool, num, row, str, strings } from "../contract";

export interface TotpStatus {
  enabled: boolean;
  confirmedAt: string | null;
  lastUsedAt: string | null;
  pendingEnrollment: boolean;
  pendingEnrollmentExpiresAt: string | null;
  recoveryCodesRemaining: number;
  recoveryCodesGeneratedAt: string | null;
}

export interface TotpEnrollment {
  challengeId: string;
  qrCodeDataUrl: string;
  secretPreview: string;
  expiresAt: string;
}

export interface RecoveryCodes {
  codes: string[];
  remaining: number;
  generatedAt: string;
}

const malformed = () => new Error("modula answered in a shape this page does not recognise. Nothing was changed here; try again.");

export function normaliseTotpStatus(value: unknown): TotpStatus {
  const r = row(value);
  if (typeof r.enabled !== "boolean") throw malformed();
  return {
    enabled: r.enabled,
    confirmedAt: str(r.confirmedAt) ?? null,
    lastUsedAt: str(r.lastUsedAt) ?? null,
    pendingEnrollment: bool(r.pendingEnrollment),
    pendingEnrollmentExpiresAt: str(r.pendingEnrollmentExpiresAt) ?? null,
    recoveryCodesRemaining: num(r.recoveryCodesRemaining),
    recoveryCodesGeneratedAt: str(r.recoveryCodesGeneratedAt) ?? null,
  };
}

export function normaliseEnrollment(value: unknown): TotpEnrollment {
  const r = row(value);
  const challengeId = str(r.challengeId);
  const qr = str(r.qrCodeDataUrl);
  // Only a server-rendered image data URL is ever handed to an <img>.
  if (!challengeId || !qr || !/^data:image\/(png|svg\+xml|jpeg);/.test(qr)) throw malformed();
  return {
    challengeId,
    qrCodeDataUrl: qr,
    secretPreview: str(r.secretPreview) ?? "",
    expiresAt: str(r.expiresAt) ?? "",
  };
}

export function normaliseRecoveryCodes(value: unknown): RecoveryCodes {
  const r = row(value);
  const codes = strings(r.codes);
  if (!codes.length) throw malformed();
  return { codes, remaining: num(r.remaining) || codes.length, generatedAt: str(r.generatedAt) ?? "" };
}

/** The deployed minimum (accounts/service.ts changePassword). */
export const PASSWORD_MINIMUM = 10;

export function passwordProblem(current: string, next: string, again: string): string {
  if (!current) return "Enter your current password.";
  if (next.length < PASSWORD_MINIMUM) return `Your new password needs at least ${PASSWORD_MINIMUM} characters.`;
  if (next === current) return "Your new password is the same as your current one.";
  if (next !== again) return "The two copies of your new password do not match.";
  return "";
}

/** Authenticator codes are digits; spaces people paste in are forgiven. */
export const cleanCode = (value: string): string => value.replace(/[\s-]/g, "");
export const codeLooksComplete = (value: string): boolean => /^\d{6,8}$/.test(cleanCode(value));

export function createSecurityApi(session: SessionLike) {
  const send = (path: string, method: string, body?: unknown) =>
    session.authedFetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  // Exactly {password}: settings-v2 rejects any unknown field.
  const passwordStepUp = (password: string) => send("/v1/auth/step-up/password", "POST", { password });
  const totpStepUp = (code: string) => send("/v1/auth/step-up/totp", "POST", { code: cleanCode(code) });

  return {
    async totpStatus(): Promise<TotpStatus> {
      return normaliseTotpStatus(await session.authedJson("/v1/auth/totp/status"));
    },
    /** Revokes every other session server-side; this one stays signed in. */
    async changePassword(currentPassword: string, newPassword: string): Promise<void> {
      const r = row(await send("/v1/accounts/me/password", "POST", { currentPassword, newPassword }));
      if (r.changed !== true) throw malformed();
    },
    async revokeOtherSessions(password: string): Promise<void> {
      await passwordStepUp(password);
      const r = row(await send("/v1/accounts/me/sessions", "DELETE"));
      if (r.revoked !== true) throw malformed();
    },
    async beginEnrollment(password: string): Promise<TotpEnrollment> {
      await passwordStepUp(password);
      return normaliseEnrollment(await send("/v1/auth/totp/enroll", "POST", {}));
    },
    async verifyEnrollment(challengeId: string, code: string): Promise<RecoveryCodes> {
      const r = row(await send("/v1/auth/totp/verify", "POST", { challengeId, code: cleanCode(code) }));
      if (r.enabled !== true) throw malformed();
      return normaliseRecoveryCodes(r.recoveryCodes);
    },
    async disableTotp(code: string): Promise<void> {
      await totpStepUp(code);
      const r = row(await send("/v1/auth/totp/disable", "POST", {}));
      if (r.disabled !== true) throw malformed();
    },
    async regenerateRecoveryCodes(code: string): Promise<RecoveryCodes> {
      await totpStepUp(code);
      return normaliseRecoveryCodes(await send("/v1/auth/recovery-codes/regenerate", "POST", {}));
    },
  };
}

export type SecurityApi = ReturnType<typeof createSecurityApi>;
