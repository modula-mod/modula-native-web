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
import {
  deepLinkArrival, deepLinkFrameLive, deepLinkStep, searchSettings, settingEntries,
  type DeepLinkState,
} from "../apps/web/src/lib/app/domains/settings-core/registry";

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
  assert.ok(page.includes("const arrival = deepLinkArrival(deepLink, target, setting, arrivalId);"));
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
  assert.match(page, /if \(step === "wait"\) return;[^\n]*\n\s*deepLink = \{ current: key, arrival: arrivalId, handled: true \};/);
});

test("the same settings link scrolls again after plain settings, never while it stays", () => {
  // Real pure-function behaviour for the arrival state the effect keeps in
  // one mounted Settings instance. Honouring a link is the one step the
  // component does itself (after deepLinkStep stops waiting), so the test
  // marks it exactly as the component does. Limit, named honestly: no
  // browser here, so the scroll itself and Svelte rerunning the effect on a
  // param-only change are code inspection plus the wiring assertions below,
  // not DOM evidence.
  let state: DeepLinkState = { current: "", arrival: 0, handled: false };
  // One arrival id throughout: these are link changes and saves, which is
  // exactly what a hashchange or an async rerun looks like. Explicit
  // same-link navigation, where only the id moves, is the next test.
  const arrive = (target: string | null, setting?: string) => {
    const arrival = deepLinkArrival(state, target, setting, 0);
    state = arrival.state;
    return arrival.key;
  };
  const honour = (key: string | null) => {
    assert.ok(key);
    assert.ok(deepLinkFrameLive(state, key, state.arrival));
    state = { current: key, arrival: state.arrival, handled: true };
  };

  // Cold plain settings: nothing to honour, nothing remembered.
  assert.equal(arrive(null), null);
  assert.deepEqual(state, { current: "", arrival: 0, handled: false });

  // The reviewed sequence: settings/delivery scrolls, the rail door goes to
  // plain settings in the same instance, Notification delivery again.
  honour(arrive("delivery"));
  assert.equal(arrive("delivery"), null); // still in the URL: a save never re-scrolls
  assert.equal(arrive(null), null); // plain settings clears the handled link
  assert.deepEqual(state, { current: "", arrival: 0, handled: false });
  honour(arrive("delivery")); // the same link is a new arrival and scrolls again

  // Section to section, with no plain stop: each different link is offered,
  // including back to the first, and even when the middle link was left
  // before its frame honoured it.
  honour(arrive("privacy"));
  honour(arrive("delivery"));
  assert.equal(arrive("privacy"), "privacy/");
  honour(arrive("delivery"));

  // Setting-specific keys repeat the same way, and a setting link is not
  // the section-only link for the same section.
  honour(arrive("delivery", "delivery"));
  assert.equal(arrive("delivery", "delivery"), null);
  assert.equal(arrive(null), null);
  honour(arrive("delivery", "delivery"));
  honour(arrive("delivery"));

  // An unhandled link staying in the URL is offered again on every async
  // arrival — the cold family wait depends on this — until it is honoured.
  assert.equal(arrive(null), null);
  assert.equal(arrive("delivery"), "delivery/");
  assert.equal(arrive("delivery"), "delivery/");
  honour("delivery/");
  assert.equal(arrive("delivery"), null);

  // A frame queued for a link the person has already left is stale: it may
  // not scroll for a link no longer in the URL, nor mark it handled behind
  // the plain arrival that cleared it.
  assert.equal(arrive(null), null);
  const queued = arrive("delivery");
  assert.equal(arrive(null), null);
  assert.ok(queued && !deepLinkFrameLive(state, queued, 0));
  honour(arrive("delivery"));
  const stale = arrive("privacy");
  honour(arrive("delivery"));
  assert.ok(stale && !deepLinkFrameLive(state, stale, 0));

  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  // The wiring those transitions depend on, source-string checks only: the
  // state is a plain let (recording an arrival cannot rerun the effect into
  // a scroll loop), every effect run goes through the arrival transition
  // before any early return, plain settings returns before the query clear
  // and the frame, and the frame re-checks that its link is still current.
  assert.ok(page.includes('let deepLink: DeepLinkState = { current: "", arrival: 0, handled: false };'));
  assert.ok(!page.includes("deepLinkHandled"));
  assert.match(page, /const arrivalId = navigationArrival;\s*const arrival = deepLinkArrival\(deepLink, target, setting, arrivalId\);\s*deepLink = arrival\.state;\s*if \(!arrival\.key\) return;/);
  assert.ok(page.indexOf("if (!arrival.key) return;") < page.indexOf('query = "";', page.indexOf("if (!arrival.key) return;")));
  assert.match(page, /requestAnimationFrame\(\(\) => \{\s*if \(!deepLinkFrameLive\(deepLink, key, arrivalId\)\) return;/);
});

test("explicitly choosing the settings link already in the URL scrolls again, a save never does", () => {
  // Review 6361796889: the link alone could not tell an explicit navigation
  // from a save, so choosing the honoured link already in the URL scrolled
  // nowhere — and the command and settings-search doors, which go through
  // Shell go, scrolled to the top on the way. Real pure-function behaviour:
  // the shell counter is modelled exactly as Shell keeps it (bumped by an
  // explicit navigation to settings, untouched by a save, an async arrival
  // or a hashchange), and honouring marks the state exactly as the
  // component does. Limit, named honestly: no browser here, so the scroll,
  // the focus, the click interception and Svelte rerunning the effect when
  // only the arrival prop moves are code inspection plus the source-string
  // wiring assertions below, not DOM evidence.
  let state: DeepLinkState = { current: "", arrival: 0, handled: false };
  let counter = 0;
  const arrive = (target: string | null, setting?: string) => {
    const arrival = deepLinkArrival(state, target, setting, counter);
    state = arrival.state;
    return arrival.key;
  };
  // An explicit door: Shell go bumps the counter, then the effect runs.
  const explicit = (target: string | null, setting?: string) => { counter += 1; return arrive(target, setting); };
  const honour = (key: string | null) => {
    assert.ok(key);
    assert.ok(deepLinkFrameLive(state, key, counter));
    state = { current: key, arrival: counter, handled: true };
  };

  // Cold deep link, no explicit navigation yet: honoured once, and a later
  // save or async arrival under the same key and id never re-scrolls.
  honour(arrive("notifications"));
  assert.equal(arrive("notifications"), null);

  // (a) Command door: Notification choices at honoured
  // settings/notifications. Same key, new arrival id: offered again, so the
  // frame scrolls back from the top go left it at. The save after it, same
  // key and id, still never scrolls or steals focus. Appearance and data
  // are the same door and the same transition.
  honour(explicit("notifications"));
  assert.equal(arrive("notifications"), null);
  honour(explicit("appearance"));
  honour(explicit("appearance"));
  honour(explicit("data"));
  honour(explicit("data"));
  assert.equal(arrive("data"), null);

  // (b) Settings search: the same honoured setting-specific link chosen
  // again through openSetting. The setting key, not just its section, is
  // offered again under the new id; the save after it is not.
  honour(explicit("delivery", "delivery"));
  assert.equal(arrive("delivery", "delivery"), null);
  honour(explicit("delivery", "delivery"));
  assert.equal(arrive("delivery", "delivery"), null);

  // (c) In-page nav: the same section anchor at settings/delivery, now
  // routed through explicit navigation instead of a same-hash href no
  // hashchange ever fired for.
  honour(explicit("delivery"));
  honour(explicit("delivery"));
  assert.equal(arrive("delivery"), null);

  // Plain settings and hashchange keep working with no new id: the rail
  // door clears the link, Back to the deep link is a different key under
  // the same counter, and section to section by hash needs no bump either.
  assert.equal(explicit(null), null);
  assert.deepEqual(state, { current: "", arrival: counter, handled: false });
  honour(arrive("delivery")); // Back, hashchange only
  honour(arrive("privacy")); // hashchange to another section
  honour(arrive("delivery")); // and back again
  // A panel closing over the same link (hashchange, same key and id, scroll
  // never moved) must not re-scroll.
  assert.equal(arrive("delivery"), null);

  // The unhandled cold wait survives the id: offered again on every async
  // arrival under the same id, and an explicit re-choice while it is still
  // waiting starts a fresh arrival rather than inheriting the old one.
  assert.equal(explicit(null), null);
  assert.equal(arrive("delivery"), "delivery/");
  assert.equal(arrive("delivery"), "delivery/");
  const waitingId = counter;
  assert.equal(explicit("delivery"), "delivery/");
  // The frame queued for the waiting arrival is stale for the same key
  // under the old id: it may neither scroll with its older settled snapshot
  // nor mark the new arrival handled. Only the new arrival's frame is live,
  // and once it honours the link no frame for either id is.
  assert.ok(!deepLinkFrameLive(state, "delivery/", waitingId));
  assert.ok(deepLinkFrameLive(state, "delivery/", counter));
  honour("delivery/");
  assert.ok(!deepLinkFrameLive(state, "delivery/", waitingId));
  assert.ok(!deepLinkFrameLive(state, "delivery/", counter));
  assert.equal(arrive("delivery"), null);

  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  const shell = readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8");
  const workspace = readFileSync("apps/web/src/lib/app/workspace.ts", "utf8");
  // One counter, in the shell, bumped in go for settings only — so every
  // explicit door gets it and no other go consumer changes behaviour — and
  // passed as a prop, never through params or the hash.
  assert.ok(shell.includes("let settingsArrival = $state(0);"));
  assert.equal(shell.match(/settingsArrival \+= 1/g)?.length, 1);
  assert.match(shell, /const hash = hashFor\(next, nextParams\);[\s\S]*?if \(next === "modules"\) return[^\n]*\n\s*panel = null;\n\s*if \(next === "settings"\) settingsArrival \+= 1;/);
  assert.ok(shell.includes("navigationArrival={settingsArrival}"));
  assert.ok(!/params[^\n]*settingsArrival|settingsArrival[^\n]*hashFor|hashFor[^\n]*settingsArrival/.test(shell));
  // fromHash never bumps it: cold load and hashchange keep the clean link
  // and the transitions above.
  const fromHash = shell.slice(shell.indexOf("function fromHash()"), shell.indexOf("onMount(() => {", shell.indexOf("function fromHash()")));
  assert.ok(fromHash.length > 0 && !fromHash.includes("settingsArrival"));
  // Door (a): all three settings commands exist and reach go through
  // goSettings, so the one bump in go covers them.
  for (const id of ["settings-appearance", "settings-notifications", "settings-data"])
    assert.ok(workspace.includes(`id: "${id}"`), id);
  assert.match(shell, /if \(id\.startsWith\("settings-"\)\) return goSettings\(id\.slice\(9\) as SettingsSectionId\);/);
  assert.match(shell, /const goSettings = \(section: SettingsSectionId \| null = null\) =>\s*go\("settings", section \? \{ section \} : \{\}\);/);
  // Door (b): settings search clears the query and goes through surface.go,
  // which is Shell go itself.
  assert.match(page, /function openSetting\(entry: SettingEntry\) \{\s*query = "";\s*surface\.go\("settings", \{ section: entry\.section, setting: entry\.id \}\);/);
  assert.match(shell, /const surface = \(\): SurfaceProps => \(\{[^}]*params, go,/);
  // Door (c): the section nav keeps its clean shareable href but a primary
  // unmodified click is explicit navigation; a modified or non-primary
  // click keeps the browser's own behaviour.
  assert.ok(page.includes('<a href="#settings/{section.id}" onclick={(event) => openSection(event, section.id)}>'));
  assert.match(page, /function openSection\(event: MouseEvent, id: SettingsSectionId\) \{[\s\S]*?event\.button !== 0[\s\S]*?event\.metaKey \|\| event\.ctrlKey \|\| event\.shiftKey \|\| event\.altKey\) return;\s*event\.preventDefault\(\);\s*surface\.go\("settings", \{ section: id \}\);/);
  // The effect reads the arrival prop before its early return — an explicit
  // same-link navigation changes nothing else, so that subscription is what
  // reruns it — and the id never enters the URL the page writes.
  assert.ok(page.indexOf("const arrivalId = navigationArrival;") < page.indexOf("if (!arrival.key) return;"));
  assert.ok(!page.includes("location.hash") && !page.includes("pushState"));
});

test("the not-yet list follows the integrated head, and secrets clear on failure", () => {
  const page = readFileSync("apps/web/src/lib/app/Settings.svelte", "utf8");
  // Registration (#23), internal In-Mail (#21) and Standard chats (#30)
  // are mounted in this head; only encrypted chats and calls stay listed.
  assert.ok(!page.includes("<li>Creating an account</li>"));
  assert.ok(!page.includes("In-Mail and calls"));
  assert.ok(!page.includes("<li>Chats and calls</li>"));
  assert.match(page, /<li>Encrypted chats and calls<\/li>/);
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
