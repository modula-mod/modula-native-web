<script lang="ts">
  import type { Overview } from "./access";
  let { account }: { account: Overview } = $props();
  let query = $state("");
  let groups = $derived([
    { title: "Products held", items: account.products.map(p => [p.displayName, [p.productId, p.publisherId, p.kind].join(" · "), p.state]) },
    { title: "Installed modules", items: account.installedModules.map(m => [m.moduleId, m.kind + " · " + m.version, m.status]) },
    { title: "Module permissions", items: account.modulePermissions.map(p => [p.moduleId, [p.permission, p.policyMode, p.required ? "Required" : "Optional"].join(" · "), p.state]) },
    { title: "Organisations", items: account.organisations.map(o => [o.displayName, o.role, o.state]) },
    { title: "Entitlements", items: account.entitlements.map(e => [e.productId, [e.source, ...e.capabilities].join(" · "), e.state]) },
  ]);
</script>

<section class="card">
  <div class="field">
    <label for="inventory-filter">Search inventory</label>
    <input id="inventory-filter" type="search" bind:value={query} placeholder="Product, module, permission or state" />
  </div>
  <p>These details are read-only. Each user controls permissions for their own installations.</p>
  {#if Object.values(account.truncated).some(Boolean)}
    <p class="banner banner-notice">Some lists are limited to the first 200 results. The search covers only the records shown.</p>
  {/if}
</section>
<div class="workbench-grid">
  {#each groups as group}
    {@const items = group.items.filter(row => row.join(" ").toLowerCase().includes(query.trim().toLowerCase()))}
    <section class="card">
      <div class="row-between"><h2>{group.title}</h2><span class="pill">{items.length}</span></div>
      <ul class="list">
        {#each items as row}
          <li class="list-row">
            <div><strong>{row[0]}</strong><div class="muted small">{row[1]}</div></div>
            <span class="pill">{row[2]}</span>
          </li>
        {:else}
          <li class="muted">{query.trim() ? "No matches." : "None recorded."}</li>
        {/each}
      </ul>
    </section>
  {/each}
</div>
