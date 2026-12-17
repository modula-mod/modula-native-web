<script lang="ts">
  // Landing for the real reset mail link (deployed fd79f336,
  // mail/service.ts passwordResetUrl: /reset-password?t=<token>). The token
  // is lifted into tab memory and removed from the address bar at once, is
  // never stored or shown, and the server revokes other sessions on success
  // (accounts/recovery.ts completeRecovery).
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import Icon from "../../lib/app/Icon.svelte";
  import AuthPage from "../../lib/app/domains/auth/AuthPage.svelte";
  import { authApi, authFlowError, resetTokenFromSearch } from "../../lib/app/domains/auth/auth";

  let token = $state(""), ready = $state(false);
  let password = $state(""), confirm = $state("");
  let error = $state(""), busy = $state(false), done = $state(false);

  onMount(() => {
    token = resetTokenFromSearch(location.search);
    if (location.search) history.replaceState(history.state, "", location.pathname + location.hash);
    ready = true;
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    error = "";
    if (password.length < 10) { error = "Your new password must be at least 10 characters."; return; }
    if (password !== confirm) { error = "Those passwords do not match."; return; }
    busy = true;
    try {
      if (!(await authApi.resetPassword(token, password))) { error = "That did not go through. Try again shortly."; return; }
      token = ""; password = ""; confirm = ""; done = true;
    } catch (e) { error = authFlowError(e, "reset"); }
    finally { busy = false; }
  }
</script>

<svelte:head><title>Set a new password — modula</title></svelte:head>
<AuthPage label="Set a new modula password">
  {#if done}
    <span class="section-state-icon"><Icon name="check" size={26} /></span>
    <h1>Password changed</h1>
    <p class="entry-card-lede">Other sessions were signed out. Sign in with your new password.</p>
    <button class="button primary cta" type="button" onclick={() => goto("/sign-in")}>Sign in</button>
  {:else if !ready}
    <h1>Set a new password</h1><p class="entry-card-lede" role="status">Opening your reset link…</p>
  {:else if !token}
    <h1>That link is incomplete</h1>
    <p class="entry-card-lede">This page needs the reset link from your email. Ask for a new one and open it in full.</p>
    <button class="button primary cta" type="button" onclick={() => goto("/forgot-password")}>Ask for a reset link</button>
  {:else}
    <h1>Set a new password</h1>
    <p class="entry-card-lede">At least 10 characters. Changing it signs out your other sessions.</p>
    <form class="auth-form" onsubmit={submit} novalidate>
      <div class="field"><label for="reset-new">New password</label>
        <input id="reset-new" type="password" autocomplete="new-password" bind:value={password} required /></div>
      <div class="field"><label for="reset-confirm">New password again</label>
        <input id="reset-confirm" type="password" autocomplete="new-password" bind:value={confirm} required /></div>
      {#if error}<p class="inline-error" role="alert">{error}</p>{/if}
      <button class="button primary cta" type="submit" disabled={busy}>{busy ? "Changing…" : "Change password"}</button>
      <p class="auth-links"><button type="button" class="text-link" onclick={() => goto("/forgot-password")}>Ask for a new reset link</button></p>
    </form>
  {/if}
</AuthPage>
