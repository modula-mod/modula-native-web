<script lang="ts">
  // Mobile bottom chrome (web design restart R2): a floating 60px glass
  // capsule plus a separate identity circle, content sharp behind them,
  // no bottom blur, scrim or opaque slab. Hidden means hidden from
  // everyone — inert and aria-hidden move with the class — and focus
  // inside prevents hiding at all. The hide policy itself is native's
  // exact 32/140/64/36 in chrome.ts, fed by Shell. Identity is a
  // person-shaped circle with its Focus in the label, never a fifth tab.
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import type { Identity } from "./api";
  import { badgeLabel, chromeDestinations, unreadLabel, type Go, type OpenPanel } from "./chrome";
  import type { ShellView } from "./registry";

  let {
    view, panel, hidden = false, unread, activityLoaded = false, activityMore = false, me, myHandle,
    go, openPanel, onIdentity,
  }: {
    view: ShellView;
    panel: "search" | "modules" | null;
    hidden?: boolean;
    unread: number;
    activityLoaded?: boolean;
    activityMore?: boolean;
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
  <span class="chrome-glass tab-capsule">
    {#each tabs as d (d.id)}
      <button
        type="button"
        class="tab-cell"
        class:on={d.id === "modules" ? panel === "modules" : view === d.id && !panel}
        aria-current={d.id !== "modules" && view === d.id && !panel ? "page" : undefined}
        aria-label={d.id === "activity" && activityLoaded && unread > 0 ? unreadLabel(d.label, unread, activityMore) : d.label}
        onclick={(e) => (d.id === "modules" ? openPanel("modules", e) : go(d.id))}
      >
        <span class="nav-icon">
          <Icon name={d.icon} size={22} filled={d.id === "home" && view === "home" && !panel} />
          {#if d.id === "activity" && activityLoaded && unread > 0}<span class="nav-badge" aria-hidden="true">{badgeLabel(unread, activityMore)}</span>{/if}
        </span>
        <span class="tab-label">{d.label}</span>
      </button>
    {/each}
  </span>
  <button type="button" class="chrome-glass identity-circle" class:on={view === "identity" && !panel}
    aria-current={view === "identity" && !panel ? "page" : undefined}
    aria-label="Identity{me ? `, ${me.displayName}` : ''}{me?.focusLabel ? `, ${me.focusLabel}` : ''}"
    onclick={() => onIdentity(myHandle)}>
    {#if me}<Avatar identity={me} size={40} />{:else}<Icon name="identity" size={23} />{/if}
    {#if me?.focusLabel}<span class="identity-focus" data-focus={me.focusId} aria-hidden="true"></span>{/if}
  </button>
</nav>
