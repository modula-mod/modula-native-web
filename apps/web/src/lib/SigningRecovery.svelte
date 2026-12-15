<script lang="ts">
  import { onDestroy } from "svelte";
  import { session } from "./session.svelte";
  import { guide, link } from "./studio.svelte";
  import ConfirmIdentity from "./ConfirmIdentity.svelte";
  import Icon from "./StudioIcon.svelte";

  type Sample = {
    observedAt: number | null;
    vault: "active" | "sealed" | "standby" | "uninitialized" | "unknown";
    credential: "present" | "unavailable" | "unknown";
  };
  const labels = {
    active: "Active", sealed: "Sealed", standby: "Standby", uninitialized: "Uninitialized",
    unknown: "Unknown", present: "File present", unavailable: "Unavailable",
  };
  let sample = $state<Sample | null>(null);
  let busy = $state(false);
  let error = $state("");
  let checked = $state(false);
  let disposed = false;
  let timeout: ReturnType<typeof setTimeout>;
  onDestroy(() => { disposed = true; clearTimeout(timeout); });

  async function check() {
    if (busy) return;
    busy = true;
    checked = true;
    error = "";
    sample = null;
    clearTimeout(timeout);
    try {
      const result = await session.authedJson<Sample>("/v1/admin/developer/signing-recovery");
      if (disposed || result.observedAt === null) return;
      const age = Date.now() - result.observedAt;
      if (!Number.isSafeInteger(result.observedAt) || age < -5000 || age >= 90000 ||
          !["active", "sealed", "standby", "uninitialized", "unknown"].includes(result.vault) ||
          !["present", "unavailable", "unknown"].includes(result.credential)) return;
      sample = result;
      timeout = setTimeout(() => { sample = null; }, 90000 - Math.max(0, age));
    } catch (e) {
      error = e instanceof Error && "code" in e && e.code === "STEP_UP_REQUIRED"
        ? "Confirm your identity above to check Vault."
        : "Status unavailable. Check your founder access and try again.";
    } finally { busy = false; }
  }
  let next = $derived(!sample ? "Check the signing runner" :
    sample.vault === "sealed" ? "Unseal the existing Vault" :
    sample.vault === "uninitialized" ? "Stop and verify the cluster" :
    sample.vault !== "active" ? "Check Vault availability" :
    sample.credential !== "present" ? "Restore the runner’s access" : "Check the release prerequisites");
</script>

<ConfirmIdentity onconfirmed={check} />
<section class="card stack" aria-label="Signing infrastructure">
  <div class="row-between">
    <h2>Signing infrastructure</h2>
    <button class="button-secondary" type="button" disabled={busy} onclick={check}>
      <Icon name="refresh" />{busy ? "Checking…" : "Check status"}
    </button>
  </div>
  <p class="small muted">Each check is recorded. The runner reports every 30 seconds. Only enter your Modula authenticator code above.</p>
  <div aria-live="polite" aria-busy={busy}>
    {#if error}
      <p class="banner banner-error" role="alert">{error}</p>
    {:else if !checked}
      <p>Confirm your identity to see the last report. If you just confirmed, choose Check status.</p>
    {:else if !busy}
      <dl>
        <div><dt>Runner report</dt><dd>{sample?.observedAt ? new Date(sample.observedAt).toLocaleTimeString() : "No fresh report"}</dd></div>
        <div><dt>Vault</dt><dd>{labels[sample?.vault ?? "unknown"]}</dd></div>
        <div><dt>Workload credential</dt><dd>{labels[sample?.credential ?? "unknown"]}</dd></div>
      </dl>
      <h3>{next}</h3>
      {#if !sample}
        <p>Verify the runner is running, both clocks agree and the health volume is mounted. Check again in 30 seconds.</p>
      {:else if sample.vault === "uninitialized"}
        <p>Confirm the cluster identity and storage with the custodians. Do not initialize a new Vault or run bootstrap.</p>
      {:else if sample.vault === "sealed"}
        <p>Ask the authorized custodians to complete the existing cluster’s unseal procedure on the trusted Vault console. Leave the key and policy unchanged. Then check status again.</p>
      {:else if sample.vault !== "active"}
        <p>Verify the active node, the runner’s private connection and the trusted certificate. Check again before proceeding.</p>
      {:else if sample.credential !== "present"}
        <p>Use the trusted operator console to restore Vault Agent authentication for the signing runner. Wait for the next report. Keep tokens out of the web app.</p>
      {:else}
        <p>Vault is active and the runner sees a credential file. A verified release receipt is still required to prove the credential and signing key work.</p>
      {/if}
    {/if}
  </div>
</section>
<section class="card stack" aria-label="Recovery handoff">
  <h2>After recovery</h2>
  <p class="banner banner-notice">Keep every key share, Vault token and recovery code on the trusted operator console. This page only checks status.</p>
  <ol>
    <li>In <a href={link("publishing")}>My publishing</a>, check the active product, verified repository and exact release tag.</li>
    <li>Check the builder’s <a href={link("programme")}>membership and grant</a>. When you build the release, a different grantor and an independent reviewer must take their own actions.</li>
    <li>Review the candidate digest, request the signature and wait for independent verification. Publish only after checking the receipt.</li>
  </ol>
  <a href={guide}>Open the step-by-step guide <Icon name="arrow" size={16} /></a>
</section>

<style>
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 0 0 22px; }
  dl div { background: var(--surface-muted); border: 1px solid var(--border); padding: 16px; border-radius: 14px; }
  dt { font-size: 14px; color: var(--ink-secondary); }
  dd { margin: 6px 0 0; font-size: 20px; font-weight: 650; letter-spacing: -.025em; overflow-wrap: anywhere; }
  h3 { margin: 0 0 6px; }
  ol { margin: 0; padding-left: 1.4em; }
  li { padding: .3em 0; }
  @media (max-width: 700px) {
    dl { grid-template-columns: 1fr; }
    dl div { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 12px; }
    dd { font-size: 16px; margin: 0; text-align: right; }
  }
</style>
