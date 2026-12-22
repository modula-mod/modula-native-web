<script lang="ts">
  // The real first-party assets, shared with the web app's static tree: the
  // traced lowercase wordmark (light and dark) and the flower. Never HTML
  // text pretending to be a logo, and the brand is always lowercase modula.
  let { flower = 38, label = "modula" }: { flower?: number; label?: string } = $props();
</script>

<span class="brand" role="img" aria-label={label}>
  <img class="brand-flower" src="/modula-flower.png" alt="" width={flower} height={flower} />
  <img class="brand-wordmark brand-wordmark-light" src="/modula-wordmark.svg" alt="" />
  <img class="brand-wordmark brand-wordmark-dark" src="/modula-wordmark-dark.svg" alt="" />
</span>
