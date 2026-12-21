// B10 settings families — every shape copied from the deployed fd79f336
// handlers, cited per normaliser. Nothing here is guessed from main.
//
// Deliberately NOT built (honest queue, map-3/map-5): teen/family safety
// settings (/v1/safety/me/settings is the teen-safety store — its own
// reviewed slice, minors fail closed), web push (no service worker in this
// client, so a toggle would pretend a subscription), support-case creation
// and export/deletion creation (both need an Idempotency-Key header CORS
// does not allow), appearance surface/accent/textScale/boldText (the web
// shell does not honour them yet, so offering them would be a fake toggle),
// block/mute lists (B11 identity), algorithm topics (cut for slice size).
import { withVersionConflictRetry, type SessionLike } from "../../api";
import { enc, row, rows, str, strings } from "../contract";

const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : null;

/**
 * A 200 in a shape we do not recognise is a named error, never a success
 * with nothing in it — otherwise the section keeps its skeleton for ever,
 * or a save that answered nonsense is celebrated as saved.
 */
export function requireShape<T>(value: T | null, what: string): T {
  if (value === null)
    throw new Error(`modula sent ${what} in a shape this web app does not recognise. Nothing was changed here; try again.`);
  return value;
}

/**
 * Latest-request sequencer for policy reading: open A then B, and a late A
 * answer must never land under B. Closing invalidates whatever is in flight.
 */
export function createLatestRequest() {
  let current = 0;
  return {
    begin: () => ++current,
    isCurrent: (request: number) => request === current,
    invalidate: () => { current += 1; },
  };
}

// --- App preferences ---------------------------------------------------------
// fd79f336 services/greenfield-api/src/settings-v2/preferences.ts
// (APP_PREFERENCE_RULES, closed keys — an unknown key rejects the whole
// patch) + service.ts preferences()/updatePreferences(): GET/PATCH
// /v1/accounts/me/app-preferences -> {preferences (every key resolved),
// version, updatedAt, digests}. PATCH body is {preferences:{...}} and
// nothing else. feed.defaultMode stays in Settings.svelte's Home section;
// it is listed here only so the exact-key set is complete and testable.
export const APP_PREFERENCE_KEYS = [
  "feed.defaultMode", "feed.mediaOnly", "feed.hideModulePosts", "feed.showReplies",
  "digests.weekly", "digests.morning", "digests.timeZone", "announcements",
  "time.use24h", "time.relative", "units.distance", "units.temperature",
] as const;
export type AppPreferenceKey = (typeof APP_PREFERENCE_KEYS)[number];

export const BOOLEAN_PREFERENCES: Array<{ key: AppPreferenceKey; label: string; hint: string }> = [
  { key: "feed.mediaOnly", label: "Media posts only", hint: "Feed preference saved on your account" },
  { key: "feed.hideModulePosts", label: "Hide module posts", hint: "Feed preference saved on your account" },
  { key: "feed.showReplies", label: "Show replies in feeds", hint: "Feed preference saved on your account" },
  { key: "digests.morning", label: "Morning digest", hint: "Daily, between 07:00 and 11:00 in your time zone" },
  { key: "digests.weekly", label: "Weekly digest", hint: "Mondays, between 08:00 and 14:00 in your time zone" },
  { key: "announcements", label: "modula announcements by email", hint: "On unless you turn them off" },
  { key: "time.use24h", label: "24-hour time", hint: "Shared with the app" },
  { key: "time.relative", label: "Relative times", hint: "“2h” instead of a clock time, where the app shows it" },
];

export interface FamilyPreferences {
  values: Partial<Record<AppPreferenceKey, boolean | string>>;
  version: number | null;
  digestEmail: string | null;
  emailVerified: boolean;
}

export function normalizePreferences(v: unknown): FamilyPreferences {
  const r = row(v);
  const source = row(r.preferences);
  const values: FamilyPreferences["values"] = {};
  for (const key of APP_PREFERENCE_KEYS) {
    const value = source[key];
    if (key === "units.distance") { const x = oneOf(value, ["metric", "imperial"]); if (x) values[key] = x; }
    else if (key === "units.temperature") { const x = oneOf(value, ["c", "f"]); if (x) values[key] = x; }
    else if (key === "feed.defaultMode") { const x = oneOf(value, ["following", "for-you", "modules"]); if (x) values[key] = x; }
    else if (key === "digests.timeZone") { const x = str(value); if (x) values[key] = x; }
    else if (isBool(value)) values[key] = value;
  }
  const digests = row(r.digests);
  return {
    values,
    version: typeof r.version === "number" ? r.version : null,
    digestEmail: str(digests.deliveryEmail) ?? null,
    emailVerified: digests.emailVerified === true,
  };
}

/** One exact key, wrapped exactly as the deployed validator demands. */
export function preferencePatch(key: AppPreferenceKey, value: boolean | string) {
  return { preferences: { [key]: value } };
}

// --- Privacy -----------------------------------------------------------------
// fd79f336 register-routes.ts GET/PATCH /v1/accounts/me/privacy: publicLikes
// is the ONLY field. register-messaging-routes.ts + domains/messaging/
// service.ts getPrivacy/updatePrivacy: {privacy:{readReceipts,
// typingIndicators, presenceVisibility: contacts|nobody, notificationPreview:
// full|name_only|none, version}}; unknown fields are rejected, version is
// optimistic concurrency.
export interface MessagingPrivacy {
  readReceipts: boolean;
  typingIndicators: boolean;
  presenceVisibility: "contacts" | "nobody";
  notificationPreview: "full" | "name_only" | "none";
  version: number | null;
}
export function normalizeMessagingPrivacy(v: unknown): MessagingPrivacy | null {
  const p = row(row(v).privacy);
  const presence = oneOf(p.presenceVisibility, ["contacts", "nobody"]);
  const preview = oneOf(p.notificationPreview, ["full", "name_only", "none"]);
  if (!isBool(p.readReceipts) || !isBool(p.typingIndicators) || !presence || !preview) return null;
  return {
    readReceipts: p.readReceipts, typingIndicators: p.typingIndicators,
    presenceVisibility: presence, notificationPreview: preview,
    version: typeof p.version === "number" ? p.version : null,
  };
}

// --- Focus -------------------------------------------------------------------
// fd79f336 domains/messaging/service.ts getFocus/setFocus: {invisible,
// idlePinned, effectiveStatus: invisible|idle|online|offline}. PATCH accepts
// only invisible/idlePinned. Do Not Disturb is NOT here — it is the manual
// form of quiet hours (below), and the copy keeps them separate.
export interface Focus { invisible: boolean; idlePinned: boolean; effectiveStatus: string }
export function normalizeFocus(v: unknown): Focus | null {
  const r = row(v);
  if (!isBool(r.invisible) || !isBool(r.idlePinned)) return null;
  return { invisible: r.invisible, idlePinned: r.idlePinned, effectiveStatus: str(r.effectiveStatus) ?? "" };
}
export function focusLabel(status: string): string {
  return { online: "Online Focus", idle: "Idle", invisible: "Invisible", offline: "Offline" }[status] ?? "Focus";
}

// --- Notifications: delivery -------------------------------------------------
// fd79f336 domains/notifications/preferences.ts (flat DTO; frequency
// immediate|hourly|daily|weekly|manual, bundleStyle individual|focus|digest,
// expectedVersion honoured) + domains/push/service.ts quiet hours, the
// canonical store composed into this DTO: {enabled,start,end,timezone,
// manualActive,manualUntil,activeNow,effectiveEndsAt}, HH:MM times.
// The per-type switches already live in Settings.svelte; this is delivery.
export const FREQUENCIES = ["immediate", "hourly", "daily", "weekly", "manual"] as const;
export const BUNDLE_STYLES = ["individual", "focus", "digest"] as const;
export interface Delivery {
  frequency: (typeof FREQUENCIES)[number] | null;
  bundleStyle: (typeof BUNDLE_STYLES)[number] | null;
  quiet: { enabled: boolean; start: string; end: string; timezone: string; manualActive: boolean; activeNow: boolean } | null;
  version: number | null;
}
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export function normalizeDelivery(v: unknown): Delivery {
  const r = row(v);
  const q = row(r.quietHours);
  const quiet = isBool(q.enabled) && typeof q.start === "string" && TIME.test(q.start)
    && typeof q.end === "string" && TIME.test(q.end) && str(q.timezone)
    ? { enabled: q.enabled, start: q.start, end: q.end, timezone: q.timezone as string,
        manualActive: q.manualActive === true, activeNow: q.activeNow === true }
    : null;
  return {
    frequency: oneOf(r.frequency, FREQUENCIES),
    bundleStyle: oneOf(r.bundleStyle, BUNDLE_STYLES),
    quiet,
    version: typeof r.version === "number" ? r.version : null,
  };
}

// --- Appearance accessibility ------------------------------------------------
// fd79f336 packages/greenfield-contracts/src/appearance.ts + the flat
// GET/PATCH /v1/accounts/me/appearance. Only the three flags this shell
// actually honours (Shell.svelte applyAppearance) are offered; mode is
// Settings.svelte's, surface/accent/textScale/boldText are not honoured on
// the web yet and get no control.
export interface Accessibility { reduceMotion: boolean; reduceTransparency: boolean; increaseContrast: boolean; version: number | null }
export function normalizeAccessibility(v: unknown): Accessibility | null {
  const r = row(v);
  if (!isBool(r.reduceMotion) || !isBool(r.reduceTransparency) || !isBool(r.increaseContrast)) return null;
  return { reduceMotion: r.reduceMotion, reduceTransparency: r.reduceTransparency,
    increaseContrast: r.increaseContrast, version: typeof r.version === "number" ? r.version : null };
}

// --- Your data (reads only) --------------------------------------------------
// fd79f336 account-data/service.ts currentExport: {request: raw row
// {data_request_id,state,created_at,completed_at,expires_at} | null} —
// snake_case on the wire, normalised here. settings-v2/service.ts
// currentDeletion: {request:{requestId,state,requestedAt,scheduledFor,
// cancellable}|null, gracePeriodDays}. Creation needs a header CORS blocks.
export interface DataState {
  exportState: string | null; exportExpiresAt: string | null;
  deletionState: string | null; deletionScheduledFor: string | null; gracePeriodDays: number | null;
}
export function normalizeExport(v: unknown): Pick<DataState, "exportState" | "exportExpiresAt"> {
  const r = row(row(v).request);
  return { exportState: str(r.state) ?? null, exportExpiresAt: str(r.expires_at) ?? null };
}
export type ExportState = ReturnType<typeof normalizeExport>;
export function normalizeDeletion(v: unknown): Omit<DataState, "exportState" | "exportExpiresAt"> {
  const outer = row(v); const r = row(outer.request);
  return { deletionState: str(r.state) ?? null, deletionScheduledFor: str(r.scheduledFor) ?? null,
    gracePeriodDays: typeof outer.gracePeriodDays === "number" ? outer.gracePeriodDays : null };
}

export type DeletionState = ReturnType<typeof normalizeDeletion>;

// --- Legal, status, support --------------------------------------------------
// fd79f336 register-legal-policy-routes.ts: GET /v1/legal/policies
// {documents:[{documentId,effectiveVersion,versions:[versionSummary]}]};
// detail adds summary + sections [{heading,paragraphs}] — plain text,
// rendered as text, never an HTML sink. Drafts are drafts: effectiveVersion
// null means nothing is in force, and the UI says so.
export interface PolicyDoc { documentId: string; effectiveVersion: string | null; title: string; status: string; version: string }
export function normalizePolicies(v: unknown): PolicyDoc[] {
  // The handler answers {documents:[...]} and nothing else (citation
  // above), so a top level that is not that object, or a documents that
  // is not an array, is a malformed 200 -- the same honest shape error
  // as a duplicate id, never an empty list a person would read as "no
  // policies" (contract.ts: a failed read is never an empty). row()
  // already maps null, arrays and non-objects to {}, whose documents is
  // undefined. A valid empty documents array still passes as empty.
  const documents = row(v).documents;
  if (!Array.isArray(documents)) return requireShape<PolicyDoc[]>(null, "the policy texts");
  const docs = rows(documents).flatMap((d) => {
    const documentId = str(d.documentId); if (!documentId) return [];
    const versions = rows(d.versions);
    const latest = versions[versions.length - 1] ?? {};
    return [{ documentId, effectiveVersion: str(d.effectiveVersion) ?? null,
      title: str(latest.title) ?? documentId, status: str(latest.status) ?? "", version: str(latest.version) ?? "" }];
  });
  return requireUniquePolicies(docs);
}
/**
 * One row per document, or an honest unreadable list. The server builds
 * this list from a Set of documentIds and the detail route is addressed
 * by documentId alone (register-legal-policy-routes.ts), so two rows with
 * the same id can never be two distinct documents a person could open
 * separately -- the response is malformed. Refuse the whole list rather
 * than pick a row to keep: the duplicates could disagree on title or on
 * what is in force, and silently dropping one could hide that, while
 * rendering both would collide on the keyed list and the title record.
 * Exact ids only: the normaliser does not trim or fold ids, so ids that
 * differ at all are different keys and different detail addresses.
 * The normaliser itself applies it, so every policies read gets it --
 * the families api below, the public legal api, and any future caller
 * hand-composing a fetch with normalizePolicies alike. There is no
 * exported raw list to take by skipping a guarded read.
 */
export function requireUniquePolicies(docs: PolicyDoc[]): PolicyDoc[] {
  const unique = new Set(docs.map((d) => d.documentId)).size === docs.length;
  return requireShape(unique ? docs : null, "the policy texts");
}
export interface PolicyText {
  version: string; status: string; summary: string;
  sections: Array<{ heading: string; paragraphs: string[] }>;
}
export function normalizePolicyText(v: unknown): PolicyText | null {
  const versions = rows(row(v).versions);
  const latest = versions[versions.length - 1];
  if (!latest) return null;
  // The text read is the LATEST version's, which is not always the one in
  // force — it carries its own version and status so the UI can say so.
  return { version: str(latest.version) ?? "", status: str(latest.status) ?? "",
    summary: str(latest.summary) ?? "",
    sections: rows(latest.sections).map((s) => ({ heading: str(s.heading) ?? "", paragraphs: strings(s.paragraphs) })) };
}
// fd79f336 domains/system/status.ts PublicStatus + support/service.ts
// contact()/list()/caseView.
export interface ServiceStatus { status: string; checkedAt: string; commit: string | null; components: Array<{ name: string; state: string }> }
export function normalizeStatus(v: unknown): ServiceStatus | null {
  const r = row(v); if (!str(r.status)) return null;
  return { status: r.status as string, checkedAt: str(r.checkedAt) ?? "",
    commit: str(row(r.release).commit) ?? null,
    components: rows(r.components).flatMap((c) => str(c.name) ? [{ name: c.name as string, state: str(c.state) ?? "unknown" }] : []) };
}
export interface SupportCase { reference: string; subject: string; state: string; createdAt: string }
export function normalizeSupport(v: unknown): { cases: SupportCase[]; email: string | null } {
  const r = row(v);
  return { email: str(r.supportEmail) ?? null,
    cases: rows(r.items).flatMap((c) => str(c.reference)
      ? [{ reference: c.reference as string, subject: str(c.subject) ?? "", state: str(c.state) ?? "", createdAt: str(c.createdAt) ?? "" }] : []) };
}

// --- API ---------------------------------------------------------------------
export function createFamiliesApi(session: SessionLike) {
  const get = (p: string) => session.authedJson<unknown>(p);
  const patch = (p: string, body: unknown) =>
    session.authedFetch(p, { method: "PATCH", body: JSON.stringify(body) });
  // Versioned patches retry once against a fresh version (api.ts): the core
  // settings page holds its own copies of appearance and notification
  // preferences, so this copy is stale the moment a theme or a per-type
  // switch saves — and vice versa, which is why api.ts retries too.
  const versioned = (
    path: string, body: Record<string, unknown>, version: number | null,
    key: "expectedVersion" | "version", fresh: (v: unknown) => number | null,
  ) => withVersionConflictRetry(version,
    (v) => patch(path, v === undefined ? body : { ...body, [key]: v }),
    async () => fresh(await get(path)));
  const likes = (v: unknown) => {
    const value = row(v).publicLikes;
    return requireShape(isBool(value) ? value : null, "your public-likes choice");
  };
  return {
    preferences: async () => normalizePreferences(await get("/v1/accounts/me/app-preferences")),
    patchPreference: async (key: AppPreferenceKey, value: boolean | string) =>
      normalizePreferences(await patch("/v1/accounts/me/app-preferences", preferencePatch(key, value))),
    publicLikes: async () => likes(await get("/v1/accounts/me/privacy")),
    patchPublicLikes: async (publicLikes: boolean) =>
      likes(await patch("/v1/accounts/me/privacy", { publicLikes })),
    messagingPrivacy: async () =>
      requireShape(normalizeMessagingPrivacy(await get("/v1/messaging/privacy")), "your chat privacy"),
    patchMessagingPrivacy: async (body: Record<string, unknown>, version: number | null) =>
      requireShape(normalizeMessagingPrivacy(await versioned("/v1/messaging/privacy", body, version,
        "version", (v) => normalizeMessagingPrivacy(v)?.version ?? null)), "your chat privacy"),
    focus: async () => requireShape(normalizeFocus(await get("/v1/presence/focus")), "your Focus"),
    patchFocus: async (body: { invisible?: boolean; idlePinned?: boolean }) =>
      requireShape(normalizeFocus(await patch("/v1/presence/focus", body)), "your Focus"),
    delivery: async () => normalizeDelivery(await get("/v1/accounts/me/notification-preferences")),
    patchDelivery: async (body: Record<string, unknown>, version: number | null) =>
      normalizeDelivery(await versioned("/v1/accounts/me/notification-preferences", body, version,
        "expectedVersion", (v) => normalizeDelivery(v).version)),
    accessibility: async () =>
      requireShape(normalizeAccessibility(await get("/v1/accounts/me/appearance")), "your accessibility choices"),
    patchAccessibility: async (body: Record<string, boolean>, version: number | null) =>
      requireShape(normalizeAccessibility(await versioned("/v1/accounts/me/appearance", body, version,
        "expectedVersion", (v) => normalizeAccessibility(v)?.version ?? null)), "your accessibility choices"),
    exportState: async () => normalizeExport(await get("/v1/account/data-exports/current")),
    deletionState: async () => normalizeDeletion(await get("/v1/account/deletion-requests/current")),
    policies: async () => normalizePolicies(await get("/v1/legal/policies")),
    policyText: async (id: string) =>
      requireShape(normalizePolicyText(await get(`/v1/legal/policies/${enc(id)}`)), "that policy"),
    status: async () => requireShape(normalizeStatus(await get("/v1/status")), "the service status"),
    support: async () => normalizeSupport(await get("/v1/support/cases")),
  };
}
export type FamiliesApi = ReturnType<typeof createFamiliesApi>;
