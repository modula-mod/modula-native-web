<script lang="ts">
  // Reviews read with cursor, plus your own review only when the product
  // is already yours. The server does not require an install; the web
  // does, so nobody is invited to review something they never ran. The
  // version reviewed is the installed one, exactly.
  import { untrack } from "svelte";
  import { appErrorMessage, type Installed } from "../../api";
  import type { ProductDetail, ProductReview } from "../../v3";
  import type { LibraryApi } from "./library";

  let { lib, detail, mine }: { lib: LibraryApi; detail: ProductDetail; mine?: Installed } = $props();
  let reviews = $state<ProductReview[]>(untrack(() => detail.reviews));
  let cursor = $state<string | null>(untrack(() => detail.reviewsNextCursor));
  let aggregates = $state(untrack(() => detail.reviewAggregates));
  let error = $state(""); let busy = $state(false);
  const initialOwn = untrack(() => mine
    ? detail.reviews.find((x) => x.isOwnReview && x.version === mine.version) : undefined);
  let rating = $state(initialOwn?.rating ?? 5);
  let text = $state(initialOwn?.reviewText ?? "");
  const own = $derived(mine ? reviews.find((r) => r.isOwnReview && r.version === mine.version) : undefined);

  async function more() {
    if (!cursor || busy) return; busy = true; error = "";
    try {
      const p = await lib.reviews(detail.product.moduleId, cursor);
      const seen = new Set(reviews.map((r) => r.reviewId));
      reviews = [...reviews, ...p.reviews.filter((r) => !seen.has(r.reviewId))];
      cursor = p.nextCursor; aggregates = p.aggregates;
    } catch (e) { error = appErrorMessage(e); } finally { busy = false; }
  }
  async function refresh() {
    const p = await lib.reviews(detail.product.moduleId);
    reviews = p.reviews; cursor = p.nextCursor; aggregates = p.aggregates;
  }
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!mine || busy) return; busy = true; error = "";
    try {
      if (own) await lib.updateReview(detail.product.moduleId, own.reviewId, rating, text);
      else await lib.createReview(detail.product.moduleId, mine.version, rating, text);
      await refresh();
    } catch (e) { error = appErrorMessage(e); } finally { busy = false; }
  }
  async function remove() {
    if (!own || busy) return; busy = true; error = "";
    try { await lib.deleteReview(detail.product.moduleId, own.reviewId); text = ""; await refresh(); }
    catch (e) { error = appErrorMessage(e); } finally { busy = false; }
  }
  function editOwn() { if (own) { rating = own.rating; text = own.reviewText ?? ""; } }
</script>

<h4>Reviews</h4>
{#if error}<p class="inline-error" role="alert">{error}</p>{/if}
{#if detail.reviewsUnavailable}<p>Reviews open once a version is published.</p>
{:else if detail.reviewsError && !reviews.length}
  <p class="inline-error" role="alert">Reviews did not load: {appErrorMessage(detail.reviewsError)}</p>
{:else}
  {#if aggregates && aggregates.count}
    <p class="product-meta">{aggregates.count} review{aggregates.count === 1 ? "" : "s"}{aggregates.average !== null ? ` · average ${aggregates.average} / 5` : ""}</p>
  {/if}
  {#if reviews.length}
    {#each reviews as r (r.reviewId)}
      <article class="v3-row"><div>
        <strong>{r.authorHandle ? `@${r.authorHandle}` : "Review"}</strong>
        <small>{r.rating} / 5 · version {r.version}{r.isOwnReview ? " · yours" : ""}</small>
        {#if r.reviewText}<p>{r.reviewText}</p>{/if}
      </div></article>
    {/each}
    {#if cursor}<p class="load-more"><button class="button secondary" disabled={busy} onclick={more}>Load more reviews</button></p>{/if}
  {:else}<p>No reviews yet — no invented ratings.</p>{/if}

  {#if mine}
    <form class="v3-compose" onsubmit={submit}>
      <p>{own ? `Your review of version ${mine.version}` : `Review version ${mine.version}, the one already yours`}</p>
      <label>Rating
        <select bind:value={rating}>
          {#each [1, 2, 3, 4, 5] as n}<option value={n}>{n} / 5</option>{/each}
        </select>
      </label>
      <label>Review <small>optional, up to 2,000 characters</small>
        <textarea bind:value={text} maxlength="2000" rows="4"></textarea>
      </label>
      <span class="chip-row">
        <button class="button primary small" disabled={busy}>{own ? "Save your review" : "Publish your review"}</button>
        {#if own}
          <button class="button secondary small" type="button" disabled={busy} onclick={editOwn}>Load your words</button>
          <button class="button danger-outline small" type="button" disabled={busy} onclick={remove}>Delete your review</button>
        {/if}
      </span>
      {#if !own && cursor}<small>Your review may be on a later page; if the server says one already exists, load more reviews first.</small>{/if}
    </form>
  {:else}
    <p class="hub-note">Reviews here are for people who already have the product in the app.</p>
  {/if}
{/if}

<style>
  select { min-height: 44px; border: 1px solid var(--separator); border-radius: 12px;
    background: var(--surface); color: var(--text-1); padding: 8px 12px; }
</style>
