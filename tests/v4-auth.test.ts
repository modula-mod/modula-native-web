// Contract shapes copied from deployed Greenfield fd79f336:
// register-routes.ts (verify-email, resend, reset), accounts/recovery.ts,
// accounts/verification-challenge.ts, mail/service.ts passwordResetUrl, and
// register-legal-policy-routes.ts for the public draft reading. Every wire
// shape below is a fixture written from that contract, never a production
// response.
//
// 2026-12-16 safety cut: web registration is absent, not hidden. The
// deployed server accepts registration with no date of birth and treats
// unknown age as adult-equivalent, and no legal version is in effect, so
// these tests pin the cut in source as well as in the build assertion.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { ApiError, type FetchFn } from "../packages/api-client/src/client";
import {
  authFlowError, createAuthApi, forgetChallenge,
  pendingChallenge, rememberChallenge, resetTokenFromSearch, validCode,
} from "../apps/web/src/lib/app/domains/auth/auth";
import {
  createLegalApi, nothingInForce, policyStatusLabel,
} from "../apps/web/src/lib/app/domains/auth/legal";
import { requireUniquePolicies }
  from "../apps/web/src/lib/app/domains/settings-families/families";

function stub(data: unknown, calls: { url: string; body?: string }[] = []): FetchFn {
  return async (url, init) => {
    calls.push({ url, body: init?.body });
    return { ok: true, status: 200, json: async () => ({ ok: true, data, meta: { requestId: "r" } }) };
  };
}
const src = (name: string) => readFileSync(`apps/web/src/${name}`, "utf8");

test("registration is cut from the shipped app, not merely unlinked", () => {
  assert.equal(existsSync("apps/web/src/routes-app/register"), false);
  const shipped = [
    "lib/app/domains/auth/auth.ts", "lib/app/domains/auth/legal.ts",
    "lib/app/Entry.svelte", "lib/app/SignIn.svelte",
    "routes-app/sign-in/+page.svelte", "routes-app/verify/+page.svelte",
    "routes-app/legal/+page.svelte",
  ].map(src).join("\n");
  assert.doesNotMatch(shipped, /\/v1\/accounts\/register/);
  assert.doesNotMatch(shipped, /["']\/register["'/]/);
  assert.doesNotMatch(shipped, /Create account|acceptedTerms|inviteCode|you agree/i);
  const api = createAuthApi(stub({})) as Record<string, unknown>;
  assert.deepEqual(Object.keys(api).sort(), ["resend", "resetPassword", "verify"]);
  // The artifact gate says the same thing, plus the verify-console exclusion.
  const assertion = readFileSync("scripts/assert-app-build.mjs", "utf8");
  for (const marker of ['"register.html"', '"register"', '"/v1/accounts/register"',
    '"verification:review"', '"apps/verify"', '"verify.modula.digital"', '"legal.html"',
    '"Create account"', '"acceptedTerms"', '"inviteCode"'])
    assert.ok(assertion.includes(marker), `assertion is missing ${marker}`);
});

test("signed-out copy is sign-in-only and honest about the session", () => {
  const entry = src("lib/app/Entry.svelte"), signInPage = src("routes-app/sign-in/+page.svelte");
  for (const page of [entry, signInPage]) {
    assert.match(page, /accounts that already exist/);
    assert.match(page, /Registration isn't open here yet/);
    assert.match(page, /Draft terms and privacy — not yet in effect/);
    assert.match(page, /goto\("\/legal"\)/);
  }
  const signIn = src("lib/app/SignIn.svelte");
  assert.match(signIn, /reloading signs you out/);
  assert.match(signIn, /layout preferences may be/);
  assert.doesNotMatch(signIn, /nothing is stored/i);
  // Verify survives only as the already-pending door, labelled as such.
  const verify = src("routes-app/verify/+page.svelte");
  assert.match(verify, /already waiting to be verified/);
  assert.match(verify, /Registration isn't open here/);
});

test("legal drafts read publicly and stay drafts (fixtures, not production)", async () => {
  const calls: { url: string; body?: string }[] = [];
  const fixture = { documents: [
    { documentId: "terms", effectiveVersion: null,
      versions: [{ documentId: "terms", version: "draft-2026-10-03", status: "draft", title: "Terms" }] },
    { documentId: "privacy", effectiveVersion: null,
      versions: [{ documentId: "privacy", version: "draft-2026-10-03", status: "draft", title: "Privacy" }] },
  ] };
  const docs = await createLegalApi(stub(fixture, calls), "https://api.example").policies();
  assert.equal(calls[0].url, "https://api.example/v1/legal/policies");
  assert.equal(calls[0].body, undefined);
  assert.equal(nothingInForce(docs), true);
  assert.equal(policyStatusLabel(docs[0]), "Draft only (draft-2026-10-03) — not yet in effect");
  assert.equal(policyStatusLabel({ ...docs[0], effectiveVersion: "1.0" }), "In force: version 1.0");
  assert.equal(nothingInForce([]), false);

  const detail: { url: string; body?: string }[] = [];
  const text = await createLegalApi(stub({ versions: [
    { version: "draft-2026-10-03", status: "draft", summary: "Fixture summary.",
      sections: [{ heading: "Fixture heading", paragraphs: ["<b>plain text, never markup</b>"] }] },
  ] }, detail), "https://api.example").policyText("terms");
  assert.equal(detail[0].url, "https://api.example/v1/legal/policies/terms");
  assert.equal(text.sections[0].paragraphs[0], "<b>plain text, never markup</b>");
  // The page renders that text as text: no HTML sink anywhere in it.
  const page = src("routes-app/legal/+page.svelte");
  assert.doesNotMatch(page, /@html|innerHTML/);
  // A failed document has its own retry, re-running the same sequenced
  // load rather than the Read/Close toggle (which would just close it),
  // and "Draft" in the title is derived from the server's answer, not
  // asserted before anything has loaded or after a version is in force.
  assert.match(page, /Try again/);
  // Voice control needs the visible words in the accessible name,
  // contiguously and up front, with the document title after them.
  assert.match(page, /aria-label=\{`Try again: load \$\{displayTitles\[i\]\}`\}/);
  assert.doesNotMatch(page, /Try loading/);
  assert.match(page, /onclick=\{\(\) => void retry\(doc\.documentId\)\}/);
  // Starting a retry unmounts its button, so focus moves to the
  // persistent document title before the sequenced load begins —
  // in that order, with no timer or polling to chase the DOM.
  // The focused title is a real heading, not a strong: one page h1,
  // each document an h2 under it, and the headings inside a document
  // text h3 under that — no skipped level, no second h1. Source pins
  // only; this is not rendered or screen-reader proof.
  assert.equal((page.match(/<h1[ >]/g) ?? []).length, 1);
  assert.match(page, /<h2 tabindex="-1" bind:this=\{docTitles\[doc\.documentId\]\}>\{displayTitles\[i\]\}<\/h2>/);
  assert.doesNotMatch(page, /<strong tabindex|<span><h2/);
  assert.match(page, /\{#if s\.heading\}<h3>\{s\.heading\}<\/h3>\{\/if\}/);
  // Appearance stays the old strong: the shared entry-card h2 size,
  // tracking and top margin are undone in the page's own style.
  // Integration: legal styles live root-scoped in surfaces.css (#43 model).
  assert.match(readFileSync("apps/web/src/lib/app/styles/surfaces.css", "utf8"),
    /\.legal-page \.legal-doc h2 \{ font-size: inherit; letter-spacing: normal; margin: 0; \}/);
  assert.match(page, /docTitles\[id\]\?\.focus\(\);\s+await loadText\(id\);/);
  assert.doesNotMatch(page, /setTimeout|setInterval/);
  assert.match(page, /draftOnly = \$derived\(loadState === "ready" && nothingInForce\(docs\)\)/);
  assert.doesNotMatch(page, /<title>Draft/);
  // Each Read/Close toggle names its document, visible word first and
  // contiguous, so a screen-reader button list can tell them apart;
  // aria-expanded tracks the open document and aria-controls is only
  // set while the panel with that real id is rendered. Source pins
  // only for the markup: no render, click or screen-reader proof here.
  assert.match(page, /aria-expanded=\{open === doc\.documentId\}/);
  assert.match(page, /aria-label=\{open === doc\.documentId \? `Close: \$\{displayTitles\[i\]\}` : `Read: \$\{displayTitles\[i\]\}`\}/);
  // Duplicate server titles still get distinct headings and control
  // names (the h2, Read/Close and Try again pins above all read
  // displayTitles[i], never the raw title): titles differing only by
  // case, whitespace (surrounding or internal runs, folded to one
  // space) or unicode normalisation form (NFC, reapplied after
  // lowercasing) share one key, a unique title returns unchanged --
  // the folding never rewrites a displayed unique title -- duplicates
  // take their deterministic position among that key in list order,
  // and the taken set (seeded with the unique keys) stops a generated
  // name colliding, even under any of those folded differences, with
  // a literal one. Punctuation and locale-specific casing stay
  // unfolded (no locale casing, no compatibility normalisation). The
  // disambiguation itself uses no document id. Source pins only, as
  // above: they do not execute the algorithm, and there is no rendered
  // or screen-reader proof here.
  const displayTitles = page.slice(page.indexOf("const displayTitles"), page.indexOf("async function load()"));
  assert.match(displayTitles, /const titleKey = \(title: string\) => title\.normalize\("NFC"\)\.trim\(\)\.replace\(\/\\s\+\/g, " "\)\.toLowerCase\(\)\.normalize\("NFC"\);/);
  assert.doesNotMatch(displayTitles, /toLocaleLowerCase|NFKC|NFKD/);
  assert.match(displayTitles, /counts\.set\(titleKey\(doc\.title\), \(counts\.get\(titleKey\(doc\.title\)\) \?\? 0\) \+ 1\)/);
  assert.match(displayTitles, /new Set\(docs\.filter\(\(doc\) => counts\.get\(titleKey\(doc\.title\)\) === 1\)\.map\(\(doc\) => titleKey\(doc\.title\)\)\)/);
  assert.match(displayTitles, /if \(count === 1\) return doc\.title;/);
  assert.match(displayTitles, /const position = \(seen\.get\(key\) \?\? 0\) \+ 1;/);
  assert.match(displayTitles, /let title = `\$\{doc\.title\.trim\(\)\} \(\$\{position\} of \$\{count\}\)`;/);
  assert.match(displayTitles, /while \(taken\.has\(titleKey\(title\)\)\) title = `\$\{title\}, document \$\{position\}`;/);
  assert.match(displayTitles, /taken\.add\(titleKey\(title\)\);/);
  assert.doesNotMatch(displayTitles, /documentId/);
  assert.doesNotMatch(page, /\{doc\.title\}|load \$\{doc\.title\}/);
  assert.match(page, /aria-controls=\{open === doc\.documentId \? `legal-doc-panel-\$\{i\}` : undefined\}/);
  assert.match(page, /<div id=\{`legal-doc-panel-\$\{i\}`\}>/);
  assert.match(page, /\{#each docs as doc, i \(doc\.documentId\)\}/);
  // The title in that name cannot be blank (real normaliser, not a pin):
  // a blank or missing title falls back to the non-empty documentId.
  const untitled = await createLegalApi(stub({ documents: [
    { documentId: "terms", effectiveVersion: null, versions: [{ version: "d1", status: "draft", title: "   " }] },
    { documentId: "privacy", effectiveVersion: null, versions: [{ version: "d1", status: "draft" }] },
    { documentId: "  ", effectiveVersion: null, versions: [] },
  ] }), "https://api.example").policies();
  assert.deepEqual(untitled.map((d) => d.title), ["terms", "privacy"]);
  await assert.rejects(() => createLegalApi(stub({ versions: [] })).policyText("terms"));
});

test("duplicate policy ids are an unreadable list, never a dropped row", async () => {
  // Real helper and real legal API over fixtures, not pins. The server
  // builds the list from a Set of documentIds and the detail route is
  // addressed by id alone, so a repeated id cannot be a second distinct
  // document; the whole list must fail honestly instead of colliding on
  // the keyed each / title record or silently keeping one row.
  const doc = (documentId: string, title = documentId, effectiveVersion: string | null = null) =>
    ({ documentId, effectiveVersion, title, status: "draft", version: "d1" });
  const unique = [doc("terms"), doc("privacy")];
  assert.equal(requireUniquePolicies(unique), unique);
  assert.deepEqual(requireUniquePolicies([]), []);
  // Exact ids only: ids differing in case are different keys and addresses.
  assert.equal(requireUniquePolicies([doc("terms"), doc("Terms")]).length, 2);
  assert.throws(() => requireUniquePolicies([doc("terms"), doc("terms")]),
    /policy texts in a shape this web app does not recognise/);
  // Conflicting duplicates fail too -- no row is chosen over the other.
  assert.throws(() => requireUniquePolicies(
    [doc("terms", "Terms"), doc("terms", "Other terms", "v2"), doc("privacy")]));
  const wire = (documents: unknown[]) =>
    createLegalApi(stub({ documents }), "https://api.example").policies();
  const row = (title: string, effectiveVersion: string | null = null) =>
    ({ documentId: "terms", effectiveVersion,
       versions: [{ version: "d1", status: "draft", title }] });
  await assert.rejects(() => wire([row("Terms"), row("Terms")]),
    /policy texts in a shape/);
  await assert.rejects(() => wire([row("Terms"), row("Other", "v2")]),
    /policy texts in a shape/);
  // Source pin only (no DOM harness): settings takes the families read
  // itself, which now carries the check (proved on the real read in
  // v4-settings-families), with no second wrap to drift from it.
  const settings = src("lib/app/domains/settings-families/SettingsFamilies.svelte");
  assert.match(settings, /load\("legal", api\.policies, \(v\) => \(policies = v\)\);/);
  assert.equal(settings.includes("requireUniquePolicies"), false);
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
  assert.equal(validCode("123456"), true);
  assert.equal(validCode("12345"), false);
});

test("reset posts token+newPassword; link shape is ?t= only", async () => {
  const calls: { url: string; body?: string }[] = [];
  assert.equal(await createAuthApi(stub({ reset: true }, calls)).resetPassword("tok", "new-password-1"), true);
  assert.ok(calls[0].url.endsWith("/v1/accounts/reset-password"));
  assert.deepEqual(JSON.parse(calls[0].body!), { token: "tok", newPassword: "new-password-1" });
  assert.equal(resetTokenFromSearch("?t=abc"), "abc");
  assert.equal(resetTokenFromSearch("?token=abc"), "");
});

test("errors are honest and never echo secrets; challenge is memory only", () => {
  assert.match(authFlowError(new ApiError(404, "NOT_FOUND", "Invalid or expired recovery token"), "reset"), /invalid, expired/);
  assert.match(authFlowError(new ApiError(400, "CHALLENGE_EXPIRED", "x"), "verify"), /expired/);
  assert.doesNotMatch(authFlowError(new ApiError(500, "SERVER_ERROR", "boom {token}"), "reset"), /token/);
  rememberChallenge({ challengeId: "c", expiresAt: "", recipient: "", email: "a@example.com" });
  assert.equal(pendingChallenge()?.challengeId, "c");
  forgetChallenge();
  assert.equal(pendingChallenge(), null);
});

test("public legal policies read refuses a malformed 200, never an empty list", async () => {
  // Real exported createLegalApi policies read over the stubbed fetch
  // envelope above, not the normaliser alone and not a production query:
  // the signed-out legal page takes this read, so a malformed 200 must
  // reject here rather than reach it as "no policies". A valid empty
  // documents array is the one empty that succeeds.
  const row = { documentId: "terms", effectiveVersion: null,
    versions: [{ version: "d1", status: "draft", title: "Terms" }] };
  const read = (data: unknown, calls: { url: string; body?: string }[] = []) =>
    createLegalApi(stub(data, calls), "https://api.example").policies();
  // Null or missing data never reaches the normaliser: requestJson
  // refuses the envelope first, so these reject without the shape copy.
  for (const bad of [null, undefined])
    await assert.rejects(() => read(bad), ApiError, String(bad));
  for (const bad of ["terms", 42, 0, true, false, [], [row], {},
    { documents: null }, { documents: undefined }, { documents: "terms" },
    { documents: 42 }, { documents: { terms: row } }, { items: [row] }])
    await assert.rejects(() => read(bad),
      /policy texts in a shape this web app does not recognise/, JSON.stringify(bad));
  const calls: { url: string; body?: string }[] = [];
  assert.deepEqual(await read({ documents: [] }, calls), []);
  assert.equal(calls[0].url, "https://api.example/v1/legal/policies");
  assert.equal(calls[0].body, undefined);
  assert.deepEqual((await read({ documents: [row] })).map((d) => d.documentId),
    ["terms"]);
});
