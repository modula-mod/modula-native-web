<script lang="ts">
  import SignInForm from "./SignInForm.svelte";
  import Artwork from "./SigningArt.svelte";
  let { embedded = false } = $props();
</script>

<div class="welcome" data-signing-home>
  <section class="intro">
    <h1>Sign and publish<br/><span>your releases.</span></h1>
    <p>Manage developers, review access and bring your modules to Product Hub.</p>
    <Artwork />
  </section>
  <SignInForm {embedded} />
</div>
