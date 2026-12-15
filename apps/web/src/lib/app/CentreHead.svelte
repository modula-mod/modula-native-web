<script lang="ts">
  // Centre header (web v4, B2 leaf — B1 mounts it in place of Shell's inline
  // <header class="centre-head">; see the PR for the exact swap).
  //
  // Andrei's settled design (2026-12-15): the current feed name sits in the
  // top bar next to the logo at EVERY scroll position, tapping it expands
  // the liquid header itself with the feeds inside it, and picking one melts
  // it back. No floating selected-feed pill, no duplicate tab row that
  // unmounts on scroll, and Filters stays a real button beside it — reachable
  // scrolled, which the old header was not. Plain buttons + Tab, not a
  // half-implemented menu role; Esc and outside click close and return focus.
  //
  // Feeds are the three real Home modes plus pinned feeds from GET /v1/feeds,
  // loaded on first open only. A pinned feed opens that feed; it is never
  // dressed up as a fourth /v1/feed/home mode the deployed server has not got.
  import { onMount } from "svelte";
  import Brand from "./Brand.svelte";
  import Icon from "./Icon.svelte";
  import { appErrorMessage, type FeedMode } from "./api";
  import {
    HOME_MODES, documentTitle, feedModeLabel, pickerFeeds, viewTitle,
    type ChromeLoaders, type Go, type OpenPanel, type Thing,
  } from "./chrome";
  import type { ShellView } from "./registry";
  import { activeFeedFilterCount, type FeedFilters } from "./workspace";

  let {
    view, companionName = null, feedMode, onFeedMode, feedFilters,
    onFeedFilter, feedPrefsState, feedPrefsError = "", filterError = "",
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
    go: Go;
    openPanel: OpenPanel;
    loadFeeds: ChromeLoaders["feeds"];
  } = $props();

  let pickerOpen = $state(false);
  let filtersOpen = $state(false);
  let head = $state<HTMLElement | null>(null);
  let feedButton = $state<HTMLButtonElement | null>(null);
  let filtersButton = $state<HTMLButtonElement | null>(null);
  let pinned = $state<{ phase: "idle" | "loading" | "ready" | "error"; items: Thing[]; error: string }>(
    { phase: "idle", items: [], error: "" },
  );

  // The document title follows the view — it never did before.
  $effect(() => { document.title = documentTitle(view, companionName); });
  // Leaving Home closes both disclosures; nothing floats over another view.
  $effect(() => { if (view !== "home") { pickerOpen = false; filtersOpen = false; } });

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
    const onPointer = (event: PointerEvent) => {
      if ((pickerOpen || filtersOpen) && head && !head.contains(event.target as Node)) {
        pickerOpen = false; filtersOpen = false;
      }
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<header class="centre-head" bind:this={head}
  onkeydown={(e) => { if (e.key === "Escape" && (pickerOpen || filtersOpen)) { e.stopPropagation(); close(pickerOpen ? feedButton : filtersButton); } }}>
  <div class="centre-head-row">
    <span class="mobile-wordmark"><Brand flower={30} /></span>
    <h1>{viewTitle(view, companionName)}</h1>
    {#if view === "home"}
      <button type="button" class="liquid-feed" bind:this={feedButton}
        aria-expanded={pickerOpen} aria-controls="feed-picker" onclick={togglePicker}>
        {feedModeLabel(feedMode)} <span aria-hidden="true">{pickerOpen ? "▴" : "▾"}</span>
      </button>
      <div class="feed-filters">
        <button type="button" class="filters-button" bind:this={filtersButton}
          aria-expanded={filtersOpen} aria-controls="feed-filters"
          onclick={() => { filtersOpen = !filtersOpen; if (filtersOpen) pickerOpen = false; }}>
          Filters{#if activeFeedFilterCount(feedFilters)} <span class="filter-count">{activeFeedFilterCount(feedFilters)}</span>{/if}
        </button>
        {#if filtersOpen}
          <div class="filter-menu" id="feed-filters" role="group" aria-label="Feed filters">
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
          </div>
        {/if}
      </div>
    {/if}
    <button type="button" class="icon-button mobile-search" aria-label="Search" onclick={(e) => openPanel("search", e)}>
      <Icon name="search" size={21} />
    </button>
  </div>

  {#if view === "home" && pickerOpen}
    <nav class="liquid-picker" id="feed-picker" aria-label="Choose a feed">
      {#each HOME_MODES as mode (mode.id)}
        <button type="button" class:on={feedMode === mode.id}
          aria-current={feedMode === mode.id ? "true" : undefined}
          onclick={() => { pickerOpen = false; onFeedMode(mode.id); feedButton?.focus(); }}>{mode.label}</button>
      {/each}
      {#if pinned.phase === "loading" || pinned.phase === "idle"}
        <p class="picker-note" role="status">Loading your pinned feeds…</p>
      {:else if pinned.phase === "error"}
        <p class="picker-note" role="alert">Your pinned feeds could not be loaded. {pinned.error}</p>
        <button type="button" onclick={() => { pinned = { phase: "idle", items: [], error: "" }; void loadPinned(); }}>Try again</button>
      {:else}
        {#each pinned.items as item (item.key)}
          <button type="button" onclick={() => { pickerOpen = false; go(item.view, item.params); }}>
            <bdi>{item.label}</bdi>
          </button>
        {/each}
        {#if !pinned.items.length}<p class="picker-note">No other pinned feeds yet.</p>{/if}
      {/if}
      <button type="button" onclick={() => { pickerOpen = false; go("feeds"); }}>My Feeds</button>
    </nav>
  {/if}
</header>

<style>
  .centre-head-row { flex-wrap: wrap; }
  .liquid-feed { min-height: 44px; }
  .filters-button { min-height: 44px; }
  .feed-filters { position: relative; margin-inline-start: auto; }
  /* The picker scrolls inside the header; the page never scrolls behind it. */
  .liquid-picker {
    max-height: min(60dvh, 420px); overflow-y: auto; overscroll-behavior: contain;
  }
  .liquid-picker button { min-height: 48px; overflow: hidden; }
  .liquid-picker bdi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .picker-note {
    grid-column: 1 / -1; padding: 4px 6px; color: var(--text-3); font-size: 0.9rem;
  }
  @media (max-width: 700px) { .feed-filters { margin-inline-start: 0; } }
</style>
