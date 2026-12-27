<script lang="ts">
  import { onDestroy } from "svelte";
  import { session } from "./session.svelte";
  import { guide, link } from "./studio.svelte";
  import { inspectPair, verifiedDownload, type Installation } from "./signing-packages";
  import { inspectReactNativePackage } from "./rn-package";
  import SigningInstallPlan from "./SigningInstallPlan.svelte";
  import StudioDevice from "./StudioDevice.svelte";
  import Icon from "./StudioIcon.svelte";

  let packs = $state<FileList>();
  let proofs = $state<FileList>();
  let inspection = $state.raw<{account: string; report: Awaited<ReturnType<typeof inspectReactNativePackage>>} | null>(null);
  const rnBuild = $derived(inspection && inspection.account === session.snapshot.account?.accountId ? inspection.report : null);
  let rnError = $state("");
  let rnFile: HTMLInputElement;
  let pair = $state<Awaited<ReturnType<typeof inspectPair>> | null>(null);
  let installed = $state<Installation[] | null>(null);
  let message = $state("");
  let error = $state("");
  let active = $state("");
  let closed = false;
  onDestroy(() => { closed = true; });

  function reset() { pair = null; message = ""; error = ""; }

  async function checkNative(file?: File) {
    if (active) return;
    inspection = null; rnError = "";
    if (!file) return;
    active = "native";
    const account = session.snapshot.account?.accountId;
    try {
      const current = await inspectReactNativePackage(file);
      if (!closed && account && account === session.snapshot.account?.accountId) inspection = { account, report: current };
    }
    catch (e) { rnError = e instanceof Error ? e.message : "The package could not be checked."; }
    finally { active = ""; }
  }

  async function run(label: string, operation: () => Promise<void>) {
    if (active) return;
    active = label;
    message = ""; error = "";
    try { await operation(); }
    catch (e) { error = e instanceof Error ? e.message : "The package check could not finish."; }
    finally { active = ""; }
  }

  function clearFiles() {
    packs = new DataTransfer().files;
    proofs = new DataTransfer().files;
    reset();
  }

  function inspect() {
    const pack = packs?.[0], proof = proofs?.[0];
    if (!pack || !proof) return;
    void run("check", async () => { pair = null; pair = await inspectPair(pack, proof); });
  }

  function refresh() {
    void run("refresh", async () => {
      installed = null;
      const items = await session.authedJson<Installation[]>("/v1/modules/installed");
      if (!Array.isArray(items)) throw new Error("Could not read the installation list.");
      installed = items;
    });
  }

  function save(item: Installation) {
    const accountId = session.snapshot.account?.accountId;
    if (!accountId) return;
    void run(item.installationId, async () => {
      const result = await verifiedDownload(item, session);
      if (closed || session.snapshot.account?.accountId !== accountId) return;
      const url = URL.createObjectURL(result.blob);
      try {
        const a = document.createElement("a");
        a.download = result.filename;
        a.href = url;
        a.click();
        message = "Download started for " + result.filename + ". SHA-256 matched " + result.hash + ".";
      } finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
    });
  }
</script>

<section class="card package-check" aria-label="React Native package check">
  <div class="row-between"><h2>Check a React Native package</h2><span class="pill pill-muted">MPS 1.1</span></div>
  <p>Choose a .modula or .tgz file. Your browser checks it on this device without running or uploading code.</p>
  <div class="row-wrap">
    <button type="button" class="button-primary button-inline" onclick={() => rnFile.click()} disabled={!!active}>
      <Icon name="box"/>{rnBuild ? "Check another package" : "Choose package"}
    </button>
    {#if rnBuild}
      <button type="button" class="button-secondary" disabled={!!active} onclick={() => { inspection = null; }}>Clear package result</button>
    {:else}
      <span class="small muted">Up to 50 MiB</span>
    {/if}
    <input id="rn-package" type="file" hidden bind:this={rnFile} aria-label="Package from the module generator" accept=".modula,.tgz" disabled={!!active}
      onchange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        void checkNative(file);
      }} />
  </div>
  {#if active === "native"}<p role="status">Comparing the files with the manifest…</p>{/if}
  {#if rnError}<p class="banner banner-error" role="alert">{rnError}</p>{/if}
  {#if rnBuild}
    <p class="banner banner-success" role="status">All three bundles match the manifest. Checked {rnBuild.fileCount} files.</p>
    <div class="package-summary">
      <div class="row-between"><h3 class="card-title">{rnBuild.name} · {rnBuild.version}</h3><span class="pill pill-muted">{rnBuild.surface} · SDK {rnBuild.sdk}</span></div>
      <p class="small muted">{rnBuild.id} · {rnBuild.repository}</p>
    </div>
    <dl class="platforms" aria-label="Bundle sizes in bytes">
      {#each [["iOS",rnBuild.bytes.ios],["Android",rnBuild.bytes.android],["Web",rnBuild.bytes.web]] as [label,size]}
        <div><dt>{label}</dt><dd>{size.toLocaleString("en")} <span class="small muted">bytes</span></dd></div>
      {/each}
    </dl>
    <dl class="digests">
      <dt>Package SHA-256</dt><dd><code>{rnBuild.packageSha256}</code></dd>
      <dt>Bundle set SHA-256</dt><dd><code>{rnBuild.frontendSha256}</code></dd>
    </dl>
    <StudioDevice report={rnBuild.device} disabled={!!active}/>
    <p>Keep this build private. This comparison checks file consistency only. The publisher, signature and installation remain unverified.</p>
    <a href={guide}>See private testing steps <Icon name="arrow" size={16}/></a>
  {/if}
</section>

<section class="card stack" aria-label="Local package check">
  <div class="row-between"><h2>Check two release files</h2><span class="pill pill-muted">On this device</span></div>
  <p>Choose the original archive and provenance file from the same GitHub release. Your browser checks the names and SHA-256 without uploading, extracting or running either file.</p>
  <div class="files">
    <div class="field"><label for="package-tgz">Package · .tgz</label><input id="package-tgz" type="file" accept=".tgz" bind:files={packs} onchange={reset} disabled={!!active}/></div>
    <div class="field"><label for="package-proof">Provenance · .provenance.json</label><input id="package-proof" type="file" accept=".json" bind:files={proofs} onchange={reset} disabled={!!active}/></div>
  </div>
  <div class="row-wrap">
    <button class="button-primary button-inline" type="button" disabled={!!active || !packs?.length || !proofs?.length} onclick={inspect}><Icon name="check"/>Check files</button>
    {#if packs?.length || proofs?.length}
      <button class="button-secondary" type="button" disabled={!!active} onclick={clearFiles}>Clear files</button>
    {/if}
    <a href={link("publishing")}>Load a product manifest</a>
  </div>
  {#if pair}
    <p class="banner banner-success" role="status">Package and provenance match. The server still needs to validate the tag, contents and signing eligibility.</p>
    <dl class="kv"><dt>Product</dt><dd>{pair.id} · {pair.version}</dd><dt>Repository</dt><dd>{pair.repository}</dd>
      <dt>Tag</dt><dd>{pair.tag}</dd><dt>Commit</dt><dd><code>{pair.commit}</code></dd>
      <dt>SHA-256</dt><dd><code>{pair.checksum}</code></dd></dl>
  {/if}
</section>

{#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
{#if message}<p class="banner banner-success" role="status">{message}</p>{/if}

{#key pair}<SigningInstallPlan {pair}/>{/key}

<section class="card stack" aria-label="Installed downloads">
  <div class="row-between">
    <h2>Download an installed package</h2>
    <button class="button-secondary" type="button" disabled={!!active} onclick={refresh}><Icon name="refresh"/>{installed ? "Refresh installations" : "Load installations"}</button>
  </div>
  <p>Install and enable the product in Product Hub first. This saves the .tgz for your installed version after checking registry trust, permission review, size and SHA-256.</p>
  {#if installed}
    <ul class="list">
      {#each installed as item (item.installationId)}
        <li class="list-row">
          <div><strong>{item.moduleId}</strong><div class="small muted">{item.productKind ?? "Product"} · {item.version} · {item.status}</div></div>
          {#if item.status !== "enabled" || item.permissionReviewRequired !== false}
            <span class="pill pill-muted">Review in Product Hub</span>
          {:else}
            <button type="button" class="button-secondary" disabled={!!active} onclick={() => save(item)}>{active === item.installationId ? "Checking…" : "Download .tgz"}</button>
          {/if}
        </li>
      {:else}
        <li>No installations yet. Open Product Hub in Modula and install an eligible release first.</li>
      {/each}
    </ul>
  {/if}
  <a href={guide}>See the instructions for panels, modules and games <Icon name="arrow" size={16}/></a>
</section>
<style>
  .package-check { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
  .package-check > p, .package-check h2 { margin: 0; }
  .package-summary { display: grid; gap: 6px; overflow-wrap: anywhere; }
  .platforms { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0; }
  .platforms div { border: 1px solid var(--border); border-radius: 12px; padding: 10px; }
  .platforms dd { margin: 4px 0 0; font-variant-numeric: tabular-nums; }
  .digests { margin: 0; }
  .digests dd { margin: 4px 0 0; user-select: all; }
  .digests dt + dd + dt { margin-top: 12px; }
  .digests code { font-size: 0.875rem; }
  @media(max-width: 500px) {
    .platforms { grid-template-columns: 1fr; }
    .platforms div { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .platforms dd { margin: 0; }
  }
  .files { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .field, input { min-width: 0; max-width: 100%; }
  .list-row, dd, .banner { overflow-wrap: anywhere; }
  .list-row { flex-wrap: wrap; }
  @media(max-width: 720px) { .files { grid-template-columns: 1fr; } }
</style>
