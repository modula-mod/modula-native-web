<script lang="ts">
  // Goals, today's digest and recap. Progress is a server fact: amounts
  // are recorded as signed entries with a body idempotency key, and
  // completion is derived by the server — there is no complete button
  // because the deployed API deliberately has none. Digest is one UTC
  // day. Recap sharing is not here, so no share token reaches this page.
  import { onMount, untrack } from "svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import type { SurfaceProps } from "../contract";
  import {
    createLibraryApi, recapCard, type Digest, type Goal, type GoalEntry,
    type Recap, type RecapYear,
  } from "./library";

  let { session, onPost }: SurfaceProps = $props();
  const lib = createLibraryApi(untrack(() => session));
  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state(""); let actionError = $state(""); let busy = $state("");
  let goals = $state<Goal[]>([]); let cursor = $state<string | null>(null);
  let status = $state<"active" | "completed" | "archived" | "all">("active");
  let openGoal = $state<Goal | null>(null); let entries = $state<GoalEntry[]>([]);
  let digest = $state<Digest | null>(null); let digestError = $state("");
  let years = $state<RecapYear[]>([]); let yearsError = $state(""); let yearsReady = $state(false);
  let recap = $state<Recap | null>(null); let recapError = $state("");
  let title = $state(""); let unit = $state("times"); let target = $state(1);
  let deadline = $state(""); let amount = $state(1); let note = $state("");
  // One key per unchanged attempt: a retry after a lost answer replays
  // instead of double-counting; editing the form mints a new attempt.
  let createKey = $state(""); let progressKey = $state("");
  const requests = createRequestSequencer();
  const cards = $derived(recap ? recap.cards.map(recapCard) : []);
  const unknownCards = $derived(cards.filter((c) => !c).length);

  async function load(next = status) {
    const current = requests.begin();
    status = next; loadState = "loading"; error = ""; cursor = null; openGoal = null;
    try {
      const p = await lib.goals(next);
      if (!current()) return;
      goals = p.items; cursor = p.nextCursor; loadState = "ready";
    } catch (e) { if (current()) { error = appErrorMessage(e); loadState = "error"; } }
  }
  async function loadSide() {
    const [d, y] = await Promise.allSettled([lib.digest(), lib.recapYears()]);
    if (d.status === "fulfilled") digest = d.value; else digestError = appErrorMessage(d.reason);
    if (y.status === "fulfilled") years = y.value; else yearsError = appErrorMessage(y.reason);
    yearsReady = true;
  }
  async function more() {
    if (!cursor || busy) return;
    const current = requests.capture(); busy = "more"; actionError = "";
    try {
      const p = await lib.goals(status, cursor);
      if (!current()) return;
      const seen = new Set(goals.map((x) => x.id));
      goals = [...goals, ...p.items.filter((x) => !seen.has(x.id))]; cursor = p.nextCursor;
    } catch (e) { if (current()) actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return; busy = "create"; actionError = "";
    createKey ||= crypto.randomUUID();
    try {
      await lib.createGoal({
        title, unit, targetAmount: target,
        deadlineAt: deadline ? new Date(`${deadline}T23:59:59`).toISOString() : null,
      }, createKey);
      createKey = ""; title = ""; note = "";
      await load("active");
    } catch (e) { actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  async function open(goal: Goal) {
    if (busy) return; busy = goal.id; actionError = ""; progressKey = "";
    try { const r = await lib.goal(goal.id); openGoal = r.goal; entries = r.recentProgress; }
    catch (e) { actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  async function record(event: SubmitEvent) {
    event.preventDefault();
    if (!openGoal || busy) return; busy = "progress"; actionError = "";
    progressKey ||= crypto.randomUUID();
    try {
      const r = await lib.recordProgress(openGoal.id, amount, note, progressKey);
      progressKey = ""; note = ""; openGoal = r.goal;
      goals = goals.map((g) => g.id === r.goal.id ? r.goal : g);
      const fresh = await lib.goal(r.goal.id); entries = fresh.recentProgress; openGoal = fresh.goal;
    } catch (e) { actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  async function archive() {
    if (!openGoal || busy) return; busy = "archive"; actionError = "";
    try { openGoal = await lib.archiveGoal(openGoal); await load(status); }
    catch (e) { actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  async function openRecap(year: number) {
    if (busy) return; busy = "recap"; recapError = "";
    try { recap = await lib.recap(year); }
    catch (e) { recapError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  onMount(() => { void load(); void loadSide(); });
</script>

<div class="v3-surface">
  <header class="v3-head">
    <p class="eyebrow">Yours</p><h2>Goals</h2>
    <p>Your goals, in your words. A missed day ends a streak truthfully, but the days you built stay.</p>
  </header>
  <div class="v3-toolbar">
    <span class="chip-row">
      {#each ["active", "completed", "archived", "all"] as option}
        <button class="button secondary small" aria-pressed={status === option}
          onclick={() => load(option as typeof status)}>{option}</button>
      {/each}
    </span>
  </div>
  {#if actionError}<p class="inline-error padded" role="alert">{actionError}</p>{/if}

  {#if openGoal}
    <section class="goal-detail" aria-label={openGoal.title}>
      <button class="text-link" onclick={() => (openGoal = null)}>← Goals</button>
      <h3>{openGoal.title}</h3>
      <p>{openGoal.currentAmount} of {openGoal.targetAmount} {openGoal.unit} · {openGoal.progressPercent}% · {openGoal.status}</p>
      <progress max="100" value={openGoal.progressPercent} aria-label="Progress"></progress>
      <p class="hub-note">{openGoal.progressDays} progress days · current streak {openGoal.streakCurrentDays} · longest {openGoal.streakLongestDays}{openGoal.deadlineAt ? ` · by ${new Date(openGoal.deadlineAt).toLocaleDateString("en-GB")}` : ""}</p>
      {#if openGoal.status === "active"}
        <form class="v3-compose" onsubmit={record} oninput={() => (progressKey = "")}>
          <label>Amount <small>negative corrects an earlier entry</small>
            <input type="number" step="0.01" bind:value={amount} required /></label>
          <label>Note <small>optional</small><input bind:value={note} maxlength="280" /></label>
          <span class="chip-row">
            <button class="button primary small" disabled={!!busy}>Record progress</button>
            <button class="button secondary small" type="button" disabled={!!busy} onclick={archive}>Archive goal</button>
          </span>
        </form>
      {/if}
      <h4>Recent progress</h4>
      {#if entries.length}
        {#each entries as entry (entry.id)}
          <article class="v3-row"><div><strong>{entry.amountDelta > 0 ? "+" : ""}{entry.amountDelta} {openGoal.unit}</strong>
          <small>{new Date(entry.recordedAt).toLocaleString("en-GB")}</small>
          {#if entry.note}<p>{entry.note}</p>{/if}</div></article>
        {/each}
      {:else}<p>No progress recorded yet.</p>{/if}
    </section>
  {:else if loadState === "loading"}<SectionState kind="loading" rows={3} />
  {:else if loadState === "error"}<SectionState kind="error" title="Goals did not load" message={error} retry={() => load()} />
  {:else}
    {#if !goals.length}
      <SectionState kind="empty" title="No {status === 'all' ? '' : status} goals" message="Nothing was returned for this list." />
    {:else}
      <div class="v3-grid">
        {#each goals as goal (goal.id)}
          <article class="v3-card">
            <strong>{goal.title}</strong>
            <span>{goal.currentAmount} of {goal.targetAmount} {goal.unit} · {goal.progressPercent}%</span>
            <progress max="100" value={goal.progressPercent} aria-label="Progress"></progress>
            <small>{goal.status} · {goal.progressDays} progress days{goal.deadlineAt ? ` · by ${new Date(goal.deadlineAt).toLocaleDateString("en-GB")}` : ""}</small>
            <button class="button secondary small" disabled={!!busy} onclick={() => open(goal)}>Open</button>
          </article>
        {/each}
      </div>
      {#if cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={more}>Load more goals</button></p>{/if}
    {/if}
    <form class="v3-compose" onsubmit={create} oninput={() => (createKey = "")}>
      <h3>New goal</h3>
      <label>Title<input bind:value={title} maxlength="120" required /></label>
      <label>Target<input type="number" step="0.01" min="0.01" bind:value={target} required /></label>
      <label>Unit<input bind:value={unit} maxlength="24" /></label>
      <label>By <small>optional</small><input type="date" bind:value={deadline} /></label>
      <small>Target and unit cannot change later; choose them as you mean them.</small>
      <button class="button primary small" disabled={!!busy}>Create goal</button>
    </form>
  {/if}

  <section aria-label="Today's digest">
    <h3 class="section-title">Today{digest ? ` · ${digest.date} (UTC)` : ""}</h3>
    {#if digestError}<p class="inline-error padded" role="alert">Today's digest did not load: {digestError}</p>
    {:else if digest}
      <p class="hub-note padded">{digest.counts.mentions} mentions · {digest.counts.replies} replies · {digest.counts.moduleUpdates} module updates · {digest.counts.molibooEvents} Moliboo moments</p>
      {#each digest.mentions as mention}
        <article class="v3-row"><div><strong>{mention.authorHandle ? `@${mention.authorHandle}` : "Someone"} mentioned you</strong>
        {#if mention.excerpt}<p>{mention.excerpt}</p>{/if}</div>
        {#if mention.sourceType === "post" && mention.sourceId}<button class="button secondary small" onclick={() => onPost(mention.sourceId)}>Open post</button>{/if}</article>
      {/each}
      {#each digest.replies as reply}
        <article class="v3-row"><div><strong>{reply.authorHandle ? `@${reply.authorHandle}` : "Someone"} replied</strong><p>{reply.excerpt}</p></div>
        {#if reply.postId}<button class="button secondary small" onclick={() => onPost(reply.postId)}>Open post</button>{/if}</article>
      {/each}
      {#each digest.moduleUpdates as update}
        <article class="v3-row"><div><strong>{update.moduleId}</strong>
        <small>Version {update.version} is available in the app · you have {update.installedVersion}</small></div></article>
      {/each}
      {#each digest.molibooEvents as event}
        <article class="v3-row"><div><strong>{event.companionName ?? "Your Moliboo"}</strong><small>{event.type}</small></div></article>
      {/each}
      {#if !digest.counts.mentions && !digest.counts.replies && !digest.counts.moduleUpdates && !digest.counts.molibooEvents}
        <p class="hub-note padded">A quiet day so far — nothing was returned.</p>
      {/if}
    {:else}<SectionState kind="loading" rows={2} />{/if}
  </section>

  <section aria-label="Recap">
    <h3 class="section-title">Recap</h3>
    {#if yearsError}<p class="inline-error padded" role="alert">Recap years did not load: {yearsError}</p>
    {:else if years.length}
      <p class="chip-row padded-row">
        {#each years as year (year.year)}
          <button class="button secondary small" disabled={!!busy} onclick={() => openRecap(year.year)}>
            {year.year}{year.complete ? "" : " so far"}{year.cardCount !== null ? ` · ${year.cardCount} cards` : ""}
          </button>
        {/each}
      </p>
    {:else if !yearsReady}<SectionState kind="loading" rows={1} />
    {:else}<p class="hub-note padded">No recap years were returned.</p>{/if}
    {#if recapError}<p class="inline-error padded" role="alert">{recapError}</p>{/if}
    {#if recap}
      <p class="hub-note padded">{recap.year}{recap.complete ? "" : " so far"} · {recap.cardCount} cards from data that already exists. Sharing is not on the web yet.</p>
      <div class="v3-grid">
        {#each cards as card}
          {#if card}<article class="v3-card"><strong>{card.title}</strong>
            {#each card.lines as line}<span>{line}</span>{/each}</article>{/if}
        {/each}
      </div>
      {#if unknownCards}<p class="hub-note padded">{unknownCards} card{unknownCards === 1 ? "" : "s"} of a kind this web build does not know {unknownCards === 1 ? "is" : "are"} not shown.</p>{/if}
    {/if}
  </section>
</div>

<style>
  .goal-detail { padding: 18px; }
  progress { inline-size: 100%; min-height: 12px; accent-color: var(--accent-strong); }
</style>
