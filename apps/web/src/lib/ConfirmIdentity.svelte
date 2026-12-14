<script lang="ts">
  import { session } from "./session.svelte";
  import { link } from "./studio.svelte";
  import Icon from "./StudioIcon.svelte";
  let { onconfirmed }: { onconfirmed?: () => void } = $props();
  let code = $state("");
  let notice = $state("");
  let error = $state("");
  let busy = $state(false);
  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !/^\d{6}$/.test(code.trim())) return;
    busy = true;
    const value = code.trim();
    code = ""; error = ""; notice = "";
    try {
      await session.authedFetch("/v1/auth/step-up/totp", {
        method: "POST", body: JSON.stringify({ code: value }),
      });
      notice = "Identity confirmed. You can continue with the selected action.";
      onconfirmed?.();
    } catch (e) { error = e instanceof Error ? e.message : "Confirmation failed."; }
    finally { busy = false; }
  }
</script>

<form class="card stack confirmation" onsubmit={confirm}>
  <div class="row-wrap">
    <div class="field field-compact">
      <label for="totp-code">Authenticator code</label>
      <input id="totp-code" placeholder="6-digit code" inputmode="numeric" autocomplete="one-time-code" pattern={"[0-9]{6}"} maxlength="6" disabled={busy} bind:value={code} required />
    </div>
    <button class="button-secondary" type="submit" disabled={busy || code.trim().length !== 6}><Icon name="shield" />Confirm identity</button>
    <a class="small" href={link("security")}>Authenticator setup</a>
  </div>
  {#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
  {#if notice}<p class="banner banner-success" role="status">{notice}</p>{/if}
</form>

<style>
  .confirmation a { align-self: center; padding-top: 21px; }
  .confirmation .field { max-width: 430px; }
  @media(max-width: 700px) { .confirmation a { padding-top: 0; } }
</style>
