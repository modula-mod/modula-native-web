<script lang="ts">
  import ConfirmIdentity from "./ConfirmIdentity.svelte";
  import { tick } from "svelte";
  import { session } from "./session.svelte";
  import StudioDevice from "./StudioDevice.svelte";
  import { inspectPrepared, type Prepared, type Recipe } from "./studio-creator";
  import { repositoryName } from "./package-intake";
  import { link } from "./studio.svelte";

  type Owner = { publisherId: string; displayName: string; namespaces: { namespace: string; verified: boolean }[] };
  let { publishers, locked, setup, follow }: {
    publishers: Owner[]; locked: boolean;
    setup: (input: Recipe) => Promise<void>;
    follow: (id: string, jobId: string) => Promise<void>;
  } = $props();

  let publisher = $state("");
  let owner = $derived(publishers.find(item => item.publisherId === publisher) ?? publishers[0]);
  let title = $state("");
  let kind = $state<"module" | "panel">("module");
  let identifier = $state("");
  let version = $state("0.1.0-beta.1");
  let deviceTest = $state(false);
  let repository = $state("");
  let rows = $state("");
  let contact = $state("");
  let notes = $state("");
  let items = $derived(rows.split(/\r?\n/).map(row => row.trim()).filter(Boolean));
  let namespace = $derived(owner?.namespaces?.find(entry => entry.verified)?.namespace ?? "");
  let suggestion = $derived([namespace, title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")].filter(Boolean).join("."));
  let work = $state(false);
  let acknowledged = $state(false);
  let error = $state("");
  let review = $state.raw<{file: File; device: Awaited<ReturnType<typeof inspectPrepared>>["device"]; input: Recipe; actor: string; result: Prepared; beta: boolean} | null>(null);
  let busy = $derived(work || locked);

  function clear() { review = null; acknowledged = false; error = ""; }

  async function prepare(beta: boolean) {
    if (busy || !owner || (beta && (deviceTest || version.trim() === "0.0.0"))) return;
    clear();
    work = true;
    try {
      const actor = session.snapshot.account?.accountId;
      if (!actor) throw new Error("Sign in again.");
      const input: Recipe = { kind, productId: (identifier || suggestion).trim(), publisherId: owner.publisherId,
        title: title.trim(), version: deviceTest ? "0.0.0" : version.trim(), repository: repositoryName(repository), items,
        contact: deviceTest ? "" : contact.trim(), notes: deviceTest ? "" : notes.trim() };
      const result = await session.authedFetch("/v1/publisher/studio/prepare", {
        method: "POST", body: JSON.stringify({recipe: input, beta}),
      }) as Prepared;
      const { file, device } = await inspectPrepared(input, result, beta);
      if (actor !== session.snapshot.account?.accountId) return;
      review = {file, device, input, actor, result, beta};
      await tick();
      document.getElementById("studio-review")?.focus();
    } catch (e) { error = e instanceof Error ? e.message : "Could not check the package."; }
    finally { work = false; }
  }

  function download() {
    if (!review || review.actor !== session.snapshot.account?.accountId) return;
    const url = URL.createObjectURL(review.file);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = review.file.name; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function send() {
    const current = review;
    if (busy || !current?.beta || !current.result.reviewSha256 || !acknowledged ||
        current.actor !== session.snapshot.account?.accountId) return;
    acknowledged = false; work = true; error = "";
    try {
      const job = await session.authedFetch("/v1/publisher/studio/submit", {method: "POST", body: JSON.stringify({
        recipe: current.input, beta: true, reviewSha256: current.result.reviewSha256,
      })}) as {moduleId: string; jobId: string};
      if (current.actor !== session.snapshot.account?.accountId) return;
      if (!job.jobId || job.moduleId !== current.input.productId) throw new Error("Check release history before trying again.");
      clear();
      await follow(job.moduleId, job.jobId);
    } catch (e) { error = e instanceof Error ? e.message : "Check the job list before retrying."; }
    finally { work = false; }
  }
</script>

<details class="card creator">
  <summary>Create a module or panel</summary>
  <div class="stack">
    <p>Make a React Native checklist. Each person can tick off items and start again. Progress lasts until the screen closes.</p>
    {#if owner}
      <form class="stack" oninput={clear} onchange={clear} onsubmit={event => {event.preventDefault(); void prepare(false);}}>
        <fieldset class="workbench-form-grid" disabled={busy}>
          <div class="field"><label for="studio-kind">Opens as</label><select id="studio-kind" bind:value={kind}><option value="module">Module</option><option value="panel">Panel</option></select></div>
          <div class="field"><label for="studio-owner">Publisher</label><select id="studio-owner" value={owner.publisherId} onchange={event => { publisher = event.currentTarget.value; identifier = ""; }}>
            {#each publishers as p (p.publisherId)}<option value={p.publisherId}>{p.displayName || p.publisherId}</option>{/each}
          </select></div>
          <div class="field"><label for="studio-title">Checklist title</label><input id="studio-title" required maxlength="72" placeholder="Weekend packing" bind:value={title}/></div>
          <div class="field"><label for="studio-id">Product ID</label><input id="studio-id" value={identifier || suggestion} oninput={event => identifier = event.currentTarget.value} placeholder="your.namespace.packing" required /></div>
          <div class="field"><label for="studio-repo">GitHub repository</label><input id="studio-repo" placeholder="owner/repository" required bind:value={repository}/></div>
          <div class="field">
            <label class="check-row"><input type="checkbox" bind:checked={deviceTest}/> iPhone test build</label>
            {#if deviceTest}
              <p class="small muted">Build a private 0.0.0 copy for the Debug app. Switch this off to return to your beta version.</p>
            {:else}
              <label for="studio-version">Beta version</label>
              <input id="studio-version" required pattern={"(0|[1-9][0-9]{0,6})([.](0|[1-9][0-9]{0,6})){2}-beta[.](0|[1-9][0-9]{0,6})"} title="Use a beta version like 0.1.0-beta.1" bind:value={version}/>
            {/if}
          </div>
          <div class="field"><label for="studio-rows">One item per line · {items.length}/32</label><textarea id="studio-rows" rows="5" required placeholder={"Pack charger\nCheck tickets"} bind:value={rows}></textarea></div>
          <div class="workbench-detail stack">
            <span class="pill">{kind === "panel" ? "Panel" : "Module"} preview</span>
            <strong>{title || "Your checklist"}</strong>
            {#each items.slice(0, 5) as item}<span>☐ {item}</span>{/each}
            {#if items.length > 5}<span>+{items.length - 5} more</span>{/if}
          </div>
        </fieldset>
        <p>Use content you can share under MIT. Keep personal information out of your package. A private build stays off GitHub.</p>
        <button type="submit" class="button-secondary" disabled={busy || !items.length || items.length > 32}>Build private package</button>
        {#if !deviceTest}
        <details>
          <summary>Prepare a beta release</summary>
          <p>Choose Private for your team or Beta for testers with an install code. Verify the private repository and obtain activation and a grant first. The server checks GitHub again when you submit.</p>
          <div class="field"><label for="studio-contact">Support, privacy and documentation page</label>
            <input id="studio-contact" placeholder="https://" bind:value={contact} disabled={busy}/></div>
          <div class="field"><label for="studio-notes">What changed?</label>
            <textarea id="studio-notes" maxlength="500" rows="3" placeholder="At least 20 characters" bind:value={notes} disabled={busy}></textarea></div>
          <button type="button" class="button-secondary" disabled={busy || !title.trim() || !repository.trim() || !items.length || !contact || notes.trim().length < 20} onclick={() => prepare(true)}>Check beta candidate</button>
        </details>
        {/if}
      </form>
      {#if work}<p role="status">Checking your package…</p>{/if}
      {#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
      {#if review && review.actor === session.snapshot.account?.accountId}
        <div class="workbench-detail stack" role="group" id="studio-review" aria-label="Checked package" tabindex="-1">
          <div class="row-between">
            <h3>{review.input.title}</h3>
            <span class="pill">{review.input.kind === "panel" ? "Panel" : "Module"} · {review.input.version}</span>
          </div>
          <p>Checked iOS, Android and web bundles. This download is unsigned.</p>
          <div class="build-facts">
            <span class="overline">.modula SHA-256</span><code>{review.result.sha256}</code>
          </div>
          <div class="row-wrap">
            <button type="button" class="button-secondary" disabled={busy} onclick={download}>Download .modula</button>
            {#if !review.beta && !deviceTest}<button class="button-primary" type="button" disabled={busy} onclick={() => review && setup(review.input)}>Set up this product</button>{/if}
          </div>
          <StudioDevice report={review.device} disabled={busy}/>
          {#if review.beta}
            <div class="build-facts">
              <span class="overline">Private GitHub prerelease</span>
              <strong>{review.input.repository}</strong>
              <code>{review.result.releaseTag}</code>
              <span class="overline">Repository revision</span><code>{review.result.commit}</code>
              <span class="overline">Release archive SHA-256</span><code>{review.result.packageSha256}</code>
            </div>
            <ConfirmIdentity />
            <label class="check-row"><input type="checkbox" disabled={busy} bind:checked={acknowledged} /> I reviewed this version. Create a private GitHub prerelease and submit it for validation.</label>
            <button class="button-primary" type="button" disabled={!acknowledged || busy} onclick={send}>Submit for review</button>
            <p>Confirm your identity above if prompted. Approval, signing and publication follow in Release jobs.</p>
          {/if}
        </div>
      {/if}
    {:else}
      <a href={link("programme")}>Set up a publisher to begin</a>
    {/if}
  </div>
</details>

<style>
  .creator { margin-block: 18px; overflow-wrap: anywhere; }
  .creator > summary { font-size: 1.15rem; }
  .creator > div { margin-block-start: 1rem; }
  fieldset { border: 0; min-width: 0; margin: 0; padding: 0; }
  #studio-review { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
  #studio-review > * { margin-block: 0; }
  code { overflow-wrap: anywhere; font-size: .8125rem; line-height: 1.5; user-select: all; }
</style>
