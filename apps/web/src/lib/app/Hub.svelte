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
  import { createRequestSequencer } from "./requests";
  import type { HandleCheck, ProductDetail, Simple, V3Api } from "./v3";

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
  let games = $state<Simple[]>([]);
  let categories = $state<Simple[]>([]);
  let gubicError = $state("");
  let handle = $state("");
  let handleResult = $state<HandleCheck | null>(null);
  let watchlist = $state<HandleCheck[]>([]);
  let handleError = $state("");
  let busy = $state(false);
  async function openDetail(product: Product) {
    detail = null; detailError = ""; busy = true;
    try { detail = await v3.productDetail(product.moduleId); }
    catch (e) { detailError = appErrorMessage(e); }
    finally { busy = false; }
  }
  async function moreProducts() {
    if (!nextCursor || busy) return; busy = true;
    try { const p = await v3.productsPage(nextCursor); const seen=new Set(products.map(x=>x.moduleId)); products=[...products,...p.items.filter(x=>!seen.has(x.moduleId))]; nextCursor=p.nextCursor; catalogueTruncated=p.nextCursor!==null; }
    catch(e){detailError=appErrorMessage(e)} finally{busy=false}
  }
  async function loadDoors() {
    const g=await v3.gubic(); games=g.games; categories=g.categories; if(g.error) gubicError=appErrorMessage(g.error);
    try{watchlist=await v3.watchlist()}catch(e){handleError=appErrorMessage(e)}
  }
  async function checkHandle(event: SubmitEvent){event.preventDefault();busy=true;handleError="";try{handleResult=await v3.checkHandle(handle)}catch(e){handleError=appErrorMessage(e)}finally{busy=false}}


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
    {#if busy && !detail}<SectionState kind="loading" rows={2} />{/if}
    {#if detail}
      <section class="product-detail" aria-label="{detail.product.name} details">
        <button class="text-link" type="button" onclick={() => (detail = null)}>← Product Hub</button>
        <span class="product-mark" class:gubic={detail.product.productKind === "game"}><Icon name={detail.product.productKind === "game" ? "spark" : "modules"} size={30} /></span>
        <h3>{detail.product.name}</h3><p>{detail.product.description}</p>
        <p class="product-meta">{trustLabel(detail.product.trustLevel)}{detail.product.publisherName ? ` · ${detail.product.publisherName}` : ""} · {detail.product.productKind}</p>
        <p><span class="chip quiet">{productStateLabel(detail.product, installedById.get(detail.product.moduleId))}</span></p>
        <p class="hub-note">Vault Notes is the only genuinely downloadable product today, and no downloaded contribution runs on the web yet. There is no install or run button here until that is proven.</p>
        {#if detail.platforms.length}<h4>Platforms</h4><p>{detail.platforms.join(", ")}</p>{/if}
        {#if detail.permissions.length}<h4>Permissions asked for</h4><ul>{#each detail.permissions as x}<li>{x}</li>{/each}</ul>{/if}
        {#if detail.publisher}<h4>Publisher</h4><p><strong>{detail.publisher.title}</strong>{detail.publisher.description ? ` — ${detail.publisher.description}` : ""}</p>{/if}
        <h4>Versions</h4>
        {#if detail.versions.length}{#each detail.versions as v}<article class="v3-row"><div><strong>{v.title}</strong><p>{v.description}</p><small>{v.meta}</small></div></article>{/each}
        {:else}<p>No public versions were returned.</p>{/if}
        <h4>Reviews</h4>
        {#if detail.reviews.length}{#each detail.reviews as r}<article class="v3-row"><div><strong>{r.title}</strong> <small>{r.meta}</small><p>{r.description}</p></div></article>{/each}
        {:else}<p>No reviews yet — no invented ratings.</p>{/if}
      </section>
    {:else if selected === "gubic"}
      <section class="product-detail"><p class="eyebrow">Gubic</p><h3>Games inside modula</h3>
      <p>Real Gubic catalogue results only. Games do not install or run in this browser yet.</p>
      {#if gubicError}<p class="inline-error" role="alert">{gubicError}</p>{/if}
      {#if categories.length}<div class="chip-row">{#each categories as c}<span class="chip quiet">{c.title}</span>{/each}</div>{/if}
      {#if games.length}<div class="v3-grid">{#each games as g}<article class="v3-card"><strong>{g.title}</strong><span>{g.description}</span><small>{g.meta}</small></article>{/each}</div>
      {:else}<SectionState kind="empty" title="No games listed yet" message="Gubic is here, but the live catalogue returned no games." />{/if}
      <button class="text-link" onclick={() => (selected="all")}>← All districts</button></section>
    {:else if selected === "handles"}
      <section class="product-detail"><p class="eyebrow">Handles</p><h3>Check a handle</h3>
      <p>One exact handle at a time. This is a check and private watchlist — nothing here buys, sells or reserves a name.</p>
      <form class="v3-compose" onsubmit={checkHandle}><label>Handle<input bind:value={handle} maxlength="64" placeholder="@name" required /></label><button class="button primary" disabled={busy}>Check</button></form>
      {#if handleError}<p class="inline-error" role="alert">{handleError}</p>{/if}
      {#if handleResult}<article class="v3-row"><div><strong>@{handleResult.handle}</strong><p>{handleResult.status}{handleResult.rarity ? ` · ${handleResult.rarity}` : ""}</p></div>
      <button class="button secondary small" onclick={async()=>{await v3.watchHandle(handleResult!.handle,!handleResult!.watching);watchlist=await v3.watchlist();handleResult={...handleResult!,watching:!handleResult!.watching}}}>{handleResult.watching?"Unwatch":"Watch"}</button></article>{/if}
      <h4>Your watchlist</h4>{#if watchlist.length}{#each watchlist as w}<p>@{w.handle} <small>{w.status}{w.rarity?` · ${w.rarity}`:""}</small></p>{/each}{:else}<p>Nothing watched yet.</p>{/if}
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
        <button type="button" class:on={selected === "gubic"} onclick={() => (selected = "gubic")}><span>Gubic</span><span class="district-count">{games.length || districts.find(d=>d.kind==="game")?.items.length || 0}</span></button>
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