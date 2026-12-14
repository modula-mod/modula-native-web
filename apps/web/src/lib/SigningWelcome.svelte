<script lang="ts">
  import SignInForm from "./SignInForm.svelte";
  import Artwork from "./SigningArt.svelte";
  import { link } from "./studio.svelte";
  let { embedded = false, programme = false } = $props();
</script>

<div class="welcome" data-signing-home>
  <section class="intro">
    {#if programme}
      <h1>Become<br/><span>a builder.</span></h1>
      <p>Sign in to create your developer profile, enrol in the Builder Programme or check your application.</p>
    {:else}
      <h1>Sign and publish<br/><span>your releases.</span></h1>
      <p>Manage developers, review access and bring your modules to Product Hub.</p>
    {/if}
    <Artwork />
  </section>
  <div class="auth-stack">
    <SignInForm {embedded} />
    <p class="small center"><a href={link(programme ? "overview" : "programme")}>{programme ? "Return to signing" : "Join the Builder Programme"}</a></p>
  </div>
</div>

<style>
  .auth-stack { min-width: 0; }
  .auth-stack p { margin: 20px 0 0; }
</style>
