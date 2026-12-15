// User-facing auth copy for the web shell.
// Mirrors the iOS AuthenticationStore messages (ios/Modula/Core/Authentication)
// so the web sign-in says the same thing as the native one. Plain TS, no
// Svelte dependency, so node:test covers it.

import { ApiError } from "../../../../packages/api-client/src/client";
import { brandCase } from "./app/workspace";

export const OFFLINE_MESSAGE = "We couldn't reach modula. Check your connection and try again.";

/** Same email shape check as the iOS SignInView. */
export function looksLikeEmail(value: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(value);
}

/** Greenfield gives an unverified account the same answer as a wrong password. */
export const INVALID_CREDENTIALS_MESSAGE =
  "Email or password is incorrect. If you just created this account, verify your email first.";

/** A short server message is safe to show (2–80 chars, no braces, one line). */
export function isPlainValidationMessage(text: string): boolean {
  return text.length >= 2 && text.length <= 80 && !text.includes("{") && !text.includes("\n");
}

/** Seconds until sign-in may be tried again (0 when it may). */
export function rateLimitWaitSeconds(error: unknown): number {
  if (error instanceof ApiError && error.isRateLimited) {
    return error.retryAfterSeconds ?? 600;
  }
  return 0;
}

export function isRateLimited(error: unknown): boolean {
  return error instanceof ApiError && error.isRateLimited;
}

/** Sign-in failure → what the screen shows. Mirrors AuthenticationStore.signIn. */
export function signInErrorMessage(error: unknown, email?: string): string {
  if (error instanceof ApiError) {
    if (error.code === "EMAIL_VERIFICATION_REQUIRED") {
      const target = error.recipient ?? email ?? "your email";
      return `Your email isn't verified yet. We sent a fresh code to ${target}.`;
    }
    if (error.isRateLimited) {
      const seconds = error.retryAfterSeconds;
      return seconds !== undefined
        ? `Too many attempts. Try again in ${Math.max(1, seconds)} seconds.`
        : "Too many codes requested. Try again in about 10 minutes.";
    }
    if (error.code === "VALIDATION_FAILED") {
      const text = error.message.trim();
      return isPlainValidationMessage(text) ? brandCase(text) : "Check the details you entered and try again.";
    }
    if (error.code === "INVALID_CREDENTIALS") {
      return INVALID_CREDENTIALS_MESSAGE;
    }
    if (error.code === "NETWORK_ERROR") {
      return OFFLINE_MESSAGE;
    }
    return brandCase(error.message) || "Unable to sign in. Check your connection and try again.";
  }
  if (error instanceof Error && /fetch|network|Failed to fetch/i.test(error.message)) {
    return OFFLINE_MESSAGE;
  }
  return "Unable to sign in. Check your connection and try again.";
}

/** Verification-code failure → what the screen shows. */
export function verificationErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "CHALLENGE_INVALID":
      case "INVALID_CODE":
      case "VERIFICATION_FAILED":
      case "CHALLENGE_NOT_FOUND":
        return "That code didn't work. Check the latest email from modula and try again.";
      case "CHALLENGE_EXPIRED":
        return "That code has expired. Tap Resend code to get a new one.";
      case "CHALLENGE_REPLAYED":
        return "That code was already used. If your email is verified, sign in.";
      default:
        break;
    }
    if (error.isRateLimited) return "Too many codes requested. Try again in about 10 minutes.";
    if (error.code === "NETWORK_ERROR") return OFFLINE_MESSAGE;
    return brandCase(error.message) || "Something went wrong. Try again.";
  }
  return "Something went wrong. Try again.";
}
