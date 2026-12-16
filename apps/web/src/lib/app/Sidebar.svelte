<script lang="ts">
  // Mobile sidebar (web design restart R2). Native deleted its hamburger
  // because a left-edge swipe plus a VoiceOver action cover it; a browser
  // owns those edges for back/forward and cannot reliably claim them, so
  // the web gets a labelled glass button (CentreHead) and deliberately no
  // edge swipe. The panel itself is native's: full-viewport frost over the
  // unmoved app, never a drawer card, sheet, scrim strip or grabber. Rows
  // are web-real registry routes only (chrome.ts); badges only from real
  // loaded counts, labelled as the loaded page they came from.
  import { onMount } from "svelte";
  import Avatar from "./Avatar.svelte";
  import Brand from "./Brand.svelte";
  import Icon from "./Icon.svelte";
  import type { Identity } from "./api";
  import { badgeLabel, sidebarSections, unreadLabel, type Go, type OpenPanel } from "./chrome";
  import type { ShellView } from "./registry";

  let {
    view, panel, unread, activityLoaded, activityMore = false, me, myHandle, companionName = null,
    go, openPanel, onIdentity, onClose,
  }: {
    view: ShellView;
    panel: "search" | "modules" | null;
    unread: number;
    activityLoaded: boolean;
    activityMore?: boolean;
    me: Identity | null;
    myHandle: string;
    companionName?: string | null;
    go: Go;
    openPanel: OpenPanel;
    onIdentity: (handle: string) => void;
    onClose: (restore?: boolean) => void;
  } = $props();

  let element = $state<HTMLElement | null>(null);
  let closeButton = $state<HTMLButtonElement | null>(null);
  let searching = $state(false);
  let query = $state("");
  const sections = $derived(sidebarSections(query));

  function choose(action: () => void) {
    // Navigation owns focus next; never pull it back to the trigger.
    onClose(false);
    action();
  }
  function trapTab(event: KeyboardEvent) {
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    if (event.key !== "Tab" || !element) return;
    const focusable = [...element.querySelectorAll<HTMLElement>(
      "button:not([disabled]), input, a[href]",
    )].filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  }

  onMount(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton?.focus();
    return () => { document.body.style.overflow = previous; };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="sidebar-frost" role="dialog" aria-modal="true" aria-label="Sidebar"
  tabindex="-1" bind:this={element} onkeydown={trapTab}>
  <div class="sidebar-column">
    <header class="sidebar-head">
      <span class="sidebar-brand">
        <Brand flower={0} label="modula" />
        {#if companionName?.trim()}<small>with {companionName.trim()}</small>{/if}
      </span>
      <button type="button" class="chrome-glass chrome-circle"
        aria-label={searching ? "Close search" : "Search sidebar"} aria-expanded={searching}
        onclick={() => { searching = !searching; if (!searching) query = ""; }}>
        <Icon name="search" size={17} />
      </button>
      <button type="button" class="chrome-glass chrome-circle" bind:this={closeButton}
        aria-label="Close sidebar" onclick={() => onClose()}>
        <Icon name="close" size={17} />
      </button>
    </header>
    {#if searching}
      <p class="sidebar-search">
        <label class="visually-hidden" for="sidebar-query">Search destinations</label>
        <input id="sidebar-query" type="search" placeholder="Search destinations" bind:value={query} />
      </p>
    {/if}

    <nav class="sidebar-list" aria-label="Sidebar">
      {#each sections as section (section.label ?? "main")}
        {#if section.label}<h2 class="sidebar-section">{section.label}</h2>{/if}
        {#each section.items as d (d.id)}
          <button type="button" class="sidebar-row"
            class:on={d.id === "modules" ? panel === "modules" : view === d.id && !panel}
            aria-current={d.id !== "modules" && view === d.id && !panel ? "page" : undefined}
            aria-label={d.id === "activity" && activityLoaded && unread > 0
              ? unreadLabel(d.label, unread, activityMore) : undefined}
            onclick={(e) => choose(() => (d.id === "modules" ? openPanel("modules", e) : go(d.id)))}>
            <span class="sidebar-glyph"><Icon name={d.icon} size={19} /></span>
            <span class="sidebar-label">{d.id === "moliboo" ? companionName?.trim() || d.label : d.label}</span>
            {#if d.id === "activity" && activityLoaded && unread > 0}
              <span class="chrome-badge" aria-hidden="true">{badgeLabel(unread, activityMore)}</span>
            {/if}
          </button>
        {/each}
      {/each}
      {#if !sections.length}<p class="sidebar-empty">No destination matches that.</p>{/if}
    </nav>

    <footer class="sidebar-foot">
      <button type="button" class="sidebar-identity" onclick={() => choose(() => onIdentity(myHandle))}
        aria-label="Your identity{me?.focusLabel ? `, ${me.focusLabel}` : ''}">
        {#if me}<Avatar identity={me} size={36} />{:else}<span class="avatar placeholder"></span>{/if}
        <span class="capsule-copy">
          <strong><bdi>{me?.displayName ?? `@${myHandle}`}</bdi></strong>
          <small>@{myHandle}</small>
        </span>
      </button>
      <button type="button" class="icon-button" aria-label="Settings" onclick={() => choose(() => go("settings"))}>
        <Icon name="settings" size={20} />
      </button>
      <button type="button" class="sidebar-new" onclick={() => choose(() => go("compose"))}>New post</button>
    </footer>
  </div>
</div>
