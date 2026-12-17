<script lang="ts">
  // The signed-out door. No internal architecture copy, no invented imagery,
  // no statistics: the promise in plain words, sign-in, an honest line about
  // account creation, and a real glimpse of the public catalogue exactly as
  // the registry lists it — planned and unavailable items labelled as such.
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import { session } from "../session.svelte";
  import Brand from "./Brand.svelte";
  import Icon from "./Icon.svelte";
  import SectionState from "./SectionState.svelte";
  import SignIn from "./SignIn.svelte";
  import {
    appErrorMessage,
    createAppApi,
    productStateLabel,
    trustLabel,
    type Product,
  } from "./api";

  const api = createAppApi(session);

  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state("");
  let products = $state<Product[]>([]);

  async function load() {
    loadState = "loading";
    try {
      products = (await api.publicProducts()).items;
      loadState = "ready";
    } catch (e) {
      error = appErrorMessage(e);
      loadState = "error";
    }
  }

  onMount(() => {
    void load();
  });
</script>

<div class="entry">
  <div class="entry-aurora" aria-hidden="true">
    <span class="orb orb-teal"></span>
    <span class="orb orb-lavender"></span>
    <span class="orb orb-small"></span>
    <span class="entry-ring"></span>
  </div>

  <header class="entry-top">
    <span class="wordmark">
      <Brand flower={40} label="modula" />
    </span>
    <button class="button secondary" type="button" onclick={() => goto("/sign-in")}>Sign in</button>
  </header>

  <main class="entry-main">
    <section class="entry-copy">
      <p class="eyebrow">Simplifying digital</p>
      <h1>Your digital world,<br /><em>your way.</em></h1>
      <p class="entry-lede">
        One identity that is yours. The people you follow, the modules you choose, and a
        Moliboo who knows you — assembled around you, instead of the other way round.
      </p>
      <ul class="entry-points">
        <li>
          <span class="entry-point-icon"><Icon name="identity" size={20} /></span>
          <span><strong>Your identity, first.</strong> You decide how you appear and who can reach you.</span>
        </li>
        <li>
          <span class="entry-point-icon"><Icon name="modules" size={20} /></span>
          <span><strong>Built from modules.</strong> Add what you love, leave what you don't. Nothing is forced on you.</span>
        </li>
        <li>
          <span class="entry-point-icon lavender"><Icon name="moliboo" size={20} /></span>
          <span><strong>A Moliboo of your own.</strong> A personal companion, born with your account and nobody else's.</span>
        </li>
      </ul>
      <p class="entry-trust">We own the infrastructure. You own the data.</p>
    </section>

    <section class="entry-card" aria-label="Sign in to modula">
      <h2>Welcome back</h2>
      <p class="entry-card-lede">Sign in with the account you already have.</p>
      <SignIn />
      <div class="entry-new">
        <strong>New to modula?</strong>
        <p>Create your account here — registration opens only when modula says it is open, and your email is verified with a six-digit code.</p>
        <button class="button secondary" type="button" onclick={() => goto("/register")}>Create account</button>
      </div>
    </section>
  </main>

  <section class="entry-catalogue" aria-label="In the Product Hub">
    <header>
      <p class="eyebrow">Product Hub</p>
      <h2>What modula can gain</h2>
      <p>
        The public catalogue, as it stands today. Installing and running modules is not on
        the web yet — this is a window, not a shop counter.
      </p>
    </header>
    {#if loadState === "loading"}
      <SectionState kind="loading" rows={2} />
    {:else if loadState === "error"}
      <SectionState kind="error" title="The catalogue did not load" message={error} retry={load} />
    {:else if products.length === 0}
      <SectionState
        kind="empty"
        title="Nothing is listed yet"
        message="When modules and games are published, they will appear here."
      />
    {:else}
      <div class="product-grid">
        {#each products.slice(0, 6) as product (product.moduleId)}
          <article class="product-card">
            <span class="product-mark" aria-hidden="true">
              <Icon name={product.productKind === "game" ? "spark" : "modules"} size={24} />
            </span>
            <h3>{product.name}</h3>
            {#if product.description}<p>{product.description}</p>{/if}
            <p class="product-meta">
              {trustLabel(product.trustLevel)}
              {#if product.publisherName} · {product.publisherName}{/if}
            </p>
            <span class="chip" class:quiet={!product.installable}>{productStateLabel(product)}</span>
          </article>
        {/each}
      </div>
      {#if products.length > 6}
        <p class="entry-more">And {products.length - 6} more in the Hub, once you are signed in.</p>
      {/if}
    {/if}
  </section>

  <footer class="entry-foot">
    <span>modula on the web</span>
    <span>Change offered, never imposed.</span>
  </footer>
</div>
