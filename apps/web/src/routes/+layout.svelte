<script lang="ts">
  import { onMount } from "svelte";
  import { page } from "$app/state";
  import { session } from "../lib/session.svelte";
  import "../app.css";
  import "../studio.css";
  import { signingSite } from "../lib/studio.svelte";
  import StudioShell from "../lib/StudioShell.svelte";

  let { children } = $props();

  let snapshot = $derived(session.snapshot);

  onMount(() => {
    void session.restore();
  });

  async function signOut() {
    await session.signOut();
    window.location.href = "/";
  }
</script>

{#if signingSite}
  <StudioShell {signOut}>{@render children()}</StudioShell>
{:else}
<div class="shell">
  <header class="shell-header">
    <div class="shell-header-inner">
      <a class="brand" href="/" aria-label="modula home">
        <span class="brand-mark" aria-hidden="true"></span>
        <span class="brand-name">modula</span>
      </a>
      <nav class="shell-nav" aria-label="Shell">
        <a href="/" aria-current={page.url.pathname === "/" ? "page" : undefined}>Home</a>
        {#if snapshot.status === "signed-in" && snapshot.account}
          <a href="/signing" aria-current={page.url.pathname === "/signing" ? "page" : undefined}>Signing</a>
          <span class="muted small">@{snapshot.account.primaryHandle}</span>
          <button type="button" onclick={signOut} disabled={snapshot.busy}>Sign out</button>
        {:else}
          <a href="/sign-in" aria-current={page.url.pathname === "/sign-in" ? "page" : undefined}>Sign in</a>
        {/if}
      </nav>
    </div>
  </header>

  <main class="shell-main">
    {@render children()}
  </main>

  <footer class="shell-footer">
    modula on the web · API api.modula.digital
  </footer>
</div>
{/if}
