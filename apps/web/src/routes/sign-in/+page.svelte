<script lang="ts">
  import SignInForm from "../../lib/SignInForm.svelte";
  import SigningWelcome from "../../lib/SigningWelcome.svelte";
  import { signingSite } from "../../lib/studio.svelte";
</script>
<svelte:head><title>Sign in — modula</title></svelte:head>
{#if signingSite}<SigningWelcome />{:else}<SignInForm />{/if}
