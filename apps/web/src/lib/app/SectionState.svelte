<script lang="ts">
  // The one loading / error / empty treatment every section uses, so a section
  // that fails says so honestly and offers its own retry without taking the
  // rest of the shell down with it.
  import Icon from "./Icon.svelte";

  let {
    kind,
    title = "",
    message = "",
    retry,
    rows = 3,
  }: {
    kind: "loading" | "error" | "empty";
    title?: string;
    message?: string;
    retry?: () => void;
    rows?: number;
  } = $props();
</script>

{#if kind === "loading"}
  <div class="skeleton" role="status" aria-label="Loading">
    {#each Array(rows) as _, i (i)}
      <div class="skeleton-row">
        <span class="skeleton-dot"></span>
        <span class="skeleton-lines">
          <span class="skeleton-line short"></span>
          <span class="skeleton-line"></span>
          <span class="skeleton-line mid"></span>
        </span>
      </div>
    {/each}
  </div>
{:else}
  <div class="section-state" role={kind === "error" ? "alert" : "status"}>
    <span class="section-state-icon"><Icon name={kind === "error" ? "shield" : "spark"} size={26} /></span>
    {#if title}<h3>{title}</h3>{/if}
    {#if message}<p>{message}</p>{/if}
    {#if retry}
      <button class="button secondary" type="button" onclick={retry}>Try again</button>
    {/if}
  </div>
{/if}
