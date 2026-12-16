<script lang="ts">
  // Settings, one consistent design, only what the deployed API really holds:
  // appearance (the cross-device theme source), the feed default, notification
  // switches the server actually returns, and your sessions read-only. Data
  // export and deletion cannot be started from a browser today — the API
  // requires an idempotency header CORS does not allow — and this page says so
  // instead of showing buttons that would fail.
  import { onMount } from "svelte";
  import Brand from "./Brand.svelte";
  import Icon from "./Icon.svelte";
  import SectionState from "./SectionState.svelte";
  import {
    appErrorMessage,
    feedModePreference,
    longDate,
    notificationSwitches,
    savedFeedMode,
    type AccountSession,
    type AppApi,
    type AppPreferences,
    type Appearance,
    type FeedMode,
    type NotificationPreferences,
  } from "./api";
  import {
    SETTINGS_SECTIONS, SHORTCUTS, normalizeDensity, normalizeDirection,
    settingsSectionVisible, type Density, type Direction, type SettingsSectionId,
  } from "./workspace";
  import type { SurfaceProps } from "./domains/contract";
  import Security from "./domains/settings-core/Security.svelte";
  import { createSecurityApi, type TotpStatus } from "./domains/settings-core/security";
  import { deepLinkArrival, deepLinkFrameLive, deepLinkStep, searchSettings, settingEntries, type DeepLinkState, type FamilyAvailability, type SettingEntry } from "./domains/settings-core/registry";

  let {
    api,
    appearance,
    onAppearance,
    handle,
    email,
    onSignOut,
    target = null,
    navigationArrival = 0,
    surface,
  }: {
    api: AppApi;
    appearance: Appearance | null;
    onAppearance: (next: Appearance) => void;
    handle: string;
    email?: string | null;
    onSignOut: () => void;
    target?: SettingsSectionId | null;
    /** The shell's in-memory explicit-navigation counter for settings.
     *  Never part of the URL; see deepLinkArrival. */
    navigationArrival?: number;
    surface: SurfaceProps;
  } = $props();

  let busy = $state("");
  let notice = $state("");
  let error = $state("");

  let prefs = $state<AppPreferences | null>(null);
  let prefsError = $state("");
  let notifications = $state<NotificationPreferences | null>(null);
  let notificationsError = $state("");
  let sessions = $state<AccountSession[] | null>(null);
  let sessionsError = $state("");
  let appearanceError = $state("");
  let query = $state("");
  let density = $state<Density>("standard");
  let direction = $state<Direction>("auto");
  const security = $derived(createSecurityApi(surface.session));
  let totp = $state<TotpStatus | null>(null);
  let totpError = $state("");
  // B10 families: null until their lazy component mounts and reports which
  // of its reads answered. The registry and the deep-link wait both follow
  // this, never a guess.
  const FAMILY_SECTIONS: readonly SettingsSectionId[] = [
    "feed-digests", "privacy", "focus", "delivery", "accessibility", "data-state", "help",
  ];
  let families = $state<FamilyAvailability | null>(null);
  // The import itself failed. Without this a family deep link would wait
  // for ever on a component that is never coming; with it, the link settles
  // on the named load error below.
  let familiesFailed = $state(false);
  function setFamilies(next: FamilyAvailability) {
    if (JSON.stringify(families) !== JSON.stringify(next)) families = next;
  }
  function loadFamilies() {
    return import("./domains/settings-families/SettingsFamilies.svelte").catch((e) => {
      familiesFailed = true;
      throw e; // the await block still shows the named error
    });
  }

  function setDensity(next: Density) {
    density = next;
    document.documentElement.dataset.density = next;
    try { localStorage.setItem("modula.web.density", next); } catch { /* layout only */ }
  }
  function setDirection(next: Direction) {
    direction = next;
    if (next === "auto") document.documentElement.removeAttribute("dir");
    else document.documentElement.dir = next;
    try { localStorage.setItem("modula.web.direction", next); } catch { /* layout only */ }
  }
  // The deep link in the URL now, the navigation arrival it came in on and
  // whether that arrival was honoured, so a later save (a switch, a theme)
  // never scrolls the page or steals focus back — while plain settings, a
  // different link, or explicitly choosing the link already in the URL
  // (a new arrival id from the shell) each scroll again in this same
  // mounted instance. Plain let, not $state: recording an arrival must
  // never rerun this effect into a scroll loop.
  let deepLink: DeepLinkState = { current: "", arrival: 0, handled: false };
  $effect(() => {
    const setting = surface.params.setting;
    // Read before the early return, with target and setting: an explicit
    // same-link navigation changes nothing else, so this is the subscription
    // that reruns the effect for it.
    const arrivalId = navigationArrival;
    const arrival = deepLinkArrival(deepLink, target, setting, arrivalId);
    deepLink = arrival.state;
    if (!arrival.key) return;
    const key = arrival.key;
    // Subscribe to every async source an anchor can arrive with: this effect
    // reruns as appearance, preferences, switches, sessions and TOTP land
    // (or fail), instead of giving up after one animation frame.
    // An array, not &&: short-circuiting would leave later sources
    // unsubscribed and the effect would never rerun when they land.
    const familyTarget = target !== null && FAMILY_SECTIONS.includes(target);
    // Only a family section can still be missing from the page, and only
    // until its lazy component mounts (it reports availability on mount,
    // before its reads answer) or its import fails. A core section is
    // already rendered, so its link never waits for the families.
    const sectionPending = familyTarget && !families && !familiesFailed;
    const sourcesSettled = [
      !!appearance || !!appearanceError, !!prefs || !!prefsError,
      !!notifications || !!notificationsError, !!sessions || !!sessionsError,
      !!totp || !!totpError,
      // A family deep link also waits for the lazy families component —
      // mounted or failed, either settles it.
      !familyTarget || !!families || familiesFailed,
    ].every(Boolean);
    query = "";
    requestAnimationFrame(() => {
      if (!deepLinkFrameLive(deepLink, key, arrivalId)) return; // navigated away, re-chosen, or already honoured
      const settingEl = setting ? document.getElementById(`setting-${setting}`) : null;
      const sectionEl = target ? document.getElementById(`settings-${target}`) : null;
      const step = deepLinkStep({
        hasSetting: !!setting, settingFound: !!settingEl, sectionFound: !!sectionEl,
        sourcesSettled, sectionPending,
      });
      if (step === "wait") return; // an async arrival reruns this effect
      deepLink = { current: key, arrival: arrivalId, handled: true };
      // A deep-linked setting is scrolled to and focused; the section is the
      // honest fallback once the page has settled without it (its read
      // failed, or the switch no longer exists). A family section that
      // never arrived lands on the named load error, not on nothing.
      const el = step === "setting" ? settingEl
        : step === "section" ? sectionEl
        : familyTarget ? document.getElementById("settings-families-error") : null;
      el?.scrollIntoView({ block: "start" });
      if (step === "setting" && el instanceof HTMLElement) el.focus({ preventScroll: true });
    });
  });

  const modes: Array<{ id: string; label: string; hint: string }> = [
    { id: "system", label: "System", hint: "Follow this device" },
    { id: "light", label: "Light", hint: "Bright canvas" },
    { id: "dim", label: "Dim", hint: "Blue charcoal" },
    { id: "dark", label: "Dark", hint: "Easy at night" },
    { id: "oled", label: "OLED", hint: "True black" },
  ];

  const feedModes: Array<{ id: FeedMode; label: string }> = [
    { id: "forYou", label: "For You" },
    { id: "following", label: "Following" },
    { id: "modules", label: "Modules" },
  ];

  const feedDefault = $derived(savedFeedMode(prefs));
  // The known deployed switches, only where the server returned a boolean
  // (see api.ts — web push is never offered without a subscription).
  const switches = $derived(notificationSwitches(notifications));
  // The registry only ever names settings whose source answered: a failed
  // read is an error on the page, never a searchable promise.
  const entries = $derived(settingEntries({
    appearance: !!appearance, feed: !!prefs, switches,
    sessions: !!sessions, authenticator: !!totp, recoveryCodes: !!totp?.enabled,
    families: families ?? undefined,
  }));
  const results = $derived(searchSettings(entries, query));
  const visible = (id: SettingsSectionId) =>
    !query.trim() || settingsSectionVisible(id, query) || results.some((x) => x.section === id);
  const anyVisible = $derived(SETTINGS_SECTIONS.some((x) => visible(x.id)) || results.length > 0);
  const visibleFamilySections = $derived(FAMILY_SECTIONS.filter((id) => visible(id)));
  function openSetting(entry: SettingEntry) {
    query = "";
    surface.go("settings", { section: entry.section, setting: entry.id });
  }
  // The section nav is explicit navigation, not a plain same-hash anchor:
  // at settings/delivery that fragment is not an element id and no
  // hashchange fires, so the click produced no arrival at all. Routing it
  // through surface.go bumps the shell arrival id exactly like the command
  // and settings-search doors. The href stays the clean shareable link, and
  // a modified or non-primary click keeps the browser's own behaviour
  // (new tab, copy link) instead of being intercepted.
  function openSection(event: MouseEvent, id: SettingsSectionId) {
    if (event.defaultPrevented || event.button !== 0
      || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    surface.go("settings", { section: id });
  }
  async function reloadSessions() {
    try { sessions = await api.accountSessions(); sessionsError = ""; }
    catch (e) { sessionsError = appErrorMessage(e); }
  }
  async function reloadTotp() {
    try { totp = await security.totpStatus(); totpError = ""; }
    catch (e) { totpError = appErrorMessage(e); }
  }

  async function run(label: string, action: () => Promise<void>) {
    if (busy) return;
    busy = label;
    error = "";
    notice = "";
    try {
      await action();
    } catch (e) {
      error = appErrorMessage(e);
    } finally {
      busy = "";
    }
  }

  function setMode(mode: string) {
    void run("appearance", async () => {
      onAppearance(await api.patchAppearance({ mode }, appearance?.version));
      notice = "Appearance saved. It follows you across your devices.";
    });
  }

  function setFeedDefault(mode: FeedMode) {
    void run("feed", async () => {
      prefs = await api.patchAppPreferences({ "feed.defaultMode": feedModePreference(mode) });
      notice = "Your home feed will open there next time.";
    });
  }

  function toggleNotification(key: string, value: boolean) {
    void run(`notification-${key}`, async () => {
      notifications = await api.patchNotificationPreferences({ [key]: !value }, notifications?.version);
    });
  }

  onMount(() => {
    try {
      density = normalizeDensity(localStorage.getItem("modula.web.density"));
      direction = normalizeDirection(localStorage.getItem("modula.web.direction"));
    } catch { /* layout only */ }
    if (!appearance) {
      void api.appearance().then(onAppearance, (e) => (appearanceError = appErrorMessage(e)));
    }
    void api.appPreferences().then(
      (value) => (prefs = value),
      (e) => (prefsError = appErrorMessage(e)),
    );
    void api.notificationPreferences().then(
      (value) => (notifications = value),
      (e) => (notificationsError = appErrorMessage(e)),
    );
    void reloadSessions();
    void reloadTotp();
  });
</script>

<div class="settings">
  {#if error}<p class="inline-error" role="alert">{error}</p>{/if}
  {#if notice}<p class="inline-notice" role="status">{notice}</p>{/if}

    {#if !query.trim()}
  <section class="identity-hero" aria-label="Your identity">
    <Brand flower={56} wordmark={false} />
    <div class="hero-copy">
      <h3><bdi>@{handle}</bdi></h3>
      <p>{email ? email : "Your modula identity"} · this web session lives in this tab only</p>
    </div>
    <button type="button" class="hero-door" onclick={() => surface.onIdentity(handle)}>
      Your identity <Icon name="arrow-right" size={16} />
    </button>
  </section>
  {/if}

  <div class="settings-search">
    <label class="search-field">
      <Icon name="search" size={18} />
      <span class="visually-hidden">Search settings</span>
            <input type="search" placeholder="Search settings — theme, export, density…" bind:value={query}
        onkeydown={(e) => { if (e.key === "Enter" && results[0]) { e.preventDefault(); openSetting(results[0]); } }} />
      {#if query}<button type="button" class="clear" aria-label="Clear settings search" onclick={() => (query = "")}><Icon name="close" size={15} /></button>{/if}
    </label>
    <nav aria-label="Settings sections">
      {#each SETTINGS_SECTIONS as section (section.id)}
        <a href="#settings/{section.id}" onclick={(event) => openSection(event, section.id)}>{section.label}</a>
      {/each}
    </nav>
  </div>
    {#if query.trim()}<p class="result-count" aria-live="polite">{results.length} {results.length === 1 ? "setting" : "settings"} match{results.length ? " — Enter opens the first" : ""}</p>{/if}
  {#if query.trim() && results.length}
    <ul class="setting-results" aria-label="Matching settings">
      {#each results as entry (entry.id)}
        <li>
          <button type="button" onclick={() => openSetting(entry)}>
            <span>{entry.label}</span><small>{entry.persistence}</small>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if !anyVisible}
    <SectionState kind="empty" title="No setting matches" message="Settings search looks at the real sections on this page only. Try theme, notifications or data." />
  {/if}

  {#if visible("appearance")}
  <section class="settings-group" id="settings-appearance" aria-label="Appearance">
    <header>
      <h3><span class="tile teal" aria-hidden="true"><Icon name="spark" size={16} /></span>Appearance</h3>
      <p>Your modula theme, shared with the app.</p>
    </header>
    {#if appearance}
      <div id="setting-theme" tabindex="-1" class="theme-grid setting-anchor" role="radiogroup" aria-label="Theme">
        {#each modes as mode (mode.id)}
          <button
            type="button"
            role="radio"
            aria-checked={appearance.mode === mode.id}
            class="theme-choice theme-{mode.id}"
            class:on={appearance.mode === mode.id}
            disabled={busy === "appearance"}
            onclick={() => setMode(mode.id)}
          >
            <span class="theme-swatch" aria-hidden="true"><span></span></span>
            <strong>{mode.label}</strong>
            <small>{mode.hint}</small>
          </button>
        {/each}
      </div>
      {#if appearance.reduceMotion || appearance.reduceTransparency || appearance.increaseContrast}
        <p class="settings-note">
          Your accessibility choices from the app are respected here too.
        </p>
      {/if}
    {:else if appearanceError}
      <p class="inline-error" role="alert">{appearanceError}</p>
    {:else}
      <SectionState kind="loading" rows={1} />
    {/if}
  </section>
  {/if}

  {#if visible("browser")}
  <section class="settings-group" id="settings-browser" aria-label="This browser">
    <header><h3><span class="tile lav" aria-hidden="true"><Icon name="discover" size={16} /></span>This browser</h3><p>Layout only, kept in this browser. Never your session, never account data.</p></header>
    <div id="setting-density" tabindex="-1" class="settings-row setting-anchor"><span>Density<small>This browser only</small></span>
      <span class="choice-row" role="radiogroup" aria-label="Density">
        {#each [["compact","Compact"],["standard","Standard"],["comfortable","Comfortable"]] as [id,label] (id)}
          <button type="button" role="radio" aria-checked={density === id} class:on={density === id} onclick={() => setDensity(id as Density)}>{label}</button>
        {/each}
      </span>
    </div>
    <div id="setting-direction" tabindex="-1" class="settings-row setting-anchor"><span>Text direction<small>This browser only</small></span>
      <span class="choice-row" role="radiogroup" aria-label="Text direction">
        {#each [["auto","Automatic"],["ltr","Left to right"],["rtl","Right to left"]] as [id,label] (id)}
          <button type="button" role="radio" aria-checked={direction === id} class:on={direction === id} onclick={() => setDirection(id as Direction)}>{label}</button>
        {/each}
      </span>
    </div>
    <p class="settings-note">Direction uses the layout's logical edges, so rails and panels mirror instead of merely flipping text. Full localisation is not on the web yet.</p>
  </section>
  {/if}

  {#if visible("home")}
  <section class="settings-group" id="settings-home" aria-label="Home feed">
    <header>
      <h3><span class="tile teal" aria-hidden="true"><Icon name="home" size={16} /></span>Home</h3>
      <p>Which feed Home opens on.</p>
    </header>
    {#if prefsError}
      <p class="inline-error" role="alert">{prefsError}</p>
    {:else if !prefs}
      <SectionState kind="loading" rows={1} />
    {:else}
      <div id="setting-default-feed" tabindex="-1" class="segmented setting-anchor" role="radiogroup" aria-label="Default feed">
        {#each feedModes as mode (mode.id)}
          <button
            type="button"
            role="radio"
            aria-checked={feedDefault === mode.id}
            class:on={feedDefault === mode.id}
            disabled={busy === "feed"}
            onclick={() => setFeedDefault(mode.id)}
          >
            {mode.label}
          </button>
        {/each}
      </div>
      {#if !feedDefault}<p class="settings-note">Home opens on For You until a default is saved.</p>{/if}
    {/if}
  </section>
  {/if}

  {#if visible("notifications")}
  <section class="settings-group" id="settings-notifications" aria-label="Notifications">
    <header>
      <h3><span class="tile red" aria-hidden="true"><Icon name="activity" size={16} /></span>Notifications</h3>
      <p>What may reach you, and how.</p>
    </header>
    {#if notificationsError}
      <p class="inline-error" role="alert">{notificationsError}</p>
    {:else if !notifications}
      <SectionState kind="loading" rows={1} />
    {:else if switches.length === 0}
      <p class="settings-note">
        Detailed notification choices live in the app for now. Your Activity here always shows
        everything, read or not.
      </p>
    {:else}
      {#each switches as item (item.key)}
        <div id="setting-notification-{item.key}" tabindex="-1" class="settings-row setting-anchor">
          <span>{item.label}<small>Saved to your account</small></span>
          <button
            type="button"
            class="switch"
            class:on={item.value}
            role="switch"
            aria-checked={item.value}
            aria-label={item.label}
            disabled={busy === `notification-${item.key}`}
            onclick={() => toggleNotification(item.key, item.value)}
          >
            <span></span>
          </button>
        </div>
      {/each}
    {/if}
  </section>
  {/if}

  {#if visible("shortcuts")}
  <section class="settings-group" id="settings-shortcuts" aria-label="Keyboard shortcuts"><span id="setting-shortcuts" tabindex="-1" class="setting-anchor"></span>
    <header><h3><span class="tile lav" aria-hidden="true"><Icon name="search" size={16} /></span>Keyboard shortcuts</h3><p>Single keys never fire while you are typing.</p></header>
    {#each SHORTCUTS as shortcut (shortcut.keys)}
      <div class="settings-row"><span>{shortcut.label}</span><kbd>{shortcut.keys}</kbd></div>
    {/each}
  </section>
  {/if}

  {#if visible("sessions")}
  <section class="settings-group" id="settings-sessions" aria-label="Account and security">
    <header>
      <h3><span class="tile lav" aria-hidden="true"><Icon name="shield" size={16} /></span>Account and security</h3>
      <p>
        Where @{handle} is signed in{#if email} · {email}{/if}. This web session lives in this
        tab's memory only, so reloading signs you out.
      </p>
    </header>
    <Security
      {security} status={totp} statusError={totpError}
      otherSessions={sessions ? sessions.filter((x) => !x.current).length : null}
      onStatus={reloadTotp} onSessionsChanged={reloadSessions}
    />
    <div id="setting-sessions" tabindex="-1" class="setting-anchor">
    {#if sessionsError}
      <p class="inline-error" role="alert">{sessionsError}</p>
    {:else if !sessions}
      <SectionState kind="loading" rows={1} />
    {:else if sessions.length === 0}
      <p class="settings-note">No other sessions are listed.</p>
    {:else}
      {#each sessions as item, i (item.id || i)}
        <div class="settings-row">
          <span class="session-label">
            <Icon name="shield" size={17} />
            <span>
              {item.label}
              {#if item.current}<small>This session</small>
              {:else if item.lastSeenAt}<small>Last used {longDate(item.lastSeenAt)}</small>
              {:else if item.createdAt}<small>Signed in {longDate(item.createdAt)}</small>{/if}
            </span>
          </span>
        </div>
      {/each}
    {/if}
    </div>
  </section>
  {/if}

  {#if visible("data")}
  <section class="settings-group" id="settings-data" aria-label="Your data"><span id="setting-your-data" tabindex="-1" class="setting-anchor"></span>
    <header>
      <h3><span class="tile green" aria-hidden="true"><Icon name="save" size={16} /></span>Your data</h3>
      <p>We own the infrastructure. You own the data.</p>
    </header>
    <p class="settings-note">
      Exporting your data or deleting your account cannot be started from a browser yet — the
      request needs a protection the web connection does not allow today. Both are available in
      the app, and neither is hidden from you here on purpose. There is no
      button here because a button would only fail.
    </p>
  </section>
  {/if}

  {#await loadFamilies() then module}
    {@const SettingsFamilies = module.default}
    <SettingsFamilies {...surface} sections={visibleFamilySections} onAvailability={setFamilies} />
  {:catch}
    <div id="settings-families-error" class="setting-anchor">
      <SectionState
        kind="error"
        title="Some settings did not load"
        message="Those extra settings could not be fetched. Everything else on this page still works."
      />
    </div>
  {/await}

  {#if visible("not-yet")}
  <section class="settings-group" id="settings-not-yet" aria-label="Not on the web yet"><span id="setting-not-yet" tabindex="-1" class="setting-anchor"></span>
    <header>
      <h3><span class="tile amber" aria-hidden="true"><Icon name="clock" size={16} /></span>Not on the web yet</h3>
      <p>Plainly, so nothing here pretends.</p>
    </header>
    <ul class="not-yet">
      <!-- Integration: registration (#23), internal In-Mail (#21) and
           Standard chats (#30) are mounted in this head, so they leave the
           list. Encrypted chats stay fail-closed on the phone, and calls
           are not here either. -->
      <li>Encrypted chats and calls</li>
      <li>Passkeys, and changing your handle</li>
      <li>Exporting your data or deleting your account from a browser</li>
      <li>Installing and running modules and games</li>
      <li>Talking with your Moliboo</li>
      <li>Acting as a company or secondary identity</li>
      <li>Staying signed in after a reload</li>
      <li>Payments and Premium checkout</li>
    </ul>
  </section>
  {/if}

  <button class="button danger-outline" type="button" onclick={onSignOut}>Sign out</button>
</div>

<style>
  /* R3 native list system (map 3 §4): opaque 24px groups on canvas, never
     glass cards; 30px coloured tiles, 52px rows, quiet hairlines. One
     system for core, families and security rows mounted inside .settings,
     so no family invents its own dialect. Shell.css stays chrome-owned. */
  .settings { gap: 26px; max-width: var(--readable); margin-inline: auto; }
  .settings > :global(*), .settings-search, .settings-search nav,
  .settings :global(.settings-group > *), .settings :global(select),
  .settings :global(input) { min-width: 0; max-width: 100%; }
  .identity-hero {
    display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
    padding: 18px; border: 1px solid var(--separator); border-radius: var(--radius-xl);
    background: linear-gradient(120deg, var(--tint), var(--lavender-stage) 70%), var(--surface);
  }
  .hero-copy { flex: 1 1 180px; min-width: 0; }
  .hero-copy h3 { margin: 0; font-size: 1.25rem; letter-spacing: -0.015em; overflow-wrap: anywhere; }
  .hero-copy p { margin: 3px 0 0; color: var(--text-2); font-size: 0.9rem; overflow-wrap: anywhere; }
  .hero-door {
    display: inline-flex; align-items: center; gap: 7px; min-height: 44px; padding-inline: 16px;
    border: 1px solid var(--separator); border-radius: 999px; cursor: pointer;
    background: var(--surface); color: var(--text-1); font: inherit; font-weight: 650;
  }
  .settings-search { gap: 10px; }
  .settings-search .search-field {
    min-height: 48px; padding-inline: 14px 6px; border-color: transparent;
    background: color-mix(in srgb, var(--surface) 86%, transparent);
    -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.3), var(--shadow-low);
  }
  .settings-search input::-webkit-search-cancel-button { display: none; }
  .settings-search input:focus-visible { outline: none; }
  .clear {
    display: grid; place-items: center; width: 44px; height: 44px; flex: none;
    border: 0; border-radius: 999px; background: none; color: var(--text-2); cursor: pointer;
  }
  /* One scrolling word row, not a wall of small chips; 44px targets. */
  .settings-search nav { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-bottom: 2px; }
  .settings-search nav a {
    display: inline-flex; align-items: center; min-height: 44px; flex: none;
    padding: 0 14px; border-color: transparent; background: var(--elevated);
  }
  .result-count { margin: -14px 2px 0; color: var(--text-3); font-size: 0.88rem; }
  .setting-results { display: grid; margin: 0; padding: 4px 14px; list-style: none;
    border: 1px solid var(--separator); border-radius: var(--radius-l); background: var(--surface); }
  .setting-results li + li { border-top: 1px solid var(--separator); }
  .setting-results button {
    display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: center; justify-content: space-between;
    width: 100%; min-height: 52px; padding: 8px 2px; text-align: start; font: inherit;
    border: 0; background: none; color: var(--text-1); font-weight: 600; cursor: pointer;
  }
  .setting-results small { color: var(--text-3); font-weight: 500; }
  .settings :global(.settings-group) {
    gap: 6px; padding: 16px 14px 10px; border-radius: var(--radius-l);
  }
  .settings :global(.settings-group header) { padding: 0 2px 8px; }
  .settings :global(.settings-group header h3) {
    display: flex; align-items: center; gap: 11px; margin: 0; font-size: 1.06rem;
  }
  .settings :global(.settings-group header p) { margin: 6px 2px 0 41px; font-size: 0.9rem; line-height: 1.4; }
  .settings :global(.tile) {
    display: grid; place-items: center; width: 30px; height: 30px; flex: none;
    border-radius: 8px; color: var(--white);
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.35);
  }
  .settings :global(.tile.teal) { background: linear-gradient(145deg, var(--accent), var(--accent-strong)); }
  .settings :global(.tile.lav) { background: linear-gradient(145deg, var(--lavender-deep), color-mix(in srgb, var(--lavender-deep) 65%, var(--black))); }
  .settings :global(.tile.red) { background: linear-gradient(145deg, color-mix(in srgb, var(--danger) 78%, var(--white)), var(--danger)); }
  .settings :global(.tile.green) { background: linear-gradient(145deg, color-mix(in srgb, var(--success) 80%, var(--white)), var(--success)); }
  .settings :global(.tile.amber) { background: linear-gradient(145deg, color-mix(in srgb, var(--warning) 78%, var(--white)), var(--warning)); }
  .settings :global(.settings-row) { flex-wrap: wrap; gap: 6px 14px; padding: 6px 2px; }
  .settings :global(.settings-row > span:first-child), .settings :global(.settings-row > label) { min-width: 0; overflow-wrap: anywhere; }
  .settings :global(.settings-note) { padding: 6px 2px 8px; line-height: 1.45; }
  /* The switch keeps its native 32px track; the target is 44px. */
  .settings :global(.switch) { position: relative; }
  .settings :global(.switch)::after { content: ""; position: absolute; inset: -6px 0; }
  .settings :global(.theme-grid) { padding: 4px 2px 8px; grid-template-columns: repeat(auto-fit, minmax(104px, 1fr)); }
  .settings :global(.theme-choice.on) { box-shadow: inset 0 0 0 1px var(--accent); }
  .settings :global(.segmented) { margin: 4px 2px 8px; }
  .settings :global(.not-yet li) { min-height: 44px; display: flex; align-items: center; padding-inline: 2px; }
  .settings :global(kbd) {
    padding: 4px 10px; border: 1px solid var(--separator); border-bottom-width: 2px;
    border-radius: 8px; background: var(--canvas); color: var(--text-2); font: inherit; font-size: 0.85rem;
  }
  .setting-anchor { scroll-margin-top: 96px; }
  .setting-anchor:focus-visible, .settings :global(.setting-anchor:focus-visible) {
    outline: 2px solid var(--accent); outline-offset: 4px; border-radius: var(--radius-m);
  }
  @media (max-width: 480px) {
    .settings :global(.settings-group header p) { margin-inline-start: 2px; }
    .hero-door { width: 100%; justify-content: center; }
  }
  @media (prefers-reduced-transparency: reduce) {
    .settings-search .search-field { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
  }
  :global(:root[data-reduce-transparency]) .settings-search .search-field {
    background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none;
  }
</style>
