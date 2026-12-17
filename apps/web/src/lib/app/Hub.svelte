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
  import { session } from "../session.svelte";
  import HubReviews from "./domains/library/HubReviews.svelte";
  import HubUpdates from "./domains/library/HubUpdates.svelte";
  import { createLibraryApi, HUB_KINDS } from "./domains/library/library";
  // Same session singleton PostRow already uses; Shell passes api+v3 only,
  // so B14 needs no Shell wiring hunk.
  const lib = createLibraryApi(session);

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
  // Whole-catalogue server search (q + productKind). The old filter only
  // searched loaded pages and silently missed the rest of the catalogue.
  let searchKind = $state("all");
  let searched = $state<{ q: string; kind: string } | null>(null);
  let searchItems = $state<Product[]>([]);
  let searchCursor = $state<string | null>(null);
  let searchState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let searchError = $state("");
  const searchRequests = createRequestSequencer();
  async function runSearch(event: SubmitEvent) {
    event.preventDefault();
    const q = query.trim();
    if (!q && searchKind === "all") { searched = null; searchState = "idle"; return; }
    const current = searchRequests.begin();
    searched = { q, kind: searchKind }; searchState = "loading"; searchError = ""; detail = null;
    try {
      const p = await lib.hubSearch(q, searchKind);
      if (!current()) return;
      searchItems = p.items; searchCursor = p.nextCursor; searchState = "ready";
    } catch (e) { if (current()) { searchError = appErrorMessage(e); searchState = "error"; } }
  }
  async function moreSearch() {
    if (!searched || !searchCursor || busy) return;
    const current = searchRequests.capture(); busy = true; searchError = "";
    try {
      const p = await lib.hubSearch(searched.q, searched.kind, searchCursor);
      if (!current()) return;
      const seen = new Set(searchItems.map((x) => x.moduleId));
      searchItems = [...searchItems, ...p.items.filter((x) => !seen.has(x.moduleId))];
      searchCursor = p.nextCursor;
    } catch (e) { if (current()) searchError = appErrorMessage(e); }
    finally { busy = false; }
  }
  function clearSearch() {
    searchRequests.begin(); searched = null; searchState = "idle";
    query = ""; searchKind = "all"; searchItems = []; searchCursor = null;
  }
  async function openDetail(product: Product) {
    detail = null; detailError = ""; detailBusy = true;
    let stale = false;
    try {
      const result = await runLatest(detailRequests, () => v3.productDetail(product));
      stale = result.stale;
      if (!result.stale) detail = result.value;
    } catch (e) { detailError = appErrorMessage(e); }
    finally { if (!stale) detailBusy = false; }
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
    return base;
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
    <form class="hub-search-form" onsubmit={runSearch}>
      <div class="search-field hub-search">
        <Icon name="search" size={18} />
        <label class="visually-hidden" for="hub-query">Search the whole Product Hub</label>
        <input id="hub-query" type="search" placeholder="Search the whole Hub" bind:value={query} />
      </div>
      <label class="visually-hidden" for="hub-kind">Kind</label>
      <select id="hub-kind" bind:value={searchKind}>
        <option value="all">All kinds</option>
        {#each HUB_KINDS as kind}<option value={kind}>{kind}</option>{/each}
      </select>
      <button class="button secondary small">Search</button>
    </form>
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
        {:else if detail.publisher}<p><strong>{detail.publisher.displayName}</strong> · {trustLabel(detail.publisher.trustLevel)} · {detail.publisher.status}{detail.publisher.website ? ` · ${detail.publisher.website}` : ""}</p>
        {:else if detail.product.publisherName}<p><strong>{detail.product.publisherName}</strong></p>
        {:else}<p>No publisher was returned.</p>{/if}
        <h4>Versions</h4>
        {#if detail.versionsError}<p class="inline-error" role="alert">Versions did not load: {appErrorMessage(detail.versionsError)}</p>
        {:else if detail.versions.length}{#each detail.versions as v (v.releaseId || v.version)}<article class="v3-row"><div><strong>Version {v.version}</strong><small>{v.releaseChannel} · {v.releaseState}{v.publishedAt ? ` · ${new Date(v.publishedAt).toLocaleDateString("en-GB")}` : ""}</small></div></article>{/each}
        {:else}<p>No public versions were returned.</p>{/if}
        {#key detail.product.moduleId}
          <HubReviews {lib} {detail} mine={installedById.get(detail.product.moduleId)} />
        {/key}
      </section>
    {:else if searched}
      <section aria-label="Hub search results">
        <button class="text-link" type="button" onclick={clearSearch}>← Product Hub</button>
        <h3>{searched.q ? `Results for “${searched.q}”` : "Filtered catalogue"}{searched.kind !== "all" ? ` · ${searched.kind}` : ""}</h3>
        <p class="hub-note">Searched by the server across the whole listed catalogue, not only the pages loaded here.</p>
        {#if searchState === "loading"}<SectionState kind="loading" rows={3} />
        {:else if searchState === "error"}<SectionState kind="error" title="Search did not load" message={searchError} />
        {:else if !searchItems.length}
          <SectionState kind="empty" title="Nothing matches that" message="The Hub only shows what is really listed. Try different words or all kinds." />
        {:else}
          {#if searchError}<p class="inline-error" role="alert">{searchError}</p>{/if}
          <div class="product-grid">
            {#each searchItems as product (product.moduleId)}
              {@const mine = installedById.get(product.moduleId)}
              <article class="product-card">
                <span class="product-mark" class:gubic={product.productKind === "game"} aria-hidden="true"><Icon name={product.productKind === "game" ? "spark" : "modules"} size={24} /></span>
                <h3>{product.name}</h3>
                {#if product.description}<p>{product.description}</p>{/if}
                <p class="product-meta">{trustLabel(product.trustLevel)}{#if product.publisherName} · {product.publisherName}{/if} · {product.productKind}</p>
                <div class="product-foot">
                  <span class="chip" class:quiet={!product.installable && !mine} class:yours={Boolean(mine)}>{productStateLabel(product, mine)}</span>
                  <button class="text-link" type="button" onclick={() => openDetail(product)}>Details</button>
                </div>
              </article>
            {/each}
          </div>
          {#if searchCursor}<p class="load-more"><button class="button secondary" disabled={busy} onclick={moreSearch}>Load more results</button></p>{/if}
        {/if}
      </section>
    {:else if selected === "updates"}
      <section><p class="eyebrow">Product Hub</p><h3>What changed</h3>
      <p>Newer versions of modules already yours. Updating happens in the app — nothing installs or runs in this browser yet.</p>
      <HubUpdates {lib} installedCount={installed.length} />
      <button class="text-link" onclick={() => (selected = "all")}>← All districts</button></section>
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
        <button type="button" class:on={selected === "updates"} onclick={() => (selected = "updates")}><span>What changed</span></button>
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
            title="Nothing here yet"
            message="This district has nothing listed today."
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
    <section class="forge-door" aria-label="Make something for modula">
      <h3>Make something for modula</h3>
      <p>Forge and the Builder are not on the web yet. There is no half-builder here and no link pretending otherwise.</p>
    </section>
    {/if}
  {/if}
</div>

<style>
  .hub-search-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .hub-search-form select { min-height: 44px; border: 1px solid var(--separator);
    border-radius: 12px; background: var(--surface); color: var(--text-1); padding: 8px 12px; }
  .forge-door { margin: 18px; padding: 18px; border: 1px solid var(--separator);
    border-radius: var(--radius-l); background: var(--surface); }
  .forge-door p { color: var(--text-2); }
</style>
