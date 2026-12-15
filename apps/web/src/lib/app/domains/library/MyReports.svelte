<script lang="ts">
  // V4-STUB-INTEGRATION-ONLY B14 replaces this file wholesale.
  // Honest on the integration branch only: no route is called, no data is
  // invented, and the Phase 3 gate fails if this marker reaches main.
  import SectionState from "../../SectionState.svelte";
  import type { SurfaceProps } from "../contract";

  let _props: SurfaceProps = $props();
</script>

<SectionState
  kind="empty"
  title="My reports is not in this build yet"
  message="This door is wired for the v4 integration branch. The surface itself has not landed, so nothing here pretends to work."
/>
