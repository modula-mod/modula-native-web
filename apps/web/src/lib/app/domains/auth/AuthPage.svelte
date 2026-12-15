<script lang="ts">
  import { goto } from "$app/navigation";
  import type { Snippet } from "svelte";
  import Brand from "../../Brand.svelte";
  let { label, children }: { label: string; children: Snippet } = $props();
</script>

<main class="auth-page">
  <div class="entry-aurora" aria-hidden="true">
    <span class="orb orb-teal"></span><span class="orb orb-lavender"></span>
  </div>
  <section class="entry-card auth-card" aria-label={label}>
    <button type="button" class="wordmark" onclick={() => goto("/")} aria-label="modula home">
      <Brand flower={40} />
    </button>
    {@render children()}
  </section>
</main>

<style>
  :global(.auth-check) { display: flex; gap: 10px; align-items: flex-start; font-size: 0.94rem; line-height: 1.4; }
  :global(.auth-check input) { inline-size: 20px; block-size: 20px; margin-top: 1px; flex: none; }
  :global(.auth-hint) { color: var(--text-2); font-size: 0.9rem; line-height: 1.4; }
</style>
