<script lang="ts">
  // Product Hub, R3 native-similar: one continuous full-width place on the
  // canvas. Large title, quiet subheadline, ONE control (Discover / Yours /
  // Updates segmented + the kind rail), the Handles glass door near the top,
  // sections earned by count, horizontal cells, source notes where a source
  // failed, end doors. No Featured carousel, no Recommended, no paid shelf,
  // no ranking sort — removed in native on purpose. There are deliberately
  // no install, open, run or play buttons: Vault Notes is the only genuinely
  // downloadable product today and no downloaded React Native contribution
  // runs on the web yet, so the Hub browses and shows what is yours, honestly.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import SectionState from "./SectionState.svelte";
  import {
    appErrorMessage, productStateLabel, trustLabel,
    type AppApi, type Installed, type Product,
  } from "./api";
  import { createRequestSequencer, runLatest } from "./requests";
  import { rarityLabel, type Gubic, type HandleCheck, type ProductDetail, type V3Api } from "./v3";
  import { session } from "../session.svelte";
  import HubReviews from "./domains/library/HubReviews.svelte";
  import HubUpdates from "./domains/library/HubUpdates.svelte";
  import GubicPlace from "./domains/library/GubicPlace.svelte";
  import ProductCell from "./domains/library/ProductCell.svelte";
  import { createLibraryApi, HUB_KINDS } from "./domains/library/library";
  import {
    catalogueEmpty, createGubicApi, createHubDetailApi, discoverSections, gubicDoorNote, hubRail,
    HUB_SORTS, kindLabel, kindPlural,
    productInitial, sortProducts, type HubSort, type ProductRelationships,
    type RelatedProduct,
  } from "./domains/library/hub";
  const lib = createLibraryApi(session);
  const gubicApi = createGubicApi(session);
  const detailApi = createHubDetailApi(session);

  let { api, v3 }: { api: AppApi; v3: V3Api } = $props();

  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state("");
  let installedError = $state("");
  let products = $state<Product[]>([]);
  let catalogueTruncated = $state(false);
  const hubRequests = createRequestSequencer();
  let installed = $state<Installed[]>([]);
  let place = $state<"discover" | "yours" | "updates">("discover");
  let door = $state<"" | "gubic" | "handles">("");
  let kind = $state("all");
  let sort = $state<HubSort>("name");
  let searchOpen = $state(false);
  let query = $state("");
  let detail = $state<ProductDetail | null>(null);
  let detailError = $state("");
  let nextCursor = $state<string | null>(null);
  let gubic = $state<Gubic | null>(null);
  // Existing gate, kept: Gubic exists only while gubic_play is available.
  // An available Gubic with no games is a designed empty place, not hidden.
  const gubicPlace = $derived(!!gubic?.enabled);
  let handle = $state("");
  let handleResult = $state<HandleCheck | null>(null);
  let watchlist = $state<HandleCheck[]>([]);
  let handleError = $state("");
  let busy = $state(false);
  const detailRequests = createRequestSequencer();
  let detailBusy = $state(false);
  let moreError = $state("");
  let searchKind = $state("all");
  let searched = $state<{ q: string; kind: string } | null>(null);
  let searchItems = $state<Product[]>([]);
  let searchCursor = $state<string | null>(null);
  let searchState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let searchError = $state("");
  const searchRequests = createRequestSequencer();
  // Relationships keep their own state: a failed or gated-off read never
  // blanks a loaded detail, and an empty read omits the section entirely.
  let relationships = $state<{ forId: string; value: ProductRelationships } | null>(null);
  let relationshipsState = $state<"" | "loading" | "error">("");
  let relationshipsError = $state("");
  const relationshipRequests = createRequestSequencer();

  async function runSearch(event: SubmitEvent) {
    event.preventDefault();
    const q = query.trim();
    if (!q && searchKind === "all") { searched = null; searchState = "idle"; return; }
    const current = searchRequests.begin();
    searched = { q, kind: searchKind }; searchState = "loading"; searchError = ""; detail = null; door = "";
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
    relationships = null; relationshipsError = ""; relationshipsState = "loading";
    const current = relationshipRequests.begin();
    // The canonical moduleId the catalogue returned: this route does not
    // canonicalise. One read on open, never polled, no retry loop.
    void detailApi.relationships(product.moduleId).then((value) => {
      if (!current()) return;
      relationships = { forId: product.moduleId, value }; relationshipsState = "";
    }).catch((e) => {
      if (!current()) return;
      relationshipsError = appErrorMessage(e); relationshipsState = "error";
    });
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
    try { const p = await v3.productsPage(nextCursor); const seen = new Set(products.map((x) => x.moduleId)); products = [...products, ...p.items.filter((x) => !seen.has(x.moduleId))]; nextCursor = p.nextCursor; catalogueTruncated = p.nextCursor !== null; }
    catch (e) { moreError = appErrorMessage(e); } finally { busy = false; }
  }
  async function loadDoors() {
    gubic = await v3.gubic();
    try { watchlist = await v3.watchlist(); } catch (e) { handleError = appErrorMessage(e); }
  }
  async function checkHandle(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true; handleError = "";
    try { handleResult = await v3.checkHandle(handle); }
    catch (e) { handleError = appErrorMessage(e); }
    finally { busy = false; }
  }
  async function toggleWatch() {
    if (!handleResult || busy) return; busy = true; handleError = "";
    try {
      await v3.watchHandle(handleResult.handle, !handleResult.watching);
      handleResult = { ...handleResult, watching: !handleResult.watching };
      watchlist = await v3.watchlist();
    } catch (e) { handleError = appErrorMessage(e); } finally { busy = false; }
  }

  const installedById = $derived(new Map(installed.map((i) => [i.moduleId, i])));
  const rail = $derived(hubRail(products));
  const sections = $derived(discoverSections(products, installedById, sort, kind));
  const listed = $derived(products.filter((p) => p.productKind !== "game"));
  const yours = $derived(sortProducts(products.filter((p) => installedById.has(p.moduleId)), sort, installedById));
  const unlisted = $derived(installed.filter((i) => !products.some((p) => p.moduleId === i.moduleId)));
  const emptyKind = $derived(rail.find((k) => k.kind === kind));
  const fromPublisher = $derived(detail?.product.publisherName
    ? products.filter((p) => p.publisherName === detail!.product.publisherName
        && p.moduleId !== detail!.product.moduleId && p.productKind !== "game")
    : []);

  async function load() {
    const isCurrent = hubRequests.begin();
    loadState = "loading"; installedError = "";
    const [catalogue, mine] = await Promise.allSettled([api.products(), api.installed()]);
    if (!isCurrent()) return;
    if (mine.status === "fulfilled") installed = mine.value;
    else installedError = appErrorMessage(mine.reason);
    if (catalogue.status === "fulfilled") {
      products = catalogue.value.items;
      catalogueTruncated = catalogue.value.nextCursor !== null; nextCursor = catalogue.value.nextCursor;
      loadState = "ready";
    } else { error = appErrorMessage(catalogue.reason); loadState = "error"; }
  }
  onMount(() => { void load(); void loadDoors(); });
</script>

{#snippet cells(items: Product[])}
  <div class="cells">
    {#each items as product (product.moduleId)}
      <ProductCell {product} mine={installedById.get(product.moduleId)} onOpen={openDetail} />
    {/each}
  </div>
{/snippet}
{#snippet truncated()}
  {#if catalogueTruncated}
    {#if moreError}<p class="inline-error" role="alert">{moreError}</p>{/if}
    <p class="note">The catalogue has more pages than the ones loaded here; counts above cover what is loaded. Search covers the whole listed catalogue.</p>
    <p class="more"><button class="button secondary" disabled={busy} onclick={moreProducts}>Load more of the catalogue</button></p>
  {/if}
{/snippet}
{#snippet relatedRows(items: RelatedProduct[])}
  <ul class="plain">
    {#each items as x (x.productId)}
      <li><strong dir="auto">{x.name}</strong>
        {#if x.unlisted}<small> · No published release is listed for this now.</small>
        {:else}<small>{x.productKind ? ` · ${kindLabel(x.productKind)}` : ""}</small>{/if}
        {#if x.description}<br /><small dir="auto">{x.description}</small>{/if}
        {#each x.releases as r (r.version + " " + r.versionRange)}
          <br /><small>Version {r.version}{r.versionRange ? ` · declared range ${r.versionRange}` : ""}</small>
        {/each}
      </li>
    {/each}
  </ul>
{/snippet}
{#snippet back(label: string)}
  <p><button class="text-link" type="button" onclick={() => { detail = null; door = ""; }}>← {label}</button></p>
{/snippet}

<div class="hub">
  <header class="head">
    <div class="title-row">
      <h2>Product Hub</h2>
      <button type="button" class="round" aria-expanded={searchOpen}
        aria-label={searchOpen ? "Close Hub search" : "Search everything"}
        onclick={() => (searchOpen = !searchOpen)}><Icon name="search" size={20} /></button>
    </div>
    <p class="sub">Modules, games and everything else modula can gain — in one place.</p>
    <p class="sub quiet">Installing and running modules is not on the web yet.</p>
    {#if searchOpen}
      <form class="search-form" onsubmit={runSearch}>
        <div class="search-field">
          <Icon name="search" size={18} />
          <label class="visually-hidden" for="hub-query">Search everything</label>
          <!-- svelte-ignore a11y_autofocus -- opened by the person tapping the magnifier -->
          <input id="hub-query" type="search" placeholder="Search everything" bind:value={query} autofocus />
        </div>
        <label class="visually-hidden" for="hub-kind">Kind</label>
        <select id="hub-kind" bind:value={searchKind}>
          <option value="all">All kinds</option>
          {#each HUB_KINDS as k}<option value={k}>{kindPlural(k)}</option>{/each}
        </select>
        <button class="button secondary small">Search</button>
      </form>
    {/if}
  </header>

  {#if loadState === "loading"}
    <SectionState kind="loading" rows={4} loadingLabel="Loading the Product Hub" />
  {:else if loadState === "error"}
    <SectionState kind="error" title="This list couldn't be loaded" message={error} retry={load} />
  {:else}
    {#if installedError}
      <p class="inline-error" role="alert">What is yours could not be loaded ({installedError}) The catalogue below is still real.</p>
    {/if}
    {#if detailError}<p class="inline-error" role="alert">{detailError}</p>{/if}
    {#if gubic?.capabilitiesError}<p class="inline-error" role="alert">Gubic availability did not load: {appErrorMessage(gubic.capabilitiesError)}</p>{/if}
    {#if detailBusy && !detail}<SectionState kind="loading" rows={2} loadingLabel="Loading product" />{/if}

    {#if detail}
      <section class="detail" aria-label="{detail.product.name} details">
        {@render back("Product Hub")}
        <!-- No cover is sent to the web, so no cover is invented and no words
             sit on art: a quiet backdrop, then everything below on canvas. -->
        <div class="cover" aria-hidden="true"></div>
        <div class="detail-head">
          <span class="big-art" aria-hidden="true">{productInitial(detail.product.name)}</span>
          <div>
            <h3 dir="auto">{detail.product.name}</h3>
            <p class="meta">{kindLabel(detail.product.productKind)}{detail.product.publisherName ? ` · ${detail.product.publisherName}` : ""} · {trustLabel(detail.product.trustLevel)}</p>
            <p class="state">{productStateLabel(detail.product, installedById.get(detail.product.moduleId))}</p>
          </div>
        </div>
        {#if detail.product.description}<p dir="auto">{detail.product.description}</p>{/if}
        <p class="note">Vault Notes is the only genuinely downloadable product today, and no downloaded contribution runs on the web yet. There is no install or run button here until that is proven.</p>
        <p class="note">No screenshots have been published to the web.</p>
        {#if detail.installabilityReason}<p class="meta">Registry: {detail.installabilityReason} ({detail.installabilityStatus})</p>{/if}
        <div class="facts">
          <section>
            {#if detail.platforms.length}<h4>Platforms</h4><p>{detail.platforms.join(", ")}</p>{/if}
            <h4>Permissions asked for</h4>
            {#if detail.permissions.length}<ul>{#each detail.permissions as x}<li><strong>{x.permission}</strong>{x.risk ? ` · ${x.risk} risk` : ""}{x.reason ? ` — ${x.reason}` : ""}</li>{/each}</ul>
            {:else}<p class="note">No permissions were returned for this product.</p>{/if}
            <h4>Versions</h4>
            <p class="note">Your version stays yours. Update when you want, or stay.</p>
            {#if detail.versionsError}<p class="inline-error" role="alert">Versions did not load: {appErrorMessage(detail.versionsError)}</p>
            {:else if detail.versions.length}<ul class="plain">{#each detail.versions as v (v.releaseId || v.version)}<li><strong>Version {v.version}</strong> <small>{v.releaseChannel} · {v.releaseState}{v.publishedAt ? ` · ${new Date(v.publishedAt).toLocaleDateString("en-GB")}` : ""}</small></li>{/each}</ul>
            {:else}<p>No public versions were returned.</p>{/if}
          </section>
          <section>
            <h4>Publisher</h4>
            {#if detail.publisherError}<p class="inline-error" role="alert">Publisher record did not load: {appErrorMessage(detail.publisherError)}{detail.product.publisherName ? ` The detail names ${detail.product.publisherName}.` : ""}</p>
            {:else if detail.publisher}<p><strong dir="auto">{detail.publisher.displayName}</strong><br /><small>{trustLabel(detail.publisher.trustLevel)} · {detail.publisher.status}{detail.publisher.website ? ` · ${detail.publisher.website}` : ""}</small></p>
            {:else if detail.product.publisherName}<p><strong dir="auto">{detail.product.publisherName}</strong></p>
            {:else}<p>No publisher was returned.</p>{/if}
            {#if fromPublisher.length}
              <h4>Also from {detail.product.publisherName}</h4>
              <p class="note">From the catalogue loaded here{catalogueTruncated ? ", which has more pages" : ""}.</p>
              <div class="cells one">
                {#each fromPublisher as p (p.moduleId)}
                  <ProductCell product={p} mine={installedById.get(p.moduleId)} onOpen={openDetail} />
                {/each}
              </div>
            {/if}
          </section>
        </div>
        {#if relationshipsState === "loading"}
          <p class="note" role="status">Loading extensions…</p>
        {:else if relationshipsState === "error"}
          <p class="inline-error" role="alert">Extensions did not load: {relationshipsError} The product above is still real.</p>
        {:else if relationships?.forId === detail.product.moduleId
            && (relationships.value.targets.length || relationships.value.extensions.length)}
          <section aria-label="Extensions">
            {#if relationships.value.targets.length}
              <h4>What this extends</h4>
              {@render relatedRows(relationships.value.targets)}
            {/if}
            {#if relationships.value.extensions.length}
              <h4>Published extensions for this</h4>
              {@render relatedRows(relationships.value.extensions)}
            {/if}
            <p class="note">Declared relationships, in words only. A listed relationship or range is not a promise it will work on the web, and nothing installs or runs here.</p>
          </section>
        {/if}
        {#key detail.product.moduleId}
          <HubReviews {lib} {detail} mine={installedById.get(detail.product.moduleId)} />
        {/key}
      </section>

    {:else if searched}
      <section aria-label="Hub search results">
        <p><button class="text-link" type="button" onclick={clearSearch}>← Product Hub</button></p>
        <h3>Results</h3>
        <p class="note">{searched.q ? `“${searched.q}”` : "Filtered catalogue"}{searched.kind !== "all" ? ` · ${kindPlural(searched.kind)}` : ""} — searched by the server across the whole listed catalogue, not only the pages loaded here.</p>
        {#if searchState === "loading"}<SectionState kind="loading" rows={3} />
        {:else if searchState === "error"}<SectionState kind="error" title="Search did not load" message={searchError} />
        {:else if !searchItems.length}
          {#if searchCursor}
            <SectionState kind="empty" title="Nothing in this page of results"
              message="The server has more pages for this search, so a match may be further on." />
            <p class="more"><button class="button secondary" disabled={busy} onclick={moreSearch}>Load more results</button></p>
          {:else}
            <SectionState kind="empty" title="Nothing matches" message="The Hub only shows what is really listed. Try different words or all kinds." />
          {/if}
        {:else}
          {#if searchError}<p class="inline-error" role="alert">{searchError}</p>{/if}
          {@render cells(searchItems)}
          {#if searchCursor}<p class="more"><button class="button secondary" disabled={busy} onclick={moreSearch}>Load more results</button></p>{/if}
        {/if}
      </section>

    {:else if door === "gubic" && gubicPlace && gubic}
      {@render back("Product Hub")}
      <GubicPlace {gubic} api={gubicApi} />

    {:else if door === "handles"}
      <section class="detail" aria-label="Handles">
        {@render back("Product Hub")}
        <h3>Handles</h3>
        <p class="note">Find a handle and see how rare its shape is. Handles can't be bought or sold — one exact handle at a time, and nothing here reserves a name.</p>
        <form class="handle-form" onsubmit={checkHandle}>
          <label>Handle<input bind:value={handle} maxlength="64" placeholder="@name" required autocomplete="off" /></label>
          <button class="button primary" disabled={busy}>Check</button>
        </form>
        {#if handleError}<p class="inline-error" role="alert">{handleError}</p>{/if}
        {#if handleResult}
          <article class="handle-row">
            <div><strong>@{handleResult.handle}</strong>
              <p>{handleResult.status}{handleResult.rarity ? ` · ${rarityLabel(handleResult.rarity)}` : ""}</p>
              {#if handleResult.rarity}<small>Rarity is length and pattern only, never worth: {handleResult.rarity.factors.map((f) => `${f.code} ${f.points >= 0 ? "+" : ""}${f.points}`).join(", ")}</small>{/if}
            </div>
            <button class="button secondary small" disabled={busy} onclick={toggleWatch}>{handleResult.watching ? "Unwatch" : "Watch"}</button>
          </article>
        {/if}
        <h4>Your watchlist</h4>
        {#if watchlist.length}<ul class="plain">{#each watchlist as w (w.handle)}<li><strong>@{w.handle}</strong> <small>{w.status}{w.rarity ? ` · ${rarityLabel(w.rarity)}` : ""}</small></li>{/each}</ul>
        {:else}<p class="note">Nothing watched yet. Your watchlist is private.</p>{/if}
      </section>

    {:else}
      <div class="places" role="group" aria-label="Product Hub places">
        <button type="button" aria-pressed={place === "discover"} class:on={place === "discover"} onclick={() => (place = "discover")}>Discover</button>
        <button type="button" aria-pressed={place === "yours"} class:on={place === "yours"} onclick={() => (place = "yours")}>{"Yours" + (installed.length ? " " + installed.length : "")}</button>
        <button type="button" aria-pressed={place === "updates"} class:on={place === "updates"} onclick={() => (place = "updates")}>Updates</button>
      </div>

      {#if place === "updates"}
        <section aria-label="Updates offered">
          <h3>Updates offered</h3>
          <p class="note">Your version stays yours. Update when you want, or stay. Updating happens in the app — nothing installs or runs in this browser yet.</p>
          <HubUpdates {lib} installedCount={installed.length} />
        </section>
      {:else if place === "yours"}
        {#if !installed.length}
          <SectionState kind="empty" title="Nothing of yours yet"
            message="What you install will live here, on your version, under your control." />
        {:else}
          <section aria-label="Yours">
            <h3>Yours</h3>
            {#if yours.length}{@render cells(yours)}{/if}
            {#if unlisted.length}
              <p class="note">{unlisted.length} of yours {unlisted.length === 1 ? "is" : "are"}
                {catalogueTruncated ? "not in the catalogue pages loaded here, so they may still be listed further on" : "no longer listed in the public catalogue"}.
                They stay yours — modula never takes away what you already have.</p>
              <ul class="plain">{#each unlisted as i (i.moduleId)}<li><strong>{i.moduleId}</strong> <small>{kindLabel(i.productKind)} · version {i.version}{i.permissionReviewRequired ? " · Permissions to review in the app" : ""}</small></li>{/each}</ul>
            {/if}
            {@render truncated()}
          </section>
        {/if}
      {:else}
        <nav class="kind-rail" aria-label="Kinds">
          <button type="button" class:on={kind === "all"} aria-pressed={kind === "all"} onclick={() => (kind = "all")}>
            All{#if listed.length}<span class="count">{listed.length}</span>{/if}
          </button>
          {#each rail as k (k.kind)}
            <button type="button" class:on={kind === k.kind} aria-pressed={kind === k.kind} onclick={() => (kind = k.kind)}>
              {k.title}{#if k.count}<span class="count">{k.count}</span>{/if}
            </button>
          {/each}
        </nav>

        {#if kind === "all"}
          <button type="button" class="handles-door" onclick={() => (door = "handles")}>
            <span class="at" aria-hidden="true">@</span>
            <span class="door-words"><strong>Handles</strong>
              <small>Find a handle and see how rare its shape is. Handles can't be bought or sold.</small></span>
            <span aria-hidden="true">›</span>
          </button>
        {/if}

        {#if listed.length > 1}
          <div class="sort-row">
            <label>Sort
              <select bind:value={sort}>
                {#each HUB_SORTS as s}<option value={s.id}>{s.title}</option>{/each}
              </select>
            </label>
            {#if kind !== "all"}<button class="text-link" type="button" onclick={() => (kind = "all")}>Clear</button>{/if}
          </div>
        {/if}

        {#if !sections.length}
          {@const empty = catalogueEmpty(
            kind === "all" ? null : emptyKind?.title ?? kindPlural(kind),
            kind === "all"
              ? "Nothing is listed today. When real products are published, they will live here — no ghost shelves in the meantime."
              : emptyKind?.empty ?? "Nothing of this kind is published yet.",
            catalogueTruncated)}
          <SectionState kind="empty" title={empty.title} message={empty.message} />
        {:else}
          {#each sections as s (s.id)}
            <section class="hub-section" aria-label={s.title}>
              <h3>{s.title}</h3>
              {#if s.note}<p class="note">{s.note}</p>{/if}
              {@render cells(s.items)}
            </section>
          {/each}
        {/if}

        {@render truncated()}

        <div class="doors">
          {#if gubicPlace && gubic}
            <button type="button" class="door" onclick={() => (door = "gubic")}>
              <span class="door-icon" aria-hidden="true"><Icon name="spark" size={24} /></span>
              <span class="door-words"><strong>Open Gubic</strong>
                <small>{gubicDoorNote(gubic.games.length, gubic.gamesNextCursor,
                  gubic.gamesError ? appErrorMessage(gubic.gamesError) : "")} Your games and achievements, in the app.</small></span>
              <span aria-hidden="true">›</span>
            </button>
          {/if}
          <div class="door still">
            <span class="door-icon" aria-hidden="true"><Icon name="modules" size={24} /></span>
            <span class="door-words"><strong>Make something for modula</strong>
              <small>Forge and the Builder are not on the web yet. Contributions are React Native, one codebase for web, Android and iOS — there is no half-builder here and no link pretending otherwise.</small></span>
          </div>
        </div>
      {/if}
    {/if}
  {/if}
</div>

<style>
  /* Full width of the panel canvas, native inset rhythm. Chrome owns the
     shell and shell.css; everything R3 is scoped here with new names. */
  .hub { display: grid; gap: 20px; width: 100%; min-width: 0; }
  .head { display: grid; gap: 6px; }
  .title-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .title-row h2 { font-size: 2.1rem; letter-spacing: -0.02em; }
  .sub { color: var(--text-2); }
  .sub.quiet { font-size: 0.94rem; }
  .round {
    flex: none; display: grid; place-items: center; width: var(--target); height: var(--target);
    border: 1px solid var(--separator); border-radius: 50%;
    background: var(--chrome); color: var(--text-1); cursor: pointer;
  }
  .search-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px; }
  .search-form .search-field { flex: 1 1 220px; }
  select {
    min-height: var(--target); border: 1px solid var(--separator); border-radius: var(--radius-control);
    background: var(--surface); color: var(--text-1); padding: 8px 12px; font: inherit;
  }
  .places {
    display: flex; gap: 4px; padding: 4px; width: fit-content; max-width: 100%;
    border: 1px solid var(--separator); border-radius: var(--radius-pill); background: var(--chrome);
    -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
  }
  .places button {
    min-height: var(--target); padding: 8px 18px; border: 0; cursor: pointer;
    border-radius: var(--radius-pill); background: none; color: var(--text-2);
    font: inherit; font-weight: 640; white-space: nowrap;
  }
  .places button.on { background: var(--surface); color: var(--text-1); box-shadow: var(--shadow-low); }
  /* 320px measured (review 6362810245): fit-content nowrap places were
     306px scroll in a 282px capsule, 329px with a two-digit Yours count.
     Under 480 the capsule takes the panel width and the three places
     share it, so Updates can never be pushed out. */
  @media (max-width: 480px) {
    .places { width: 100%; }
    .places button { flex: 1 1 0; min-width: 0; padding: 8px 6px; font-size: 0.94rem; }
  }
  .kind-rail {
    display: flex; gap: 8px; overflow-x: auto; padding-bottom: 6px;
    scrollbar-width: none; scroll-padding-inline: var(--inset);
  }
  .kind-rail::-webkit-scrollbar { display: none; }
  .kind-rail button {
    flex: none; display: inline-flex; gap: 6px; align-items: center;
    min-height: var(--target); padding: 8px 14px; cursor: pointer;
    border: 1px solid transparent; border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--text-1) 6%, transparent);
    color: var(--text-1); font: inherit; font-size: 0.94rem; font-weight: 640;
  }
  /* Selected is the tint with a real border, not white on accent (3.23:1 —
     the accessible filled shade is Andrei's open decision). */
  .kind-rail button.on { background: var(--tint); border-color: var(--accent); }
  .count { font-size: var(--type-caption); font-weight: 700; opacity: 0.7; font-variant-numeric: tabular-nums; }
  .handles-door {
    display: flex; gap: 14px; align-items: center; width: 100%; padding: 16px;
    border: 1px solid var(--separator); border-radius: var(--radius-l);
    background: var(--chrome); color: var(--text-1); cursor: pointer; font: inherit; text-align: start;
    -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
  }
  .at {
    flex: none; display: grid; place-items: center; width: 60px; height: 60px; border-radius: 50%;
    background: linear-gradient(150deg, var(--lavender-stage), var(--tint));
    color: var(--lavender-deep); font-size: 1.6rem; font-weight: 700;
  }
  .door-words { flex: 1; min-width: 0; display: grid; gap: 3px; }
  .door-words small { color: var(--text-2); font-size: 0.94rem; line-height: 1.4; }
  .sort-row { display: flex; gap: 14px; align-items: center; color: var(--text-2); font-weight: 600; }
  .sort-row label { display: inline-flex; gap: 8px; align-items: center; }
  .hub-section { display: grid; gap: 10px; }
  .hub-section h3, section > h3 { font-size: 1.25rem; }
  .cells { display: grid; gap: 10px; }
  @media (min-width: 900px) { .cells:not(.one) { grid-template-columns: 1fr 1fr; } }
  .note { color: var(--text-2); }
  .more { margin-top: 6px; }
  .doors { display: grid; gap: 10px; }
  @media (min-width: 900px) { .doors { grid-template-columns: 1fr 1fr; } }
  .door {
    display: flex; gap: 14px; align-items: center; width: 100%; padding: 14px;
    border: 1px solid var(--separator); border-radius: 21px;
    background: color-mix(in srgb, var(--text-1) 4%, transparent);
    color: var(--text-1); font: inherit; text-align: start;
  }
  button.door { cursor: pointer; }
  .door-icon {
    flex: none; display: grid; place-items: center; width: 52px; height: 52px;
    border-radius: var(--radius-tile);
    background: color-mix(in srgb, var(--text-1) 6%, transparent); color: var(--accent-strong);
  }
  .detail { display: grid; gap: 16px; min-width: 0; }
  .detail h3 { font-size: 1.7rem; overflow-wrap: anywhere; }
  .cover {
    height: 200px; border-radius: var(--radius-l); border: 1px solid var(--separator);
    background:
      radial-gradient(circle at 82% 18%, color-mix(in srgb, var(--accent) 28%, transparent), transparent 46%),
      linear-gradient(135deg, color-mix(in srgb, var(--lavender-deep) 38%, var(--black)),
        color-mix(in srgb, var(--accent) 30%, var(--black)) 70%);
  }
  @media (max-width: 520px) { .cover { height: 132px; } .title-row h2 { font-size: 1.85rem; } }
  .detail-head { display: flex; gap: 16px; align-items: flex-start; }
  .big-art {
    flex: none; display: grid; place-items: center; width: 88px; height: 88px;
    border-radius: 21px; border: 1px solid var(--separator);
    background: linear-gradient(160deg,
      color-mix(in srgb, var(--lavender-deep) 55%, var(--black)),
      color-mix(in srgb, var(--lavender-deep) 30%, var(--black)));
    color: var(--white); font-size: 2.3rem; font-weight: 700;
    font-family: ui-rounded, system-ui, sans-serif;
  }
  .meta { color: var(--text-2); font-size: 0.94rem; }
  .state { font-weight: 640; margin-top: 4px; }
  .facts { display: grid; gap: 24px; }
  @media (min-width: 900px) { .facts { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); } }
  .facts section { display: grid; gap: 10px; align-content: start; min-width: 0; }
  .plain { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
  .plain small { color: var(--text-2); }
  .handle-form { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; }
  .handle-form label { display: grid; gap: 6px; font-weight: 600; flex: 1 1 220px; }
  .handle-form input {
    min-height: var(--target); padding: 10px 14px; font: inherit;
    border: 1px solid var(--separator); border-radius: var(--radius-control);
    background: var(--surface); color: var(--text-1);
  }
  .handle-row {
    display: flex; flex-wrap: wrap; gap: 14px; align-items: center; justify-content: space-between;
    padding: 16px; border: 1px solid var(--separator); border-radius: 21px; background: var(--surface);
  }
  .handle-row small { color: var(--text-2); }
  :global(:root[data-reduce-transparency]) .places,
  :global(:root[data-reduce-transparency]) .handles-door {
    background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none;
  }
  @media (prefers-reduced-transparency: reduce) {
    .places, .handles-door { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
  }
  @media (forced-colors: active) {
    .handles-door, .door, .cover, .big-art, .kind-rail button { border: 1px solid GrayText; }
    .cover, .big-art, .at { background: Canvas; color: CanvasText; }
  }
</style>
