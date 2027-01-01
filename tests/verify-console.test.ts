// The verification review console: state machine, contract parsers, session
// clock, error copy and the memory-only client. No network — the client
// takes its fetch, and every applicant below is a test fixture that exists
// only in this file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ApiError, type FetchFn } from "../packages/api-client/src/client";
import { StaleSessionError, VerifyClient, consoleFetch } from "../apps/verify/src/client";
import {
  ACTION_META,
  ABSOLUTE_TIMEOUT_MS,
  DECISION_WINDOW_MS,
  IDLE_TIMEOUT_MS,
  actionsFor,
  ContractError,
  DecisionOutcomeTracker,
  QueueDetailSequenceTracker,
  SessionSequenceTracker,
  StepUpSignInSequenceTracker,
  buildTransitionBody,
  classifyConsoleError,
  classifyError,
  classifyTransitionError,
  decisionWindowRemainingMs,
  displayHandle,
  historyLabel,
  nextState,
  parseApplicationView,
  parseQueuePage,
  queueEmptyMessage,
  sessionExpiry,
  sessionExpiryMessage,
  signOutMessage,
  stateName,
  transitionProblem,
  transitionTarget,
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

test("parsers refuse duplicate identities the screen keys its lists by", () => {
  // App.svelte keys the queue by applicationId and the history by eventId,
  // so a repeated id is not a renderable answer: Svelte errors on the
  // duplicate key instead of the console showing its honest contract
  // message, and the reviewer cannot tell which copy is the real one.
  assert.throws(
    () => parseQueuePage({ applications: [queueRow, { ...queueRow, handle: "fixture.copy" }], nextCursor: null }),
    /could not read/,
  );
  const event = {
    eventId: "event-1",
    type: "application_created",
    fromState: "unverified",
    toState: "pending",
    reason: null,
    createdAt: "2026-12-15T09:00:00.000Z",
  };
  assert.throws(
    () => parseApplicationView({ application: detailRow, history: [event, { ...event, type: "review_deny" }] }),
    /could not read/,
  );
  // Distinct identities still parse, in the server's order.
  const page = parseQueuePage({
    applications: [queueRow, { ...queueRow, applicationId: "application-fixture-2", handle: "fixture.other" }],
    nextCursor: null,
  });
  assert.deepEqual(page.applications.map((item) => item.applicationId), [
    "application-fixture-1",
    "application-fixture-2",
  ]);
  const view = parseApplicationView({
    application: detailRow,
    history: [event, { ...event, eventId: "event-2", type: "review_start_review" }],
  });
  assert.deepEqual(view.history.map((item) => item.eventId), ["event-1", "event-2"]);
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

test("unknown labels named like Object members stay humanised text", () => {
  // The parsers accept unknown future type, event and state strings, so
  // these reach the labels as plain data. A plain record lookup returned
  // inherited members instead: a function for constructor/toString and
  // an object for __proto__, neither of them renderable label text.
  assert.equal(typeLabel("constructor"), "Constructor");
  assert.equal(typeLabel("toString"), "ToString");
  assert.equal(typeLabel("__proto__"), "Proto");
  assert.equal(historyLabel("constructor"), "Constructor");
  assert.equal(historyLabel("toString"), "ToString");
  assert.equal(historyLabel("__proto__"), "Proto");
  assert.equal(stateName("constructor"), "Constructor");
});

test("an empty later queue page never claims the whole queue is empty", () => {
  assert.equal(
    queueEmptyMessage("pending", 0),
    "No pending applications. That is the server's answer, not a placeholder.",
  );
  assert.equal(
    queueEmptyMessage("all", 0),
    "No applications. That is the server's answer, not a placeholder.",
  );
  // After the last application on a later page leaves the filter, reloading
  // that page can return empty while earlier pages still hold applications.
  const later = queueEmptyMessage("pending", 1);
  assert.match(later, /No pending applications on this page\./);
  assert.match(later, /Earlier pages may still have some/);
  assert.match(later, /use Previous to check/);
  assert.doesNotMatch(later, /No pending applications\. That is/);
  assert.match(queueEmptyMessage("all", 2), /No applications on this page\./);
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
    return envelope({ application: { ...detailRow, applicationId: "application/fixture 1" }, history: [] });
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

test("a filtered queue answer containing another state is refused", async () => {
  let answeredState = "verified";
  const h = await signedIn(() =>
    envelope({ applications: [{ ...queueRow, state: answeredState }], nextCursor: null }),
  );
  // Well formed, but not the pending queue asked for: rendering it under
  // the selected filter would present a verified identity as pending work.
  await assert.rejects(
    () => h.client.listApplications({ state: "pending" }),
    (error: unknown) => error instanceof ContractError,
  );
  // The same row is a plain success unfiltered, and a matching row is a
  // plain success under its own filter.
  assert.equal((await h.client.listApplications()).applications[0].state, "verified");
  answeredState = "pending";
  assert.equal(
    (await h.client.listApplications({ state: "pending" })).applications[0].state,
    "pending",
  );
});

test("a queue answer longer than the limit asked for is refused", async () => {
  let count = 26;
  const h = await signedIn(() =>
    envelope({
      applications: Array.from({ length: count }, (_, index) => ({
        ...queueRow,
        applicationId: `application-fixture-${index + 1}`,
      })),
      nextCursor: null,
    }),
  );
  // The console asked for its 25-row page. A 26th applicant is not part
  // of that page, and accepting the answer would let a faulty response
  // put unbounded applicant rows in memory and on screen.
  await assert.rejects(
    () => h.client.listApplications(),
    (error: unknown) => error instanceof ContractError,
  );
  // Exactly the page asked for is a plain success.
  count = 25;
  assert.equal((await h.client.listApplications()).applications.length, 25);
});

test("a queue answer echoing the sent cursor is refused", async () => {
  let nextCursor: string | null = "Y3Vyc29y";
  const h = await signedIn(() => envelope({ applications: [queueRow], nextCursor }));
  // Well formed, but Next would reload this same page while the page
  // number climbed, for as long as the reviewer kept pressing it.
  await assert.rejects(
    () => h.client.listApplications({ cursor: "Y3Vyc29y" }),
    (error: unknown) => error instanceof ContractError,
  );
  // An advancing cursor and the end of the queue are plain successes,
  // and the same cursor is a real next page when none was sent.
  nextCursor = "bmV4dA";
  assert.equal((await h.client.listApplications({ cursor: "Y3Vyc29y" })).nextCursor, "bmV4dA");
  nextCursor = null;
  assert.equal((await h.client.listApplications({ cursor: "Y3Vyc29y" })).nextCursor, null);
  nextCursor = "Y3Vyc29y";
  assert.equal((await h.client.listApplications()).nextCursor, "Y3Vyc29y");
});

test("a queue answer cycling back to an earlier cursor is refused", async () => {
  let nextCursor: string | null = "YQ";
  const h = await signedIn(() => envelope({ applications: [queueRow], nextCursor }));
  // Page three was reached through A then B, and the answer points Next
  // back at A. The echo check alone passes it (A is not B), and Next
  // would walk the same pages for ever under climbing page numbers.
  await assert.rejects(
    () => h.client.listApplications({ cursor: "Yg", visitedCursors: [null, "YQ", "Yg"] }),
    (error: unknown) => error instanceof ContractError,
  );
  // A fresh cursor and the end of the queue are plain successes, and A
  // is a real next page for a trail that has not visited it — going
  // back to page one, whose trail is only [null], must still work.
  nextCursor = "Yw";
  assert.equal(
    (await h.client.listApplications({ cursor: "Yg", visitedCursors: [null, "YQ", "Yg"] })).nextCursor,
    "Yw",
  );
  nextCursor = null;
  assert.equal(
    (await h.client.listApplications({ cursor: "Yg", visitedCursors: [null, "YQ", "Yg"] })).nextCursor,
    null,
  );
  nextCursor = "YQ";
  assert.equal((await h.client.listApplications({ visitedCursors: [null] })).nextCursor, "YQ");
});

test("a well-formed answer about a different application is refused", async () => {
  const other = { ...detailRow, applicationId: "application-fixture-2", handle: "fixture.other" };
  const h = await signedIn((call) =>
    call.url.includes("/transitions")
      ? envelope({ application: { ...other, state: "under_review", revision: 2 } })
      : envelope({ application: other, history: [] }),
  );
  // Detail: painting this under the selected queue row would let the
  // reviewer decide an applicant they did not open.
  await assert.rejects(
    () => h.client.application("application-fixture-1"),
    (error: unknown) => error instanceof ContractError,
  );
  // Decision: a result naming another application proves nothing about
  // the one decided, so it must stay outcome unknown, never a success
  // announced for the wrong applicant.
  const failure = await h.client
    .transition({ applicationId: "application-fixture-1", action: "start_review", expectedRevision: 1, reason: "" })
    .then(
      () => null,
      (error: unknown) => error,
    );
  assert.ok(failure instanceof ContractError);
  assert.equal(classifyTransitionError(failure).outcomeUnknown, true);
});

test("a decision result in a state the action cannot land in is outcome unknown", async () => {
  const landings = [
    ["start_review", "under_review"],
    ["approve", "verified"],
    ["deny", "denied"],
    ["pause", "paused"],
    ["resume", "verified"],
    ["reopen", "under_review"],
    ["revoke", "revoked"],
  ] as const;
  let answeredState = "pending";
  const h = await signedIn((call) =>
    call.url.includes("/transitions")
      ? envelope({ application: { ...detailRow, state: answeredState, revision: 2 } })
      : envelope({ applications: [], nextCursor: null }),
  );
  for (const [action, target] of landings) {
    assert.equal(transitionTarget(action), target, action);
    // Same application, well formed, but pending is a state no review
    // action lands in, so it proves nothing about this decision and
    // must never be announced as the decision having been applied.
    answeredState = "pending";
    const failure = await h.client
      .transition({ applicationId: "application-fixture-1", action, expectedRevision: 1, reason: "fixture" })
      .then(
        () => null,
        (error: unknown) => error,
      );
    assert.ok(failure instanceof ContractError, action);
    assert.equal(classifyTransitionError(failure).outcomeUnknown, true, action);
    // The state the action actually lands in is still a plain success.
    answeredState = target;
    const updated = await h.client.transition({
      applicationId: "application-fixture-1",
      action,
      expectedRevision: 1,
      reason: "fixture",
    });
    assert.equal(updated.state, target, action);
  }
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

test("password and incomplete step-up results never open the decision window", async () => {
  for (const result of [{}, { stepUp: true }, { stepUp: true, authenticationStrength: "medium" },
    { stepUp: false, authenticationStrength: "strong" }]) {
    const h = await signedIn(() => envelope(result));
    assert.equal(decisionWindowRemainingMs(h.client.sessionClock!, h.at()), 0);
    await assert.rejects(() => h.client.stepUpWithTotp("123456"), ContractError);
    assert.equal(decisionWindowRemainingMs(h.client.sessionClock!, h.at()), 0);
    assert.ok(!h.calls.some(call => call.url.includes("/transitions")));
  }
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

// --- Session generation: the review 6362694319 races, reproduced ----------

function gate() {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

/** Two reviewers, A with a one-minute access token so a refresh can be
 *  held open, B with a normal one. The handler may intercept any call
 *  (and hold it); undefined falls through to the defaults. */
function raceHarness(handler: (call: Call) => Promise<unknown> | unknown = () => undefined) {
  const calls: Call[] = [];
  let at = NOW;
  const people: Record<string, { accountId: string; handle: string; sessionId: string; access: string; refresh: string; accessMs: number }> = {
    "a@example.invalid": { accountId: "acct-a", handle: "reviewer.a", sessionId: "session-a", access: "access-a", refresh: "refresh-a", accessMs: 60 * 1000 },
    "b@example.invalid": { accountId: "acct-b", handle: "reviewer.b", sessionId: "session-b", access: "access-b", refresh: "refresh-b", accessMs: 15 * 60 * 1000 },
  };
  const issued = (person: (typeof people)[string]) => ({
    accessToken: person.access,
    refreshToken: person.refresh,
    sessionId: person.sessionId,
    accessExpiresAt: new Date(at + person.accessMs).toISOString(),
    refreshExpiresAt: new Date(at + 30 * 86_400 * 1000).toISOString(),
  });
  const fetchFn: FetchFn = async (input, init) => {
    const call: Call = {
      url: input,
      method: init?.method ?? "GET",
      headers: init?.headers ?? {},
      body: init?.body ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const custom = await handler(call);
    if (custom !== undefined) return custom as never;
    if (call.url.endsWith("/v1/sessions") && call.method === "POST") {
      return envelope(issued(people[(call.body as { email: string }).email])) as never;
    }
    if (call.url.endsWith("/v1/accounts/me")) {
      const person = Object.values(people).find((row) => call.headers.Authorization === `Bearer ${row.access}`);
      return envelope({ accountId: person?.accountId, primaryHandle: person?.handle, status: "active", displayName: null }) as never;
    }
    if (call.url.endsWith("/v1/sessions/refresh")) {
      const person = Object.values(people).find((row) => row.refresh === (call.body as { refreshToken: string }).refreshToken);
      return envelope({ ...issued(person!), accessToken: `${person!.access}-refreshed`, accessExpiresAt: new Date(at + 15 * 60 * 1000).toISOString() }) as never;
    }
    if (call.method === "DELETE") return envelope({ revoked: true }) as never;
    if (call.url.includes("/transitions")) {
      return envelope({ application: { ...detailRow, state: "under_review", revision: 2 } }) as never;
    }
    if (call.url.endsWith("/v1/auth/step-up/totp")) return envelope({ stepUp: true, authenticationStrength: "strong" }) as never;
    return envelope({ applications: [], nextCursor: null }) as never;
  };
  const client = new VerifyClient({ fetchFn, now: () => at });
  return { client, calls, advance: (ms: number) => (at += ms), at: () => at };
}

const queueCalls = (calls: Call[]) => calls.filter((call) => call.url.includes("/v1/admin/verification/applications?"));

test("a refresh held open across a sign-in can never act under the old identity", async () => {
  const held = gate();
  let refreshes = 0;
  const h = raceHarness(async (call) => {
    if (call.url.endsWith("/v1/sessions/refresh")) {
      refreshes += 1;
      if (refreshes === 1) await held.promise;
    }
    return undefined;
  });
  await h.client.signIn("a@example.invalid", "fixture-password");
  h.advance(40 * 1000); // A's access token is inside the refresh skew.
  const reading = h.client.listApplications();
  const reviewer = await h.client.signIn("b@example.invalid", "fixture-password");
  assert.equal(reviewer.accountId, "acct-b");
  held.release();
  await assert.rejects(reading, StaleSessionError);
  assert.equal(h.client.account?.accountId, "acct-b");
  await h.client.listApplications();
  assert.equal(queueCalls(h.calls).at(-1)?.headers.Authorization, "Bearer access-b", "B's screen, B's token");
});

test("a slow sign-out revocation can never wipe the session signed in after it", async () => {
  const held = gate();
  let deletes = 0;
  const h = raceHarness(async (call) => {
    if (call.method === "DELETE") {
      deletes += 1;
      if (deletes === 1) await held.promise;
    }
    return undefined;
  });
  await h.client.signIn("a@example.invalid", "fixture-password");
  const signingOut = h.client.signOut();
  assert.equal(h.client.signedIn, false, "cleared locally at once");
  await h.client.signIn("b@example.invalid", "fixture-password");
  held.release();
  assert.deepEqual(await signingOut, { revocationConfirmed: true });
  assert.equal(h.client.account?.accountId, "acct-b");
  await h.client.listApplications();
  assert.equal(queueCalls(h.calls).at(-1)?.headers.Authorization, "Bearer access-b");
});

test("a decision or step-up that answers after the session ended paints nothing", async () => {
  const heldTransition = gate();
  const heldStepUp = gate();
  const h = raceHarness(async (call) => {
    if (call.url.includes("/transitions")) await heldTransition.promise;
    if (call.url.endsWith("/v1/auth/step-up/totp")) await heldStepUp.promise;
    return undefined;
  });
  await h.client.signIn("a@example.invalid", "fixture-password");
  const deciding = h.client.transition({
    applicationId: "application-fixture-1",
    action: "start_review",
    expectedRevision: 1,
    reason: "",
  });
  // The timeout path: the screen clears, the client wipes, B signs in.
  h.client.wipe();
  await h.client.signIn("b@example.invalid", "fixture-password");
  heldTransition.release();
  await assert.rejects(deciding, StaleSessionError);
  assert.equal(h.client.account?.accountId, "acct-b");

  const signedInAt = h.client.sessionClock?.recentAuthenticationAt;
  const steppingUp = h.client.stepUpWithTotp("123456");
  h.client.wipe();
  await h.client.signIn("b@example.invalid", "fixture-password");
  h.advance(5 * 1000);
  heldStepUp.release();
  await assert.rejects(steppingUp, StaleSessionError);
  assert.equal(h.client.sessionClock?.recentAuthenticationAt, signedInAt, "a stale code marks no clock");
});

test("a stale 403 cannot wipe a new session, and a superseded sign-in adopts nothing", async () => {
  const heldRead = gate();
  let reads = 0;
  const h = raceHarness(async (call) => {
    if (call.url.includes("/v1/admin/verification/applications?")) {
      reads += 1;
      if (reads === 1) {
        await heldRead.promise;
        return failure(403, "FORBIDDEN");
      }
    }
    return undefined;
  });
  await h.client.signIn("a@example.invalid", "fixture-password");
  const reading = h.client.listApplications();
  await h.client.signIn("b@example.invalid", "fixture-password");
  heldRead.release();
  await assert.rejects(reading, StaleSessionError);
  assert.equal(h.client.account?.accountId, "acct-b", "the stale 403 wiped nobody");

  const heldSignIn = gate();
  const racing = raceHarness(async (call) => {
    if (call.url.endsWith("/v1/sessions") && (call.body as { email: string }).email === "a@example.invalid") {
      await heldSignIn.promise;
    }
    return undefined;
  });
  const first = racing.client.signIn("a@example.invalid", "fixture-password");
  await racing.client.signIn("b@example.invalid", "fixture-password");
  heldSignIn.release();
  await assert.rejects(first, StaleSessionError);
  assert.equal(racing.client.account?.accountId, "acct-b");
});

test("activity never revives an expired session, idle or absolute", async () => {
  const h = await signedIn(() => envelope({ applications: [], nextCursor: null }));
  h.advance(IDLE_TIMEOUT_MS - 1000);
  assert.equal(h.client.touch(), null, "alive activity still moves the idle clock");
  h.advance(IDLE_TIMEOUT_MS);
  const lastActivity = h.client.sessionClock?.lastActivityAt;
  assert.equal(h.client.touch(), "idle", "the first input after sleep reports the expiry");
  assert.equal(h.client.sessionClock?.lastActivityAt, lastActivity, "and erases nothing");
  assert.equal(h.client.expiry(), "idle");
  await assert.rejects(() => h.client.listApplications(), (error: unknown) => error instanceof ApiError && error.code === "SESSION_EXPIRED");

  const absolute = await signedIn(() => envelope({ applications: [], nextCursor: null }));
  absolute.advance(ABSOLUTE_TIMEOUT_MS);
  assert.equal(absolute.client.touch(), "absolute");
  assert.equal(absolute.client.expiry(), "absolute");
});

test("a request in flight while the clock runs out returns no applicant data", async () => {
  const held = gate();
  const h = raceHarness(async (call) => {
    if (call.url.includes("/v1/admin/verification/applications?")) await held.promise;
    return undefined;
  });
  await h.client.signIn("b@example.invalid", "fixture-password");
  const reading = h.client.listApplications();
  h.advance(IDLE_TIMEOUT_MS + 1000); // No timer fired: the tab was asleep.
  held.release();
  await assert.rejects(reading, (error: unknown) => error instanceof ApiError && error.code === "SESSION_EXPIRED");
  assert.equal(h.client.signedIn, false);
});

test("ambiguous decision failures are outcome unknown, never not applied", () => {
  const ambiguous: unknown[] = [
    new ApiError(0, "NETWORK_ERROR", "offline"),
    new ApiError(500, "SERVER_ERROR", "stack"),
    new ApiError(502, "BAD_GATEWAY", "gateway"),
    new ApiError(408, "REQUEST_TIMEOUT", "slow"),
    new ApiError(418, "SOMETHING_NEW", "new"),
    new ContractError("a decision result"),
    new Error("boom"),
    "boom",
  ];
  for (const error of ambiguous) {
    const classified = classifyTransitionError(error);
    assert.equal(classified.outcomeUnknown, true, String(error));
    assert.match(classified.message, /whether the decision was applied is unknown/);
    assert.match(classified.message, /Do not simply confirm it again/);
    assert.doesNotMatch(classified.message, /nothing was (changed|applied)/i);
  }
  // Only the known 4xx answers prove the server refused the decision.
  const refused: unknown[] = [
    new ApiError(401, "STEP_UP_REQUIRED", "recent"),
    new ApiError(401, "UNAUTHENTICATED", "no"),
    new ApiError(403, "FORBIDDEN", "no"),
    new ApiError(404, "NOT_FOUND", "no"),
    new ApiError(409, "CONFLICT", "stale"),
    new ApiError(400, "VALIDATION_FAILED", "bad reason"),
    new ApiError(429, "RATE_LIMITED", "slow", { retryAfterSeconds: 30 }),
  ];
  for (const error of refused) {
    assert.equal(classifyTransitionError(error).outcomeUnknown, false, String(error));
  }
  // The shared copy makes no change claim either, and a conflict no longer
  // claims the latest version is shown before the reload has happened.
  for (const error of ambiguous) {
    assert.doesNotMatch(classifyError(error).message, /nothing was changed/i, String(error));
  }
  assert.doesNotMatch(classifyError(new ApiError(409, "CONFLICT", "stale")).message, /shown now/);
});

test("an unreadable 200 decision result is outcome unknown, because it likely applied", async () => {
  const h = await signedIn((call) =>
    call.url.includes("/transitions") ? envelope({ application: { revision: "two" } }) : envelope({ applications: [], nextCursor: null }),
  );
  const error = await h.client
    .transition({ applicationId: "application-fixture-1", action: "approve", expectedRevision: 1, reason: "" })
    .then(() => null, (caught: unknown) => caught);
  assert.ok(error instanceof ContractError);
  const classified = classifyTransitionError(error);
  assert.equal(classified.outcomeUnknown, true);
  assert.match(classified.message, /could not read the decision result/);
});

test("the screen disables selection in flight and reloads an unknown outcome", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const app = readFileSync(join(root, "apps", "verify", "src", "App.svelte"), "utf8");
  // Queue buttons, filters and pager all carry the in-flight guard, and the
  // functions behind them refuse as well.
  assert.ok((app.match(/disabled=\{[^}]*deciding \|\| steppingUp[^}]*\}/g) ?? []).length >= 6);
  assert.match(app, /if \(!options\.internal && \(deciding \|\| steppingUp\)\) return false;/);
  assert.match(app, /classified\.kind === "conflict" \|\| classified\.outcomeUnknown/);
  assert.match(app, /Reloading it also failed/);
  assert.match(app, /isStaleSessionError\(error\)/);
  // The old statement leaves the screen while a detail loads.
  assert.match(app, /view = null;\n    detailLoading = true;/);
});

test("the detail region keeps its accessible name while an application loads", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const app = readFileSync(join(root, "apps", "verify", "src", "App.svelte"), "utf8");
  // The detail section takes its accessible name from detail-title, so
  // every branch it can render must contain that heading. The loading
  // branch once rendered only a status line, leaving the region unnamed
  // for assistive technology exactly while an application was opening.
  // No mounted-component seam exists in this repo, so this pins the
  // branch structure in source rather than a rendered tree.
  assert.match(app, /<section class="detail" aria-labelledby="detail-title">/);
  const loading = app.match(/\{#if detailLoading && !view\}([\s\S]*?)\{:else if !view\}/)?.[1];
  assert.ok(loading, "the detail loading branch is present");
  assert.match(loading, /<h2 id="detail-title">Opening an application<\/h2>/);
  assert.match(loading, /role="status">Loading the application/);
  // Loading, empty and open: one heading per branch, never two at once.
  assert.equal((app.match(/id="detail-title"/g) ?? []).length, 3);
});

test("the signed-in console has one top-level heading above its panels", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const app = readFileSync(join(root, "apps", "verify", "src", "App.svelte"), "utf8");
  const css = readFileSync(join(root, "apps", "verify", "src", "verify.css"), "utf8");
  // The door has an h1, but the signed-in title was a plain span, so
  // heading navigation in the console itself began at the queue's h2
  // ("Oldest first") with no heading naming the page. No
  // mounted-component seam exists in this repo, so this pins the branch
  // structure in source rather than a rendered tree.
  const signedInAt = app.indexOf('<header class="topbar">');
  assert.ok(signedInAt > 0, "the signed-in branch is present");
  const door = app.slice(0, signedInAt);
  const signedIn = app.slice(signedInAt);
  assert.equal((door.match(/<h1[ >]/g) ?? []).length, 1);
  assert.equal((signedIn.match(/<h1[ >]/g) ?? []).length, 1);
  assert.match(signedIn, /<h1 class="topbar-title">Verification review<\/h1>/);
  assert.ok(
    signedIn.indexOf('<h1 class="topbar-title">') < signedIn.indexOf('<h2 id="queue-title">'),
    "the page heading comes before the panel headings",
  );
  // A heading, not a visual change: it keeps the size the span inherited.
  assert.match(css, /\.topbar-title \{ font-size: inherit;/);
});

test("the decision and step-up groups expose the names their headings give them", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const app = readFileSync(join(root, "apps", "verify", "src", "App.svelte"), "utf8");
  // Both panels pointed aria-labelledby at their heading from a plain
  // div. A div is generic, and naming is prohibited on the generic
  // role, so assistive technology could ignore the label and leave
  // the decision and authenticate-again panels unnamed groups of
  // controls. The headings themselves were always there; the panels
  // only needed a role that may carry their name. No
  // mounted-component seam exists in this repo, so this pins the
  // markup in source rather than a rendered accessibility tree.
  assert.match(app, /<div class="decision" role="group" aria-labelledby="decision-title">/);
  assert.match(app, /<div class="step-up" role="group" aria-labelledby="step-up-title">/);
  assert.equal((app.match(/id="decision-title"/g) ?? []).length, 1);
  assert.equal((app.match(/id="step-up-title"/g) ?? []).length, 1);
  // And no other named plain div can drift back in.
  const namedDivs = app.match(/<div[^>]*aria-labelledby=[^>]*>/g) ?? [];
  assert.ok(namedDivs.length >= 2);
  for (const div of namedDivs) assert.match(div, / role="[a-z]+"/);
});

test("a decision applied while the clock ran out is outcome unknown, with a check-the-application warning", async () => {
  // The real client, held open: the server answers the transition with a
  // success, but the idle limit passed in flight, so the answer is refused
  // unread as SESSION_EXPIRED. The copy the screen clears with must say
  // the outcome is unknown — never not applied, nothing changed, or done.
  const held = gate();
  const h = raceHarness(async (call) => {
    if (call.url.includes("/transitions")) await held.promise;
    return undefined;
  });
  await h.client.signIn("b@example.invalid", "fixture-password");
  const deciding = h.client.transition({
    applicationId: "application-fixture-1",
    action: "start_review",
    expectedRevision: 1,
    reason: "",
  });
  h.advance(IDLE_TIMEOUT_MS + 1000); // No timer fired: the tab was asleep.
  held.release();
  const error = await deciding.then(() => null, (caught: unknown) => caught);
  assert.ok(error instanceof ApiError && error.code === "SESSION_EXPIRED");
  assert.equal(h.client.signedIn, false, "the session still wipes");
  const classified = classifyTransitionError(error);
  assert.equal(classified.outcomeUnknown, true);
  assert.equal(classified.wipesSession, true);
  assert.match(classified.message, /whether the decision was applied is unknown/);
  assert.match(classified.message, /check the application's latest state and history/);
  assert.match(classified.message, /Do not simply confirm it again/);
  assert.doesNotMatch(classified.message, /nothing was (changed|applied)|was not applied|applied\./i);

  // The same clock answer on a plain read keeps the plain session copy,
  // and a server unauthenticated still proves the decision was refused.
  assert.doesNotMatch(classifyError(error).message, /decision/);
  assert.equal(classifyTransitionError(new ApiError(401, "UNAUTHENTICATED", "no")).outcomeUnknown, false);
  // Over-cautious stays over-cautious: a pre-send refresh failure is still
  // outcome unknown, never weakened into a safety claim.
  assert.equal(classifyTransitionError(new ApiError(0, "NETWORK_ERROR", "offline")).outcomeUnknown, true);
});

test("the expiry screen warns only when a decision outcome was unsettled", () => {
  for (const reason of ["idle", "absolute"] as const) {
    const plain = sessionExpiryMessage(reason);
    assert.doesNotMatch(plain, /decision/, reason);
    const unsettled = sessionExpiryMessage(reason, true);
    assert.ok(unsettled.startsWith(plain), reason);
    assert.match(unsettled, /whether the decision was applied is unknown/);
    assert.match(unsettled, /check the application's latest state and history/);
    assert.doesNotMatch(unsettled, /nothing was (changed|applied)|was not applied/i);
  }
  // The tracker App.svelte calls, driven directly: plain before a
  // decision is sent, warning while its outcome is unsettled, and
  // plain again once the clear that follows an expiry has run.
  const outcome = new DecisionOutcomeTracker();
  assert.doesNotMatch(outcome.expiryMessage("idle"), /decision/);
  outcome.begin();
  for (const reason of ["idle", "absolute"] as const) {
    const message = outcome.expiryMessage(reason);
    assert.match(message, /whether the decision was applied is unknown/, reason);
    assert.match(message, /check the application's latest state and history/, reason);
    assert.doesNotMatch(message, /nothing was (changed|applied)|was not applied|applied\./i, reason);
  }
  // The console clock answering a read mid-decision keeps its copy.
  const expired = new ApiError(401, "SESSION_EXPIRED", "ended");
  assert.equal(outcome.consoleError(expired).message, classifyTransitionError(expired).message);
  outcome.clear();
  assert.doesNotMatch(outcome.expiryMessage("absolute"), /decision/);
});

test("a server 401 or 403 wiping an ambiguous decision's reload warns outcome unknown", async () => {
  // The real client both times: the transition answers ambiguously, so
  // its outcome is unsettled, and the reload meant to establish the
  // truth is the request the server ends the session on. That answer
  // is not the transition's, so it proves nothing about the decision.
  for (const [status, code] of [[401, "UNAUTHENTICATED"], [403, "FORBIDDEN"]] as const) {
    const h = await signedIn((call) => {
      if (call.url.includes("/transitions")) return failure(500, "SERVER_ERROR");
      if (call.url.endsWith("/v1/sessions/refresh")) return failure(401, "UNAUTHENTICATED");
      return failure(status, code);
    });
    // The tracker App.svelte calls, in the order it calls it: begin
    // when the decision is sent, its own answer classified through
    // the tracker, then the reload's answer through consoleError.
    const outcome = new DecisionOutcomeTracker();
    const seq = outcome.begin();
    const decisionError = await h.client
      .transition({ applicationId: "application-fixture-1", action: "approve", expectedRevision: 1, reason: "" })
      .then(() => null, (caught: unknown) => caught);
    assert.equal(outcome.transitionError(seq, decisionError).outcomeUnknown, true, code);
    const reloadError = await h.client
      .application("application-fixture-1")
      .then(() => null, (caught: unknown) => caught);
    assert.ok(reloadError instanceof ApiError && reloadError.status === status, code);
    assert.equal(h.client.signedIn, false, "the session still wipes");
    const classified = outcome.consoleError(reloadError);
    assert.equal(classified.wipesSession, true, code);
    assert.ok(classified.message.startsWith(classifyError(reloadError).message), code);
    assert.match(classified.message, /whether the decision was applied is unknown/);
    assert.match(classified.message, /check the application's latest state and history/);
    assert.match(classified.message, /Do not simply confirm it again/);
    assert.doesNotMatch(classified.message, /nothing was (changed|applied)|was not applied|applied\./i);

    // The same answer with no decision in flight stays plain, and the
    // same answer to the transition itself still definitively refused
    // it — the two are never conflated.
    assert.deepEqual(classifyConsoleError(reloadError), classifyError(reloadError));
    assert.doesNotMatch(classifyConsoleError(reloadError).message, /decision/);
    const refused = classifyTransitionError(new ApiError(status, code, "no"));
    assert.equal(refused.outcomeUnknown, false, code);
    assert.doesNotMatch(refused.message, /is unknown/);
    // The wipe clears the screen, so the decision's finally can no
    // longer act and nothing unsettled carries into what replaces it.
    outcome.clear();
    assert.equal(outcome.finish(seq), false, code);
    assert.doesNotMatch(outcome.consoleError(reloadError).message, /decision/, code);
  }
  // A non-wiping reload failure is untouched even unsettled: the screen
  // already carries the decision's own unknown-outcome copy, and a
  // failed reload is never warned about twice. The console clock keeps
  // its existing copy exactly.
  const network = new ApiError(0, "NETWORK_ERROR", "offline");
  assert.deepEqual(classifyConsoleError(network, true), classifyError(network));
  const expired = new ApiError(401, "SESSION_EXPIRED", "ended");
  assert.equal(classifyConsoleError(expired, true).message, classifyTransitionError(expired).message);
  assert.doesNotMatch(classifyConsoleError(expired).message, /decision/);
});

test("manual sign-out mid-decision keeps the unknown-outcome warning; ordinary sign-out stays plain", () => {
  // From the first moment (revocation still in flight) and beside both
  // revocation outcomes — never replaced by them, never a claim.
  for (const confirmed of [null, true, false] as const) {
    const unsettled = signOutMessage(confirmed, true);
    assert.ok(unsettled.startsWith(signOutMessage(confirmed)), String(confirmed));
    assert.match(unsettled, /whether the decision was applied is unknown/);
    assert.match(unsettled, /check the application's latest state and history/);
    assert.match(unsettled, /Do not simply confirm it again/);
    assert.doesNotMatch(unsettled, /nothing was (changed|applied)|was not applied|applied\./i);
    assert.doesNotMatch(signOutMessage(confirmed), /decision/);
  }
  assert.equal(signOutMessage(true), "Signed out. The console held nothing back.");
  assert.match(signOutMessage(false), /Server revocation could not be confirmed/);
  assert.match(signOutMessage(false, true), /Server revocation could not be confirmed/);
  // The tracker App.svelte calls, driven directly, both mid-flight
  // and through an ambiguous decision's reload: the copy is captured
  // before the clear resets the flag, the warning is in the first
  // message, and either revocation outcome keeps it beside its own
  // copy — never a not-applied or succeeded claim.
  for (const ambiguous of [false, true]) {
    const outcome = new DecisionOutcomeTracker();
    const seq = outcome.begin();
    if (ambiguous) outcome.transitionError(seq, new ApiError(500, "SERVER_ERROR", "stack"));
    const copy = outcome.signOut();
    outcome.clear(); // The cleared screen, before revocation answers.
    assert.match(copy.initialMessage, /whether the decision was applied is unknown/);
    assert.doesNotMatch(copy.initialMessage, /nothing was (changed|applied)|was not applied|applied\./i);
    for (const confirmed of [true, false]) {
      assert.match(copy.finalMessage(confirmed), /whether the decision was applied is unknown/);
      assert.match(copy.finalMessage(confirmed), /check the application's latest state and history/);
      assert.doesNotMatch(copy.finalMessage(confirmed), /nothing was (changed|applied)|was not applied|applied\./i);
    }
    assert.match(copy.finalMessage(false), /Server revocation could not be confirmed/);
    assert.equal(outcome.finish(seq), false, "the late decision can no longer act");
  }
  // An ordinary sign-out clears with an empty message and ends plain.
  const ordinary = new DecisionOutcomeTracker().signOut();
  assert.equal(ordinary.initialMessage, "");
  assert.equal(ordinary.finalMessage(true), "Signed out. The console held nothing back.");
  assert.doesNotMatch(ordinary.finalMessage(false), /decision/);
  // The session sequence behind the slow-revocation guard is driven
  // directly in its own test below. There is still no
  // mounted-component seam, so the component call sites themselves
  // are not mounted-component tested.
});

test("the decision outcome settles on success or definitive refusal, and a stale decision settles nothing", () => {
  const unauthenticated = () => new ApiError(401, "UNAUTHENTICATED", "no");

  // A readable success settles before any reload: a session ending
  // while re-reading, the clock, and signing out all stay plain, with
  // no decision wording and no false claim either way.
  const succeeded = new DecisionOutcomeTracker();
  const successSeq = succeeded.begin();
  succeeded.succeeded(successSeq);
  assert.doesNotMatch(succeeded.consoleError(unauthenticated()).message, /decision/);
  assert.doesNotMatch(succeeded.expiryMessage("idle"), /decision/);
  assert.equal(succeeded.signOut().initialMessage, "");
  assert.equal(succeeded.finish(successSeq), true);

  // A 401 or 403 answering the transition itself definitively refused
  // it: the session still wipes, nothing is called unknown, and no
  // unsettled warning is left behind for a later session ending.
  for (const [status, code] of [[401, "UNAUTHENTICATED"], [403, "FORBIDDEN"]] as const) {
    const refused = new DecisionOutcomeTracker();
    const seq = refused.begin();
    const classified = refused.transitionError(seq, new ApiError(status, code, "no"));
    assert.equal(classified.outcomeUnknown, false, code);
    assert.equal(classified.wipesSession, true, code);
    assert.doesNotMatch(classified.message, /is unknown/, code);
    assert.doesNotMatch(refused.consoleError(unauthenticated()).message, /decision/, code);
  }

  // An ambiguous failure stays unsettled through the reload: a
  // non-wiping reload failure is untouched, a wiping one warns, and
  // finishing the decision ends the window so later endings are plain.
  const ambiguous = new DecisionOutcomeTracker();
  const ambiguousSeq = ambiguous.begin();
  assert.equal(ambiguous.transitionError(ambiguousSeq, new ApiError(500, "SERVER_ERROR", "stack")).outcomeUnknown, true);
  const network = new ApiError(0, "NETWORK_ERROR", "offline");
  assert.deepEqual(ambiguous.consoleError(network), classifyError(network));
  assert.match(ambiguous.consoleError(new ApiError(403, "FORBIDDEN", "no")).message, /whether the decision was applied is unknown/);
  assert.equal(ambiguous.finish(ambiguousSeq), true);
  assert.doesNotMatch(ambiguous.consoleError(unauthenticated()).message, /decision/);

  // A decision a clear superseded can neither settle nor finish the
  // decision that replaced it, however its late answer arrives.
  const outcome = new DecisionOutcomeTracker();
  const stale = outcome.begin();
  outcome.clear();
  const current = outcome.begin();
  outcome.succeeded(stale);
  assert.match(outcome.consoleError(unauthenticated()).message, /whether the decision was applied is unknown/);
  outcome.transitionError(stale, new ApiError(403, "FORBIDDEN", "no"));
  assert.match(outcome.consoleError(unauthenticated()).message, /whether the decision was applied is unknown/);
  assert.equal(outcome.finish(stale), false);
  assert.match(outcome.consoleError(unauthenticated()).message, /whether the decision was applied is unknown/);
  assert.equal(outcome.finish(current), true);
  assert.doesNotMatch(outcome.consoleError(unauthenticated()).message, /decision/);
});

test("a slow revocation cannot write over a newer session, and a clear invalidates earlier captures", () => {
  // The tracker App.svelte calls, driven in the order its sign-out path
  // calls it: clearScreen advances the sequence before sign-out captures
  // it, so the capture names the cleared screen, never the session that
  // was signed out. This drives the tracker only — there is still no
  // mounted-component seam for the component call sites.
  const sessions = new SessionSequenceTracker();
  const signedIn = sessions.advance(); // Signing in begins a generation.
  assert.equal(sessions.isCurrent(signedIn), true);
  assert.equal(sessions.capture(), signedIn);

  sessions.advance(); // The clear, before revocation is even sent.
  assert.equal(sessions.isCurrent(signedIn), false, "a clear invalidates the prior capture");
  const cleared = sessions.capture();
  assert.equal(sessions.isCurrent(cleared), true);
  // The current session's revocation may write its final copy while
  // nobody is signed in, and never once a reviewer is present again.
  assert.equal(sessions.canWriteRevocation(cleared, false), true);
  assert.equal(sessions.canWriteRevocation(cleared, true), false);

  // Someone signs in again before the slow revocation answers: the stale
  // revocation writes nothing, whether or not a reviewer is present yet,
  // and only the newer generation is current.
  const newer = sessions.advance();
  assert.equal(sessions.canWriteRevocation(cleared, false), false);
  assert.equal(sessions.canWriteRevocation(cleared, true), false);
  assert.equal(sessions.isCurrent(cleared), false);
  assert.equal(sessions.isCurrent(newer), true);
  assert.equal(sessions.capture(), newer);
  // A re-authentication advances it the same way, superseding anything
  // still in flight under the old session.
  const reauthenticated = sessions.advance();
  assert.equal(sessions.isCurrent(newer), false);
  assert.equal(sessions.isCurrent(reauthenticated), true);
});

test("queue and detail sequences supersede only their own stale captures, and a clear invalidates both", () => {
  // The tracker App.svelte calls, driven directly. This drives the
  // tracker only — there is still no mounted-component seam for the
  // component call sites.
  const sequences = new QueueDetailSequenceTracker();
  const firstQueue = sequences.beginQueue();
  assert.equal(sequences.isQueueCurrent(firstQueue), true);
  const detail = sequences.beginDetail();
  assert.equal(sequences.isDetailCurrent(detail), true);
  assert.equal(sequences.isQueueCurrent(firstQueue), true, "opening an application leaves the queue current");

  // A newer queue load supersedes the earlier one in success, error
  // and finally alike — only the current sequence may paint or clear
  // the loading flag — and leaves the open application alone.
  const newerQueue = sequences.beginQueue();
  assert.equal(sequences.isQueueCurrent(firstQueue), false);
  assert.equal(sequences.isQueueCurrent(newerQueue), true);
  assert.equal(sequences.isDetailCurrent(detail), true);

  // Capturing the detail, as a decision or step-up does, advances
  // nothing: repeated captures name the same current application.
  assert.equal(sequences.captureDetail(), detail);
  assert.equal(sequences.captureDetail(), detail);
  assert.equal(sequences.isDetailCurrent(detail), true);

  // Opening another application supersedes every earlier detail
  // capture and leaves the queue alone.
  const newerDetail = sequences.beginDetail();
  assert.equal(sequences.isDetailCurrent(detail), false);
  assert.equal(sequences.isDetailCurrent(newerDetail), true);
  assert.equal(sequences.isQueueCurrent(newerQueue), true);

  // A decision answered not found invalidates only the detail: its
  // capture can never act again, and the queue reload that follows
  // begins current.
  sequences.invalidateDetail();
  assert.equal(sequences.isDetailCurrent(newerDetail), false);
  assert.equal(sequences.isQueueCurrent(newerQueue), true);
  const reloadedQueue = sequences.beginQueue();
  assert.equal(sequences.isQueueCurrent(reloadedQueue), true);

  // A clear invalidates both, and only sequences begun after it are
  // current.
  const beforeClear = sequences.captureDetail();
  sequences.clear();
  assert.equal(sequences.isQueueCurrent(reloadedQueue), false);
  assert.equal(sequences.isDetailCurrent(beforeClear), false);
  assert.equal(sequences.isQueueCurrent(sequences.beginQueue()), true);
  assert.equal(sequences.isDetailCurrent(sequences.beginDetail()), true);
});

test("queue and detail sequences keep their order against the session and decision guards", () => {
  const sessions = new SessionSequenceTracker();
  const sequences = new QueueDetailSequenceTracker();
  const outcome = new DecisionOutcomeTracker();

  // Sign-in, then a queue load in the component's order: the session
  // is captured first, then the queue sequence begins.
  const signedIn = sessions.advance();
  const loadSession = sessions.capture();
  const queue = sequences.beginQueue();
  assert.equal(loadSession, signedIn);
  assert.equal(sessions.isCurrent(loadSession) && sequences.isQueueCurrent(queue), true);

  // A decision captures the session and detail before it begins, so
  // beginning it invalidates neither; the internal reload after it
  // opens the application again and does supersede its detail
  // capture, while the session the post-reload guard checks stands.
  sequences.beginDetail();
  const decisionSession = sessions.capture();
  const decisionDetail = sequences.captureDetail();
  const decision = outcome.begin();
  assert.equal(sessions.isCurrent(decisionSession), true);
  assert.equal(sequences.isDetailCurrent(decisionDetail), true);
  outcome.succeeded(decision);
  const reloaded = sequences.beginDetail();
  assert.equal(sequences.isDetailCurrent(decisionDetail), false);
  assert.equal(sequences.isDetailCurrent(reloaded), true);
  assert.equal(sessions.isCurrent(decisionSession), true);
  assert.equal(outcome.finish(decision), true);

  // Re-authentication captures the detail before advancing the
  // session: the old session is stale, but the detail stays current
  // for the same account. A different account clears the data —
  // session first, then queue and detail — and that capture is stale
  // on every guard.
  const reauthDetail = sequences.captureDetail();
  const reauthenticated = sessions.advance();
  assert.equal(sessions.isCurrent(decisionSession), false);
  assert.equal(sessions.isCurrent(reauthenticated), true);
  assert.equal(sequences.isDetailCurrent(reauthDetail), true);
  const queueBeforeClear = sequences.beginQueue();
  sessions.advance();
  sequences.clear();
  outcome.clear();
  assert.equal(sessions.isCurrent(reauthenticated), false);
  assert.equal(sequences.isQueueCurrent(queueBeforeClear), false);
  assert.equal(sequences.isDetailCurrent(reauthDetail), false);
});

test("step-up and sign-in sequences supersede and invalidate only their own captures", () => {
  // The tracker App.svelte calls, driven directly. This drives the
  // tracker only — there is still no mounted-component seam for the
  // component call sites. Both counters start at 0, so the first
  // sequence each begins is 1, exactly as the pre-increments gave.
  const sequences = new StepUpSignInSequenceTracker();
  const stepUp = sequences.beginStepUp();
  const signIn = sequences.beginSignIn();
  assert.equal(stepUp, 1);
  assert.equal(signIn, 1);
  assert.equal(sequences.isStepUpCurrent(stepUp), true);
  assert.equal(sequences.isSignInCurrent(signIn), true);

  // A newer step-up supersedes only the earlier step-up — only the
  // current one may run its finally cleanup — and a newer sign-in
  // supersedes only the earlier sign-in, in success, error and
  // finally alike.
  const newerStepUp = sequences.beginStepUp();
  assert.equal(sequences.isStepUpCurrent(stepUp), false);
  assert.equal(sequences.isStepUpCurrent(newerStepUp), true);
  assert.equal(sequences.isSignInCurrent(signIn), true);
  const newerSignIn = sequences.beginSignIn();
  assert.equal(sequences.isSignInCurrent(signIn), false);
  assert.equal(sequences.isSignInCurrent(newerSignIn), true);
  assert.equal(sequences.isStepUpCurrent(newerStepUp), true);

  // Clearing the data invalidates only the step-up, and only a
  // step-up begun after it is current; invalidating the sign-in, as
  // clearing the screen then does, leaves that step-up alone.
  sequences.invalidateStepUp();
  assert.equal(sequences.isStepUpCurrent(newerStepUp), false);
  assert.equal(sequences.isSignInCurrent(newerSignIn), true);
  const afterClear = sequences.beginStepUp();
  assert.equal(sequences.isStepUpCurrent(afterClear), true);
  sequences.invalidateSignIn();
  assert.equal(sequences.isSignInCurrent(newerSignIn), false);
  assert.equal(sequences.isStepUpCurrent(afterClear), true);
  assert.equal(sequences.isSignInCurrent(sequences.beginSignIn()), true);
});

test("step-up and sign-in sequences keep their order against the session, detail and clear guards", () => {
  const sessions = new SessionSequenceTracker();
  const queueDetail = new QueueDetailSequenceTracker();
  const outcome = new DecisionOutcomeTracker();
  const sequences = new StepUpSignInSequenceTracker();

  // Sign-in in the component's order: its sequence begins before the
  // session advances, and both guards its paths check stand.
  const signIn = sequences.beginSignIn();
  const signedIn = sessions.advance();
  assert.equal(sequences.isSignInCurrent(signIn), true);
  assert.equal(sessions.isCurrent(signedIn), true);

  // A TOTP step-up captures the session and detail before it begins,
  // so beginning it invalidates neither. Its own sequence guards
  // only its finally cleanup; success and error stay on the session,
  // detail and reviewer checks.
  queueDetail.beginQueue();
  queueDetail.beginDetail();
  const totpSession = sessions.capture();
  const totpDetail = queueDetail.captureDetail();
  const totp = sequences.beginStepUp();
  assert.equal(sessions.isCurrent(totpSession), true);
  assert.equal(queueDetail.isDetailCurrent(totpDetail), true);
  assert.equal(sequences.isStepUpCurrent(totp), true);

  // Re-authentication captures the detail, begins the step-up and
  // only then advances the session: the old session and the earlier
  // step-up are stale, the detail stays current for the same
  // account, and the sign-in sequence is untouched.
  const reauthDetail = queueDetail.captureDetail();
  const reauth = sequences.beginStepUp();
  const reauthenticated = sessions.advance();
  assert.equal(sessions.isCurrent(totpSession), false);
  assert.equal(sessions.isCurrent(reauthenticated), true);
  assert.equal(sequences.isStepUpCurrent(totp), false);
  assert.equal(sequences.isStepUpCurrent(reauth), true);
  assert.equal(queueDetail.isDetailCurrent(reauthDetail), true);
  assert.equal(sequences.isSignInCurrent(signIn), true);

  // A different account clears the data — session, queue and detail,
  // decision, then step-up, in the component's order — so that
  // step-up's finally changes nothing, while the sign-in sequence
  // that clear never touched is still current.
  sessions.advance();
  queueDetail.clear();
  outcome.clear();
  sequences.invalidateStepUp();
  assert.equal(sessions.isCurrent(reauthenticated), false);
  assert.equal(queueDetail.isDetailCurrent(reauthDetail), false);
  assert.equal(sequences.isStepUpCurrent(reauth), false);
  assert.equal(sequences.isSignInCurrent(signIn), true);

  // Clearing the screen clears the data first and only then
  // invalidates the sign-in, so neither a step-up nor a sign-in from
  // before it can act again, and sequences begun after it are
  // current.
  const beforeScreenClear = sequences.beginStepUp();
  sessions.advance();
  queueDetail.clear();
  outcome.clear();
  sequences.invalidateStepUp();
  sequences.invalidateSignIn();
  assert.equal(sequences.isStepUpCurrent(beforeScreenClear), false);
  assert.equal(sequences.isSignInCurrent(signIn), false);
  assert.equal(sequences.isStepUpCurrent(sequences.beginStepUp()), true);
  assert.equal(sequences.isSignInCurrent(sequences.beginSignIn()), true);
});

test("the build assertion refuses a widened connect-src, not just a missing one", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const dir = mkdtempSync(join(tmpdir(), "verify-build-"));
  try {
    mkdirSync(join(dir, "assets"));
    for (const name of ["modula-flower.png", "modula-wordmark.svg", "modula-wordmark-dark.svg"]) {
      writeFileSync(join(dir, name), "");
    }
    writeFileSync(
      join(dir, "assets", "index.js"),
      '"/v1/admin/verification/applications /v1/auth/step-up/totp /v1/sessions /v1/accounts/me ' +
        'Statement review only No documents or evidence are collected https://api.modula.digital";',
    );
    const policy =
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; " +
      "connect-src https://api.modula.digital; base-uri 'none'; form-action 'self'; " +
      "object-src 'none'; manifest-src 'none'; worker-src 'none'";
    const page = (csp: string) =>
      `<!doctype html><html lang="en-GB"><head><meta http-equiv="Content-Security-Policy" content="${csp}">` +
      `<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"></head></html>`;
    const run = () => spawnSync(process.execPath, [join(root, "scripts", "assert-verify-build.mjs"), dir], { encoding: "utf8" });

    writeFileSync(join(dir, "index.html"), page(policy));
    assert.equal(run().status, 0, "the exact policy passes");
    writeFileSync(join(dir, "index.html"), page(policy.replace("connect-src https://api.modula.digital", "connect-src https://api.modula.digital https://evil.example")));
    const widened = run();
    assert.equal(widened.status, 1, "an extra connect-src origin fails");
    assert.match(widened.stderr, /not the exact expected policy/);
    writeFileSync(join(dir, "index.html"), page(policy).replace("</head>", `<meta http-equiv="Content-Security-Policy" content="default-src *"></head>`));
    assert.equal(run().status, 1, "a second policy tag fails");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
