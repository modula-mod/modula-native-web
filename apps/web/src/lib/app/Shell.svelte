<script lang="ts">
  // The Modula web shell. Desktop: nav rail, centre column, context rail.
  // Mobile: bottom tab bar. Modules is a full-body panel sliding up, Search a
  // full-body panel sliding down — neither is a sheet or a modal card.
  //
  // Views live in shell state plus the hash, never in a page reload: the
  // session is memory-only, so a reload would sign the person out. Every
  // surface is a deployed API route (see api.ts); what the web cannot do is
  // said plainly where a person would look for it.
  import { goto, pushState } from "$app/navigation";
  import { onMount, tick } from "svelte";
  import { session } from "../session.svelte";
  import Avatar from "./Avatar.svelte";
  import Hub from "./Hub.svelte";
  import Icon from "./Icon.svelte";
  import Moliboo from "./Moliboo.svelte";
  import PostRow from "./PostRow.svelte";
  import SectionState from "./SectionState.svelte";
  import Settings from "./Settings.svelte";
  import {
    appErrorMessage,
    createAppApi,
    followButtonLabel,
    identityFieldVisible,
    longDate,
    relativeTime,
    savedFeedMode,
    safeWebUrl,
    searchTypeLabel,
    themeFromAppearance,
    unreadCount,
    withFollowResult,
    type ActivityItem,
    type Appearance,
    type Discover,
    type FeedMode,
    type GenesisCompanion,
    type Identity,
    type OwnedIdentity,
    type Post,
    type PostAudience,
    type SearchCard,
  } from "./api";
  import { createRequestSequencer } from "./requests";

  type View = "home" | "discover" | "activity" | "identity" | "moliboo" | "settings";
  type Load = "idle" | "loading" | "ready" | "error";

  const api = createAppApi(session);
  // One stale-response guard per surface (requests.ts): a fresh load stales
  // every earlier request for that surface, load-more belongs to the load
  // that produced its cursor, and nothing assigns without checking.
  const feedRequests = createRequestSequencer();
  const discoverRequests = createRequestSequencer();
  const activityRequests = createRequestSequencer();
  const identityRequests = createRequestSequencer();
  const searchRequests = createRequestSequencer();
  const molibooRequests = createRequestSequencer();
  const myHandle = $derived(session.account?.primaryHandle ?? "");

  let view = $state<View>("home");
  let panel = $state<"search" | "modules" | null>(null);
  let panelElement = $state<HTMLElement | null>(null);
  let searchInput = $state<HTMLInputElement | null>(null);
  let invoker: HTMLElement | null = null;

  let me = $state<Identity | null>(null);
  let meError = $state("");
  let appearance = $state<Appearance | null>(null);

  let companion = $state<GenesisCompanion | null>(null);
  let companionState = $state<Load>("loading");
  let companionError = $state("");

  // Feed
  let feedMode = $state<FeedMode>("forYou");
  let feedState = $state<Load>("loading");
  let feedError = $state("");
  let posts = $state<Post[]>([]);
  let feedCursor = $state<string | null>(null);
  let feedMore = $state(false);
  let loadingMore = $state(false);
  let draft = $state("");
  let audience = $state<PostAudience>("public");
  let posting = $state(false);
  let postError = $state("");

  // Discover
  let discoverState = $state<Load>("idle");
  let discoverError = $state("");
  let discoverData = $state<Discover>({ suggested: [], topics: [] });
  let explorePosts = $state<Post[]>([]);
  let exploreError = $state("");
  let followBusy = $state("");
  let followError = $state("");

  // Activity
  let activityState = $state<Load>("idle");
  let activityError = $state("");
  let activity = $state<ActivityItem[]>([]);
  let activityCursor = $state<string | null>(null);
  let activityMore = $state(false);

  // Identity (mine or someone else's)
  let viewingHandle = $state("");
  let identityState = $state<Load>("idle");
  let identityError = $state("");
  let identity = $state<Identity | null>(null);
  let identityPosts = $state<Post[]>([]);
  let identityPostsError = $state("");
  let owned = $state<OwnedIdentity[]>([]);
  let editing = $state(false);
  let edit = $state({ displayName: "", bio: "", location: "", website: "" });
  let editBusy = $state(false);
  let editError = $state("");

  // Search
  let searchQuery = $state("");
  let searchState = $state<Load>("idle");
  let searchError = $state("");
  let searchResults = $state<SearchCard[]>([]);

  const unread = $derived(unreadCount(activity));
  const titles: Record<View, string> = {
    home: "Home",
    discover: "Discover",
    activity: "Activity",
    identity: "Identity",
    moliboo: "Moliboo",
    settings: "Settings",
  };

  function applyAppearance(next: Appearance) {
    appearance = next;
    const root = document.documentElement;
    const theme = themeFromAppearance(next);
    if (theme) root.dataset.theme = theme;
    else delete root.dataset.theme;
    root.toggleAttribute("data-reduce-motion", next.reduceMotion);
    root.toggleAttribute("data-reduce-transparency", next.reduceTransparency);
    root.toggleAttribute("data-increase-contrast", next.increaseContrast);
  }

  async function loadMe() {
    try {
      me = await api.identity(myHandle);
      meError = "";
    } catch (e) {
      meError = appErrorMessage(e);
    }
  }

  async function loadMoliboo() {
    const isCurrent = molibooRequests.begin();
    companionState = "loading";
    try {
      const loaded = await api.moliboo();
      if (!isCurrent()) return;
      companion = loaded;
      companionState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      companionError = appErrorMessage(e);
      companionState = "error";
    }
  }

  async function loadFeed(mode: FeedMode = feedMode) {
    const isCurrent = feedRequests.begin();
    feedState = "loading";
    feedError = "";
    try {
      const page = await api.feed(mode);
      if (!isCurrent()) return;
      posts = page.items.filter((p) => p.id);
      feedCursor = page.nextCursor;
      feedMore = page.hasMore;
      feedState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      feedError = appErrorMessage(e);
      feedState = "error";
    }
  }

  async function moreFeed() {
    if (!feedCursor || loadingMore) return;
    // The cursor belongs to the load that produced it; a mode switch
    // stales this page instead of appending it under the new tab.
    const isCurrent = feedRequests.capture();
    const mode = feedMode;
    const cursor = feedCursor;
    loadingMore = true;
    try {
      const page = await api.feed(mode, cursor);
      if (!isCurrent()) return;
      const seen = new Set(posts.map((p) => p.id));
      posts = [...posts, ...page.items.filter((p) => p.id && !seen.has(p.id))];
      feedCursor = page.nextCursor;
      feedMore = page.hasMore;
    } catch (e) {
      if (isCurrent()) postError = appErrorMessage(e);
    } finally {
      loadingMore = false;
    }
  }

  function setFeedMode(mode: FeedMode) {
    if (mode === feedMode && feedState === "ready") return;
    feedMode = mode;
    void loadFeed(mode);
  }

  async function submitPost(event: SubmitEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || posting) return;
    posting = true;
    postError = "";
    const feedAtPost = feedRequests.capture();
    try {
      const created = await api.createPost(text, audience);
      draft = "";
      // Only into the feed the person posted from, never a mode they have
      // since switched to.
      if (feedAtPost()) {
        if (created.id && feedMode !== "modules") posts = [created, ...posts.filter((p) => p.id !== created.id)];
        feedState = "ready";
      }
    } catch (e) {
      postError = appErrorMessage(e);
    } finally {
      posting = false;
    }
  }

  async function loadDiscover() {
    const isCurrent = discoverRequests.begin();
    discoverState = "loading";
    exploreError = "";
    const [found, explore] = await Promise.allSettled([api.discover(), api.explore()]);
    if (!isCurrent()) return;
    if (explore.status === "fulfilled") explorePosts = explore.value.items;
    else exploreError = appErrorMessage(explore.reason);
    if (found.status === "fulfilled") {
      discoverData = found.value;
      discoverState = "ready";
    } else {
      discoverError = appErrorMessage(found.reason);
      discoverState = explorePosts.length ? "ready" : "error";
    }
  }

  async function toggleFollow(person: Identity) {
    if (!person.id || followBusy) return;
    followBusy = person.id;
    followError = "";
    try {
      // The server's relationship is the truth, never a local flip:
      // following a non-public identity only records a request, and
      // pending must not read as Following or reveal followers-only
      // fields. Off covers both unfollow and cancelling a request.
      const result = await api.follow(person.id, person.followState === "none");
      const apply = (p: Identity) => (p.id === person.id ? withFollowResult(p, result) : p);
      discoverData = { ...discoverData, suggested: discoverData.suggested.map(apply) };
      if (identity?.id === person.id) identity = apply(identity);
    } catch (e) {
      followError = appErrorMessage(e);
    } finally {
      followBusy = "";
    }
  }

  async function loadActivity() {
    const isCurrent = activityRequests.begin();
    activityState = "loading";
    activityError = "";
    try {
      const page = await api.notifications();
      if (!isCurrent()) return;
      activity = page.items;
      activityCursor = page.nextCursor;
      activityMore = page.hasMore;
      activityState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      activityError = appErrorMessage(e);
      activityState = "error";
    }
  }

  async function moreActivity() {
    if (!activityCursor || loadingMore) return;
    const isCurrent = activityRequests.capture();
    const cursor = activityCursor;
    loadingMore = true;
    try {
      const page = await api.notifications(cursor);
      if (!isCurrent()) return;
      const seen = new Set(activity.map((i) => i.id));
      activity = [...activity, ...page.items.filter((i) => !seen.has(i.id))];
      activityCursor = page.nextCursor;
      activityMore = page.hasMore;
    } catch (e) {
      if (isCurrent()) activityError = appErrorMessage(e);
    } finally {
      loadingMore = false;
    }
  }

  async function markRead(item: ActivityItem) {
    if (item.readAt) return;
    try {
      await api.markRead(item.id);
      activity = activity.map((i) => (i.id === item.id ? { ...i, readAt: new Date().toISOString() } : i));
    } catch (e) {
      activityError = appErrorMessage(e);
    }
  }

  async function markAllRead() {
    try {
      await api.markAllRead();
      const now = new Date().toISOString();
      activity = activity.map((i) => ({ ...i, readAt: i.readAt ?? now }));
    } catch (e) {
      activityError = appErrorMessage(e);
    }
  }

  async function loadIdentity(handle: string) {
    const isCurrent = identityRequests.begin();
    viewingHandle = handle;
    identityState = "loading";
    identityError = "";
    identityPostsError = "";
    editing = false;
    const [person, theirPosts, mine] = await Promise.allSettled([
      api.identity(handle),
      api.identityPosts(handle),
      handle === myHandle ? api.identities() : Promise.resolve([] as OwnedIdentity[]),
    ]);
    // Open A then B quickly and A must never land under B's navigation.
    if (!isCurrent()) return;
    if (theirPosts.status === "fulfilled") identityPosts = theirPosts.value.items.filter((p) => p.id);
    else {
      identityPosts = [];
      identityPostsError = appErrorMessage(theirPosts.reason);
    }
    owned = mine.status === "fulfilled" ? mine.value : [];
    if (person.status === "fulfilled") {
      identity = person.value;
      if (handle === myHandle) me = person.value;
      identityState = "ready";
    } else {
      identityError = appErrorMessage(person.reason);
      identityState = "error";
    }
  }

  function startEditing() {
    if (!identity) return;
    edit = {
      displayName: identity.displayName,
      bio: identity.bio,
      location: identity.location ?? "",
      website: identity.website ?? "",
    };
    editError = "";
    editing = true;
  }

  async function saveIdentity(event: SubmitEvent) {
    event.preventDefault();
    if (editBusy) return;
    editBusy = true;
    editError = "";
    const isCurrent = identityRequests.capture();
    try {
      const saved = await api.editIdentity(edit, identity?.version);
      me = saved;
      // The save is real either way, but it only lands on screen if the
      // person is still looking at their own identity.
      if (isCurrent()) {
        identity = saved;
        editing = false;
      }
    } catch (e) {
      editError = appErrorMessage(e);
    } finally {
      editBusy = false;
    }
  }

  async function runSearch(event?: SubmitEvent) {
    event?.preventDefault();
    const query = searchQuery.trim();
    if (!query) return;
    const isCurrent = searchRequests.begin();
    searchState = "loading";
    try {
      const results = await api.search(query);
      if (!isCurrent()) return;
      searchResults = results;
      searchState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      searchError = appErrorMessage(e);
      searchState = "error";
    }
  }

  function ensure(next: View) {
    if (next === "discover" && discoverState === "idle") void loadDiscover();
    if (next === "activity" && activityState === "idle") void loadActivity();
    if (next === "identity" && (identityState === "idle" || viewingHandle !== myHandle)) {
      void loadIdentity(myHandle);
    }
  }

  function go(next: View) {
    panel = null;
    view = next;
    ensure(next);
    if (location.hash !== `#${next}`) pushState(`#${next}`, {});
    window.scrollTo({ top: 0 });
  }

  function openIdentity(handle: string) {
    panel = null;
    view = "identity";
    if (location.hash !== "#identity") pushState("#identity", {});
    window.scrollTo({ top: 0 });
    void loadIdentity(handle);
  }

  async function openPanel(which: "search" | "modules", from?: Event) {
    invoker = (from?.currentTarget as HTMLElement) ?? (document.activeElement as HTMLElement);
    panel = which;
    if (which === "modules" && location.hash !== "#modules") pushState("#modules", {});
    await tick();
    if (which === "search") searchInput?.focus();
    else panelElement?.querySelector<HTMLElement>("button, input")?.focus();
  }

  function closePanel() {
    const was = panel;
    panel = null;
    if (was === "modules" && location.hash === "#modules") {
      pushState(`#${view}`, {});
    }
    invoker?.focus?.();
    invoker = null;
  }

  function trapTab(event: KeyboardEvent) {
    if (event.key !== "Tab" || !panelElement) return;
    const focusable = [
      ...panelElement.querySelectorAll<HTMLElement>(
        "button:not([disabled]), input, textarea, select, a[href]",
      ),
    ].filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function signOut() {
    await session.signOut();
    delete document.documentElement.dataset.theme;
    await goto("/");
  }

  function fromHash() {
    const hash = location.hash.replace("#", "");
    if (hash === "modules") {
      if (panel !== "modules") void openPanel("modules");
      return;
    }
    if (panel === "modules") panel = null;
    if ((["home", "discover", "activity", "identity", "moliboo", "settings"] as string[]).includes(hash)) {
      view = hash as View;
      ensure(view);
    }
  }

  onMount(() => {
    void loadMe();
    void loadMoliboo();
    void loadActivity();
    void loadDiscover();
    void api.appearance().then(applyAppearance, () => {});
    void (async () => {
      // Home opens where the person left it, when they have chosen — unless
      // they have already picked a mode themselves while this was loading.
      const isCurrent = feedRequests.begin();
      try {
        const prefs = await api.appPreferences();
        if (!isCurrent()) return;
        const preferred = savedFeedMode(prefs);
        if (preferred) feedMode = preferred;
      } catch {
        if (!isCurrent()) return;
        // For You is the honest default when nothing was chosen or read.
      }
      await loadFeed();
    })();
    if (location.hash) fromHash();

    const onHash = () => fromHash();
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = /INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable;
      if (event.key === "Escape" && panel) closePanel();
      else if ((event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) || (event.key === "/" && !typing)) {
        event.preventDefault();
        void openPanel("search");
      }
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("keydown", onKey);
    };
  });
</script>

{#snippet navButton(id: View | "modules", label: string, icon: "home" | "discover" | "modules" | "activity" | "moliboo" | "settings")}
  <button
    type="button"
    class="nav-item"
    class:on={id === "modules" ? panel === "modules" : view === id && !panel}
    aria-current={id !== "modules" && view === id && !panel ? "page" : undefined}
    aria-label={id === "activity" && unread > 0
      ? `${label}, ${unread} unread on the loaded page`
      : label}
    onclick={(e) => (id === "modules" ? openPanel("modules", e) : go(id))}
  >
    <span class="nav-icon">
      <Icon name={icon} size={23} filled={id !== "modules" && view === id && !panel && id === "home"} />
      {#if id === "activity" && unread > 0}<span class="nav-badge" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>{/if}
    </span>
    <span class="nav-label">{label}</span>
  </button>
{/snippet}

{#snippet personRow(person: Identity)}
  <div class="person-row">
    <button type="button" class="person-main" onclick={() => person.handle && openIdentity(person.handle)}>
      <Avatar identity={person} size={44} />
      <span class="person-copy">
        <strong>
          {person.displayName}
          {#if person.isVerified}<span class="verified"><Icon name="check" size={12} /></span>{/if}
        </strong>
        <small>@{person.handle}{person.affiliations.length ? ` · ${person.affiliations[0]}` : ""}</small>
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
          ? `Requested — cancel the follow request to ${person.displayName}`
          : undefined}
        disabled={followBusy === person.id}
        onclick={() => toggleFollow(person)}
      >
        {followButtonLabel(person.followState)}
      </button>
    {/if}
  </div>
{/snippet}

<div class="shell">
  <aside class="rail" aria-label="Modula">
    <button type="button" class="wordmark rail-wordmark" onclick={() => go("home")} aria-label="Modula home">
      <img src="/modula.svg" alt="" width="38" height="38" />
      <strong>Modula</strong>
    </button>

    <nav class="rail-nav" aria-label="Main">
      {@render navButton("home", "Home", "home")}
      {@render navButton("discover", "Discover", "discover")}
      {@render navButton("modules", "Modules", "modules")}
      {@render navButton("activity", "Activity", "activity")}
      <button type="button" class="nav-item" aria-label="Search" onclick={(e) => openPanel("search", e)}>
        <span class="nav-icon"><Icon name="search" size={23} /></span>
        <span class="nav-label">Search</span>
        <kbd class="nav-kbd">/</kbd>
      </button>
    </nav>

    <div class="rail-foot">
      {@render navButton("moliboo", companion?.name ?? "Moliboo", "moliboo")}
      {@render navButton("settings", "Settings", "settings")}
      <button
        type="button"
        class="identity-capsule"
        class:on={view === "identity" && viewingHandle === myHandle}
        onclick={() => openIdentity(myHandle)}
        aria-label="Your identity{me?.focusLabel ? `, ${me.focusLabel}` : ''}"
      >
        {#if me}<Avatar identity={me} size={40} />{:else}<span class="avatar placeholder"></span>{/if}
        <span class="capsule-copy">
          <strong>{me?.displayName ?? `@${myHandle}`}</strong>
          <small>
            {#if me?.focusLabel}<span class="focus-dot" aria-hidden="true"></span>{me.focusLabel}
            {:else}@{myHandle}{/if}
          </small>
        </span>
      </button>
    </div>
  </aside>

  <main class="centre">
    <header class="centre-head">
      <div class="centre-head-row">
        <span class="mobile-wordmark">
          <img src="/modula.svg" alt="" width="30" height="30" /><strong>Modula</strong>
        </span>
        <h1>{view === "moliboo" && companion?.name ? companion.name : titles[view]}</h1>
        <button type="button" class="icon-button mobile-search" aria-label="Search" onclick={(e) => openPanel("search", e)}>
          <Icon name="search" size={21} />
        </button>
      </div>
      {#if view === "home"}
        <div class="feed-tabs" role="tablist" aria-label="Feed">
          {#each [["forYou", "For You"], ["following", "Following"], ["modules", "Modules"]] as [id, label] (id)}
            <button
              type="button"
              role="tab"
              aria-selected={feedMode === id}
              class:on={feedMode === id}
              onclick={() => setFeedMode(id as FeedMode)}
            >
              {label}
            </button>
          {/each}
        </div>
      {/if}
    </header>

    {#if meError && view === "home"}
      <p class="inline-error padded" role="alert">Your identity did not load. {meError}</p>
    {/if}
    {#if followError}
      <p class="inline-error padded" role="alert">{followError}</p>
    {/if}

    {#if view === "home"}
      <form class="composer" onsubmit={submitPost}>
        {#if me}<Avatar identity={me} size={42} />{/if}
        <div class="composer-main">
          <label class="visually-hidden" for="composer">Write a post</label>
          <textarea
            id="composer"
            bind:value={draft}
            rows="2"
            maxlength="5000"
            placeholder="What is happening in your world?"
          ></textarea>
          {#if postError}<p class="inline-error" role="alert">{postError}</p>{/if}
          <div class="composer-row">
            <label class="audience">
              <span class="visually-hidden">Who can see this post</span>
              <select bind:value={audience}>
                <option value="public">Everyone</option>
                <option value="followers">Followers</option>
                <option value="private">Only me</option>
              </select>
            </label>
            <span class="char-count" class:near={draft.length > 4500}>
              {draft.length ? `${draft.length.toLocaleString("en-GB")} / 5,000` : ""}
            </span>
            <button class="button primary" type="submit" disabled={!draft.trim() || posting}>
              {posting ? "Posting…" : "Post"}
            </button>
          </div>
        </div>
      </form>

      {#if feedState === "loading"}
        <SectionState kind="loading" rows={5} />
      {:else if feedState === "error"}
        <SectionState kind="error" title="Your feed did not load" message={feedError} retry={() => loadFeed()} />
      {:else if posts.length === 0}
        <SectionState
          kind="empty"
          title={feedMode === "following" ? "Quiet here, for now" : "Nothing here yet"}
          message={feedMode === "following"
            ? "Posts from the people you follow will appear here. Discover is a good place to find them."
            : feedMode === "modules"
              ? "No module posts yet. When your modules have something to say, it will be here."
              : "When people post, their words will appear here — real posts only, never filler."}
        />
        {#if feedMode === "following"}
          <p class="centred"><button class="button primary" type="button" onclick={() => go("discover")}>Discover people</button></p>
        {/if}
      {:else}
        {#each posts as post (post.id)}
          <PostRow
            {post}
            {api}
            {myHandle}
            onIdentity={openIdentity}
            onRemoved={(id) => (posts = posts.filter((p) => p.id !== id))}
          />
        {/each}
        {#if feedMore && feedCursor}
          <p class="load-more">
            <button class="button secondary" type="button" disabled={loadingMore} onclick={moreFeed}>
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          </p>
        {/if}
      {/if}

    {:else if view === "discover"}
      {#if discoverState === "loading" || discoverState === "idle"}
        <SectionState kind="loading" rows={5} />
      {:else if discoverState === "error"}
        <SectionState kind="error" title="Discover did not load" message={discoverError} retry={loadDiscover} />
      {:else}
        {#if discoverData.topics.length}
          <section class="discover-section" aria-label="Trending">
            <h2>Trending</h2>
            <div class="topic-row">
              {#each discoverData.topics as topic (topic.label)}
                <button
                  type="button"
                  class="topic"
                  onclick={async (e) => {
                    searchQuery = topic.tag ?? topic.label;
                    await openPanel("search", e);
                    void runSearch();
                  }}
                >
                  <strong>{topic.label}</strong>
                  {#if topic.count}<small>{topic.count.toLocaleString("en-GB")} posts</small>{/if}
                </button>
              {/each}
            </div>
          </section>
        {/if}
        {#if discoverData.suggested.length}
          <section class="discover-section" aria-label="People you may know">
            <h2>People you may know</h2>
            {#each discoverData.suggested as person (person.id || person.handle)}
              {@render personRow(person)}
            {/each}
          </section>
        {/if}
        <section aria-label="Explore">
          {#if explorePosts.length}<h2 class="section-title">Explore</h2>{/if}
          {#if exploreError && !explorePosts.length}
            <p class="inline-error padded" role="alert">{exploreError}</p>
          {:else if !explorePosts.length && !discoverData.suggested.length && !discoverData.topics.length}
            <SectionState
              kind="empty"
              title="Nothing to discover yet"
              message="As people arrive and post, Discover will fill with them — never with invented faces."
            />
          {:else}
            {#each explorePosts as post (post.id)}
              <PostRow {post} {api} {myHandle} onIdentity={openIdentity} />
            {/each}
          {/if}
        </section>
      {/if}

    {:else if view === "activity"}
      {#if activityState === "loading" || activityState === "idle"}
        <SectionState kind="loading" rows={5} />
      {:else if activityState === "error"}
        <SectionState kind="error" title="Activity did not load" message={activityError} retry={loadActivity} />
      {:else if activity.length === 0}
        <SectionState
          kind="empty"
          title="All quiet"
          message="Follows, likes, replies and mentions will appear here when they happen."
        />
      {:else}
        {#if activityError}<p class="inline-error padded" role="alert">{activityError}</p>{/if}
        <div class="activity-head">
          <p>{unread ? `${unread} unread on this page` : "Everything here is read"}</p>
          {#if unread}<button class="text-link" type="button" onclick={markAllRead}>Mark all read</button>{/if}
        </div>
        {#each activity as item (item.id)}
          <button type="button" class="activity-row" class:unread={!item.readAt} onclick={() => markRead(item)}>
            {#if item.actor}<Avatar identity={item.actor} size={42} />
            {:else}<span class="activity-mark"><Icon name="activity" size={20} /></span>{/if}
            <span class="activity-copy">
              {#if item.title}<strong>{item.title}</strong>{/if}
              <span>{item.body || item.type.replace(/[-_]+/g, " ")}</span>
              <small>
                {relativeTime(item.createdAt)}
                {#if item.aggregateCount && item.aggregateCount > 1} · {item.aggregateCount} people{/if}
              </small>
            </span>
            {#if !item.readAt}<span class="unread-dot" aria-label="Unread"></span>{/if}
          </button>
        {/each}
        {#if activityMore && activityCursor}
          <p class="load-more">
            <button class="button secondary" type="button" disabled={loadingMore} onclick={moreActivity}>
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          </p>
        {/if}
      {/if}

    {:else if view === "identity"}
      {#if identityState === "loading" || identityState === "idle"}
        <SectionState kind="loading" rows={4} />
      {:else if identityState === "error" || !identity}
        <SectionState
          kind="error"
          title="This identity did not load"
          message={identityError}
          retry={() => loadIdentity(viewingHandle || myHandle)}
        />
      {:else}
        {@const ownIdentity = identity.handle === myHandle}
        {@const showLocation = identityFieldVisible(identity.locationVisibility, ownIdentity, identity.isFollowing)}
        {@const website = identityFieldVisible(identity.websiteVisibility, ownIdentity, identity.isFollowing) ? safeWebUrl(identity.website) : null}
        <section class="identity">
          <div class="identity-cover" aria-hidden="true"></div>
          <div class="identity-head">
            <span class="identity-avatar"><Avatar {identity} size={88} /></span>
            <div class="identity-actions">
              {#if identity.handle === myHandle}
                <button class="button secondary small" type="button" onclick={() => go("moliboo")}>
                  <Icon name="moliboo" size={17} /> Moliboo
                </button>
                <button class="button secondary small" type="button" onclick={() => go("settings")}>
                  <Icon name="settings" size={17} /> Settings
                </button>
                <button class="button primary small" type="button" onclick={startEditing}>Edit identity</button>
              {:else if identity.id}
                <button
                  class="button small"
                  class:primary={identity.followState === "none"}
                  class:secondary={identity.followState !== "none"}
                  type="button"
                  aria-pressed={identity.followState !== "none"}
                  aria-label={identity.followState === "pending"
                    ? `Requested — cancel the follow request to ${identity.displayName}`
                    : undefined}
                  disabled={followBusy === identity.id}
                  onclick={() => identity && toggleFollow(identity)}
                >
                  {followButtonLabel(identity.followState)}
                </button>
              {/if}
            </div>
          </div>

          <h2>
            {identity.displayName}
            {#if identity.isVerified}<span class="verified large"><Icon name="check" size={14} /></span>{/if}
          </h2>
          <p class="identity-handle">
            @{identity.handle}
            {#if identity.pronouns} · {identity.pronouns}{/if}
            {#if identity.focusLabel}
              · <span class="focus-dot" aria-hidden="true"></span> {identity.focusLabel}
              {#if identity.focusMessage} — {identity.focusMessage}{/if}
            {/if}
          </p>
          {#if identity.affiliations.length || identity.badges.length}
            <p class="byline-affiliations">
              {#each identity.affiliations as name (name)}<span class="chip affiliation">{name}</span>{/each}
              {#each identity.badges as badge (badge)}<span class="chip">{badge}</span>{/each}
            </p>
          {/if}
          {#if identity.bio}<p class="identity-bio">{identity.bio}</p>{/if}
          <p class="identity-meta">
            {#if identity.location && showLocation}<span><Icon name="place" size={15} /> {identity.location}</span>{/if}
            {#if website}<span><Icon name="link" size={15} /> <a href={website} target="_blank" rel="noopener noreferrer">{identity.website}</a></span>{/if}
            {#if identity.joinedAt}<span><Icon name="clock" size={15} /> Joined {longDate(identity.joinedAt)}</span>{/if}
          </p>
          <p class="identity-counts">
            <span><strong>{identity.followingCount.toLocaleString("en-GB")}</strong> Following</span>
            <span><strong>{identity.followerCount.toLocaleString("en-GB")}</strong> Followers</span>
            <span><strong>{identity.postCount.toLocaleString("en-GB")}</strong> Posts</span>
            <span><strong>{identity.moduleCount.toLocaleString("en-GB")}</strong> Modules</span>
          </p>

          {#if editing}
            <form class="identity-edit" onsubmit={saveIdentity}>
              <h3>Edit your identity</h3>
              <div class="field">
                <label for="edit-name">Display name</label>
                <input id="edit-name" maxlength="50" bind:value={edit.displayName} required />
              </div>
              <div class="field">
                <label for="edit-bio">Bio <small>{edit.bio.length} / 160</small></label>
                <textarea id="edit-bio" rows="3" maxlength="160" bind:value={edit.bio}></textarea>
              </div>
              <div class="field-grid">
                <div class="field">
                  <label for="edit-location">Location</label>
                  <input id="edit-location" bind:value={edit.location} />
                </div>
                <div class="field">
                  <label for="edit-website">Website</label>
                  <input id="edit-website" inputmode="url" placeholder="example.com" bind:value={edit.website} />
                </div>
              </div>
              {#if editError}<p class="inline-error" role="alert">{editError}</p>{/if}
              <div class="form-row">
                <button class="button secondary" type="button" onclick={() => (editing = false)}>Cancel</button>
                <button class="button primary" type="submit" disabled={editBusy || !edit.displayName.trim()}>
                  {editBusy ? "Saving…" : "Save identity"}
                </button>
              </div>
            </form>
          {/if}

          {#if identity.handle === myHandle && owned.length > 1}
            <section class="owned-identities" aria-label="Your identities">
              <h3>Your identities</h3>
              {#each owned as item (item.actorId || item.handle)}
                <div class="settings-row">
                  <span>
                    <strong>{item.displayName}</strong>
                    <small> @{item.handle} · {item.kind}</small>
                  </span>
                  {#if item.isPrimary}<span class="chip">Acting as {item.displayName}</span>{/if}
                </div>
              {/each}
              <p class="settings-note">
                The web acts as your primary identity. Switching to a company or secondary
                identity is in the app for now — this list will not pretend otherwise.
              </p>
            </section>
          {/if}
        </section>

        <section aria-label="Posts">
          <h2 class="section-title">Posts</h2>
          {#if identityPostsError}
            <p class="inline-error padded" role="alert">{identityPostsError}</p>
          {:else if identityPosts.length === 0}
            <SectionState kind="empty" title="No posts yet" message="When there are posts, they will live here." />
          {:else}
            {#each identityPosts as post (post.id)}
              <PostRow
                {post}
                {api}
                {myHandle}
                onIdentity={openIdentity}
                onRemoved={(id) => (identityPosts = identityPosts.filter((p) => p.id !== id))}
              />
            {/each}
          {/if}
        </section>
      {/if}

    {:else if view === "moliboo"}
      <Moliboo
        {api}
        {companion}
        loadState={companionState === "idle" ? "loading" : companionState}
        error={companionError}
        reload={loadMoliboo}
      />

    {:else if view === "settings"}
      <Settings
        {api}
        {appearance}
        onAppearance={applyAppearance}
        handle={myHandle}
        email={session.account?.email}
        onSignOut={signOut}
      />
    {/if}
  </main>

  <aside class="context" aria-label="Context">
    <button type="button" class="search-entry" onclick={(e) => openPanel("search", e)}>
      <Icon name="search" size={19} />
      <span>Search Modula</span>
      <kbd>/</kbd>
    </button>

    <section class="context-card moliboo-mini">
      <p class="eyebrow">Your Moliboo</p>
      {#if companionState === "ready" && companion}
        <h2>{companion.name ?? "Waiting for a name"}</h2>
        <p>
          {companion.name
            ? "Uniquely yours, born with your account."
            : "They were born with your account. The name is yours to give."}
        </p>
      {:else if companionState === "error"}
        <p>{companionError}</p>
      {:else}
        <p>Loading…</p>
      {/if}
      <button class="text-link" type="button" onclick={() => go("moliboo")}>
        {companion?.name ? `Visit ${companion.name}` : "Meet your Moliboo"}
        <Icon name="arrow-right" size={15} />
      </button>
    </section>

    {#if discoverData.suggested.length}
      <section class="context-card">
        <h2>People you may know</h2>
        {#each discoverData.suggested.slice(0, 3) as person (person.id || person.handle)}
          {@render personRow(person)}
        {/each}
      </section>
    {/if}

    <section class="context-card quiet-card">
      <h2>Modula on the web</h2>
      <p>
        Your feed, identity, Hub and Moliboo are real here. Chats, installing modules and
        staying signed in after a reload are not on the web yet.
      </p>
    </section>
  </aside>

  <nav class="tab-bar" aria-label="Main">
    {@render navButton("home", "Home", "home")}
    {@render navButton("discover", "Discover", "discover")}
    {@render navButton("modules", "Modules", "modules")}
    {@render navButton("activity", "Activity", "activity")}
    <button
      type="button"
      class="nav-item"
      class:on={view === "identity"}
      aria-label="Your identity"
      onclick={() => openIdentity(myHandle)}
    >
      <span class="nav-icon">
        {#if me}<Avatar identity={me} size={27} />{:else}<Icon name="identity" size={23} />{/if}
      </span>
      <span class="nav-label">Identity</span>
    </button>
  </nav>
</div>

{#if panel}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="panel panel-{panel}"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    aria-label={panel === "search" ? "Search" : "Modules"}
    bind:this={panelElement}
    onkeydown={trapTab}
  >
    <header class="panel-head">
      <span class="wordmark small">
        <img src="/modula.svg" alt="" width="30" height="30" />
        <strong>{panel === "search" ? "Search" : "Modules"}</strong>
      </span>
      <button type="button" class="icon-button" aria-label="Close {panel}" onclick={closePanel}>
        <Icon name="close" size={21} />
      </button>
    </header>

    {#if panel === "search"}
      <div class="panel-body search-body">
        <form class="search-form" onsubmit={runSearch}>
          <div class="search-field large">
            <Icon name="search" size={21} />
            <label class="visually-hidden" for="global-search">Search Modula</label>
            <input
              id="global-search"
              type="search"
              placeholder="People, posts, modules…"
              bind:value={searchQuery}
              bind:this={searchInput}
            />
          </div>
          <button class="button primary" type="submit" disabled={!searchQuery.trim()}>Search</button>
        </form>

        {#if searchState === "loading"}
          <SectionState kind="loading" rows={4} />
        {:else if searchState === "error"}
          <SectionState kind="error" title="Search did not work" message={searchError} retry={() => runSearch()} />
        {:else if searchState === "ready" && searchResults.length === 0}
          <SectionState
            kind="empty"
            title="Nothing found"
            message="No identity, post or module matches that yet."
          />
        {:else if searchState === "ready"}
          <p class="search-count">{searchResults.length} {searchResults.length === 1 ? "result" : "results"}</p>
          {#each searchResults as result (result.entityType + result.entityId + result.title)}
            <article class="search-card">
              <span class="chip">{searchTypeLabel(result.entityType)}</span>
              <h3>{result.title}</h3>
              {#if result.affiliations.length}
                <p class="byline-affiliations">
                  {#each result.affiliations as name (name)}<span class="chip affiliation">{name}</span>{/each}
                </p>
              {/if}
              {#if result.excerpt}<p>{result.excerpt}</p>{/if}
              {#if result.createdAt}<small>{longDate(result.createdAt)}</small>{/if}
            </article>
          {/each}
        {:else}
          <div class="search-intro">
            <span class="section-state-icon"><Icon name="search" size={26} /></span>
            <h2>Find your people and your modules</h2>
            <p>Search across identities, posts and the Product Hub. Press Esc to come back.</p>
          </div>
        {/if}
      </div>
    {:else}
      <div class="panel-body">
        <Hub {api} />
      </div>
    {/if}
  </div>
{/if}
