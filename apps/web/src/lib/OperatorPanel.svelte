<script lang="ts">
  import { onMount } from "svelte";
  import { session } from "./session.svelte";

  type Page<T> = { items: T[]; nextCursor: string | null; hasMore: boolean };
  type Membership = { programmeMembershipId: string; accountId: string | null; organisationId: string | null; state: string; stateReason: string | null; createdAt: string };
  type Publisher = { publisherId: string; displayName: string; trustLevel: string; status: string; namespaces: { namespace: string; verified: boolean }[]; owners: { accountId: string | null; organisationId: string | null }[] };
  type Product = { productId: string; publisherId: string; displayName: string; state: string; ownerAccountId: string | null };
  type GovernanceRequest = { request_id: string; product_id: string; action: string; requester_account_id: string; recipient_account_id: string | null; recipient_accepted_at: string | null; state: string; reason: string; created_at: string };

  let { accountId }: { accountId: string } = $props();
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");
  let auditReason = $state("");
  let directoryFilter = $state("");
  let membershipFilter = $state("PENDING");
  let memberships = $state<Page<Membership> | null>(null);
  let publishers = $state<Page<Publisher> | null>(null);
  let products = $state<Page<Product> | null>(null);
  let publisherId = $state("modula");
  let governance = $state<{ requests: GovernanceRequest[] } | null>(null);
  let ownerAccountId = $state("");
  let namespace = $state("");
  let sourceProductId = $state("");
  let sourceId = $state("");

  function message(caught: unknown) { return caught instanceof Error ? caught.message : "The operation failed."; }
  function reasonReady() { return auditReason.trim().length >= 8; }
  async function operation(work: () => Promise<void>) {
    if (busy) return;
    busy = true; error = ""; notice = "";
    try { await work(); } catch (caught) { error = message(caught); }
    finally { busy = false; }
  }
  function query(path: string, values: Record<string, string>) {
    const params = new URLSearchParams(Object.entries(values).filter(([, value]) => value));
    return `${path}?${params.toString()}`;
  }
  async function loadMemberships(cursor = "") {
    const result = await session.authedJson<Page<Membership>>(query("/v1/admin/developer/programme", { state: membershipFilter, limit: "50", cursor }));
    memberships = cursor && memberships ? { ...result, items: [...memberships.items, ...result.items] } : result;
  }
  async function refresh() {
    await operation(async () => {
      const [members, publisherPage, productPage] = await Promise.all([
        session.authedJson<Page<Membership>>(query("/v1/admin/developer/programme", { state: membershipFilter, limit: "50" })),
        session.authedJson<Page<Publisher>>("/v1/admin/developer/publishers?limit=50"),
        session.authedJson<Page<Product>>("/v1/admin/developer/products?limit=50"),
      ]);
      memberships = members; publishers = publisherPage; products = productPage;
      governance = await session.authedJson<{ requests: GovernanceRequest[] }>(query("/v1/admin/developer/product-governance", { publisherId: publisherId.trim() }));
    });
  }
  onMount(() => { void refresh(); });
  async function changeMembership(entry: Membership, state: "ACTIVE" | "SUSPENDED" | "TERMINATED") {
    if (!entry.accountId || entry.accountId === accountId || !reasonReady()) return;
    if (state === "TERMINATED" && !window.confirm("Terminate programme membership for " + entry.accountId + "?")) return;
    await operation(async () => {
      await session.authedFetch(`/v1/admin/developer/programme/${encodeURIComponent(entry.accountId!)}`, {
        method: "PATCH", body: JSON.stringify({ state, reason: auditReason.trim() }),
      });
      auditReason = "";
      await loadMemberships();
      notice = `Membership moved to ${state}.`;
    });
  }
  async function decide(request: GovernanceRequest, approve: boolean) {
    if (request.requester_account_id === accountId || !reasonReady()) return;
    await operation(async () => {
      await session.authedFetch(`/v1/admin/developer/product-governance/${encodeURIComponent(request.request_id)}/decide`, {
        method: "POST", body: JSON.stringify({ approve, reason: auditReason.trim() }),
      });
      auditReason = "";
      governance = await session.authedJson<{ requests: GovernanceRequest[] }>(query("/v1/admin/developer/product-governance", { publisherId: publisherId.trim() }));
      products = await session.authedJson<Page<Product>>("/v1/admin/developer/products?limit=50");
      notice = approve ? "Product decision approved and audited." : "Product decision rejected and audited.";
    });
  }
  async function linkOwner(event: SubmitEvent) {
    event.preventDefault();
    if (!reasonReady()) return;
    await operation(async () => {
      await session.authedFetch(`/v1/admin/developer/publishers/${encodeURIComponent(publisherId.trim())}/owners`, {
        method: "POST", body: JSON.stringify({ accountId: ownerAccountId.trim(), reason: auditReason.trim() }),
      });
      ownerAccountId = ""; auditReason = "";
      publishers = await session.authedJson<Page<Publisher>>("/v1/admin/developer/publishers?limit=50");
      notice = "Publisher owner linked.";
    });
  }
  async function verifyNamespace(event: SubmitEvent) {
    event.preventDefault();
    if (!reasonReady()) return;
    await operation(async () => {
      await session.authedFetch(`/v1/admin/developer/namespaces/${encodeURIComponent(namespace.trim())}/verify`, {
        method: "POST", body: JSON.stringify({ reason: auditReason.trim() }),
      });
      namespace = ""; auditReason = "";
      publishers = await session.authedJson<Page<Publisher>>("/v1/admin/developer/publishers?limit=50");
      notice = "Namespace verification recorded.";
    });
  }
  async function verifySource(event: SubmitEvent) {
    event.preventDefault();
    if (!reasonReady()) return;
    await operation(async () => {
      await session.authedFetch(`/v1/admin/developer/products/${encodeURIComponent(sourceProductId.trim())}/sources/${encodeURIComponent(sourceId.trim())}/verify-signing`, {
        method: "POST", body: JSON.stringify({ reason: auditReason.trim() }),
      });
      sourceId = ""; auditReason = "";
      notice = "GitHub control proof checked and source verification recorded.";
    });
  }
</script>

<section class="workbench-intro">

  <p>Review programme membership, publisher ownership, namespaces, product transitions and GitHub source control. Every write is checked by the API and recorded with a reason.</p>
  <button type="button" class="button-secondary" onclick={refresh} disabled={busy}>Refresh work queue</button>
</section>
{#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
{#if notice}<p class="banner banner-success" role="status">{notice}</p>{/if}

<div class="workbench-grid">
  <section class="card stack" aria-label="Builder memberships">
    <div class="row-between"><h2>Programme memberships</h2><span class="pill">{memberships?.items.length ?? 0} shown</span></div>
    <p>Review self-submitted applications. Enter your audit reason before making a decision.</p>
    <div class="row-wrap">
      <div class="field field-compact"><label for="membership-filter">State</label><select id="membership-filter" bind:value={membershipFilter}><option value="PENDING">Pending</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option><option value="PAST_DUE">Past due</option><option value="TERMINATED">Terminated</option><option value="">All</option></select></div>
      <button type="button" class="button-secondary" onclick={() => operation(() => loadMemberships())} disabled={busy}>Load</button>
    </div>
    {#if memberships}
      {#if memberships.items.length === 0}<p class="muted">No memberships in this view.</p>{/if}
      <ul class="list">
        {#each memberships.items as entry (entry.programmeMembershipId)}
          <li class="list-row">
            <div class="min-width-zero"><strong>{entry.accountId ?? entry.organisationId}</strong><div class="small muted">{entry.state} · {new Date(entry.createdAt).toLocaleDateString()}</div>{#if entry.stateReason}<div class="small muted">{entry.stateReason}</div>{/if}</div>
            {#if entry.accountId === accountId}<span class="pill pill-muted">Self review blocked</span>
            {:else if entry.accountId}
              <div class="grant-actions">
                {#if entry.state !== "ACTIVE"}<button type="button" class="button-secondary" onclick={() => changeMembership(entry, "ACTIVE")} disabled={busy || !reasonReady()}>Activate</button>{/if}
                {#if entry.state === "ACTIVE"}<button type="button" class="button-secondary" onclick={() => changeMembership(entry, "SUSPENDED")} disabled={busy || !reasonReady()}>Suspend</button>{/if}
                {#if entry.state !== "TERMINATED"}<button type="button" class="button-secondary" onclick={() => changeMembership(entry, "TERMINATED")} disabled={busy || !reasonReady()}>Terminate</button>{/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
      {#if memberships.hasMore}<button type="button" class="button-secondary" onclick={() => operation(() => loadMemberships(memberships?.nextCursor ?? ""))} disabled={busy}>Load more</button>{/if}
    {/if}
  </section>

  <section class="card stack" aria-label="Governance reason">
    <h2>Audit reason</h2>
    <p>Required for every governance action. State the evidence and decision in 8–1000 public characters. Strong authentication is required for these writes.</p>
    <div class="field"><label for="governance-reason">Reason</label><textarea id="governance-reason" bind:value={auditReason} minlength="8" maxlength="1000" placeholder="Evidence and decision reference"></textarea></div>
    <p class="small muted">Your own membership and product requests require a different operator to decide.</p>
  </section>

  <section class="card stack" aria-label="Product decisions">
    <h2>Product decisions</h2>
    <div class="row-wrap"><div class="field field-compact"><label for="governance-publisher">Publisher ID</label><input id="governance-publisher" bind:value={publisherId} /></div><button type="button" class="button-secondary" onclick={() => operation(async () => { governance = await session.authedJson(query("/v1/admin/developer/product-governance", { publisherId: publisherId.trim() })); })} disabled={busy || !publisherId.trim()}>Load queue</button></div>
    {#if governance}
      {#if governance.requests.length === 0}<p class="muted">No product requests for this publisher.</p>{/if}
      <ul class="list">
        {#each governance.requests as request (request.request_id)}
          <li class="list-row"><div class="min-width-zero"><strong>{request.product_id}</strong><div class="small muted">{request.action} · {request.state} · requested by {request.requester_account_id}</div><div class="small muted">{request.reason}</div>{#if request.action === "TRANSFER"}<div class="small muted">Recipient {request.recipient_account_id} · {request.recipient_accepted_at ? "accepted" : "awaiting acceptance"}</div>{/if}</div>
            {#if request.state === "PENDING"}<div class="grant-actions"><button type="button" class="button-secondary" onclick={() => decide(request, true)} disabled={busy || !reasonReady() || request.requester_account_id === accountId || (request.action === "TRANSFER" && !request.recipient_accepted_at)}>Approve</button><button type="button" class="button-secondary" onclick={() => decide(request, false)} disabled={busy || !reasonReady() || request.requester_account_id === accountId}>Reject</button></div>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="card stack" aria-label="Publisher trust">
    <h2>Publisher trust</h2>
    <p>Link an existing account to a publisher, verify a reserved namespace, or verify repository control after the owner commits the challenge proof.</p>
    <form class="stack" onsubmit={linkOwner}><div class="field"><label for="owner-id">Owner account ID</label><input id="owner-id" bind:value={ownerAccountId} required /></div><button type="submit" class="button-secondary" disabled={busy || !publisherId.trim() || !ownerAccountId.trim() || !reasonReady()}>Link owner to {publisherId}</button></form>
    <form class="stack" onsubmit={verifyNamespace}><div class="field"><label for="namespace-id">Claimed namespace</label><input id="namespace-id" bind:value={namespace} placeholder="digital.publisher" required /></div><button type="submit" class="button-secondary" disabled={busy || !namespace.trim() || !reasonReady()}>Verify namespace</button></form>
    <form class="stack" onsubmit={verifySource}><div class="field"><label for="source-product-id">Product ID</label><input id="source-product-id" bind:value={sourceProductId} required /></div><div class="field"><label for="source-id">Source connection ID</label><input id="source-id" bind:value={sourceId} required /></div><button type="submit" class="button-secondary" disabled={busy || !sourceProductId.trim() || !sourceId.trim() || !reasonReady()}>Verify GitHub control proof</button></form>
  </section>
</div>

<section class="card stack" aria-label="Publisher and product directory">
  <h2>Publisher and product directory</h2>
  <div class="field"><label for="directory-filter">Filter by name or ID</label><input id="directory-filter" type="search" bind:value={directoryFilter}/></div>
  <div class="workbench-grid compact-grid"><div><h3>Publishers</h3>{#if publishers}<ul class="list">{#each publishers.items.filter(item => [item.displayName,item.publisherId].join(" ").toLowerCase().includes(directoryFilter.trim().toLowerCase())) as publisher (publisher.publisherId)}<li class="list-row"><div><strong>{publisher.displayName}</strong><div class="small muted">{publisher.publisherId} · {publisher.trustLevel} · {publisher.status}</div><div class="small muted">{publisher.namespaces.map(item => `${item.namespace} ${item.verified ? "verified" : "pending"}`).join(" · ") || "No namespace"}</div></div></li>{/each}</ul>{/if}</div><div><h3>Products</h3>{#if products}<ul class="list">{#each products.items.filter(item => [item.displayName,item.publisherId,item.productId].join(" ").toLowerCase().includes(directoryFilter.trim().toLowerCase())) as product (product.productId)}<li class="list-row"><div><strong>{product.displayName}</strong><div class="small muted">{product.productId} · {product.state} · {product.publisherId}</div></div></li>{/each}</ul>{/if}</div></div>
  <div class="row-wrap">
    {#if publishers?.nextCursor}
      <button class="button-secondary" disabled={busy} onclick={() => operation(async () => {
        const batch = await session.authedJson<Page<Publisher>>(query("/v1/admin/developer/publishers", { limit: "50", cursor: publishers!.nextCursor! }));
        publishers = { ...batch, items: [...publishers!.items, ...batch.items] };
      })}>More publishers</button>
    {/if}
    {#if products?.nextCursor}
      <button class="button-secondary" disabled={busy} onclick={() => operation(async () => {
        const batch = await session.authedJson<Page<Product>>(query("/v1/admin/developer/products", { limit: "50", cursor: products!.nextCursor! }));
        products = { ...batch, items: [...products!.items, ...batch.items] };
      })}>More products</button>
    {/if}
  </div>
  <p class="small muted">Filters apply to the publishers and products loaded here.</p>
</section>
