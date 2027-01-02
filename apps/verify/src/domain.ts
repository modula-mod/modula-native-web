// Verification review domain — plain TypeScript, no Svelte and no network,
// so node:test covers the state machine, the response parsers, the session
// clock and the error copy directly.
//
// Contract source (read live 2026-12-16, not invented here): server draft
// PR modula-mod/modula-latest#550 at b44a2cff —
//   services/greenfield-api/src/premium/routes.ts (the three
//     /v1/admin/verification/applications routes, their enums and schemas)
//   services/greenfield-api/src/premium/verification-service.ts
//     (TRANSITIONS, presentReviewApplication, the queue projection, the
//     history projection, reason/revision rules)
//   services/greenfield-api/src/auth/step-up/policy.ts
//     (verification_review: recent strong authentication, 15 minutes)
//
// The server is the authority on every rule below. This file mirrors it so
// the console only ever offers a decision the server could accept, and so a
// response that does not match the contract is refused rather than rendered.

import { ApiError } from "../../../packages/api-client/src/client";

export const VERIFICATION_STATES = [
  "pending",
  "under_review",
  "verified",
  "paused",
  "denied",
  "revoked",
] as const;
export type VerificationState = (typeof VERIFICATION_STATES)[number];

export const REVIEW_ACTIONS = [
  "start_review",
  "approve",
  "deny",
  "pause",
  "resume",
  "reopen",
  "revoke",
] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

/** Exactly the server's TRANSITIONS table. Denied and revoked are terminal:
 *  appeals are out of v1, so nothing here can bring them back. */
export const TRANSITIONS: Record<VerificationState, Partial<Record<ReviewAction, VerificationState>>> = {
  pending: { start_review: "under_review", deny: "denied" },
  under_review: { approve: "verified", deny: "denied", pause: "paused" },
  verified: { pause: "paused", revoke: "revoked" },
  paused: { resume: "verified", reopen: "under_review", revoke: "revoked" },
  denied: {},
  revoked: {},
};

export function actionsFor(state: VerificationState): ReviewAction[] {
  return REVIEW_ACTIONS.filter((action) => TRANSITIONS[state][action] !== undefined);
}

export function nextState(state: VerificationState, action: ReviewAction): VerificationState | null {
  return TRANSITIONS[state][action] ?? null;
}

/** The one state an action lands in, wherever it was allowed from.
 *  Derived from TRANSITIONS so it cannot drift from the server's table;
 *  if a future table ever gave an action two landings, this refuses to
 *  guess which one a decision result should name. */
export function transitionTarget(action: ReviewAction): VerificationState {
  const targets = new Set(
    Object.values(TRANSITIONS)
      .map((transitions) => transitions[action])
      .filter((target): target is VerificationState => target !== undefined),
  );
  const [target] = targets;
  if (!target || targets.size !== 1) {
    throw new Error(`Review action ${action} has no single target state.`);
  }
  return target;
}

export const STATE_LABELS: Record<VerificationState, string> = {
  pending: "Pending",
  under_review: "Under review",
  verified: "Verified",
  paused: "Paused",
  denied: "Denied",
  revoked: "Revoked",
};

/** Empty-queue copy for the page actually answered. Cursor pagination can
 *  legitimately return an empty later page after its last application
 *  leaves the filter, while earlier pages still hold applications, so only
 *  the first page may say there are none at all. */
export function queueEmptyMessage(filter: VerificationState | "all", pageIndex: number): string {
  const kind = filter === "all" ? "" : `${STATE_LABELS[filter].toLowerCase()} `;
  if (pageIndex > 0) {
    return `No ${kind}applications on this page. Earlier pages may still have some — use Previous to check. That is the server's answer for this page, not a placeholder.`;
  }
  return `No ${kind}applications. That is the server's answer, not a placeholder.`;
}

/** Verification types the server accepts today (VERIFICATION_TYPES). An
 *  unknown future type still displays, humanised, rather than blank. */
const TYPE_LABELS: Record<string, string> = {
  person: "Person",
  notable_person: "Notable person",
  organization: "Organisation",
  public_body: "Public body",
  official_module_developer: "Official module developer",
};

export function typeLabel(type: string): string {
  // Own keys only: the parsers deliberately accept unknown future type,
  // event and state strings, and a plain lookup would hand back inherited
  // Object members (a function for "constructor" or "toString", an object
  // for "__proto__") to render instead of the humanised unknown label.
  const known = Object.hasOwn(TYPE_LABELS, type) ? TYPE_LABELS[type] : undefined;
  if (known) return known;
  const words = type.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Unknown type";
}

export function displayHandle(handle: string): string {
  return `@${handle.replace(/^@+/, "")}`;
}

export interface ActionMeta {
  /** Button text. Resume says what it grants, because "resume" alone hides
   *  that it makes the identity verified again. */
  label: string;
  confirmLabel: string;
  /** Plain consequence shown before the reviewer confirms. */
  consequence: string;
  reasonRequired: boolean;
  tone: "primary" | "neutral" | "danger";
  /** Only a decision that ends verified can carry a re-verification date. */
  allowsReverificationDate: boolean;
}

export const ACTION_META: Record<ReviewAction, ActionMeta> = {
  start_review: {
    label: "Start review",
    confirmLabel: "Confirm — start review",
    consequence:
      "Moves this application to under review. An application must be under review before it can be approved; nothing is granted by starting.",
    reasonRequired: false,
    tone: "primary",
    allowsReverificationDate: false,
  },
  approve: {
    label: "Approve verification",
    confirmLabel: "Confirm — approve verification",
    consequence:
      "Grants verification from the applicant's statement alone. No documents or evidence were collected or checked.",
    reasonRequired: false,
    tone: "primary",
    allowsReverificationDate: true,
  },
  deny: {
    label: "Deny",
    confirmLabel: "Confirm — deny",
    consequence:
      "Denies this application. Denied is terminal in this console: appeals are not part of v1, so this cannot be undone here.",
    reasonRequired: true,
    tone: "danger",
    allowsReverificationDate: false,
  },
  pause: {
    label: "Pause",
    confirmLabel: "Confirm — pause",
    consequence:
      "Pauses this application. The identity is not verified while paused; a reviewer can later resume, reopen or revoke it.",
    reasonRequired: true,
    tone: "neutral",
    allowsReverificationDate: false,
  },
  resume: {
    label: "Resume — grants verification",
    confirmLabel: "Confirm — resume and grant verification",
    consequence:
      "Grants verification again, immediately, from the statement on file. No documents or evidence were collected or checked. If you want another look first, reopen instead.",
    reasonRequired: false,
    tone: "primary",
    allowsReverificationDate: true,
  },
  reopen: {
    label: "Reopen for review",
    confirmLabel: "Confirm — reopen for review",
    consequence:
      "Returns this application to under review. The identity stays unverified until a reviewer approves it again.",
    reasonRequired: false,
    tone: "neutral",
    allowsReverificationDate: false,
  },
  revoke: {
    label: "Revoke verification",
    confirmLabel: "Confirm — revoke verification",
    consequence:
      "Revokes verification. Revoked is terminal in this console: appeals are not part of v1, so this cannot be undone here.",
    reasonRequired: true,
    tone: "danger",
    allowsReverificationDate: false,
  },
};

export const REASON_MAX_LENGTH = 1000;
export const QUEUE_PAGE_SIZE = 25;

/** Why a decision cannot be sent yet, or null when it can. Mirrors the
 *  server: the action must be allowed from the state, deny/pause/revoke
 *  need a reason, a reason is at most 1000 characters, and a supplied
 *  re-verification date must be a real future timestamp. */
export function transitionProblem(input: {
  state: VerificationState;
  action: ReviewAction;
  reason: string;
  reverificationDueAt?: string | null;
  selfApplication: boolean;
  selfReviewConfirmed: boolean;
  now?: number;
}): string | null {
  if (!nextState(input.state, input.action)) {
    return `${ACTION_META[input.action].label} is not available for an application that is ${STATE_LABELS[input.state].toLowerCase()}. Reload the application and choose again.`;
  }
  const reason = input.reason.trim();
  if (ACTION_META[input.action].reasonRequired && !reason) {
    return "A reason is required for this decision. It is stored with the application and its history.";
  }
  if (reason.length > REASON_MAX_LENGTH) {
    return `The reason is too long: ${reason.length} of ${REASON_MAX_LENGTH} characters.`;
  }
  if (input.reverificationDueAt) {
    if (!ACTION_META[input.action].allowsReverificationDate) {
      return "A re-verification date can only be set when verification is granted.";
    }
    const due = Date.parse(input.reverificationDueAt);
    if (!Number.isFinite(due)) return "That re-verification date is not a real date.";
    if (due <= (input.now ?? Date.now())) return "The re-verification date must be in the future.";
  }
  if (input.selfApplication && !input.selfReviewConfirmed) {
    return "This is your own application. Tick the self-review confirmation before deciding it.";
  }
  return null;
}

/** The strict body the server accepts — action, expectedRevision, and only
 *  the optional fields that carry a value. Unknown fields are a 400 there,
 *  so nothing else is ever added. */
export function buildTransitionBody(input: {
  action: ReviewAction;
  expectedRevision: number;
  reason: string;
  reverificationDueAt?: string | null;
}): { action: ReviewAction; expectedRevision: number; reason?: string; reverificationDueAt?: string } {
  const body: { action: ReviewAction; expectedRevision: number; reason?: string; reverificationDueAt?: string } = {
    action: input.action,
    expectedRevision: input.expectedRevision,
  };
  const reason = input.reason.trim();
  if (reason) body.reason = reason;
  if (input.reverificationDueAt && ACTION_META[input.action].allowsReverificationDate) {
    body.reverificationDueAt = new Date(input.reverificationDueAt).toISOString();
  }
  return body;
}

// --- Session clock ---------------------------------------------------------
// Short on purpose. The access token is refreshed in memory so a reviewer
// can keep reading, but the console itself ends after 10 idle minutes or
// 60 minutes from sign-in, whichever comes first. Decisions are stricter
// still: the server wants authentication within the last 15 minutes.

export const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
export const ABSOLUTE_TIMEOUT_MS = 60 * 60 * 1000;
export const DECISION_WINDOW_MS = 15 * 60 * 1000;

export interface SessionClock {
  signedInAt: number;
  lastActivityAt: number;
  recentAuthenticationAt: number | null;
}

export function sessionExpiry(clock: SessionClock, now: number): "idle" | "absolute" | null {
  if (now - clock.signedInAt >= ABSOLUTE_TIMEOUT_MS) return "absolute";
  if (now - clock.lastActivityAt >= IDLE_TIMEOUT_MS) return "idle";
  return null;
}

/** Milliseconds of the server's 15-minute decision window left, by this
 *  browser's clock. The server's own answer always wins — this only tells
 *  the reviewer what to expect. */
export function decisionWindowRemainingMs(clock: SessionClock, now: number): number {
  if (clock.recentAuthenticationAt === null || now < clock.recentAuthenticationAt) return 0;
  return Math.max(0, DECISION_WINDOW_MS - (now - clock.recentAuthenticationAt));
}

/** The one warning a cleared console owes a reviewer whose decision
 *  outcome was never established, however the session ended — the
 *  console clock, a server answer that wipes the session while an
 *  ambiguous decision is being re-read, or the reviewer signing out
 *  mid-decision. The transition may have been applied, so this never
 *  claims it was not applied, that nothing changed, or that it
 *  succeeded — only a re-read after signing in again establishes the
 *  truth. Review access is named because a 403 may be why it ended. */
const DECISION_UNSETTLED_AT_SESSION_END =
  "The session ended before a decision outcome could be established, so whether the decision was applied is unknown. " +
  "Sign in again with verification review access and check the application's latest state and history before deciding anything. " +
  "Do not simply confirm it again.";

export function sessionExpiryMessage(
  reason: "idle" | "absolute",
  decisionOutcomeUnsettled = false,
): string {
  const ended =
    reason === "idle"
      ? "Signed out after 10 minutes without activity. Everything the console held has been cleared; sign in again to continue."
      : "Signed out at the end of the 60-minute console session. Everything the console held has been cleared; sign in again to continue.";
  return decisionOutcomeUnsettled ? `${ended} ${DECISION_UNSETTLED_AT_SESSION_END}` : ended;
}

// --- Contract shapes and parsers -------------------------------------------
// Parsers copy only the fields in the contract. Anything else a response
// might one day carry — an email, an account id — is dropped here, so it
// can never be rendered, logged or kept by accident.

export interface QueueApplication {
  applicationId: string;
  handle: string;
  type: string;
  state: VerificationState;
  revision: number;
  createdAt: string;
  updatedAt: string;
  selfApplication: boolean;
}

export interface QueuePage {
  applications: QueueApplication[];
  nextCursor: string | null;
}

export interface ApplicationDetail extends QueueApplication {
  statement: string | null;
  reviewReason: string | null;
  reverificationDueAt: string | null;
  documentCollectionEnabled: boolean;
}

export interface HistoryEvent {
  eventId: string;
  type: string;
  fromState: string | null;
  toState: string;
  reason: string | null;
  createdAt: string;
}

export interface ApplicationView {
  application: ApplicationDetail;
  history: HistoryEvent[];
}

export class ContractError extends Error {
  constructor(what: string) {
    // No claim about what changed: for a decision result, an unreadable
    // 200 very likely means the decision WAS applied. The transition
    // classifier below says outcome unknown; a read simply reloads.
    super(`modula returned ${what} this console could not read.`);
    this.name = "ContractError";
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : undefined;
}

function timestamp(value: unknown): string | null {
  const raw = text(value);
  return raw !== null && Number.isFinite(Date.parse(raw)) ? raw : null;
}

function state(value: unknown): VerificationState | null {
  return typeof value === "string" && (VERIFICATION_STATES as readonly string[]).includes(value)
    ? (value as VerificationState)
    : null;
}

function revision(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

/** The screen keys its queue by applicationId and its history by
 *  eventId, so a repeated id is not a renderable answer — and the
 *  reviewer could not tell which copy is real. Refuse it here, where
 *  the honest contract message comes from, not in the renderer. */
function hasDuplicateIds(ids: string[]): boolean {
  return new Set(ids).size !== ids.length;
}

function parseQueueApplication(value: unknown): QueueApplication | null {
  const row = record(value);
  if (!row) return null;
  const applicationId = text(row.applicationId);
  const handle = text(row.handle);
  const type = text(row.type);
  const parsedState = state(row.state);
  const parsedRevision = revision(row.revision);
  const createdAt = timestamp(row.createdAt);
  const updatedAt = timestamp(row.updatedAt);
  if (!applicationId || !handle || !type || !parsedState || parsedRevision === null || !createdAt || !updatedAt) {
    return null;
  }
  if (typeof row.selfApplication !== "boolean") return null;
  return {
    applicationId,
    handle,
    type,
    state: parsedState,
    revision: parsedRevision,
    createdAt,
    updatedAt,
    selfApplication: row.selfApplication,
  };
}

export function parseQueuePage(value: unknown): QueuePage {
  const page = record(value);
  if (!page || !Array.isArray(page.applications)) throw new ContractError("a queue");
  const applications = page.applications.map(parseQueueApplication);
  if (applications.some((item) => item === null)) throw new ContractError("a queue");
  if (hasDuplicateIds((applications as QueueApplication[]).map((item) => item.applicationId))) {
    throw new ContractError("a queue");
  }
  const nextCursor = nullableText(page.nextCursor);
  if (nextCursor === undefined || (nextCursor !== null && !/^[A-Za-z0-9_-]+$/.test(nextCursor))) {
    throw new ContractError("a queue");
  }
  return { applications: applications as QueueApplication[], nextCursor };
}

export function parseApplicationDetail(value: unknown): ApplicationDetail {
  const base = parseQueueApplication(value);
  const row = record(value);
  if (!base || !row) throw new ContractError("an application");
  const statement = nullableText(row.statement);
  const reviewReason = nullableText(row.reviewReason);
  const reverificationDueAt = row.reverificationDueAt === null || row.reverificationDueAt === undefined
    ? null
    : timestamp(row.reverificationDueAt);
  const documents = record(row.documentCollection);
  if (statement === undefined || reviewReason === undefined) throw new ContractError("an application");
  if (row.reverificationDueAt != null && reverificationDueAt === null) throw new ContractError("an application");
  if (!documents || typeof documents.enabled !== "boolean") throw new ContractError("an application");
  return {
    ...base,
    statement,
    reviewReason,
    reverificationDueAt,
    documentCollectionEnabled: documents.enabled,
  };
}

function parseHistoryEvent(value: unknown): HistoryEvent | null {
  const row = record(value);
  if (!row) return null;
  const eventId = text(row.eventId);
  const type = text(row.type);
  const fromState = nullableText(row.fromState);
  const toState = text(row.toState);
  const reason = nullableText(row.reason);
  const createdAt = timestamp(row.createdAt);
  if (!eventId || !type || fromState === undefined || !toState || reason === undefined || !createdAt) return null;
  return { eventId, type, fromState, toState, reason, createdAt };
}

export function parseApplicationView(value: unknown): ApplicationView {
  const view = record(value);
  if (!view || !Array.isArray(view.history)) throw new ContractError("an application");
  const history = view.history.map(parseHistoryEvent);
  if (history.some((event) => event === null)) throw new ContractError("an application history");
  if (hasDuplicateIds((history as HistoryEvent[]).map((event) => event.eventId))) {
    throw new ContractError("an application history");
  }
  return { application: parseApplicationDetail(view.application), history: history as HistoryEvent[] };
}

export function parseTransitionResult(value: unknown): ApplicationDetail {
  const result = record(value);
  if (!result) throw new ContractError("a decision result");
  return parseApplicationDetail(result.application);
}

/** History event types as a reviewer reads them. Appeal events can appear
 *  even though appeals cannot be decided in v1, so they are named honestly
 *  rather than hidden. */
export function historyLabel(type: string): string {
  const known: Record<string, string> = {
    application_created: "Application submitted",
    review_start_review: "Review started",
    review_approve: "Approved",
    review_deny: "Denied",
    review_pause: "Paused",
    review_resume: "Resumed — verification granted",
    review_reopen: "Reopened for review",
    review_revoke: "Verification revoked",
    appeal_created: "Appeal submitted",
    appeal_start_review: "Appeal review started",
    appeal_accept: "Appeal accepted",
    appeal_deny: "Appeal denied",
  };
  return Object.hasOwn(known, type) ? known[type] : typeLabel(type);
}

export function stateName(value: string | null): string {
  if (value === null) return "—";
  return state(value) ? STATE_LABELS[value as VerificationState] : typeLabel(value);
}

// --- Errors -----------------------------------------------------------------

export type VerifyErrorKind =
  | "step-up"
  | "forbidden"
  | "unauthenticated"
  | "conflict"
  | "not-found"
  | "validation"
  | "rate-limited"
  | "method-unavailable"
  | "invalid-credentials"
  | "network"
  | "server"
  | "contract"
  | "unknown";

export interface VerifyError {
  kind: VerifyErrorKind;
  message: string;
  /** True when the console must drop the session and every application it
   *  holds, not just show a message. */
  wipesSession: boolean;
}

/** A short, plain server validation message is safe to show a reviewer;
 *  anything longer or structured is replaced with our own copy. */
function plainServerMessage(message: string): string | null {
  const trimmed = message.trim();
  if (trimmed.length < 2 || trimmed.length > 160) return null;
  if (trimmed.includes("{") || trimmed.includes("<") || trimmed.includes("\n")) return null;
  return trimmed;
}

export function classifyError(error: unknown): VerifyError {
  if (error instanceof ContractError) {
    return { kind: "contract", message: error.message, wipesSession: false };
  }
  if (!(error instanceof ApiError)) {
    return { kind: "unknown", message: "Something went wrong. Try again.", wipesSession: false };
  }
  // Step-up first: it is also a 401, but the session is alive — only the
  // decision needs fresher authentication.
  if (error.code === "STEP_UP_REQUIRED") {
    return {
      kind: "step-up",
      message:
        "Decisions need authentication within the last 15 minutes, and that window has closed. Nothing was changed.",
      wipesSession: false,
    };
  }
  // A wrong authenticator code and an account with no authenticator are
  // both 401s on the server, and neither ends the session.
  if (error.code === "AUTH_METHOD_UNAVAILABLE") {
    return {
      kind: "method-unavailable",
      message: "Set up an authenticator app in your account security settings before making a decision.",
      wipesSession: false,
    };
  }
  if (error.code === "INVALID_CREDENTIALS") {
    return {
      kind: "invalid-credentials",
      message: "That code didn't work. Check your authenticator app and try a fresh code.",
      wipesSession: false,
    };
  }
  if (error.status === 403 || error.code === "FORBIDDEN") {
    return {
      kind: "forbidden",
      message:
        "This account does not have verification review access. The server decides that, not this page, and the console has been cleared.",
      wipesSession: true,
    };
  }
  if (error.status === 401 || error.code === "UNAUTHENTICATED" || error.code === "SESSION_EXPIRED") {
    return {
      kind: "unauthenticated",
      message: "Your session ended. Everything the console held has been cleared; sign in again to continue.",
      wipesSession: true,
    };
  }
  if (error.status === 409 || error.code === "CONFLICT") {
    return {
      kind: "conflict",
      message:
        "This application changed since you read it, or that decision is no longer available, so nothing was applied.",
      wipesSession: false,
    };
  }
  if (error.status === 404 || error.code === "NOT_FOUND") {
    return {
      kind: "not-found",
      message: "That application could not be found.",
      wipesSession: false,
    };
  }
  if (error.isRateLimited) {
    const seconds = error.retryAfterSeconds;
    return {
      kind: "rate-limited",
      message: seconds !== undefined
        ? `Too many attempts. Try again in ${Math.max(1, seconds)} seconds.`
        : "Too many attempts. Wait a few minutes and try again.",
      wipesSession: false,
    };
  }
  if (error.code === "NETWORK_ERROR") {
    return {
      kind: "network",
      message: "We couldn't reach modula. Check your connection and try again.",
      wipesSession: false,
    };
  }
  if (error.code === "VALIDATION_FAILED" || error.status === 400) {
    return {
      kind: "validation",
      message: plainServerMessage(error.message) ?? "modula could not accept that. Check the decision and try again.",
      wipesSession: false,
    };
  }
  if (error.status >= 500) {
    return {
      kind: "server",
      message: "modula could not complete that just now. Try again shortly.",
      wipesSession: false,
    };
  }
  return { kind: "unknown", message: "Something went wrong. Try again.", wipesSession: false };
}

/** A decision failure, with the one fact classifyError cannot know:
 *  whether the server definitively refused it. Only the known 4xx
 *  answers prove nothing was applied — step-up, forbidden, a server
 *  unauthenticated, conflict, not found, validation, rate limited and
 *  the step-up credential answers. The console's own clock is not one
 *  of them: SESSION_EXPIRED can mean the transition was applied while
 *  the idle or absolute limit passed in flight and the answer was
 *  refused unread, so it is outcome unknown with the screen cleared.
 *  A network failure, a 5xx, an unknown
 *  answer, or a decision result this console could not read (a 200 whose
 *  body failed the contract, where the decision very likely WAS applied)
 *  are outcome unknown: the screen must reload the application and its
 *  history to establish the truth, and must never tell the reviewer
 *  nothing changed or invite them to simply confirm again. */
export interface TransitionError extends VerifyError {
  outcomeUnknown: boolean;
}

const DEFINITIVELY_REFUSED: ReadonlySet<VerifyErrorKind> = new Set([
  "step-up",
  "forbidden",
  "unauthenticated",
  "conflict",
  "not-found",
  "validation",
  "rate-limited",
  "method-unavailable",
  "invalid-credentials",
]);

export function classifyTransitionError(error: unknown): TransitionError {
  const classified = classifyError(error);
  // Only the console clock raises SESSION_EXPIRED, and it can raise it
  // after the server applied the transition — or, over-cautiously, when
  // a pre-send refresh outlived the clock and nothing was sent at all.
  // Either way the outcome is unestablished, never "not applied", and
  // the session still wipes exactly as classifyError said.
  if (error instanceof ApiError && error.code === "SESSION_EXPIRED") {
    return {
      ...classified,
      outcomeUnknown: true,
      message:
        "Your console session ended. Everything the console held has been cleared. " +
        DECISION_UNSETTLED_AT_SESSION_END,
    };
  }
  if (DEFINITIVELY_REFUSED.has(classified.kind)) {
    return { ...classified, outcomeUnknown: false };
  }
  const cause =
    classified.kind === "contract"
      ? "modula answered, but this console could not read the decision result"
      : classified.kind === "network"
        ? "The connection failed while the decision was being sent"
        : classified.kind === "server"
          ? "modula could not complete that just now"
          : "Something went wrong while the decision was being sent";
  return {
    ...classified,
    outcomeUnknown: true,
    message:
      `${cause}, so whether the decision was applied is unknown. ` +
      "Do not simply confirm it again — check the application's latest state and history first.",
  };
}

/** An error that is NOT the transition's own answer — a queue or detail
 *  read, a step-up — classified with the one fact only the screen knows:
 *  whether a decision outcome is still unsettled. That distinction is
 *  the whole point. A server 401 or 403 answering the transition itself
 *  definitively refused it (classifyTransitionError, unchanged), but
 *  the same answer to the reload meant to establish an ambiguous
 *  decision's truth proves nothing about that decision: it may already
 *  have been applied. So a wiping error under an unsettled decision
 *  clears the session exactly as classifyError said and carries the
 *  unknown-outcome warning onto the cleared screen; the console clock
 *  keeps its existing copy. With no decision unsettled, and for every
 *  non-wiping error, this is classifyError untouched — a plain read
 *  never gains decision wording, and a failed reload is never warned
 *  about twice. */
export function classifyConsoleError(
  error: unknown,
  decisionOutcomeUnsettled = false,
): VerifyError {
  const classified = classifyError(error);
  if (!classified.wipesSession || !decisionOutcomeUnsettled) return classified;
  if (error instanceof ApiError && error.code === "SESSION_EXPIRED") {
    return classifyTransitionError(error);
  }
  return {
    ...classified,
    message: `${classified.message} ${DECISION_UNSETTLED_AT_SESSION_END}`,
  };
}

/** Manual sign-out copy. `revocationConfirmed` is null while the server
 *  revocation is still in flight, then what it proved. Signing out
 *  mid-decision — the decision sent, or its ambiguous outcome still
 *  being re-read — settles nothing: the transition may have been
 *  applied and its late answer paints nothing on the cleared screen.
 *  The warning is therefore in the copy from the first moment, not
 *  only once revocation answers, and the final copy keeps it beside
 *  the revocation outcome instead of replacing it. An ordinary
 *  sign-out, with no decision unsettled, stays exactly as plain as it
 *  was. */
export function signOutMessage(
  revocationConfirmed: boolean | null,
  decisionOutcomeUnsettled = false,
): string {
  const signedOut =
    revocationConfirmed === null
      ? "Signed out here. Everything the console held has been cleared."
      : revocationConfirmed
        ? "Signed out. The console held nothing back."
        : "Signed out here. Server revocation could not be confirmed, so that session ends at its own expiry.";
  return decisionOutcomeUnsettled
    ? `${signedOut} ${DECISION_UNSETTLED_AT_SESSION_END}`
    : signedOut;
}

/** The decision-outcome flag and its sequence, extracted from the
 *  component so the suite drives the exact transitions App.svelte
 *  calls instead of reading its source. The component still owns the
 *  screen, its other sequences and when each of these is called;
 *  this owns only whether a sent decision's outcome is established,
 *  and the copy every session ending owes that fact.
 *
 *  Unsettled from the moment a decision is sent until its outcome is
 *  known: a readable success or a definitive refusal settles it at
 *  once, an ambiguous failure keeps it unsettled through the reload
 *  meant to establish the truth, and finishing that decision ends
 *  the window either way. A sequence guards it throughout, so a late
 *  answer from a decision a clear has already superseded can neither
 *  settle nor finish the decision that replaced it. */
export class DecisionOutcomeTracker {
  private sequence = 0;
  private unsettled = false;

  /** A decision is being sent; the sequence names it until it finishes. */
  begin(): number {
    this.sequence += 1;
    this.unsettled = true;
    return this.sequence;
  }

  /** A readable success settles the outcome before any reload, so a
   *  session ending while re-reading never relabels it unknown. */
  succeeded(sequence: number): void {
    if (sequence === this.sequence) this.unsettled = false;
  }

  /** The transition's own answer. A definitive refusal settles it; an
   *  ambiguous failure stays unsettled through the reload that follows. */
  transitionError(sequence: number, error: unknown): TransitionError {
    const classified = classifyTransitionError(error);
    if (!classified.outcomeUnknown && sequence === this.sequence) this.unsettled = false;
    return classified;
  }

  /** The decision's whole path is over. False when a clear or a newer
   *  decision superseded it, so its finally changes nothing. */
  finish(sequence: number): boolean {
    if (sequence !== this.sequence) return false;
    this.unsettled = false;
    return true;
  }

  /** The screen was cleared: nothing unsettled carries into what
   *  replaces it, and the old sequence can never act again. */
  clear(): void {
    this.sequence += 1;
    this.unsettled = false;
  }

  /** An error that is not the transition's own answer, with the flag
   *  as it stands — see classifyConsoleError. */
  consoleError(error: unknown): VerifyError {
    return classifyConsoleError(error, this.unsettled);
  }

  expiryMessage(reason: "idle" | "absolute"): string {
    return sessionExpiryMessage(reason, this.unsettled);
  }

  /** Manual sign-out copy, captured before the clear resets the flag:
   *  the warning, when owed, is in the first message and kept beside
   *  either revocation outcome; an ordinary sign-out clears with an
   *  empty message and ends plain, exactly as before. */
  signOut(): { initialMessage: string; finalMessage: (revocationConfirmed: boolean) => string } {
    const unsettled = this.unsettled;
    return {
      initialMessage: unsettled ? signOutMessage(null, true) : "",
      finalMessage: (revocationConfirmed) => signOutMessage(revocationConfirmed, unsettled),
    };
  }
}

/** The screen's session sequence, extracted from the component so the
 *  suite drives the exact guard App.svelte calls instead of reading its
 *  source. The component still owns the screen, the reviewer, its other
 *  sequences and when each of these is called; this owns only which
 *  session generation is current.
 *
 *  Every async path captures the generation it started under and changes
 *  nothing if it has moved. Clearing the screen, signing in and
 *  re-authenticating each advance it first, so a late answer from a
 *  superseded session can never paint over what replaced it. */
export class SessionSequenceTracker {
  private sequence = 0;

  /** The generation a path starting now belongs to. */
  capture(): number {
    return this.sequence;
  }

  /** A new generation begins — the screen was cleared, or a sign-in or
   *  re-authentication is starting — invalidating every earlier capture,
   *  and the new generation is returned for the path that began it. */
  advance(): number {
    this.sequence += 1;
    return this.sequence;
  }

  /** Whether a captured generation is still the current one. */
  isCurrent(session: number): boolean {
    return session === this.sequence;
  }

  /** Whether a sign-out's revocation answer may still write its final
   *  copy: only while the generation captured just after the clear is
   *  current and nobody has signed in again. Someone may already be
   *  signing in again; a slow revocation must not write over their
   *  screen, let alone their session. */
  canWriteRevocation(session: number, reviewerPresent: boolean): boolean {
    return this.isCurrent(session) && !reviewerPresent;
  }
}

/** The queue and detail sequences, extracted from the component so the
 *  suite drives the exact guards App.svelte calls instead of reading
 *  its source. The component still owns the screen, the reviewer, its
 *  other sequences and when each of these is called; this owns only
 *  which queue load and which open application are current.
 *
 *  The two counters are independent, exactly as they were in the
 *  component: starting a queue load supersedes only earlier queue
 *  loads, opening an application supersedes only the detail captures
 *  taken before it, and capturing the detail advances nothing — a
 *  decision or step-up names the application it started under without
 *  invalidating it. Clearing the screen advances the queue first and
 *  then the detail, in the component's former order, so no late answer
 *  from either can paint over what replaced it, including in a finally
 *  block, where only the current sequence may clear its loading flag. */
export class QueueDetailSequenceTracker {
  private queue = 0;
  private detail = 0;

  /** A queue load is starting; earlier queue loads are superseded and
   *  the new sequence is returned for the load that began it. */
  beginQueue(): number {
    this.queue += 1;
    return this.queue;
  }

  /** Whether a queue load is still the current one. */
  isQueueCurrent(sequence: number): boolean {
    return sequence === this.queue;
  }

  /** An application is being opened; earlier detail captures are
   *  superseded and the new sequence is returned for that open. */
  beginDetail(): number {
    this.detail += 1;
    return this.detail;
  }

  /** The open application a decision or step-up starting now belongs
   *  to. Capturing advances nothing. */
  captureDetail(): number {
    return this.detail;
  }

  /** Whether a detail capture is still the current one. */
  isDetailCurrent(sequence: number): boolean {
    return sequence === this.detail;
  }

  /** The open application is gone — a decision answered not found — so
   *  its capture can never act again, while the queue is untouched. */
  invalidateDetail(): void {
    this.detail += 1;
  }

  /** The screen was cleared: the queue advances first, then the
   *  detail, exactly as the component advanced them. */
  clear(): void {
    this.queue += 1;
    this.detail += 1;
  }
}

/** The step-up and sign-in sequences, extracted from the component so
 *  the suite drives the exact guards App.svelte calls instead of
 *  reading its source. The component still owns the screen, the
 *  reviewer, authentication itself, its other sequences and when each
 *  of these is called; this owns only which step-up and which sign-in
 *  are current.
 *
 *  The two counters are independent, exactly as they were in the
 *  component, and their clears stay separate for the same reason:
 *  clearing the data invalidates only the step-up, so the
 *  different-account clear inside a re-authentication leaves the
 *  sign-in sequence alone, while clearing the screen clears the data
 *  first and only then invalidates the sign-in. A sign-in sequence
 *  guards its success, error and finally paths; a step-up sequence
 *  guards only its finally cleanup, because its success and error
 *  paths are guarded by the session, detail and reviewer checks the
 *  component already makes. */
export class StepUpSignInSequenceTracker {
  private stepUp = 0;
  private signIn = 0;

  /** A step-up is starting; earlier step-ups are superseded and the
   *  new sequence is returned for the step-up that began it. */
  beginStepUp(): number {
    this.stepUp += 1;
    return this.stepUp;
  }

  /** Whether a step-up is still the current one. */
  isStepUpCurrent(sequence: number): boolean {
    return sequence === this.stepUp;
  }

  /** The data was cleared, so a step-up started before it can never
   *  clear a newer one's flag, while the sign-in is untouched. */
  invalidateStepUp(): void {
    this.stepUp += 1;
  }

  /** A sign-in is starting; earlier sign-ins are superseded and the
   *  new sequence is returned for the sign-in that began it. */
  beginSignIn(): number {
    this.signIn += 1;
    return this.signIn;
  }

  /** Whether a sign-in is still the current one. */
  isSignInCurrent(sequence: number): boolean {
    return sequence === this.signIn;
  }

  /** The screen was cleared, after its data, so a sign-in started
   *  before it can never paint over what replaced it. */
  invalidateSignIn(): void {
    this.signIn += 1;
  }
}

/** Sign-in failures get sign-in copy, not console copy. The server gives an
 *  unverified account the same answer as a wrong password, so this does too. */
export function signInProblem(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "INVALID_CREDENTIALS") return "Email or password is incorrect.";
    if (error.code === "EMAIL_VERIFICATION_REQUIRED") {
      return "Your email isn't verified yet. Verify it in modula first, then come back.";
    }
    if (error.isRateLimited || error.code === "NETWORK_ERROR" || error.status >= 500) {
      return classifyError(error).message;
    }
    if (error.code === "VALIDATION_FAILED") return "Enter your email and password.";
  }
  if (error instanceof ContractError) return error.message;
  return "Unable to sign in. Check your connection and try again.";
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(iso),
  );
}
