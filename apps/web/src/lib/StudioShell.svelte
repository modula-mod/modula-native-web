<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { afterNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import { browser } from "$app/environment";
  import { session } from "./session.svelte";
  import { accounts, guide, links, link } from "./studio.svelte";
  import Icon from "./StudioIcon.svelte";

  let { children, signOut }: { children: Snippet; signOut: () => Promise<void> } = $props();
  let snapshot = $derived(session.snapshot);
  let signedIn = $derived(snapshot.status === "signed-in" && !!snapshot.account);
  let menu = $derived(links(snapshot.account?.primaryHandle?.toLowerCase() ?? ""));
  let active = $derived(page.url.pathname === accounts ? "accounts" :
    page.url.pathname !== "/" ? "" : browser ? page.url.searchParams.get("tab") || "overview" : "overview");
  let open = $state(false);
  let dark = $state(false);
  let manualTheme = false;
  afterNavigate(() => { open = false; });
  onMount(() => {
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    dark = system.matches;
    try {
      const mode = localStorage.getItem("modula.appearance");
      manualTheme = mode === "dark" || mode === "light";
      if (manualTheme) dark = mode === "dark";
    } catch { /* Storage is optional. */ }
    const change = () => { if (!manualTheme) dark = system.matches; };
    system.addEventListener("change", change);
    return () => system.removeEventListener("change", change);
  });
  function toggleTheme() {
    dark = !dark;
    manualTheme = true;
    try { localStorage.setItem("modula.appearance", dark ? "dark" : "light"); } catch { /* Private tab */ }
  }
</script>

<div class="studio" class:dark class:member={signedIn}>
  <a class="skip" href="#main">Skip to content</a>
  <header class="mast">
    <div class="mast-inner">
      {#if signedIn}
        <button type="button" class="icon-btn menu-toggle" aria-label="Workspace menu" aria-controls="workspace" aria-expanded={open} onclick={() => (open = !open)}><Icon name={open ? "close" : "menu"} /></button>
      {/if}
      <a class="logotype" href="/" aria-label="Modula Signing home">
        <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
          <rect width="36" height="36" rx="11" fill="currentColor"/>
          <path fill="none" stroke="var(--on-accent)" stroke-width="3.3" stroke-linecap="round" stroke-linejoin="round" d="M8 25V11l10 10 10-10v14"/>
          <path d="M14 10h8l-4 4z" fill="var(--on-accent)"/>
        </svg>
        <span>Modula</span><span class="division">Signing</span>
      </a>
      <div class="mast-right">
        <a class="guide-link" href={guide} aria-label="Step-by-step guide"><Icon name="guide"/><span>Guide</span></a>
        <button type="button" class="icon-btn" aria-label={dark ? "Use light theme" : "Use dark theme"} onclick={toggleTheme}><Icon name={dark ? "sun" : "moon"} /></button>
        {#if signedIn}
          <button type="button" class="icon-btn" aria-label="Sign out" title="Sign out" onclick={signOut} disabled={snapshot.busy}><Icon name="logout" /></button>
        {:else if page.url.pathname !== "/" && page.url.pathname !== "/sign-in"}
          <a class="guide-link" href="/">Sign in</a>
        {/if}
      </div>
    </div>
  </header>

  <div class="workspace">
    {#if signedIn}
      <aside class:open id="workspace">
        <div class="identity">
          <span class="avatar">{snapshot.account?.primaryHandle?.slice(0, 1).toUpperCase()}</span>
          <div class="min-width-zero"><strong>@{snapshot.account?.primaryHandle}</strong><small>Signed in</small></div>
        </div>
        <nav aria-label="Signing workspace">
          {#each menu as item}
            {#if item.id === "overview"}<div class="overline">Workspace</div>{/if}
            {#if item.id === menu.find(entry => ["accounts","builders","approval"].includes(entry.id))?.id}<div class="overline">Administration</div>{/if}
            {#if item.id === "security"}<div class="overline">Account</div>{/if}
            <a href={link(item.id)} aria-current={active === item.id ? "page" : undefined} onclick={() => (open = false)}>
              <Icon name={item.icon}/>{item.label}
            </a>
          {/each}
        </nav>
      </aside>
    {/if}
    <main id="main">
      {#key snapshot.account?.accountId}{@render children()}{/key}
    </main>
  </div>
  <footer class="studio-footer">
    <span>Modula Signing</span>
    <a href={guide}>Step-by-step guide <Icon name="arrow" size={15}/></a>
  </footer>
</div>
