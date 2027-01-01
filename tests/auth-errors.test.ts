import test from "node:test";
import assert from "node:assert/strict";
import {
  INVALID_CREDENTIALS_MESSAGE,
  OFFLINE_MESSAGE,
  isPlainValidationMessage,
  isRateLimited,
  looksLikeEmail,
  rateLimitWaitSeconds,
  signInErrorMessage,
  verificationErrorMessage,
} from "../apps/web/src/lib/auth-errors";
import { ApiError } from "../packages/api-client/src/client";

test("looksLikeEmail matches the iOS shape check", () => {
  assert.equal(looksLikeEmail("muse@modula.digital"), true);
  assert.equal(looksLikeEmail("plainaddress"), false);
  assert.equal(looksLikeEmail("a@b"), false);
  assert.equal(looksLikeEmail("a@b.c"), false);
  assert.equal(looksLikeEmail("a b@c.de"), false);
  assert.equal(looksLikeEmail(""), false);
});

test("plain validation messages are short, single-line, brace-free", () => {
  assert.equal(isPlainValidationMessage("Email required"), true);
  assert.equal(isPlainValidationMessage("x"), false);
  assert.equal(isPlainValidationMessage("a".repeat(81)), false);
  assert.equal(isPlainValidationMessage("Bad {json} here"), false);
  assert.equal(isPlainValidationMessage("Two\nlines"), false);
});

test("sign-in errors mirror the iOS copy", () => {
  assert.equal(
    signInErrorMessage(new ApiError(401, "INVALID_CREDENTIALS", "Invalid credentials")),
    INVALID_CREDENTIALS_MESSAGE,
  );
  assert.equal(
    signInErrorMessage(
      new ApiError(403, "EMAIL_VERIFICATION_REQUIRED", "Verify", {
        recipient: "muse@modula.digital",
      }),
      "muse@modula.digital",
    ),
    "Your email isn't verified yet. We sent a fresh code to muse@modula.digital.",
  );
  assert.equal(
    signInErrorMessage(new ApiError(400, "VALIDATION_FAILED", "Email required")),
    "Email required",
  );
  assert.equal(
    signInErrorMessage(new ApiError(400, "VALIDATION_FAILED", "x".repeat(200))),
    "Check the details you entered and try again.",
  );
  assert.equal(
    signInErrorMessage(
      new ApiError(429, "RATE_LIMITED", "Too many attempts", { retryAfterSeconds: 30 }),
    ),
    "Too many attempts. Try again in 30 seconds.",
  );
  assert.equal(
    signInErrorMessage(new ApiError(429, "RATE_LIMITED", "Too many attempts")),
    "Too many codes requested. Try again in about 10 minutes.",
  );
  assert.equal(
    signInErrorMessage(new ApiError(0, "NETWORK_ERROR", "offline")),
    "We couldn't reach modula. Check your connection and try again.",
  );
  assert.equal(
    signInErrorMessage(new Error("fetch failed")),
    "We couldn't reach modula. Check your connection and try again.",
  );
});

test("rate limit waits come from the error, 600s when unnamed", () => {
  assert.equal(
    rateLimitWaitSeconds(new ApiError(429, "RATE_LIMITED", "x", { retryAfterSeconds: 45 })),
    45,
  );
  assert.equal(rateLimitWaitSeconds(new ApiError(429, "RATE_LIMITED", "x")), 600);
  assert.equal(rateLimitWaitSeconds(new ApiError(401, "INVALID_CREDENTIALS", "x")), 0);
  assert.equal(isRateLimited(new ApiError(429, "TOO_MANY_REQUESTS", "x")), true);
  assert.equal(isRateLimited(new ApiError(401, "INVALID_CREDENTIALS", "x")), false);
});

test("raw server messages are brand-normalised before they reach sign-in", () => {
  assert.equal(
    signInErrorMessage(new ApiError(500, "INTERNAL", "Modula is having a moment")),
    "modula is having a moment",
  );
  assert.equal(
    signInErrorMessage(new ApiError(400, "VALIDATION_FAILED", "MODULA needs an email")),
    "modula needs an email",
  );
  assert.equal(
    verificationErrorMessage(new ApiError(500, "INTERNAL", "Modula is having a moment")),
    "modula is having a moment",
  );
});

test("verification errors map every branch to the verify-code copy", () => {
  const didntWork = "That code didn't work. Check the latest email from modula and try again.";
  for (const code of ["CHALLENGE_INVALID", "INVALID_CODE", "VERIFICATION_FAILED", "CHALLENGE_NOT_FOUND"]) {
    assert.equal(verificationErrorMessage(new ApiError(400, code, "nope")), didntWork, code);
  }
  assert.equal(
    verificationErrorMessage(new ApiError(400, "CHALLENGE_EXPIRED", "expired")),
    "That code has expired. Tap Resend code to get a new one.",
  );
  assert.equal(
    verificationErrorMessage(new ApiError(400, "CHALLENGE_REPLAYED", "replayed")),
    "That code was already used. If your email is verified, sign in.",
  );
  assert.equal(
    verificationErrorMessage(new ApiError(429, "RATE_LIMITED", "Too many attempts")),
    "Too many codes requested. Try again in about 10 minutes.",
  );
  assert.equal(
    verificationErrorMessage(new ApiError(429, "SOME_OTHER_CODE", "slow down")),
    "Too many codes requested. Try again in about 10 minutes.",
  );
  assert.equal(verificationErrorMessage(new ApiError(0, "NETWORK_ERROR", "offline")), OFFLINE_MESSAGE);
  assert.equal(
    verificationErrorMessage(new ApiError(500, "INTERNAL", "Modula is having a moment")),
    "modula is having a moment",
  );
  assert.equal(
    verificationErrorMessage(new ApiError(500, "INTERNAL", "")),
    "Something went wrong. Try again.",
  );
  assert.equal(verificationErrorMessage(new Error("boom")), "Something went wrong. Try again.");
  assert.equal(verificationErrorMessage("boom"), "Something went wrong. Try again.");
  assert.equal(verificationErrorMessage(undefined), "Something went wrong. Try again.");
});
