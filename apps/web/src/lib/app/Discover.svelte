<script lang="ts">
  // The dedicated Discover surface: one mosaic over the real discover,
  // explore, search and trending data the server already returns. Nothing
  // here invents a result, a count or a ranking: suggested identities and
  // trending topics come from the discover call in api.ts, explore posts
  // from its explore call (server order, cursor-paged), and search results
  // from its search call. No ranking beyond the server's own order is
  // claimed — the server does not describe one, so none is made.
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import PostRow from "./PostRow.svelte";
  import SectionState from "./SectionState.svelte";
  import {
    appErrorMessage,
    discoverMosaic,
    followButtonLabel,
    searchTypeLabel,
    type AppApi,
    type Discover,
    type Identity,
    type Post,
    type SearchCard,
  } from "./api";
  import { createRequestSequencer } from "./requests";

  let {
    api,
    myHandle,
    loadState,
    error,
    data,
    explorePosts,
    exploreError,
    exploreMore,
    exploreMoreBusy,
    followBusy,
    followError,
    onRetry,
    onLoadMore,
    onToggleFollow,
    onIdentity,
    go,
    onTopicSearch,
  }: {
    api: AppApi;
    myHandle: string;
    loadState: "idle" | "loading" | "ready" | "error";
    error: string;
    data: Discover;
    explorePosts: Post[];
    exploreError: string;
    exploreMore: boolean;
    exploreMoreBusy: boolean;
    followBusy: string;
    followError: string;
    onRetry: () => void;
    onLoadMore: () => void;
    onToggleFollow: (person: Identity) => void;
    onIdentity: (handle: string) => void;
    go: (view: string) => void;
    onTopicSearch: (topic: { label: string; tag?: string }, event: MouseEvent) => void;
  } = $props();

  const mosaic = $derived(discoverMosaic(explorePosts));

  // Surface search: the real search index, guarded by the requests.ts
  // sequencer so a slow earlier query can never land over a newer one.
  const searchRequests = createRequestSequencer();
  let searchQuery = $state("");
  let searchState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let searchError = $state("");
  let searchResults = $state<SearchCard[]>([]);

  async function runSurfaceSearch(event?: SubmitEvent) {
    event?.preventDefault();
    const query = searchQuery.trim();
    if (!query) return;
    const isCurrent = searchRequests.begin();
    searchState = "loading";
    searchError = "";
    try {
      const results = await api.search(query, "all");
      if (!isCurrent()) return;
      searchResults = results;
      searchState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      searchError = appErrorMessage(e);
      searchState = "error";
    }
  }
</script>

{#snippet personRow(person: Identity)}
  <div class="person-row">
    <button type="button" class="person-main" onclick={() => person.handle && onIdentity(person.handle)}>
      <Avatar identity={person} size={44} />
      <span class="person-copy">
        <strong>
          {person.displayName}
          {#if person.isVerified}<span class="verified"><Icon name="check" size={12} /></span>{/if}
        </strong>
        <small>@{person.handle}{person.affiliations.length ? " · " + person.affiliations[0] : ""}</small>
        {#if person.bio}<small class="person-bio">{person.bio}</small>{/if}
      </span>
    </button>
    {#if person.handle !== myHandle && person.id}
      <button
        type="button"
        class="button small"
        class:primary={person.followState === "none"}
        class:secondary={person.followState !== "none"}
        aria-pressed={person.followState !== "none"}
        aria-label={person.followState === "pending"
          ? "Requested — cancel the follow request to " + person.displayName
          : undefined}
        disabled={followBusy === person.id}
        onclick={() => onToggleFollow(person)}
      >
        {followButtonLabel(person.followState)}
      </button>
    {/if}
  </div>
{/snippet}

{#if loadState === "loading" || loadState === "idle"}
  <SectionState kind="loading" rows={5} />
{:else if loadState === "error"}
  <SectionState kind="error" title="Discover did not load" message={error} retry={onRetry} />
{:else}
  <nav class="discover-doors" aria-label="Discover">
    {#each [["reels", "Reels", "Video posts"], ["channels", "Channels", "Creators"], ["communities", "Communities", "People together"], ["topics", "Topics", "Curated feeds"], ["packs", "My Starter Packs", "Packs you made"], ["stories", "Stories", "Right now"], ["rooms", "Audio Rooms", "Live and scheduled"], ["mail", "In-Mail", "Read-only"]] as [id, label, hint]}
      <button type="button" onclick={() => go(id)}><strong>{label}</strong><small>{hint}</small></button>
    {/each}
  </nav>

  <section class="discover-section" aria-label="Search discover">
    <h2>Search</h2>
    <form class="search-field" onsubmit={runSurfaceSearch}>
      <Icon name="search" size={18} />
      <span class="visually-hidden">Search identities, posts and modules</span>
      <input type="search" bind:value={searchQuery} placeholder="Search identities, posts and modules" />
      <button class="button primary small" type="submit" disabled={!searchQuery.trim()}>Search</button>
    </form>
    {#if searchState === "loading"}
      <SectionState kind="loading" rows={2} />
    {:else if searchState === "error"}
      <SectionState kind="error" title="Search did not load" message={searchError} retry={() => void runSurfaceSearch()} />
    {:else if searchState === "ready" && !searchResults.length}
      <SectionState kind="empty" title="No results" message="The server found nothing for that search. Nothing is invented to fill the space." />
    {:else if searchResults.length}
      <div class="v3-grid">
        {#each searchResults as result (result.entityType + result.entityId + result.title)}
          <article class="v3-card">
            <strong>{result.title}</strong>
            <span>{searchTypeLabel(result.entityType)}{result.excerpt ? " — " + result.excerpt : ""}</span>
            {#if result.affiliations.length}<small>{result.affiliations.join(" · ")}</small>{/if}
          </article>
        {/each}
      </div>
    {/if}
  </section>

  {#if data.topics.length}
    <section class="discover-section" aria-label="Trending">
      <h2>Trending</h2>
      <div class="topic-row">
        {#each data.topics as topic (topic.label)}
          <button type="button" class="topic" onclick={(e) => onTopicSearch(topic, e)}>
            <strong>{topic.label}</strong>
            {#if topic.count}<small>{topic.count.toLocaleString("en-GB")} posts</small>{/if}
          </button>
        {/each}
      </div>
    </section>
  {/if}

  {#if followError}
    <p class="inline-error padded" role="alert">{followError}</p>
  {/if}
  {#if data.suggested.length}
    <section class="discover-section" aria-label="People you may know">
      <h2>People you may know</h2>
      {#each data.suggested as person (person.id || person.handle)}
        {@render personRow(person)}
      {/each}
    </section>
  {/if}

  <section aria-label="Explore">
    {#if explorePosts.length}<h2 class="section-title">Explore</h2>{/if}
    {#if exploreError && !explorePosts.length}
      <p class="inline-error padded" role="alert">{exploreError}</p>
    {:else if !explorePosts.length && !data.suggested.length && !data.topics.length}
      <SectionState
        kind="empty"
        title="Nothing to discover yet"
        message="As people arrive and post, Discover will fill with them — never with invented faces."
      />
    {:else}
      {#if mosaic.media.length}
        <div class="discover-mosaic">
          {#each mosaic.media as post (post.id)}
            <div class="discover-mosaic-cell"><PostRow {post} {api} {myHandle} {onIdentity} /></div>
          {/each}
        </div>
      {/if}
      {#each mosaic.posts as post (post.id)}
        <PostRow {post} {api} {myHandle} {onIdentity} />
      {/each}
      {#if exploreError}
        <p class="inline-error padded" role="alert">{exploreError}</p>
      {/if}
      {#if exploreMore}
        <p class="load-more">
          <button class="button secondary" type="button" disabled={exploreMoreBusy} onclick={onLoadMore}>
            {exploreMoreBusy ? "Loading…" : "Load more"}
          </button>
        </p>
      {/if}
    {/if}
  </section>
{/if}
