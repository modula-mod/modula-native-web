// B11 identity depth, against deployed Greenfield fd79f336 only.
//
// Handler sources (server repo, that commit):
// - identity DTO: packages/api-contracts/src/profiles.ts (ModulaProfileDto),
//   served by services/greenfield-api/src/app/register-routes.ts
// - about: services/greenfield-api/src/app/register-identity-about-routes.ts
//   + domains/profiles/about.ts (months only, former handles never named)
// - identity writes: domains/profiles/writes.ts (expectedVersion, CONFLICT)
// - block/mute: register-routes.ts; lists: settings-v2/service.ts
//   ({items}, capped at 500 server-side, no cursor)
// - Focus: register-messaging-routes.ts + domains/messaging/service.ts
//   ({invisible, idlePinned, effectiveStatus} — no other presence switch
//   exists on this route, so none is offered)
// - verification: premium/routes.ts + premium/verification-service.ts.
//   The paid-tier block in that answer is deliberately not read:
//   verification is never sold, and no purchase surface belongs here.
// - pages/affiliations: register-company-pages-routes.ts +
//   domains/company-pages/service.ts ({pages}, {affiliations}, {invites})
//
// The API calls this a profile; every type and word the UI touches says
// identity. Primary identity only, no acting-as headers, no token storage.
import { identityFieldVisible, safeWebUrl, type SessionLike } from "../../api";
import { bool, enc, num, row, rows, str } from "../contract";

export interface IdentityLink {
  id: string;
  label: string;
  url: string;
  visibility?: string;
}

export interface IdentityPage {
  category: string;
  about?: string;
  links: { label: string; url: string }[];
  verifiedOrganisation: boolean;
  teamCount: number;
}

export interface IdentityDepth {
  id: string;
  handle: string;
  displayName: string;
  kind: string;
  pronouns: string;
  visibility: string;
  isFollowing: boolean;
  version?: number;
  /** Owner/public likes shelf; null when the DTO omits it, never guessed. */
  publicLikes: boolean | null;
  links: IdentityLink[];
  page: IdentityPage | null;
  featuredModuleCount: number;
}

function linkOf(value: unknown): IdentityLink | null {
  const r = row(value);
  const url = safeWebUrl(str(r.url));
  if (!url) return null;
  return {
    id: str(r.id) ?? url,
    label: str(r.label) ?? str(r.domain) ?? url,
    url,
    visibility: str(r.visibility),
  };
}

export function normalizeIdentityDepth(value: unknown): IdentityDepth {
  const r = row(value);
  const handle = str(r.handle);
  const id = str(r.id);
  if (!handle || !id) throw new Error("modula sent an identity we could not read. Try again.");
  const likes = row(r.likes);
  const pageRow = r.page && typeof r.page === "object" ? row(r.page) : null;
  return {
    id,
    handle,
    displayName: str(r.displayName) ?? `@${handle}`,
    kind: str(r.kind) ?? "person",
    pronouns: str(r.pronouns) ?? "",
    visibility: str(r.visibility) ?? "public",
    isFollowing: bool(r.isFollowing),
    version: typeof r.version === "number" ? r.version : undefined,
    publicLikes: typeof likes.public === "boolean" ? likes.public : null,
    links: (Array.isArray(r.links) ? r.links : []).flatMap((x) => {
      const link = linkOf(x);
      return link ? [link] : [];
    }),
    page: pageRow
      ? {
          category: str(pageRow.category) ?? "Page",
          about: str(pageRow.about),
          links: (Array.isArray(pageRow.links) ? pageRow.links : []).flatMap((x) => {
            const link = linkOf(x);
            return link ? [{ label: link.label, url: link.url }] : [];
          }),
          verifiedOrganisation: bool(pageRow.verifiedOrganisation),
          teamCount: num(pageRow.teamCount),
        }
      : null,
    featuredModuleCount: Array.isArray(r.featuredModuleIds) ? r.featuredModuleIds.length : 0,
  };
}

/** The deployed mapper can return a link whatever its visibility is, so the
 *  same withholding rule as location/website applies before anything shows. */
export function visibleLinks(identity: IdentityDepth, own: boolean): IdentityLink[] {
  return identity.links.filter((link) =>
    identityFieldVisible(link.visibility, own, identity.isFollowing),
  );
}

export function kindLabel(kind: string, page: IdentityPage | null): string {
  if (page) return page.category;
  return (
    {
      person: "Person",
      creator: "Creator",
      professional: "Professional",
      organisation: "Organisation",
    }[kind] ?? "Identity"
  );
}

// --- About --------------------------------------------------------------------

export interface IdentityAbout {
  handle: string;
  kind: string;
  joinedMonth: string;
  verified: boolean;
  verificationType: string | null;
  verificationBasis: string | null;
  page: { category: string; verifiedOrganisation: boolean } | null;
  affiliations: { pageHandle: string; pageDisplayName: string; title: string }[];
  handleHistory:
    | { recorded: true; changes: number; lastChangedMonth: string | null }
    | { recorded: false };
}

export function normalizeAbout(value: unknown): IdentityAbout {
  const r = row(value);
  const handle = str(r.handle);
  if (!handle) throw new Error("modula sent an about record we could not read. Try again.");
  const verification = row(r.verification);
  const basis = verification.basis && typeof verification.basis === "object"
    ? row(verification.basis)
    : null;
  const history = row(r.handleHistory);
  const pageRow = r.page && typeof r.page === "object" ? row(r.page) : null;
  return {
    handle,
    kind: str(r.kind) ?? "person",
    joinedMonth: str(r.joinedMonth) ?? "",
    verified: verification.status === "verified",
    verificationType: str(verification.type) ?? null,
    verificationBasis: !basis
      ? null
      : basis.via === "application"
        ? "Verified from an application modula reviewed."
        : basis.via === "trusted_verifier"
          ? `Verified by ${str(basis.verifierName) ?? "a trusted verifier"}.`
          : null,
    page: pageRow
      ? {
          category: str(pageRow.category) ?? "Page",
          verifiedOrganisation: bool(pageRow.verifiedOrganisation),
        }
      : null,
    affiliations: rows(r.affiliations).flatMap((a) => {
      const pageHandle = str(a.pageHandle);
      return pageHandle
        ? [{
            pageHandle,
            pageDisplayName: str(a.pageDisplayName) ?? `@${pageHandle}`,
            title: str(a.title) ?? "",
          }]
        : [];
    }),
    handleHistory: history.recorded === true
      ? {
          recorded: true,
          changes: num(history.changes),
          lastChangedMonth: str(history.lastChangedMonth) ?? null,
        }
      : { recorded: false },
  };
}

/** "2026-12" as "December 2026" in en-GB. Months are the server's grain on
 *  purpose; an unparseable value is shown as nothing, never repaired. */
export function monthLabel(month: string | null | undefined): string {
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return "";
  const [year, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, m - 1, 1)));
}

// --- Focus ----------------------------------------------------------------------

export interface Focus {
  invisible: boolean;
  idlePinned: boolean;
  effectiveStatus: string;
}

export function normalizeFocus(value: unknown): Focus {
  const r = row(value);
  if (typeof r.invisible !== "boolean" || typeof r.idlePinned !== "boolean") {
    throw new Error("modula sent a Focus state we could not read. Try again.");
  }
  return {
    invisible: r.invisible,
    idlePinned: r.idlePinned,
    effectiveStatus: str(r.effectiveStatus) ?? "offline",
  };
}

/** Focus always has text, never colour alone. The web holds no presence
 *  socket, so "offline" is a real answer here and is said plainly. */
export function focusLabel(focus: Focus): string {
  return (
    {
      online: "Online Focus",
      idle: "Idle",
      invisible: "Invisible",
      offline: "Offline",
    }[focus.effectiveStatus] ?? "Offline"
  );
}

// --- Blocked / muted --------------------------------------------------------------

export interface IdentityRelation {
  identityId: string;
  handle: string;
  displayName: string;
  since?: string;
}

/** settings-v2 lists: {items:[{profileId, actorId, handle, displayName,
 *  avatarUrl, since}]}, LIMIT 500, no cursor. A row with no id cannot be
 *  undone, so it is dropped rather than shown as actionable. */
export function normalizeRelations(value: unknown): IdentityRelation[] {
  return rows(row(value).items).flatMap((r) => {
    const identityId = str(r.profileId);
    const handle = str(r.handle);
    return identityId && handle
      ? [{ identityId, handle, displayName: str(r.displayName) ?? `@${handle}`, since: str(r.since) }]
      : [];
  });
}

export const RELATION_CAP = 500;

/** Mute state from the capped list: present is muted, absent from a short
 *  list is not muted, absent from a full list is unknown (null) — the
 *  identity may sit beyond the cap, so no mute door is offered on a guess. */
export function mutedFromList(list: IdentityRelation[], identityId: string): boolean | null {
  if (list.some((r) => r.identityId === identityId)) return true;
  return list.length >= RELATION_CAP ? null : false;
}

// --- Verification -------------------------------------------------------------------

export const VERIFICATION_TYPES = [
  { id: "person", label: "Person" },
  { id: "notable_person", label: "Notable person" },
  { id: "organization", label: "Organisation" },
  { id: "public_body", label: "Public body" },
  { id: "official_module_developer", label: "Official module developer" },
] as const;

export interface Verification {
  status: string;
  type: string | null;
  reverificationDueAt: string | null;
  applications: {
    applicationId: string;
    requestedType: string;
    state: string;
    reviewReason: string | null;
    createdAt: string;
  }[];
}

export function normalizeVerification(value: unknown): Verification {
  const r = row(value);
  const status = str(r.status);
  if (!status) throw new Error("modula sent a verification state we could not read. Try again.");
  // paidTier is present in the deployed answer and intentionally unread.
  return {
    status,
    type: str(r.type) ?? null,
    reverificationDueAt: str(r.reverificationDueAt) ?? null,
    applications: rows(r.applications).flatMap((a) => {
      const applicationId = str(a.applicationId);
      return applicationId
        ? [{
            applicationId,
            requestedType: str(a.requestedType) ?? "",
            state: str(a.state) ?? "",
            reviewReason: str(a.reviewReason) ?? null,
            createdAt: str(a.createdAt) ?? "",
          }]
        : [];
    }),
  };
}

export function verificationLabel(status: string): string {
  return (
    {
      unverified: "Not verified",
      pending: "Application pending",
      under_review: "Application under review",
      verified: "Verified",
      paused: "Verification paused",
      denied: "Application not approved",
      revoked: "Verification revoked",
    }[status] ?? status
  );
}

/** Mirrors the server's open-application rule so the form is never offered
 *  where the write would only conflict. The server still decides. */
export function canApplyForVerification(v: Verification): boolean {
  return !["pending", "under_review", "verified", "paused"].includes(v.status);
}

// --- Pages and affiliations -----------------------------------------------------------

export interface MyPage {
  actorId: string;
  handle: string;
  displayName: string;
  category: string;
  access: string;
}

export function normalizePages(value: unknown): MyPage[] {
  return rows(row(value).pages).flatMap((r) => {
    const handle = str(r.handle);
    const actorId = str(r.actorId);
    return handle && actorId
      ? [{
          actorId,
          handle,
          displayName: str(r.displayName) ?? `@${handle}`,
          category: str(r.category) ?? "Page",
          access: str(r.access) ?? "",
        }]
      : [];
  });
}

export interface Affiliation {
  affiliationId: string;
  pageHandle: string;
  pageDisplayName: string;
  personHandle: string | null;
  title: string;
  state: string;
  invitedBy: string;
  personHidden: boolean;
}

function affiliationOf(r: ReturnType<typeof row>): Affiliation | null {
  const affiliationId = str(r.affiliationId);
  if (!affiliationId) return null;
  return {
    affiliationId,
    pageHandle: str(r.pageHandle) ?? "",
    pageDisplayName: str(r.pageDisplayName) ?? "Page",
    personHandle: str(r.personHandle) ?? null,
    title: str(r.title) ?? "",
    state: str(r.state) ?? "",
    invitedBy: str(r.invitedBy) ?? "",
    personHidden: bool(r.personHidden),
  };
}

export function normalizeAffiliations(value: unknown): Affiliation[] {
  return rows(row(value).affiliations).flatMap((r) => {
    const a = affiliationOf(r);
    return a ? [a] : [];
  });
}

export function normalizeAffiliationInvites(value: unknown): Affiliation[] {
  return rows(row(value).invites).flatMap((r) => {
    const a = affiliationOf(r);
    return a ? [a] : [];
  });
}

export function affiliationStateLabel(state: string): string {
  return (
    { invited: "Waiting", active: "Active", declined: "Declined", revoked: "Revoked" }[state] ??
    state
  );
}

// --- API --------------------------------------------------------------------------------

export function createIdentityApi(session: SessionLike) {
  const get = (path: string): Promise<unknown> => session.authedJson<unknown>(path);
  const send = (path: string, method: string, body?: unknown): Promise<unknown> =>
    session.authedFetch(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  return {
    async depth(handle: string): Promise<IdentityDepth> {
      return normalizeIdentityDepth(await get(`/v1/profiles/${enc(handle)}`));
    },
    async about(handle: string): Promise<IdentityAbout> {
      return normalizeAbout(await get(`/v1/identities/${enc(handle)}/about`));
    },
    /** Pronouns, visibility and public likes only — name, bio, location and
     *  website stay with the shell's edit form. expectedVersion is always
     *  sent when the DTO carried one, so a stale save conflicts (409)
     *  instead of overwriting a newer edit. */
    async saveSettings(input: {
      pronouns: string;
      visibility: string;
      publicLikes: boolean | null;
      expectedVersion?: number;
    }): Promise<IdentityDepth> {
      const body: Record<string, unknown> = {
        pronouns: input.pronouns.trim() || null,
        visibility: input.visibility,
      };
      if (input.publicLikes !== null) body.publicLikes = input.publicLikes;
      if (input.expectedVersion !== undefined) body.expectedVersion = input.expectedVersion;
      return normalizeIdentityDepth(await send("/v1/profiles/me", "PATCH", body));
    },
    async focus(): Promise<Focus> {
      return normalizeFocus(await get("/v1/presence/focus"));
    },
    async setFocus(patch: { invisible?: boolean; idlePinned?: boolean }): Promise<Focus> {
      return normalizeFocus(await send("/v1/presence/focus", "PATCH", patch));
    },
    async setBlocked(identityId: string, on: boolean): Promise<boolean> {
      const answer = row(await send(`/v1/profiles/${enc(identityId)}/block`, on ? "POST" : "DELETE"));
      if (typeof answer.blocked !== "boolean") throw new Error("modula did not confirm that block. Try again.");
      return answer.blocked;
    },
    async setMuted(identityId: string, on: boolean): Promise<boolean> {
      const answer = row(await send(`/v1/profiles/${enc(identityId)}/mute`, on ? "POST" : "DELETE"));
      if (typeof answer.muted !== "boolean") throw new Error("modula did not confirm that mute. Try again.");
      return answer.muted;
    },
    async blocks(): Promise<IdentityRelation[]> {
      return normalizeRelations(await get("/v1/accounts/me/blocks"));
    },
    async mutes(): Promise<IdentityRelation[]> {
      return normalizeRelations(await get("/v1/accounts/me/mutes"));
    },
    async verification(): Promise<Verification> {
      return normalizeVerification(await get("/v1/me/verification"));
    },
    async applyForVerification(type: string, statement: string): Promise<Verification> {
      const text = statement.trim();
      return normalizeVerification(
        await send("/v1/me/verification/applications", "POST", {
          type,
          ...(text ? { statement: text } : {}),
        }),
      );
    },
    async pages(): Promise<MyPage[]> {
      return normalizePages(await get("/v1/me/pages"));
    },
    async affiliations(): Promise<Affiliation[]> {
      return normalizeAffiliations(await get("/v1/me/affiliations"));
    },
    async affiliationInvites(): Promise<Affiliation[]> {
      return normalizeAffiliationInvites(await get("/v1/me/affiliation-invites"));
    },
    async decideAffiliation(id: string, accept: boolean): Promise<void> {
      await send(`/v1/me/affiliations/${enc(id)}/${accept ? "accept" : "decline"}`, "POST");
    },
  };
}

export type IdentityApi = ReturnType<typeof createIdentityApi>;
