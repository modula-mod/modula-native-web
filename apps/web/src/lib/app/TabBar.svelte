<script lang="ts">
  // Mobile tab bar (web v4, B2 leaf — B1 mounts it in place of Shell's inline
  // <nav class="tab-bar"> and feeds `hidden` from nextTabBarHidden in
  // chrome.ts). Hidden means hidden from everyone: the old bar only faded
  // and dropped pointer events, so keyboard and screen-reader users landed
  // on invisible controls. Here inert + aria-hidden move with the class,
  // and focus inside the bar prevents hiding at all.
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import type { Identity } from "./api";
  import { chromeDestinations, type Go, type OpenPanel } from "./chrome";
  import type { ShellView } from "./registry";

  let {
    view, panel, hidden = false, unread, me, myHandle, go, openPanel, onIdentity,
  }: {
    view: ShellView;
    panel: "search" | "modules" | null;
    hidden?: boolean;
    unread: number;
    me: Identity | null;
    myHandle: string;
    go: Go;
    openPanel: OpenPanel;
    onIdentity: (handle: string) => void;
  } = $props();

  const tabs = chromeDestinations(["home", "discover", "modules", "activity"]);
  let focusInside = $state(false);
  const effectiveHidden = $derived(hidden && !focusInside);
</script>

<nav
  class="tab-bar"
  class:tabs-hidden={effectiveHidden}
  aria-label="Main"
  aria-hidden={effectiveHidden || undefined}
  inert={effectiveHidden}
  onfocusin={() => (focusInside = true)}
  onfocusout={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) focusInside = false; }}
>
  {#each tabs as d (d.id)}
    <button
      type="button"
      class="nav-item"
      class:on={d.id === "modules" ? panel === "modules" : view === d.id && !panel}
      aria-current={d.id !== "modules" && view === d.id && !panel ? "page" : undefined}
      aria-label={d.id === "activity" && unread > 0 ? `${d.label}, ${unread} unread on the loaded page` : d.label}
      onclick={(e) => (d.id === "modules" ? openPanel("modules", e) : go(d.id))}
    >
      <span class="nav-icon">
        <Icon name={d.icon} size={23} filled={d.id === "home" && view === "home" && !panel} />
        {#if d.id === "activity" && unread > 0}<span class="nav-badge" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>{/if}
      </span>
      <span class="nav-label">{d.label}</span>
    </button>
  {/each}
  <button type="button" class="nav-item" class:on={view === "identity" && !panel}
    aria-current={view === "identity" && !panel ? "page" : undefined}
    aria-label="Your identity" onclick={() => onIdentity(myHandle)}>
    <span class="nav-icon">
      {#if me}<Avatar identity={me} size={27} />{:else}<Icon name="identity" size={23} />{/if}
    </span>
    <span class="nav-label">Identity</span>
  </button>
</nav>

<style>
  .tab-bar .nav-item { min-height: 56px; }
</style>
