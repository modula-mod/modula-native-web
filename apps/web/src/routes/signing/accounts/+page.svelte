<script lang="ts">
  import { session } from "../../../lib/session.svelte";
  import { home, link, signingSite } from "../../../lib/studio.svelte";
  import type { Overview } from "../../../lib/access";
  import ConfirmIdentity from "../../../lib/ConfirmIdentity.svelte";
  import SigningWelcome from "../../../lib/SigningWelcome.svelte";
  import Icon from "../../../lib/StudioIcon.svelte";
  import AccountInventory from "../../../lib/AccountInventory.svelte";

  let snapshot = $derived(session.snapshot);
  let operator = $derived(snapshot.account?.primaryHandle?.toLowerCase() === "modula.digital");
  let handle = $state("");
  let result = $state<Overview | null>(null);
  let displayName = $state("");
  let reason = $state("");
  let publisher = $state("");
  let firstPartyAuthorized = $state(false);
  let probationary = $state(false);
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");
  let tab = $state("Profile");
  let exact = $derived(handle.trim().replace(/^@/, "").toLowerCase());
  let self = $derived(result?.account.accountId === snapshot.account?.accountId);
  let canManage = $derived(!self && result?.account.status === "active" && exact === result.account.handle);
  let ready = $derived(canManage && !busy && reason.trim().length >= 8);
  let eligible = $derived(result?.profile?.status === "ACTIVE" && result?.programme?.state === "ACTIVE");
  let publishers = $derived([...new Set(result?.publisherOwnership.map(item => item.publisherId))]);
  const tabs = ["Profile", "Membership", "Publisher access", "Signing grants", "Inventory"];

  function clearAction() {
    reason = "";
    publisher = "";
    firstPartyAuthorized = false;
    probationary = false;
    error = "";
    notice = "";
  }
  function reset() {
    result = null;
    displayName = "";
    tab = "Profile";
    clearAction();
  }
  async function fetchAccount(expected?: string) {
    const data = await session.authedFetch("/v1/admin/developer/accounts/lookup", {
      method: "POST", body: JSON.stringify({ handle: exact }),
    }) as Overview;
    if (expected && data.account.accountId !== expected) throw new Error("The handle changed. Find the account again.");
    result = data;
    displayName = data.profile?.displayName ?? data.account.handle;
  }
  async function lookup(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    reset();
    busy = true;
    try { await fetchAccount(); }
    catch (e) { error = e instanceof Error ? e.message : "Account lookup failed."; }
    finally { busy = false; }
  }
  async function change(path: string, body: Record<string, unknown>, summary: string, method = "POST") {
    if (!result || !ready) return;
    const target = result.account;
    if (!window.confirm(summary + " for @" + target.handle + "?\n\nReason: " + reason.trim())) return;
    busy = true; error = ""; notice = "";
    try {
      await session.authedFetch(path, { method, body: JSON.stringify({ ...body, reason: reason.trim() }) });
      clearAction();
      notice = "Saved for @" + target.handle + ".";
      result = null;
      await fetchAccount(target.accountId);
    } catch (e) {
      error = notice ? "The change succeeded. Look up the account again to refresh its details." :
        e instanceof Error ? e.message : "Could not save this change.";
    } finally { busy = false; }
  }
  async function assign(event: SubmitEvent) {
    event.preventDefault();
    if (!result || result.profile || !displayName.trim()) return;
    await change("/v1/admin/developer/accounts/" + encodeURIComponent(result.account.accountId) + "/profile",
      { handle: result.account.handle, displayName: displayName.trim() }, "Create developer profile “" + displayName.trim() + "”");
  }
  function membership(state: string) {
    if (!result?.programme) return;
    return change("/v1/admin/developer/programme/" + encodeURIComponent(result.account.accountId),
      { state }, "Change programme membership to " + state, "PATCH");
  }
  function addOwner(event: SubmitEvent) {
    event.preventDefault();
    if (!result || !publisher.trim()) return;
    return change("/v1/admin/developer/publishers/" + encodeURIComponent(publisher.trim()) + "/owners",
      { accountId: result.account.accountId }, "Add owner access to " + publisher.trim());
  }
  function grant(event: SubmitEvent) {
    event.preventDefault();
    if (!result || !eligible || !publishers.includes(publisher)) return;
    const scope = firstPartyAuthorized ? "first-party" : probationary ? "probationary" : "publisher";
    return change("/v1/admin/signing/grants", { accountId: result.account.accountId, firstPartyAuthorized, probationary, publisherId: publisher },
      "Issue a " + (probationary ? "30" : "365") + "-day " + scope + " grant covering " + publisher);
  }
  function transition(id: string, action: string, publisherId: string) {
    return change("/v1/admin/signing/grants/" + encodeURIComponent(id) + "/" + action, {},
      "Confirm " + action + " on the " + publisherId + " grant");
  }
</script>

<svelte:head><title>Accounts · Modula Signing</title></svelte:head>
{#snippet auditReason()}
  <div class="field">
    <label for="access-reason">Audit reason</label>
    <textarea id="access-reason" bind:value={reason} placeholder="Explain this change in at least 8 characters. Leave out private information." minlength="8" maxlength="500" required disabled={busy}></textarea>
  </div>
{/snippet}

{#if snapshot.status === "restoring"}<p>Restoring your session…</p>
{:else if snapshot.status !== "signed-in"}
  {#if signingSite}<SigningWelcome embedded />{:else}<a href="/sign-in">Sign in</a>{/if}
{:else if !operator}
  <section class="card stack"><h1>Account access</h1><p>Only the configured founder can manage other accounts here.</p><a href={link("publishing")}>Manage my own developer profile</a></section>
{:else}
  <div class="workbench stack">
    <header class="workbench-heading">
      <h1>Accounts</h1>
      <p class="subtitle">Confirm your identity, then find a developer by their exact handle.</p>
      {#if !signingSite}<a href={home}>Signing overview</a>{/if}
    </header>
    <ConfirmIdentity onconfirmed={() => (error = "")} />
    <form class="card row-wrap" onsubmit={lookup}>
      <div class="field field-compact">
        <label for="account-handle">Account handle</label>
        <input id="account-handle" bind:value={handle} oninput={reset} autocomplete="off" disabled={busy} placeholder="@handle" required maxlength="65" />
      </div>
      <button class="button-primary button-inline" disabled={busy || exact.length < 2}><Icon name="search"/>Find account</button>
    </form>
    {#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
    {#if notice}<p class="banner banner-success" role="status">{notice}</p>{/if}
    {#if result}
      <section class="card stack" aria-label="Account summary">
        <div class="row-between">
          <h2>@{result.account.handle}</h2><span class="pill">{result.account.status}</span>
        </div>
        <div class="small muted"><code>{result.account.accountId}</code> · Strong sign-in {result.account.strongAuthenticationAvailable ? "available" : "not set up"}</div>
        <div class="row-wrap">
          <span class="pill">Profile · {result.profile?.status ?? "Missing"}</span>
          <span class="pill">Programme · {result.programme?.state ?? "Not enrolled"}</span>
          <span class="pill">{result.products.length} products</span>
          <span class="pill">{result.installedModules.length} installs</span>
        </div>
        {#if self}<p>Manage your own profile in <a href={link("programme")}>Builder Programme</a>. Another operator must review your membership and grants.</p>
        {:else if !canManage}<p>Changes are unavailable for this account.</p>{/if}
      </section>
      <nav class="tabs" aria-label="Account details">
        {#each tabs as item}
          <button type="button" disabled={busy} aria-pressed={tab === item} onclick={() => { if (item !== tab) { tab = item; clearAction(); } }}>{item}</button>
        {/each}
      </nav>
      {#if tab === "Profile"}
        <section class="card stack">
          <h2>Developer profile</h2>
          {#if result.profile}
            <p><strong>{result.profile.displayName}</strong> · {result.profile.status}</p>
            <p>The developer can edit their own display name, biography and website in Builder Programme.</p>
          {:else if canManage}
            <p>Create a developer profile for <strong>@{result.account.handle}</strong>. They still need to enrol in the Builder Programme themselves. Signing access requires a separate grant.</p>
            <form class="stack" onsubmit={assign}>
              <div class="field"><label for="display-name">Developer display name</label><input id="display-name" bind:value={displayName} required maxlength="120" disabled={busy}/></div>
              {@render auditReason()}
              <button class="button-primary button-inline" disabled={!ready || !displayName.trim()}>Create developer profile</button>
            </form>
          {:else}<p>This account has no developer profile yet.</p>{/if}
        </section>
      {:else if tab === "Membership"}
        <section class="card stack">
          <h2>Builder Programme</h2>
          {#if result.programme}
            <p>{result.programme.state} · {result.programme.reason ?? "No reason recorded"}</p>
            {#if canManage}
              {@render auditReason()}
              <div class="row-wrap">
                {#if result.programme.state !== "ACTIVE"}<button class="button-primary button-inline" disabled={!ready} onclick={() => membership("ACTIVE")}>Activate</button>{/if}
                {#if result.programme.state === "ACTIVE"}<button class="button-secondary" disabled={!ready} onclick={() => membership("SUSPENDED")}>Suspend</button>{/if}
                {#if result.programme.state !== "TERMINATED"}<button class="button-secondary danger" disabled={!ready} onclick={() => membership("TERMINATED")}>Terminate</button>{/if}
              </div>
            {/if}
          {:else}<p>Ask @{result.account.handle} to open Builder Programme and select Enrol in Builder Programme. Return here to review their request.</p>{/if}
        </section>
      {:else if tab === "Publisher access"}
        <section class="card stack">
          <h2>Publisher ownership</h2>
          {#each result.publisherOwnership as item}<p>{item.publisherId} · {item.ownerType} {item.organisationId ?? ""}</p>{:else}<p>No publisher links.</p>{/each}
          {#if canManage}
            <form class="stack" onsubmit={addOwner}>
              <div class="field"><label for="publisher">Add as owner of publisher ID</label><input id="publisher" bind:value={publisher} disabled={busy} required maxlength="120"/></div>
              {@render auditReason()}
              <button class="button-secondary" disabled={!ready || !publisher.trim()}>Add publisher owner</button>
            </form>
          {/if}
        </section>
      {:else if tab === "Signing grants"}
        <section class="card stack">
          <div class="row-between"><h2>Signing grants</h2><a href={link("grants")}>Publisher history</a></div>
          {#if canManage}{@render auditReason()}{/if}
          <ul class="list">
            {#each result.signingGrants as item (item.grantId)}
              <li class="list-row">
                <div>
                  <strong>{item.publisherId} · {item.state}</strong>
                  <div class="small muted">{item.firstPartyAuthorized ? "First-party" : item.kind} · Until {new Date(item.validUntil).toLocaleString()}</div>
                  <code>{item.grantId}</code>
                </div>
                {#if canManage && ["ACTIVE","SUSPENDED"].includes(item.state)}
                  <div class="row-wrap">
                    {#if item.state === "ACTIVE"}<button class="button-secondary" disabled={!ready} onclick={() => transition(item.grantId, "suspend", item.publisherId)}>Suspend</button>
                    {:else}<button class="button-secondary" disabled={!ready} onclick={() => transition(item.grantId, "resume", item.publisherId)}>Resume</button>{/if}
                    <button class="button-secondary danger" disabled={!ready} onclick={() => transition(item.grantId, "revoke", item.publisherId)}>Revoke</button>
                  </div>
                {/if}
              </li>
            {:else}<li>No grants for this account.</li>{/each}
          </ul>
          {#if canManage && eligible && publishers.length}
            <form class="stack" onsubmit={grant}>
              <h3>Issue a grant</h3>
              <p>A grant covers eligible products under one publisher. Start third-party builders on 30-day probation.</p>
              <div class="field">
                <label for="grant-publisher">Publisher</label>
                <select id="grant-publisher" bind:value={publisher} disabled={busy} onchange={() => { firstPartyAuthorized = false; probationary = false; }} required>
                  <option value="">Select a publisher</option>
                  {#each publishers as id}<option value={id}>{id}</option>{/each}
                </select>
              </div>
              <label class="check-row"><input type="checkbox" disabled={busy || probationary} bind:checked={firstPartyAuthorized} />First-party authority</label>
              <label class="check-row"><input type="checkbox" disabled={busy || firstPartyAuthorized} bind:checked={probationary} />30-day probation</label>
              <button class="button-primary button-inline" disabled={!ready || !publisher}>Issue {probationary ? "30" : "365"}-day grant</button>
            </form>
          {:else if canManage}<p>To issue a grant, check the active profile, membership and publisher ownership first.</p>{/if}
        </section>
      {:else}
        <AccountInventory account={result} />
      {/if}
    {/if}
  </div>
{/if}
