<script lang="ts">
  // B3: commands and search, built leaf-side for B1 to swap into Shell's
  // search panel body at merge (APPLY.md allowlist). The panel chrome —
  // full-body slide down, Esc, focus trap, close — stays Shell's.
  //
  // B1 hunk: replace the panel === "search" body with
  //   <SearchPanel {...surface()} onCommand={runCommand} initialQuery={searchQuery} />
  // and delete Shell's search state/runSearch/commands derived; the topic
  // door keeps setting searchQuery before openPanel("search"), and a
  // non-empty initialQuery runs once on mount. This component focuses its
  // own input, so Shell's searchInput ref can go with the old body.
  //
  // Keyboard model, explicit: Enter always searches modula, never runs a
  // highlighted row. ArrowDown/ArrowUp move through commands, suggestions
  // and results; Home/End jump while a row is focused; Esc is Shell's.
  // No combobox roles are claimed — a labelled search form and real buttons.
  import { onMount, untrack } from "svelte";
  import Icon from "../../Icon.svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage, searchTypeLabel } from "../../api";
  import { createRequestSequencer, runLatest } from "../../requests";
  import { COMMANDS, type CommandId } from "../../workspace";
  import type { SurfaceProps } from "../contract";
  import {
    SCOPE_ENTITY_TYPES, createSearchApi, highlightParts, rankCommands,
    rateLimitBackoffMs, resultDestination, scopeFor, unopenableNote,
    type RecentSearch, type SavedSearch, type SearchFilters,
    type SearchResult, type SearchScope, type SearchSort, type Suggestion,
  } from "./search";

  let {
    session, go, onIdentity, onPost, onCommand, initialQuery = "",
  }: SurfaceProps & {
    onCommand: (id: CommandId) => void;
    initialQuery?: string;
  } = $props();

  const search = untrack(() => createSearchApi(session));
  const searchRequests = createRequestSequencer();
  const suggestionRequests = createRequestSequencer();

  let root = $state<HTMLElement | null>(null);
  let input = $state<HTMLInputElement | null>(null);
  let query = $state(untrack(() => initialQuery));
  let scope = $state<SearchScope>("all");
  let sort = $state<SearchSort>("relevance");
  let hasMedia = $state(false);
  let hasLink = $state(false);
  // Filters a recent/saved search carried that the buttons cannot say
  // exactly. Kept whole until a control changes, never silently widened.
  let carried = $state<SearchFilters | null>(null);
  let carriedLabel = $state("");

  let loadState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let error = $state("");
  let results = $state<SearchResult[]>([]);
  let nextCursor = $state<string | null>(null);
  let searchedQuery = $state("");
  let searchedFilters = $state<SearchFilters>({});
  let preview = $state<SearchResult | null>(null);
  let moreBusy = $state(false);
  let moreError = $state("");

  let suggestions = $state<Suggestion[]>([]);
  let quietUntil = 0;

  let recent = $state<RecentSearch[]>([]);
  let saved = $state<SavedSearch[]>([]);
  let listsError = $state("");
  let busy = $state(false);
  let saveOpen = $state(false);
  let saveName = $state("");
  let saveError = $state("");

  const commands = $derived(rankCommands(query, COMMANDS).slice(0, 8));
  const SCOPES: { id: SearchScope; label: string }[] = [
    { id: "all", label: "Everything" },
    { id: "profiles", label: "Identities" },
    { id: "posts", label: "Posts" },
    { id: "modules", label: "Modules" },
  ];
  const SORTS: { id: SearchSort; label: string }[] = [
    { id: "relevance", label: "Best match" },
    { id: "recent", label: "Newest" },
    { id: "oldest", label: "Oldest" },
  ];
  const date = (value?: string) => {
    if (!value) return "";
    const at = new Date(value);
    return Number.isNaN(at.getTime())
      ? ""
      : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(at);
  };

  function controlFilters(): SearchFilters {
    return {
      entityTypes: SCOPE_ENTITY_TYPES[scope],
      sort,
      ...(scope === "posts" && hasMedia ? { hasMedia: true } : {}),
      ...(scope === "posts" && hasLink ? { hasLink: true } : {}),
    };
  }

  function controlChanged() {
    carried = null;
    carriedLabel = "";
  }

  async function run(text: string, filters: SearchFilters) {
    const q = text.trim();
    if (!q) return;
    loadState = "loading";
    error = "";
    moreError = "";
    preview = null;
    saveOpen = false;
    saveError = "";
    try {
      const result = await runLatest(searchRequests, () => search.search(q, filters));
      if (result.stale) return;
      results = result.value.results;
      nextCursor = result.value.nextCursor;
      searchedQuery = q;
      searchedFilters = filters;
      loadState = "ready";
    } catch (e) {
      const backoff = rateLimitBackoffMs(e);
      if (backoff) quietUntil = Date.now() + backoff;
      error = appErrorMessage(e);
      loadState = "error";
    }
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void run(query, carried ?? controlFilters());
  }

  async function more() {
    if (!nextCursor || moreBusy) return;
    moreBusy = true;
    moreError = "";
    const isCurrent = searchRequests.capture();
    try {
      const page = await search.search(searchedQuery, searchedFilters, nextCursor);
      if (!isCurrent()) return;
      const seen = new Set(results.map((r) => `${r.entityType}:${r.entityId}`));
      results = [...results, ...page.results.filter((r) => !seen.has(`${r.entityType}:${r.entityId}`))];
      nextCursor = page.nextCursor;
    } catch (e) {
      if (isCurrent()) moreError = appErrorMessage(e);
    } finally {
      moreBusy = false;
    }
  }

  /** A recent or saved search, filters and all. Controls follow when they
   *  can say the filters exactly; otherwise the filters ride along whole. */
  function runStored(text: string, filters: SearchFilters, label: string) {
    query = text;
    const mapped = scopeFor(filters.entityTypes);
    const simple = mapped !== null
      && Object.keys(filters).every((k) => ["entityTypes", "sort", "limit", "hasMedia", "hasLink"].includes(k))
      && (mapped === "posts" || (!filters.hasMedia && !filters.hasLink));
    if (simple && mapped) {
      scope = mapped;
      sort = filters.sort ?? "relevance";
      hasMedia = filters.hasMedia === true;
      hasLink = filters.hasLink === true;
      carried = null;
      carriedLabel = "";
    } else {
      carried = filters;
      carriedLabel = label;
    }
    void run(text, filters);
  }

  function open(result: SearchResult) {
    const destination = resultDestination(result);
    if (!destination) return;
    if (destination.view === "post") onPost(destination.params.id);
    else if (destination.view === "identity") onIdentity(destination.params.handle);
    else go(destination.view, destination.params);
  }

  async function guard(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    listsError = "";
    try { await work(); } catch (e) { listsError = appErrorMessage(e); } finally { busy = false; }
  }

  const clearRecent = () => guard(async () => { await search.deleteRecent(); recent = []; });
  const dropRecent = (id: string) => guard(async () => {
    await search.deleteRecent(id);
    recent = recent.filter((r) => r.id !== id);
  });
  const dropSaved = (id: string) => guard(async () => {
    await search.deleteSaved(id);
    saved = saved.filter((s) => s.id !== id);
  });

  async function saveSearch(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !saveName.trim() || !searchedQuery) return;
    busy = true;
    saveError = "";
    try {
      const created = await search.createSaved(saveName.trim(), searchedQuery, searchedFilters);
      if (created.id) saved = [created, ...saved.filter((s) => s.id !== created.id)];
      saveOpen = false;
    } catch (e) {
      saveError = appErrorMessage(e);
    } finally {
      busy = false;
    }
  }

  // Suggestions: one debounced read per pause, minimum two characters,
  // sequenced so a stale answer never renders, silent while rate-limited.
  // A failed suggestion read shows nothing — commands and Enter still work.
  $effect(() => {
    const q = query.trim();
    if (q.length < 2) { suggestions = []; return; }
    const timer = setTimeout(() => {
      if (Date.now() < quietUntil) return;
      void runLatest(suggestionRequests, () => search.suggestions(q))
        .then((r) => { if (!r.stale) suggestions = r.value; })
        .catch((e) => {
          const backoff = rateLimitBackoffMs(e);
          if (backoff) quietUntil = Date.now() + backoff;
          suggestions = [];
        });
    }, 250);
    return () => clearTimeout(timer);
  });

  function keys(event: KeyboardEvent) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || !root) return;
    const rows = [...root.querySelectorAll<HTMLElement>("[data-search-nav]")];
    if (!rows.length) return;
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if ((event.key === "Home" || event.key === "End") && at === -1) return;
    if (event.key === "ArrowUp" && at === -1) return;
    event.preventDefault();
    if (event.key === "Home") rows[0].focus();
    else if (event.key === "End") rows[rows.length - 1].focus();
    else if (event.key === "ArrowDown") rows[Math.min(at + 1, rows.length - 1)].focus();
    else if (at <= 0) input?.focus();
    else rows[at - 1].focus();
  }

  onMount(() => {
    input?.focus();
    void (async () => {
      const [recentResult, savedResult] = await Promise.allSettled([search.recent(), search.saved()]);
      if (recentResult.status === "fulfilled") recent = recentResult.value;
      if (savedResult.status === "fulfilled") saved = savedResult.value;
      const failed = [recentResult, savedResult].find((r) => r.status === "rejected");
      if (failed?.status === "rejected") listsError = appErrorMessage(failed.reason);
    })();
    if (initialQuery.trim()) void run(initialQuery, controlFilters());
  });
</script>

{#snippet marked(text: string)}
  {#each highlightParts(text, searchedQuery || query) as part, i (i)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -- arrow keys only move focus between real buttons -->
<div class="search-panel" bind:this={root} onkeydown={keys}>
  <form class="search-form" onsubmit={submit}>
    <div class="search-field large">
      <Icon name="search" size={21} />
      <label class="visually-hidden" for="global-search">Search modula</label>
      <input
        id="global-search"
        type="search"
        placeholder="Search identities, posts, modules…"
        autocomplete="off"
        bind:value={query}
        bind:this={input}
      />
      {#if query}
        <button type="button" class="clear" aria-label="Clear search"
          onclick={() => { query = ""; input?.focus(); }}><Icon name="close" size={15} /></button>
      {/if}
    </div>
    <button class="button primary" type="submit" disabled={!query.trim()}>Search</button>
  </form>
  <p class="hint">
    Enter searches modula. Arrow keys move through commands and results.
    Searches you run while signed in are kept in your recent searches below.
  </p>

  <div class="controls" role="group" aria-label="Search scope">
    {#each SCOPES as option (option.id)}
      <button
        type="button"
        class="scope"
        class:on={!carried && scope === option.id}
        aria-pressed={!carried && scope === option.id}
        onclick={() => { scope = option.id; controlChanged(); }}
      >{option.label}</button>
    {/each}
    <label class="sort">
      <span class="visually-hidden">Sort results</span>
      <select
        value={sort}
        onchange={(e) => { sort = e.currentTarget.value as SearchSort; controlChanged(); }}
      >
        {#each SORTS as option (option.id)}<option value={option.id}>{option.label}</option>{/each}
      </select>
    </label>
    {#if !carried && scope === "posts"}
      <button type="button" class="toggle" class:on={hasMedia} aria-pressed={hasMedia}
        onclick={() => (hasMedia = !hasMedia)}>With media</button>
      <button type="button" class="toggle" class:on={hasLink} aria-pressed={hasLink}
        onclick={() => (hasLink = !hasLink)}>With a link</button>
    {/if}
  </div>
  {#if carried}
    <p class="hint">
      Filters from {carriedLabel} are applied exactly as saved.
      <button type="button" class="text-link" onclick={controlChanged}>Clear them</button>
    </p>
  {/if}

  {#if commands.length}
    <h3 class="section-label">{query.trim() ? "Commands" : "Go to"}</h3>
    <nav class="rows" aria-label="Commands">
      {#each commands as command (command.id)}
        <button type="button" data-search-nav onclick={() => onCommand(command.id)}>
          <span><strong>{command.label}</strong><small>{command.hint}</small></span>
          <Icon name="arrow-right" size={16} />
        </button>
      {/each}
    </nav>
  {/if}

  {#if suggestions.length && query.trim().length >= 2}
    <h3 class="section-label">Suggestions</h3>
    <div class="rows" aria-label="Suggestions">
      {#each suggestions as suggestion (suggestion.source + suggestion.query)}
        <button type="button" data-search-nav onclick={() => { query = suggestion.query; void run(suggestion.query, carried ?? controlFilters()); }}>
          <span>
            <strong><bdi>{suggestion.label}</bdi></strong>
            <small>{suggestion.source === "recent-search" ? "Recent search" : searchTypeLabel(suggestion.entityType ?? "")}</small>
          </span>
          <Icon name="search" size={16} />
        </button>
      {/each}
    </div>
  {/if}

  {#if loadState === "idle"}
    {#if listsError}<p class="error" role="alert">{listsError}</p>{/if}
    {#if recent.length}
      <section aria-label="Recent searches">
        <div class="list-head">
          <h3>Recent</h3>
          <button type="button" class="text-link" disabled={busy} onclick={clearRecent}>Clear recent</button>
        </div>
        <div class="rows">
          {#each recent as item (item.id)}
            <div class="stored">
              <button type="button" data-search-nav onclick={() => runStored(item.query, item.filters, "a recent search")}>
                <span><strong><bdi>{item.query}</bdi></strong>{#if item.searchedAt}<small>{date(item.searchedAt)}</small>{/if}</span>
              </button>
              <button type="button" class="text-link" disabled={busy} aria-label="Remove recent search {item.query}" onclick={() => dropRecent(item.id)}>Remove</button>
            </div>
          {/each}
        </div>
      </section>
    {/if}
    {#if saved.length}
      <section aria-label="Saved searches">
        <div class="list-head"><h3>Saved</h3></div>
        <div class="rows">
          {#each saved as item (item.id)}
            <div class="stored">
              <button type="button" data-search-nav onclick={() => runStored(item.query, item.filters, "a saved search")}>
                <span><strong><bdi>{item.name}</bdi></strong><small><bdi>{item.query}</bdi></small></span>
              </button>
              <button type="button" class="text-link" disabled={busy} aria-label="Delete saved search {item.name}" onclick={() => dropSaved(item.id)}>Delete</button>
            </div>
          {/each}
        </div>
      </section>
    {/if}
    {#if !recent.length && !saved.length && !listsError}
      <div class="intro">
        <span class="section-state-icon"><Icon name="search" size={26} /></span>
        <h2>Find your people and your modules</h2>
        <p>Search across identities, posts and the Product Hub. Press Esc to come back.</p>
      </div>
    {/if}
  {:else if loadState === "loading"}
    <SectionState kind="loading" rows={4} />
  {:else if loadState === "error"}
    <SectionState kind="error" title="Search did not work" message={error}
      retry={() => void run(query, carried ?? controlFilters())} />
  {:else if results.length === 0}
    <SectionState kind="empty" title="Nothing found"
      message={carried || scope !== "all"
        ? "Nothing matches with these filters. Clear the scope or try other words."
        : "No identity, post or module matches that yet."} />
    {#if carried || scope !== "all"}
      <button type="button" class="button secondary"
        onclick={() => { scope = "all"; hasMedia = false; hasLink = false; controlChanged(); void run(query, { sort }); }}>
        Search everything instead
      </button>
    {/if}
  {:else}
    <div class="list-head">
      <p class="count" aria-live="polite">
        {results.length} {results.length === 1 ? "result" : "results"} loaded{nextCursor ? ", more behind them" : ""}
      </p>
      <button type="button" class="text-link" onclick={() => { saveOpen = !saveOpen; saveName = searchedQuery; saveError = ""; }}>
        Save this search
      </button>
    </div>
    {#if saveOpen}
      <form class="save-form" onsubmit={saveSearch}>
        <label>
          <span class="visually-hidden">Saved search name</span>
          <input type="text" maxlength="120" bind:value={saveName} />
        </label>
        <button class="button primary small" type="submit" disabled={busy || !saveName.trim()}>Save</button>
      </form>
      {#if saveError}<p class="error" role="alert">{saveError}</p>{/if}
    {/if}

    <div class="results" class:split={preview !== null}>
      <div class="cards">
        {#each results as result (result.entityType + ":" + result.entityId)}
          {@const destination = resultDestination(result)}
          <article class="card" class:selected={preview?.entityId === result.entityId && preview?.entityType === result.entityType}>
            <span class="chip">{searchTypeLabel(result.entityType)}</span>
            <h3 dir="auto">{@render marked(result.title ?? result.handle ?? searchTypeLabel(result.entityType))}</h3>
            {#if result.handle}<p class="meta"><bdi>@{result.handle}</bdi>{#if result.authorDisplayName} · <bdi>{result.authorDisplayName}</bdi>{/if}</p>{/if}
            {#if result.publisher}<p class="meta"><bdi>{result.publisher}</bdi>{#if result.version} · {result.version}{/if}</p>{/if}
            {#if result.affiliations.length}
              <p class="chip-row">{#each result.affiliations as name (name)}<span class="chip affiliation"><bdi>{name}</bdi></span>{/each}</p>
            {/if}
            {#if result.excerpt}<p dir="auto">{@render marked(result.excerpt)}</p>{/if}
            {#if result.createdAt}<small>{date(result.createdAt)}</small>{/if}
            <div class="actions">
              {#if destination}
                <button type="button" class="button secondary small" data-search-nav onclick={() => open(result)}>
                  Open {searchTypeLabel(result.entityType).toLowerCase()}
                </button>
              {:else}
                <small>{unopenableNote(result)}</small>
                {#if result.entityType === "module" || result.entityType === "module-release"}
                  <button type="button" class="text-link" data-search-nav onclick={() => go("modules")}>Open Modules</button>
                {/if}
              {/if}
              <button type="button" class="text-link" data-search-nav onclick={() => (preview = result)}>Preview</button>
            </div>
          </article>
        {/each}
        {#if moreError}<p class="error" role="alert">{moreError}</p>{/if}
        {#if nextCursor}
          <button type="button" class="button secondary" disabled={moreBusy} onclick={more}>
            {moreBusy ? "Loading…" : "Load more results"}
          </button>
        {/if}
      </div>

      {#if preview}
        <aside class="preview" aria-label="Search index preview">
          <div class="list-head">
            <span class="chip">{searchTypeLabel(preview.entityType)}</span>
            <button type="button" class="text-link" onclick={() => (preview = null)}>Close preview</button>
          </div>
          <h3 dir="auto">{preview.title ?? preview.handle ?? searchTypeLabel(preview.entityType)}</h3>
          {#if preview.handle}<p class="meta"><bdi>@{preview.handle}</bdi></p>{/if}
          {#if preview.authorDisplayName}<p class="meta"><bdi>{preview.authorDisplayName}</bdi></p>{/if}
          {#if preview.publisher}<p class="meta"><bdi>{preview.publisher}</bdi>{#if preview.version} · {preview.version}{/if}</p>{/if}
          {#if preview.affiliations.length}
            <p class="chip-row">{#each preview.affiliations as name (name)}<span class="chip affiliation"><bdi>{name}</bdi></span>{/each}</p>
          {/if}
          {#if preview.excerpt}<p dir="auto">{preview.excerpt}</p>{/if}
          {#if preview.createdAt}<small>{date(preview.createdAt)}</small>{/if}
          <p class="hint">What the search index holds — open it for the real thing.</p>
          {#if resultDestination(preview)}
            <button type="button" class="button primary small" onclick={() => preview && open(preview)}>
              Open {searchTypeLabel(preview.entityType).toLowerCase()}
            </button>
          {:else}
            <small>{unopenableNote(preview)}</small>
          {/if}
        </aside>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* R3: native Search body (map 3 §3) inside Shell's full-body panel —
     one glass capsule field, word scopes with a 3.5px accent underline,
     list rows on the panel, never bordered result cards. Panel travel and
     frost stay chrome-owned; this lazy body must not restyle the shell. */
  .search-panel { display: grid; gap: 12px; align-content: start; max-width: var(--readable); margin-inline: auto; width: 100%; }
  .search-panel > * { min-width: 0; }
  .search-form { display: flex; gap: 10px; flex-wrap: nowrap; margin: 0; }
  .search-form > .button { flex: none; padding-inline: 18px; }
  .search-form input::-webkit-search-cancel-button { display: none; }
  .search-form .search-field input:focus-visible { outline: none; }
  .search-form .search-field {
    flex: 1 1 auto; min-width: 0; min-height: 52px; padding-inline: 16px 6px; font-size: 1.02rem;
    border-color: transparent;
    background: color-mix(in srgb, var(--surface) 86%, transparent);
    -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.3), var(--shadow-low);
  }
  .search-form .search-field:focus-within { box-shadow: 0 0 0 2px var(--accent); }
  .clear { display: grid; place-items: center; width: 44px; height: 44px; flex: none;
    border: 0; border-radius: 999px; background: none; color: var(--text-2); cursor: pointer; }
  .hint { margin: 0; color: var(--text-3); font-size: 0.88rem; line-height: 1.45; }
  .error { margin: 0; color: var(--danger); }
  .controls {
    display: flex; flex-wrap: wrap; gap: 2px 18px; align-items: center;
    border-bottom: 1px solid var(--separator);
  }
  .scope {
    position: relative; min-height: 48px; padding: 0 1px; border: 0; background: none;
    color: var(--text-2); font: inherit; font-weight: 550; cursor: pointer;
  }
  .scope.on { color: var(--text-1); font-weight: 750; }
  .scope.on::after {
    content: ""; position: absolute; inset-inline: 0; bottom: -1px; height: 3.5px;
    border-radius: 999px; background: var(--accent);
  }
  .toggle {
    min-height: 44px; padding: 0 14px; border: 1px solid var(--separator);
    border-radius: 999px; background: var(--surface); color: var(--text-1);
    font: inherit; cursor: pointer; margin-block: 4px;
  }
  .toggle.on { background: var(--tint); border-color: var(--accent); font-weight: 700; }
  .sort { margin-inline-start: auto; }
  .sort select {
    min-height: 44px; max-width: 100%; border: 0; border-radius: 999px;
    background: var(--elevated); color: var(--text-1); font: inherit; font-size: 0.92rem; padding-inline: 12px;
  }
  .section-label {
    margin: 14px 2px 0; color: var(--text-3); font-size: 0.8rem;
    font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase;
  }
  .rows { display: grid; }
  .rows > button, .stored { border-bottom: 1px solid var(--separator); }
  .rows > button, .stored > button:first-child {
    display: flex; justify-content: space-between; align-items: center; gap: 12px;
    min-height: 56px; padding: 8px 6px; text-align: start; font: inherit;
    border: 0; border-radius: 0; background: none; color: var(--text-1); cursor: pointer;
  }
  .rows > button { border-bottom: 1px solid var(--separator); }
  .rows > button:hover, .stored > button:first-child:hover { background: var(--elevated); }
  .rows span { display: grid; gap: 1px; min-width: 0; }
  .rows small, .meta, .card small, .preview small { color: var(--text-3); }
  .stored { display: flex; align-items: center; gap: 8px; }
  .stored > button:first-child { flex: 1; min-width: 0; }
  .list-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
  .list-head h3, .count { margin: 0; }
  .count { color: var(--text-2); }
  .save-form { display: flex; gap: 10px; flex-wrap: wrap; }
  .save-form label { flex: 1 1 200px; }
  .save-form input {
    width: 100%; min-height: 48px; box-sizing: border-box; padding-inline: 16px;
    border: 1px solid var(--separator); border-radius: 999px;
    background: var(--surface); color: var(--text-1); font: inherit;
  }
  .results.split { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 20px; align-items: start; }
  .cards { display: grid; }
  .card {
    display: grid; gap: 5px; justify-items: start; padding: 16px 6px;
    border-bottom: 1px solid var(--separator); color: var(--text-1);
  }
  .card.selected { box-shadow: inset 3px 0 0 var(--accent); padding-inline-start: 14px; }
  .card h3 { font-size: 1.08rem; letter-spacing: -0.01em; }
  .preview {
    display: grid; gap: 6px; justify-items: start; padding: 18px;
    border: 1px solid var(--separator); border-radius: var(--radius-l);
    background: var(--surface); color: var(--text-1); position: sticky; top: 12px;
  }
  .card h3, .card p, .preview h3, .preview p { margin: 0; overflow-wrap: anywhere; }
  .preview .list-head { justify-self: stretch; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; margin-top: 4px; }
  mark { background: var(--tint); color: inherit; border-radius: 3px; }
  .intro { display: grid; gap: 8px; justify-items: center; text-align: center; padding: 36px 16px; color: var(--text-2); }
  .intro h2, .intro p { margin: 0; }
  button:focus-visible, select:focus-visible, input:focus-visible {
    outline: 2px solid var(--accent); outline-offset: 2px;
  }
  @media (max-width: 760px) {
    .results.split { grid-template-columns: minmax(0, 1fr); }
    .preview { position: static; order: -1; }
    .sort { margin-inline-start: 0; }
  }
  @media (prefers-reduced-transparency: reduce) {
    .search-form .search-field { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
  }
  :global(:root[data-reduce-transparency]) .search-form .search-field {
    background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none;
  }
</style>
