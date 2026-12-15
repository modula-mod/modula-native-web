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

  let { api }: { api: AppApi } = $props();

  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state("");
  let installedError = $state("");
  let products = $state<Product[]>([]);
  let catalogueTruncated = $state(false);
  const hubRequests = createRequestSequencer();
  let installed = $state<Installed[]>([]);
  let selected = $state("all");
  let query = $state("");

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
      catalogueTruncated = catalogue.value.nextCursor !== null;
      loadState = "ready";
    } else {
      error = appErrorMessage(catalogue.reason);
      loadState = "error";
    }
  }

  onMount(() => {
    void load();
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
  {:else if products.length === 0}
    <SectionState
      kind="empty"
      title="Nothing is listed yet"
      message="When modules, games and panels are published, they will live here."
    />
  {:else}
    {#if installedError}
      <p class="inline-error" role="alert">
        What is yours could not be loaded ({installedError}) The catalogue below is still real.
      </p>
    {/if}

    <div class="hub-layout">
      <nav class="district-rail" aria-label="Product Hub districts">
        <button type="button" class:on={selected === "all"} onclick={() => (selected = "all")}>
          <span>In the Hub</span><span class="district-count">{products.length}</span>
        </button>
        {#each districts as district (district.kind)}
          <button
            type="button"
            class:on={selected === district.kind}
            onclick={() => (selected = district.kind)}
          >
            <span>{district.title}</span><span class="district-count">{district.items.length}</span>
          </button>
        {/each}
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
                  {#if mine?.permissionReviewRequired}
                    <span class="chip warn">Permissions to review in the app</span>
                  {/if}
                </div>
              </article>
            {/each}
          </div>
        {/if}

        {#if catalogueTruncated}
          <p class="hub-note">
            This is the first {products.length} in the catalogue, not all of it — the web does
            not page through the rest yet.
          </p>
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
</div>
