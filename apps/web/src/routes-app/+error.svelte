<script lang="ts">
  // The app's error boundary. SvelteKit renders this page when an address
  // matches no route (404) or a page fails while loading, and the static
  // host's 200.html fallback means unknown addresses land here too. The
  // copy comes from lib/app/error-page and says only what the client can
  // know — it never claims a page was deleted or moved. The way back is a
  // plain link to /, not a scripted navigation, so it still works when the
  // failure that brought the person here took the app's JavaScript down
  // with it.
  import { page } from "$app/state";
  import Brand from "../lib/app/Brand.svelte";
  import { errorPageCopy } from "../lib/app/error-page";

  const copy = $derived(errorPageCopy(page.status));
</script>

<svelte:head><title>{copy.title} — modula</title></svelte:head>

<main class="auth-page">
  <div class="entry-aurora" aria-hidden="true">
    <span class="orb orb-teal"></span>
    <span class="orb orb-lavender"></span>
  </div>
  <section class="entry-card auth-card" aria-label={copy.title}>
    <a class="wordmark" href={copy.homePath} aria-label="modula home">
      <Brand flower={40} />
    </a>
    <h1>{copy.title}</h1>
    <p class="entry-card-lede">{copy.message}</p>
    <a class="button primary cta" href={copy.homePath}>{copy.homeLabel}</a>
  </section>
</main>
