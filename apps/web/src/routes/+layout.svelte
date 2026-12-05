<script lang="ts">
  import { onMount } from "svelte";
  import { session } from "../lib/session.svelte";
  import "../app.css";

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

<div class="shell">
  <header class="shell-header">
    <div class="shell-header-inner">
      <a class="brand" href="/" aria-label="Modula home">
        <span class="brand-mark" aria-hidden="true"></span>
        <span class="brand-name">Modula</span>
      </a>
      <nav class="shell-nav" aria-label="Shell">
        <a href="/">Home</a>
        {#if snapshot.status === "signed-in" && snapshot.account}
          <span class="muted small">@{snapshot.account.primaryHandle}</span>
          <button type="button" onclick={signOut} disabled={snapshot.busy}>Sign out</button>
        {:else}
          <a href="/sign-in">Sign in</a>
        {/if}
      </nav>
    </div>
  </header>

  <main class="shell-main">
    {@render children()}
  </main>

  <footer class="shell-footer">
    Modula on the web — hosted at app.modula.digital · API api.modula.digital
  </footer>
</div>
