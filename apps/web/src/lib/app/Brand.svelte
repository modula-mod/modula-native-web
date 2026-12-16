<script lang="ts">
  // The real first-party assets from modula-native (traced lowercase
  // wordmark, light and dark, plus the white flower on teal) — never HTML
  // text pretending to be a logo, never a placeholder mark. CSS picks the
  // wordmark that matches the active theme; both are the same silhouette.
  let {
    // flower={0} is the shell wordmark alone (native Home/sidebar); the
    // flower keeps collapsed-rail and app-icon roles only.
    flower = 38,
    wordmark = true,
    label = "",
  }: { flower?: number; wordmark?: boolean; label?: string } = $props();
</script>

<!-- dir="ltr": the flower and the traced wordmark are a logo, not text. Under
     RTL the shell mirrors around them; they never flip, and the flower stays
     before the wordmark. Intrinsic sizes (wordmark 297x83 in the SVG itself)
     reserve the box before the asset lands, so the header does not jump. -->
<span class="brand" dir="ltr" role={label ? "img" : undefined} aria-label={label || undefined}>
  {#if flower > 0}<img
    class="brand-flower"
    src="/modula-flower.png"
    alt=""
    width={flower}
    height={flower}
    decoding="async"
    draggable="false"
  />{/if}
  {#if wordmark}
    <img class="brand-wordmark brand-wordmark-light" src="/modula-wordmark.svg" alt="" width="297" height="83" decoding="async" draggable="false" />
    <img class="brand-wordmark brand-wordmark-dark" src="/modula-wordmark-dark.svg" alt="" width="297" height="83" decoding="async" draggable="false" />
  {/if}
</span>

<style>
  .brand img {
    /* A logo is not selectable text and not a drag source. */
    user-select: none;
    -webkit-user-drag: none;
  }
  @media (forced-colors: active) {
    /* Keep the real assets: forced-colour remapping of a traced wordmark
       would erase it against Canvas. */
    .brand img {
      forced-color-adjust: none;
    }
  }
</style>
