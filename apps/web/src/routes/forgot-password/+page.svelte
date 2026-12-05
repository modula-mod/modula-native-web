<script lang="ts">
  import { session } from "../../lib/session.svelte";
  import { looksLikeEmail } from "../../lib/auth-errors";

  let email = $state("");
  let attempted = $state(false);
  let sent = $state(false);

  let snapshot = $derived(session.snapshot);
  let trimmed = $derived(email.trim());

  async function send(event: SubmitEvent) {
    event.preventDefault();
    if (!looksLikeEmail(trimmed)) {
      attempted = true;
      return;
    }
    if (await session.requestPasswordReset(trimmed)) {
      sent = true;
    }
  }
</script>

<svelte:head>
  <title>Forgot password — Modula</title>
</svelte:head>

<div class="page">
  {#if sent}
    <h1>Check your email</h1>
    <p class="subtitle">We've sent reset instructions if an account exists.</p>
    <section class="card">
      <h2>Reset link sent</h2>
      <p>
        If {trimmed} is registered, a reset message is on its way. It can take
        a minute; check spam too.
      </p>
      <a class="button-primary button-block" href="/sign-in">Back to Sign In</a>
    </section>
    <p class="small center">
      <button
        type="button"
        class="button-secondary"
        onclick={() => {
          sent = false;
        }}
      >
        Use a different email
      </button>
    </p>
  {:else}
    <h1>Forgot password?</h1>
    <p class="subtitle">Enter your email and we'll send you a link to reset it.</p>
    <form class="card" onsubmit={send} novalidate>
      <div class="field">
        <label for="forgot-email">Email</label>
        <input
          id="forgot-email"
          type="email"
          autocomplete="username"
          placeholder="The email you signed up with"
          bind:value={email}
          disabled={snapshot.busy}
        />
        {#if attempted && !looksLikeEmail(trimmed)}
          <p class="field-message" role="alert">Enter the email you signed up with.</p>
        {/if}
      </div>
      {#if snapshot.error}
        <p class="banner banner-error" role="alert">{snapshot.error}</p>
      {/if}
      <button type="submit" class="button-primary" disabled={trimmed === "" || snapshot.busy}>
        {snapshot.busy ? "Sending…" : "Send Reset Link"}
      </button>
      <p class="small center" style="margin: 16px 0 0;">
        <a href="/sign-in">Back to Sign In</a>
      </p>
    </form>
  {/if}
</div>
