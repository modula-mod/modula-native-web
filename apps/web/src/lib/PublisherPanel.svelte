<script lang="ts">
  import { onMount } from "svelte";
  import { kinds, readProductManifest, repositoryName, type SourceRelease } from "./package-intake";
  import { session } from "./session.svelte";
  import { link } from "./studio.svelte";

  type Product = { description: string; productId: string; publisherId: string; displayName: string; state: string; visibility: string; ownerAccountId: string | null };
  type Board = { products: Product[]; profile: {status: string} | null; programme: {state: string} | null };
  type Grant = {publisherId: string; state: string; grantKind: string; firstPartyAuthorized: boolean; validFrom: string; validUntil: string; closedAt: string | null};
  type Source = { source_connection_id: string; product_id: string; repository: string; state: string; default_branch: string; signing_verified_at: string | null; signing_challenge?: string | null };
  type ProductDetail = { product: Product; sources: Source[] };
  type OwnPublisher = { publisherId: string; status: string; verificationStatus: string; trustLevel: string; displayName: string; namespaces: { namespace: string; verified: boolean }[] };
  type Job = { jobId: string; moduleId: string; state: string; releaseTag: string; sourceRepository: string; sourceCommit: string | null; artifactSha256: string | null; validation: { passed: boolean }; signature: { state: string }; signing: { approval: { sha256: string } | null; receipt: { provider: string; identityId: string; statementSha256: string; verifiedAt: string } | null }; permissionDelta: { reviewRequired?: boolean } | null; actions: { canValidate: boolean; canRequestSigning: boolean; canPublish: boolean; canCancel: boolean; canResume: boolean }; error: { code: string; message: string } | null; logSummary: { message: string; at: string; level: string }[] };

  let busy = $state(false);
  let error = $state("");
  let notice = $state("");
  let board = $state<Board | null>(null);
  let ownPublishers = $state<OwnPublisher[]>([]);
  let grants = $state<Grant[] | null>(null);
  let newPublisherId = $state("");
  let productId = $state("");
  let listingName = $state("");
  let description = $state("");
  let imported = $state<ReturnType<typeof readProductManifest> | null>(null);
  let releases = $state<SourceRelease[] | null>(null);
  let newProductId = $state("");
  let newProductName = $state("");
  let newProductKind = $state("module");
  let newProductVisibility = $state("PRIVATE");
  let detail = $state<ProductDetail | null>(null);
  let repository = $state("");
  let defaultBranch = $state("main");
  let sourceProof = $state<{ productId: string; sourceConnectionId: string; challenge: string } | null>(null);
  let governanceAction = $state("ACTIVATE");
  let governanceReason = $state("");
  let recipientAccountId = $state("");
  let transferRequestId = $state("");
  let releaseRepository = $state("");
  let releaseTag = $state("");
  let jobId = $state("");
  let job = $state<Job | null>(null);
  let jobs = $state<Job[]>([]);
  let acknowledged = $state(false);

  // Snapshot for the builder. Only the server decides whether an action is allowed.
  let checks = $derived.by(() => {
    const rows: string[] = [];
    if (!board) return rows;
    if (board.profile?.status !== "ACTIVE") rows.push("Create or activate your developer profile.");
    if (board.programme?.state !== "ACTIVE") rows.push("Enrol and wait for an operator to activate your Builder Programme membership.");
    if (!detail) {
      rows.push("Create or select a product to check its publisher, repository and grant.");
      return rows;
    }
    const p = detail.product;
    const owner = ownPublishers.find(entry => entry.publisherId === p.publisherId);
    if (!owner || owner.status !== "verified" || owner.verificationStatus !== "verified")
      rows.push("Ask an operator to check your publisher link and verification.");
    const namespace = p.productId.split(".").slice(0, 2).join(".");
    if (!owner?.namespaces.some(n => n.verified && n.namespace === namespace))
      rows.push("Get the " + namespace + " namespace verified for this publisher.");
    if (p.state !== "ACTIVE") rows.push("Submit an activation request for this product and wait for a separate decision.");
    const requested = job?.moduleId === p.productId ? job.sourceRepository : releaseRepository;
    const repo = (value: string) => {
      try { return repositoryName(value).toLowerCase(); } catch { return ""; }
    };
    if (!detail.sources.some(source => source.state === "ACTIVE" && source.signing_verified_at &&
        repo(requested) && repo(source.repository) === repo(requested)))
      rows.push("Connect this GitHub repository and have its control proof verified.");
    const now = Date.now();
    const grant = grants?.find(entry => entry.publisherId === p.publisherId && entry.state === "ACTIVE" && !entry.closedAt &&
      Date.parse(entry.validFrom) <= now && Date.parse(entry.validUntil) > now &&
      entry.firstPartyAuthorized === (owner?.trustLevel === "firstParty"));
    if (!grants) rows.push("Grant history unavailable. Refresh before requesting a signature.");
    else if (!grant) rows.push("Ask another grantor for a current signing grant under " + p.publisherId + ".");
    else if (grant.grantKind === "PROBATIONARY") rows.push("This is a trial. Check your eligibility for publication separately.");
    if (job && job.moduleId !== p.productId) rows.push("This job is for another product. Select its product before comparing these checks.");
    return rows;
  });

  function message(caught: unknown) { return caught instanceof Error ? caught.message : "The operation failed."; }
  async function operation(work: () => Promise<void>) {
    if (busy) return;
    busy = true; error = ""; notice = "";
    try { await work(); } catch (caught) { error = message(caught); }
    finally { busy = false; }
  }
  async function loadBoard() {
    const [currentBoard, publishers, history] = await Promise.all([
      session.authedJson<Board>("/v1/developer/board"),
      session.authedJson<OwnPublisher[]>("/v1/developer/publishers"),
      session.authedJson<Grant[]>("/v1/developer/signing-grants").catch(() => null),
    ]);
    board = currentBoard; ownPublishers = publishers; grants = history;
    if (!newPublisherId && publishers.length) newPublisherId = publishers[0]!.publisherId;
    if (!productId && board.products.length) productId = board.products[0]!.productId;
    if (productId) await loadProduct();
  }
  async function refresh() { await operation(loadBoard); }
  onMount(() => { void refresh(); });
  async function importDetails(file?: File) {
    if (!file || busy) return;
    await operation(async () => {
      if (file.size > 512 * 1024) throw new Error("Select modula.product.json up to 512 KB.");
      const hint = readProductManifest(await file.text());
      if (!ownPublishers.some(owner => owner.publisherId === hint.publisher)) {
        throw new Error("This publisher is not linked to your account. Ask an operator to check ownership.");
      }
      const existing = board?.products.find(product => product.productId === hint.id);
      if (existing && existing.publisherId !== hint.publisher) throw new Error("Publisher mismatch. Check the product ID.");
      imported = hint;
      if (existing) {
        productId = hint.id;
        await loadProduct();
        notice = "Existing product selected. Check the source below.";
      } else {
        newPublisherId = hint.publisher;
        newProductId = hint.id;
        newProductKind = hint.kind;
        newProductName = hint.displayName;
        newProductVisibility = "PRIVATE";
        notice = "Review the proposed private draft. Nothing has been saved.";
      }
    });
  }
  async function loadReleases() {
    if (!productId) return;
    await operation(async () => {
      releases = null;
      releases = await session.authedJson<SourceRelease[]>("/v1/publisher/modules/" + encodeURIComponent(productId) + "/github-releases");
    });
  }
  function selectRelease(item: SourceRelease) {
    if (busy || !item.valid || item.draft || item.existingJobId) return;
    releaseRepository = item.repository;
    releaseTag = item.releaseTag;
    job = null; jobId = ""; acknowledged = false;
    notice = "Release details selected. Review the repository and tag, then create the job.";
  }
  async function createProduct(event: SubmitEvent) {
    event.preventDefault();
    await operation(async () => {
      await session.authedFetch("/v1/developer/products", { method: "POST", body: JSON.stringify({ productId: newProductId.trim(), publisherId: newPublisherId, kind: newProductKind, displayName: newProductName.trim(), visibility: newProductVisibility }) });
      productId = newProductId.trim().toLowerCase(); newProductId = ""; newProductName = "";
      await loadBoard(); notice = "Product created as a draft. Connect and verify its source, then request activation.";
    });
  }
  async function loadProduct() {
    if (productId !== detail?.product.productId) {
      releases = null; jobs = []; jobId = ""; job = null; acknowledged = false;
      repository = ""; releaseTag = ""; governanceReason = ""; recipientAccountId = "";
      governanceAction = "ACTIVATE";
    }
    sourceProof = null; releaseRepository = ""; detail = null;
    if (!productId) return;
    detail = await session.authedJson<ProductDetail>(`/v1/developer/products/${encodeURIComponent(productId)}`);
    listingName = detail.product.displayName;
    description = detail.product.description ?? "";
    const source = detail.sources.find(item => item.state === "ACTIVE") ?? detail.sources[0];
    if (source) releaseRepository = source.repository;
    if (imported?.id === productId && !detail.sources.some(s => s.repository.toLowerCase() === imported?.repository.toLowerCase())) {
      repository = imported.repository;
    }
  }
  async function selectProduct(value = productId) {
    if (busy) return;
    productId = value;
    await operation(loadProduct);
  }
  async function saveListing(event: SubmitEvent) {
    event.preventDefault();
    if (!detail || detail.product.productId !== productId) return;
    await operation(async () => {
      const updated = await session.authedFetch("/v1/developer/products/" + encodeURIComponent(productId), {
        method: "PATCH", body: JSON.stringify({ displayName: listingName.trim(), description: description.trim() }),
      }) as Product;
      if (detail) detail.product = updated;
      if (board) board.products = board.products.map(item => item.productId === updated.productId ? updated : item);
      notice = "Product listing saved.";
    });
  }
  function showProof(source: Source) {
    sourceProof = source.signing_challenge ? { productId, sourceConnectionId: source.source_connection_id, challenge: source.signing_challenge } : null;
  }
  async function addSource(event: SubmitEvent) {
    event.preventDefault();
    if (!productId) return;
    await operation(async () => {
      const source = await session.authedFetch(`/v1/developer/products/${encodeURIComponent(productId)}/sources`, { method: "POST", body: JSON.stringify({ provider: "github", repository: repositoryName(repository), defaultBranch: defaultBranch.trim() }) }) as Source;
      await loadProduct();
      showProof(source); notice = "Source connection created. Commit its control proof and ask another operator to verify it.";
    });
  }
  async function requestGovernance(event: SubmitEvent) {
    event.preventDefault();
    if (!productId) return;
    await operation(async () => {
      await session.authedFetch(`/v1/developer/products/${encodeURIComponent(productId)}/governance-requests`, { method: "POST", body: JSON.stringify({ action: governanceAction, reason: governanceReason.trim(), ...(governanceAction === "TRANSFER" ? { recipientAccountId: recipientAccountId.trim() } : {}) }) });
      governanceReason = ""; notice = "Product request submitted. Another operator must decide it.";
    });
  }
  async function acceptTransfer(event: SubmitEvent) {
    event.preventDefault();
    await operation(async () => {
      await session.authedFetch(`/v1/developer/product-transfers/${encodeURIComponent(transferRequestId.trim())}/accept`, { method: "POST", body: JSON.stringify({}) });
      transferRequestId = ""; notice = "Transfer accepted. Operator approval and source re-verification are still required.";
    });
  }
  async function loadJobs() {
    if (!productId) return;
    await operation(async () => { jobs = await session.authedJson<Job[]>(`/v1/publisher/modules/${encodeURIComponent(productId)}/release-jobs?limit=30`); });
  }
  async function createJob(event: SubmitEvent) {
    event.preventDefault();
    if (!productId) return;
    await operation(async () => {
      job = await session.authedFetch(`/v1/publisher/modules/${encodeURIComponent(productId)}/release-jobs`, { method: "POST", body: JSON.stringify({ sourceRepository: repositoryName(releaseRepository), releaseTag: releaseTag.trim() }) }) as Job;
      jobId = job.jobId; acknowledged = false; notice = "Release job created. Validate the immutable GitHub release next.";
    });
  }
  async function loadJob() {
    if (!jobId.trim() || busy) return;
    job = null; acknowledged = false;
    await operation(async () => {
      job = await session.authedJson<Job>(`/v1/publisher/release-jobs/${encodeURIComponent(jobId.trim())}`);
      acknowledged = false;
    });
  }
  async function changeJob(action: "cancel" | "resume") {
    if (!job || job.jobId !== jobId.trim()) return;
    const id = job.jobId;
    if (!window.confirm("Confirm " + action + " for " + job.moduleId + " · " + job.releaseTag + "?")) return;
    await operation(async () => {
      job = await session.authedFetch("/v1/publisher/release-jobs/" + encodeURIComponent(id) + "/" + action, {
        method: "POST", body: JSON.stringify({}),
      }) as Job;
      acknowledged = false;
      notice = action === "cancel" ? "Job cancelled." : "Job resumed. Refresh to see the latest state.";
    });
  }
  async function runJobAction(action: "validate" | "sign" | "publish") {
    if (!job || job.jobId !== jobId.trim() || (action !== "validate" && !acknowledged)) return;
    await operation(async () => {
      const body = action === "validate" ? {} : { permissionChangeAcknowledged: acknowledged };
      job = await session.authedFetch(`/v1/publisher/release-jobs/${encodeURIComponent(job!.jobId)}/${action}`, { method: "POST", body: JSON.stringify(body) }) as Job;
      acknowledged = false;
      notice = action === "validate" ? "Validation queued. Refresh for the result." : action === "sign" ? "Vault-backed signing requested. Refresh for the independent verification receipt." : "Publication queued. Refresh for the registry result.";
    });
  }
</script>

<div class="row-between">
  <div class="row-wrap"><a href={link("programme")}>Developer profile and enrolment</a><a href="#release-jobs">Jump to release jobs</a></div>
  <button type="button" class="button-secondary" onclick={refresh} disabled={busy}>Refresh workspace</button>
</div>
{#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
{#if notice}<p class="banner banner-success" role="status">{notice}</p>{/if}

<section class="card stack" aria-label="Products and sources">
  <h2>Products and source control</h2>
  <p>Create a draft under a publisher you own. A GitHub source needs a committed control proof and an independent verification before signing.</p>
  <div class="field">
    <label for="import-product">Fill from modula.product.json (optional)</label>
    <input id="import-product" type="file" accept=".json,application/json" disabled={busy || !board}
      onchange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        void importDetails(file);
      }} />
    <p>Read the manifest in this tab, or enter details below. Review the draft before saving. Repository verification and release approval happen separately.</p>
    {#if imported}<p role="status">Last import · {imported.id} · {imported.version} · {imported.repository}</p>{/if}
  </div>
  <form class="workbench-form-grid" onsubmit={createProduct}>
    <div class="field"><label for="new-publisher-id">Publisher</label><select id="new-publisher-id" bind:value={newPublisherId} required>{#each ownPublishers as publisher (publisher.publisherId)}<option value={publisher.publisherId}>{publisher.displayName} · {publisher.publisherId}</option>{/each}</select></div>
    <div class="field"><label for="new-product-id">Product ID</label><input id="new-product-id" bind:value={newProductId} placeholder="digital.modula.example" required /></div>
    <div class="field"><label for="new-product-name">Display name</label><input id="new-product-name" bind:value={newProductName} required /></div>
    <div class="field"><label for="new-product-kind">Kind</label><select id="new-product-kind" bind:value={newProductKind}>{#each Object.entries(kinds) as [kind, label]}<option value={kind}>{label}</option>{/each}</select></div>
    <div class="field"><label for="new-product-visibility">Visibility</label><select id="new-product-visibility" bind:value={newProductVisibility}><option value="PRIVATE">Private</option><option value="INTERNAL">Internal</option><option value="UNLISTED">Unlisted</option><option value="BETA">Beta</option><option value="PUBLIC">Public</option></select></div>
    <button type="submit" class="button-secondary" disabled={busy || !newPublisherId || !newProductId.trim() || !newProductName.trim()}>Create draft product</button>
  </form>
  {#if ownPublishers.length === 0}<p class="small muted">No publisher is linked yet. <a href={link("programme")}>Register a publisher</a> or ask an operator to check ownership.</p>{/if}
  {#if board?.products.length}
    <div class="row-wrap"><div class="field field-compact"><label for="product-select">Selected product</label><select id="product-select" value={productId} disabled={busy} onchange={event => selectProduct(event.currentTarget.value)}>{#each board.products as product (product.productId)}<option value={product.productId}>{product.displayName} · {product.state}</option>{/each}</select></div><button type="button" class="button-secondary" onclick={() => selectProduct()} disabled={busy}>Reload product</button></div>
  {/if}
  {#if detail}
    <p class="small muted">{detail.product.productId} · {detail.product.state} · {detail.product.visibility}</p>
    <details>
      <summary>Edit product listing</summary>
      <form class="stack" onsubmit={saveListing}>
        <div class="field"><label for="listing-name">Display name</label><input id="listing-name" bind:value={listingName} required maxlength="120"/></div>
        <div class="field"><label for="listing-description">Description</label><textarea id="listing-description" bind:value={description} maxlength="2000"></textarea></div>
        <button class="button-secondary" disabled={busy || !listingName.trim()}>Save listing</button>
      </form>
    </details>
    {#if detail.sources.length}<ul class="list">{#each detail.sources as source (source.source_connection_id)}<li class="list-row"><div><strong>{source.repository}</strong><div class="small muted">{source.source_connection_id} · {source.state} · {source.signing_verified_at ? "verified for signing" : "proof pending"}</div></div>
        {#if source.state === "ACTIVE" && !source.signing_verified_at && source.signing_challenge}
          <button type="button" class="button-secondary" onclick={() => showProof(source)}>Show proof</button>
        {/if}
      </li>{/each}</ul>{/if}
    <form class="workbench-form-grid" onsubmit={addSource}><div class="field"><label for="source-repo">GitHub repository</label><input id="source-repo" bind:value={repository} placeholder="owner/repository" required /></div><div class="field"><label for="source-branch">Default branch</label><input id="source-branch" bind:value={defaultBranch} required /></div><button type="submit" class="button-secondary" disabled={busy || !repository.trim()}>Connect source</button></form>
    {#if sourceProof}<div class="banner banner-notice"><strong>Commit the control proof</strong><p>At <code>.well-known/modula-signing-source.json</code> on the selected branch, commit these exact fields, then ask a different operator to verify the source.</p><pre>{JSON.stringify(sourceProof, null, 2)}</pre></div>{/if}
    <form class="workbench-form-grid" onsubmit={requestGovernance}><div class="field"><label for="product-action">Product request</label><select id="product-action" bind:value={governanceAction}><option value="ACTIVATE">Activate</option><option value="SUSPEND">Suspend</option><option value="TRANSFER">Transfer ownership</option></select></div>{#if governanceAction === "TRANSFER"}<div class="field"><label for="recipient-account">Recipient account ID</label><input id="recipient-account" bind:value={recipientAccountId} required /></div>{/if}<div class="field wide-field"><label for="product-reason">Public reason</label><textarea id="product-reason" bind:value={governanceReason} minlength="8" maxlength="1000" required></textarea></div><button type="submit" class="button-secondary" disabled={busy || governanceReason.trim().length < 8}>Submit owner request</button></form>
  {/if}
  <form class="row-wrap" onsubmit={acceptTransfer}><div class="field field-compact"><label for="transfer-id">Transfer request ID to accept</label><input id="transfer-id" bind:value={transferRequestId} required /></div><button type="submit" class="button-secondary" disabled={busy || !transferRequestId.trim()}>Accept transfer</button></form>
</section>

<section class="card stack" id="release-jobs" aria-label="Release jobs">
  <h2>Release jobs</h2>
  {#if board}
    <details open class="workbench-detail">
      <summary>Before signing · {productId || "No selected product"}</summary>
      {#if checks.length}
        <ul>{#each checks as check}<li>{check}</li>{/each}</ul>
      {:else}
        <p>Profile, membership, publisher, source, product and grant checks look current. The server rechecks ownership, eligibility and approval for this exact release.</p>
      {/if}
      <p class="small muted">Refresh the workspace after changes. Your own build needs a different approver. A published version also needs a verified receipt.</p>
      <div class="row-wrap"><a href={link("programme")}>Check membership and grants</a><a href={link("packages")}>Check release files</a>
        {#if session.snapshot.account?.primaryHandle?.toLowerCase() === "modula.digital"}<a href={link("recovery")}>Vault recovery</a>{/if}
      </div>
    </details>
  {/if}
  <p>Submit an immutable GitHub release, validate its bytes, obtain independent approval, then request the Vault runner and publication. A grant and all product checks are still required.</p>
  {#if productId}
    <div class="row-wrap">
      <button type="button" class="button-secondary" onclick={loadReleases} disabled={busy}>Find GitHub releases</button>
      <button type="button" class="button-secondary" onclick={loadJobs} disabled={busy}>Load jobs for {productId}</button>
    </div>
    {#if releases}
      <ul class="list" aria-label="GitHub releases">
        {#each releases as item}
          <li class="list-row">
            <div class="min-width-zero">
              <strong>{item.releaseTag}</strong> · {item.draft ? "Draft" : item.prerelease ? "Pre-release" : "Release"}
              <div class="small muted">{item.repository} · {item.packageAssetName ?? "Package missing"}</div>
              {#if item.invalidReason}<div class="small muted">{item.invalidReason}</div>{/if}
            </div>
            {#if item.existingJobId}
              <button type="button" class="button-secondary" disabled={busy} onclick={() => { jobId = item.existingJobId!; void loadJob(); }}>Open job</button>
            {:else if item.valid && !item.draft}
              <button type="button" class="button-secondary" disabled={busy} onclick={() => selectRelease(item)}>Use release</button>
            {/if}
          </li>
        {:else}
          <li>No releases found. Check the connected repository and GitHub release assets.</li>
        {/each}
      </ul>
      <p class="small muted">This list checks for package and provenance files. Validate a release job to verify their contents before review.</p>
    {/if}
    {#if jobs.length}<ul class="list">{#each jobs as item (item.jobId)}<li class="list-row"><div><strong>{item.releaseTag}</strong><div class="small muted">{item.state} · {item.jobId}</div></div><button type="button" class="button-secondary" onclick={() => { jobId = item.jobId; void loadJob(); }} disabled={busy}>Open</button></li>{/each}</ul>{/if}
    <form class="workbench-form-grid" onsubmit={createJob}><div class="field"><label for="release-repository">Registered GitHub repository</label><input id="release-repository" bind:value={releaseRepository} required /></div><div class="field"><label for="release-tag">Immutable release tag</label><input id="release-tag" bind:value={releaseTag} required /></div><button type="submit" class="button-secondary" disabled={busy || !releaseRepository.trim() || !releaseTag.trim()}>Create release job</button></form>
  {/if}
  <div class="row-wrap"><div class="field field-compact"><label for="job-id-input">Job ID</label><input id="job-id-input" bind:value={jobId} disabled={busy} oninput={() => { job = null; acknowledged = false; }} placeholder="prj_…" /></div><button type="button" class="button-secondary" onclick={loadJob} disabled={busy || !jobId.trim()}>Refresh job</button></div>
  {#if job}
    <div class="workbench-detail"><div class="row-between"><h3>{job.moduleId} · {job.releaseTag}</h3><span class="pill">{job.state}</span></div><dl class="kv"><dt>Repository</dt><dd>{job.sourceRepository}</dd><dt>Source commit</dt><dd><code>{job.sourceCommit ?? "Pending"}</code></dd><dt>Artifact SHA-256</dt><dd><code>{job.artifactSha256 ?? "Pending"}</code></dd><dt>Validation</dt><dd>{job.validation.passed ? "Passed" : "Pending or failed"}</dd><dt>Signature</dt><dd>{job.signature.state}</dd><dt>Approval</dt><dd><code>{job.signing.approval?.sha256 ?? "Pending independent review"}</code></dd></dl>
      {#if job.signing.receipt}<p class="banner banner-success">Verified receipt: {job.signing.receipt.provider} · {job.signing.receipt.identityId} · <code>{job.signing.receipt.statementSha256}</code></p>{/if}
      {#if job.error}<p class="banner banner-error" role="alert">{job.error.code}: {job.error.message}</p>{/if}
      {#if job.logSummary.length}<details><summary>Recent job events</summary><ul class="list">{#each job.logSummary as entry}<li class="list-row"><span>{entry.message}</span><small>{new Date(entry.at).toLocaleString()}</small></li>{/each}</ul></details>{/if}
      <div class="row-wrap">
        {#if job.actions.canCancel}<button type="button" class="button-secondary danger" disabled={busy} onclick={() => changeJob("cancel")}>Cancel job</button>{/if}
        {#if job.actions.canResume}<button type="button" class="button-secondary" disabled={busy} onclick={() => changeJob("resume")}>Resume job</button>{/if}
      </div>
      {#if job.actions.canValidate}<button type="button" class="button-secondary" onclick={() => runJobAction("validate")} disabled={busy}>Validate release</button>{/if}
      {#if job.actions.canRequestSigning || job.actions.canPublish}
        <label class="check-row"><input type="checkbox" bind:checked={acknowledged} /> I reviewed this exact release, its permission changes and the action below.</label>
        <div class="grant-actions">{#if job.actions.canRequestSigning}<button type="button" class="button-primary button-inline" onclick={() => runJobAction("sign")} disabled={busy || !acknowledged}>Request online signature</button>{/if}{#if job.actions.canPublish}<button type="button" class="button-primary button-inline" onclick={() => runJobAction("publish")} disabled={busy || !acknowledged}>Request publication</button>{/if}</div>
      {/if}
    </div>
  {/if}
</section>
