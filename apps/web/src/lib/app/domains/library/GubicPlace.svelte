<script lang="ts">
  // Gubic on the web: Discover, Library and your achievements, native
  // rows, and nothing that
  // pretends a game runs here. No Play, no install, no lobby, no session,
  // no price, no bundled sample (that is native code, not a web runtime),
  // and no Create tab — creating and submitting games is not on the web.
  // Entry stays under the existing gubic_play capability gate in Hub.
  import { onMount } from "svelte";
  import Icon from "../../Icon.svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import type { Gubic } from "../../v3";
  import { achievementWhen, gameAchievementLine, gameAvailability, gameRelease,
    gubicFilterEmpty, libraryDetailGameId, libraryStats,
    type GubicAchievements, type GubicApi, type GubicGameAchievements,
    type GubicGameDetail, type GubicLibraryRow } from "./hub";

  let { gubic, api }: { gubic: Gubic; api: GubicApi } = $props();
  let tab = $state<"discover" | "library">("discover");
  let category = $state("");
  let query = $state("");
  let library = $state<GubicLibraryRow[] | null>(null);
  let libraryError = $state("");
  let actionError = $state("");
  let busy = $state("");
  let confirming = $state(""); // gameId awaiting a remove confirm
  const requests = createRequestSequencer();
  let achievements = $state<GubicAchievements | null>(null);
  let achievementsError = $state("");
  const achievementRequests = createRequestSequencer();
  // One game listing at a time, read fresh from the row that opened it,
  // with its own sequencer: a failed detail never blanks the games or the
  // library behind it, and a stale answer never lands on a newer game.
  let detailId = $state("");
  let detail = $state<GubicGameDetail | null>(null);
  let detailError = $state("");
  const detailRequests = createRequestSequencer();
  // This game's achievements keep their own sequencer and state: a failed
  // achievements read never blanks the listing above it, and the listing
  // itself still carries no account state.
  let detailAchievements = $state<GubicGameAchievements | null>(null);
  let detailAchievementsError = $state("");
  const detailAchievementRequests = createRequestSequencer();
  // Titles only from games already loaded here; an unknown gameId is
  // shown as itself, never claimed unlisted and never fetched per row.
  const gameTitles = $derived(new Map([
    ...gubic.games.map((g) => [g.gameId, g.title] as const),
    ...(library ?? []).flatMap((r) => r.game ? [[r.gameId, r.game.title] as const] : []),
  ]));

  const shown = $derived(gubic.games.filter((g) =>
    (!category || g.categories.includes(category))
    && (!query.trim() || `${g.title} ${g.genre} ${g.publisherName}`
      .toLocaleLowerCase("en-GB").includes(query.trim().toLocaleLowerCase("en-GB")))));

  async function loadLibrary() {
    const current = requests.begin(); libraryError = "";
    try { const rows = await api.library(); if (current()) library = rows; }
    catch (e) { if (current()) libraryError = appErrorMessage(e); }
  }
  async function loadAchievements() {
    const current = achievementRequests.begin(); achievementsError = "";
    try { const rows = await api.achievements(); if (current()) achievements = rows; }
    catch (e) { if (current()) achievementsError = appErrorMessage(e); }
  }
  // Each read keeps its own state: a failed library never blanks the
  // achievements, and a failed achievements read never blanks the library.
  function openLibrary() {
    tab = "library";
    if (library === null && !libraryError) void loadLibrary();
    if (achievements === null && !achievementsError) void loadAchievements();
  }

  async function act(row: GubicLibraryRow, run: () => Promise<unknown>, after: () => void) {
    if (busy) return; busy = row.gameId; actionError = "";
    try { await run(); after(); }
    catch (e) { actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  const patch = (row: GubicLibraryRow, p: { favourite?: boolean; hidden?: boolean }) =>
    act(row, () => api.setLibrary(row.gameId, p),
      () => (library = (library ?? []).map((x) => x.gameId === row.gameId ? { ...x, ...p } : x)));
  async function loadDetailAchievements(gameId: string) {
    detailAchievements = null; detailAchievementsError = "";
    const current = detailAchievementRequests.begin();
    try { const list = await api.gameAchievements(gameId);
      if (current()) detailAchievements = list; }
    catch (e) { if (current()) detailAchievementsError = appErrorMessage(e); }
  }
  async function loadDetail(gameId: string) {
    detailId = gameId; detail = null; detailError = "";
    detailAchievements = null; detailAchievementsError = "";
    detailAchievementRequests.begin();
    const current = detailRequests.begin();
    try { const game = await api.game(gameId);
      if (current()) { detail = game; void loadDetailAchievements(game.gameId); } }
    catch (e) { if (current()) detailError = appErrorMessage(e); }
  }
  function closeDetail() {
    detailRequests.begin(); detailAchievementRequests.begin();
    detailId = ""; detail = null; detailError = "";
    detailAchievements = null; detailAchievementsError = "";
  }
  onMount(() => () => { requests.begin(); achievementRequests.begin();
    detailRequests.begin(); detailAchievementRequests.begin(); });
</script>

<section class="gubic" aria-label="Gubic">
  <header class="head">
    <span class="mark" aria-hidden="true"><Icon name="spark" size={30} /></span>
    <div>
      <h3>Gubic</h3>
      <p>Games inside modula. Your games and achievements become part of your modula identity —
        in the app. Games do not install or run in this browser yet.</p>
    </div>
  </header>

  {#if detailId}
    <p><button type="button" class="quiet" onclick={closeDetail}>
      Back to {tab === "library" ? "your library" : "games"}</button></p>
    {#if detailError}
      <SectionState kind="error" title="This game did not load" message={detailError}
        retry={() => loadDetail(detailId)} />
    {:else if detail === null}
      <SectionState kind="loading" rows={3} loadingLabel="Loading this game" />
    {:else}
      <section class="gubic" aria-label="Game details">
        <header class="head">
          <span class="mark" aria-hidden="true"><Icon name="spark" size={30} /></span>
          <div>
            <h4 dir="auto">{detail.title}</h4>
            <p>{[detail.genre, detail.publisherName,
              detail.publisherVerified ? "Verified publisher" : ""]
              .filter(Boolean).join(" · ") || "Game"}</p>
          </div>
        </header>
        {#if detail.description}
          <p dir="auto">{detail.description}</p>
        {:else}
          <p class="note">The publisher has not written a description for this game.</p>
        {/if}
        <ul class="rows">
          {#if gameAvailability(detail.availability)}
            <li class="row"><span class="words"><strong>Listing</strong>
              <small>{gameAvailability(detail.availability)}</small></span></li>
          {/if}
          {#if gameRelease(detail)}
            <li class="row"><span class="words"><strong>Release</strong>
              <small>{gameRelease(detail)}</small></span></li>
          {/if}
          {#if detail.categories.length}
            <li class="row"><span class="words"><strong>Categories</strong>
              <small dir="auto">{detail.categories.join(" · ")}</small></span></li>
          {/if}
        </ul>
        <h4>Achievements</h4>
        {#if detailAchievementsError}
          <SectionState kind="error" title="This game's achievements did not load"
            message={detailAchievementsError}
            retry={() => loadDetailAchievements(detailId)} />
        {:else if detailAchievements === null}
          <SectionState kind="loading" rows={2} loadingLabel="Loading this game's achievements" />
        {:else if !detailAchievements.items.length}
          <SectionState kind="empty" title="No current achievements"
            message="This game has no current achievements to list. Retired achievements, if any, are not in this read." />
        {:else}
          <p class="note">{detailAchievements.earnedPoints} of
            {detailAchievements.totalPoints} achievement
            {detailAchievements.totalPoints === 1 ? "point" : "points"} earned for your
            account, across this game's current achievements. Achievement points are not
            money or a balance, and retired achievements are not listed here.</p>
          <ul class="rows">
            {#each detailAchievements.items as a, i (`${a.key}:${i}`)}
              <li class="row">
                <span class="art" aria-hidden="true"><Icon name="spark" size={24} /></span>
                <span class="words">
                  <strong dir="auto">{a.title}</strong>
                  {#if a.description}<small dir="auto">{a.description}</small>{/if}
                  <small>{gameAchievementLine(a)}</small>
                </span>
              </li>
            {/each}
          </ul>
        {/if}
        <p class="note">This is the game's listing, read fresh from modula, and it carries
          no account or identity state. Games do not install or run in this browser yet:
          a listing, a library row or an available label never means a game can be
          played here.</p>
      </section>
    {/if}
  {:else}
  <div class="places" role="group" aria-label="Gubic">
    <button type="button" aria-pressed={tab === "discover"} class:on={tab === "discover"}
      onclick={() => (tab = "discover")}>Discover</button>
    <button type="button" aria-pressed={tab === "library"} class:on={tab === "library"}
      onclick={openLibrary}>Library</button>
  </div>

  {#if tab === "discover"}
    {#if gubic.gamesError}
      <SectionState kind="error" title="Gubic games did not load" message={appErrorMessage(gubic.gamesError)} />
    {:else if !gubic.games.length}
      <SectionState kind="empty"
        title={gubic.gamesNextCursor ? "No games in the page loaded here" : "No games are published yet"}
        message={gubic.gamesNextCursor
          ? "Gubic has more pages than the one loaded here, so games may be listed further on."
          : "The first ones will live here, inside the Hub. There is no sample game on the web and nothing to play in this browser."} />
    {:else}
      <div class="search-field">
        <Icon name="search" size={18} />
        <label class="visually-hidden" for="gubic-query">Search games</label>
        <input id="gubic-query" type="search" placeholder="Search games" bind:value={query} />
      </div>
      {#if gubic.categoriesError}
        <p class="inline-error" role="alert">Categories did not load: {appErrorMessage(gubic.categoriesError)}</p>
      {:else if gubic.categories.length}
        <div class="chips" aria-label="Game categories">
          {#each gubic.categories as c (c.category)}
            <button type="button" class:on={category === c.category} aria-pressed={category === c.category}
              onclick={() => (category = category === c.category ? "" : c.category)}>
              {c.category} · {c.gameCount}
            </button>
          {/each}
        </div>
      {/if}
      {#if !shown.length}
        {@const empty = gubicFilterEmpty(gubic.games.length, gubic.gamesNextCursor)}
        <SectionState kind="empty" title={empty.title} message={empty.message} />
        <p><button class="button secondary" type="button" onclick={() => { category = ""; query = ""; }}>Clear search and filter</button></p>
      {:else}
        <ul class="rows">
          {#each shown as g (g.gameId)}
            <li class="row">
              <span class="art" aria-hidden="true"><Icon name="spark" size={24} /></span>
              <span class="words">
                <strong dir="auto">{g.title}</strong>
                <small>{[g.genre, g.publisherName].filter(Boolean).join(" · ") || "Game"}</small>
                {#if g.availability || g.version}<small>{[g.availability, g.version ? `version ${g.version}` : ""].filter(Boolean).join(" · ")}</small>{/if}
              </span>
              <span class="actions">
                <button type="button" class="quiet" aria-label="Details for {g.title}"
                  onclick={() => loadDetail(g.gameId)}>Details</button>
              </span>
            </li>
          {/each}
        </ul>
      {/if}
      {#if gubic.gamesNextCursor}
        <p class="note">Showing the first {gubic.games.length} games the server sent; search and
          categories here cover those games only.</p>
      {/if}
    {/if}
    <p class="note">Making a game? Creating and submitting games is not on the web yet.</p>
  {:else}
    {#if actionError}<p class="inline-error" role="alert">{actionError}</p>{/if}
    {#if libraryError}
      <SectionState kind="error" title="Your library did not load" message={libraryError} retry={loadLibrary} />
    {:else if library === null}
      <SectionState kind="loading" rows={3} loadingLabel="Loading your library" />
    {:else if !library.length}
      <SectionState kind="empty" title="Your library is empty"
        message="Games you add in the app will live here, with their app history. Nothing plays in this browser yet." />
    {:else}
      <ul class="rows">
        {#each library as r (r.gameId)}
          {@const detailGameId = libraryDetailGameId(r)}
          <li class="row">
            <span class="art" aria-hidden="true"><Icon name="spark" size={24} /></span>
            <span class="words">
              <strong dir="auto">{r.game?.title ?? "A game no longer listed"}</strong>
              <small>{libraryStats(r)}</small>
            </span>
            <span class="actions">
              {#if r.game}
                {#if detailGameId}
                  <button type="button" class="quiet" aria-label="Details for {r.game.title}"
                    onclick={() => loadDetail(detailGameId)}>Details</button>
                {/if}
                <button type="button" class="quiet" disabled={!!busy} aria-pressed={r.favourite}
                  aria-label="{r.favourite ? "Remove favourite" : "Favourite"} {r.game.title}"
                  onclick={() => patch(r, { favourite: !r.favourite })}>
                  <Icon name="heart" size={19} filled={r.favourite} />
                </button>
                <button type="button" class="quiet" disabled={!!busy}
                  onclick={() => patch(r, { hidden: !r.hidden })}>{r.hidden ? "Unhide" : "Hide"}</button>
              {/if}
              {#if confirming !== r.gameId}
                <button type="button" class="quiet" disabled={!!busy}
                  onclick={() => (confirming = r.gameId)}>Remove</button>
              {/if}
            </span>
            {#if confirming === r.gameId}
              <span class="confirm" role="group" aria-label="Confirm removing {r.game?.title ?? "this game"}">
                <small>Remove {r.game?.title ?? "this game"}? Its library row, play count and app
                  history are deleted; achievements are kept.</small>
                <button type="button" class="quiet" disabled={!!busy}
                  onclick={() => { confirming = ""; void act(r, () => api.removeFromLibrary(r.gameId),
                    () => (library = (library ?? []).filter((x) => x.gameId !== r.gameId))); }}>Yes, remove</button>
                <button type="button" class="quiet" disabled={!!busy}
                  onclick={() => (confirming = "")}>Keep</button>
              </span>
            {/if}
          </li>
        {/each}
      </ul>
      <p class="note">Play counts are app history. Removing a game deletes its library row,
        play count and app history, and keeps its achievements.</p>
    {/if}
    <h4>Your most recent achievements</h4>
    {#if achievementsError}
      <SectionState kind="error" title="Your achievements did not load"
        message={achievementsError} retry={loadAchievements} />
    {:else if achievements === null}
      <SectionState kind="loading" rows={2} loadingLabel="Loading your achievements" />
    {:else if !achievements.items.length}
      <SectionState kind="empty" title="No achievements yet"
        message="Achievements you earn in the app will live here. Nothing plays in this browser yet." />
    {:else}
      <p class="note">{achievements.totalPoints} achievement
        {achievements.totalPoints === 1 ? "point" : "points"} in all, for your account.
        Achievement points are not money or a balance. This list is the most recent the
        server sent, at most 200; the total covers every achievement, including any not
        listed here.</p>
      <ul class="rows">
        {#each achievements.items as a, i (`${a.gameId}:${a.key}:${i}`)}
          <li class="row">
            <span class="art" aria-hidden="true"><Icon name="spark" size={24} /></span>
            <span class="words">
              <strong dir="auto">{a.title}</strong>
              <small dir="auto">{[gameTitles.get(a.gameId) ?? `Game ${a.gameId}`,
                `${a.points} achievement ${a.points === 1 ? "point" : "points"}`,
                achievementWhen(a.unlockedAt) ? `Unlocked ${achievementWhen(a.unlockedAt)}` : ""]
                .filter(Boolean).join(" · ")}</small>
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
  {/if}
</section>

<style>
  .gubic { display: grid; gap: 20px; }
  .head { display: flex; gap: 16px; align-items: flex-start; }
  .head h3 { font-size: 1.4rem; }
  .head p { color: var(--text-2); margin-top: 4px; max-width: 62ch; }
  .mark {
    flex: none; display: grid; place-items: center; width: 64px; height: 64px;
    border-radius: 14px; border: 1px solid var(--separator);
    background: linear-gradient(150deg, var(--lavender-stage), var(--tint));
    color: var(--lavender-deep);
  }
  .places {
    display: flex; gap: 4px; padding: 4px; width: fit-content; max-width: 100%;
    border: 1px solid var(--separator); border-radius: var(--radius-pill);
    background: var(--chrome);
  }
  .places button, .chips button, .quiet {
    min-height: var(--target); padding: 8px 18px; border: 0; cursor: pointer;
    border-radius: var(--radius-pill); background: none; color: var(--text-2);
    font: inherit; font-weight: 640;
  }
  .places button.on { background: var(--surface); color: var(--text-1);
    box-shadow: var(--shadow-low); }
  .chips { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; scrollbar-width: none; }
  .chips button { flex: none; border: 1px solid var(--separator);
    background: color-mix(in srgb, var(--accent) 12%, var(--surface)); }
  .chips button.on { background: var(--tint); color: var(--text-1);
    border-color: color-mix(in srgb, var(--accent) 55%, var(--separator)); }
  .rows { display: grid; gap: 4px; list-style: none; padding: 0; margin: 0; }
  @media (min-width: 900px) { .rows { grid-template-columns: 1fr 1fr; column-gap: 28px; } }
  .row { display: flex; gap: 14px; align-items: center; padding: 8px 0;
    border-bottom: 1px solid var(--separator); min-width: 0; flex-wrap: wrap; }
  .art { flex: none; display: grid; place-items: center; width: 56px; height: 56px;
    border-radius: 13px; background: var(--elevated); color: var(--text-2); }
  .words { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .words strong { overflow-wrap: anywhere; }
  .words small { color: var(--text-2); }
  .actions { display: flex; flex-wrap: wrap; gap: 2px; justify-content: flex-end; }
  .quiet { padding: 8px 10px; display: inline-flex; align-items: center; }
  .quiet:hover { background: var(--elevated); color: var(--text-1); }
  .confirm { display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: center; width: 100%; }
  .confirm small { color: var(--text-2); }
  .note { color: var(--text-2); }
  @media (max-width: 420px) { .actions { width: 100%; justify-content: flex-start; } }
</style>
