<script lang="ts">
  import { goto } from "$app/navigation";
  import SignIn from "../../lib/app/SignIn.svelte";
  import AuthPage from "../../lib/app/domains/auth/AuthPage.svelte";
  import { session } from "../../lib/session.svelte";

  $effect(() => {
    if (session.status === "signed-in") void goto("/");
  });
</script>

<svelte:head><title>Sign in — modula</title></svelte:head>

<AuthPage label="Sign in to modula">
  <h1>Welcome back</h1>
  <p class="entry-card-lede">Your identity, your people and your Moliboo are where you left them.</p>
  <SignIn />
  <div class="entry-new">
    <strong>New to modula?</strong>
    <p>modula on the web is for accounts that already exist. Registration isn't open here yet.</p>
    <button type="button" class="text-link" onclick={() => goto("/legal")}>Draft terms and privacy — not yet in effect</button>
  </div>
</AuthPage>
