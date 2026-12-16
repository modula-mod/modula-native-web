<script lang="ts">
  // Six-digit email code (deployed fd79f336), only for an account already
  // waiting to be verified — registration is not open on the web, and this
  // page cannot start a new account. The challenge id is tab memory
  // only; after a reload, asking for a new code is the honest way back —
  // resend answers the same shape whether or not the address is pending.
  import { goto } from "$app/navigation";
  import Icon from "../../lib/app/Icon.svelte";
  import AuthPage from "../../lib/app/domains/auth/AuthPage.svelte";
  import {
    authApi, authFlowError, forgetChallenge, pendingChallenge, rememberChallenge, validCode,
    type Challenge,
  } from "../../lib/app/domains/auth/auth";
  import { looksLikeEmail } from "../../lib/auth-errors";

  const initial = pendingChallenge();
  let challenge = $state<Challenge | null>(initial);
  let email = $state(initial?.email ?? ""), code = $state("");
  let error = $state(""), note = $state(""), busy = $state(false), done = $state(false);

  async function resend(event: SubmitEvent) {
    event.preventDefault();
    error = ""; note = "";
    if (!looksLikeEmail(email.trim())) { error = "Enter the email address for your modula account."; return; }
    busy = true;
    try {
      challenge = await authApi.resend(email);
      rememberChallenge(challenge); code = "";
      note = "If that address is waiting to be verified, a new six-digit code is on its way. Earlier codes no longer work.";
    } catch (e) { error = authFlowError(e, "verify"); }
    finally { busy = false; }
  }
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    error = "";
    if (!challenge) return;
    if (!validCode(code)) { error = "Enter the six-digit code from the latest email from modula."; return; }
    busy = true;
    try {
      const r = await authApi.verify(challenge.challengeId, code);
      if (!r.verified) { error = "That code did not work. Check the latest email from modula."; return; }
      forgetChallenge(); code = ""; done = true;
    } catch (e) { error = authFlowError(e, "verify"); }
    finally { busy = false; }
  }
</script>

<svelte:head><title>Verify your email — modula</title></svelte:head>
<AuthPage label="Verify your email">
  {#if done}
    <span class="section-state-icon"><Icon name="check" size={26} /></span>
    <h1>Your email is verified</h1>
    <p class="entry-card-lede">Your account is ready. Sign in to meet your Moliboo and make modula yours.</p>
    <button class="button primary cta" type="button" onclick={() => goto("/sign-in")}>Sign in</button>
  {:else}
    <h1>Verify your email</h1>
    <p class="auth-hint">Only for an account already waiting to be verified. Registration isn't open here, so this page cannot start a new account.</p>
    {#if challenge}
      <p class="entry-card-lede">Enter the six-digit code sent to {challenge.recipient || "your email"}. It can take a few minutes — check spam before asking again.</p>
      <form class="auth-form" onsubmit={submit} novalidate>
        <div class="field"><label for="verify-code">Six-digit code</label>
          <input id="verify-code" autocomplete="one-time-code" inputmode="numeric" spellcheck="false"
            maxlength="9" placeholder="123456" bind:value={code} required /></div>
        {#if note}<p class="auth-hint" role="status">{note}</p>{/if}
        {#if error}<p class="inline-error" role="alert">{error}</p>{/if}
        <button class="button primary cta" type="submit" disabled={busy}>{busy ? "Verifying…" : "Verify email"}</button>
      </form>
    {:else}
      <p class="entry-card-lede">Codes live in this tab's memory only, so after a reload you need a fresh one. Tell us the email for your account.</p>
    {/if}
    <form class="auth-form" onsubmit={resend} novalidate>
      <div class="field"><label for="verify-email">Email address</label>
        <input id="verify-email" type="email" autocomplete="email" inputmode="email" bind:value={email} required /></div>
      {#if !challenge && error}<p class="inline-error" role="alert">{error}</p>{/if}
      {#if !challenge && note}<p class="auth-hint" role="status">{note}</p>{/if}
      <button class="button secondary cta" type="submit" disabled={busy}>Send a new code</button>
      <p class="auth-links"><button type="button" class="text-link" onclick={() => goto("/sign-in")}>Back to sign in</button></p>
    </form>
  {/if}
</AuthPage>
