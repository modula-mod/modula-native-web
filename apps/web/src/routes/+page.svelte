<script lang="ts">
  import { session } from "../lib/session.svelte";

  let snapshot = $derived(session.snapshot);

  async function signOut() {
    await session.signOut();
    window.location.href = "/";
  }
</script>

<svelte:head>
  <title>Modula — your digital world, your way</title>
</svelte:head>

{#if snapshot.status === "restoring"}
  <div class="page">
    <h1>Welcome back</h1>
    <p class="subtitle">Restoring your session…</p>
  </div>
{:else if snapshot.status === "signed-in" && snapshot.account}
  <div class="page-wide">
    <h1>Welcome back, {snapshot.account.displayName ?? snapshot.account.primaryHandle}</h1>
    <p class="subtitle">You're signed in to Modula on the web.</p>
    <section class="card" aria-label="Your account">
      <h2>Your account</h2>
      <dl class="kv">
        <dt>Handle</dt>
        <dd>@{snapshot.account.primaryHandle}</dd>
        {#if snapshot.account.displayName}
          <dt>Display name</dt>
          <dd>{snapshot.account.displayName}</dd>
        {/if}
        {#if snapshot.account.email}
          <dt>Email</dt>
          <dd>{snapshot.account.email}</dd>
        {/if}
        <dt>Status</dt>
        <dd>{snapshot.account.status}</dd>
      </dl>
    </section>
    <section class="card">
      <h2>What next</h2>
      <p>
        The web shell is growing milestone by milestone. Feeds, modules and
        Moliboos arrive after auth — see the plan in the repo for the order.
      </p>
      <button type="button" class="button-secondary" onclick={signOut} disabled={snapshot.busy}>
        Sign out
      </button>
    </section>
  </div>
{:else}
  <div class="page">
    <h1>Welcome back</h1>
    <p class="subtitle">Sign in to your digital world, your way.</p>
    {#if snapshot.error}
      <p class="banner banner-notice" role="status">{snapshot.error}</p>
    {/if}
    <section class="card">
      <h2>Modula on the web</h2>
      <p>
        The same platform, the same account, in a browser tab. The shell owns
        the platform; the Greenfield backend owns product truth.
      </p>
      <a class="button-primary button-block" href="/sign-in">Sign in</a>
    </section>
    <p class="muted small center">New to Modula? Account creation arrives with a later milestone.</p>
  </div>
{/if}
