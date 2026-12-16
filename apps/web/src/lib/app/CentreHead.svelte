<script lang="ts">
  // Centre header (web design restart R2, native direction re-read
  // 2026-12-15). No slab, border, visible Home title or flower: the traced
  // wordmark at 26, glass objects, and one top edge treatment. The three
  // real Home modes are plain text in the scroll (Andrei 2026-12-16: not
  // buttons or capsules) with Filters and + as equal cells of one shared
  // glass control beside them; only once they scroll away does the feed
  // name appear (exact 8px hysteresis in chrome.ts), so there is never a
  // duplicate row and never a pinned tab row. The one wordmark is always
  // mounted in the same place: the feed name never replaces, doubles or
  // shifts it, and on a narrow screen it floats below the bar instead.
  //
  // The picker expands from the header, anchored at the capsule. It is
  // not a liquid melt and does not claim to be one: no layout animation,
  // the feed does not move. Pinned feeds are real doors, never a fourth
  // invented Home mode; filters are the two saved booleans and no more.
  // The sidebar button is the one deliberate web addition: a browser owns
  // the screen edges native swipes from, so the door is a labelled button.
  import { onMount } from "svelte";
  import Brand from "./Brand.svelte";
  import Icon from "./Icon.svelte";
  import { appErrorMessage, type FeedMode } from "./api";
  import {
    HOME_MODES, badgeLabel, documentTitle, feedModeLabel, headerCapsuleLayout, nextTabsAway,
    pickerFeeds, unreadLabel, viewTitle, type ChromeLoaders, type Go, type OpenPanel, type Thing,
  } from "./chrome";
  import type { ShellView } from "./registry";
  import { activeFeedFilterCount, type FeedFilters } from "./workspace";

  let {
    view, companionName = null, feedMode, onFeedMode, feedFilters,
    onFeedFilter, feedPrefsState, feedPrefsError = "", filterError = "",
    unread = 0, activityLoaded = false, activityMore = false, sidebarOpen = false, onOpenSidebar,
    go, openPanel, loadFeeds,
  }: {
    view: ShellView;
    companionName?: string | null;
    feedMode: FeedMode;
    onFeedMode: (mode: FeedMode) => void;
    feedFilters: FeedFilters;
    onFeedFilter: (key: keyof FeedFilters, value: boolean) => void;
    feedPrefsState: "idle" | "loading" | "ready" | "error";
    feedPrefsError?: string;
    filterError?: string;
    unread?: number;
    activityLoaded?: boolean;
    activityMore?: boolean;
    sidebarOpen?: boolean;
    onOpenSidebar: (event: Event) => void;
    go: Go;
    openPanel: OpenPanel;
    loadFeeds: ChromeLoaders["feeds"];
  } = $props();

  let pickerOpen = $state(false);
  let filtersOpen = $state(false);
  let away = $state(false);
  let width = $state(1024);
  let head = $state<HTMLElement | null>(null);
  let tabsRow = $state<HTMLElement | null>(null);
  let feedButton = $state<HTMLButtonElement | null>(null);
  let filtersButton = $state<HTMLButtonElement | null>(null);
  let pinned = $state<{ phase: "idle" | "loading" | "ready" | "error"; items: Thing[]; error: string }>(
    { phase: "idle", items: [], error: "" },
  );
  const capsule = $derived(headerCapsuleLayout(width, view === "home" && away));
  const filterCount = $derived(activeFeedFilterCount(feedFilters));

  $effect(() => { document.title = documentTitle(view, companionName); });
  $effect(() => {
    if (view !== "home") { pickerOpen = false; filtersOpen = false; away = false; }
  });
  // The feed name unmounts when the plain-text modes return; its picker goes too.
  $effect(() => { if (!away) pickerOpen = false; });

  async function loadPinned() {
    if (pinned.phase === "loading" || pinned.phase === "ready") return;
    pinned = { phase: "loading", items: [], error: "" };
    try {
      pinned = { phase: "ready", items: pickerFeeds(await loadFeeds()), error: "" };
    } catch (error) {
      pinned = { phase: "error", items: [], error: appErrorMessage(error) };
    }
  }
  function togglePicker() {
    pickerOpen = !pickerOpen;
    if (pickerOpen) { filtersOpen = false; void loadPinned(); }
  }
  function close(returnTo: HTMLButtonElement | null) {
    pickerOpen = false; filtersOpen = false; returnTo?.focus();
  }

  onMount(() => {
    width = window.innerWidth;
    const onResize = () => (width = window.innerWidth);
    const onScroll = () => {
      if (view === "home") away = nextTabsAway(away, window.scrollY, tabsRow?.offsetHeight ?? 44);
    };
    const onPointer = (event: PointerEvent) => {
      if ((pickerOpen || filtersOpen) && head && tabsRow
        && !head.contains(event.target as Node) && !tabsRow.contains(event.target as Node)) {
        pickerOpen = false; filtersOpen = false;
      }
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("pointerdown", onPointer);
    };
  });
</script>

{#snippet filterToggles()}
  <p>Saved to your modula preferences. They shape the posts loaded here.</p>
  {#if feedPrefsState === "loading"}
    <p>Loading your saved filters…</p>
  {:else if feedPrefsError}
    <p class="inline-error" role="alert">
      Your saved filters could not be loaded, so none are applied. Changing one
      saves only that one. {feedPrefsError}
    </p>
  {/if}
  <label><input type="checkbox" checked={feedFilters.mediaOnly} disabled={feedPrefsState === "loading"} onchange={(e) => onFeedFilter("mediaOnly", e.currentTarget.checked)} /> Media only</label>
  <label><input type="checkbox" checked={feedFilters.hideModulePosts} disabled={feedPrefsState === "loading"} onchange={(e) => onFeedFilter("hideModulePosts", e.currentTarget.checked)} /> Hide module posts</label>
  {#if filterError}<p class="inline-error" role="alert">{filterError}</p>{/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<header class="centre-head" bind:this={head}
  onkeydown={(e) => { if (e.key === "Escape" && pickerOpen) { e.stopPropagation(); close(feedButton); } }}>
  <div class="centre-head-row">
    <button type="button" class="chrome-glass chrome-circle sidebar-trigger"
      aria-label="Open sidebar" aria-haspopup="dialog" aria-expanded={sidebarOpen}
      onclick={onOpenSidebar}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.8" aria-hidden="true" focusable="false">
        <rect x="3.5" y="5" width="17" height="14" rx="3.5" />
        <path d="M9.5 5v14" /><path d="M6.5 9h.1M6.5 12h.1M6.5 15h.1" stroke-linecap="round" />
      </svg>
    </button>
    {#if view === "home"}
      <h1 class="visually-hidden">Home</h1>
      <span class="mobile-wordmark"><Brand flower={0} label="modula" /></span>
      {#if capsule !== "hidden"}
        <button type="button" class="chrome-glass feed-capsule" class:below={capsule === "below-wordmark"} bind:this={feedButton}
          aria-expanded={pickerOpen} aria-controls="feed-picker" onclick={togglePicker}>
          <span class="feed-capsule-label">{feedModeLabel(feedMode)}</span>
          <svg class:flipped={pickerOpen} width="11" height="11" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
            <path d="m5 9 7 7 7-7" />
          </svg>
        </button>
      {/if}
    {:else}
      <h1>{viewTitle(view, companionName)}</h1>
    {/if}
    <span class="head-spacer"></span>
    <span class="chrome-glass action-group">
      <button type="button" aria-label="Search" onclick={(e) => openPanel("search", e)}>
        <Icon name="search" size={19} />
      </button>
      <button type="button" class="action-cell"
        aria-label={activityLoaded && unread > 0 ? unreadLabel("Activity", unread, activityMore) : "Activity"}
        onclick={() => go("activity")}>
        <Icon name="activity" size={19} />
        {#if activityLoaded && unread > 0}<span class="chrome-badge action-badge" aria-hidden="true">{badgeLabel(unread, activityMore, 9)}</span>{/if}
      </button>
      <button type="button" aria-label="Chats" onclick={() => go("chats")}>
        <Icon name="chat" size={19} />
      </button>
    </span>
  </div>

  {#if view === "home" && pickerOpen}
    <button type="button" class="picker-scrim" aria-label="Close feeds" onclick={() => close(feedButton)}></button>
    <nav class="chrome-glass liquid-picker" id="feed-picker" aria-label="Choose a feed">
      <header>
        <strong>Feeds</strong>
        <button type="button" class="icon-button" aria-label="Close feeds" onclick={() => close(feedButton)}>
          <Icon name="close" size={17} />
        </button>
      </header>
      <div class="picker-scroll">
        {#each HOME_MODES as mode (mode.id)}
          <button type="button" class="picker-row" class:on={feedMode === mode.id}
            aria-current={feedMode === mode.id ? "true" : undefined}
            onclick={() => { pickerOpen = false; onFeedMode(mode.id); feedButton?.focus(); }}>
            <span>{mode.label}</span>
            {#if feedMode === mode.id}<span class="picker-check"><Icon name="check" size={16} /></span>{/if}
          </button>
        {/each}
        <h2 class="picker-section">Pinned feeds</h2>
        {#if pinned.phase === "loading" || pinned.phase === "idle"}
          <p class="picker-note" role="status">Loading your pinned feeds…</p>
        {:else if pinned.phase === "error"}
          <p class="picker-note" role="alert">Your pinned feeds could not be loaded. {pinned.error}</p>
          <button type="button" class="picker-row" onclick={() => { pinned = { phase: "idle", items: [], error: "" }; void loadPinned(); }}>Try again</button>
        {:else}
          {#each pinned.items as item (item.key)}
            <button type="button" class="picker-row" onclick={() => { pickerOpen = false; go(item.view, item.params); }}>
              <bdi>{item.label}</bdi>
            </button>
          {/each}
          {#if !pinned.items.length}<p class="picker-note">No other pinned feeds yet.</p>{/if}
        {/if}
        <h2 class="picker-section">Show in this feed</h2>
        <div class="picker-filters">{@render filterToggles()}</div>
        <button type="button" class="picker-row" onclick={() => { pickerOpen = false; go("feeds"); }}>My Feeds</button>
      </div>
    </nav>
  {/if}
</header>

{#if view === "home"}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="feed-row" bind:this={tabsRow}
    onkeydown={(e) => { if (e.key === "Escape" && filtersOpen) { e.stopPropagation(); close(filtersButton); } }}>
    <nav class="feed-names" aria-label="Home feeds">
      {#each HOME_MODES as mode (mode.id)}
        <button type="button" class:on={feedMode === mode.id}
          aria-current={feedMode === mode.id ? "true" : undefined}
          onclick={() => onFeedMode(mode.id)}>{mode.label}</button>
      {/each}
    </nav>
    <span class="chrome-glass action-group feed-tools">
      <button type="button" class="filters-button" bind:this={filtersButton}
        aria-label={filterCount ? `Filters, ${filterCount} on` : "Filters"}
        aria-expanded={filtersOpen} aria-controls="feed-filters"
        onclick={() => { filtersOpen = !filtersOpen; if (filtersOpen) pickerOpen = false; }}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2.2" /><circle cx="10" cy="17" r="2.2" />
        </svg>
        {#if filterCount}<span class="filter-dot" aria-hidden="true"></span>{/if}
      </button>
      <button type="button" aria-label="Add or pin feeds" onclick={() => go("feeds")}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      {#if filtersOpen}
        <div class="filter-menu" id="feed-filters" role="group" aria-label="Feed filters">
          {@render filterToggles()}
        </div>
      {/if}
    </span>
  </div>
{/if}
