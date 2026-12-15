<script lang="ts">
  // Password, authenticator, recovery codes and signing out everywhere
  // else — the deployed fd79f336 flows in security.ts, nothing invented.
  // Every secret here lives in this component's memory for one flow and is
  // cleared when the flow ends. No passkeys (unproven on this origin), no
  // handle change (the shell has no way to learn the new handle without a
  // fresh sign-in), no per-session revoke (no such route).
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage, longDate } from "../../api";
  import {
    codeLooksComplete, passwordProblem,
    type RecoveryCodes, type SecurityApi, type TotpEnrollment, type TotpStatus,
  } from "./security";

  let {
    security, status, statusError, otherSessions, onStatus, onSessionsChanged,
  }: {
    security: SecurityApi;
    status: TotpStatus | null;
    statusError: string;
    otherSessions: number | null;
    onStatus: () => Promise<void>;
    onSessionsChanged: () => Promise<void>;
  } = $props();

  type Flow = "" | "password" | "enroll" | "verify" | "disable" | "regenerate" | "revoke";
  let flow = $state<Flow>("");
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");
  let current = $state("");
  let next = $state("");
  let again = $state("");
  let confirmPassword = $state("");
  let code = $state("");
  let enrollment = $state<TotpEnrollment | null>(null);
  let freshCodes = $state<RecoveryCodes | null>(null);

  function close() {
    flow = "";
    current = next = again = confirmPassword = code = "";
    enrollment = null;
    error = "";
  }
  function open(which: Flow) {
    close();
    notice = "";
    flow = which;
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await action();
    } catch (e) {
      error = appErrorMessage(e);
      // A failed confirmation keeps the panel, never a secret typed into it
      // — the new password in both its fields included.
      current = next = again = confirmPassword = code = "";
    } finally {
      busy = false;
    }
  }

  const changePassword = () => {
    const problem = passwordProblem(current, next, again);
    if (problem) { error = problem; return; }
    void run(async () => {
      await security.changePassword(current, next);
      close();
      notice = "Password changed. Every other session has been signed out; this one stays.";
      await onSessionsChanged();
    });
  };
  const beginEnroll = () => void run(async () => {
    enrollment = await security.beginEnrollment(confirmPassword);
    confirmPassword = "";
    flow = "verify";
  });
  const verify = () => void run(async () => {
    if (!enrollment) return;
    freshCodes = await security.verifyEnrollment(enrollment.challengeId, code);
    close();
    notice = "Your authenticator is on.";
    await onStatus();
  });
  const disable = () => void run(async () => {
    await security.disableTotp(code);
    close();
    freshCodes = null;
    notice = "Your authenticator is off. Its recovery codes no longer work.";
    await onStatus();
  });
  const regenerate = () => void run(async () => {
    freshCodes = await security.regenerateRecoveryCodes(code);
    close();
    notice = "New recovery codes made. The old set no longer works.";
    await onStatus();
  });
  const revoke = () => void run(async () => {
    await security.revokeOtherSessions(confirmPassword);
    close();
    notice = "Signed out everywhere else. This session stays.";
    await onSessionsChanged();
  });
</script>

{#if notice}<p class="inline-notice" role="status">{notice}</p>{/if}
{#if error}<p class="inline-error" role="alert">{error}</p>{/if}

{#if freshCodes}
  <div class="codes" role="group" aria-label="Your recovery codes">
    <strong>Keep these somewhere safe</strong>
    <p class="settings-note">
      Shown once, here, and never stored by this browser. Each code works once.
    </p>
    <ul>
      {#each freshCodes.codes as item (item)}<li><code>{item}</code></li>{/each}
    </ul>
    <button class="button secondary small" type="button" onclick={() => (freshCodes = null)}>
      I have kept them
    </button>
  </div>
{/if}

<div id="setting-password" tabindex="-1" class="block">
  <div class="settings-row">
    <span>Password<small>Saved to your account · changing it signs out every other session</small></span>
    {#if flow !== "password"}
      <button class="button secondary small" type="button" disabled={busy} onclick={() => open("password")}>Change</button>
    {/if}
  </div>
  {#if flow === "password"}
    <form class="domain-card" onsubmit={(e) => { e.preventDefault(); changePassword(); }}>
      <div class="field"><label for="pw-current">Current password</label>
        <input id="pw-current" disabled={busy} type="password" autocomplete="current-password" bind:value={current} /></div>
      <div class="field"><label for="pw-next">New password <small>at least 10 characters</small></label>
        <input id="pw-next" disabled={busy} type="password" autocomplete="new-password" bind:value={next} /></div>
      <div class="field"><label for="pw-again">New password again</label>
        <input id="pw-again" disabled={busy} type="password" autocomplete="new-password" bind:value={again} /></div>
      <div class="actions">
        <button class="button secondary small" type="button" disabled={busy} onclick={close}>Cancel</button>
        <button class="button primary small" type="submit" disabled={busy}>Change password</button>
      </div>
    </form>
  {/if}
</div>

<div id="setting-authenticator" tabindex="-1" class="block">
  {#if statusError}
    <p class="inline-error" role="alert">{statusError}</p>
  {:else if !status}
    <SectionState kind="loading" rows={1} />
  {:else}
    <div class="settings-row">
      <span>
        Authenticator
        <small>
          {#if status.enabled}
            On{#if status.confirmedAt} since {longDate(status.confirmedAt)}{/if} · Saved to your account
          {:else}
            Off · an app on your phone that makes one-time codes
          {/if}
        </small>
      </span>
      {#if status.enabled && flow !== "disable"}
        <button class="button secondary small" type="button" disabled={busy} onclick={() => open("disable")}>Turn off</button>
      {:else if !status.enabled && flow !== "enroll" && flow !== "verify"}
        <button class="button secondary small" type="button" disabled={busy} onclick={() => open("enroll")}>Set up</button>
      {/if}
    </div>
    <p class="settings-note">
      Plainly: an authenticator protects sensitive changes like these. Signing in does not ask
      for a code today, on the web or in the app.
      {#if status.pendingEnrollment && !status.enabled}
        A set-up was started and not finished; setting up again replaces it.
      {/if}
    </p>

    {#if flow === "enroll"}
      <form class="domain-card" onsubmit={(e) => { e.preventDefault(); beginEnroll(); }}>
        <div class="field"><label for="enroll-pw">Confirm your password</label>
          <input id="enroll-pw" disabled={busy} type="password" autocomplete="current-password" bind:value={confirmPassword} /></div>
        <div class="actions">
          <button class="button secondary small" type="button" disabled={busy} onclick={close}>Cancel</button>
          <button class="button primary small" type="submit" disabled={busy || !confirmPassword}>Continue</button>
        </div>
      </form>
    {:else if flow === "verify" && enrollment}
      <form class="domain-card" onsubmit={(e) => { e.preventDefault(); verify(); }}>
        <p class="settings-note">
          Scan this with your authenticator app, then enter the code it shows.
          {#if enrollment.expiresAt}This set-up expires at {new Date(enrollment.expiresAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.{/if}
        </p>
        <img class="qr" src={enrollment.qrCodeDataUrl} alt="Authenticator set-up code to scan" width="196" height="196" />
        <div class="field"><label for="verify-code">Code from your app</label>
          <input id="verify-code" disabled={busy} inputmode="numeric" autocomplete="one-time-code" bind:value={code} /></div>
        <div class="actions">
          <button class="button secondary small" type="button" disabled={busy} onclick={close}>Cancel</button>
          <button class="button primary small" type="submit" disabled={busy || !codeLooksComplete(code)}>Turn it on</button>
        </div>
      </form>
    {:else if flow === "disable"}
      <form class="domain-card" onsubmit={(e) => { e.preventDefault(); disable(); }}>
        <p class="settings-note">Your recovery codes stop working too. A code from the app is required — a password alone cannot turn this off.</p>
        <div class="field"><label for="disable-code">Code from your app</label>
          <input id="disable-code" disabled={busy} inputmode="numeric" autocomplete="one-time-code" bind:value={code} /></div>
        <div class="actions">
          <button class="button secondary small" type="button" disabled={busy} onclick={close}>Cancel</button>
          <button class="button danger-outline small" type="submit" disabled={busy || !codeLooksComplete(code)}>Turn it off</button>
        </div>
      </form>
    {/if}

    {#if status.enabled}
      <div id="setting-recovery-codes" tabindex="-1" class="block">
        <div class="settings-row">
          <span>
            Recovery codes
            <small>{status.recoveryCodesRemaining} left{#if status.recoveryCodesGeneratedAt} · made {longDate(status.recoveryCodesGeneratedAt)}{/if}</small>
          </span>
          {#if flow !== "regenerate"}
            <button class="button secondary small" type="button" disabled={busy} onclick={() => open("regenerate")}>Make new codes</button>
          {/if}
        </div>
        {#if flow === "regenerate"}
          <form class="domain-card" onsubmit={(e) => { e.preventDefault(); regenerate(); }}>
            <p class="settings-note">The old set stops working the moment the new one is made.</p>
            <div class="field"><label for="regen-code">Code from your app</label>
              <input id="regen-code" disabled={busy} inputmode="numeric" autocomplete="one-time-code" bind:value={code} /></div>
            <div class="actions">
              <button class="button secondary small" type="button" disabled={busy} onclick={close}>Cancel</button>
              <button class="button primary small" type="submit" disabled={busy || !codeLooksComplete(code)}>Make new codes</button>
            </div>
          </form>
        {/if}
      </div>
    {/if}
  {/if}
</div>

{#if otherSessions !== null}
  <div id="setting-revoke-sessions" tabindex="-1" class="block">
    <div class="settings-row">
      <span>
        Sign out everywhere else
        <small>
          {otherSessions === 0
            ? "No other sessions are signed in"
            : `${otherSessions} other ${otherSessions === 1 ? "session" : "sessions"} · sessions cannot be signed out one by one yet`}
        </small>
      </span>
      {#if otherSessions > 0 && flow !== "revoke"}
        <button class="button secondary small" type="button" disabled={busy} onclick={() => open("revoke")}>Sign out others</button>
      {/if}
    </div>
    {#if flow === "revoke"}
      <form class="domain-card" onsubmit={(e) => { e.preventDefault(); revoke(); }}>
        <div class="field"><label for="revoke-pw">Confirm your password</label>
          <input id="revoke-pw" disabled={busy} type="password" autocomplete="current-password" bind:value={confirmPassword} /></div>
        <div class="actions">
          <button class="button secondary small" type="button" disabled={busy} onclick={close}>Cancel</button>
          <button class="button danger-outline small" type="submit" disabled={busy || !confirmPassword}>Sign out everywhere else</button>
        </div>
      </form>
    {/if}
  </div>
{/if}

<style>
  .block { display: grid; gap: 10px; scroll-margin-top: 96px; }
  .block:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: var(--radius-m); }
  .domain-card { display: grid; gap: 12px; padding: 16px; border: 1px solid var(--separator); border-radius: var(--radius-m); background: var(--canvas); }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: flex-end; }
  .qr { justify-self: start; border: 1px solid var(--separator); border-radius: var(--radius-m); background: var(--surface); padding: 8px; }
  .codes { display: grid; gap: 10px; padding: 16px; border: 1px solid var(--accent); border-radius: var(--radius-m); background: var(--tint); }
  .codes ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
  .codes code { font-size: 0.98rem; letter-spacing: 0.04em; overflow-wrap: anywhere; }
  .codes .button { justify-self: start; }
</style>
