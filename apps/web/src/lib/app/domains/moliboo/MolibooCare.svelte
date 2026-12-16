<script lang="ts">
  // Daily bonding care for the Genesis Personal (fd79f336
  // domains/moliboo-bonding/service.ts). Feed, play and groom only: the
  // server also accepts a "chat" care action, but no conversation exists
  // on the web, so there is no Chat button here. A day is the server's UTC
  // calendar day, and the copy says so instead of promising local midnight.
  // Missing a day costs nothing, and nothing here says otherwise.
  import { onMount } from "svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import {
    WEB_CARE_ACTIONS,
    appendCarePage,
    applyCareResult,
    careDateLabel,
    careDoneOn,
    careEntryLabel,
    careHistoryCursor,
    msUntilUtcMidnight,
    utcToday,
    type Bonding,
    type CareEntry,
    type CareHistoryStall,
    type MolibooApi,
    type WebCareAction,
  } from "./moliboo-api";

  let { api, instanceId }: { api: MolibooApi; instanceId: string } = $props();

  const sequencer = createRequestSequencer();
  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state("");
  let bonding = $state<Bonding | null>(null);
  let history = $state<CareEntry[]>([]);
  let historyError = $state("");
  let nextCursor = $state<string | null>(null);
  let hasMore = $state(false);
  let loadingMore = $state(false);
  // Why earlier care cannot be reached from here, when a page said
  // there is more: no usable cursor came with it, or it handed back
  // a cursor already sent (careHistoryCursor). The rows already
  // loaded stay either way; the only door offered is a reload.
  let historyStalled = $state<CareHistoryStall | null>(null);
  // Cursors sent successfully this visit, in order. Not rendered, so
  // not state; a failed page is never added, so its cursor can be
  // retried exactly as sent.
  let requestedCursors: string[] = [];
  let busy = $state<WebCareAction | null>(null);
  let notice = $state("");
  let careError = $state("");
  // Actions the server confirmed for its own UTC date this visit, so a
  // button stays done even before history is re-read.
  let confirmed = $state<Record<string, string>>({});

  // Not fixed at creation (review 6364376388): this rolls over at UTC
  // midnight below, so a page left open across the server's day boundary
  // frees its buttons for the new day instead of refusing it until a
  // reload. Only the day rolls -- history and totals stay the server
  // read as loaded, and yesterday's confirmed actions fall out of the
  // done set by their own date.
  let today = $state(utcToday());
  const done = $derived(
    new Set([
      ...careDoneOn(history, today),
      ...Object.entries(confirmed)
        .filter(([, date]) => date === today)
        .map(([action]) => action),
    ]),
  );

  const verbs: Record<WebCareAction, { label: string; doneLabel: string; hint: string }> = {
    feed: { label: "Feed", doneLabel: "Fed today", hint: "A proper meal, not a tap counter" },
    play: { label: "Play", doneLabel: "Played today", hint: "Time together, on their terms" },
    groom: { label: "Groom", doneLabel: "Groomed today", hint: "Brushed, tidy, themselves" },
  };

  function refreshToday() {
    const next = utcToday();
    if (next === today) return;
    today = next;
    // Yesterday's "today looked after" must not stand over the new day.
    notice = "";
  }

  async function load() {
    // A reload and a care POST never overlap (review 6364820169):
    // reads that began before the POST committed could land after it
    // and overwrite the bonding and history it just confirmed. The
    // guard is here, not only on the buttons, and before the sequencer
    // moves, so a refused reload cannot stale a page already in
    // flight either. The care path refuses the mirror case below, and
    // both flags are set synchronously before any await, so neither
    // can slip past the other. Nothing is queued or retried on its
    // own -- the busy flag clears in a finally whenever the POST
    // settles, and the same door is then there to use by hand. An
    // earlier-care page may still land beside a POST: it appends
    // against the history as it stands on arrival and touches neither
    // bonding nor the confirmed mark, so nothing the POST
    // confirmed is overwritten.
    if (busy) return;
    const isCurrent = sequencer.begin();
    loadState = "loading";
    error = "";
    historyError = "";
    const [bond, care] = await Promise.allSettled([
      api.bonding(instanceId),
      api.careHistory(instanceId),
    ]);
    if (!isCurrent()) return;
    if (bond.status === "rejected") {
      loadState = "error";
      error = appErrorMessage(bond.reason);
      return;
    }
    bonding = bond.value;
    loadState = "ready";
    if (care.status === "fulfilled") {
      // The first page is deduped internally on the same provable
      // identity more() uses (review 6364570518); rows with no provable
      // identity are kept, and the cursor below is still the page's as
      // sent, so deduping can never strand the rest of the history.
      history = appendCarePage([], care.value.actions);
      // A genuinely empty first page still keeps its cursor (review
      // 6364684069), so the template below can offer earlier care
      // with no rows loaded; no cursor was sent for this page.
      requestedCursors = [];
      const cursor = careHistoryCursor(requestedCursors, care.value);
      nextCursor = cursor.nextCursor;
      hasMore = cursor.hasMore;
      historyStalled = cursor.stalled;
    } else {
      // A failed history is said plainly, never rendered as no history.
      historyError = appErrorMessage(care.reason);
    }
  }

  async function more() {
    if (!nextCursor || !hasMore || loadingMore) return;
    // The cursor exactly as the server sent it, held for this one
    // manual request; nothing here retries or loops on its own.
    const sent = nextCursor;
    const isCurrent = sequencer.capture();
    loadingMore = true;
    historyError = "";
    try {
      const page = await api.careHistory(instanceId, sent);
      if (!isCurrent()) return;
      // Deduped against what is already loaded (review 6364478849);
      // the cursor still advances from the page as sent below, so a
      // page that dedupes to nothing, or arrives empty, cannot strand
      // the history. Only a successful page marks its cursor sent: a
      // failed one keeps the button and the same cursor to retry, and
      // a page handing back a cursor already sent stalls plainly
      // instead of offering that request again.
      history = appendCarePage(history, page.actions);
      requestedCursors = [...requestedCursors, sent];
      const cursor = careHistoryCursor(requestedCursors, page);
      nextCursor = cursor.nextCursor;
      hasMore = cursor.hasMore;
      historyStalled = cursor.stalled;
    } catch (e) {
      if (isCurrent()) historyError = appErrorMessage(e);
    } finally {
      loadingMore = false;
    }
  }

  async function care(action: WebCareAction) {
    // The mirror of the reload guard above: no POST while a load is
    // in flight or has not landed ready, whatever is on screen.
    if (busy || loadState !== "ready") return;
    // A background tab's midnight timer can be delayed, so re-read the
    // day before judging anything; if the rollover shows this action
    // already done on the new day, there is no POST to make.
    refreshToday();
    if (done.has(action)) return;
    busy = action;
    try {
      notice = "";
      careError = "";
      const result = await api.recordCare(instanceId, action);
      bonding = result.bonding;
      // One canonical POST date for confirmed, the duplicate check and
      // any inserted row, judged against the same UTC today the done
      // buttons above derive from; an unreadable date, a valid date for
      // another day, or an unmatched action marks and adds nothing.
      // Totals above are the server's as sent; the history cursor is
      // not this path's to touch.
      const applied = applyCareResult(history, confirmed, result, today);
      history = applied.history;
      confirmed = applied.confirmed;
      notice = applied.notice;
    } catch (e) {
      careError = appErrorMessage(e);
    } finally {
      busy = null;
    }
  }

  onMount(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        refreshToday();
        schedule();
      }, msUntilUtcMidnight());
    };
    schedule();
    // Review 6364478849: if the midnight callback has not run after the
    // boundary -- a background tab, a sleeping machine -- a button
    // already disabled as done cannot reach the care path's own re-read,
    // so returning to the page re-reads the day itself. The timer is
    // re-armed from the clock as it stands now, so the next boundary is
    // scheduled from a fresh reading rather than a stale delay.
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      refreshToday();
      clearTimeout(timer);
      schedule();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    void load();
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  });
</script>

<section class="care" aria-label="Care and bonding">
  <h3>Together</h3>
  {#if loadState === "loading"}
    <SectionState kind="loading" rows={2} />
  {:else if loadState === "error" || !bonding}
    <SectionState kind="error" title="Care did not load" message={error} retry={() => void load()} />
  {:else}
    <p class="lede">
      {#if bonding.totalCareDays === 0}
        No care recorded yet. Whenever you are ready — there is no schedule to keep and nothing
        to lose by starting today.
      {:else}
        {bonding.totalCareDays}
        {bonding.totalCareDays === 1 ? "day" : "days"} of care so far, {bonding.totalCareActions}
        {bonding.totalCareActions === 1 ? "moment" : "moments"} between you.
        {#if bonding.currentStreak > 1}
          The last {bonding.currentStreak} days in a row, too.
        {/if}
        Missing a day never takes anything away.
      {/if}
    </p>
    <dl class="facts">
      <div>
        <dt>Bond</dt>
        <dd>
          Level {bonding.bondLevel} of 4
          <span class="dots" aria-hidden="true">
            {#each [1, 2, 3, 4] as level (level)}<span class:lit={level <= bonding.bondLevel}></span>{/each}
          </span>
        </dd>
      </div>
      <div><dt>Longest run</dt><dd>{bonding.longestStreak} {bonding.longestStreak === 1 ? "day" : "days"}</dd></div>
      {#if bonding.lastCareDate}
        <div><dt>Last care</dt><dd>{careDateLabel(bonding.lastCareDate)}</dd></div>
      {/if}
    </dl>

    <div class="actions">
      {#each WEB_CARE_ACTIONS as action (action)}
        <button
          class="action"
          class:done={done.has(action)}
          type="button"
          disabled={done.has(action) || !!busy}
          onclick={() => void care(action)}
        >
          <strong>{busy === action ? "One moment…" : done.has(action) ? verbs[action].doneLabel : verbs[action].label}</strong>
          <span>{verbs[action].hint}</span>
        </button>
      {/each}
    </div>
    <p class="note">
      Each kind of care counts once a day, and the day runs on UTC — so it can turn over at a
      different hour than your local midnight. Talking together is not on the web yet, so there
      is no chat button pretending otherwise.
    </p>
    {#if notice}<p class="notice" role="status">{notice}</p>{/if}
    {#if careError}<p class="inline-error" role="alert">{careError}</p>{/if}

    {#if historyError && history.length === 0 && !hasMore && !historyStalled}
      <SectionState kind="error" title="Care history did not load" message={historyError} retry={busy ? undefined : () => void load()} />
    {:else if history.length || hasMore || historyStalled}
      <h4>Recent care</h4>
      {#if history.length}
        <ul class="history">
          {#each history as entry, i (`${entry.performedAt}-${entry.action}-${i}`)}
            <li><span>{careEntryLabel(entry)}</span><time datetime={entry.performedAt ?? undefined}>{careDateLabel(entry.performedAt)}</time></li>
          {/each}
        </ul>
      {:else if hasMore}
        <p class="note">This page of your care history came back empty, but modula says there is earlier care.</p>
      {/if}
      {#if historyStalled === "missing-cursor"}
        <p class="note" role="status">modula says there is earlier care, but did not send a way to reach it, so this history may be incomplete.</p>
      {:else if historyStalled}
        <p class="note" role="status">modula sent a place in this history that was already loaded, so earlier care cannot be reached from here.</p>
      {/if}
      {#if historyError}<p class="inline-error" role="alert">{historyError}</p>{/if}
      {#if hasMore}
        <button class="button secondary small" type="button" disabled={loadingMore} onclick={() => void more()}>
          {loadingMore ? "Loading…" : "Earlier care"}
        </button>
      {:else if historyStalled}
        <button class="button secondary small" type="button" disabled={!!busy} onclick={() => void load()}>Load care history again</button>
      {/if}
    {/if}
  {/if}
</section>

<style>
  .care { display: grid; gap: 14px; padding: 20px; border: 1px solid var(--separator); border-radius: var(--radius-panel); background: var(--surface); }
  .care h3 { margin: 0; font-size: 1.25rem; letter-spacing: -0.02em; }
  .care h4 { margin: 6px 0 0; font-size: 0.95rem; }
  .lede { margin: 0; color: var(--text-2); }
  .facts { display: flex; flex-wrap: wrap; gap: 12px 32px; margin: 0; }
  .facts dt { color: var(--text-3); font-size: 0.8rem; }
  .facts dd { margin: 3px 0 0; font-weight: 650; }
  .dots { display: flex; gap: 5px; margin-top: 6px; }
  .dots span { width: 9px; height: 9px; border-radius: 999px; background: var(--elevated); }
  .dots span.lit { background: linear-gradient(135deg, var(--accent), var(--lavender-deep)); }
  .actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
  .action {
    display: grid; gap: 3px; align-content: center; text-align: start; min-height: 72px;
    padding: 13px 15px; border: 1px solid var(--separator);
    border-radius: var(--radius-card); background: var(--canvas); color: var(--text-1);
    transition: background var(--motion-calm) var(--ease), transform var(--motion-calm) var(--ease);
  }
  .action:hover:not(:disabled) { background: var(--tint); }
  .action:active:not(:disabled) { transform: scale(0.98); }
  .action span { color: var(--text-3); font-size: 0.85rem; }
  .action.done { background: var(--lavender-stage); border-color: transparent; cursor: default; }
  .action:disabled { opacity: 1; }
  .note { margin: 0; color: var(--text-3); font-size: 0.88rem; }
  .notice { margin: 0; color: var(--success); font-weight: 600; }
  .history { list-style: none; margin: 0; padding: 0; display: grid; }
  .history li {
    display: flex; justify-content: space-between; gap: 16px;
    padding-block: 9px; border-block-end: 1px solid var(--separator);
  }
  .history time { color: var(--text-3); font-size: 0.9rem; }
  @media (max-width: 480px) { .care { padding: 18px; } }
  @media (prefers-reduced-motion: reduce) { .action { transition: none; } .action:active:not(:disabled) { transform: none; } }
  :global(:root[data-reduce-motion]) .action { transition: none; }
  :global(:root[data-reduce-motion]) .action:active:not(:disabled) { transform: none; }
</style>
