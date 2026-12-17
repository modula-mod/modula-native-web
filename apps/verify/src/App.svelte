<script lang="ts">
  // verify.modula.digital — the verification review console, one page.
  //
  // There is no router on purpose. An application id never enters the URL,
  // the history or a referrer; the queue and the open application are memory
  // in this component, the session is memory in the client, and a reload is
  // a sign-out with nothing to restore. Access is decided by the server's
  // verification:review capability on every request — a 403 clears this
  // screen as well as the session.
  //
  // V1 reviews statements. No documents or evidence are collected, and the
  // screen says so wherever a reviewer might otherwise assume otherwise.
  import { onMount, tick } from "svelte";
  import Brand from "./Brand.svelte";
  import { VerifyClient, isStaleSessionError, type Reviewer } from "./client";
  import {
    ACTION_META,
    DecisionOutcomeTracker,
    QueueDetailSequenceTracker,
    SessionSequenceTracker,
    StepUpSignInSequenceTracker,
    REASON_MAX_LENGTH,
    STATE_LABELS,
    VERIFICATION_STATES,
    actionsFor,
    decisionWindowRemainingMs,
    displayHandle,
    formatDate,
    formatDateTime,
    historyLabel,
    queueEmptyMessage,
    signInProblem,
    stateName,
    transitionProblem,
    typeLabel,
    type ApplicationView,
    type QueueApplication,
    type ReviewAction,
    type VerificationState,
  } from "./domain";

  type Filter = VerificationState | "all";

  const client = new VerifyClient();
  const FILTERS: { id: Filter; label: string }[] = [
    ...VERIFICATION_STATES.map((state) => ({ id: state as Filter, label: STATE_LABELS[state] })),
    { id: "all", label: "All" },
  ];

  let reviewer: Reviewer | null = $state(null);
  let nowMs = $state(Date.now());
  let signInEmail = $state("");
  let signInPassword = $state("");
  let signInError = $state("");
  let signingIn = $state(false);

  let filter: Filter = $state("pending");
  let items: QueueApplication[] = $state([]);
  let cursors: (string | null)[] = $state([null]);
  let pageIndex = $state(0);
  let nextCursor: string | null = $state(null);
  let queueLoading = $state(false);
  let queueError = $state("");
  let queueLoaded = $state(false);

  let selectedId: string | null = $state(null);
  let view: ApplicationView | null = $state(null);
  let detailLoading = $state(false);
  let detailError = $state("");
  let notice = $state("");

  let pendingAction: ReviewAction | null = $state(null);
  let reason = $state("");
  let reverificationDate = $state("");
  let selfReviewConfirmed = $state(false);
  let decisionError = $state("");
  let deciding = $state(false);
  let decisionHeading: HTMLElement | null = $state(null);

  let stepUpOpen = $state(false);
  let stepUpError = $state("");
  let totpCode = $state("");
  let reauthPassword = $state("");
  let steppingUp = $state(false);

  // Late answers must not paint over a newer queue, a newer application, a
  // newer session, or a screen that has been cleared. The client refuses
  // requests from a dead session generation outright; these sequences are
  // the screen's half — every async path captures the ones it started
  // under and changes nothing if they have moved, including in finally
  // blocks, where an old decision must never re-enable a new one's button.
  const sessionSequence = new SessionSequenceTracker();
  const queueDetail = new QueueDetailSequenceTracker();
  const stepUpSignIn = new StepUpSignInSequenceTracker();
  // Whether a sent decision's outcome is established, and the copy
  // every session ending owes that fact — the tracker in domain.ts,
  // so the suite drives these transitions directly. If the session
  // ends while a decision is unsettled — the console clock, a server
  // 401 or 403 wiping it during the reload, or the reviewer signing
  // out — the cleared screen must say the outcome is unknown and to
  // check the application, never that nothing applied.
  const decisionOutcome = new DecisionOutcomeTracker();

  let windowMs = $derived.by(() => {
    const clock = client.sessionClock;
    return reviewer && clock ? decisionWindowRemainingMs(clock, nowMs) : 0;
  });
  let windowLabel = $derived.by(() => {
    if (windowMs <= 0) return "Decision window closed — authenticate again to decide";
    const total = Math.ceil(windowMs / 1000);
    const minutes = Math.floor(total / 60);
    const seconds = String(total % 60).padStart(2, "0");
    return `Decisions open for ${minutes}:${seconds}`;
  });
  let tomorrow = $derived.by(() => {
    const date = new Date(nowMs);
    date.setDate(date.getDate() + 1);
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  });

  function clearDecision() {
    pendingAction = null;
    reason = "";
    reverificationDate = "";
    selfReviewConfirmed = false;
    decisionError = "";
    stepUpOpen = false;
    stepUpError = "";
    totpCode = "";
    reauthPassword = "";
  }

  function clearData() {
    sessionSequence.advance();
    queueDetail.clear();
    decisionOutcome.clear();
    stepUpSignIn.invalidateStepUp();
    filter = "pending";
    items = [];
    cursors = [null];
    pageIndex = 0;
    nextCursor = null;
    queueLoading = false;
    queueError = "";
    queueLoaded = false;
    selectedId = null;
    view = null;
    detailLoading = false;
    detailError = "";
    notice = "";
    deciding = false;
    steppingUp = false;
    clearDecision();
  }

  /** The screen forgets everything first; the caller decides whether the
   *  server session is revoked or has already been dropped. */
  function clearScreen(message: string) {
    clearData();
    stepUpSignIn.invalidateSignIn();
    reviewer = null;
    signInEmail = "";
    signInPassword = "";
    signingIn = false;
    signInError = message;
  }

  /** Classify an error and, when it ends the session, clear the screen
   *  before returning it. Stale-session errors never reach here: they
   *  belong to a session that no longer exists and change nothing. */
  function report(error: unknown) {
    // Nothing that reaches here is the transition's own answer, so a
    // wiping error under an unsettled decision — the expired clock, or
    // a server 401 or 403 answering the reload meant to establish an
    // ambiguous decision's truth — proves nothing about that decision.
    // The tracker carries the unknown-outcome warning onto the
    // cleared screen; the transition itself is still classified, and
    // a definitive refusal still settled, in confirmDecision.
    const classified = decisionOutcome.consoleError(error);
    if (classified.wipesSession) {
      client.wipe();
      clearScreen(classified.message);
    }
    return classified;
  }

  function endSessionForExpiry(reason: "idle" | "absolute") {
    if (!reviewer) return;
    // Captured before the clear resets it: a decision in flight when the
    // timer or the first input after sleep ends the session may already
    // have been applied, and its late answer will paint nothing here.
    clearScreen(decisionOutcome.expiryMessage(reason));
    void client.signOut();
  }

  onMount(() => {
    const timer = window.setInterval(() => {
      nowMs = Date.now();
      if (!reviewer) return;
      const expiry = client.expiry();
      if (expiry) endSessionForExpiry(expiry);
    }, 1000);
    // touch() refuses to revive an expired session, so the first input
    // after sleep or a throttled background tab clears the screen instead
    // of erasing the idle period. Wheel scrolling is reviewer activity;
    // reading with no input at all still ends at 10 minutes, on purpose.
    const activity = () => {
      if (!reviewer) return;
      const expiry = client.touch();
      if (expiry) endSessionForExpiry(expiry);
    };
    window.addEventListener("pointerdown", activity);
    window.addEventListener("keydown", activity);
    window.addEventListener("wheel", activity, { passive: true });
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", activity);
      window.removeEventListener("keydown", activity);
      window.removeEventListener("wheel", activity);
    };
  });

  async function submitSignIn(event: SubmitEvent) {
    event.preventDefault();
    if (signingIn) return;
    const email = signInEmail.trim();
    const password = signInPassword;
    signInPassword = "";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) {
      signInError = "Enter the email address for your modula account.";
      return;
    }
    if (!password) {
      signInError = "Enter your password.";
      return;
    }
    const seq = stepUpSignIn.beginSignIn();
    const session = sessionSequence.advance();
    signingIn = true;
    signInError = "";
    try {
      const next = await client.signIn(email, password);
      if (!stepUpSignIn.isSignInCurrent(seq) || !sessionSequence.isCurrent(session)) return;
      reviewer = next;
      signInEmail = email;
      nowMs = Date.now();
      await loadQueue(0);
    } catch (error) {
      if (isStaleSessionError(error) || !stepUpSignIn.isSignInCurrent(seq) || !sessionSequence.isCurrent(session)) return;
      client.wipe();
      reviewer = null;
      signInError = signInProblem(error);
    } finally {
      if (stepUpSignIn.isSignInCurrent(seq)) signingIn = false;
    }
  }

  async function signOut() {
    // Captured before the clear resets it. Signing out mid-decision
    // settles nothing — the transition may have been applied and its
    // late answer paints nothing here — so the unknown-outcome warning
    // is on the cleared screen at once, before revocation answers, and
    // the final copy keeps it beside the revocation outcome. An
    // ordinary sign-out clears plain, exactly as before.
    const signOutCopy = decisionOutcome.signOut();
    clearScreen(signOutCopy.initialMessage);
    const session = sessionSequence.capture();
    const result = await client.signOut();
    // Someone may already be signing in again; a slow revocation must
    // not write over their screen, let alone their session.
    if (!sessionSequence.canWriteRevocation(session, Boolean(reviewer))) return;
    signInError = signOutCopy.finalMessage(result.revocationConfirmed);
  }

  async function loadQueue(page: number): Promise<boolean> {
    const session = sessionSequence.capture();
    const seq = queueDetail.beginQueue();
    queueLoading = true;
    queueError = "";
    try {
      const result = await client.listApplications({
        state: filter === "all" ? null : filter,
        cursor: cursors[page] ?? null,
        // Only the trail up to this page: going back, the real next
        // cursor is one already recorded beyond it, not a cycle.
        visitedCursors: cursors.slice(0, page + 1),
      });
      if (!queueDetail.isQueueCurrent(seq) || !sessionSequence.isCurrent(session) || !reviewer) return false;
      items = result.applications;
      nextCursor = result.nextCursor;
      pageIndex = page;
      queueLoaded = true;
      return true;
    } catch (error) {
      if (isStaleSessionError(error) || !queueDetail.isQueueCurrent(seq) || !sessionSequence.isCurrent(session)) return false;
      const classified = report(error);
      if (!classified.wipesSession) queueError = classified.message;
      return false;
    } finally {
      if (queueDetail.isQueueCurrent(seq)) queueLoading = false;
    }
  }

  // Selection is disabled while a decision or step-up is in flight, in the
  // buttons and again here, so a late answer can never be aimed at a
  // different application than the one it was sent for. Internal reloads
  // after a decision are the one exception, and they say so.
  async function chooseFilter(next: Filter) {
    if (deciding || steppingUp) return;
    if (next === filter && queueLoaded) return;
    filter = next;
    cursors = [null];
    pageIndex = 0;
    nextCursor = null;
    items = [];
    queueLoaded = false;
    await loadQueue(0);
  }

  async function nextPage() {
    if (!nextCursor || queueLoading || deciding || steppingUp) return;
    cursors = [...cursors.slice(0, pageIndex + 1), nextCursor];
    await loadQueue(pageIndex + 1);
  }

  async function previousPage() {
    if (pageIndex === 0 || queueLoading || deciding || steppingUp) return;
    await loadQueue(pageIndex - 1);
  }

  async function openApplication(
    applicationId: string,
    options: { keepNotice?: boolean; internal?: boolean } = {},
  ): Promise<boolean> {
    if (!options.internal && (deciding || steppingUp)) return false;
    const session = sessionSequence.capture();
    const seq = queueDetail.beginDetail();
    selectedId = applicationId;
    // The old statement leaves the screen at once: a loading cue, never
    // the previous applicant under a new selection.
    view = null;
    detailLoading = true;
    detailError = "";
    if (!options.keepNotice) notice = "";
    clearDecision();
    try {
      const result = await client.application(applicationId);
      if (!queueDetail.isDetailCurrent(seq) || !sessionSequence.isCurrent(session) || !reviewer) return false;
      view = result;
      return true;
    } catch (error) {
      if (isStaleSessionError(error) || !queueDetail.isDetailCurrent(seq) || !sessionSequence.isCurrent(session)) return false;
      const classified = report(error);
      if (classified.wipesSession) return false;
      view = null;
      detailError = classified.message;
      if (classified.kind === "not-found") {
        selectedId = null;
        await loadQueue(pageIndex);
      }
      return false;
    } finally {
      if (queueDetail.isDetailCurrent(seq)) detailLoading = false;
    }
  }

  async function beginDecision(action: ReviewAction) {
    if (deciding || steppingUp) return;
    const session = sessionSequence.capture();
    const detail = queueDetail.captureDetail();
    clearDecision();
    pendingAction = action;
    notice = "";
    await tick();
    if (!sessionSequence.isCurrent(session) || !queueDetail.isDetailCurrent(detail)) return;
    decisionHeading?.focus();
  }

  function dueIso(): string | null {
    if (!reverificationDate) return null;
    // Midday local time, so the date the reviewer picked is the date stored
    // in every timezone this console is likely to be used from.
    const date = new Date(`${reverificationDate}T12:00:00`);
    return Number.isFinite(date.getTime()) ? date.toISOString() : reverificationDate;
  }

  async function confirmDecision() {
    if (!view || !pendingAction || deciding || steppingUp) return;
    const application = view.application;
    const action = pendingAction;
    const problem = transitionProblem({
      state: application.state,
      action,
      reason,
      reverificationDueAt: dueIso(),
      selfApplication: application.selfApplication,
      selfReviewConfirmed,
    });
    if (problem) {
      decisionError = problem;
      return;
    }
    const session = sessionSequence.capture();
    const detail = queueDetail.captureDetail();
    const seq = decisionOutcome.begin();
    deciding = true;
    decisionError = "";
    try {
      const updated = await client.transition({
        applicationId: application.applicationId,
        action,
        expectedRevision: application.revision,
        reason,
        reverificationDueAt: dueIso(),
      });
      // A readable success settles the outcome before any reload, so an
      // expiry while re-reading never relabels a known decision unknown.
      decisionOutcome.succeeded(seq);
      // The client already refused a dead session; a cleared screen or a
      // different application means this answer paints nothing here.
      if (!sessionSequence.isCurrent(session) || !queueDetail.isDetailCurrent(detail) || !reviewer) return;
      clearDecision();
      notice = `${ACTION_META[action].label} applied. ${displayHandle(updated.handle)} is now ${STATE_LABELS[updated.state].toLowerCase()}, revision ${updated.revision}.`;
      await openApplication(updated.applicationId, { keepNotice: true, internal: true });
      if (!sessionSequence.isCurrent(session) || !reviewer) return;
      await loadQueue(pageIndex);
    } catch (error) {
      if (isStaleSessionError(error) || !sessionSequence.isCurrent(session)) return;
      // A definitive refusal settles it too. An ambiguous failure stays
      // unsettled through the reload below, and a session ending there
      // carries the unknown-outcome copy onto the cleared screen itself.
      const classified = decisionOutcome.transitionError(seq, error);
      if (classified.wipesSession) {
        client.wipe();
        clearScreen(classified.message);
        return;
      }
      if (!queueDetail.isDetailCurrent(detail) || !reviewer) return;
      if (classified.kind === "step-up") {
        // Nothing was applied and nothing will be replayed. The reason stays
        // so the reviewer does not retype it; the self-review tick does not,
        // because confirming again must be a fresh act.
        stepUpOpen = true;
        selfReviewConfirmed = false;
        decisionError = classified.message;
      } else if (classified.kind === "conflict" || classified.outcomeUnknown) {
        // A conflict definitively applied nothing; an ambiguous failure
        // may have applied the decision. Either way the prepared decision
        // is discarded and the application is reloaded to establish the
        // truth — and a failed reload is said plainly, never papered over
        // with a claim that the latest version is shown.
        clearDecision();
        const reloaded = await openApplication(application.applicationId, { keepNotice: true, internal: true });
        if (!sessionSequence.isCurrent(session) || !reviewer) return;
        detailError = reloaded
          ? `${classified.message} The latest version is shown now — read it again before deciding.`
          : `${classified.message} Reloading it also failed: ${detailError || "the application could not be reloaded."} Reload before deciding anything.`;
        await loadQueue(pageIndex);
      } else if (classified.kind === "not-found") {
        clearDecision();
        view = null;
        selectedId = null;
        queueDetail.invalidateDetail();
        detailError = classified.message;
        const queueReloaded = await loadQueue(pageIndex);
        if (!sessionSequence.isCurrent(session) || !reviewer) return;
        if (queueReloaded) detailError = `${classified.message} The queue has been reloaded.`;
      } else {
        decisionError = classified.message;
      }
    } finally {
      if (decisionOutcome.finish(seq)) deciding = false;
    }
  }

  function stepUpDone() {
    stepUpOpen = false;
    stepUpError = "";
    totpCode = "";
    reauthPassword = "";
    decisionError = "";
    nowMs = Date.now();
    notice = "Authentication refreshed. Read the decision again and confirm it yourself — nothing was sent automatically.";
  }

  async function submitTotp(event: SubmitEvent) {
    event.preventDefault();
    if (steppingUp || deciding) return;
    const code = totpCode.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(code)) {
      stepUpError = "Enter the six-digit code from your authenticator app.";
      return;
    }
    const session = sessionSequence.capture();
    const detail = queueDetail.captureDetail();
    const seq = stepUpSignIn.beginStepUp();
    steppingUp = true;
    stepUpError = "";
    try {
      await client.stepUpWithTotp(code);
      if (!sessionSequence.isCurrent(session) || !queueDetail.isDetailCurrent(detail) || !reviewer) return;
      stepUpDone();
    } catch (error) {
      if (isStaleSessionError(error) || !sessionSequence.isCurrent(session)) return;
      const classified = report(error);
      if (classified.wipesSession || !queueDetail.isDetailCurrent(detail)) return;
      stepUpError = classified.message;
    } finally {
      if (stepUpSignIn.isStepUpCurrent(seq)) {
        steppingUp = false;
        totpCode = "";
      }
    }
  }

  async function submitReauth(event: SubmitEvent) {
    event.preventDefault();
    if (steppingUp || deciding || !reviewer) return;
    const password = reauthPassword;
    reauthPassword = "";
    if (!password) {
      stepUpError = "Enter your password to sign in again.";
      return;
    }
    const before = reviewer;
    const detail = queueDetail.captureDetail();
    const seq = stepUpSignIn.beginStepUp();
    // A re-authentication is a new session, so anything still in flight
    // under the old one — queue, detail, decision — is finished here too.
    const session = sessionSequence.advance();
    steppingUp = true;
    stepUpError = "";
    try {
      const next = await client.signIn(signInEmail, password);
      if (!sessionSequence.isCurrent(session)) return;
      if (next.accountId !== before.accountId) {
        // A different reviewer never inherits the last one's screen.
        clearData();
        reviewer = next;
        notice = "Signed in as a different account, so the console was cleared first.";
        await loadQueue(0);
        return;
      }
      reviewer = next;
      if (!queueDetail.isDetailCurrent(detail)) return;
      stepUpDone();
    } catch (error) {
      if (isStaleSessionError(error) || !sessionSequence.isCurrent(session)) return;
      // No decision can be in flight here (the guards refuse it), but a
      // wiping answer goes through the same classifier as every other
      // session ending, so no path can drop an unsettled warning.
      const classified = decisionOutcome.consoleError(error);
      if (classified.wipesSession && !client.signedIn) {
        clearScreen(classified.message);
        return;
      }
      if (!queueDetail.isDetailCurrent(detail)) return;
      stepUpError = signInProblem(error);
    } finally {
      if (stepUpSignIn.isStepUpCurrent(seq)) steppingUp = false;
    }
  }
</script>

{#if !reviewer}
  <main class="door">
    <section class="door-card" aria-labelledby="door-title">
      <Brand flower={44} />
      <p class="eyebrow">Verification review</p>
      <h1 id="door-title">Review statements, honestly.</h1>
      <p class="lede">
        This console decides verification applications from the applicant's statement alone.
        <strong>No documents or evidence are collected or checked in v1</strong> — never treat a
        decision here as document-checked.
      </p>
      <form onsubmit={submitSignIn} novalidate>
        <div class="field">
          <label for="verify-email">Email address</label>
          <input
            id="verify-email"
            type="email"
            name="email"
            autocomplete="email"
            inputmode="email"
            bind:value={signInEmail}
            required
          />
        </div>
        <div class="field">
          <label for="verify-password">Password</label>
          <input
            id="verify-password"
            type="password"
            name="password"
            autocomplete="current-password"
            bind:value={signInPassword}
            required
          />
        </div>
        {#if signInError}
          <p class="alert" role="alert">{signInError}</p>
        {/if}
        <button class="button primary wide" type="submit" disabled={signingIn}>
          {signingIn ? "Signing in…" : "Sign in to review"}
        </button>
      </form>
      <ul class="door-notes">
        <li>Access is decided by the server on every request, not by this page.</li>
        <li>Sign in fresh on every visit. A reload signs you out; nothing is stored in this browser.</li>
        <li>The session ends after 10 idle minutes or 60 minutes, and decisions need authentication within 15 minutes.</li>
      </ul>
    </section>
  </main>
{:else}
  <header class="topbar">
    <div class="topbar-brand">
      <Brand flower={34} />
      <h1 class="topbar-title">Verification review</h1>
    </div>
    <div class="topbar-meta">
      <span class="window" class:closed={windowMs <= 0}>{windowLabel}</span>
      <span class="reviewer" title="Signed-in reviewer">{displayHandle(reviewer.primaryHandle)}</span>
      <button class="button secondary" type="button" onclick={signOut}>Sign out</button>
    </div>
  </header>

  <main class="console">
    <p class="statement-banner">
      <strong>Statement review only.</strong>
      No documents or evidence are collected in v1, so no decision here is document-checked. Appeals
      and notifications are not part of v1 either; an application's history is shown in full.
    </p>

    {#if notice}
      <p class="notice" role="status">{notice}</p>
    {/if}

    <div class="layout">
      <section class="queue" aria-labelledby="queue-title">
        <div class="panel-head">
          <div>
            <p class="eyebrow">Queue</p>
            <h2 id="queue-title">Oldest first</h2>
          </div>
          <button class="button secondary" type="button" onclick={() => loadQueue(pageIndex)} disabled={queueLoading || deciding || steppingUp}>
            {queueLoading ? "Loading…" : "Reload"}
          </button>
        </div>

        <div class="filters" role="group" aria-label="Filter applications by state">
          {#each FILTERS as item (item.id)}
            <button
              class="chip"
              class:selected={filter === item.id}
              type="button"
              aria-pressed={filter === item.id}
              disabled={deciding || steppingUp}
              onclick={() => chooseFilter(item.id)}
            >
              {item.label}
            </button>
          {/each}
        </div>

        {#if queueError}
          <p class="alert" role="alert">{queueError}</p>
          <button class="button secondary" type="button" disabled={deciding || steppingUp} onclick={() => loadQueue(pageIndex)}>Try again</button>
        {:else if queueLoading && items.length === 0}
          <p class="empty" role="status">Loading the queue…</p>
        {:else if items.length === 0}
          <p class="empty">{queueEmptyMessage(filter, pageIndex)}</p>
        {:else}
          <ul class="applications">
            {#each items as item (item.applicationId)}
              <li>
                <button
                  class="application"
                  class:selected={selectedId === item.applicationId}
                  type="button"
                  aria-current={selectedId === item.applicationId ? "true" : undefined}
                  disabled={deciding || steppingUp}
                  onclick={() => openApplication(item.applicationId)}
                >
                  <span class="application-main">
                    <strong>{displayHandle(item.handle)}</strong>
                    <span class="pill" data-state={item.state}>{STATE_LABELS[item.state]}</span>
                  </span>
                  <span class="application-meta">
                    {typeLabel(item.type)} · submitted {formatDateTime(item.createdAt)} · revision {item.revision}
                  </span>
                  {#if item.selfApplication}
                    <span class="self-flag">Your own application</span>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        <div class="pager">
          <button class="button secondary" type="button" onclick={previousPage} disabled={pageIndex === 0 || queueLoading || deciding || steppingUp}>
            Previous
          </button>
          <span aria-live="polite">Page {pageIndex + 1}</span>
          <button class="button secondary" type="button" onclick={nextPage} disabled={!nextCursor || queueLoading || deciding || steppingUp}>
            Next
          </button>
        </div>
      </section>

      <section class="detail" aria-labelledby="detail-title">
        {#if detailLoading && !view}
          <!-- The section is named by detail-title in every branch, so
               the loading branch must render that heading too: without
               it the region loses its accessible name exactly while an
               application is opening. -->
          <p class="eyebrow">Application</p>
          <h2 id="detail-title">Opening an application</h2>
          <p class="empty" role="status">Loading the application…</p>
        {:else if !view}
          <p class="eyebrow">Application</p>
          <h2 id="detail-title">Choose an application</h2>
          <p class="empty">
            The statement, its history and the decisions the server allows from its current state will
            appear here. Nothing is put in the address bar.
          </p>
          {#if detailError}
            <p class="alert" role="alert">{detailError}</p>
          {/if}
        {:else}
          {@const application = view.application}
          <div class="panel-head">
            <div>
              <p class="eyebrow">{typeLabel(application.type)}</p>
              <h2 id="detail-title">{displayHandle(application.handle)}</h2>
            </div>
            <span class="pill large" data-state={application.state}>{STATE_LABELS[application.state]}</span>
          </div>

          {#if detailError}
            <p class="alert" role="alert">{detailError}</p>
          {/if}
          {#if application.selfApplication}
            <p class="self-warning" role="alert">
              <strong>This is your own application.</strong>
              Self-review is allowed in v1 and is recorded in the audit history as a self-review. You
              will be asked to confirm that explicitly before any decision.
            </p>
          {/if}
          {#if application.documentCollectionEnabled}
            <p class="alert" role="alert">
              The server now reports document collection as enabled, and this v1 console does not display
              documents. Decisions are disabled here until the console is updated to show them — deciding
              blind would be worse than not deciding.
            </p>
          {/if}

          <dl class="facts">
            <div><dt>Submitted</dt><dd>{formatDateTime(application.createdAt)}</dd></div>
            <div><dt>Last changed</dt><dd>{formatDateTime(application.updatedAt)}</dd></div>
            <div><dt>Revision</dt><dd>{application.revision}</dd></div>
            <div>
              <dt>Documents</dt>
              <dd>{application.documentCollectionEnabled ? "Collection enabled — not shown in v1" : "Not collected"}</dd>
            </div>
            {#if application.reverificationDueAt}
              <div><dt>Re-verification due</dt><dd>{formatDate(application.reverificationDueAt)}</dd></div>
            {/if}
          </dl>

          <h3>Applicant's statement</h3>
          {#if application.statement}
            <blockquote class="statement">{application.statement}</blockquote>
          {:else}
            <p class="empty">No statement was given. There is nothing else to check in v1.</p>
          {/if}

          {#if application.reviewReason}
            <h3>Last review reason</h3>
            <p class="reason-text">{application.reviewReason}</p>
          {/if}

          <h3>Decision</h3>
          {#if actionsFor(application.state).length === 0}
            <p class="empty">
              {STATE_LABELS[application.state]} is terminal in v1. Appeals have no production route yet,
              so this console offers no decision and invents none.
            </p>
          {:else if !pendingAction}
            <div class="actions">
              {#each actionsFor(application.state) as action (action)}
                <button
                  class="button"
                  class:primary={ACTION_META[action].tone === "primary"}
                  class:secondary={ACTION_META[action].tone === "neutral"}
                  class:danger={ACTION_META[action].tone === "danger"}
                  type="button"
                  disabled={application.documentCollectionEnabled || detailLoading || deciding || steppingUp}
                  onclick={() => beginDecision(action)}
                >
                  {ACTION_META[action].label}
                </button>
              {/each}
            </div>
            {#if application.state === "pending"}
              <p class="hint">An application must be under review before it can be approved.</p>
            {/if}
          {:else}
            {@const meta = ACTION_META[pendingAction]}
            <div class="decision" role="group" aria-labelledby="decision-title">
              <h4 id="decision-title" tabindex="-1" bind:this={decisionHeading}>{meta.label}?</h4>
              <p>{meta.consequence}</p>
              <p class="hint">
                {displayHandle(application.handle)} · {typeLabel(application.type)} · revision
                {application.revision}. If the application has changed since you read it, the server will
                refuse this decision rather than apply it to the wrong version.
              </p>

              <div class="field">
                <label for="decision-reason">
                  Reason {meta.reasonRequired ? "(required)" : "(optional)"}
                </label>
                <textarea
                  id="decision-reason"
                  rows="4"
                  maxlength={REASON_MAX_LENGTH}
                  bind:value={reason}
                  disabled={deciding}
                  aria-describedby="decision-reason-count"
                ></textarea>
                <span class="count" id="decision-reason-count">{reason.trim().length} of {REASON_MAX_LENGTH} characters. Stored with the application and its history.</span>
              </div>

              {#if meta.allowsReverificationDate}
                <div class="field">
                  <label for="decision-due">Re-verification due (optional)</label>
                  <input id="decision-due" type="date" min={tomorrow} disabled={deciding} bind:value={reverificationDate} />
                  <span class="count">Leave empty to keep any date already stored.</span>
                </div>
              {/if}

              {#if application.selfApplication}
                <label class="self-confirm">
                  <input type="checkbox" disabled={deciding} bind:checked={selfReviewConfirmed} />
                  <span>
                    I understand this is my own application, that I am reviewing myself, and that the
                    audit history will record it as a self-review.
                  </span>
                </label>
              {/if}

              {#if decisionError}
                <p class="alert" role="alert">{decisionError}</p>
              {/if}

              {#if stepUpOpen}
                <div class="step-up" role="group" aria-labelledby="step-up-title">
                  <h5 id="step-up-title">Authenticate again to decide</h5>
                  <p>
                    modula has no password step-up endpoint, so there are exactly two honest routes: an
                    authenticator code, if this account has one, or signing in again. Your decision is
                    not replayed for you either way.
                  </p>
                  <form onsubmit={submitTotp} novalidate>
                    <div class="field">
                      <label for="step-up-code">Authenticator code</label>
                      <input
                        id="step-up-code"
                        type="text"
                        inputmode="numeric"
                        autocomplete="one-time-code"
                        bind:value={totpCode}
                      />
                    </div>
                    <button class="button secondary" type="submit" disabled={steppingUp}>
                      {steppingUp ? "Checking…" : "Use authenticator code"}
                    </button>
                  </form>
                  <form onsubmit={submitReauth} novalidate>
                    <div class="field">
                      <label for="step-up-password">Password for {signInEmail}</label>
                      <input
                        id="step-up-password"
                        type="password"
                        autocomplete="current-password"
                        bind:value={reauthPassword}
                      />
                    </div>
                    <button class="button secondary" type="submit" disabled={steppingUp}>
                      {steppingUp ? "Signing in…" : "Sign in again"}
                    </button>
                  </form>
                  {#if stepUpError}
                    <p class="alert" role="alert">{stepUpError}</p>
                  {/if}
                </div>
              {/if}

              <div class="actions">
                <button
                  class="button"
                  class:primary={meta.tone !== "danger"}
                  class:danger-filled={meta.tone === "danger"}
                  type="button"
                  disabled={deciding || steppingUp}
                  onclick={confirmDecision}
                >
                  {deciding ? "Applying…" : meta.confirmLabel}
                </button>
                <button class="button secondary" type="button" disabled={deciding || steppingUp} onclick={clearDecision}>
                  Cancel
                </button>
              </div>
            </div>
          {/if}

          <h3>History</h3>
          {#if view.history.length === 0}
            <p class="empty">No history events were returned for this application.</p>
          {:else}
            <ol class="history">
              {#each view.history as event (event.eventId)}
                <li>
                  <div class="history-main">
                    <strong>{historyLabel(event.type)}</strong>
                    <span>{formatDateTime(event.createdAt)}</span>
                  </div>
                  <p class="history-meta">{stateName(event.fromState)} → {stateName(event.toState)}</p>
                  {#if event.reason}
                    <p class="reason-text">{event.reason}</p>
                  {/if}
                </li>
              {/each}
            </ol>
          {/if}
        {/if}
      </section>
    </div>
  </main>
{/if}
