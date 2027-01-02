<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/state";
  import { signingSite, links, link } from "../../lib/studio.svelte";
  import SigningWelcome from "../../lib/SigningWelcome.svelte";
  import SigningOverview from "../../lib/SigningOverview.svelte";
  import InstallCodes from "../../lib/InstallCodes.svelte";
  import SigningPackages from "../../lib/SigningPackages.svelte";
  import SigningRecovery from "../../lib/SigningRecovery.svelte";
  import ConfirmIdentity from "../../lib/ConfirmIdentity.svelte";
  import { session } from "../../lib/session.svelte";
  import OperatorPanel from "../../lib/OperatorPanel.svelte";
  import BuilderProgramme from "../../lib/BuilderProgramme.svelte";
  import PublisherPanel from "../../lib/PublisherPanel.svelte";

  type Grant = {
    grant_id: string;
    publisher_id: string;
    account_id: string;
    state: string;
    first_party_authorized: boolean;
    grant_kind: string;
    closed_at: string | null;
    valid_until: string;
    created_at: string;
  };
  type GrantEvent = { event_id: string; grant_id: string; event_type: string; actor_account_id: string; occurred_at: string };
  type GrantHistory = { grants: Grant[]; events: GrantEvent[] };
  type Candidate = {
    job_id: string;
    publisher_id: string;
    module_id: string;
    created_by_account_id: string;
    source_repository: string;
    release_tag: string;
    source_commit: string | null;
    artifact_sha256: string | null;
    state: string;
    approval_candidate_sha256: string | null;
    approval_candidate_facts: unknown;
    permission_delta: unknown;
    approval_sha256: string | null;
    approved_by_account_id: string | null;
  };
  type Enrollment = {
    challengeId: string;
    qrCodeDataUrl: string;
    secretPreview: string;
  };
  type EnrollmentVerified = { recoveryCodes: { codes: string[] } | string[] };

  let snapshot = $derived(session.snapshot);
  let handle = $derived(snapshot.account?.primaryHandle?.toLowerCase() ?? "");
  let isGrantor = $derived(handle === "modula.digital" || handle === "muse");
  let isApprover = $derived(handle === "nicola" || handle === "modula.digital");
  let active = $derived(links(handle).find(item => item.id !== "accounts" &&
    browser && item.id === page.url.searchParams.get("tab")) ?? links(handle)[0]!);
  let activeTab = $derived(active.id);
  let filter = $state("");
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");
  let totpCode = $state("");
  let enrollmentCode = $state("");
  let enrollment = $state<Enrollment | null>(null);
  let recoveryCodes = $state<string[]>([]);
  let publisherId = $state("modula");
  let granteeAccountId = $state("");
  let firstPartyAuthorized = $state(false);
  let probationary = $state(false);
  let reason = $state("");
  let history = $state<GrantHistory | null>(null);
  let jobId = $state("");
  let evidenceReference = $state("");
  let invalidationReason = $state("");
  let invalidationConfirmed = $state(false);
  let candidate = $state<Candidate | null>(null);
  let reviewed = $state(false);

  $effect(() => {
    const current = activeTab;
    if (current !== "security") {
      enrollment = null;
      enrollmentCode = "";
      recoveryCodes = [];
      totpCode = "";
    }
    error = ""; notice = "";
  });

  $effect(() => {
    if (snapshot.status !== "signed-in") {
      enrollment = null;
      recoveryCodes = [];
      totpCode = "";
      enrollmentCode = "";
      candidate = null;
      history = null;
    }
  });

  function message(caught: unknown): string {
    return caught instanceof Error ? caught.message : "The request could not be completed.";
  }

  async function operation(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = "";
    notice = "";
    try { await work(); }
    catch (caught) { error = message(caught); }
    finally { busy = false; }
  }

  async function enrollTotp() {
    await operation(async () => {
      enrollment = await session.authedFetch("/v1/auth/totp/enroll", {
        method: "POST", body: JSON.stringify({ label: "Signing administration" }),
      }) as Enrollment;
      recoveryCodes = [];
    });
  }

  async function verifyEnrollment(event: SubmitEvent) {
    event.preventDefault();
    if (!enrollment) return;
    await operation(async () => {
      const code = enrollmentCode.trim();
      enrollmentCode = "";
      const result = await session.authedFetch("/v1/auth/totp/verify", {
        method: "POST", body: JSON.stringify({ challengeId: enrollment?.challengeId, code }),
      }) as EnrollmentVerified;
      enrollment = null;
      recoveryCodes = Array.isArray(result.recoveryCodes) ? result.recoveryCodes : result.recoveryCodes.codes;
      notice = "Authenticator enabled. Save the recovery codes now. They are shown once.";
    });
  }

  async function stepUp(event: SubmitEvent) {
    event.preventDefault();
    await operation(async () => {
      const code = totpCode.trim();
      totpCode = "";
      await session.authedFetch("/v1/auth/step-up/totp", {
        method: "POST", body: JSON.stringify({ code }),
      });
      notice = "Strong authentication confirmed for the next 15 minutes.";
    });
  }

  async function loadGrants() {
    await operation(async () => {
      history = await session.authedJson<GrantHistory>(`/v1/admin/signing/grants?publisherId=${encodeURIComponent(publisherId.trim())}`);
    });
  }

  async function issueGrant(event: SubmitEvent) {
    event.preventDefault();
    await operation(async () => {
      await session.authedFetch("/v1/admin/signing/grants", {
        method: "POST",
        body: JSON.stringify({
          publisherId: publisherId.trim(), accountId: granteeAccountId.trim(),
          firstPartyAuthorized, probationary, reason: reason.trim(),
        }),
      });
      reason = "";
      granteeAccountId = "";
      history = await session.authedJson<GrantHistory>(`/v1/admin/signing/grants?publisherId=${encodeURIComponent(publisherId.trim())}`);
      notice = "The bounded grant episode was recorded.";
    });
  }

  async function transitionGrant(grant: Grant, action: "suspend" | "resume" | "revoke") {
    if (action === "revoke" && !window.confirm("Permanently revoke grant " + grant.grant_id + " for " + grant.account_id + "?")) return;
    const why = reason.trim();
    if (why.length < 8) { error = "Enter a public reason of at least eight characters."; return; }
    await operation(async () => {
      await session.authedFetch(`/v1/admin/signing/grants/${encodeURIComponent(grant.grant_id)}/${action}`, {
        method: "POST", body: JSON.stringify({ reason: why }),
      });
      reason = "";
      history = await session.authedJson<GrantHistory>(`/v1/admin/signing/grants?publisherId=${encodeURIComponent(publisherId.trim())}`);
      notice = `Grant ${action} recorded.`;
    });
  }

  async function loadCandidate(event: SubmitEvent) {
    event.preventDefault();
    await operation(async () => {
      candidate = await session.authedJson<Candidate>(`/v1/admin/signing/approval-candidates/${encodeURIComponent(jobId.trim())}`);
      reviewed = false;
      invalidationConfirmed = false;
    });
  }

  async function approve(event: SubmitEvent) {
    event.preventDefault();
    if (candidate?.job_id !== jobId.trim() || !candidate?.approval_candidate_sha256 || !reviewed || candidate.state !== "awaiting_approval") return;
    await operation(async () => {
      await session.authedFetch(`/v1/admin/signing/approval-candidates/${encodeURIComponent(candidate!.job_id)}/approve`, {
        method: "POST",
        body: JSON.stringify({ candidateSha256: candidate?.approval_candidate_sha256, evidenceReference: evidenceReference.trim() }),
      });
      notice = "The exact release candidate was approved and audited.";
      candidate = await session.authedJson<Candidate>(`/v1/admin/signing/approval-candidates/${encodeURIComponent(jobId.trim())}`);
      reviewed = false;
    });
  }

  async function invalidateApproval(event: SubmitEvent) {
    event.preventDefault();
    if (candidate?.job_id !== jobId.trim() || !candidate?.approval_sha256 || candidate.state !== "ready_for_signing" || !invalidationConfirmed || invalidationReason.trim().length < 8) return;
    await operation(async () => {
      await session.authedFetch(`/v1/admin/signing/approval-candidates/${encodeURIComponent(candidate!.job_id)}/invalidate`, {
        method: "POST", body: JSON.stringify({ reason: invalidationReason.trim() }),
      });
      notice = "Approval invalidated and audited. The builder must validate the release again before a new exact review.";
      candidate = await session.authedJson<Candidate>(`/v1/admin/signing/approval-candidates/${encodeURIComponent(jobId.trim())}`);
      invalidationReason = "";
      invalidationConfirmed = false;
      reviewed = false;
    });
  }
</script>

<svelte:head><title>{snapshot.status === "signed-in" ? active.label + " · " : ""}Modula Signing</title></svelte:head>

{#if snapshot.status === "restoring"}
  <p role="status">Restoring your session…</p>
{:else if snapshot.status !== "signed-in"}
  {#if signingSite}<SigningWelcome embedded programme={activeTab === "programme"} />
  {:else}<section class="card stack"><h1>Modula Signing</h1><a class="button-secondary" href="/sign-in">Sign in</a></section>{/if}
{:else}
  <div class="workbench stack">
    <header class="workbench-heading">
      <h1>{active.label}</h1>
      <p class="subtitle">{active.hint}</p>
    </header>
    {#if !signingSite}
      <nav class="workbench-tabs" aria-label="Signing sections">
        {#each links(handle) as item}<a href={link(item.id)}>{item.label}</a>{/each}
        <a href="/signing/guide">Guide</a>
      </nav>
    {/if}
    {#if ["builders", "grants", "approval"].includes(activeTab)}
      <ConfirmIdentity onconfirmed={() => (error = "")} />
    {/if}
    {#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
    {#if notice}<p class="banner banner-success" role="status">{notice}</p>{/if}
    {#if activeTab === "overview"}<SigningOverview {handle} />{/if}
    {#if handle === "modula.digital" && (activeTab === "overview" || activeTab === "builders")}
      <section class="card stack" aria-label="Identity verification">
        <h2>Identity verification</h2>
        <p>Review applicant statements and decision history. Sign in separately and confirm decisions with your authenticator.</p>
        <a class="button-secondary" href="https://verify.modula.digital/" target="_blank" rel="noopener noreferrer">Open verification review</a>
      </section>
    {/if}
    {#if activeTab === "recovery" && handle === "modula.digital"}<SigningRecovery />{/if}
    {#if activeTab === "packages"}<SigningPackages />{/if}
    {#if activeTab === "codes"}<InstallCodes />{/if}
    {#if activeTab === "builders" && isGrantor}<OperatorPanel accountId={snapshot.account?.accountId ?? ""} />{/if}
    {#if activeTab === "publishing"}<PublisherPanel />{/if}
    {#if activeTab === "programme"}<BuilderProgramme {handle} />{/if}

    {#if activeTab === "security"}<section class="card stack" aria-label="Strong authentication">
      <h2>Strong authentication</h2>
      <p>Confirm with your own authenticator before any grant or approval. No code is stored by this page.</p>
      <form class="row-wrap" onsubmit={stepUp}>
        <div class="field field-compact"><label for="totp-code">Authenticator code</label><input id="totp-code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" bind:value={totpCode} /></div>
        <button type="submit" class="button-secondary" disabled={busy || totpCode.trim().length < 6}>Confirm</button>
      </form>
      <details>
        <summary>Set up an authenticator</summary>
        <p>Start only on a device you control. The setup secret and recovery codes are shown once.</p>
        <button type="button" class="button-secondary" onclick={enrollTotp} disabled={busy}>Start setup</button>
        {#if enrollment}
          <div class="stack setup-secret">
            <img src={enrollment.qrCodeDataUrl} alt="Authenticator setup QR code" width="180" height="180" />
            <p>Setup key preview: <code>{enrollment.secretPreview}</code>. Scan the QR code to complete setup.</p>
            <form class="row-wrap" onsubmit={verifyEnrollment}>
              <div class="field field-compact"><label for="enrollment-code">Code from authenticator</label><input id="enrollment-code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" bind:value={enrollmentCode} /></div>
              <button type="submit" class="button-secondary" disabled={busy || enrollmentCode.trim().length < 6}>Enable</button>
            </form>
          </div>
        {/if}
        {#if recoveryCodes.length}
          <div class="banner banner-notice">
            <strong>Save these recovery codes now.</strong>
            <ul>{#each recoveryCodes as code}<li><code>{code}</code></li>{/each}</ul>
            <button type="button" class="button-secondary" onclick={() => (recoveryCodes = [])}>I have saved them</button>
          </div>
        {/if}
      </details>
    </section>{/if}

    {#if activeTab === "grants" && isGrantor}
      <section class="card stack" aria-label="Signing grants">
        <h2>Publisher grants</h2>
        <p>A grant covers one publisher. Each release still requires an active product, verified source and namespace, separate approval, and a live key identity.</p>
        <div class="field"><label for="publisher-id">Publisher ID</label><input id="publisher-id" bind:value={publisherId} disabled={busy} oninput={() => { history = null; filter = ""; }} /></div>
        <button type="button" class="button-secondary" onclick={loadGrants} disabled={busy || !publisherId.trim()}>Load grant history</button>
        <form class="stack" onsubmit={issueGrant}>
          <div class="field"><label for="grantee-id">Grantee account ID</label><input id="grantee-id" bind:value={granteeAccountId} required /></div>
          <label class="check-row"><input type="checkbox" bind:checked={firstPartyAuthorized} /> Explicit first-party authority</label>
          <label class="check-row"><input type="checkbox" bind:checked={probationary} /> First 30-day probationary grant</label>
          <div class="field"><label for="grant-reason">Public audit reason</label><textarea id="grant-reason" bind:value={reason} minlength="8" maxlength="1000" required></textarea></div>
          <button type="submit" class="button-primary" disabled={busy || !publisherId.trim() || !granteeAccountId.trim() || reason.trim().length < 8}>Issue bounded grant</button>
        </form>
        {#if history}
          <h3>Grant history</h3>
          <div class="field"><label for="grant-search">Filter by account, grant ID or state</label><input id="grant-search" type="search" bind:value={filter} /></div>
          {#if history.grants.length === 0}<p>No grant episodes for this publisher.</p>{/if}
          <ul class="list">
            {#each history.grants.filter(g => [g.account_id, g.grant_id, g.closed_at ? "closed" : g.state].join(" ").toLowerCase().includes(filter.trim().toLowerCase())) as grant (grant.grant_id)}
              <li class="list-row grant-row">
                <div><strong>{grant.account_id}</strong><div class="small muted">{grant.grant_id} · expires {new Date(grant.valid_until).toLocaleString()}</div><div class="small muted">{grant.first_party_authorized ? "First-party" : "Publisher"}{grant.grant_kind === "PROBATIONARY" ? " · probationary" : ""}</div></div>
                <div class="grant-actions"><span class="pill">{grant.closed_at ? "CLOSED" : grant.state}</span>
                {#if !grant.closed_at && new Date(grant.valid_until).getTime() > Date.now() && snapshot.account?.accountId !== grant.account_id}
                {#if grant.state === "ACTIVE"}<button type="button" class="button-secondary" onclick={() => transitionGrant(grant, "suspend")} disabled={busy}>Suspend</button>{/if}{#if grant.state === "SUSPENDED"}<button type="button" class="button-secondary" onclick={() => transitionGrant(grant, "resume")} disabled={busy}>Resume</button>{/if}{#if grant.state === "ACTIVE" || grant.state === "SUSPENDED"}<button type="button" class="button-secondary" onclick={() => transitionGrant(grant, "revoke")} disabled={busy}>Revoke</button>{/if}{/if}</div>
              </li>
            {/each}
          </ul>
          <h3>Audit history</h3>
          <ul class="list">{#each history.events as event (event.event_id)}<li class="list-row"><span>{event.event_type} · {event.grant_id}</span><small>{new Date(event.occurred_at).toLocaleString()}</small></li>{/each}</ul>
        {/if}
      </section>
    {/if}

    {#if activeTab === "approval" && isApprover}
      <section class="card stack" aria-label="Release approval">
        <h2>Exact release review</h2>
        <p>Review the exact candidate facts and digest before approving. You cannot approve a release you created or requested. A founder who issued the grant may approve only a Modula first-party candidate through the dedicated approval principal.</p>
        <form class="row-wrap" onsubmit={loadCandidate}>
          <div class="field field-compact"><label for="job-id">Release job ID</label><input id="job-id" bind:value={jobId} disabled={busy} oninput={() => { candidate = null; reviewed = false; evidenceReference = ""; invalidationConfirmed = false; invalidationReason = ""; }} required /></div>
          <button type="submit" class="button-secondary" disabled={busy || !jobId.trim()}>Load candidate</button>
        </form>
        {#if candidate}
          <dl class="kv"><dt>State</dt><dd>{candidate.state}</dd><dt>Product</dt><dd>{candidate.module_id}</dd><dt>Repository</dt><dd>{candidate.source_repository}</dd><dt>Tag</dt><dd>{candidate.release_tag}</dd><dt>Source commit</dt><dd><code>{candidate.source_commit ?? "Pending"}</code></dd><dt>Artifact SHA-256</dt><dd><code>{candidate.artifact_sha256 ?? "Pending"}</code></dd><dt>Approval SHA-256</dt><dd><code>{candidate.approval_candidate_sha256 ?? "Pending"}</code></dd></dl>
          <details><summary>Exact candidate facts and permission delta</summary><pre>{JSON.stringify({ facts: candidate.approval_candidate_facts, permissionDelta: candidate.permission_delta }, null, 2)}</pre></details>
          {#if candidate.state === "awaiting_approval" && candidate.approval_candidate_sha256}
            <form class="stack" onsubmit={approve}>
              <div class="field"><label for="evidence-reference">Review evidence reference</label><input id="evidence-reference" bind:value={evidenceReference} placeholder="review:ticket-or-record" required /></div>
              <label class="check-row"><input type="checkbox" bind:checked={reviewed} /> I independently reviewed these exact candidate facts and digest.</label>
              <button type="submit" class="button-primary" disabled={busy || !reviewed || evidenceReference.trim().length < 3}>Approve exact candidate</button>
            </form>
          {/if}
          {#if candidate.state === "ready_for_signing" && candidate.approval_sha256}
            <form class="stack" onsubmit={invalidateApproval}>
              <p>To replace an older approval, invalidate it first. The builder must validate the same release again and return for a fresh exact review.</p>
              <div class="field"><label for="approval-invalidation-reason">Public audit reason</label><textarea id="approval-invalidation-reason" bind:value={invalidationReason} minlength="8" maxlength="500" required></textarea></div>
              <label class="check-row"><input type="checkbox" bind:checked={invalidationConfirmed} /> I understand the current approval will stop signing until the builder revalidates.</label>
              <button type="submit" class="button-secondary" disabled={busy || !invalidationConfirmed || invalidationReason.trim().length < 8}>Invalidate approval</button>
            </form>
          {/if}
        {/if}
      </section>
    {/if}
  </div>
{/if}
