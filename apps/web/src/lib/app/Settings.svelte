<script lang="ts">
  // Settings, one consistent design, only what the deployed API really holds:
  // appearance (the cross-device theme source), the feed default, notification
  // switches the server actually returns, and your sessions read-only. Data
  // export and deletion cannot be started from a browser today — the API
  // requires an idempotency header CORS does not allow — and this page says so
  // instead of showing buttons that would fail.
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

  let {
    api,
    appearance,
    onAppearance,
    handle,
    email,
    onSignOut,
  }: {
    api: AppApi;
    appearance: Appearance | null;
    onAppearance: (next: Appearance) => void;
    handle: string;
    email?: string | null;
    onSignOut: () => void;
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
    void api.accountSessions().then(
      (value) => (sessions = value),
      (e) => (sessionsError = appErrorMessage(e)),
    );
  });
</script>

<div class="settings">
  {#if error}<p class="inline-error" role="alert">{error}</p>{/if}
  {#if notice}<p class="inline-notice" role="status">{notice}</p>{/if}

  <section class="settings-group" aria-label="Appearance">
    <header>
      <h3>Appearance</h3>
      <p>Your Modula theme, shared with the app.</p>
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
      <p class="inline-error" role="alert">{appearanceError}</p>
    {:else}
      <SectionState kind="loading" rows={1} />
    {/if}
  </section>

  <section class="settings-group" aria-label="Home feed">
    <header>
      <h3>Home</h3>
      <p>Which feed Home opens on.</p>
    </header>
    {#if prefsError}
      <p class="inline-error" role="alert">{prefsError}</p>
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

  <section class="settings-group" aria-label="Notifications">
    <header>
      <h3>Notifications</h3>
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

  <section class="settings-group" aria-label="Sessions">
    <header>
      <h3>Sessions</h3>
      <p>
        Where @{handle} is signed in{#if email} · {email}{/if}. This web session lives in this
        tab's memory only, so reloading signs you out.
      </p>
    </header>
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
  </section>

  <section class="settings-group" aria-label="Your data">
    <header>
      <h3>Your data</h3>
      <p>We own the infrastructure. You own the data.</p>
    </header>
    <p class="settings-note">
      Exporting your data or deleting your account cannot be started from a browser yet — the
      request needs a protection the web connection does not allow today. Both are available in
      the app, and neither is hidden from you here on purpose.
    </p>
  </section>

  <section class="settings-group" aria-label="Not on the web yet">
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
      <li>Staying signed in after a reload</li>
      <li>Payments and Premium checkout</li>
    </ul>
  </section>

  <button class="button danger-outline" type="button" onclick={onSignOut}>Sign out</button>
</div>
