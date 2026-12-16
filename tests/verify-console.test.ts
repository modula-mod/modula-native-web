// The verification review console: state machine, contract parsers, session
// clock, error copy and the memory-only client. No network — the client
// takes its fetch, and every applicant below is a test fixture that exists
// only in this file.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ApiError, type FetchFn } from "../packages/api-client/src/client";
import { VerifyClient, consoleFetch } from "../apps/verify/src/client";
import {
  ACTION_META,
  ABSOLUTE_TIMEOUT_MS,
  DECISION_WINDOW_MS,
  IDLE_TIMEOUT_MS,
  actionsFor,
  buildTransitionBody,
  classifyError,
  decisionWindowRemainingMs,
  displayHandle,
  historyLabel,
  nextState,
  parseApplicationView,
  parseQueuePage,
  sessionExpiry,
  transitionProblem,
  typeLabel,
} from "../apps/verify/src/domain";

const NOW = Date.parse("2026-12-16T10:00:00.000Z");

const queueRow = {
  applicationId: "application-fixture-1",
  handle: "fixture.person",
  type: "person",
  state: "pending",
  revision: 1,
  createdAt: "2026-12-15T09:00:00.000Z",
  updatedAt: "2026-12-15T09:00:00.000Z",
  selfApplication: false,
};

const detailRow = {
  ...queueRow,
  statement: "I am the person behind this handle.",
  reviewReason: null,
  reverificationDueAt: null,
  documentCollection: { enabled: false },
};

test("the state machine is the server's, terminal states included", () => {
  assert.deepEqual(actionsFor("pending"), ["start_review", "deny"]);
  assert.deepEqual(actionsFor("under_review"), ["approve", "deny", "pause"]);
  assert.deepEqual(actionsFor("verified"), ["pause", "revoke"]);
  assert.deepEqual(actionsFor("paused"), ["resume", "reopen", "revoke"]);
  assert.deepEqual(actionsFor("denied"), []);
  assert.deepEqual(actionsFor("revoked"), []);
  // A pending application can never be approved straight from the queue.
  assert.equal(nextState("pending", "approve"), null);
  assert.equal(nextState("paused", "resume"), "verified");
  assert.equal(nextState("paused", "reopen"), "under_review");
});

test("resume says it grants verification, and deny/pause/revoke need a reason", () => {
  assert.match(ACTION_META.resume.label, /grants verification/);
  assert.match(ACTION_META.resume.consequence, /No documents/);
  assert.match(ACTION_META.approve.consequence, /statement alone/);
  for (const action of ["deny", "pause", "revoke"] as const) {
    assert.equal(ACTION_META[action].reasonRequired, true, action);
  }
  for (const action of ["start_review", "approve", "resume", "reopen"] as const) {
    assert.equal(ACTION_META[action].reasonRequired, false, action);
  }
});

test("a decision is checked before it is sent", () => {
  const base = { state: "under_review" as const, reason: "", selfApplication: false, selfReviewConfirmed: false, now: NOW };
  assert.equal(transitionProblem({ ...base, action: "approve" }), null);
  assert.match(transitionProblem({ ...base, action: "deny" }) ?? "", /reason is required/i);
  assert.match(
    transitionProblem({ ...base, action: "deny", reason: "x".repeat(1001) }) ?? "",
    /too long/,
  );
  assert.match(transitionProblem({ ...base, state: "pending", action: "approve" }) ?? "", /not available/);
  assert.match(
    transitionProblem({ ...base, action: "approve", reverificationDueAt: "2026-12-16T09:00:00.000Z" }) ?? "",
    /future/,
  );
  assert.match(
    transitionProblem({ ...base, action: "pause", reason: "checking", reverificationDueAt: "2027-01-01T12:00:00.000Z" }) ?? "",
    /only be set when verification is granted/,
  );
  // Self-review needs its own explicit tick, every time.
  assert.match(
    transitionProblem({ ...base, action: "approve", selfApplication: true }) ?? "",
    /your own application/i,
  );
  assert.equal(
    transitionProblem({ ...base, action: "approve", selfApplication: true, selfReviewConfirmed: true }),
    null,
  );
});

test("the transition body is strict: no unknown fields, no empty optionals", () => {
  assert.deepEqual(buildTransitionBody({ action: "start_review", expectedRevision: 1, reason: "  " }), {
    action: "start_review",
    expectedRevision: 1,
  });
  assert.deepEqual(
    buildTransitionBody({
      action: "approve",
      expectedRevision: 2,
      reason: "  statement is clear  ",
      reverificationDueAt: "2027-06-01T12:00:00.000Z",
    }),
    {
      action: "approve",
      expectedRevision: 2,
      reason: "statement is clear",
      reverificationDueAt: "2027-06-01T12:00:00.000Z",
    },
  );
  // A date can never ride a decision that does not grant verification.
  assert.deepEqual(
    buildTransitionBody({ action: "revoke", expectedRevision: 3, reason: "impersonation", reverificationDueAt: "2027-06-01T12:00:00.000Z" }),
    { action: "revoke", expectedRevision: 3, reason: "impersonation" },
  );
});

test("parsers keep the contract and drop everything else", () => {
  const page = parseQueuePage({
    applications: [{ ...queueRow, email: "fixture@example.invalid", accountId: "never-shown" }],
    nextCursor: "Y3Vyc29y",
  });
  assert.deepEqual(Object.keys(page.applications[0]).sort(), Object.keys(queueRow).sort());
  assert.equal(page.nextCursor, "Y3Vyc29y");

  const view = parseApplicationView({
    application: { ...detailRow, email: "fixture@example.invalid" },
    history: [
      {
        eventId: "event-1",
        type: "application_created",
        fromState: "unverified",
        toState: "pending",
        reason: null,
        createdAt: "2026-12-15T09:00:00.000Z",
        actorId: "never-shown",
      },
    ],
  });
  assert.equal(view.application.documentCollectionEnabled, false);
  assert.equal("email" in view.application, false);
  assert.equal("actorId" in view.history[0], false);
});

test("parsers refuse a response that is not the contract", () => {
  assert.throws(() => parseQueuePage({ applications: [{ ...queueRow, state: "maybe" }], nextCursor: null }));
  assert.throws(() => parseQueuePage({ applications: [{ ...queueRow, revision: 0 }], nextCursor: null }));
  assert.throws(() => parseQueuePage({ applications: [], nextCursor: "not a cursor!" }));
  assert.throws(() => parseQueuePage({ applications: "none", nextCursor: null }));
  assert.throws(() =>
    parseApplicationView({ application: { ...detailRow, documentCollection: {} }, history: [] }),
  );
  assert.throws(() => parseApplicationView({ application: detailRow, history: [{ eventId: "x" }] }));
});

test("labels stay honest about types, handles and appeal history", () => {
  assert.equal(typeLabel("organization"), "Organisation");
  assert.equal(typeLabel("official_module_developer"), "Official module developer");
  assert.equal(typeLabel("future_type"), "Future type");
  assert.equal(displayHandle("fixture.person"), "@fixture.person");
  assert.equal(displayHandle("@fixture.person"), "@fixture.person");
  assert.equal(historyLabel("appeal_created"), "Appeal submitted");
  assert.equal(historyLabel("review_resume"), "Resumed — verification granted");
});

test("the console clock: 10 idle minutes, 60 absolute, 15 to decide", () => {
  const clock = { signedInAt: NOW, lastActivityAt: NOW, recentAuthenticationAt: NOW };
  assert.equal(sessionExpiry(clock, NOW + IDLE_TIMEOUT_MS - 1), null);
  assert.equal(sessionExpiry(clock, NOW + IDLE_TIMEOUT_MS), "idle");
  const busy = { ...clock, lastActivityAt: NOW + ABSOLUTE_TIMEOUT_MS };
  assert.equal(sessionExpiry(busy, NOW + ABSOLUTE_TIMEOUT_MS), "absolute");
  assert.equal(decisionWindowRemainingMs(clock, NOW), DECISION_WINDOW_MS);
  assert.equal(decisionWindowRemainingMs(clock, NOW + DECISION_WINDOW_MS + 5000), 0);
});

test("errors map to reviewer copy, and only session endings wipe", () => {
  const stepUp = classifyError(new ApiError(401, "STEP_UP_REQUIRED", "Recent stronger authentication required"));
  assert.equal(stepUp.kind, "step-up");
  assert.equal(stepUp.wipesSession, false);
  assert.match(stepUp.message, /15 minutes/);

  // A wrong authenticator code and a missing authenticator are 401s too.
  assert.equal(classifyError(new ApiError(401, "INVALID_CREDENTIALS", "no")).wipesSession, false);
  assert.equal(classifyError(new ApiError(401, "AUTH_METHOD_UNAVAILABLE", "no")).kind, "method-unavailable");

  const forbidden = classifyError(new ApiError(403, "FORBIDDEN", "no"));
  assert.equal(forbidden.kind, "forbidden");
  assert.equal(forbidden.wipesSession, true);
  assert.equal(classifyError(new ApiError(401, "UNAUTHENTICATED", "no")).wipesSession, true);

  const conflict = classifyError(new ApiError(409, "CONFLICT", "revision 4, expected 2"));
  assert.equal(conflict.kind, "conflict");
  assert.equal(conflict.wipesSession, false);
  assert.equal(classifyError(new ApiError(404, "NOT_FOUND", "no")).kind, "not-found");
  assert.equal(classifyError(new ApiError(0, "NETWORK_ERROR", "no")).kind, "network");
  assert.equal(classifyError(new ApiError(500, "SERVER_ERROR", "stack")).kind, "server");
  assert.match(
    classifyError(new ApiError(429, "RATE_LIMITED", "slow", { retryAfterSeconds: 30 })).message,
    /30 seconds/,
  );
  // A structured server message is never shown as-is.
  assert.doesNotMatch(classifyError(new ApiError(400, "VALIDATION_FAILED", '{"a":1}')).message, /\{/);
});

// --- The client, against a stub --------------------------------------------

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function envelope(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => ({ ok: true, data }) };
}
function failure(status: number, code: string, message = code) {
  return { ok: false, status, json: async () => ({ ok: false, error: { code, message } }) };
}

function tokens(at: number, sessionId = "session-fixture") {
  return {
    accessToken: "access-fixture",
    refreshToken: "refresh-fixture",
    sessionId,
    accessExpiresAt: new Date(at + 15 * 60 * 1000).toISOString(),
    refreshExpiresAt: new Date(at + 30 * 86_400 * 1000).toISOString(),
  };
}

function harness(handler: (call: Call) => unknown) {
  const calls: Call[] = [];
  let at = NOW;
  const fetchFn: FetchFn = async (input, init) => {
    const call: Call = {
      url: input,
      method: init?.method ?? "GET",
      headers: init?.headers ?? {},
      body: init?.body ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    if (call.url.endsWith("/v1/sessions") && call.method === "POST") return envelope(tokens(at)) as never;
    if (call.url.endsWith("/v1/accounts/me")) {
      return envelope({
        accountId: "reviewer-fixture",
        primaryHandle: "reviewer",
        status: "active",
        email: "reviewer@example.invalid",
        displayName: "Reviewer",
      }) as never;
    }
    return handler(call) as never;
  };
  const client = new VerifyClient({ fetchFn, now: () => at });
  return { client, calls, advance: (ms: number) => (at += ms), at: () => at };
}

async function signedIn(handler: (call: Call) => unknown) {
  const h = harness(handler);
  await h.client.signIn("reviewer@example.invalid", "fixture-password");
  h.calls.length = 0;
  return h;
}

test("sign-in is fresh, in memory, and keeps no email", async () => {
  const h = harness(() => failure(500, "SERVER_ERROR"));
  const reviewer = await h.client.signIn(" reviewer@example.invalid ", "fixture-password");
  assert.deepEqual(reviewer, { accountId: "reviewer-fixture", primaryHandle: "reviewer", displayName: "Reviewer" });
  assert.equal(h.calls[0].url, "https://api.modula.digital/v1/sessions");
  assert.deepEqual(h.calls[0].body, { email: "reviewer@example.invalid", password: "fixture-password" });
  assert.equal(h.calls[1].headers.Authorization, "Bearer access-fixture");
  assert.equal(h.client.signedIn, true);
  h.client.wipe();
  assert.equal(h.client.signedIn, false);
  assert.equal(h.client.account, null);
  assert.equal(h.client.sessionClock, null);
});

test("every request omits credentials, refuses cache and sends no referrer", async () => {
  let seen: RequestInit | undefined;
  const fetchFn = consoleFetch(async (_input, init) => {
    seen = init;
    return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 });
  });
  await fetchFn("https://api.modula.digital/v1/accounts/me", { method: "GET" });
  assert.equal(seen?.credentials, "omit");
  assert.equal(seen?.cache, "no-store");
  assert.equal(seen?.referrerPolicy, "no-referrer");
});

test("queue, detail and decision use exactly the review routes", async () => {
  const h = await signedIn((call) => {
    if (call.url.includes("/transitions")) return envelope({ application: { ...detailRow, state: "under_review", revision: 2 } });
    if (call.url.includes("?")) return envelope({ applications: [queueRow], nextCursor: null });
    return envelope({ application: detailRow, history: [] });
  });
  await h.client.listApplications({ state: "pending", cursor: "Y3Vyc29y" });
  assert.equal(
    h.calls[0].url,
    "https://api.modula.digital/v1/admin/verification/applications?state=pending&limit=25&cursor=Y3Vyc29y",
  );
  await h.client.listApplications();
  assert.match(h.calls[1].url, /applications\?limit=25$/);
  await h.client.application("application/fixture 1");
  assert.match(h.calls[2].url, /applications\/application%2Ffixture%201$/);
  const updated = await h.client.transition({
    applicationId: "application-fixture-1",
    action: "start_review",
    expectedRevision: 1,
    reason: "",
  });
  assert.equal(updated.state, "under_review");
  assert.deepEqual(h.calls[3].body, { action: "start_review", expectedRevision: 1 });
  assert.equal(h.calls[3].method, "POST");
});

test("a 403 wipes the session before the error reaches the screen", async () => {
  const h = await signedIn(() => failure(403, "FORBIDDEN"));
  await assert.rejects(() => h.client.listApplications(), (error: unknown) => error instanceof ApiError && error.status === 403);
  assert.equal(h.client.signedIn, false);
  assert.equal(h.client.account, null);
});

test("a read refreshes once and retries; a decision never replays itself", async () => {
  let reads = 0;
  const h = await signedIn((call) => {
    if (call.url.endsWith("/v1/sessions/refresh")) return envelope({ ...tokens(h.at()), accessToken: "access-fixture-2" });
    if (call.url.includes("/transitions")) return failure(401, "UNAUTHENTICATED");
    reads += 1;
    return reads === 1 ? failure(401, "UNAUTHENTICATED") : envelope({ applications: [], nextCursor: null });
  });
  await h.client.listApplications();
  assert.equal(reads, 2);
  assert.equal(h.calls.filter((call) => call.url.endsWith("/v1/sessions/refresh")).length, 1);

  const before = h.calls.length;
  await assert.rejects(
    () => h.client.transition({ applicationId: "application-fixture-1", action: "deny", expectedRevision: 1, reason: "no" }),
    (error: unknown) => error instanceof ApiError && error.status === 401,
  );
  assert.equal(h.calls.length, before + 1, "one decision request, no replay");
});

test("step-up: a good code reopens the window, a wrong one keeps the session", async () => {
  let good = false;
  const h = await signedIn((call) => {
    if (call.url.endsWith("/v1/auth/step-up/totp")) {
      return good ? envelope({ stepUp: true, authenticationStrength: "strong" }) : failure(401, "INVALID_CREDENTIALS");
    }
    return envelope({ applications: [], nextCursor: null });
  });
  h.advance(9 * 60 * 1000);
  h.client.touch();
  await assert.rejects(() => h.client.stepUpWithTotp("000000"));
  assert.equal(h.client.signedIn, true);
  good = true;
  await h.client.stepUpWithTotp("123 456");
  assert.deepEqual(h.calls.at(-1)?.body, { code: "123456" });
  const clock = h.client.sessionClock;
  assert.equal(clock?.recentAuthenticationAt, h.at());
  assert.equal(clock?.signedInAt, NOW, "step-up never extends the 60-minute session");
});

test("idle and absolute endings refuse the next request and clear the session", async () => {
  const idle = await signedIn(() => envelope({ applications: [], nextCursor: null }));
  idle.advance(IDLE_TIMEOUT_MS);
  assert.equal(idle.client.expiry(), "idle");
  await assert.rejects(() => idle.client.listApplications(), (error: unknown) => error instanceof ApiError && error.code === "SESSION_EXPIRED");
  assert.equal(idle.client.signedIn, false);
  assert.equal(idle.calls.length, 0, "nothing was sent after the session ended");

  const absolute = await signedIn(() => envelope({ applications: [], nextCursor: null }));
  for (let minute = 0; minute < 60; minute += 5) {
    absolute.advance(5 * 60 * 1000);
    absolute.client.touch();
  }
  assert.equal(absolute.client.expiry(), "absolute");
});

test("sign-out revokes server-side and always clears locally", async () => {
  const h = await signedIn((call) => (call.method === "DELETE" ? envelope({ revoked: true }) : failure(500, "SERVER_ERROR")));
  assert.deepEqual(await h.client.signOut(), { revocationConfirmed: true });
  assert.equal(h.calls[0].url, "https://api.modula.digital/v1/sessions/current");
  assert.equal(h.client.signedIn, false);

  const unreachable = await signedIn(() => failure(500, "SERVER_ERROR"));
  assert.deepEqual(await unreachable.client.signOut(), { revocationConfirmed: false });
  assert.equal(unreachable.client.signedIn, false);
});

test("the console source holds no storage, worker, cookie or history API", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "verify");
  const files = [
    join(root, "index.html"),
    join(root, "vite.config.ts"),
    ...readdirSync(join(root, "src")).map((name) => join(root, "src", name)),
  ];
  const forbidden = [
    "localStorage",
    "sessionStorage",
    "indexedDB",
    "serviceWorker",
    "document.cookie",
    "pushState",
    "replaceState",
    "location.hash",
    "location.search",
  ];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const marker of forbidden) {
      assert.equal(text.includes(marker), false, `${marker} in ${file}`);
    }
  }
});
