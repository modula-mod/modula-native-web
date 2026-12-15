// B11 identity depth. Fixtures are copied from the deployed fd79f336
// handlers named in identity.ts, not invented: ModulaProfileDto,
// IdentityAboutDto, FocusDto, settings-v2 relation lists, verification
// me(), and company-pages {pages}/{affiliations}/{invites}.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  affiliationStateLabel, canApplyForVerification, createIdentityApi,
  focusLabel, kindLabel, monthLabel, normalizeAbout, normalizeAffiliationInvites,
  normalizeAffiliations, normalizeFocus, normalizeIdentityDepth, normalizePages,
  mutedFromList, normalizeRelations, normalizeVerification, RELATION_CAP, verificationLabel, visibleLinks,
} from "../apps/web/src/lib/app/domains/identity/identity";

const dto = {
  id: "profile-1", actorId: "actor-1", handle: "acme", displayName: "Acme",
  kind: "organisation", bio: "", pronouns: "they/them", followerCount: 3,
  followingCount: 1, moduleCount: 2, postCount: 4, joinedAt: "2026-01-02T00:00:00.000Z",
  focusStatus: { id: "online", label: "Online Focus", message: "", updatedAt: "2026-01-02T00:00:00.000Z" },
  identityClaims: [], featuredModuleIds: ["m1"], visibility: "public",
  isFollowing: false, followsViewer: false, version: 7,
  likes: { enabled: true, public: false },
  links: [
    { id: "l1", label: "Site", url: "https://example.com", domain: "example.com", visibility: "public" },
    { id: "l2", label: "Followers", url: "https://example.com/f", domain: "example.com", visibility: "followers" },
    { id: "l3", label: "Private", url: "https://example.com/p", domain: "example.com", visibility: "private" },
    { id: "l4", label: "Bad", url: "javascript:alert(1)", domain: "", visibility: "public" },
  ],
  page: {
    category: "Software", about: "We build things.",
    links: [{ label: "Docs", url: "https://example.com/docs" }],
    verifiedOrganisation: true, teamCount: 2,
  },
};

test("identity depth reads the deployed DTO and withholds non-visible links", () => {
  const identity = normalizeIdentityDepth(dto);
  assert.equal(identity.version, 7);
  assert.equal(identity.publicLikes, false);
  assert.equal(identity.page?.category, "Software");
  assert.equal(kindLabel(identity.kind, identity.page), "Software");
  assert.deepEqual(visibleLinks(identity, false).map((l) => l.id), ["l1"]);
  assert.deepEqual(visibleLinks({ ...identity, isFollowing: true }, false).map((l) => l.id), ["l1", "l2"]);
  assert.deepEqual(visibleLinks(identity, true).map((l) => l.id), ["l1", "l2", "l3"]);
  assert.equal(normalizeIdentityDepth({ ...dto, likes: undefined }).publicLikes, null);
  assert.throws(() => normalizeIdentityDepth({ handle: "x" }), /could not read/);
});

test("about keeps months coarse and never invents a handle history", () => {
  const about = normalizeAbout({
    handle: "acme", displayName: "Acme", kind: "organisation", joinedMonth: "2026-01",
    verification: { status: "verified", type: "organization", basis: { via: "trusted_verifier", verifierName: "Registry" } },
    page: { category: "Software", verifiedOrganisation: true },
    affiliations: [{ pageHandle: "acme", pageDisplayName: "Acme", title: "Founder", basis: "dual_consent_verified_organisation" }],
    handleHistory: { recorded: true, changes: 1, lastChangedMonth: "2026-12" },
  });
  assert.equal(monthLabel(about.joinedMonth), "January 2026");
  assert.equal(about.verificationBasis, "Verified by Registry.");
  assert.deepEqual(normalizeAbout({ handle: "x", handleHistory: { recorded: false } }).handleHistory, { recorded: false });
  assert.equal(monthLabel("2026-13"), "");
  assert.equal(monthLabel(null), "");
});

test("Focus is exactly the deployed switches, with text for every state", () => {
  assert.equal(focusLabel(normalizeFocus({ invisible: false, idlePinned: false, effectiveStatus: "online" })), "Online Focus");
  assert.equal(focusLabel(normalizeFocus({ invisible: true, idlePinned: false, effectiveStatus: "invisible" })), "Invisible");
  assert.equal(focusLabel(normalizeFocus({ invisible: false, idlePinned: true, effectiveStatus: "offline" })), "Offline");
  assert.throws(() => normalizeFocus({ effectiveStatus: "online" }), /could not read/);
});

test("relation, page and affiliation wrappers are the handlers' own", () => {
  assert.deepEqual(normalizeRelations({ items: [
    { profileId: "profile-2", actorId: "actor-2", handle: "bee", displayName: "Bee", avatarUrl: null, since: "2026-12-01T00:00:00.000Z" },
    { handle: "no-id" },
  ] }).map((r) => r.handle), ["bee"]);
  assert.equal(normalizePages({ pages: [{ actorId: "a", handle: "acme", displayName: "Acme", category: "Software", access: "owner", role: null }] })[0].access, "owner");
  const row = {
    affiliationId: "aff-1", pageActorId: "a", pageHandle: "acme", pageDisplayName: "Acme",
    personActorId: "p", personHandle: "bee", personDisplayName: "Bee", title: "Builder",
    state: "invited", invitedBy: "page", personHidden: false, pageHidden: false,
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", acceptedAt: null,
  };
  assert.equal(normalizeAffiliations({ affiliations: [row] })[0].title, "Builder");
  assert.equal(normalizeAffiliationInvites({ invites: [row] })[0].invitedBy, "page");
  assert.equal(affiliationStateLabel("invited"), "Waiting");
  // A wrong wrapper is an empty read, never a bent helper.
  assert.deepEqual(normalizePages({ items: [row] }), []);
});

test("verification ignores the paid tier and mirrors the open-application rule", () => {
  const v = normalizeVerification({
    schemaVersion: 1, status: "denied", type: null, effectiveAt: null,
    reverificationDueAt: null, revision: 3, documentCollection: { enabled: false },
    verifiedVia: null, verifiedByOrgId: null, trustedVerifier: null,
    paidTier: { active: true, status: "active" }, impersonationAlerts: { open: 0 },
    applications: [{ applicationId: "app-1", requestedType: "person", state: "denied", statement: null, reviewReason: "Not enough evidence", reverificationDueAt: null, revision: 2, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-02T00:00:00.000Z" }],
    appeals: [],
  });
  assert.equal("paidTier" in v, false);
  assert.equal(v.applications[0].reviewReason, "Not enough evidence");
  assert.equal(canApplyForVerification(v), true);
  for (const status of ["pending", "under_review", "verified", "paused"])
    assert.equal(canApplyForVerification({ ...v, status }), false, status);
  assert.equal(verificationLabel("under_review"), "Application under review");
});

test("writes go to the deployed routes, versioned, and need server confirmation", async () => {
  const calls: { path: string; method?: string; body?: string }[] = [];
  const api = createIdentityApi({
    authedJson: async () => ({}) as never,
    authedFetch: async (path, init) => {
      calls.push({ path, ...init });
      if (path === "/v1/profiles/me") return { ...dto, version: 8 };
      if (path.endsWith("/block")) return { blocked: init?.method === "POST" };
      if (path.endsWith("/mute")) return {};
      return {};
    },
  });
  await api.saveSettings({ pronouns: "  ", visibility: "followers", publicLikes: true, expectedVersion: 7 });
  assert.deepEqual(JSON.parse(calls[0].body!), {
    pronouns: null, visibility: "followers", publicLikes: true, expectedVersion: 7,
  });
  assert.equal(await api.setBlocked("profile/1", true), true);
  assert.equal(calls[1].path, "/v1/profiles/profile%2F1/block");
  await assert.rejects(() => api.setMuted("profile-1", true), /did not confirm/);
});

test("the surface has no stub, sink, storage, acting header or paid door", () => {
  const source = ["identity.ts", "IdentityExtra.svelte"].map((name) =>
    readFileSync(new URL(`../apps/web/src/lib/app/domains/identity/${name}`, import.meta.url), "utf8"),
  ).join("\n");
  for (const forbidden of [
    "V4-STUB", "{@html}", "innerHTML", "localStorage", "sessionStorage",
    "X-Acting-Actor", "Idempotency-Key", "verification/paid-tier", "document.cookie",
  ]) assert.equal(source.includes(forbidden), false, forbidden);
  assert.match(source, /verification is never sold/);
});

test("a full mute list makes an absent identity unknown, never unmuted", () => {
  const row = (n: number) => ({ identityId: `p${n}`, handle: `h${n}`, displayName: "X" });
  assert.equal(mutedFromList([row(1)], "p1"), true);
  assert.equal(mutedFromList([row(1)], "p2"), false);
  const full = Array.from({ length: RELATION_CAP }, (_, n) => row(n));
  assert.equal(mutedFromList(full, "beyond-the-cap"), null);
  assert.equal(mutedFromList(full, "p7"), true);
});

test("actions and retry are sequenced with the identity that started them", () => {
  const source = readFileSync(
    new URL("../apps/web/src/lib/app/domains/identity/IdentityExtra.svelte", import.meta.url), "utf8");
  // act captures the generation; stale error and busy are dropped.
  assert.match(source, /async function act\(name: string, work: \(isCurrent: \(\) => boolean\)/);
  assert.match(source, /if \(isCurrent\(\)\) actionError/);
  assert.match(source, /if \(isCurrent\(\)\) busy = ""/);
  // Every action body takes the token (no unsequenced async () => action).
  assert.equal(/act\([^,]+, async \(\)/.test(source), false);
  assert.equal((source.match(/async \(isCurrent\) =>/g) ?? []).length, 7);
  // First load and retry share the one after-depth loader, mute included.
  assert.equal((source.match(/afterDepth\(value, isCurrent, wasOwn\)/g) ?? []).length, 2);
  assert.match(source, /mutedFromList\(list, value\.id\)/);
});
