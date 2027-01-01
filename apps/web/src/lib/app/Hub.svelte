<script lang="ts">
  // Product Hub: one continuous flow, districts derived from the kinds the
  // registry actually lists (games are Gubic), trust in native words, and no
  // featured carousel invented out of nothing. There are deliberately no
  // install, open or run buttons: no web host has proved loading a downloaded
  // contribution yet, so the Hub browses and shows what is yours, honestly.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import SectionState from "./SectionState.svelte";
  import {
    appErrorMessage,
    deriveDistricts,
    productStateLabel,
    trustLabel,
    type AppApi,
    type Installed,
    type Product,
  } from "./api";
  import { createRequestSequencer, runLatest } from "./requests";
  import { rarityLabel, type Gubic, type HandleCheck, type ProductDetail, type V3Api } from "./v3";

  let { api, v3 }: { api: AppApi; v3: V3Api } = $props();

  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state("");
  let installedError = $state("");
  let products = $state<Product[]>([]);
  let catalogueTruncated = $state(false);
  const hubRequests = createRequestSequencer();
  let installed = $state<Installed[]>([]);
  let selected = $state("all");
  let query = $state("");
  let detail = $state<ProductDetail | null>(null);
  let detailError = $state("");
  let nextCursor = $state<string | null>(null);
  let gubic = $state<Gubic | null>(null);
  // Derived district rule: Gubic exists only while gubic_play is
  // available AND real games are listed.
  const gubicDistrict = $derived(!!gubic?.enabled && gubic.games.length > 0);
  let handle = $state("");
  let handleResult = $state<HandleCheck | null>(null);
  let watchlist = $state<HandleCheck[]>([]);
  let handleError = $state("");
  let busy = $state(false);
  // Detail has its own generation and busy flag: Details stays tappable
  // while a product loads, and a slow earlier product can never overwrite
  // the one picked after it, error over it, or clear its loading state.
  const detailRequests = createRequestSequencer();
  let detailBusy = $state(false);
  let moreError = $state("");
  let reviewsBusy = $state(false);
  let reviewsMoreError = $state("");
  async function openDetail(product: Product) {
    detail = null; detailError = ""; detailBusy = true; reviewsMoreError = "";
    let stale = false;
    try {
      const result = await runLatest(detailRequests, () => v3.productDetail(product));
      stale = result.stale;
      if (!result.stale) detail = result.value;
    } catch (e) { detailError = appErrorMessage(e); }
    finally { if (!stale) detailBusy = false; }
  }
  async function moreReviews() {
    const cursor = detail?.reviewsNextCursor;
    if (!cursor || !detail || reviewsBusy) return;
    const current = detail;
    reviewsBusy = true; reviewsMoreError = "";
    try {
      const p = await v3.productReviewsPage(current.product.moduleId, cursor);
      // A different product opened meanwhile: its reviews own the screen.
      if (detail !== current) return;
      const seen = new Set(current.reviews.map((r) => r.reviewId));
      detail = {
        ...current,
        reviews: [...current.reviews, ...p.reviews.filter((r) => !seen.has(r.reviewId))],
        reviewsNextCursor: p.nextCursor,
      };
    } catch (e) { if (detail === current) reviewsMoreError = appErrorMessage(e); }
    finally { reviewsBusy = false; }
  }
  async function moreProducts() {
    if (!nextCursor || busy) return; busy = true; moreError = "";
    try { const p = await v3.productsPage(nextCursor); const seen=new Set(products.map(x=>x.moduleId)); products=[...products,...p.items.filter(x=>!seen.has(x.moduleId))]; nextCursor=p.nextCursor; catalogueTruncated=p.nextCursor!==null; }
    catch(e){moreError=appErrorMessage(e)} finally{busy=false}
  }
  async function loadDoors() {
    gubic = await v3.gubic();
    try{watchlist=await v3.watchlist()}catch(e){handleError=appErrorMessage(e)}
  }
  async function checkHandle(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true; handleError = "";
    try { handleResult = await v3.checkHandle(handle); }
    catch (e) { handleError = appErrorMessage(e); }
    finally { busy = false; }
  }
  async function toggleWatch(){
    if(!handleResult||busy) return; busy=true; handleError="";
    try{
      await v3.watchHandle(handleResult.handle,!handleResult.watching);
      handleResult={...handleResult,watching:!handleResult.watching};
      watchlist=await v3.watchlist();
    }catch(e){handleError=appErrorMessage(e)}finally{busy=false}
  }


  const districts = $derived(deriveDistricts(products));
  const installedById = $derived(new Map(installed.map((i) => [i.moduleId, i])));
  const yours = $derived(products.filter((p) => installedById.has(p.moduleId)));
  const visible = $derived.by(() => {
    const base =
      selected === "all"
        ? products
        : selected === "yours"
          ? yours
          : (districts.find((d) => d.kind === selected)?.items ?? []);
    const q = query.trim().toLowerCase();
    return q
      ? base.filter((p) => `${p.name} ${p.description} ${p.publisherName}`.toLowerCase().includes(q))
      : base;
  });

  async function load() {
    const isCurrent = hubRequests.begin();
    loadState = "loading";
    installedError = "";
    const [catalogue, mine] = await Promise.allSettled([api.products(), api.installed()]);
    if (!isCurrent()) return;
    if (mine.status === "fulfilled") installed = mine.value;
    else installedError = appErrorMessage(mine.reason);
    if (catalogue.status === "fulfilled") {
      products = catalogue.value.items;
      catalogueTruncated = catalogue.value.nextCursor !== null; nextCursor = catalogue.value.nextCursor;
      loadState = "ready";
    } else {
      error = appErrorMessage(catalogue.reason);
      loadState = "error";
    }
  }

  onMount(() => {
    void load(); void loadDoors();
  });
</script>

<div class="hub">
  <header class="hub-head">
    <div>
      <p class="eyebrow">Product Hub</p>
      <h2>Modules, games and everything else modula can gain — in one place.</h2>
      <p class="hub-honest">
        <Icon name="shield" size={16} />
        Installing and running modules is not on the web yet. You can browse the Hub here and
        see what is already yours.
      </p>
    </div>
    <div class="search-field hub-search">
      <Icon name="search" size={18} />
      <label class="visually-hidden" for="hub-query">Search the Product Hub</label>
      <input id="hub-query" type="search" placeholder="Search the Hub" bind:value={query} />
    </div>
  </header>

  {#if loadState === "loading"}
    <SectionState kind="loading" rows={4} />
  {:else if loadState === "error"}
    <SectionState kind="error" title="The Hub did not load" message={error} retry={load} />
  {:else}
    {#if installedError}
      <p class="inline-error" role="alert">
        What is yours could not be loaded ({installedError}) The catalogue below is still real.
      </p>
    {/if}

    {#if detailError}<p class="inline-error" role="alert">{detailError}</p>{/if}
    {#if gubic?.capabilitiesError}<p class="inline-error" role="alert">Gubic availability did not load: {appErrorMessage(gubic.capabilitiesError)}</p>{/if}
    {#if gubic?.gamesError}<p class="inline-error" role="alert">Gubic games did not load: {appErrorMessage(gubic.gamesError)}</p>{/if}
    {#if detailBusy && !detail}<SectionState kind="loading" rows={2} />{/if}
    {#if detail}
      <section class="product-detail" aria-label="{detail.product.name} details">
        <button class="text-link" type="button" onclick={() => (detail = null)}>← Product Hub</button>
        <span class="product-mark" class:gubic={detail.product.productKind === "game"}><Icon name={detail.product.productKind === "game" ? "spark" : "modules"} size={30} /></span>
        <h3>{detail.product.name}</h3><p>{detail.product.description}</p>
        <p class="product-meta">{trustLabel(detail.product.trustLevel)}{detail.product.publisherName ? ` · ${detail.product.publisherName}` : ""} · {detail.product.productKind}</p>
        <p><span class="chip quiet">{productStateLabel(detail.product, installedById.get(detail.product.moduleId))}</span></p>
        <p class="hub-note">Vault Notes is the only genuinely downloadable product today, and no downloaded contribution runs on the web yet. There is no install or run button here until that is proven.</p>
        {#if detail.installabilityReason}<p class="product-meta">Registry: {detail.installabilityReason} ({detail.installabilityStatus})</p>{/if}
        {#if detail.platforms.length}<h4>Platforms</h4><p>{detail.platforms.join(", ")}</p>{/if}
        {#if detail.permissions.length}<h4>Permissions asked for</h4><ul>{#each detail.permissions as x}<li><strong>{x.permission}</strong>{x.risk ? ` · ${x.risk} risk` : ""}{x.reason ? ` — ${x.reason}` : ""}</li>{/each}</ul>{/if}
        <h4>Publisher</h4>
        {#if detail.publisherError}<p class="inline-error" role="alert">Publisher record did not load: {appErrorMessage(detail.publisherError)}{detail.product.publisherName ? ` The detail names ${detail.product.publisherName}.` : ""}</p>
        {:else if detail.publisher}<p><strong>{detail.publisher.displayName}</strong> · {trustLabel(detail.publisher.trustLevel)} · {detail.publisher.status}{#if detail.publisher.website} · <a href={detail.publisher.website} target="_blank" rel="noopener noreferrer">{detail.publisher.website}</a>{/if}</p>
        {:else if detail.product.publisherName}<p><strong>{detail.product.publisherName}</strong></p>
        {:else}<SectionState kind="empty" title="No publisher returned" message="The registry returned no publisher for this product." />{/if}
        <h4>Versions</h4>
        {#if detail.versionsError}<p class="inline-error" role="alert">Versions did not load: {appErrorMessage(detail.versionsError)}</p>
        {:else if detail.versions.length}{#each detail.versions as v (v.releaseId || v.version)}<article class="v3-row"><div><strong>Version {v.version}</strong><small>{v.releaseChannel} · {v.releaseState}{v.publishedAt ? ` · ${new Date(v.publishedAt).toLocaleDateString("en-GB")}` : ""}</small></div></article>{/each}
        {:else}<SectionState kind="empty" title="No public versions yet" message="The registry returned no versions for this product." />{/if}
        <h4>Reviews</h4>
        {#if detail.reviewsUnavailable}<SectionState kind="empty" title="Reviews are not open yet" message="Reviews open once a version is published." />
        {:else if detail.reviewsError}<p class="inline-error" role="alert">Reviews did not load: {appErrorMessage(detail.reviewsError)}</p>
        {:else if detail.reviews.length}
          {#if detail.reviewAggregates}<p class="product-meta">{detail.reviewAggregates.count} review{detail.reviewAggregates.count === 1 ? "" : "s"}{detail.reviewAggregates.average !== null ? ` · average ${detail.reviewAggregates.average} / 5` : ""}</p>{/if}
          {#each detail.reviews as r (r.reviewId)}<article class="v3-row"><div><strong>{r.authorHandle ? `@${r.authorHandle}` : "Review"}</strong> <small>{r.rating} / 5 · version {r.version}{r.isOwnReview ? " · yours" : ""}{r.createdAt ? ` · ${new Date(r.createdAt).toLocaleDateString("en-GB")}` : ""}</small>{#if r.reviewText}<p>{r.reviewText}</p>{/if}</div></article>{/each}
          {#if detail.reviewsNextCursor}
            {#if reviewsMoreError}<p class="inline-error" role="alert">More reviews did not load: {reviewsMoreError}</p>{/if}
            <p class="load-more"><button class="button secondary" type="button" disabled={reviewsBusy} onclick={moreReviews}>Load more reviews</button></p>
          {/if}
        {:else}<SectionState kind="empty" title="No reviews yet" message="No invented ratings — reviews appear here exactly as the registry returns them." />{/if}
      </section>
    {:else if selected === "gubic" && gubicDistrict && gubic}
      <section class="product-detail"><p class="eyebrow">Gubic</p><h3>Games inside modula</h3>
      <p>Real Gubic catalogue results only. Games do not install or run in this browser yet.</p>
      {#if gubic.categoriesError}<p class="inline-error" role="alert">Categories did not load: {appErrorMessage(gubic.categoriesError)}</p>
      {:else if gubic.categories.length}<div class="chip-row">{#each gubic.categories as c (c.category)}<span class="chip quiet">{c.category} · {c.gameCount}</span>{/each}</div>{/if}
      <div class="v3-grid">{#each gubic.games as g (g.gameId)}<article class="v3-card"><strong>{g.title}</strong><span>{g.description}</span><small>{[g.publisherName, g.genre, g.categories.join(", "), g.availability, g.version ? `version ${g.version}` : ""].filter(Boolean).join(" · ")}</small></article>{/each}</div>
      {#if gubic.gamesNextCursor}<p class="hub-note">Showing the first {gubic.games.length} games.</p>{/if}
      <button class="text-link" onclick={() => (selected="all")}>← All districts</button></section>
    {:else if selected === "handles"}
      <section class="product-detail"><p class="eyebrow">Handles</p><h3>Check a handle</h3>
      <p>One exact handle at a time. This is a check and private watchlist — nothing here buys, sells or reserves a name.</p>
      <form class="v3-compose" onsubmit={checkHandle}><label>Handle<input bind:value={handle} maxlength="64" placeholder="@name" required /></label><button class="button primary" disabled={busy}>Check</button></form>
      {#if handleError}<p class="inline-error" role="alert">{handleError}</p>{/if}
      {#if handleResult}<article class="v3-row"><div><strong>@{handleResult.handle}</strong>
        <p>{handleResult.status}{handleResult.rarity ? ` · ${rarityLabel(handleResult.rarity)}` : ""}</p>
        {#if handleResult.rarity}<small>Rarity is length and pattern only, never worth: {handleResult.rarity.factors.map(f => `${f.code} ${f.points >= 0 ? "+" : ""}${f.points}`).join(", ")}</small>{/if}</div>
      <button class="button secondary small" disabled={busy} onclick={toggleWatch}>{handleResult.watching?"Unwatch":"Watch"}</button></article>{/if}
      <h4>Your watchlist</h4>{#if watchlist.length}{#each watchlist as w}<p>@{w.handle} <small>{w.status}{w.rarity ? ` · ${rarityLabel(w.rarity)}` : ""}</small></p>{/each}{:else}<p>Nothing watched yet.</p>{/if}
      <button class="text-link" onclick={() => (selected="all")}>← All districts</button></section>
    {:else}
    <div class="hub-layout">
      <nav class="district-rail" aria-label="Product Hub districts">
        <button type="button" class:on={selected === "all"} onclick={() => (selected = "all")}>
          <span>In the Hub</span><span class="district-count">{products.length}</span>
        </button>
        {#each districts.filter(d => d.kind !== "game") as district (district.kind)}
          <button
            type="button"
            class:on={selected === district.kind}
            onclick={() => (selected = district.kind)}
          >
            <span>{district.title}</span><span class="district-count">{district.items.length}</span>
          </button>
        {/each}
        {#if gubicDistrict && gubic}<button type="button" class:on={selected === "gubic"} onclick={() => (selected = "gubic")}><span>Gubic</span><span class="district-count">{gubic.games.length}</span></button>{/if}
        <button type="button" class:on={selected === "handles"} onclick={() => (selected = "handles")}><span>Handles</span><span class="district-count">{watchlist.length}</span></button>
        {#if installed.length}
          <button type="button" class:on={selected === "yours"} onclick={() => (selected = "yours")}>
            <span>Yours</span><span class="district-count">{installed.length}</span>
          </button>
        {/if}
      </nav>

      <div class="hub-content">
        {#if visible.length === 0}
          <SectionState
            kind="empty"
            title={query ? "Nothing matches that" : "Nothing here yet"}
            message={query
              ? "Try a different search — the Hub only shows what is really listed."
              : "This district has nothing listed today."}
          />
        {:else}
          <div class="product-grid">
            {#each visible as product (product.moduleId)}
              {@const mine = installedById.get(product.moduleId)}
              <article class="product-card">
                <span class="product-mark" class:gubic={product.productKind === "game"} aria-hidden="true">
                  <Icon name={product.productKind === "game" ? "spark" : "modules"} size={24} />
                </span>
                <h3>{product.name}</h3>
                {#if product.description}<p>{product.description}</p>{/if}
                <p class="product-meta">
                  {trustLabel(product.trustLevel)}
                  {#if product.publisherName} · {product.publisherName}{/if}
                </p>
                <div class="product-foot">
                  <span class="chip" class:quiet={!product.installable && !mine} class:yours={Boolean(mine)}>
                    {productStateLabel(product, mine)}
                  </span>
                  <button class="text-link" type="button" onclick={() => openDetail(product)}>Details</button>
                  {#if mine?.permissionReviewRequired}
                    <span class="chip warn">Permissions to review in the app</span>
                  {/if}
                </div>
              </article>
            {/each}
          </div>
        {/if}

        {#if catalogueTruncated}
          {#if moreError}<p class="inline-error" role="alert">{moreError}</p>{/if}
          <p class="load-more"><button class="button secondary" disabled={busy} onclick={moreProducts}>Load more of the catalogue</button></p>
        {/if}
        {#if selected === "yours" && installed.length > yours.length}
          <p class="hub-note">
            {installed.length - yours.length} of yours
            {installed.length - yours.length === 1 ? "is" : "are"}
            {catalogueTruncated
              ? "not in this first page of the catalogue, so they may still be listed further on"
              : "no longer listed in the public catalogue"}.
            They stay yours — modula never takes away what you already have.
          </p>
        {/if}
      </div>
    </div>
    {/if}
  {/if}
</div>