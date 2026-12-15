<script lang="ts">
  // The real first-party assets from modula-native (traced lowercase
  // wordmark, light and dark, plus the white flower on teal) — never HTML
  // text pretending to be a logo, never a placeholder mark. CSS picks the
  // wordmark that matches the active theme; both are the same silhouette.
  let {
    flower = 38,
    wordmark = true,
    label = "",
  }: { flower?: number; wordmark?: boolean; label?: string } = $props();
</script>

<span class="brand" role={label ? "img" : undefined} aria-label={label || undefined}>
  <img class="brand-flower" src="/modula-flower.png" alt="" width={flower} height={flower} />
  {#if wordmark}
    <img class="brand-wordmark brand-wordmark-light" src="/modula-wordmark.svg" alt="" />
    <img class="brand-wordmark brand-wordmark-dark" src="/modula-wordmark-dark.svg" alt="" />
  {/if}
</span>
