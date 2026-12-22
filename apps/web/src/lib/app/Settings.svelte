<script lang="ts">
  // Settings, one consistent design, only what the deployed API really holds:
  // appearance (the cross-device theme source), the feed default, notification
  // switches the server actually returns, and your sessions read-only (no
  // revocation endpoint is wired in this client). Data export and deletion
  // cannot be started from a browser today — the API requires an idempotency
  // header CORS does not allow — and this page says so instead of showing
  // buttons that would fail. The web session itself is restored on reload
  // in the same tab (session storage); closing the tab clears it.
  import { onMount } from "svelte";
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
    orderedSessions, sessionsView, settingsSectionVisible, unavailableActionsFor,
    type Density, type Direction, type SettingsSectionId,
  } from "./workspace";

  let {
    api,
    appearance,
    onAppearance,
    handle,
    email,
    onSignOut,
    target = null,
  }: {
    api: AppApi;
    appearance: Appearance | null;
    onAppearance: (next: Appearance) => void;
    handle: string;
    email?: string | null;
    onSignOut: () => void;
    target?: SettingsSectionId | null;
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
  const anyVisible = $derived(SETTINGS_SECTIONS.some((x) => settingsSectionVisible(x.id, query)));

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
  $effect(() => {
    if (!target) return;
    query = "";
    const id = `settings-${target}`;
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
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
  const sessionList = $derived(orderedSessions(sessions ?? []));
  const sessionView = $derived(sessionsView(sessions, sessionsError));
  // The known deployed switches, only where the server returned a boolean
  // (see api.ts — web push is never offered without a subscription).
  const switches = $derived(notificationSwitches(notifications));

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

  function loadAppearance() {
    appearanceError = "";
    void api.appearance().then(onAppearance, (e) => (appearanceError = appErrorMessage(e)));
  }
  function loadPrefs() {
    prefsError = "";
    void api.appPreferences().then(
      (value) => (prefs = value),
      (e) => (prefsError = appErrorMessage(e)),
    );
  }
  function loadNotifications() {
    notificationsError = "";
    void api.notificationPreferences().then(
      (value) => (notifications = value),
      (e) => (notificationsError = appErrorMessage(e)),
    );
  }
  function loadSessions() {
    sessionsError = "";
    void api.accountSessions().then(
      (value) => (sessions = value),
      (e) => (sessionsError = appErrorMessage(e)),
    );
  }

  onMount(() => {
    try {
      density = normalizeDensity(localStorage.getItem("modula.web.density"));
      direction = normalizeDirection(localStorage.getItem("modula.web.direction"));
    } catch { /* layout only */ }
    if (!appearance) loadAppearance();
    loadPrefs();
    loadNotifications();
    loadSessions();
  });
</script>

<div class="settings">
  {#if error}<p class="inline-error" role="alert">{error}</p>{/if}
  {#if notice}<p class="inline-notice" role="status">{notice}</p>{/if}

  <div class="settings-search">
    <label class="search-field">
      <Icon name="search" size={18} />
      <span class="visually-hidden">Search settings</span>
      <input type="search" placeholder="Search settings — theme, export, density…" bind:value={query} />
    </label>
    <nav aria-label="Settings sections">
      {#each SETTINGS_SECTIONS as section (section.id)}
        <a href="#settings/{section.id}">{section.label}</a>
      {/each}
    </nav>
  </div>
  {#if !anyVisible}
    <SectionState kind="empty" title="No setting matches" message="Settings search looks at the real sections on this page only. Try theme, notifications or data." />
  {/if}

  {#if settingsSectionVisible("appearance", query)}
  <section class="settings-group" id="settings-appearance" aria-label="Appearance">
    <header>
      <h3>Appearance</h3>
      <p>Your modula theme, shared with the app.</p>
    </header>
    {#if appearance}
      <div class="theme-grid" role="radiogroup" aria-label="Theme">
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
      <SectionState kind="error" title="Appearance could not be loaded" message={appearanceError} retry={loadAppearance} />
    {:else}
      <SectionState kind="loading" rows={1} />
    {/if}
  </section>
  {/if}

  {#if settingsSectionVisible("browser", query)}
  <section class="settings-group" id="settings-browser" aria-label="This browser">
    <header><h3>This browser</h3><p>Layout only, kept in this browser. Never your session, never account data.</p></header>
    <div class="settings-row"><span>Density</span>
      <span class="choice-row" role="radiogroup" aria-label="Density">
        {#each [["compact","Compact"],["standard","Standard"],["comfortable","Comfortable"]] as [id,label] (id)}
          <button type="button" role="radio" aria-checked={density === id} class:on={density === id} onclick={() => setDensity(id as Density)}>{label}</button>
        {/each}
      </span>
    </div>
    <div class="settings-row"><span>Text direction</span>
      <span class="choice-row" role="radiogroup" aria-label="Text direction">
        {#each [["auto","Automatic"],["ltr","Left to right"],["rtl","Right to left"]] as [id,label] (id)}
          <button type="button" role="radio" aria-checked={direction === id} class:on={direction === id} onclick={() => setDirection(id as Direction)}>{label}</button>
        {/each}
      </span>
    </div>
    <p class="settings-note">Direction uses the layout's logical edges, so rails and panels mirror instead of merely flipping text. Full localisation is not on the web yet.</p>
  </section>
  {/if}

  {#if settingsSectionVisible("home", query)}
  <section class="settings-group" id="settings-home" aria-label="Home feed">
    <header>
      <h3>Home</h3>
      <p>Which feed Home opens on.</p>
    </header>
    {#if prefsError}
      <SectionState kind="error" title="Home choices could not be loaded" message={prefsError} retry={loadPrefs} />
    {:else if !prefs}
      <SectionState kind="loading" rows={1} />
    {:else}
      <div class="segmented" role="radiogroup" aria-label="Default feed">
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

  {#if settingsSectionVisible("notifications", query)}
  <section class="settings-group" id="settings-notifications" aria-label="Notifications">
    <header>
      <h3>Notifications</h3>
      <p>What may reach you, and how.</p>
    </header>
    {#if notificationsError}
      <SectionState kind="error" title="Notification choices could not be loaded" message={notificationsError} retry={loadNotifications} />
    {:else if !notifications}
      <SectionState kind="loading" rows={1} />
    {:else if switches.length === 0}
      <SectionState kind="empty" title="No notification switches for the web yet" message="Detailed notification choices live in the app for now. Your Activity here always shows everything, read or not." />
    {:else}
      {#each switches as item (item.key)}
        <div class="settings-row">
          <span>{item.label}</span>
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

  {#if settingsSectionVisible("shortcuts", query)}
  <section class="settings-group" id="settings-shortcuts" aria-label="Keyboard shortcuts">
    <header><h3>Keyboard shortcuts</h3><p>Single keys never fire while you are typing.</p></header>
    {#each SHORTCUTS as shortcut (shortcut.keys)}
      <div class="settings-row"><span>{shortcut.label}</span><kbd>{shortcut.keys}</kbd></div>
    {/each}
  </section>
  {/if}

  {#if settingsSectionVisible("sessions", query)}
  <section class="settings-group" id="settings-sessions" aria-label="Sessions">
    <header>
      <h3>Sessions</h3>
      <p>
        Where @{handle} is signed in{#if email} · {email}{/if}. This web session is kept in
        this tab's session storage, so reloading this tab restores it; closing the tab
        clears it. It is not a stay-signed-in store.
      </p>
    </header>
    {#if sessionView === "error"}
      <SectionState kind="error" title="Sessions could not be loaded" message={sessionsError} retry={loadSessions} />
    {:else if sessionView === "loading"}
      <SectionState kind="loading" rows={1} />
    {:else if sessionView === "empty"}
      <SectionState kind="empty" title="No sessions listed" message="The server returned no signed-in sessions to show here." />
    {:else}
      {#each sessionList as item, i (item.id || i)}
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
    {#each unavailableActionsFor("sessions") as action (action.id)}
      <div class="settings-row">
        <span>{action.label}</span>
        <small>{action.reason}</small>
      </div>
    {/each}
  </section>
  {/if}

  {#if settingsSectionVisible("data", query)}
  <section class="settings-group" id="settings-data" aria-label="Your data">
    <header>
      <h3>Your data</h3>
      <p>We own the infrastructure. You own the data.</p>
    </header>
    <p class="settings-note">
      Neither action below is hidden from you here on purpose — each says plainly why it
      cannot be started from this browser today.
    </p>
    {#each unavailableActionsFor("data") as action (action.id)}
      <div class="settings-row">
        <span>{action.label}</span>
        <small>{action.reason}</small>
      </div>
    {/each}
  </section>
  {/if}

  {#if settingsSectionVisible("not-yet", query)}
  <section class="settings-group" id="settings-not-yet" aria-label="Not on the web yet">
    <header>
      <h3>Not on the web yet</h3>
      <p>Plainly, so nothing here pretends.</p>
    </header>
    <ul class="not-yet">
      <li>Creating an account</li>
      <li>Chats, In-Mail and calls</li>
      <li>Installing and running modules and games</li>
      <li>Talking with your Moliboo</li>
      <li>Acting as a company or secondary identity</li>
      <li>Staying signed in after this tab is closed</li>
      <li>Payments and Premium checkout</li>
    </ul>
  </section>
  {/if}

  <button class="button danger-outline" type="button" onclick={onSignOut}>Sign out</button>
</div>
