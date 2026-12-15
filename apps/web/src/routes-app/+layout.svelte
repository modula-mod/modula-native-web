<script lang="ts">
  // App-only layout. It imports only the web shell's own design system — no
  // other site's CSS, shell or routes can ride along into the app build.
  import { onMount } from "svelte";
  import { session } from "../lib/session.svelte";
  import "../lib/app/shell.css";

  let { children } = $props();

  onMount(() => {
    void session.restore();
  });
</script>

<svelte:head>
  <title>modula — your digital world, your way</title>
</svelte:head>

{@render children()}
