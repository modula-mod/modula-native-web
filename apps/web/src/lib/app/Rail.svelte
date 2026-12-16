<script lang="ts">
  // Desktop rail (web v4, B2 leaf — B1 mounts it in place of Shell's inline
  // <aside class="rail">; see the PR for the exact swap). Primary doors come
  // from the registry, so a cut slice loses its door with its entry. "Your
  // things" sections are real lists loaded on FIRST OPEN only — nothing here
  // fetches on boot, a failed section says so locally with a retry, and a
  // first page is labelled a first page. Installed modules are not a
  // section: the deployed DTO has no name and nothing runs on the web yet.
  import Avatar from "./Avatar.svelte";
  import Brand from "./Brand.svelte";
  import Icon from "./Icon.svelte";
  import { appErrorMessage, type Identity } from "./api";
  import {
    badgeLabel, channelThings, chromeDestinations, communityThings, draftThings,
    exploreDestinations, firstPageNote, pinnedFeedThings, unreadLabel,
    type ChromeLoaders, type Go, type OpenPanel, type ThingPage,
  } from "./chrome";
  import type { IconName, ShellView } from "./registry";

  let {
    view, panel, collapsed, unread, activityLoaded = false, activityMore = false, me, myHandle, companionName = null,
    viewingOwnIdentity = false, go, openPanel, onIdentity, onToggleSidebar,
    loaders, mainId = "centre",
  }: {
    view: ShellView;
    panel: "search" | "modules" | null;
    collapsed: boolean;
    unread: number;
    activityLoaded?: boolean;
    activityMore?: boolean;
    me: Identity | null;
    myHandle: string;
    companionName?: string | null;
    viewingOwnIdentity?: boolean;
    go: Go;
    openPanel: OpenPanel;
    onIdentity: (handle: string) => void;
    onToggleSidebar: () => void;
    loaders: ChromeLoaders;
    /** id B1 puts on <main> (with tabindex="-1") for the skip control. */
    mainId?: string;
  } = $props();

  const primary = chromeDestinations(["home", "discover", "modules", "activity", "chats", "in-mail"]);
  const yours = chromeDestinations(["feeds", "saved", "drafts", "creator", "goals", "reports"]);
  const explore = exploreDestinations();

  type SectionId = "pinned" | "channels" | "communities" | "drafts";
  const sections: { id: SectionId; label: string; empty: string; load: () => Promise<ThingPage> }[] = [
    { id: "pinned", label: "Pinned feeds", empty: "No pinned feeds yet.",
      load: async () => pinnedFeedThings(await loaders.feeds()) },
    { id: "channels", label: "Channels you follow", empty: "You do not follow a channel yet.",
      load: async () => channelThings(await loaders.channels()) },
    { id: "communities", label: "Your communities", empty: "No community on the first page is one you joined.",
      load: async () => communityThings(await loaders.communities()) },
    { id: "drafts", label: "Recent drafts", empty: "No drafts yet.",
      load: async () => draftThings(await loaders.drafts()) },
  ];
  let sectionState = $state<Record<SectionId, { phase: "idle" | "loading" | "ready" | "error"; page: ThingPage; error: string }>>({
    pinned: { phase: "idle", page: { items: [], hasMore: false }, error: "" },
    channels: { phase: "idle", page: { items: [], hasMore: false }, error: "" },
    communities: { phase: "idle", page: { items: [], hasMore: false }, error: "" },
    drafts: { phase: "idle", page: { items: [], hasMore: false }, error: "" },
  });

  async function loadSection(section: (typeof sections)[number]) {
    const current = sectionState[section.id];
    if (current.phase === "loading" || current.phase === "ready") return;
    sectionState[section.id] = { ...current, phase: "loading", error: "" };
    try {
      sectionState[section.id] = { phase: "ready", page: await section.load(), error: "" };
    } catch (error) {
      // Local and honest: this section failed, the rail did not, and an
      // error is never rendered as an empty list.
      sectionState[section.id] = { phase: "error", page: { items: [], hasMore: false }, error: appErrorMessage(error) };
    }
  }
  // 701-900px the icon rail cannot hold the lists, so one door widens
  // the rail itself over the centre (shell.css) — same real sections,
  // no second list implementation. Navigation closes it again.
  let thingsOpen = $state(false);
  $effect(() => { void view; thingsOpen = false; });
  function toggleThings() {
    if (collapsed) onToggleSidebar();
    thingsOpen = !thingsOpen;
  }
  const retry = (section: (typeof sections)[number]) => {
    sectionState[section.id] = { ...sectionState[section.id], phase: "idle" };
    void loadSection(section);
  };
</script>

{#snippet navItem(id: string, label: string, icon: IconName)}
  <button
    type="button"
    class="nav-item"
    class:on={id === "modules" ? panel === "modules" : view === id && !panel}
    aria-current={id !== "modules" && view === id && !panel ? "page" : undefined}
    aria-label={id === "activity" && activityLoaded && unread > 0 ? unreadLabel(label, unread, activityMore) : label}
    onclick={(e) => (id === "modules" ? openPanel("modules", e) : go(id as ShellView))}
  >
    <span class="nav-icon">
      <Icon name={icon} size={19} filled={id === "home" && view === "home" && !panel} />
      {#if id === "activity" && activityLoaded && unread > 0}<span class="nav-badge" aria-hidden="true">{badgeLabel(unread, activityMore)}</span>{/if}
    </span>
    <span class="nav-label">{label}</span>
  </button>
{/snippet}

<aside class="rail" class:things-open={thingsOpen} aria-label="modula">
  <!-- A button, not href="#centre": the hash is the route, and a skip link
       must never rewrite it. -->
  <button type="button" class="skip" onclick={() => document.getElementById(mainId)?.focus()}>
    Skip to content
  </button>
  <button type="button" class="wordmark rail-wordmark" onclick={() => go("home")} aria-label="modula home">
    <Brand flower={40} wordmark={!collapsed} />
  </button>

  <nav class="rail-nav" aria-label="Main">
    {#each primary as d (d.id)}{@render navItem(d.id, d.label, d.icon)}{/each}
    <button type="button" class="nav-item" aria-label="Search" onclick={(e) => openPanel("search", e)}>
      <span class="nav-icon"><Icon name="search" size={19} /></span>
      <span class="nav-label">Search</span>
    </button>

    <button type="button" class="nav-item things-door" aria-label="Your things"
      aria-expanded={thingsOpen} onclick={toggleThings}>
      <span class="nav-icon"><Icon name="pin" size={19} /></span>
      <span class="nav-label">Your things</span>
    </button>

    {#if collapsed}
      <!-- Collapsing must not delete access to your things. -->
      <button type="button" class="nav-item" aria-label="Your things — expand the sidebar" onclick={onToggleSidebar}>
        <span class="nav-icon"><Icon name="pin" size={21} /></span>
        <span class="nav-label">Your things</span>
      </button>
    {:else}
      <details class="rail-section" open>
        <summary>Explore</summary>
        {#each explore as d (d.id)}
          <button type="button" class="rail-link" class:on={view === d.id && !panel} aria-label={d.label}
            aria-current={view === d.id && !panel ? "page" : undefined}
            onclick={() => go(d.id)}><span class="nav-icon"><Icon name={d.icon} size={18} /></span><span>{d.label}</span></button>
        {/each}
      </details>
      <details class="rail-section" open>
        <summary>Your things</summary>
        {#each yours as d (d.id)}
          <button type="button" class="rail-link" class:on={view === d.id && !panel} aria-label={d.label}
            aria-current={view === d.id && !panel ? "page" : undefined}
            onclick={() => go(d.id)}><span class="nav-icon"><Icon name={d.icon} size={18} /></span><span>{d.label}</span></button>
        {/each}
        {#each sections as section (section.id)}
          <details class="thing-section" ontoggle={(e) => { if (e.currentTarget.open) void loadSection(section); }}>
            <summary>{section.label}</summary>
            {#if sectionState[section.id].phase === "loading" || sectionState[section.id].phase === "idle"}
              <p class="thing-note" role="status">Loading…</p>
            {:else if sectionState[section.id].phase === "error"}
              <p class="thing-note" role="alert">{section.label} could not be loaded. {sectionState[section.id].error}</p>
              <button type="button" class="rail-link" onclick={() => retry(section)}>Try again</button>
            {:else if !sectionState[section.id].page.items.length}
              <p class="thing-note">{section.empty}</p>
            {:else}
              {#each sectionState[section.id].page.items as item (item.key)}
                <button type="button" class="rail-link thing" onclick={() => go(item.view, item.params)}>
                  <bdi>{item.label}</bdi>
                </button>
              {/each}
              {#if firstPageNote(sectionState[section.id].page.hasMore)}
                <p class="thing-note">{firstPageNote(sectionState[section.id].page.hasMore)}</p>
              {/if}
            {/if}
          </details>
        {/each}
      </details>
    {/if}

    <button type="button" class="nav-item" aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
      aria-pressed={collapsed} onclick={onToggleSidebar}>
      <span class="nav-icon"><Icon name="arrow-right" size={20} /></span>
      <span class="nav-label">{collapsed ? "Expand" : "Collapse"}</span>
    </button>
  </nav>

  <div class="rail-foot">
    {@render navItem("moliboo", companionName?.trim() || "Moliboo", "moliboo")}
    {@render navItem("settings", "Settings", "settings")}
    <button type="button" class="identity-capsule" class:on={viewingOwnIdentity}
      onclick={() => onIdentity(myHandle)}
      aria-label="Your identity{me?.focusLabel ? `, ${me.focusLabel}` : ''}">
      {#if me}<Avatar identity={me} size={36} />{:else}<span class="avatar placeholder"></span>{/if}
      <span class="capsule-copy">
        <strong><bdi>{me?.displayName ?? `@${myHandle}`}</bdi></strong>
        <small>
          {#if me?.focusLabel}<span class="focus-dot" data-focus={me.focusId} aria-hidden="true"></span>{me.focusLabel}
          {:else}@{myHandle}{/if}
        </small>
      </span>
    </button>
  </div>
</aside>

<style>
  .skip {
    position: fixed; inset-block-start: 8px; inset-inline-start: 8px; z-index: 60;
    min-height: 44px; padding: 0 16px; border: 1px solid var(--separator);
    border-radius: 999px; background: var(--surface); color: var(--text-1);
    font-weight: 700; transform: translateY(-200%);
  }
  .skip:focus-visible { transform: none; }
  /* 44px floor the old 36/40px rail rows missed (map-4 defect 5). */
  .rail-section summary, .thing-section summary {
    display: flex; align-items: center; min-height: 44px; cursor: pointer;
  }
  .rail-link { min-height: 44px; }
  .thing-section { margin-inline-start: 8px; }
  .thing-section summary {
    padding: 0 10px; color: var(--text-3); font-size: 0.8125rem; font-weight: 600;
  }
  .thing bdi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .thing-note { padding: 4px 14px 8px; color: var(--text-3); font-size: 0.88rem; }
  @media (prefers-reduced-motion: reduce) { .skip { transition: none; } }
</style>
