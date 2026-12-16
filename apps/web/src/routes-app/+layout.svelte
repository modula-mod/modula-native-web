<script lang="ts">
  // App-only layout. It imports only the web shell's own design system — no
  // other site's CSS, shell or routes can ride along into the app build.
  import { onMount } from "svelte";
  import { session } from "../lib/session.svelte";
  import "../lib/app/shell.css";
  // After the shell, the cascade the split component files had: every
  // surface style in one file instead of fifteen (see surfaces.css).
  import "../lib/app/styles/surfaces.css";

  let { children } = $props();

  onMount(() => {
    void session.restore();
  });
</script>

<svelte:head>
  <title>modula — your digital world, your way</title>
</svelte:head>

{@render children()}
