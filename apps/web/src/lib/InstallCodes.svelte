<script lang="ts">
  import { onMount } from "svelte";
  import { session } from "./session.svelte";
  import { link } from "./studio.svelte";
  import Icon from "./StudioIcon.svelte";

  type Product = { productId: string; displayName: string };
  type Summary = {
    installCodeId: string; developerReleaseId: string | null; status: string;
    maxUses: number; uses: number; maxAccounts: number | null; expiresAt: string;
  };
  type CodePage = { items: Summary[]; nextCursor: string | null };
  let products = $state<Product[]>([]);
  let productId = $state("");
  let releaseId = $state("");
  let codes = $state<CodePage | null>(null);
  let invitation = $state<{ code: string; expiresAt: string } | null>(null);
  let days = $state(7);
  let limit = $state(1);
  let busy = $state(false);
  let testerProduct = $state("");
  let redemption = $state("");
  let notice = $state("");
  let error = $state("");
  let path = $derived("/v1/developer/products/" + encodeURIComponent(productId) + "/codes");

  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    notice = ""; error = "";
    try { await work(); }
    catch (e) { error = e instanceof Error ? e.message : "Could not complete the request."; }
    finally { busy = false; }
  }
  async function load(cursor = "") {
    if (!productId) return;
    const result = await session.authedJson<CodePage>(path + "?limit=20&cursor=" + encodeURIComponent(cursor));
    codes = cursor && codes ? { ...result, items: [...codes.items, ...result.items] } : result;
  }
  onMount(() => {
    void run(async () => {
      products = await session.authedJson<Product[]>("/v1/developer/products");
      productId = products[0]?.productId ?? "";
      await load();
    });
  });
  function selectProduct(value: string) {
    productId = value; invitation = null; codes = null; releaseId = "";
    void run(() => load());
  }
  async function issue(event: SubmitEvent) {
    event.preventDefault();
    if (!productId || invitation) return;
    await run(async () => {
      invitation = await session.authedFetch(path, { method: "POST", body: JSON.stringify({
        maxUses: limit, maxAccounts: limit, expiresAt: new Date(Date.now() + days * 86400000).toISOString(),
        ...(releaseId.trim() ? { developerReleaseId: releaseId.trim() } : {}),
      }) }) as { code: string; expiresAt: string };
      codes = null;
      await load();
    });
  }
  async function copy() {
    if (!invitation) return;
    try { await navigator.clipboard.writeText(invitation.code); notice = "Copied. Only share it with your testers."; }
    catch { error = "Copy the code manually using the text below."; }
  }
  async function revoke(id: string) {
    if (!window.confirm("Stop new redemptions of " + id + "? Existing access will remain.")) return;
    await run(async () => {
      await session.authedFetch(path + "/" + encodeURIComponent(id), { method: "DELETE" });
      invitation = null;
      notice = "Code revoked. Previous redemptions still apply.";
      codes = null;
      await load();
    });
  }
  async function redeem(event: SubmitEvent) {
    event.preventDefault();
    await run(async () => {
      const code = redemption.trim();
      redemption = "";
      const id = testerProduct.trim();
      await session.authedFetch("/v1/developer/products/" + encodeURIComponent(id) + "/redeem", {
        method: "POST", body: JSON.stringify({ code }),
      });
      notice = "Install access confirmed for " + id + ".";
      if (id === productId) await load();
    });
  }
</script>

{#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
{#if notice}<p class="banner banner-success" role="status">{notice}</p>{/if}
<div class="workbench-grid">
  <section class="card stack">
    <h2>Invite testers</h2>
    <p>Each account can redeem a code once. Expiry and revocation stop new redemptions. Existing install access continues.</p>
    {#if products.length}
      <form class="stack" onsubmit={issue}>
        <div class="field">
          <label for="code-product">Your product</label>
          <select id="code-product" value={productId} disabled={busy || !!invitation} onchange={event => selectProduct(event.currentTarget.value)}>
            {#each products as product}<option value={product.productId}>{product.displayName} · {product.productId}</option>{/each}
          </select>
        </div>
        <div class="field"><label for="code-release">Developer release ID (optional)</label><input id="code-release" placeholder="All releases" maxlength="160" bind:value={releaseId} disabled={busy || !!invitation} /></div>
        <div class="workbench-form-grid">
          <div class="field"><label for="code-days">Days valid (1–90)</label><input id="code-days" type="number" min="1" max="90" required bind:value={days} disabled={busy || !!invitation} /></div>
          <div class="field"><label for="code-limit">Uses (1–1,000)</label><input id="code-limit" type="number" min="1" max="1000" required bind:value={limit} disabled={busy || !!invitation} /></div>
        </div>
        {#if invitation}
          <div class="banner banner-notice stack">
            <strong>Save this code now</strong>
            <p>You cannot retrieve it later. Valid until {new Date(invitation.expiresAt).toLocaleString()}.</p>
            <code>{invitation.code}</code>
            <div class="row-wrap">
              <button type="button" class="button-secondary" onclick={copy}><Icon name="copy"/> Copy</button>
              <button type="button" class="button-secondary" onclick={() => { invitation = null; notice = ""; }}>Hide code</button>
            </div>
          </div>
        {:else}
          <button class="button-primary" disabled={busy || !productId}>Create install code</button>
        {/if}
      </form>
    {:else if busy}<p>Loading products…</p>
    {:else}<p><a href={link("publishing")}>Add a product in My publishing</a> to issue codes.</p>{/if}
  </section>
  <section class="card stack">
    <h2>Redeem an invitation</h2>
    <p>Enter the product ID and the code you received from its developer.</p>
    <form class="stack" onsubmit={redeem}>
      <div class="field"><label for="redeem-product">Product ID</label><input id="redeem-product" required bind:value={testerProduct} disabled={busy}/></div>
      <div class="field"><label for="redeem-code">Install code</label><input id="redeem-code" type="password" autocomplete="off" required bind:value={redemption} disabled={busy} /></div>
      <button class="button-secondary" disabled={busy || !redemption.trim() || !testerProduct.trim()}>Redeem code</button>
    </form>
  </section>
</div>

{#if productId}
  <section class="card stack">
    <div class="row-between"><h2>Code history</h2><button class="button-secondary" disabled={busy} onclick={() => run(() => load())}><Icon name="refresh"/>Refresh</button></div>
    <p>{productId}</p>
    {#if codes}
      <ul class="list">
        {#each codes.items as item (item.installCodeId)}
          <li class="list-row">
            <div>
              <strong>{item.uses} of {item.maxUses} uses · {item.status}</strong>
              <div class="small muted">Expires {new Date(item.expiresAt).toLocaleString()} · {item.developerReleaseId ?? "All releases"}</div>
              <code>{item.installCodeId}</code>
            </div>
            {#if item.status === "active"}<button type="button" class="button-secondary danger" disabled={busy || !!invitation} onclick={() => revoke(item.installCodeId)}>Revoke</button>{/if}
          </li>
        {:else}<li>No codes issued yet.</li>{/each}
      </ul>
      {#if codes.nextCursor}<button type="button" class="button-secondary" disabled={busy} onclick={() => run(() => load(codes?.nextCursor ?? ""))}>Load more</button>{/if}
    {/if}
  </section>
{/if}
