<script lang="ts">
  // B10 settings families, mounted by Settings.svelte (B1 scaffold). Real
  // deployed fields only — see families.ts for handler citations and the
  // honest queue (teen safety, web push, case/export/deletion creation,
  // unhonoured appearance fields). Each family loads and fails on its own:
  // a failed read is an error, never an empty or a default toggle.
  import { onMount } from "svelte";
  import Icon from "../../Icon.svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage, longDate } from "../../api";
  import type { SurfaceProps } from "../contract";
  import type { FamilyAvailability } from "../settings-core/registry";
  import {
    BOOLEAN_PREFERENCES, BUNDLE_STYLES, FREQUENCIES, createFamiliesApi, createLatestRequest, focusLabel,
    type Accessibility, type DeletionState, type Delivery, type ExportState, type FamilyPreferences,
    type Focus, type MessagingPrivacy, type PolicyDoc, type PolicyText,
    type ServiceStatus, type SupportCase,
  } from "./families";
  import { requireUniquePolicies } from "../auth/legal";

  // B1 integration props: which sections settings search is showing (the
  // component stays mounted and loaded even when none match, so search
  // never loses a family it has already read), and a report of which reads
  // answered, so the settings registry only promises real settings.
  let { session, sections, onAvailability }: SurfaceProps & {
    sections?: readonly string[];
    onAvailability?: (next: FamilyAvailability) => void;
  } = $props();
  const show = (id: string) => !sections || sections.includes(id);
  const api = $derived(createFamiliesApi(session));

  let busy = $state("");
  let notice = $state("");
  let actionError = $state("");
  let prefs = $state<FamilyPreferences | null>(null);
  let likes = $state<boolean | null>(null);
  let chat = $state<MessagingPrivacy | null>(null);
  let focus = $state<Focus | null>(null);
  let delivery = $state<Delivery | null>(null);
  let access = $state<Accessibility | null>(null);
  let exportData = $state<ExportState | null>(null);
  let deletionData = $state<DeletionState | null>(null);
  let policies = $state<PolicyDoc[] | null>(null);
  let policyOpen = $state("");
  let policyText = $state<PolicyText | null>(null);
  let policyError = $state("");
  const policyRequest = createLatestRequest();
  let status = $state<ServiceStatus | null>(null);
  let cases = $state<SupportCase[] | null>(null);
  let supportEmail = $state<string | null>(null);
  let errors = $state<Record<string, string>>({});

  const unitRows: Array<{ key: "units.distance" | "units.temperature"; label: string; options: Array<[string, string]> }> = [
    { key: "units.distance", label: "Distance", options: [["metric", "Kilometres"], ["imperial", "Miles"]] },
    { key: "units.temperature", label: "Temperature", options: [["c", "Celsius"], ["f", "Fahrenheit"]] },
  ];
  const zones = (() => {
    try { return [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])]; } catch { return ["UTC", "Europe/London"]; }
  })();

  function load<T>(key: string, read: () => Promise<T>, apply: (v: T) => void) {
    void read().then(apply, (e) => (errors = { ...errors, [key]: appErrorMessage(e) }));
  }
  onMount(() => {
    load("prefs", api.preferences, (v) => (prefs = v));
    load("likes", api.publicLikes, (v) => (likes = v));
    load("chat", api.messagingPrivacy, (v) => (chat = v));
    load("focus", api.focus, (v) => (focus = v));
    load("delivery", api.delivery, (v) => (delivery = v));
    load("access", api.accessibility, (v) => (access = v));
    // Export and deletion fail on their own: one broken read never hides the other.
    load("export", api.exportState, (v) => (exportData = v));
    load("deletion", api.deletionState, (v) => (deletionData = v));
    // Same one-row-per-document check as the public legal page: duplicate
    // ids are a malformed list and fail this family honestly, never a
    // keyed-list collision or a silently dropped row.
    load("legal", async () => requireUniquePolicies(await api.policies()), (v) => (policies = v));
    load("status", api.status, (v) => (status = v));
    load("support", api.support, (v) => { cases = v.cases; supportEmail = v.email; });
  });

  $effect(() => {
    onAvailability?.({
      feedDigests: !!prefs,
      privacy: likes !== null || !!chat,
      focus: !!focus,
      delivery: !!delivery,
      accessibility: !!access,
      dataState: !!exportData || !!deletionData,
      help: !!status || !!policies || !!cases,
    });
  });

  // One save at a time, and every control below is disabled while one is in
  // flight — a second change is visibly unavailable, never silently dropped.
  async function run(label: string, action: () => Promise<void>) {
    if (busy) return;
    busy = label; actionError = ""; notice = "";
    try { await action(); notice = "Saved on your account."; }
    catch (e) { actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  const setPref = (key: (typeof BOOLEAN_PREFERENCES)[number]["key"] | "digests.timeZone" | "units.distance" | "units.temperature", value: boolean | string) =>
    run(key, async () => { prefs = await api.patchPreference(key, value); });
  const setChat = (body: Record<string, unknown>) =>
    run("chat", async () => { chat = await api.patchMessagingPrivacy(body, chat?.version ?? null); });
  const setDelivery = (body: Record<string, unknown>) =>
    run("delivery", async () => { delivery = await api.patchDelivery(body, delivery?.version ?? null); });
  function setAccess(key: "reduceMotion" | "reduceTransparency" | "increaseContrast", value: boolean) {
    void run(key, async () => {
      access = await api.patchAccessibility({ [key]: value }, access?.version ?? null);
      if (!access) return;
      const root = document.documentElement;
      root.toggleAttribute("data-reduce-motion", access.reduceMotion);
      root.toggleAttribute("data-reduce-transparency", access.reduceTransparency);
      root.toggleAttribute("data-increase-contrast", access.increaseContrast);
    });
  }
  async function openPolicy(id: string) {
    if (policyOpen === id) {
      policyRequest.invalidate(); policyOpen = ""; policyText = null; policyError = ""; return;
    }
    const request = policyRequest.begin();
    policyOpen = id; policyText = null; policyError = "";
    try {
      const text = await api.policyText(id);
      if (policyRequest.isCurrent(request) && policyOpen === id) policyText = text;
    } catch (e) {
      if (policyRequest.isCurrent(request) && policyOpen === id) policyError = appErrorMessage(e);
    }
  }
</script>

{#snippet switchRow(label: string, hint: string, value: boolean, id: string, toggle: () => void)}
  <div class="settings-row">
    <span>{label}{#if hint}<small>{hint}</small>{/if}</span>
    <button type="button" class="switch" class:on={value} role="switch" aria-checked={value}
      aria-label={label} data-setting={id} disabled={!!busy} onclick={toggle}><span></span></button>
  </div>
{/snippet}
{#snippet familyError(key: string)}
  {#if errors[key]}<p class="inline-error" role="alert">{errors[key]}</p>{/if}
{/snippet}

{#if actionError}<p class="inline-error" role="alert">{actionError}</p>{/if}
{#if notice}<p class="inline-notice" role="status">{notice}</p>{/if}

{#if show("feed-digests")}
<section class="settings-group" id="settings-feed-digests" aria-label="Feed, digests and units"><span id="setting-feed-digests" tabindex="-1" class="setting-anchor"></span>
  <header><h3><span class="tile teal" aria-hidden="true"><Icon name="mail" size={16} /></span>Feed, digests and units</h3><p>Saved on your account and shared with the app. Stored values, never assumed defaults.</p></header>
  {@render familyError("prefs")}
  {#if prefs}
    {#each BOOLEAN_PREFERENCES as item (item.key)}
      {#if typeof prefs.values[item.key] === "boolean"}
        {@render switchRow(item.label, item.hint, prefs.values[item.key] as boolean, item.key,
          () => void setPref(item.key, !(prefs?.values[item.key] as boolean)))}
      {/if}
    {/each}
    {#if prefs.values["digests.timeZone"]}
      <div class="settings-row"><label for="digest-zone">Digest time zone</label>
        <select id="digest-zone" disabled={!!busy} value={prefs.values["digests.timeZone"]}
          onchange={(e) => void setPref("digests.timeZone", e.currentTarget.value)}>
          {#each zones as zone (zone)}<option value={zone}>{zone}</option>{/each}
        </select></div>
    {/if}
    {#if prefs.digestEmail}<p class="settings-note">Digests go to {prefs.digestEmail}{prefs.emailVerified ? "" : " — that email is not verified yet"}.</p>{/if}
    {#each unitRows as unit (unit.key)}
      {#if prefs.values[unit.key]}
        <div class="settings-row"><span>{unit.label}</span>
          <span class="choice-row" role="radiogroup" aria-label={unit.label}>
            {#each unit.options as [id, text] (id)}
              <button type="button" role="radio" aria-checked={prefs.values[unit.key] === id}
                class:on={prefs.values[unit.key] === id} disabled={!!busy}
                onclick={() => void setPref(unit.key, id)}>{text}</button>
            {/each}
          </span></div>
      {/if}
    {/each}
  {:else if !errors.prefs}<SectionState kind="loading" rows={2} />{/if}
</section>
{/if}

{#if show("privacy")}
<section class="settings-group" id="settings-privacy" aria-label="Privacy"><span id="setting-privacy" tabindex="-1" class="setting-anchor"></span>
  <header><h3><span class="tile lav" aria-hidden="true"><Icon name="eye" size={16} /></span>Privacy</h3><p>Chat choices apply in the app too — they are your account's, not this browser's.</p></header>
  {@render familyError("likes")}{@render familyError("chat")}
  {#if likes !== null}
    {@render switchRow("Public likes", "Other people can see what you have liked", likes, "likes",
      () => void run("likes", async () => { likes = await api.patchPublicLikes(!likes); }))}
  {/if}
  {#if chat}
    {@render switchRow("Read receipts", "", chat.readReceipts, "chat", () => void setChat({ readReceipts: !chat?.readReceipts }))}
    {@render switchRow("Typing indicators", "", chat.typingIndicators, "chat", () => void setChat({ typingIndicators: !chat?.typingIndicators }))}
    <div class="settings-row"><label for="presence-visibility">Who can see you are around</label>
      <select id="presence-visibility" disabled={!!busy} value={chat.presenceVisibility}
        onchange={(e) => void setChat({ presenceVisibility: e.currentTarget.value })}>
        <option value="contacts">People you chat with</option><option value="nobody">Nobody</option>
      </select></div>
    <div class="settings-row"><label for="notification-preview">Message previews in notifications</label>
      <select id="notification-preview" disabled={!!busy} value={chat.notificationPreview}
        onchange={(e) => void setChat({ notificationPreview: e.currentTarget.value })}>
        <option value="full">Name and message</option><option value="name_only">Name only</option><option value="none">Nothing</option>
      </select></div>
  {:else if !errors.chat && likes === null && !errors.likes}<SectionState kind="loading" rows={2} />{/if}
  <p class="settings-note">App lock and biometrics stay on your phone. Family and teen safety have their own reviewed home, not a toggle here.</p>
</section>
{/if}

{#if show("focus")}
<section class="settings-group" id="settings-focus" aria-label="Focus"><span id="setting-focus" tabindex="-1" class="setting-anchor"></span>
  <header><h3><span class="tile green" aria-hidden="true"><Icon name="target" size={16} /></span>Focus</h3><p>{focus ? `Right now: ${focusLabel(focus.effectiveStatus)}.` : "How you appear to other people."} Do Not Disturb is quiet hours, below.</p></header>
  {@render familyError("focus")}
  {#if focus}
    {@render switchRow("Invisible", "You appear offline; live typing is withdrawn at once", focus.invisible, "focus",
      () => void run("focus", async () => { focus = await api.patchFocus({ invisible: !focus?.invisible }); }))}
    {@render switchRow("Stay Idle", "Idle even while you are around", focus.idlePinned, "focus",
      () => void run("focus", async () => { focus = await api.patchFocus({ idlePinned: !focus?.idlePinned }); }))}
  {:else if !errors.focus}<SectionState kind="loading" rows={1} />{/if}
</section>
{/if}

{#if show("delivery")}
<section class="settings-group" id="settings-delivery" aria-label="Notification delivery"><span id="setting-delivery" tabindex="-1" class="setting-anchor"></span>
  <header><h3><span class="tile red" aria-hidden="true"><Icon name="activity" size={16} /></span>Notification delivery</h3><p>How often, how grouped, and when modula stays quiet. Browser push is not offered — this web app makes no push subscription.</p></header>
  {@render familyError("delivery")}
  {#if delivery}
    {#if delivery.frequency}
      <div class="settings-row"><label for="frequency">Frequency</label>
        <select id="frequency" disabled={!!busy} value={delivery.frequency} onchange={(e) => void setDelivery({ frequency: e.currentTarget.value })}>
          {#each FREQUENCIES as f (f)}<option value={f}>{f[0].toUpperCase() + f.slice(1)}</option>{/each}
        </select></div>
    {/if}
    {#if delivery.bundleStyle}
      <div class="settings-row"><label for="bundle">Grouping</label>
        <select id="bundle" disabled={!!busy} value={delivery.bundleStyle} onchange={(e) => void setDelivery({ bundleStyle: e.currentTarget.value })}>
          {#each BUNDLE_STYLES as b (b)}<option value={b}>{b[0].toUpperCase() + b.slice(1)}</option>{/each}
        </select></div>
    {/if}
    {#if delivery.quiet}
      {@const quiet = delivery.quiet}
      {@render switchRow("Quiet hours", quiet.activeNow ? "Quiet right now" : "", quiet.enabled, "delivery",
        () => void setDelivery({ quietHours: { enabled: !quiet.enabled } }))}
      <div class="settings-row"><span>Quiet from</span><span class="times">
        <input type="time" disabled={!!busy} aria-label="Quiet hours start" value={quiet.start}
          onchange={(e) => e.currentTarget.value && void setDelivery({ quietHours: { start: e.currentTarget.value } })} />
        <span aria-hidden="true">–</span>
        <input type="time" disabled={!!busy} aria-label="Quiet hours end" value={quiet.end}
          onchange={(e) => e.currentTarget.value && void setDelivery({ quietHours: { end: e.currentTarget.value } })} />
      </span></div>
      <div class="settings-row"><label for="quiet-zone">Quiet-hours time zone</label>
        <select id="quiet-zone" disabled={!!busy} value={quiet.timezone} onchange={(e) => void setDelivery({ quietHours: { timezone: e.currentTarget.value } })}>
          {#each zones as zone (zone)}<option value={zone}>{zone}</option>{/each}
        </select></div>
      {@render switchRow("Do Not Disturb now", "Quiet until you turn it off", quiet.manualActive, "delivery",
        () => void setDelivery({ quietHours: { manualActive: !quiet.manualActive, manualUntil: null } }))}
    {/if}
  {:else if !errors.delivery}<SectionState kind="loading" rows={2} />{/if}
</section>
{/if}

{#if show("accessibility")}
<section class="settings-group" id="settings-accessibility" aria-label="Accessibility"><span id="setting-accessibility" tabindex="-1" class="setting-anchor"></span>
  <header><h3><span class="tile teal" aria-hidden="true"><Icon name="identity" size={16} /></span>Accessibility</h3><p>The choices this web shell really honours, shared with the app. Text size, bold text, surfaces and accents are app-only until the web honours them.</p></header>
  {@render familyError("access")}
  {#if access}
    {@render switchRow("Reduce motion", "", access.reduceMotion, "reduceMotion", () => setAccess("reduceMotion", !access?.reduceMotion))}
    {@render switchRow("Reduce transparency", "", access.reduceTransparency, "reduceTransparency", () => setAccess("reduceTransparency", !access?.reduceTransparency))}
    {@render switchRow("Increase contrast", "", access.increaseContrast, "increaseContrast", () => setAccess("increaseContrast", !access?.increaseContrast))}
  {:else if !errors.access}<SectionState kind="loading" rows={1} />{/if}
</section>
{/if}

{#if show("data-state")}
<section class="settings-group" id="settings-data-state" aria-label="Export and deletion state"><span id="setting-data-state" tabindex="-1" class="setting-anchor"></span>
  <header><h3><span class="tile amber" aria-hidden="true"><Icon name="save" size={16} /></span>Export and deletion</h3><p>What is already in motion. Starting either needs the app — the browser connection cannot send the protection the request requires.</p></header>
  {@render familyError("export")}{@render familyError("deletion")}
  {#if exportData}
    <p class="settings-note">{exportData.exportState
      ? `Export: ${exportData.exportState.toLowerCase()}${exportData.exportExpiresAt ? `, available until ${longDate(exportData.exportExpiresAt)}` : ""}.`
      : "No current export."}</p>
  {:else if !errors.export}<SectionState kind="loading" rows={1} />{/if}
  {#if deletionData}
    <p class="settings-note">{deletionData.deletionState
      ? `Deletion: ${deletionData.deletionState.toLowerCase()}${deletionData.deletionScheduledFor ? `, scheduled for ${longDate(deletionData.deletionScheduledFor)}` : ""}. It can be cancelled in the app.`
      : `No deletion requested${deletionData.gracePeriodDays ? ` — the grace period is ${deletionData.gracePeriodDays} days` : ""}.`}</p>
  {:else if !errors.deletion}<SectionState kind="loading" rows={1} />{/if}
</section>
{/if}

{#if show("help")}
<section class="settings-group" id="settings-help" aria-label="Help, legal and status"><span id="setting-help" tabindex="-1" class="setting-anchor"></span>
  <header><h3><span class="tile lav" aria-hidden="true"><Icon name="flag" size={16} /></span>Help, legal and status</h3><p>Measured status, the real policy texts, and your support cases.</p></header>
  {@render familyError("status")}{@render familyError("legal")}{@render familyError("support")}
  {#if status}
    <p class="settings-note">modula is {status.status}{status.commit ? ` · server ${status.commit}` : ""}{status.checkedAt ? ` · checked ${longDate(status.checkedAt)}` : ""}.</p>
    {#each status.components as c (c.name)}<div class="settings-row"><span>{c.name}</span><span>{c.state}</span></div>{/each}
  {/if}
  {#if policies}
    {#each policies as doc (doc.documentId)}
      <div class="settings-row">
        <span>{doc.title}<small>{doc.effectiveVersion ? `In force: ${doc.effectiveVersion}` : `Draft only (${doc.version}) — nothing in force yet`}</small></span>
        <button type="button" class="read" aria-expanded={policyOpen === doc.documentId} onclick={() => void openPolicy(doc.documentId)}>
          {policyOpen === doc.documentId ? "Close" : "Read"}</button>
      </div>
      {#if policyOpen === doc.documentId}
        {#if policyError}
          <p class="inline-error" role="alert">{policyError}</p>
        {:else if policyText}
          <div class="policy">
            <p class="settings-note">Reading version {policyText.version || "unnumbered"}{policyText.status ? ` (${policyText.status})` : ""}{doc.effectiveVersion && doc.effectiveVersion !== policyText.version ? ` — version ${doc.effectiveVersion} is the one in force` : ""}.</p>
            {#if policyText.summary}<p>{policyText.summary}</p>{/if}
            {#each policyText.sections as s, i (i)}
              {#if s.heading}<h4>{s.heading}</h4>{/if}
              {#each s.paragraphs as p, j (j)}<p>{p}</p>{/each}
            {/each}
          </div>
        {:else}<SectionState kind="loading" rows={2} />{/if}
      {/if}
    {/each}
  {/if}
  {#if cases}
    {#if cases.length === 0}<p class="settings-note">No support cases.</p>{/if}
    {#each cases as c (c.reference)}
      <div class="settings-row"><span>{c.subject}<small>{c.reference}{c.createdAt ? ` · ${longDate(c.createdAt)}` : ""}</small></span><span>{c.state}</span></div>
    {/each}
    <p class="settings-note">New cases start in the app{supportEmail ? `, or write to ${supportEmail}` : ""}.</p>
  {/if}
</section>
{/if}

<style>
  .setting-anchor { scroll-margin-top: 96px; }
  .setting-anchor:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: var(--radius-m); }
  select, input[type="time"] {
    min-height: 44px; max-width: 100%; padding-inline: 10px;
    color: var(--text-1); background: var(--surface);
    border: 1px solid var(--separator); border-radius: 12px; font: inherit;
  }
  .times { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .read {
    min-height: 44px; min-width: 44px; padding-inline: 14px; font: inherit;
    color: var(--text-1); background: var(--surface);
    border: 1px solid var(--separator); border-radius: 999px; cursor: pointer;
  }
  .policy { padding-block: 8px; color: var(--text-2); overflow-wrap: anywhere; }
  .policy h4 { color: var(--text-1); margin-block: 14px 6px; }
  .policy p { margin-block: 6px; white-space: pre-line; }
</style>
