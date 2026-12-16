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
  /* One auth door for every account page: the real flower and traced
     wordmark, an opaque surface (never glass over the aurora where text
     must read), native radius, room to breathe at 320px and 200% zoom. */
  .auth-page { padding: 24px 16px calc(24px + env(safe-area-inset-bottom)); }
  .auth-card {
    width: min(440px, 100%); padding: clamp(22px, 5vw, 34px);
    border-radius: var(--radius-xl); box-shadow: var(--shadow-medium);
  }
  .wordmark {
    display: inline-flex; align-items: center; min-height: 44px; padding: 0;
    border: 0; background: none; cursor: pointer; margin-bottom: 18px;
  }
  .auth-card :global(h1) { margin-top: 0; font-size: 1.65rem; }
  .auth-card :global(.entry-new) {
    display: grid; gap: 6px; justify-items: start;
    border: 1px solid var(--separator); background: var(--canvas);
  }
  .auth-card :global(.entry-new .button) { margin-top: 8px; }
  :global(.auth-check) { display: flex; gap: 10px; align-items: flex-start; font-size: 0.94rem; line-height: 1.4; min-height: 44px; }
  :global(.auth-check input) { inline-size: 20px; block-size: 20px; margin-top: 1px; flex: none; }
  :global(.auth-hint) { color: var(--text-2); font-size: 0.9rem; line-height: 1.4; }
  @media (max-width: 420px) {
    .auth-page { place-items: start center; padding-top: calc(16px + env(safe-area-inset-top)); }
  }
</style>
