<script lang="ts">
  // Non-enumerating reset request: the answer is the same whether or not the
  // address has an account.
  import { goto } from "$app/navigation";
  import Icon from "../../lib/app/Icon.svelte";
  import { looksLikeEmail } from "../../lib/auth-errors";
  import { session } from "../../lib/session.svelte";

  let email = $state("");
  let localError = $state("");
  let sent = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    localError = "";
    if (!looksLikeEmail(email.trim())) {
      localError = "Enter the email address for your Modula account.";
      return;
    }
    sent = await session.requestPasswordReset(email.trim());
  }
</script>

<svelte:head><title>Forgot your password — Modula</title></svelte:head>

<main class="auth-page">
  <div class="entry-aurora" aria-hidden="true">
    <span class="orb orb-teal"></span>
    <span class="orb orb-lavender"></span>
  </div>
  <section class="entry-card auth-card" aria-label="Forgot your password">
    <button type="button" class="wordmark" onclick={() => goto("/")} aria-label="Modula home">
      <img src="/modula.svg" alt="" width="40" height="40" />
      <strong>Modula</strong>
    </button>

    {#if sent}
      <span class="section-state-icon"><Icon name="check" size={26} /></span>
      <h1>Check your email</h1>
      <p class="entry-card-lede">
        If that address has a Modula account, a reset link is on its way. It can take a few
        minutes — check spam before asking again.
      </p>
      <button class="button primary cta" type="button" onclick={() => goto("/sign-in")}>
        Back to sign in
      </button>
    {:else}
      <h1>Forgot your password?</h1>
      <p class="entry-card-lede">
        Tell us the email for your account and we will send a way back in. No account is ever
        revealed by this page.
      </p>
      <form class="auth-form" onsubmit={submit} novalidate>
        <div class="field">
          <label for="reset-email">Email address</label>
          <input
            id="reset-email"
            type="email"
            name="email"
            autocomplete="email"
            inputmode="email"
            placeholder="you@example.com"
            bind:value={email}
            required
          />
        </div>
        {#if localError || session.error}
          <p class="inline-error" role="alert">{localError || session.error}</p>
        {/if}
        <button class="button primary cta" type="submit" disabled={session.busy}>
          {session.busy ? "Sending…" : "Send reset link"}
        </button>
        <p class="auth-links">
          <button type="button" class="text-link" onclick={() => goto("/sign-in")}>
            Back to sign in
          </button>
        </p>
      </form>
    {/if}
  </section>
</main>
