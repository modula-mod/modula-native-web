<script lang="ts">
  // The one Hub cell, native geometry: horizontal, 64 art, surface fill,
  // radius 21, hairline, no glass, no blur, no shadow, no hover lift.
  // State in words, whole cell tappable, and no install/open/run button —
  // no downloaded contribution runs on the web yet. The catalogue DTO
  // carries no artwork field, so art is native's neutral initial tile,
  // never invented product art.
  import Icon from "../../Icon.svelte";
  import { productStateLabel, trustLabel, type Installed, type Product } from "../../api";
  import { isBrowsable, isVerified, kindLabel, productInitial } from "./hub";

  let { product, mine, onOpen }: {
    product: Product; mine?: Installed; onOpen: (p: Product) => void;
  } = $props();
  const state = $derived(productStateLabel(product, mine));
  const shut = $derived(!isBrowsable(product, new Map(mine ? [[mine.moduleId, mine]] : [])));
</script>

<!-- No aria-label: it would replace the cell, hiding publisher, summary,
     seal and permissions from assistive tech. The words are the name. -->
<button type="button" class="cell" class:shut onclick={() => onOpen(product)}>
  <span class="art" aria-hidden="true">{productInitial(product.name)}</span>
  <span class="words">
    <strong dir="auto">{product.name}</strong>
    <small class="meta">
      {kindLabel(product.productKind)}{#if product.publisherName} · <span dir="auto">{product.publisherName}</span>{/if}
      {#if isVerified(product.trustLevel)}<span class="seal" title={trustLabel(product.trustLevel)}><Icon name="shield" size={13} /><span class="visually-hidden">{trustLabel(product.trustLevel)}</span></span>{/if}
    </small>
    {#if product.description}<span class="summary" dir="auto">{product.description}</span>{/if}
    <small class="state">{state}{#if mine?.permissionReviewRequired} · Permissions to review in the app{/if}</small>
  </span>
  <span class="chevron" aria-hidden="true">›</span>
</button>

<style>
  .cell {
    display: flex; gap: 14px; align-items: flex-start; width: 100%;
    min-height: var(--target); padding: 14px; text-align: start;
    border: 1px solid var(--separator); border-radius: 21px;
    background: var(--surface); color: var(--text-1); cursor: pointer;
    font: inherit;
  }
  .cell:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--separator)); }
  /* Dim the decorative art only, never the words: whole-cell opacity put
     secondary text at 3.63:1 in light (review 6362810245). */
  .cell.shut .art { opacity: 0.55; }
  .art {
    flex: none; display: grid; place-items: center; width: 64px; height: 64px;
    border-radius: 15px; border: 1px solid var(--separator);
    background: linear-gradient(160deg,
      color-mix(in srgb, var(--lavender-deep) 55%, var(--black)),
      color-mix(in srgb, var(--lavender-deep) 30%, var(--black)));
    color: var(--white); font-size: 1.65rem; font-weight: 700;
    font-family: ui-rounded, system-ui, sans-serif;
  }
  .words { flex: 1; min-width: 0; display: grid; gap: 3px; }
  .words strong { font-size: var(--type-headline); line-height: 1.25; overflow-wrap: anywhere; }
  .meta { display: flex; flex-wrap: wrap; gap: 4px; align-items: center;
    color: var(--text-2); font-size: var(--type-caption); font-weight: 560; }
  .seal { display: inline-flex; color: var(--accent-strong); }
  .summary {
    color: var(--text-2); font-size: 0.94rem; line-height: 1.4;
    display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2;
    -webkit-box-orient: vertical; overflow: hidden;
  }
  .state { color: var(--text-2); font-size: var(--type-caption); font-weight: 640; }
  .chevron { flex: none; align-self: center; color: var(--text-3); font-weight: 700; }
  @media (forced-colors: active) {
    .cell, .art { border: 1px solid GrayText; }
    .art { background: Canvas; color: CanvasText; }
  }
</style>
