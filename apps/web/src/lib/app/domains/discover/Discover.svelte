<script lang="ts">
  // Discover (R3): the native mosaic on the web, over the two real routes
  // and nothing else — GET /v1/discover (no query, no scopes) and
  // GET /v1/discover/explore (limit + opaque cursor, real paging). See
  // discover.ts for the contract and everything it forbids: no invented
  // scopes, no featured shelf (unproven shape), no legacy media doors (no
  // post id), no claimed suggestion ranking.
  //
  // Each source keeps its own state: a failed Discover never empties the
  // mosaic, a failed page never ends the feed, and empty is only said when
  // both answers really came back empty. Chrome owns the shell header; this
  // surface adds one collapsing glass section bar beneath it.
  import { onMount, untrack } from "svelte";
  import Avatar from "../../Avatar.svelte";
  import Icon from "../../Icon.svelte";
  import SectionState from "../../SectionState.svelte";
  import {
    appErrorMessage, followButtonLabel, withFollowResult, type Identity,
  } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import type { SurfaceProps, ViewId } from "../contract";
  import DiscoverTile from "./DiscoverTile.svelte";
  import {
    PEOPLE_PAGE, REFRESH_GUARD_MS, TOPIC_CAP, capLabel, createDiscoverApi, isMosaic,
    mergeExplore, nextCollapsed, postCountLabel, rateLimitGuardUntil, tileSpan,
    type DiscoverData, type ExploreCell,
  } from "./discover";

  let { session, api, myHandle, go, onIdentity, onPost }: SurfaceProps = $props();
  const disc = createDiscoverApi(untrack(() => session), untrack(() => myHandle));
  const requests = createRequestSequencer();

  type Phase = "loading" | "ready" | "error";
  let discoverPhase = $state<Phase>("loading");
  let explorePhase = $state<Phase>("loading");
  let discoverError = $state("");
  let exploreError = $state("");
  let moreError = $state("");
  let followError = $state("");
  let data = $state<DiscoverData | null>(null);
  let cells = $state<ExploreCell[]>([]);
  let cursor = $state<string | null>(null);
  let hasMore = $state(false);
  let moreBusy = $state(false);
  let followBusy = $state("");
  let peopleShown = $state(PEOPLE_PAGE);
  // Proven 403/404 only (the tile decides), and per shelf: one failed
  // still must never remove the same post from the other shelf.
  let exploreUnavailable = $state<string[]>([]);
  let reelsUnavailable = $state<string[]>([]);
  let collapsed = $state(false);
  // Request guards, kept apart: a short window in which a manual refresh
  // may not repeat, and the longer pause a proven 429 asks for. Once that
  // pause is known no new Discover request starts inside it: refresh,
  // paging and follow check it here, tile stills check it before loading
  // (and a tile 429 sets it), and an Avatar first mounted while paused is
  // given no image address, so it cannot ask for one. One residual, owed
  // to whoever owns the shared Avatar: an avatar request started before
  // any 429 was known that itself answers 429 cannot set this pause,
  // because Avatar swallows its own failure and offers no callback.
  // Requests already in flight when a 429 lands are unavoidable.
  let refreshUntil = $state(0);
  let rateUntil = $state(0);
  let guardTimer: ReturnType<typeof setTimeout> | undefined;
  const rateGuarded = $derived(rateUntil > 0);
  const refreshGuarded = $derived(refreshUntil > 0 || rateGuarded);

  const visible = $derived(cells.filter((c) => !exploreUnavailable.includes(c.id)));
  const people = $derived((data?.people ?? []).slice(0, peopleShown));
  const topics = $derived((data?.topics ?? []).slice(0, TOPIC_CAP));
  const reels = $derived((data?.reels ?? []).filter((r) => !reelsUnavailable.includes(r.id)).slice(0, 8));
  const loading = $derived(discoverPhase === "loading" && explorePhase === "loading");
  // Empty is judged on what the server returned, never on media survivors:
  // dropped 403/404 tiles (transient failures keep their post) must not
  // turn a ready page into "nothing to discover".
  const empty = $derived(
    discoverPhase === "ready" && explorePhase === "ready" && !cells.length &&
    !data?.people.length && !data?.topics.length && !data?.reels.length,
  );
  const sections = $derived([
    // Correct if the phases ever diverge, but moot in the present flow:
    // load settles both reads together and the skeleton shows while both
    // are loading, so Explore-loading-alone never renders (the loading
    // terms in the refresh disabled condition are dead for the same reason).
    ...(cells.length || explorePhase !== "ready" ? [["explore", "Explore"]] : []),
    ...(topics.length ? [["trending", "Trending"]] : []),
    ...(people.length ? [["people", "People"]] : []),
    ...(data?.reels.length ? [["reels", "Reels"]] : []),
  ] as Array<[string, string]>);
  const doors: Array<[ViewId, string, string]> = [
    ["reels", "Reels", "Video posts"], ["channels", "Channels", "Creators"],
    ["communities", "Communities", "People together"], ["topics", "Topics", "Curated feeds"],
    ["packs", "My Starter Packs", "Packs you made"], ["stories", "Stories", "Right now"],
  ];

  // The timer only re-offers the manual controls when a window ends; it
  // never makes a request, so nothing here auto-retries.
  function scheduleGuards() {
    clearTimeout(guardTimer);
    const now = Date.now();
    if (refreshUntil <= now) refreshUntil = 0;
    if (rateUntil <= now) rateUntil = 0;
    const next = Math.min(...[refreshUntil, rateUntil].filter((t) => t > 0));
    if (!Number.isFinite(next)) return;
    guardTimer = setTimeout(
      scheduleGuards, Math.min(Math.max(1, next - now), 2_147_483_647));
  }
  function guardRateLimit(e: unknown) {
    const until = rateLimitGuardUntil(e, Date.now());
    if (until > rateUntil) { rateUntil = until; scheduleGuards(); }
  }
  // Avatar loads its image on mount only and takes no pause, so containment
  // lives here: while paused a newly mounted Avatar gets no image address
  // and shows the identity's own initials, asking for nothing. One already
  // mounted is untouched (its request, if any, started before the pause),
  // and restoring the address when the window ends starts nothing, because
  // Avatar never re-runs its mount — no timer-driven retry.
  const avatarIdentity = (identity: Identity): Identity =>
    rateGuarded ? { ...identity, avatarUri: undefined } : identity;

  async function load() {
    if (Date.now() < Math.max(refreshUntil, rateUntil)) return;
    refreshUntil = Date.now() + REFRESH_GUARD_MS; scheduleGuards();
    const current = requests.begin();
    discoverPhase = "loading"; explorePhase = "loading";
    discoverError = ""; exploreError = ""; moreError = ""; followError = "";
    cursor = null; hasMore = false; moreBusy = false;
    exploreUnavailable = []; reelsUnavailable = []; peopleShown = PEOPLE_PAGE;
    const [found, explore] = await Promise.allSettled([disc.discover(), disc.explore()]);
    // A 429 pauses the reads even from a superseded request: the server
    // asked us to slow down, whichever generation heard it.
    for (const r of [found, explore]) if (r.status === "rejected") guardRateLimit(r.reason);
    if (!current()) return;
    if (found.status === "fulfilled") { data = found.value; discoverPhase = "ready"; }
    else { discoverError = appErrorMessage(found.reason); discoverPhase = "error"; }
    if (explore.status === "fulfilled") {
      cells = explore.value.items; cursor = explore.value.nextCursor;
      hasMore = explore.value.hasMore; explorePhase = "ready";
    } else { exploreError = appErrorMessage(explore.reason); explorePhase = "error"; }
  }

  async function more() {
    if (!cursor || !hasMore || moreBusy || Date.now() < rateUntil) return;
    const current = requests.capture();
    const at = cursor;
    moreBusy = true; moreError = "";
    try {
      const page = await disc.explore(at);
      if (!current()) return;
      cells = mergeExplore(cells, page.items);
      cursor = page.nextCursor; hasMore = page.hasMore;
    } catch (e) {
      // The cursor is kept: a failed page (429 included) is a pause the
      // person can retry by hand, never the end of Explore or a retry loop.
      // A 429 also pauses every new Discover request here for its window first.
      guardRateLimit(e);
      if (current()) moreError = appErrorMessage(e);
    } finally {
      // A stale page must not clear a newer request's busy flag and
      // re-enable the same cursor mid-request (requests.ts: check the
      // token before any assignment, finally included).
      if (current()) moreBusy = false;
    }
  }

  async function toggleFollow(person: Identity) {
    if (!person.id || followBusy || !data || Date.now() < rateUntil) return;
    followBusy = person.id; followError = "";
    try {
      const result = await api.follow(person.id, person.followState === "none");
      data = { ...data, people: data.people.map(
        (p) => (p.id === person.id ? withFollowResult(p, result) : p)) };
    } catch (e) { guardRateLimit(e); followError = appErrorMessage(e); }
    finally { followBusy = ""; }
  }

  const dropExplore = (id: string) => {
    if (!exploreUnavailable.includes(id)) exploreUnavailable = [...exploreUnavailable, id];
  };
  const dropReel = (id: string) => {
    if (!reelsUnavailable.includes(id)) reelsUnavailable = [...reelsUnavailable, id];
  };
  // A section jump moves focus as well as the scroll (the Settings
  // precedent), so keyboard and screen-reader place follows the eye.
  const jump = (id: string) => {
    const el = document.getElementById(`discover-${id}`);
    el?.scrollIntoView({ block: "start" });
    if (el instanceof HTMLElement) el.focus({ preventScroll: true });
  };

  onMount(() => {
    void load();
    const onScroll = () => { collapsed = nextCollapsed(collapsed, window.scrollY); };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); clearTimeout(guardTimer); };
  });
</script>

<div class="discover">
  <header class="hero">
    <span class="hero-mark" aria-hidden="true"><Icon name="discover" size={24} /></span>
    <div>
      <h2>Find what's alive</h2>
      <p>Real posts, topics and people from across modula — never invented faces.</p>
    </div>
  </header>

  {#if loading}
    <div class="mosaic-skeleton" role="status" aria-busy="true">
      <span class="visually-hidden">Loading Discover</span>
      <div aria-hidden="true">{#each Array(9) as _, i (i)}<span class:feature={i === 0}></span>{/each}</div>
    </div>
  {:else if empty}
    <SectionState kind="empty" title="Nothing to discover yet"
      message="As people arrive and post, Discover will fill with them — never with invented faces."
      retry={refreshGuarded ? undefined : load} />
  {:else}
    <div class="glass-bar" class:collapsed>
      <nav aria-label="Discover sections">
        {#each sections as [id, label] (id)}
          <button type="button" onclick={() => jump(id)}>{label}</button>
        {/each}
      </nav>
      <button type="button" class="refresh" aria-label="Refresh Discover"
        disabled={refreshGuarded || discoverPhase === "loading" || explorePhase === "loading"}
        onclick={load}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4"/></svg>
      </button>
    </div>

    <section id="discover-explore" aria-label="Explore" tabindex="-1">
      <div class="section-head">
        <h2>Explore</h2>
        {#if visible.length}<small>{visible.length} post{visible.length === 1 ? "" : "s"} loaded{hasMore ? " · more below" : ""}</small>{/if}
      </div>
      {#if explorePhase === "loading"}
        <SectionState kind="loading" rows={3} loadingLabel="Loading Explore" />
      {:else if explorePhase === "error"}
        <SectionState kind="error" title="Explore did not load" message={exploreError}
          retry={refreshGuarded ? undefined : load} />
      {:else if !cells.length}
        <p class="quiet">No photo or video posts to explore yet. Text still lives in your feed.</p>
      {:else if !visible.length}
        <p class="quiet">The posts Explore returned are no longer available to show. Refresh to look again.</p>
      {:else if isMosaic(visible)}
        <div class="mosaic-wrap">
          <div class="mosaic">
            {#each visible as cell, i (cell.id)}
              <DiscoverTile {cell} span={tileSpan(cell, i)} {onPost} onUnavailable={dropExplore}
                {rateUntil} onRateLimit={guardRateLimit} />
            {/each}
          </div>
        </div>
      {:else}
        <div class="few">
          {#each visible as cell (cell.id)}
            <button type="button" onclick={() => onPost(cell.id)}>
              <Avatar identity={avatarIdentity(cell.post.author)} size={42} />
              <span><strong><bdi>{cell.post.author.displayName}</bdi></strong>
                <small dir="auto">{cell.post.text || cell.altText || "A post on modula"}</small></span>
            </button>
          {/each}
        </div>
      {/if}
      {#if moreError}<p class="inline-error" role="alert">{moreError}</p>{/if}
      {#if hasMore && cursor}
        <p class="load-more">
          <button class="button secondary" type="button" disabled={moreBusy || rateGuarded} onclick={more}>
            {moreBusy ? "Loading…" : rateGuarded ? "Waiting to try again"
              : moreError ? "Try loading more again" : "Load more posts"}
          </button>
        </p>
      {:else if visible.length >= 3 && explorePhase === "ready"}
        <p class="end">You are all caught up in Explore.</p>
      {/if}
    </section>

    {#if discoverPhase === "error"}
      <SectionState kind="error" title="Topics and people did not load"
        message={discoverError} retry={refreshGuarded ? undefined : load} />
    {:else if data}
      {#if topics.length}
        <section id="discover-trending" aria-label="Trending topics" tabindex="-1">
          <div class="section-head"><h2>Trending</h2>
            {#if capLabel(topics.length, data.topics.length, "topics")}<small>{capLabel(topics.length, data.topics.length, "topics")}</small>{/if}
          </div>
          <div class="topics">
            {#each topics as topic, i (topic.label + i)}
              {@const tag = topic.tag}
              {#if tag}
                <button type="button" onclick={() => go("hashtag", { tag })}>
                  <span class="rank" aria-hidden="true">{i + 1}</span>
                  <span class="topic-copy"><strong><bdi>{topic.label}</bdi></strong>
                    {#if topic.count !== undefined}<small>{postCountLabel(topic.count)}</small>{/if}</span>
                </button>
              {:else}
                <div class="topic-still">
                  <span class="rank" aria-hidden="true">{i + 1}</span>
                  <span class="topic-copy"><strong><bdi>{topic.label}</bdi></strong>
                    {#if topic.count !== undefined}<small>{postCountLabel(topic.count)}</small>{/if}</span>
                </div>
              {/if}
            {/each}
          </div>
        </section>
      {/if}

      {#if people.length}
        <section id="discover-people" aria-label="People on modula" tabindex="-1">
          <div class="section-head"><h2>People</h2><small>Public identities on modula</small></div>
          {#if followError}<p class="inline-error" role="alert">{followError}</p>{/if}
          <div class="people">
            {#each people as person (person.id || person.handle)}
              <article>
                <button type="button" class="person" disabled={!person.handle}
                  onclick={() => onIdentity(person.handle)}>
                  <Avatar identity={avatarIdentity(person)} size={50} />
                  <span class="person-copy">
                    <strong><bdi>{person.displayName}</bdi>{#if person.isVerified}<span class="verified" aria-label="Verified"><Icon name="check" size={12} /></span>{/if}</strong>
                    <small><bdi>@{person.handle}</bdi>{person.followsViewer ? " · follows you" : ""}</small>
                    {#if person.bio}<small class="bio" dir="auto">{person.bio}</small>{/if}
                  </span>
                </button>
                {#if person.id}
                  <button type="button" class="button {person.followState === 'none' ? 'primary' : 'secondary'} small"
                    aria-pressed={person.followState !== "none"}
                    aria-label={person.followState === "pending"
                      ? `Requested — cancel the follow request to ${person.displayName}`
                      : undefined}
                    disabled={followBusy !== "" || rateGuarded} aria-busy={followBusy === person.id}
                    onclick={() => toggleFollow(person)}>
                    {followBusy === person.id ? "Working…" : followButtonLabel(person.followState)}
                  </button>
                {/if}
              </article>
            {/each}
          </div>
          {#if data.people.length > people.length}
            <p class="load-more">
              <button class="button secondary" type="button"
                onclick={() => (peopleShown += PEOPLE_PAGE)}>
                Show more people · {people.length} of {data.people.length}
              </button>
            </p>
          {/if}
        </section>
      {/if}

      {#if data.reels.length}
        <section id="discover-reels" aria-label="Reels" tabindex="-1">
          <div class="section-head"><h2>Reels</h2>
            <button type="button" class="text-door" onclick={() => go("reels")}>All reels</button>
          </div>
          {#if !reels.length}
            <p class="quiet">The reels returned are no longer available to show. Refresh to look again.</p>
          {:else}
          <div class="reels">
            {#each reels as reel (reel.id)}
              <div class="reel">
                <DiscoverTile {onPost} onUnavailable={dropReel}
                  {rateUntil} onRateLimit={guardRateLimit}
                  cell={{ id: reel.id, post: reel.post, mediaKind: "video",
                    stillUrl: reel.stillUrl, altText: reel.altText }} />
              </div>
            {/each}
          </div>
          {/if}
        </section>
      {/if}
    {/if}

    <section aria-label="More to explore">
      <div class="section-head"><h2>More to explore</h2></div>
      <nav class="doors" aria-label="Discover doors">
        {#each doors as [id, label, hint] (id)}
          <button type="button" onclick={() => go(id)}><strong>{label}</strong><small>{hint}</small></button>
        {/each}
      </nav>
    </section>
  {/if}
</div>

<style>
  .discover { padding: 14px 12px 36px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 26px; }
  .discover section { scroll-margin-top: 128px; min-width: 0; }
  .hero {
    display: flex; align-items: center; gap: 16px; padding: 22px;
    border-radius: var(--radius-panel);
    background:
      radial-gradient(120% 160% at 88% -20%, color-mix(in srgb, var(--accent) 34%, transparent), transparent 58%),
      linear-gradient(140deg, var(--lavender-stage), var(--surface));
    box-shadow: inset 0 0 0 1px var(--separator);
  }
  .hero h2 { font-size: 1.55rem; letter-spacing: -0.025em; line-height: 1.12; }
  .hero p { color: var(--text-2); margin-top: 5px; max-width: 42ch; }
  .hero-mark {
    flex: none; display: grid; place-items: center; width: 52px; height: 52px;
    border-radius: 999px; color: var(--text-1);
    background: color-mix(in srgb, var(--surface) 82%, transparent);
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.4), inset 0 0 0 1px var(--separator), var(--shadow-low);
  }
  /* Collapsing glass section bar: chrome material, never clear where text
     must read. It condenses past the hero (discover.ts hysteresis) and the
     shell's own header stays the chrome owner's. */
  .glass-bar {
    position: sticky; top: var(--discover-sticky-top, calc(58px + env(safe-area-inset-top)));
    z-index: 10; display: flex; align-items: center; gap: 6px;
    padding: 7px; border-radius: 999px;
    background: color-mix(in srgb, var(--surface) 84%, transparent);
    -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.35),
      inset 0 0 0 0.7px color-mix(in srgb, var(--text-1) 9%, transparent), var(--shadow-low);
    transition: padding var(--motion-calm) var(--ease-calm), box-shadow var(--motion-calm) var(--ease-calm);
  }
  .glass-bar.collapsed { padding: 4px; box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.35),
    inset 0 0 0 0.7px color-mix(in srgb, var(--text-1) 12%, transparent), var(--shadow-medium); }
  .glass-bar nav { display: flex; gap: 2px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .glass-bar nav::-webkit-scrollbar { display: none; }
  .glass-bar button {
    flex: none; min-height: var(--target); padding: 0 13px; border: 0; font-size: 0.97rem;
    border-radius: 999px; background: none; color: var(--text-1); font-weight: 620;
  }
  .glass-bar nav button:hover { background: color-mix(in srgb, var(--text-1) 7%, transparent); }
  .glass-bar button:disabled { opacity: 0.45; }
  .glass-bar .refresh { margin-inline-start: auto; color: var(--text-1); display: grid; place-items: center; width: var(--target); padding: 0; }
  .section-head {
    display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap;
    padding: 0 6px 13px;
  }
  .section-head h2 { font-size: 1.3rem; letter-spacing: -0.02em; }
  .section-head small { color: var(--text-3); }
  /* --accent-strong has no dark value (3.82:1 on dark canvas, 3.36:1 on
     dim, 2.88:1 on dim surface), so text and icon doors in this slice read
     in --text-1; the accessible accent shade stays Andrei's decision. */
  .text-door {
    margin-inline-start: auto; min-height: var(--target); padding: 0 10px;
    border: 0; background: none; color: var(--text-1); font-weight: 650;
    text-decoration: underline; text-underline-offset: 3px;
  }
  .mosaic-wrap { container-type: inline-size; }
  .mosaic {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
    grid-auto-rows: 116px; grid-auto-rows: calc((100cqw - 12px) / 3);
    grid-auto-flow: dense;
  }
  @container (min-width: 600px) {
    .mosaic { grid-template-columns: repeat(4, 1fr); grid-auto-rows: calc((100cqw - 18px) / 4); }
  }
  .mosaic-skeleton div {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; grid-auto-rows: 116px;
  }
  .mosaic-skeleton span { border-radius: var(--radius-tile); background: var(--elevated); }
  .mosaic-skeleton .feature { grid-column: span 2; grid-row: span 2; }
  .few { display: grid; gap: 8px; }
  .few button {
    display: flex; align-items: center; gap: 13px; min-height: 68px; padding: 12px 16px;
    border: 1px solid var(--separator); border-radius: var(--radius-card);
    background: var(--surface); text-align: start; color: var(--text-1);
  }
  .few span { display: grid; min-width: 0; }
  .few small { color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .quiet, .end { color: var(--text-2); padding: 4px 6px; }
  .end { text-align: center; padding-top: 18px; font-size: 0.92rem; color: var(--text-3); }
  .load-more { display: grid; place-items: center; padding-top: 18px; }
  .inline-error { color: var(--danger); padding: 12px 6px 0; }
  .topics { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
  .topics button, .topic-still {
    display: flex; align-items: center; gap: 12px; min-height: 64px; min-width: 0;
    padding: 10px 16px 10px 12px; border: 1px solid var(--separator);
    border-radius: var(--radius-card); background: var(--surface);
    text-align: start; color: var(--text-1);
  }
  .topics button:hover { border-color: var(--accent); }
  .rank {
    flex: none; display: grid; place-items: center; width: 32px; height: 32px;
    border-radius: 999px; background: var(--tint); color: var(--text-1);
    font-size: 0.85rem; font-weight: 750; font-variant-numeric: tabular-nums;
  }
  .topic-copy { display: grid; flex: 1; min-width: 0; line-height: 1.25; }
  .topic-copy strong, .topic-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .topic-copy small { color: var(--text-3); }
  .people { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
  .people article {
    display: flex; align-items: center; gap: 10px; min-width: 0; padding: 12px;
    border: 1px solid var(--separator); border-radius: var(--radius-card); background: var(--surface);
  }
  .person {
    display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0;
    min-height: var(--target); padding: 2px; border: 0; background: none;
    text-align: start; color: var(--text-1);
  }
  .person-copy { display: grid; min-width: 0; line-height: 1.3; }
  .person-copy strong { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .person-copy strong bdi, .person-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .person-copy small { color: var(--text-3); }
  .person-copy .bio { color: var(--text-2); }
  .verified {
    flex: none; display: grid; place-items: center; width: 18px; height: 18px;
    border-radius: 999px; background: var(--accent); color: var(--white);
  }
  .reels {
    display: grid; grid-auto-flow: column; grid-auto-columns: 148px; gap: 8px;
    overflow-x: auto; padding-bottom: 6px; scrollbar-width: none;
  }
  .reels::-webkit-scrollbar { display: none; }
  .reel { height: 236px; }
  .doors { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .doors button {
    min-height: 78px; padding: 15px; border: 1px solid var(--separator);
    border-radius: var(--radius-card); text-align: start; color: var(--text-1);
    background: linear-gradient(140deg, var(--surface), color-mix(in srgb, var(--tint) 55%, var(--surface)));
  }
  .doors button:hover { border-color: var(--accent); }
  .doors small { display: block; color: var(--text-2); margin-top: 3px; }
  @media (max-width: 560px) {
    .glass-bar nav button { padding: 0 10px; }
    .people { grid-template-columns: 1fr; }
    .doors { grid-template-columns: repeat(2, 1fr); }
    .hero { padding: 18px; }
  }
  @media (max-width: 380px) {
    .topics { grid-template-columns: 1fr; }
    .glass-bar button { padding: 0 9px; font-size: 0.92rem; }
    .hero-mark { display: none; }
  }
  /* Same material fallbacks as shell.css chrome glass: the in-app setting,
     the OS query, and no backdrop-filter at all — never 84% surface over a
     busy mosaic where the section words must read. */
  :global(:root[data-reduce-transparency]) .glass-bar {
    background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none;
  }
  @media (prefers-reduced-transparency: reduce) {
    .glass-bar { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
  }
  @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    .glass-bar { background: var(--surface); }
  }
  @media (prefers-reduced-motion: reduce) { .glass-bar { transition: none; } }
  :global(:root[data-reduce-motion]) .glass-bar { transition: none; }
  @media (forced-colors: active) {
    .glass-bar, .hero { border: 1px solid GrayText; }
  }
</style>
