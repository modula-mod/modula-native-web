// Contract-shaped from deployed fd79f336: register-routes.ts (password,
// sessions, TOTP, recovery codes, TOTP step-up), settings-v2 (password
// step-up, exactly {password}), auth/mfa/totp.ts + recovery-codes.ts
// (shapes), auth/step-up/policy.ts (medium vs strong).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  codeLooksComplete, createSecurityApi, normaliseEnrollment, normaliseTotpStatus,
  passwordProblem,
} from "../apps/web/src/lib/app/domains/settings-core/security";
import { deepLinkStep, searchSettings, settingEntries } from "../apps/web/src/lib/app/domains/settings-core/registry";

function fake(answers: Record<string, unknown>) {
  const calls: Array<{ path: string; method?: string; body?: string }> = [];
  const session = {
    async authedJson<T>(path: string): Promise<T> { calls.push({ path }); return answers[path] as T; },
    async authedFetch(path: string, init: { method?: string; body?: string } = {}) {
      calls.push({ path, ...init });
      if (!(path in answers)) throw new Error(`unexpected ${path}`);
      return answers[path];
    },
  };
  return { calls, api: createSecurityApi(session) };
}
const bodies = (calls: Array<{ body?: string }>) => calls.map((c) => (c.body ? JSON.parse(c.body) : null));

test("TOTP status is the deployed shape, and a malformed answer is an error", async () => {
  const { api } = fake({ "/v1/auth/totp/status": {
    enabled: true, confirmedAt: "2026-12-01T10:00:00.000Z", lastUsedAt: null,
    pendingEnrollment: false, pendingEnrollmentExpiresAt: null,
    recoveryCodesRemaining: 8, recoveryCodesGeneratedAt: "2026-12-01T10:00:00.000Z",
  } });
  assert.equal((await api.totpStatus()).recoveryCodesRemaining, 8);
  assert.throws(() => normaliseTotpStatus({ enabled: "yes" }));
  assert.throws(() => normaliseTotpStatus(null));
});

test("enrolment confirms the password first and drops the provisioning URI", async () => {
  const { calls, api } = fake({
    "/v1/auth/step-up/password": { stepUp: true, authenticationStrength: "medium", validForSeconds: 600 },
    "/v1/auth/totp/enroll": {
      totpId: "t", methodId: "m", challengeId: "c1",
      provisioningUri: "otpauth://totp/x?secret=SHOULDNOTSURVIVE",
      qrCodeDataUrl: "data:image/png;base64,AAAA", secretPreview: "ABCD EFGH ... WXYZ",
      expiresAt: "2026-12-15T22:00:00.000Z",
    },
  });
  const out = await api.beginEnrollment("pw");
  assert.deepEqual(calls.map((c) => c.path), ["/v1/auth/step-up/password", "/v1/auth/totp/enroll"]);
  assert.deepEqual(bodies(calls)[0], { password: "pw" }); // unknown fields are rejected server-side
  assert.equal(out.challengeId, "c1");
  assert.ok(!JSON.stringify(out).includes("SHOULDNOTSURVIVE"));
  assert.throws(() => normaliseEnrollment({ challengeId: "c", qrCodeDataUrl: "https://evil.example/x.png" }));
  assert.throws(() => normaliseEnrollment({ qrCodeDataUrl: "data:image/png;base64,AA" }));
});

test("strong actions step up with an authenticator code, never a password", async () => {
  for (const [run, last, answer] of [
    [(a: ReturnType<typeof createSecurityApi>) => a.disableTotp("123 456"), "/v1/auth/totp/disable", { disabled: true }],
    [(a: ReturnType<typeof createSecurityApi>) => a.regenerateRecoveryCodes("123456"), "/v1/auth/recovery-codes/regenerate",
      { setId: "s", codes: ["AAAA-BBBB", "CCCC-DDDD"], remaining: 2, generatedAt: "2026-12-15T22:00:00.000Z" }],
  ] as const) {
    const { calls, api } = fake({
      "/v1/auth/step-up/totp": { stepUp: true, authenticationStrength: "strong" },
      [last]: answer,
    });
    await run(api);
    assert.deepEqual(calls.map((c) => c.path), ["/v1/auth/step-up/totp", last]);
    assert.deepEqual(bodies(calls)[0], { code: "123456" });
  }
});

test("verify returns the recovery codes; revoke is other sessions only", async () => {
  const { calls, api } = fake({
    "/v1/auth/totp/verify": { enabled: true, methodId: "m", recoveryCodes: {
      setId: "s", codes: ["AAAA-BBBB"], remaining: 1, generatedAt: "2026-12-15T22:00:00.000Z" } },
    "/v1/auth/step-up/password": { stepUp: true },
    "/v1/accounts/me/sessions": { revoked: true },
    "/v1/accounts/me/password": { changed: true },
  });
  assert.deepEqual((await api.verifyEnrollment("c1", "123456")).codes, ["AAAA-BBBB"]);
  await api.revokeOtherSessions("pw");
  assert.equal(calls.at(-1)?.method, "DELETE");
  assert.equal(calls.at(-1)?.path, "/v1/accounts/me/sessions"); // no session id: no such route
  await api.changePassword("old-password", "new-password-1");
  assert.deepEqual(bodies(calls).at(-1), { currentPassword: "old-password", newPassword: "new-password-1" });
});

test("a success shape that is not the handler's is refused, not celebrated", async () => {
  const { api } = fake({ "/v1/accounts/me/password": { ok: true } });
  await assert.rejects(() => api.changePassword("a", "b".repeat(12)));
});

test("password and code rules match the deployed ones", () => {
  assert.match(passwordProblem("", "x".repeat(12), "x".repeat(12)), /current/);
  assert.match(passwordProblem("old", "short", "short"), /10/);
  assert.match(passwordProblem("old", "x".repeat(12), "y".repeat(12)), /do not match/);
  assert.equal(passwordProblem("old", "x".repeat(12), "x".repeat(12)), "");
  assert.ok(codeLooksComplete("123 456") && !codeLooksComplete("12345") && !codeLooksComplete("abcdef"));
});

test("search finds individual settings and never a failed source", () => {
  const all = settingEntries({
    appearance: true, feed: true, sessions: true, authenticator: true, recoveryCodes: true,
    switches: [{ key: "mentionEnabled", label: "Mentions", value: true }],
  });
  assert.equal(new Set(all.map((x) => x.id)).size, all.length);
  assert.equal(searchSettings(all, "dark")[0]?.id, "theme");
  assert.equal(searchSettings(all, "mentions")[0]?.id, "notification-mentionEnabled");
  assert.equal(searchSettings(all, "2fa")[0]?.id, "authenticator");
  assert.equal(searchSettings(all, "delete account")[0]?.id, "your-data");
  assert.deepEqual(searchSettings(all, "teleport"), []);
  const broken = settingEntries({ appearance: false, feed: false, sessions: false, authenticator: false, recoveryCodes: false, switches: [] });
  assert.deepEqual(searchSettings(broken, "authenticator"), []);
  assert.deepEqual(searchSettings(broken, "theme"), []);
  assert.ok(all.every((x) => x.persistence && x.section));
});

test("the page promises no export, deletion, passkey or login 2FA", () => {
  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  const security = readFileSync("apps/web/src/lib/app/domains/settings-core/Security.svelte", "utf8");
  const api = readFileSync("apps/web/src/lib/app/domains/settings-core/security.ts", "utf8");
  for (const text of [page, security, api]) {
    assert.ok(!/data-exports|deletion-requests|Idempotency-Key|X-Acting-Actor|localStorage\.setItem\("[^"]*(token|password|code)/.test(text));
    assert.ok(!/\{@html\}|innerHTML/.test(text));
  }
  assert.match(page, /cannot be started from a browser yet/);
  assert.match(security, /Signing in does not ask/);
  assert.ok(!/\/v1\/auth\/passkeys|\/v1\/accounts\/me\/handle/.test(api));
});

test("recovery codes are registered only when their anchor renders", () => {
  const off = settingEntries({ appearance: true, feed: true, sessions: true,
    authenticator: true, recoveryCodes: false, switches: [] });
  assert.ok(off.some((x) => x.id === "authenticator"));
  assert.deepEqual(searchSettings(off, "recovery"), []); // TOTP off: no anchor, no promise
  const on = settingEntries({ appearance: true, feed: true, sessions: true,
    authenticator: true, recoveryCodes: true, switches: [] });
  assert.equal(searchSettings(on, "recovery")[0]?.id, "recovery-codes");
  // Every registered id has an anchor in one of the two components.
  const source = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8")
    + readFileSync("apps/web/src/lib/app/domains/settings-core/Security.svelte", "utf8");
  for (const entry of on)
    assert.ok(source.includes(`id="setting-${entry.id}"`), entry.id);
});

test("a cold deep link waits for async anchors, then falls back honestly", () => {
  assert.equal(deepLinkStep({ hasSetting: true, settingFound: false, sectionFound: true, sourcesSettled: false, sectionPending: false }), "wait");
  assert.equal(deepLinkStep({ hasSetting: true, settingFound: true, sectionFound: true, sourcesSettled: false, sectionPending: false }), "setting");
  assert.equal(deepLinkStep({ hasSetting: true, settingFound: false, sectionFound: true, sourcesSettled: true, sectionPending: false }), "section");
  // A core section is already on the page, so its link is honoured at once —
  // it does not wait for the async sources or the lazy families.
  assert.equal(deepLinkStep({ hasSetting: false, settingFound: false, sectionFound: true, sourcesSettled: false, sectionPending: false }), "section");
  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  // The effect subscribes to every async source (array, not short-circuit &&)
  // and honours a link once, so a later save never steals focus back.
  for (const source of ["appearance", "prefs", "notifications", "sessions", "totp"])
    assert.match(page, new RegExp(`!!${source} \\|\\| !!${source}Error|!!${source} \\|\\| !!`));
  assert.match(page, /deepLinkHandled === key/);
});

test("a cold family section link waits for the lazy component, and import failure falls back", () => {
  // Section-only, families not yet mounted: WAIT, not handled. Returning
  // "section" here was the bug — the frame found no element, marked the
  // link handled, and nothing scrolled when the component arrived.
  assert.equal(deepLinkStep({ hasSetting: false, settingFound: false, sectionFound: false, sourcesSettled: false, sectionPending: true }), "wait");
  // Mounted: the section is on the page and is honoured even while the core
  // reads are still in flight.
  assert.equal(deepLinkStep({ hasSetting: false, settingFound: false, sectionFound: true, sourcesSettled: false, sectionPending: false }), "section");
  // Import failure, section-only: nothing is pending any more, so the link
  // settles at once on the named load error instead of waiting for ever.
  assert.equal(deepLinkStep({ hasSetting: false, settingFound: false, sectionFound: false, sourcesSettled: false, sectionPending: false }), "fallback");
  // Setting-specific family link: waits while the import is pending, and a
  // failed import settles the sources, so it falls back rather than hanging.
  assert.equal(deepLinkStep({ hasSetting: true, settingFound: false, sectionFound: false, sourcesSettled: false, sectionPending: true }), "wait");
  assert.equal(deepLinkStep({ hasSetting: true, settingFound: false, sectionFound: false, sourcesSettled: true, sectionPending: false }), "fallback");
  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  // The wiring those states depend on: only a family section is ever
  // pending, a failed import is recorded and settles the wait, the fallback
  // is a real named element, and a link is marked handled only after the
  // wait is over — so it is honoured exactly once.
  assert.ok(page.includes("const sectionPending = familyTarget && !families && !familiesFailed;"));
  assert.ok(page.includes("!familyTarget || !!families || familiesFailed"));
  assert.match(page, /\.catch\(\(e\) => \{\s*familiesFailed = true;/);
  assert.ok(page.includes('id="settings-families-error"'));
  assert.ok(page.includes('document.getElementById("settings-families-error")'));
  assert.match(page, /if \(step === "wait"\) return;[^\n]*\n\s*deepLinkHandled = key;/);
});

test("the not-yet list follows the integrated head, and secrets clear on failure", () => {
  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  // Registration (#23) and internal In-Mail (#21) are mounted in this head;
  // chats (#30) is excluded after its E2EE race review and stays listed.
  assert.ok(!page.includes("<li>Creating an account</li>"));
  assert.ok(!page.includes("In-Mail and calls"));
  assert.match(page, /<li>Chats and calls<\/li>/);
  const security = readFileSync("apps/web/src/lib/app/domains/settings-core/Security.svelte", "utf8");
  assert.match(security, /current = next = again = confirmPassword = code = "";/);
  for (const m of security.matchAll(/<button[^>]*>Cancel<\/button>/g))
    assert.match(m[0], /disabled=\{busy\}/, m[0]);
  for (const m of security.matchAll(/<button[^>]*onclick=\{\(\) => open\([^>]*>/g))
    assert.match(m[0], /disabled=\{busy\}/, m[0]);
  for (const m of security.matchAll(/<input [^>]*>/g))
    assert.match(m[0], /disabled=\{busy\}/, m[0]);
});

test("family settings are searchable only when their read answered", () => {
  const base = { appearance: true, feed: true, sessions: true, authenticator: true,
    recoveryCodes: true, switches: [] };
  const none = settingEntries(base);
  assert.deepEqual(searchSettings(none, "quiet hours"), []);
  const some = settingEntries({ ...base, families: {
    feedDigests: true, privacy: true, focus: false, delivery: true,
    accessibility: true, dataState: true, help: true,
  } });
  assert.equal(searchSettings(some, "quiet hours")[0]?.id, "delivery");
  assert.equal(searchSettings(some, "read receipts")[0]?.id, "privacy");
  assert.equal(searchSettings(some, "reduce motion")[0]?.id, "accessibility");
  assert.equal(searchSettings(some, "grace period")[0]?.id, "data-state");
  assert.deepEqual(searchSettings(some, "invisible"), []); // focus read failed: no promise
  assert.equal(new Set(some.map((x) => x.id)).size, some.length);
  // Every family entry has its anchor in the families component, and the
  // page really passes search visibility and takes the availability report.
  const families = readFileSync(
    "apps/web/src/lib/app/domains/settings-families/SettingsFamilies.svelte", "utf8");
  for (const id of ["feed-digests", "privacy", "focus", "delivery", "accessibility", "data-state", "help"]) {
    assert.ok(families.includes(`id="setting-${id}"`), id);
    assert.ok(families.includes(`show("${id}")`), id);
  }
  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  assert.match(page, /sections=\{visibleFamilySections\} onAvailability=\{setFamilies\}/);
});
