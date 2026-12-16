<script lang="ts">
  // Sign-in, against the memory-only session. Validation, reveal password,
  // the server's rate-limit wait and the session's own error words. Success
  // navigates client-side only — a reload would end the memory-only session,
  // and the form says that plainly instead of hiding it.
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import { looksLikeEmail } from "../auth-errors";
  import { session } from "../session.svelte";
  import Icon from "./Icon.svelte";

  let { compact = false }: { compact?: boolean } = $props();

  let email = $state("");
  let password = $state("");
  let revealed = $state(false);
  let localError = $state("");
  let wait = $state(0);

  onMount(() => {
    wait = session.rateLimitWait();
    const timer = window.setInterval(() => {
      wait = session.rateLimitWait();
    }, 1000);
    return () => window.clearInterval(timer);
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    localError = "";
    if (!looksLikeEmail(email.trim())) {
      localError = "Enter the email address for your modula account.";
      return;
    }
    if (!password) {
      localError = "Enter your password.";
      return;
    }
    const ok = await session.signIn(email.trim(), password);
    wait = session.rateLimitWait();
    if (ok) await goto("/");
  }
</script>

<form class="auth-form" class:compact onsubmit={submit} novalidate>
  <div class="field">
    <label for="signin-email">Email address</label>
    <input
      id="signin-email"
      type="email"
      name="email"
      autocomplete="email"
      inputmode="email"
      placeholder="you@example.com"
      bind:value={email}
      required
    />
  </div>
  <div class="field">
    <label for="signin-password">Password</label>
    <div class="password-field">
      <input
        id="signin-password"
        type={revealed ? "text" : "password"}
        name="password"
        autocomplete="current-password"
        placeholder="Your password"
        bind:value={password}
        required
      />
      <button
        type="button"
        class="icon-button"
        aria-label={revealed ? "Hide password" : "Show password"}
        aria-pressed={revealed}
        onclick={() => (revealed = !revealed)}
      >
        <Icon name={revealed ? "eye-off" : "eye"} size={20} />
      </button>
    </div>
  </div>

  {#if localError || session.error}
    <p class="inline-error" role="alert">{localError || session.error}</p>
  {/if}
  {#if wait > 0}
    <p class="auth-wait" role="status">
      <Icon name="clock" size={16} /> Too many attempts. You can try again in {wait}
      {wait === 1 ? "second" : "seconds"}.
    </p>
  {/if}

  <button class="button primary cta" type="submit" disabled={session.busy || wait > 0}>
    {session.busy ? "Signing in…" : "Sign in"}
    {#if !session.busy}<Icon name="arrow-right" size={18} />{/if}
  </button>

  <p class="auth-links">
    <button type="button" class="text-link" onclick={() => goto("/forgot-password")}>
      Forgot your password?
    </button>
    ·
    <button type="button" class="text-link" onclick={() => goto("/verify")}>Already waiting to verify your email?</button>
  </p>
  <p class="auth-note">
    <Icon name="shield" size={16} />
    <span>This session lives in this tab's memory only, so reloading signs you out.
    Your password and tokens are not kept in browser storage; layout preferences may be.</span>
  </p>
</form>

<style>
  /* R3 auth: native field geometry, one clear door, the honest session
     limit as a quiet note rather than fine print. No persistence is faked. */
  .auth-form { gap: 14px; }
  .auth-form :global(.field input) {
    min-height: 54px; padding-inline: 16px; border-radius: var(--radius-m);
    font-size: 1rem; /* 16px floor: no iOS focus zoom */
  }
  .auth-form :global(.field label) { color: var(--text-2); font-size: 0.88rem; }
  .auth-form :global(.inline-error) {
    margin: 0; padding: 12px 14px; border-radius: var(--radius-m);
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .auth-links { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 2px 6px; margin: 0; }
  .auth-note {
    display: flex; gap: 9px; align-items: flex-start; text-align: start; margin: 0;
    padding: 12px 14px; border-radius: var(--radius-m); background: var(--elevated);
    color: var(--text-2);
  }
  .auth-note :global(.icon) { flex: none; margin-top: 2px; color: var(--accent-strong); }
</style>
