<script lang="ts">
  import { onDestroy } from "svelte";
  import { session } from "./session.svelte";
  import { inspectInstallPlan, platforms, type LocalPair } from "./signing-install-plan";

  let { pair }: { pair: LocalPair | null } = $props();
  let productId = $state("");
  let productVersion = $state("");
  let platform = $state("");
  let hostVersion = $state("");
  let busy = $state(false);
  let error = $state("");
  let plan = $state<Awaited<ReturnType<typeof inspectInstallPlan>> | null>(null);
  let closed = false;
  onDestroy(() => { closed = true; });

  function clear() { error = ""; plan = null; }
  const bytes = (n: number) => new Intl.NumberFormat("en-GB").format(n) + " bytes";

  async function check(event: SubmitEvent) {
    event.preventDefault();
    const account = session.snapshot.account?.accountId;
    if (busy || !account) return;
    clear();
    busy = true;
    try {
      const result = await inspectInstallPlan(session, {
        id: pair?.id ?? productId.trim(), version: pair?.version ?? productVersion.trim(),
        platform, hostVersion: hostVersion.trim(),
      }, pair);
      if (!closed && account === session.snapshot.account?.accountId) plan = result;
    } catch (e) {
      if (!closed && account === session.snapshot.account?.accountId)
        error = e instanceof Error ? e.message : "The package plan is unavailable.";
    } finally { busy = false; }
  }
</script>

<section class="card stack" aria-label="Device check">
  <div class="row-between"><h2>Check a device</h2><span class="pill pill-muted">Read only</span></div>
  <p>See which published packages this account needs, including shared game engines. Enter the Modula version shown on your device.</p>
  <form class="stack" onsubmit={check} oninput={clear} onchange={clear}>
    {#if pair}
      <p class="workbench-detail"><strong>{pair.id}</strong> · {pair.version}<br/>Your archive and source will be compared locally with the published release.</p>
    {:else}
      <div class="fields">
        <div class="field"><label for="plan-product">Product ID</label><input id="plan-product" disabled={busy} required maxlength="180" bind:value={productId} placeholder="com.example.notes"/></div>
        <div class="field"><label for="plan-version">Product version</label><input id="plan-version" disabled={busy} required maxlength="64" bind:value={productVersion} placeholder="1.0.0"/></div>
      </div>
    {/if}
    <div class="fields">
      <div class="field"><label for="plan-platform">Platform</label>
        <select id="plan-platform" disabled={busy} required bind:value={platform}>
          <option value="" disabled>Choose platform</option>
          {#each Object.entries(platforms) as [id, label]}<option value={id}>{label}</option>{/each}
        </select>
      </div>
      <div class="field"><label for="plan-host">Modula version</label><input id="plan-host" disabled={busy} required maxlength="64" bind:value={hostVersion} placeholder="1.1.0"/></div>
    </div>
    <p class="small muted">Sends the product ID, versions and platform to GreenField. Your files stay on this device.</p>
    <div><button class="button-secondary" type="submit" disabled={busy}>{busy ? "Checking…" : "Check package plan"}</button></div>
  </form>
  {#if error}
    <p class="banner banner-error" role="alert">{error}</p>
    <p class="small muted">Check the exact version and access in Product Hub. Drafts have no public plan. Games also need Gubic approval and a signed release of each required engine. Older releases may have no package plan.</p>
  {:else if plan}
    <p class="banner banner-success" role="status">{plan.compared ? "Published archive and source match." : "Package plan found."} Review permissions and install in Product Hub.</p>
    <dl class="kv"><dt>Full download</dt><dd>{bytes(plan.bytes)}</dd><dt>Estimated space</dt><dd>{bytes(plan.installedBytes)}</dd></dl>
    <ul class="list">
      {#each plan.packages as entry (entry.id)}
        <li class="list-row">
          <div><strong>{entry.id}</strong><p class="small muted">{entry.version} · {bytes(entry.bytes)}</p></div>
          <span class="pill pill-muted">{entry.id === (pair?.id ?? productId.trim()) ? "Product" : "Dependency"}</span>
        </li>
      {/each}
    </ul>
    <details>
      <summary>Plan and file checksums</summary>
      <dl class="kv"><dt>Package plan</dt><dd><code>{plan.hash}</code></dd>
        {#each plan.packages as entry (entry.id)}<dt>{entry.id}</dt><dd><code>{entry.hash}</code></dd>{/each}
      </dl>
      <p class="small muted">These SHA-256 values identify the plan and the files inside the release archives.</p>
    </details>
  {/if}
</section>

<style>
  .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .field, input, select { min-width: 0; max-width: 100%; }
  .list-row, dt, dd, p, code { overflow-wrap: anywhere; }
  .list-row { flex-wrap: wrap; }
  .list-row > div { min-width: 0; }
  @media(max-width: 720px) { .fields { grid-template-columns: 1fr; } }
</style>
