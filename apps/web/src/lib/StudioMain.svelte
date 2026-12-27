<script lang="ts">
  import { tick } from "svelte";
  import ConfirmIdentity from "./ConfirmIdentity.svelte";
  import { session } from "./session.svelte";
  import StudioDevice from "./StudioDevice.svelte";
  import { inspectMain, type MainBuild } from "./studio-creator";

  let { product, sources, locked, follow }: {
    product: { productId: string; publisherId: string; displayName: string; state: string; visibility: string };
    sources: { repository: string; state: string; default_branch: string; signing_verified_at: string | null }[];
    locked: boolean;
    follow: (id: string, jobId: string) => Promise<void>;
  } = $props();

  let verified = $derived(sources.filter(source => source.state === "ACTIVE" && source.default_branch === "main" && source.signing_verified_at));
  let work = $state("");
  let error = $state("");
  let busy = $derived(locked || !!work);
  let acknowledged = $state(false);
  let checked = $state.raw<{ result: MainBuild; file: File; device: Awaited<ReturnType<typeof inspectMain>>["device"]; beta: boolean; actor: string } | null>(null);
  const repositoryName = (url: string) => url.replace(/^https:\/\/github\.com\//, "").replace(/(?:\.git)?\/?$/, "");
  let review = $derived(checked && checked.actor === session.snapshot.account?.accountId &&
    checked.result.productId === product.productId && product.state === "ACTIVE" &&
    verified.some(source => repositoryName(source.repository) === checked?.result.repository) ? checked : null);

  async function prepare(beta: boolean) {
    const actor = session.snapshot.account?.accountId;
    if (busy || !actor) return;
    checked = null;
    acknowledged = false;
    error = "";
    work = "Reading main and checking the package…";
    try {
      const result = await session.authedFetch("/v1/publisher/studio/prepare", {
        method: "POST", body: JSON.stringify({ mainProductId: product.productId, beta }),
      }) as MainBuild;
      const { file, device } = await inspectMain(product, verified, result, beta);
      if (actor !== session.snapshot.account?.accountId) return;
      checked = { result, file, device, beta, actor };
      await tick();
      document.getElementById("main-review")?.focus();
    } catch (e) { error = e instanceof Error ? e.message : "Could not read the verified repository."; }
    finally { work = ""; }
  }

  function download() {
    if (!review) return;
    const url = URL.createObjectURL(review.file);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = review.file.name; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function submit() {
    const current = review;
    if (busy || !current?.beta || !current.result.reviewSha256 || !acknowledged) return;
    work = "Rechecking main and submitting for independent review…";
    acknowledged = false;
    error = "";
    try {
      const job = await session.authedFetch("/v1/publisher/studio/submit", {
        method: "POST", body: JSON.stringify({ mainProductId: current.result.productId, beta: true, reviewSha256: current.result.reviewSha256 }),
      }) as {moduleId: string; jobId: string};
      if (current.actor !== session.snapshot.account?.accountId) return;
      if (!job.jobId || job.moduleId !== current.result.productId) throw new Error("Check release history before trying again.");
      checked = null;
      await follow(job.moduleId, job.jobId);
    } catch (e) { error = e instanceof Error ? e.message : "Check the job list before retrying."; }
    finally { work = ""; }
  }
</script>

<div class="workbench-detail stack" id="build-main">
  <div class="row-between"><h3>Build from main</h3><span class="pill">Read-only GitHub access</span></div>
  {#if product.state !== "ACTIVE" || !verified.length}
    <p>Verify the GitHub repository on <code>main</code> and activate {product.displayName} to build here.</p>
  {:else if !["PRIVATE", "BETA"].includes(product.visibility)}
    <p>Direct builds are available for private products and betas.</p>
  {:else}
    <p>Package the iOS, Android and web bundles committed to {product.displayName}. This creates no GitHub release or tag.</p>
    <div class="row-wrap">
      <button type="button" class="button-primary" disabled={busy} onclick={() => prepare(false)}>Build private copy</button>
      <button type="button" class="button-secondary" disabled={busy} onclick={() => prepare(true)}>Check beta from main</button>
    </div>
    <p class="small muted">For beta, commit a beta manifest and final artwork first. A private copy stays unsigned.</p>
    {#if work}<p role="status">{work}</p>{/if}
    {#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
    {#if review}
      <div class="stack" id="main-review" tabindex="-1" role="group" aria-label="Checked main package">
        <h3>{review.result.title} · {review.result.version}</h3>
        <div class="build-facts">
          <span class="overline">{review.result.repository} · main</span><code>{review.result.commit}</code>
          <span class="overline">Private download SHA-256</span><code>{review.result.sha256}</code>
        </div>
        <div class="row-wrap"><button type="button" class="button-secondary" disabled={busy} onclick={download}>Download unsigned .modula</button></div>
        <StudioDevice report={review.device} disabled={busy}/>
        {#if review.beta}
          <div class="build-facts">
            <span class="overline">Release archive SHA-256</span><code>{review.result.packageSha256}</code>
          </div>
          <ConfirmIdentity />
          <label class="check-row"><input type="checkbox" disabled={busy} bind:checked={acknowledged} /> I reviewed this commit and package for {product.visibility === "BETA" ? "beta testers" : "private access"}.</label>
          <button type="button" class="button-primary" disabled={!acknowledged || busy} onclick={submit}>Submit this build for review</button>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  #build-main { overflow-wrap: anywhere; }
  #main-review { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
  #main-review > * { margin-block: 0; }
  code { overflow-wrap: anywhere; font-size: .8125rem; line-height: 1.5; user-select: all; }
</style>
