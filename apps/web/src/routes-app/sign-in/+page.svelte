<script lang="ts">
  import { goto } from "$app/navigation";
  import Brand from "../../lib/app/Brand.svelte";
  import SignIn from "../../lib/app/SignIn.svelte";
  import { session } from "../../lib/session.svelte";

  $effect(() => {
    if (session.status === "signed-in") void goto("/");
  });
</script>

<svelte:head><title>Sign in — modula</title></svelte:head>

<main class="auth-page">
  <div class="entry-aurora" aria-hidden="true">
    <span class="orb orb-teal"></span>
    <span class="orb orb-lavender"></span>
  </div>
  <section class="entry-card auth-card" aria-label="Sign in to modula">
    <button type="button" class="wordmark" onclick={() => goto("/")} aria-label="modula home">
      <Brand flower={40} />
    </button>
    <h1>Welcome back</h1>
    <p class="entry-card-lede">Your identity, your people and your Moliboo are where you left them.</p>
    <SignIn />
    <div class="entry-new">
      <strong>New to modula?</strong>
      <p>
        Account creation is not on the web yet. Create your account in the modula app, and it
        will be waiting for you here.
      </p>
    </div>
  </section>
</main>
