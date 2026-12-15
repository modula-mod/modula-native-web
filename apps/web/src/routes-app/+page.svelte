<script lang="ts">
  // Signed out: the door. Signed in: the shell. Views inside the shell are
  // state plus hash, because the memory-only session would not survive a
  // page reload.
  import Entry from "../lib/app/Entry.svelte";
  import SectionState from "../lib/app/SectionState.svelte";
  import Shell from "../lib/app/Shell.svelte";
  import { session } from "../lib/session.svelte";
</script>

{#if session.status === "restoring"}
  <main class="restoring">
    <img src="/modula.svg" alt="Modula" width="52" height="52" />
    <SectionState kind="loading" rows={2} />
  </main>
{:else if session.status === "signed-in" && session.account}
  <Shell />
{:else}
  <Entry />
{/if}
