<script lang="ts">
  import type { inspectDeviceOptions } from "./studio-device";
  import Icon from "./StudioIcon.svelte";

  let { report, disabled = false }: {
    report: ReturnType<typeof inspectDeviceOptions>;
    disabled?: boolean;
  } = $props();

  function save() {
    const kit = report.kit;
    if (disabled || !kit) return;
    const url = URL.createObjectURL(kit.archive());
    const link = document.createElement("a");
    link.href = url;
    link.download = kit.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
</script>

<div class="device">
  {#if report.kit}
    {@const kit = report.kit}
    <div class="row-between">
      <h3 class="card-title">Test on iPhone</h3>
      <span class="pill pill-muted">Debug only</span>
    </div>
    <p>Use a trusted private package. It runs unsigned in your Debug app and stays off Product Hub.</p>
    <p class="small muted">
      {kit.placement} · Reports when ready{kit.settings ? " · Can read and save its own settings" : ""}
    </p>
    <div class="build-facts">
      <span class="overline">iOS bundle SHA-256</span><code>{kit.bundleSha256}</code>
    </div>
    <div class="row-wrap">
      <button class="button-secondary button-inline" type="button" disabled={disabled} onclick={save}>
        <Icon name="box"/> Download iPhone test ZIP
      </button>
    </div>
    <ol>
      <li>In Files, tap the ZIP to extract both files into one folder.</li>
      <li>Open Modula → Settings → Developer → Runtime → Local RN import. Choose <strong>{kit.placement}</strong>.</li>
      <li>Select <code>ios.jsbundle</code> and <code>ios-local-import.json</code> together. Tap <strong>Open</strong> after import.</li>
    </ol>
    <p class="small muted">If your Developer Studio offers Test on this iPhone, you can import the original .modula directly.</p>
  {:else if report.development}
    <p class="small muted">iPhone test files need a private module or panel with a three-part version, no backend and at most its own settings. Release archives stay separate.</p>
  {/if}
  <details>
    <summary>Beta from main · {report.issues.length ? report.issues.length + " to fix" : "Local checks passed"}</summary>
    {#if report.issues.length}
      <ul>{#each report.issues as issue}<li>{issue}</li>{/each}</ul>
    {/if}
    <p class="small muted">Repository control, activation, grants, device evidence and release approval still need verification.</p>
  </details>
</div>

<style>
  .device { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding-block: 14px; border-block: 1px solid var(--border); overflow-wrap: anywhere; }
  .device :is(h3, p, ol, ul) { margin: 0; }
  .device :is(ol, ul) { display: grid; gap: 6px; padding-inline-start: 1.4em; line-height: 1.5; }
  .device summary { cursor: pointer; font-weight: 600; padding-block: 10px; }
  .device details p { margin-block-start: 8px; }
  code { white-space: normal; overflow-wrap: anywhere; }
</style>
