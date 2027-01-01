<script lang="ts">
  // The default site's error boundary. SvelteKit renders this page when an
  // address matches no route (404) or a page fails while loading, and the
  // static host's 200.html fallback means unknown addresses land here too.
  // The copy comes from lib/error-page and says only what the client can
  // know — it never claims a page was deleted or moved. The way back is a
  // plain link to /, not a scripted navigation, so it still works when the
  // failure that brought the person here took the site's JavaScript down
  // with it. This changes no signing behaviour: the /signing pages keep
  // working exactly as before.
  import { page } from "$app/state";
  import { errorPageCopy } from "../lib/error-page";

  const copy = $derived(errorPageCopy(page.status));
</script>

<svelte:head><title>{copy.title} — modula</title></svelte:head>

<section class="page" aria-label={copy.title}>
  <h1>{copy.title}</h1>
  <p class="subtitle">{copy.message}</p>
  <a class="button-primary button-block" href={copy.homePath}>{copy.homeLabel}</a>
</section>
