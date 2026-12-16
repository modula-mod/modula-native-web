// Contract shapes copied from deployed Greenfield fd79f336:
// register-routes.ts (/v1/meta, register, verify-email, resend, reset,
// availability), accounts/service.ts, accounts/verification-challenge.ts,
// accounts/recovery.ts, accounts/handle.ts, mail/service.ts passwordResetUrl.
import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, type FetchFn } from "../packages/api-client/src/client";
import {
  authFlowError, createAuthApi, forgetChallenge, parseRegistrationMode,
  pendingChallenge, rememberChallenge, resetTokenFromSearch, validCode,
  validHandle, validateRegistration,
} from "../apps/web/src/lib/app/domains/auth/auth";

function stub(data: unknown, calls: { url: string; body?: string }[] = []): FetchFn {
  return async (url, init) => {
    calls.push({ url, body: init?.body });
    return { ok: true, status: 200, json: async () => ({ ok: true, data, meta: { requestId: "r" } }) };
  };
}
const input = { email: " A@Example.com ", password: "long-enough-1", handle: "@Ana.M", displayName: " Ana ", acceptedTerms: true };

test("meta mode is read exactly, unknown fails closed", () => {
  assert.equal(parseRegistrationMode({ registration: { mode: "invite-only", emailVerificationRequired: true } }), "invite-only");
  assert.equal(parseRegistrationMode({ registration: { mode: "open" } }), "open");
  assert.equal(parseRegistrationMode({ registration: { mode: "beta" } }), null);
  assert.equal(parseRegistrationMode(null), null);
});

test("register posts the deployed body and keeps only the challenge", async () => {
  const calls: { url: string; body?: string }[] = [];
  const api = createAuthApi(stub({
    accountId: "id", primaryHandle: "ana.m", status: "pendingVerification",
    verificationChallengeId: "ch1", verificationExpiresAt: "2026-12-16T00:00:00.000Z",
    verificationDelivery: { channel: "email", recipient: "a@example.com" },
  }, calls), "https://api.example");
  const r = await api.register(input);
  assert.equal(calls[0].url, "https://api.example/v1/accounts/register");
  assert.deepEqual(JSON.parse(calls[0].body!), {
    email: "a@example.com", password: "long-enough-1", handle: "ana.m", displayName: "Ana", acceptedTerms: true,
  });
  assert.equal(r.challenge.challengeId, "ch1");
  assert.equal("password" in r.challenge, false);
});

test("invite code is sent only when given; malformed success throws", async () => {
  const calls: { url: string; body?: string }[] = [];
  await createAuthApi(stub({ primaryHandle: "ana.m", verificationChallengeId: "c" }, calls))
    .register({ ...input, inviteCode: " inv " });
  assert.equal(JSON.parse(calls[0].body!).inviteCode, "inv");
  await assert.rejects(() => createAuthApi(stub({ primaryHandle: "ana.m" })).register(input));
});

test("verify and resend use challenge shapes, resend decoy included", async () => {
  const calls: { url: string; body?: string }[] = [];
  const v = await createAuthApi(stub({ verified: true, account: { accountId: "i", primaryHandle: "ana.m", status: "active" } }, calls))
    .verify("ch1", " 123 456 ");
  assert.deepEqual(JSON.parse(calls[0].body!), { challengeId: "ch1", code: "123456" });
  assert.equal(v.verified, true);
  const c = await createAuthApi(stub({ resent: true, challengeId: "ch2", expiresAt: "x", delivery: { channel: "email", recipient: "a@example.com" } }))
    .resend("A@Example.com");
  assert.equal(c.challengeId, "ch2");
});

test("reset posts token+newPassword; link shape is ?t= only", async () => {
  const calls: { url: string; body?: string }[] = [];
  assert.equal(await createAuthApi(stub({ reset: true }, calls)).resetPassword("tok", "new-password-1"), true);
  assert.ok(calls[0].url.endsWith("/v1/accounts/reset-password"));
  assert.deepEqual(JSON.parse(calls[0].body!), { token: "tok", newPassword: "new-password-1" });
  assert.equal(resetTokenFromSearch("?t=abc"), "abc");
  assert.equal(resetTokenFromSearch("?token=abc"), "");
});

test("availability and handle/code rules mirror the server", async () => {
  assert.deepEqual(await createAuthApi(stub({ handle: "ana.m", available: false, reason: "unavailable" })).handleAvailability("@Ana.M"),
    { handle: "ana.m", available: false, reason: "unavailable" });
  assert.equal(validHandle("ana.m"), true);
  assert.equal(validHandle("a..b"), false);
  assert.equal(validHandle("-ana"), false);
  assert.equal(validHandle("ab"), false);
  assert.equal(validCode("123456"), true);
  assert.equal(validCode("12345"), false);
});

test("validation mirrors service.ts and mode gates", () => {
  assert.equal(validateRegistration(input, "open"), null);
  assert.match(validateRegistration(input, "closed")!, /closed/);
  assert.match(validateRegistration(input, "invite-only")!, /invite-only/);
  assert.match(validateRegistration({ ...input, password: "short" }, "open")!, /10/);
  assert.match(validateRegistration({ ...input, acceptedTerms: false }, "open")!, /terms/);
  assert.match(validateRegistration({ ...input, displayName: "A" }, "open")!, /2 and 80/);
});

test("errors are honest and never echo secrets; challenge is memory only", () => {
  assert.match(authFlowError(new ApiError(404, "NOT_FOUND", "Invalid or expired recovery token"), "reset"), /invalid, expired/);
  assert.match(authFlowError(new ApiError(400, "CHALLENGE_EXPIRED", "x"), "verify"), /expired/);
  assert.equal(authFlowError(new ApiError(409, "CONFLICT", "Email is already registered"), "register"), "Email is already registered");
  assert.doesNotMatch(authFlowError(new ApiError(500, "SERVER_ERROR", "boom {token}"), "reset"), /token/);
  rememberChallenge({ challengeId: "c", expiresAt: "", recipient: "", email: "a@example.com" });
  assert.equal(pendingChallenge()?.challengeId, "c");
  forgetChallenge();
  assert.equal(pendingChallenge(), null);
});
