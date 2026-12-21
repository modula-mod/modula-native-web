<script lang="ts">
  // Mode-gated by GET /v1/meta (deployed fd79f336): closed and unknown
  // modes never show a form that cannot work; invite-only asks for the code.
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import AuthPage from "../../lib/app/domains/auth/AuthPage.svelte";
  import {
    authApi, authFlowError, rememberChallenge, validHandle, validateRegistration,
    type RegistrationMode,
  } from "../../lib/app/domains/auth/auth";

  let mode = $state<RegistrationMode | null | "loading" | "error">("loading");
  let email = $state(""), password = $state(""), handle = $state("");
  let displayName = $state(""), inviteCode = $state(""), accepted = $state(false);
  let error = $state(""), handleNote = $state(""), busy = $state(false);
  let checkSeq = 0;

  async function load() {
    mode = "loading";
    try { mode = await authApi.registrationMode(); } catch { mode = "error"; }
  }
  onMount(() => void load());

  async function checkHandle() {
    const seq = ++checkSeq;
    handleNote = "";
    if (!validHandle(handle)) return;
    try {
      const r = await authApi.handleAvailability(handle);
      if (seq === checkSeq) handleNote = r.available ? `@${r.handle} is available.` : "That handle is not available.";
    } catch { /* availability is a hint; registration is the authority */ }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (mode !== "open" && mode !== "invite-only") return;
    const input = { email, password, handle, displayName, inviteCode, acceptedTerms: accepted };
    error = validateRegistration(input, mode) ?? "";
    if (error || busy) return;
    busy = true;
    try {
      const r = await authApi.register(input);
      rememberChallenge(r.challenge);
      password = "";
      await goto("/verify");
    } catch (e) { error = authFlowError(e, "register"); }
    finally { busy = false; }
  }
</script>

<svelte:head><title>Create your account — modula</title></svelte:head>
<AuthPage label="Create your modula account">
  <h1>Create your account</h1>
  {#if mode === "loading"}
    <p class="entry-card-lede" role="status">Checking whether registration is open…</p>
  {:else if mode === "error" || mode === null}
    <p class="entry-card-lede">Registration could not be checked just now, so no form is shown rather than one that may not work.</p>
    <button class="button primary cta" type="button" onclick={load}>Try again</button>
  {:else if mode === "closed"}
    <p class="entry-card-lede">Registration is closed at the moment. If you already have an account, you can sign in.</p>
    <button class="button primary cta" type="button" onclick={() => goto("/sign-in")}>Sign in</button>
  {:else}
    <p class="entry-card-lede">
      One identity that is yours, and a Moliboo born with your account.
      {mode === "invite-only" ? " Registration is invite-only at the moment." : ""}
      We will email you a six-digit code to verify your address.
    </p>
    <form class="auth-form" onsubmit={submit} novalidate>
      <div class="field"><label for="reg-name">Your name</label>
        <input id="reg-name" autocomplete="name" bind:value={displayName} required /></div>
      <div class="field"><label for="reg-handle">Handle</label>
        <input id="reg-handle" autocomplete="username" autocapitalize="none" spellcheck="false"
          placeholder="your.handle" bind:value={handle} onblur={checkHandle} required />
        {#if handleNote}<p class="auth-hint" role="status">{handleNote}</p>{/if}</div>
      <div class="field"><label for="reg-email">Email address</label>
        <input id="reg-email" type="email" autocomplete="email" inputmode="email" bind:value={email} required /></div>
      <div class="field"><label for="reg-password">Password <small>at least 10 characters</small></label>
        <input id="reg-password" type="password" autocomplete="new-password" bind:value={password} required /></div>
      {#if mode === "invite-only"}
        <div class="field"><label for="reg-invite">Invitation code</label>
          <input id="reg-invite" autocomplete="off" bind:value={inviteCode} required /></div>
      {/if}
      <label class="auth-check"><input type="checkbox" bind:checked={accepted} />
        <span>I acknowledge modula's terms and privacy notice.</span></label>
      {#if error}<p class="inline-error" role="alert">{error}</p>{/if}
      <button class="button primary cta" type="submit" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
      <p class="auth-links"><button type="button" class="text-link" onclick={() => goto("/sign-in")}>Already have an account? Sign in</button></p>
      <p class="auth-note">Your password is sent only to modula and is never stored in the browser. Sessions on the web live in this tab's memory only.</p>
    </form>
  {/if}
</AuthPage>
