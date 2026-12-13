<script lang="ts">
  import { session } from "../../../lib/session.svelte";

  type Overview = {
    account: { accountId: string; handle: string; status: string; strongAuthenticationAvailable: boolean };
    profile: { displayName: string; status: string } | null;
    programme: { state: string; reason: string | null; startedAt: string | null } | null;
    organisations: { organisationId: string; displayName: string; role: string; state: string }[];
    publisherOwnership: { publisherId: string; ownerType: string; organisationId: string | null }[];
    signingGrants: { grantId: string; publisherId: string; state: string; firstPartyAuthorized: boolean; validUntil: string }[];
    products: { productId: string; publisherId: string; displayName: string; kind: string; state: string }[];
    installedModules: { installationId: string; moduleId: string; version: string; kind: string; status: string }[];
    modulePermissions: { moduleId: string; permission: string; state: string; required: boolean; policyMode: string }[];
    entitlements: { productId: string; state: string; source: string; capabilities: string[] }[];
    truncated: Record<string, boolean>;
  };

  let snapshot = $derived(session.snapshot);
  let isOperator = $derived(snapshot.account?.primaryHandle?.toLowerCase() === "modula.digital");
  let handle = $state("");
  let result = $state<Overview | null>(null);
  let reason = $state("");
  let publisherId = $state("modula");
  let firstPartyAuthorized = $state(false);
  let probationary = $state(false);
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");

  async function lookup(event?: SubmitEvent) {
    event?.preventDefault();
    if (busy) return;
    busy = true; error = ""; notice = "";
    try {
      result = await session.authedFetch("/v1/admin/developer/accounts/lookup", {
        method: "POST", body: JSON.stringify({ handle: handle.trim() }),
      }) as Overview;
    } catch (caught) { result = null; error = caught instanceof Error ? caught.message : "Lookup failed."; }
    finally { busy = false; }
  }

  async function changeMembership(state: "ACTIVE" | "SUSPENDED" | "TERMINATED") {
    if (!result || busy || reason.trim().length < 8) return;
    busy = true; error = ""; notice = "";
    try {
      await session.authedFetch(`/v1/admin/developer/programme/${encodeURIComponent(result.account.accountId)}`, {
        method: "PATCH", body: JSON.stringify({ state, reason: reason.trim() }),
      });
      reason = ""; notice = `Membership moved to ${state}.`;
      result = await session.authedFetch("/v1/admin/developer/accounts/lookup", {
        method: "POST", body: JSON.stringify({ handle: result.account.handle }),
      }) as Overview;
    } catch (caught) { error = caught instanceof Error ? caught.message : "Membership change failed."; }
    finally { busy = false; }
  }

  async function issueGrant(event: SubmitEvent) {
    event.preventDefault();
    if (!result || busy || reason.trim().length < 8) return;
    busy = true; error = ""; notice = "";
    try {
      await session.authedFetch("/v1/admin/signing/grants", {
        method: "POST", body: JSON.stringify({ publisherId: publisherId.trim(), accountId: result.account.accountId,
          firstPartyAuthorized, probationary, reason: reason.trim() }),
      });
      reason = ""; notice = "A bounded grant episode was recorded.";
      result = await session.authedFetch("/v1/admin/developer/accounts/lookup", {
        method: "POST", body: JSON.stringify({ handle: result.account.handle }),
      }) as Overview;
    } catch (caught) { error = caught instanceof Error ? caught.message : "Grant issuance failed."; }
    finally { busy = false; }
  }
</script>

<svelte:head><title>Account access — Modula</title></svelte:head>
<div class="workbench stack">
  <header class="workbench-heading"><span class="workbench-eyebrow">MODULA · OPERATOR ACCESS</span><h1>Find an account</h1><p class="subtitle">Inspect one exact handle, then use a specific governed action. This view hides email addresses, credentials and module configuration.</p><div class="row-wrap"><a class="button-secondary" href="/signing">Signing workbench</a><a class="button-secondary" href="/signing/guide">Step-by-step guide</a></div></header>
  {#if snapshot.status === "restoring"}<p>Restoring your session…</p>
  {:else if snapshot.status !== "signed-in"}<section class="card stack"><h2>Sign in required</h2><a class="button-primary" href="/sign-in">Sign in</a></section>
  {:else if !isOperator}<section class="card stack"><h2>Operator access required</h2><p>Account inventory is available only to configured operators with a recent strong-authentication confirmation.</p></section>
  {:else}
    <section class="card stack"><h2>Exact handle lookup</h2><p>First confirm your authenticator code in <a href="/signing?tab=security">Security</a>. Then enter a full handle, such as <code>muse</code>.</p><form class="row-wrap" onsubmit={lookup}><div class="field field-compact"><label for="account-handle">Account handle</label><input id="account-handle" bind:value={handle} autocomplete="off" required /></div><button class="button-primary" type="submit" disabled={busy || handle.trim().length < 2}>Find account</button></form></section>
    {#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
    {#if notice}<p class="banner banner-success" role="status">{notice}</p>{/if}
    {#if result}
      <section class="card stack"><div class="row-between"><h2>@{result.account.handle}</h2><span class="pill">{result.account.status}</span></div><p class="small muted">Account ID: <code>{result.account.accountId}</code> · Strong method: {result.account.strongAuthenticationAvailable ? "available" : "none active"}</p><p>Developer profile: {result.profile ? `${result.profile.displayName} · ${result.profile.status}` : "not created"}. Builder Programme: {result.programme?.state ?? "not enrolled"}.</p></section>
      <div class="workbench-grid">
        <section class="card stack"><h2>Builder membership</h2><p>Only another operator may decide this account's enrolment. The account must submit its own enrolment first.</p><div class="field"><label for="access-reason">Public audit reason for actions</label><textarea id="access-reason" bind:value={reason} minlength="8" maxlength="1000"></textarea></div><div class="row-wrap"><button class="button-secondary" onclick={() => changeMembership("ACTIVE")} disabled={busy || reason.trim().length < 8 || result.account.accountId === snapshot.account?.accountId || !result.programme}>Activate</button><button class="button-secondary" onclick={() => changeMembership("SUSPENDED")} disabled={busy || reason.trim().length < 8 || result.account.accountId === snapshot.account?.accountId || result.programme?.state !== "ACTIVE"}>Suspend</button><button class="button-secondary" onclick={() => changeMembership("TERMINATED")} disabled={busy || reason.trim().length < 8 || result.account.accountId === snapshot.account?.accountId || !result.programme}>Terminate</button></div></section>
        <section class="card stack"><h2>Publisher signing grant</h2><p>A grant covers one publisher for a bounded period. Product, source, namespace and approval checks still apply. A third party's first grant is probationary for 30 days.</p><form class="stack" onsubmit={issueGrant}><div class="field"><label for="account-publisher">Publisher ID</label><input id="account-publisher" bind:value={publisherId} required /></div><label class="check-row"><input type="checkbox" bind:checked={firstPartyAuthorized} /> Explicit first-party authority</label><label class="check-row"><input type="checkbox" bind:checked={probationary} /> First 30-day probationary grant</label><button class="button-primary" type="submit" disabled={busy || reason.trim().length < 8 || result.account.accountId === snapshot.account?.accountId}>Issue grant</button></form><a href="/signing?tab=grants">Open grant history and suspension controls</a></section>
        <section class="card stack"><h2>Products held</h2>{#if result.products.length}<ul class="list">{#each result.products as item}<li class="list-row"><div><strong>{item.displayName}</strong><div class="small muted">{item.productId} · {item.publisherId} · {item.kind}</div></div><span class="pill">{item.state}</span></li>{/each}</ul>{:else}<p>None recorded.</p>{/if}{#if result.truncated.products}<p class="small muted">Showing first 200. Narrower inventory requires a dedicated paginated view.</p>{/if}</section>
        <section class="card stack"><h2>Installed modules</h2>{#if result.installedModules.length}<ul class="list">{#each result.installedModules as item}<li class="list-row"><div><strong>{item.moduleId}</strong><div class="small muted">{item.kind} · {item.version}</div></div><span class="pill">{item.status}</span></li>{/each}</ul>{:else}<p>None recorded.</p>{/if}</section>
        <section class="card stack"><h2>Module permissions</h2>{#if result.modulePermissions.length}<ul class="list">{#each result.modulePermissions as item}<li class="list-row"><div><strong>{item.moduleId}</strong><div class="small muted">{item.permission} · {item.policyMode}</div></div><span class="pill">{item.state}</span></li>{/each}</ul>{:else}<p>None recorded.</p>{/if}<p class="small muted">These are per-installation decisions. This page does not override them.</p></section>
        <section class="card stack"><h2>Other access</h2><h3>Publisher ownership</h3>{#each result.publisherOwnership as item}<p>{item.publisherId} · {item.ownerType}</p>{:else}<p>None.</p>{/each}<h3>Organisations</h3>{#each result.organisations as item}<p>{item.displayName} · {item.role} · {item.state}</p>{:else}<p>None.</p>{/each}<h3>Entitlements</h3>{#each result.entitlements as item}<p>{item.productId} · {item.state} · {item.capabilities.join(", ")}</p>{:else}<p>None.</p>{/each}</section>
      </div>
    {/if}
  {/if}
</div>
