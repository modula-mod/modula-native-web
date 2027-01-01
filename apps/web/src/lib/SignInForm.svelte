<script lang="ts">
  import { goto } from "$app/navigation";
  import { onDestroy } from "svelte";
  import { session } from "./session.svelte";
  import { looksLikeEmail } from "./auth-errors";

  import Icon from "./StudioIcon.svelte";
  import { signingSite } from "./studio.svelte";

  let { embedded = false } = $props();
  let reveal = $state(false);
  let email = $state("");
  let password = $state("");
  let emailTouched = $state(false);
  let attemptedSubmit = $state(false);
  let submitted = $state(false);
  let wait = $state(0);

  let snapshot = $derived(session.snapshot);

  // Per-route 429: count the wait down once a second, then re-enable.
  let timer: ReturnType<typeof setInterval> | undefined;
  $effect(() => {
    const remaining = session.rateLimitWait();
    if (remaining > 0) {
      wait = remaining;
      if (timer === undefined) {
        timer = setInterval(() => {
          wait = session.rateLimitWait();
          if (wait <= 0 && timer !== undefined) {
            clearInterval(timer);
            timer = undefined;
          }
        }, 1000);
      }
    } else {
      wait = 0;
    }
  });
  onDestroy(() => {
    if (timer !== undefined) clearInterval(timer);
  });

  let trimmedEmail = $derived(email.trim());
  let emailMessage = $derived.by(() => {
    if (!emailTouched && !attemptedSubmit) return null;
    if (trimmedEmail === "") return "Enter your email.";
    if (!trimmedEmail.includes("@")) return "Sign in with your email address, not your username.";
    if (!looksLikeEmail(trimmedEmail)) return "That email address looks incomplete.";
    return null;
  });
  let passwordMessage = $derived(
    attemptedSubmit && password === "" && !snapshot.error ? "Enter your password." : null,
  );
  let canSubmit = $derived(
    trimmedEmail !== "" && password !== "" && !snapshot.busy && wait === 0,
  );

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (wait > 0 || snapshot.busy) return;
    if (!canSubmit || !looksLikeEmail(trimmedEmail)) {
      attemptedSubmit = true;
      submitted = false;
      return;
    }
    attemptedSubmit = false;
    submitted = true;
    const credential = password;
    password = "";
    reveal = false;
    const ok = await session.signIn(trimmedEmail, credential);
    if (ok && !embedded) {
      // Client-side navigation: a full document navigation would destroy
      // the SessionManager singleton and the in-memory tokens with it,
      // landing the user on a signed-out home. goto keeps the session.
      await goto("/");
    }
  }
</script>

<div class="page" class:credentials={signingSite}>
  <form class="card" onsubmit={submit} novalidate>
    {#if signingSite}
      <h2>Sign in</h2>
      <p class="subtitle">Use your modula account to continue.</p>
    {:else}
      <h1>Welcome back</h1>
      <p class="subtitle">Sign in to your digital world, your way.</p>
    {/if}
    <div class="field">
      <label for="auth-email">Email address</label>
      <input
        id="auth-email"
        type="email"
        autocomplete="username"
        placeholder="you@example.com"
        bind:value={email}
        onblur={() => (emailTouched = true)}
        disabled={snapshot.busy}
      />
      {#if emailMessage}
        <p class="field-message" role="alert">{emailMessage}</p>
      {/if}
    </div>

    <div class="field">
      <div class="row-between"><label for="auth-password">Password</label><a class="small" href="/forgot-password">Forgot password?</a></div>
      <div class="password-field">
      <input
        id="auth-password"
        type={reveal ? "text" : "password"}
        autocomplete="current-password"
        placeholder="Password"
        bind:value={password}
        disabled={snapshot.busy}
      />
        <button type="button" class="reveal" aria-label={reveal ? "Hide password" : "Show password"} onclick={() => (reveal = !reveal)}><Icon name={reveal ? "eyeOff" : "eye"} /></button>
      </div>
      {#if passwordMessage}
        <p class="field-message" role="alert">{passwordMessage}</p>
      {/if}
    </div>

    {#if snapshot.error}
      <p class="banner banner-error" role="alert">{snapshot.error}</p>
    {/if}

    <button type="submit" class="button-primary" disabled={!canSubmit}>
      {wait > 0 ? `Try again in ${wait} seconds` : snapshot.busy ? "Signing in…" : "Sign in"}
      {#if signingSite}<Icon name="arrow" />{/if}
    </button>
  </form>
  {#if !signingSite}<p class="muted small center">New to modula? Account creation arrives with a later milestone.</p>{/if}
</div>

<style>
  .password-field { position: relative; }
  .password-field input { width: 100%; padding-right: 50px; }
  .reveal { display: grid; place-items: center; position: absolute; inset: 0 0 0 auto; width: 46px; border: 0; background: transparent; color: var(--ink-secondary); cursor: pointer; }
</style>
