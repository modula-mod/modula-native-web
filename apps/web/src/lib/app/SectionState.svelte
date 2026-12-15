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
    loadingLabel = "Loading",
  }: {
    kind: "loading" | "error" | "empty";
    title?: string;
    message?: string;
    retry?: () => void;
    rows?: number;
    /** What a screen reader hears instead of a row of grey bars. */
    loadingLabel?: string;
  } = $props();

  // A caller asking for 0 or 400 rows gets a sane skeleton, not a blank
  // section or a page of shimmer.
  const rowCount = $derived(Math.min(12, Math.max(1, Math.trunc(rows) || 1)));
</script>

{#if kind === "loading"}
  <div class="skeleton" role="status" aria-busy="true">
    <span class="visually-hidden">{loadingLabel}</span>
    <div aria-hidden="true">
      {#each Array(rowCount) as _, i (i)}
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
  </div>
{:else}
  <div class="section-state" role={kind === "error" ? "alert" : "status"}>
    <span class="section-state-icon" aria-hidden="true"><Icon name={kind === "error" ? "shield" : "spark"} size={26} /></span>
    {#if title}<h3 dir="auto">{title}</h3>{/if}
    {#if message}<p dir="auto">{message}</p>{/if}
    {#if retry}
      <button class="button secondary" type="button" onclick={retry}>Try again</button>
    {/if}
  </div>
{/if}

<style>
  /* Long handles and unbroken URLs in an honest error must wrap, never push
     the section sideways at 320px or 200% zoom. */
  .section-state h3,
  .section-state p {
    overflow-wrap: anywhere;
    unicode-bidi: isolate;
  }

  /* The account reduce-motion setting stops the shimmer too. shell.css only
     covered Moliboo, panels and the liquid picker for data-reduce-motion, so
     a person who asked modula itself for less motion still got an endlessly
     sweeping skeleton; the OS setting already crushed it globally. */
  :global(:root[data-reduce-motion]) .skeleton-dot,
  :global(:root[data-reduce-motion]) .skeleton-line {
    animation: none;
    background: var(--elevated);
  }
  @media (prefers-reduced-motion: reduce) {
    .skeleton-dot,
    .skeleton-line {
      animation: none;
      background: var(--elevated);
    }
  }

  /* Forced colours: gradients and tints disappear, so the skeleton and the
     state icon keep a real border instead of becoming blank space. */
  @media (forced-colors: active) {
    .skeleton-dot,
    .skeleton-line,
    .section-state-icon {
      background: Canvas;
      border: 1px solid GrayText;
      forced-color-adjust: none;
    }
    .section-state-icon {
      color: CanvasText;
    }
  }
</style>
